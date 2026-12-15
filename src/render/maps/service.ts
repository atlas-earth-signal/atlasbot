// ==========================================
// 📡 地図生成サービス（MapProvider の実装）
// ==========================================
// 📌 通知の種類に応じてレポート形式マップを生成する。
// 座標リソースは ATLAS のマスターデータから取る:
// - 起動時に読み込んだ stations / station-prefs はメモリ上の
//   索引を再利用し、未取得なら MasterCache 経由で遅延取得する
// - tsunami-zones / coastline / eew-polygons / volcanoes /
//   rivers / amedas / municipalities は MasterCache 経由で
//   遅延取得する
// ⚠️ 生成に失敗しても通知自体は止めない（null を返し、
// 呼び出し側は地図なしで通知する）。
// 🧵 描画は MapService 内のキューで直列化する: SSE の実通知は
// 1件ずつ処理されるが、/test コマンドは同じ MapService を直接
// 叩くため、実通知と並行に走りうる。Canvas 描画が重なると
// 中間バッファでメモリが跳ねるため、呼び出し経路によらず
// 描画は常に1件ずつにする。
import {
  buildStationCoordIndex,
  type MasterCache,
  type MasterData,
} from '../../domain/master.js';
import type {OutgoingAttachment, MapProvider} from '../../domain/ports.js';
import type {
  DamEvent,
  EewEvent,
  EvacuationEvent,
  FloodEvent,
  HeatEvent,
  LightningEvent,
  HazardRiskEvent,
  LinearRainEvent,
  MarineForecastEvent,
  MarineWarningEvent,
  NotifiableEvent,
  PowerOutageEvent,
  QuakeEvent,
  RecordRainEvent,
  RiverEvent,
  SedimentEvent,
  TelecomOutageEvent,
  TideEvent,
  TornadoEvent,
  TrafficAnomalyEvent,
  TsunamiEvent,
  TyphoonEvent,
  VolcanoEvent,
  WarningEvent,
  WeatherInfoEvent,
} from '../../domain/types.js';
import type {PrimaryAreasMaster} from './area-fill.js';
import {buildDamMapPng} from './dam-map.js';
import {
  buildPrefStationIndex,
  type PrefStationIndex,
} from './eew-area-coords.js';
import {buildEewMapPng} from './eew-map.js';
import {buildEvacuationMapPng} from './evacuation-map.js';
import {buildFloodMapPng, type RiversMaster} from './flood-map.js';
import {buildHeatMapPng, type AmedasMaster} from './heat-map.js';
import {buildLinearRainMapPng} from './linear-rain-map.js';
import type {MunicipalitiesMaster} from './municipalities.js';
import type {MunicipalityPolygonsMaster} from './municipality-polygons.js';
import {buildQuakeMapPng, type StationCoordIndex} from './quake-map.js';
import {buildRecordRainMapPng} from './record-rain-map.js';
import type {EewPolygonsMaster, RegionPolygons} from './region-fill.js';
import {buildRiverMapPng} from './river-map.js';
import {buildSedimentMapPng} from './sediment-map.js';
import {buildTornadoMapPng} from './tornado-map.js';
import {buildTsunamiMapPng} from './tsunami-map.js';
import type {CoastlineMaster, TsunamiZonesMaster} from './tsunami-zones.js';
import {buildTyphoonMapPng} from './typhoon-map.js';
import {buildVolcanoMapPng, type VolcanoesMaster} from './volcano-map.js';
import {buildWarningMapPng} from './warning-map.js';
import {buildPowerOutageMapPng} from './power-outage-map.js';
import {buildLightningMapPng} from './lightning-map.js';
import {buildHazardRiskMapPng} from './hazard-risk-map.js';
import {marineAreaRegions, type MarineAreasMaster} from './marine-areas.js';
import {
  buildMarineForecastMapPng,
  buildMarineWarningMapPng,
} from './marine-map.js';
import {buildTideMapPng} from './tide-map.js';
import {buildTrafficAnomalyMapPng} from './traffic-anomaly-map.js';
import {buildTelecomOutageMapPng} from './telecom-outage-map.js';
import {buildWeatherInfoMapPng} from './weather-info-map.js';
import {describeError, type LogFn} from '../../platform/log.js';

// 📡 地図生成サービス
export class MapService implements MapProvider {
  private readonly masterCache: MasterCache;
  private readonly getStartupMaster: () => MasterData;
  private readonly log: LogFn;
  private coordIndex: StationCoordIndex | null = null;
  private prefIndex: PrefStationIndex | null = null;
  /* ------------------
     描画の直列化キュー。EEW・地震・津波を優先し、待ち行列に
     上限を置く。/testの全種別投稿や通知バーストの後ろで
     速報の地図が何分も待つ事態と、待ち行列の無制限な
     膨張を防ぐためである。
     ------------------ */
  private renderQueue: {
    event: NotifiableEvent;
    priority: boolean;
    resolve: (v: OutgoingAttachment | null) => void;
  }[] = [];
  private rendering = false;
  private validatedCache = new Map<string, {source: unknown; value: unknown}>();

  constructor(
    masterCache: MasterCache,
    getStartupMaster: () => MasterData,
    log: LogFn = () => {},
  ) {
    this.masterCache = masterCache;
    this.getStartupMaster = getStartupMaster;
    this.log = log;
  }

  // 📦 震度観測点の座標索引と都道府県索引を用意する
  private async stationSets(): Promise<{
    coordIndex: StationCoordIndex;
    prefIndex: PrefStationIndex;
  } | null> {
    if (this.coordIndex && this.prefIndex) {
      return {coordIndex: this.coordIndex, prefIndex: this.prefIndex};
    }
    const startup = this.getStartupMaster();
    if (startup.stations.length > 0) {
      this.coordIndex = buildStationCoordIndex(startup.stations);
      this.prefIndex = buildPrefStationIndex(
        startup.stations,
        startup.stationPrefs,
      );
      return {coordIndex: this.coordIndex, prefIndex: this.prefIndex};
    }
    // 📥 起動時に未取得なら MasterCache 経由で遅延取得する
    const [stationsData, prefsData] = await Promise.all([
      this.masterCache.get('stations'),
      this.masterCache.get('station-prefs'),
    ]);
    const stations =
      (stationsData as {stations?: MasterData['stations']} | null)?.stations ??
      [];
    const prefs =
      (prefsData as {prefs?: Record<string, string>} | null)?.prefs ?? {};
    if (stations.length === 0) return null;
    this.coordIndex = buildStationCoordIndex(stations);
    this.prefIndex = buildPrefStationIndex(stations, prefs);
    return {coordIndex: this.coordIndex, prefIndex: this.prefIndex};
  }

  // 🗺️ 細分区域ポリゴン（eew-polygons）を用意する。形が不正な
  // 区域は落とし、使える区域が無ければ null（塗りなしで描く）
  private async regionPolygons(): Promise<RegionPolygons | null> {
    const data = (await this.masterCache.get(
      'eew-polygons',
    )) as EewPolygonsMaster | null;
    const regions = data?.regions;
    if (!regions || typeof regions !== 'object') return null;
    return this.validated('eew-polygons', data, () => {
      const valid: Record<string, EewPolygonsMaster['regions'][string]> = {};
      for (const [name, entry] of Object.entries(regions)) {
        if (
          entry &&
          Array.isArray(entry.polygons) &&
          entry.polygons.length > 0
        ) {
          valid[name] = entry;
        }
      }
      return Object.keys(valid).length > 0 ? valid : null;
    });
  }

  // 🗾 一次細分区域ポリゴン（primary-areas）を用意する。形が不正な
  // 区域は落とし、使える区域が無ければ null（最終段は発火しない）
  private async primaryAreas(): Promise<PrimaryAreasMaster | null> {
    const data = (await this.masterCache.get(
      'primary-areas',
    )) as PrimaryAreasMaster | null;
    const areas = data?.areas;
    if (!areas || typeof areas !== 'object') return null;
    return this.validated('primary-areas', data, () => {
      const valid: PrimaryAreasMaster['areas'] = {};
      for (const [code, entry] of Object.entries(areas)) {
        if (
          entry &&
          Array.isArray(entry.polygons) &&
          entry.polygons.length > 0
        ) {
          valid[code] = entry;
        }
      }
      return Object.keys(valid).length > 0 ? {areas: valid} : null;
    });
  }

  // 🏙️ 市区町村ポリゴン（municipality-polygons）を用意する。形が
  // 不正な市区町村は落とし、使えるものが無ければ null（土砂・
  // 避難の地図は代表点マーカーへ縮退する）
  private async municipalityPolygons(): Promise<
    MunicipalityPolygonsMaster['municipalities'] | null
  > {
    const data = (await this.masterCache.get(
      'municipality-polygons',
    )) as MunicipalityPolygonsMaster | null;
    const municipalities = data?.municipalities;
    if (!municipalities || typeof municipalities !== 'object') return null;
    return this.validated('municipality-polygons', data, () => {
      const valid: MunicipalityPolygonsMaster['municipalities'] = {};
      for (const [code, entry] of Object.entries(municipalities)) {
        if (
          entry &&
          Array.isArray(entry.polygons) &&
          entry.polygons.length > 0
        ) {
          valid[code] = entry;
        }
      }
      return Object.keys(valid).length > 0 ? valid : null;
    });
  }

  // 🚢 地方海上予報区ポリゴン（marine-areas）を海域名キーの
  // 区域表として用意する。マスターが引けない・使える海域が
  // 無ければ null（海上系の地図は付けない）
  private async marineRegions(): Promise<RegionPolygons | null> {
    const data = (await this.masterCache.get(
      'marine-areas',
    )) as MarineAreasMaster | null;
    return marineAreaRegions(data);
  }

  // 🗺️ 地図を生成する。実際の描画は直列化キューを通して
  // 1件ずつ実行する（呼び出し経路によらず描画は重ならない）
  async generate(event: NotifiableEvent): Promise<OutgoingAttachment | null> {
    const priority =
      event.kind === 'eew' ||
      event.kind === 'quake' ||
      event.kind === 'tsunami';
    if (this.renderQueue.length >= 64) {
      const dropIndex = this.renderQueue.findIndex(q => !q.priority);
      if (!priority || dropIndex < 0) {
        this.log(
          `地図生成の待ち行列が上限に達したため省略しました (kind=${event.kind})`,
        );
        return null;
      }
      const [dropped] = this.renderQueue.splice(dropIndex, 1);
      dropped.resolve(null);
    }
    return new Promise<OutgoingAttachment | null>(resolve => {
      const item = {event, priority, resolve};
      if (priority) {
        const firstNormal = this.renderQueue.findIndex(q => !q.priority);
        if (firstNormal < 0) this.renderQueue.push(item);
        else this.renderQueue.splice(firstNormal, 0, item);
      } else {
        this.renderQueue.push(item);
      }
      void this.pumpQueue();
    });
  }

  /*
   * ------------------
   * 待ち行列を1件ずつ処理する
   * ------------------
   */
  private async pumpQueue(): Promise<void> {
    if (this.rendering) return;
    this.rendering = true;
    try {
      for (;;) {
        const item = this.renderQueue.shift();
        if (!item) break;
        try {
          item.resolve(await this.generateNow(item.event));
        } catch {
          item.resolve(null);
        }
      }
    } finally {
      this.rendering = false;
    }
  }

  /* ------------------
     マスターの検証済み形を、元データが同じ間は再利用する。
     市区町村ポリゴン等は大きく、描画のたびに全件を走査して
     作り直すと通知経路を圧迫するためである。
     ------------------ */
  private validated<T>(name: string, source: unknown, build: () => T): T {
    const cached = this.validatedCache.get(name);
    if (cached && cached.source === source) return cached.value as T;
    const value = build();
    this.validatedCache.set(name, {source, value});
    return value;
  }

  // 🗺️ 実際の描画（直列化キューの内側でのみ呼ばれる）
  private async generateNow(
    event: NotifiableEvent,
  ): Promise<OutgoingAttachment | null> {
    try {
      if (event.kind === 'quake') {
        const sets = await this.stationSets();
        if (!sets) return null;
        const regions = await this.regionPolygons();
        const png = await buildQuakeMapPng(
          event as QuakeEvent,
          sets.coordIndex,
          {},
          regions,
          await this.municipalityPolygons(),
        );
        return png ? {name: 'quake-map.png', data: png} : null;
      }
      if (event.kind === 'eew') {
        const sets = await this.stationSets();
        if (!sets) return null;
        const regions = await this.regionPolygons();
        const png = await buildEewMapPng(
          event as EewEvent,
          sets.prefIndex,
          {},
          regions,
          await this.municipalityPolygons(),
        );
        return png ? {name: 'eew-map.png', data: png} : null;
      }
      if (event.kind === 'tsunami') {
        const zonesData = (await this.masterCache.get(
          'tsunami-zones',
        )) as TsunamiZonesMaster | null;
        if (!zonesData?.zones) return null;
        const coastlineData = (await this.masterCache.get(
          'coastline',
        )) as CoastlineMaster | null;
        const png = await buildTsunamiMapPng(
          event as TsunamiEvent,
          zonesData.zones,
          coastlineData?.zones ?? null,
        );
        return png ? {name: 'tsunami-map.png', data: png} : null;
      }
      if (event.kind === 'volcano') {
        const data = (await this.masterCache.get(
          'volcanoes',
        )) as VolcanoesMaster | null;
        // 🏙️ 対象市町村の代表点は画角の決定にだけ使う
        const muni = (await this.masterCache.get(
          'municipalities',
        )) as MunicipalitiesMaster | null;
        const png = await buildVolcanoMapPng(
          event as VolcanoEvent,
          data?.volcanoes ?? null,
          muni?.municipalities ?? null,
        );
        return png ? {name: 'volcano-map.png', data: png} : null;
      }
      if (event.kind === 'warning') {
        const regions = await this.regionPolygons();
        if (!regions) return null;
        const png = await buildWarningMapPng(
          event as WarningEvent,
          regions,
          await this.primaryAreas(),
          {},
          await this.municipalityPolygons(),
        );
        return png ? {name: 'warning-map.png', data: png} : null;
      }
      if (event.kind === 'tornado') {
        const regions = await this.regionPolygons();
        if (!regions) return null;
        const png = await buildTornadoMapPng(
          event as TornadoEvent,
          regions,
          await this.primaryAreas(),
          {},
          await this.municipalityPolygons(),
        );
        return png ? {name: 'tornado-map.png', data: png} : null;
      }
      if (event.kind === 'record-rain') {
        const regions = await this.regionPolygons();
        if (!regions) return null;
        const png = await buildRecordRainMapPng(
          event as RecordRainEvent,
          regions,
          await this.primaryAreas(),
          {},
          await this.municipalityPolygons(),
        );
        return png ? {name: 'record-rain-map.png', data: png} : null;
      }
      if (event.kind === 'linear-rain') {
        const regions = await this.regionPolygons();
        if (!regions) return null;
        const png = await buildLinearRainMapPng(
          event as LinearRainEvent,
          regions,
          await this.primaryAreas(),
          {},
          await this.municipalityPolygons(),
        );
        return png ? {name: 'linear-rain-map.png', data: png} : null;
      }
      if (event.kind === 'heat') {
        const regions = await this.regionPolygons();
        if (!regions) return null;
        const amedas = (await this.masterCache.get(
          'amedas',
        )) as AmedasMaster | null;
        const png = await buildHeatMapPng(
          event as HeatEvent,
          regions,
          amedas,
          {},
          await this.municipalityPolygons(),
        );
        return png ? {name: 'heat-map.png', data: png} : null;
      }
      if (event.kind === 'flood') {
        const data = (await this.masterCache.get(
          'rivers',
        )) as RiversMaster | null;
        const png = await buildFloodMapPng(
          event as FloodEvent,
          data?.rivers ?? null,
        );
        return png ? {name: 'flood-map.png', data: png} : null;
      }
      if (event.kind === 'typhoon') {
        const png = await buildTyphoonMapPng(event as TyphoonEvent);
        return png ? {name: 'typhoon-map.png', data: png} : null;
      }
      if (event.kind === 'river') {
        const data = (await this.masterCache.get(
          'rivers',
        )) as RiversMaster | null;
        const png = await buildRiverMapPng(event as RiverEvent, data ?? null);
        return png ? {name: 'river-map.png', data: png} : null;
      }
      if (event.kind === 'dam') {
        const data = (await this.masterCache.get(
          'rivers',
        )) as RiversMaster | null;
        const png = await buildDamMapPng(event as DamEvent, data ?? null);
        return png ? {name: 'dam-map.png', data: png} : null;
      }
      if (event.kind === 'sediment') {
        const data = (await this.masterCache.get(
          'municipalities',
        )) as MunicipalitiesMaster | null;
        const png = await buildSedimentMapPng(
          event as SedimentEvent,
          data?.municipalities ?? null,
          await this.municipalityPolygons(),
        );
        return png ? {name: 'sediment-map.png', data: png} : null;
      }
      if (event.kind === 'evacuation') {
        const data = (await this.masterCache.get(
          'municipalities',
        )) as MunicipalitiesMaster | null;
        const png = await buildEvacuationMapPng(
          event as EvacuationEvent,
          data?.municipalities ?? null,
          await this.municipalityPolygons(),
        );
        return png ? {name: 'evacuation-map.png', data: png} : null;
      }
      if (event.kind === 'weather-info') {
        const regions = await this.regionPolygons();
        if (!regions) return null;
        const png = await buildWeatherInfoMapPng(
          event as WeatherInfoEvent,
          regions,
          await this.primaryAreas(),
          {},
          await this.municipalityPolygons(),
        );
        return png ? {name: 'weather-info-map.png', data: png} : null;
      }
      if (event.kind === 'power-outage') {
        const data = (await this.masterCache.get(
          'municipalities',
        )) as MunicipalitiesMaster | null;
        const png = await buildPowerOutageMapPng(
          event as PowerOutageEvent,
          data?.municipalities ?? null,
          await this.municipalityPolygons(),
        );
        return png ? {name: 'power-outage-map.png', data: png} : null;
      }
      if (event.kind === 'lightning') {
        const data = (await this.masterCache.get(
          'municipalities',
        )) as MunicipalitiesMaster | null;
        const png = await buildLightningMapPng(
          event as LightningEvent,
          data?.municipalities ?? null,
          await this.municipalityPolygons(),
        );
        return png ? {name: 'lightning-map.png', data: png} : null;
      }
      if (event.kind === 'hazard-risk') {
        const data = (await this.masterCache.get(
          'municipalities',
        )) as MunicipalitiesMaster | null;
        const png = await buildHazardRiskMapPng(
          event as HazardRiskEvent,
          data?.municipalities ?? null,
          await this.municipalityPolygons(),
        );
        return png ? {name: 'hazard-risk-map.png', data: png} : null;
      }
      if (event.kind === 'marine-warning') {
        const regions = await this.marineRegions();
        if (!regions) return null;
        const png = await buildMarineWarningMapPng(
          event as MarineWarningEvent,
          regions,
        );
        return png ? {name: 'marine-warning-map.png', data: png} : null;
      }
      if (event.kind === 'marine-forecast') {
        const regions = await this.marineRegions();
        if (!regions) return null;
        const png = await buildMarineForecastMapPng(
          event as MarineForecastEvent,
          regions,
        );
        return png ? {name: 'marine-forecast-map.png', data: png} : null;
      }
      if (event.kind === 'tide') {
        // 🌊 潮位は観測点の座標をイベント自身が持つため、
        // マスター引きなしでマーカー地図を描く
        const png = await buildTideMapPng(event as TideEvent);
        return png ? {name: 'tide-map.png', data: png} : null;
      }
      if (event.kind === 'traffic-anomaly') {
        // 🚗 交通量異常は観測点の座標をイベント自身が持つ。
        // 所在地市町村の併記のために市区町村ポリゴンだけ渡す
        // （座標からの逆引きはビルダー側）
        const png = await buildTrafficAnomalyMapPng(
          event as TrafficAnomalyEvent,
          {},
          await this.municipalityPolygons(),
        );
        return png ? {name: 'traffic-anomaly-map.png', data: png} : null;
      }
      if (event.kind === 'telecom-outage') {
        const regions = await this.regionPolygons();
        if (!regions) return null;
        const png = await buildTelecomOutageMapPng(
          event as TelecomOutageEvent,
          regions,
          {},
          await this.municipalityPolygons(),
        );
        return png ? {name: 'telecom-outage-map.png', data: png} : null;
      }
      return null;
    } catch (err) {
      this.log(
        `地図の生成に失敗しました (kind=${event.kind}): ${describeError(err)}`,
      );
      return null;
    }
  }
}
