// ==========================================
// 🌡️ 熱中症警戒アラートレポート形式マップ（1280×720）
// ==========================================
// 📌 対象都道府県の EEW 細分区域を全て、レベルの色で塗る。
// 📌 地点別の日最高 WBGT は、ハブが全地点分を運ぶようになった
// ため、AMeDAS 観測所表で座標解決できた地点を全て、値の帯の
// 色のドット（ドット内は値）で打つ。解決できない地点名は
// 推測で置かず落とす。地点別値が無いイベントは
// 日最高地点1点だけを置く。
// 📌 都道府県の区域が引けず、地点マーカーも置けない場合は
// null（Embed のみ）。北海道のように区域名が都道府県より細か
// い場合は区域名からの解決も試す。
// 📌 解除は淡色で塗る（警報の解除と同じ扱い）。
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {heatTargetLine} from '../../domain/presentation/heat.js';
import type {HeatEvent} from '../../domain/types.js';
import {
  fillSpecForRegions,
  prefRegionNames,
  regionAnchors,
  resolveAreaRegions,
} from './area-fill.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  isValidCoord,
  OVERVIEW_Y,
  fittedPanelBottom,
  panelYsFor,
  type MapPoint,
  type PanelGaugeSpec,
  type ReportPanelItem,
} from './core.js';
import type {MunicipalityPolygonsMaster} from './municipality-polygons.js';
import {pointInPolygon, type RegionPolygons} from './region-fill.js';

// 📦 ATLAS /v1/master/amedas の形式（気象庁 amedastable.json 原表。
// 座標は [度, 分] の組）
export interface AmedasMaster {
  [code: string]: {
    kjName?: string;
    lat?: [number, number];
    lon?: [number, number];
  };
}

// 🎨 レベルごとの塗り色（Embed の heatColor と同じ段階）
export const HEAT_LEVEL_COLORS: Record<number, string> = {
  3: '#8e24aa',
  2: '#d32f2f',
  1: '#ef6c00',
};
// 🎨 解除時の淡色
export const HEAT_RELEASED_COLOR = '#90a4ae';

// 📍 [度, 分] の組を十進度へ
export function amedasDecimal(
  pair: [number, number] | undefined,
): number | null {
  if (!Array.isArray(pair) || pair.length !== 2) return null;
  const [deg, min] = pair;
  if (!Number.isFinite(deg) || !Number.isFinite(min)) return null;
  return deg + min / 60;
}

/**
 * 📍 日最高 WBGT の地点名を AMeDAS 観測所表で座標解決する。
 * 同名の観測所が複数ある場合は、対象区域内にあるものを優先し、
 * 次に区域の中心へ近いものを選ぶ。引けなければ null。
 */
export function resolveAmedasStation(
  amedas: AmedasMaster | null,
  stationName: string | null,
  regions: RegionPolygons | null,
  regionNames: string[],
): {name: string; lat: number; lon: number} | null {
  if (!amedas || !stationName) return null;
  const candidates: {name: string; lat: number; lon: number}[] = [];
  for (const entry of Object.values(amedas)) {
    if (!entry || entry.kjName !== stationName) continue;
    const lat = amedasDecimal(entry.lat);
    const lon = amedasDecimal(entry.lon);
    if (lat === null || lon === null || !isValidCoord(lat, lon)) continue;
    candidates.push({name: stationName, lat, lon});
  }
  if (candidates.length === 0) return null;
  if (candidates.length === 1 || !regions || regionNames.length === 0)
    return candidates[0];
  // 📌 対象区域内にある観測所を優先する
  for (const c of candidates) {
    for (const name of regionNames) {
      const entry = regions[name];
      if (entry && pointInPolygon(c.lon, c.lat, entry.polygons)) return c;
    }
  }
  // 📌 無ければ区域の外接矩形の中心へ最も近い観測所
  const anchors = regionAnchors(regions, regionNames);
  if (anchors.length > 0) {
    const clat = anchors.reduce((s, a) => s + a.lat, 0) / anchors.length;
    const clon = anchors.reduce((s, a) => s + a.lon, 0) / anchors.length;
    let best = candidates[0];
    let bestD = Infinity;
    for (const c of candidates) {
      const d = (c.lat - clat) ** 2 + (c.lon - clon) ** 2;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }
  return candidates[0];
}

// 🎨 WBGT の帯ごとのドット色（環境省の暑さ指数の目安の段階:
// 31以上=危険 / 28–31=厳重警戒 / 25–28=警戒 / 21–25=注意 /
// 21未満=ほぼ安全）
export function wbgtBandColor(wbgt: number): string {
  if (wbgt >= 31) return '#d32f2f';
  if (wbgt >= 28) return '#ef6c00';
  if (wbgt >= 25) return '#fdd835';
  if (wbgt >= 21) return '#42a5f5';
  return '#90a4ae';
}

// 📝 ドット内に出す WBGT 値の表記。ドット径に収まる3文字まで
// （整数はそのまま、小数は小数1桁）。収まらない場合は空文字
// （ドット自体は帯色で打ち、値は地点名ラベルとパネルが担う）
export function wbgtMarkerLabel(wbgt: number): string {
  const s = Number.isInteger(wbgt) ? String(wbgt) : wbgt.toFixed(1);
  return s.length <= 3 ? s : '';
}

// 📍 座標解決できた地点1件
export interface HeatStationPoint {
  name: string;
  lat: number;
  lon: number;
  wbgt: number;
}

/**
 * 📍 イベントの地点別 WBGT を AMeDAS 観測所表で座標解決する。
 * 解決規則は日最高地点と同じ（対象区域内を優先、同名の決着は
 * 既存の仕組みに委ねる）。引けない地点名は落とす（推測で
 * 置かない）。並びはイベントの保持順（値の降順）を保つ。
 */
export function resolveHeatStations(
  amedas: AmedasMaster | null,
  e: HeatEvent,
  regions: RegionPolygons | null,
  regionNames: string[],
): HeatStationPoint[] {
  if (!amedas || !Array.isArray(e.stations)) return [];
  const out: HeatStationPoint[] = [];
  for (const s of e.stations) {
    if (
      !s ||
      typeof s.name !== 'string' ||
      typeof s.wbgt !== 'number' ||
      !Number.isFinite(s.wbgt)
    )
      continue;
    const resolved = resolveAmedasStation(amedas, s.name, regions, regionNames);
    if (!resolved) continue;
    out.push({
      name: s.name,
      lat: resolved.lat,
      lon: resolved.lon,
      wbgt: s.wbgt,
    });
  }
  return out;
}

// 📍 地点ドット群を地図の点にする。最高地点は一回り大きくし、
// ラベル付けの優先度（rank）は値の順に付ける。地点名ラベルは
// エンジン側の配置規則（重なり回避・72px 上限）が付けられる
// 範囲だけに付く
export function heatStationPoints(stations: HeatStationPoint[]): MapPoint[] {
  return stations.map((s, i) => {
    const color = wbgtBandColor(s.wbgt);
    return {
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      rank: 1000 - i,
      radius: i === 0 ? 12 : 10,
      color,
      markerLabel: wbgtMarkerLabel(s.wbgt),
      darkLabel: color === '#fdd835',
    };
  });
}

// 📏 WBGT ゲージの境界（環境省の暑さ指数の目安: 注意 21 /
// 警戒 25 / 厳重警戒 28 / 危険 31）。color はその境界より上
// の帯の色で、地点ドットの帯色（wbgtBandColor）と同じ段階
const WBGT_BANDS = [
  {value: 21, label: '注意 21', aboveColor: '#42a5f5'},
  {value: 25, label: '警戒 25', aboveColor: '#fdd835'},
  {value: 28, label: '厳重警戒 28', aboveColor: '#ef6c00'},
  {value: 31, label: '危険 31', aboveColor: '#d32f2f'},
] as const;

/**
 * 📏 WBGT ゲージの指定を作る（純粋関数）。イベントは日最高
 * WBGT（数値）を運ぶため数値ゲージにできる。出せるのは
 * 未解除で日最高 WBGT がある場合だけとし、それ以外は null
 * （通常表示に戻す）。スケールは境界の幅（21–31）の両端に
 * 25% の余白を取る（河川ゲージと同じ作法）
 */
export function heatWbgtGaugeSpec(
  e: Pick<HeatEvent, 'maxWbgt' | 'released'>,
): PanelGaugeSpec | null {
  if (e.released) return null;
  const v = e.maxWbgt;
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const lo = WBGT_BANDS[0].value;
  const hi = WBGT_BANDS[WBGT_BANDS.length - 1].value;
  const pad = (hi - lo) * 0.25;
  return {
    min: lo - pad,
    max: hi + pad,
    baseColor: '#90a4ae',
    boundaries: WBGT_BANDS.map(b => ({
      value: b.value,
      label: b.label,
      color: b.aboveColor,
    })),
    current: v,
    currentLabel: `現在 ${v}`,
  };
}

// 📋 熱中症レポートのパネル項目
// 📌 地点ドットは座標解決できた地点だけが描かれる。解決できな
// かった地点がある場合と、パネルに名前が出る最高地点が描かれ
// ていない場合は、その旨を注記に残す（無言で落とさない）
export function heatPanelItems(
  e: HeatEvent,
  opts: {unresolvedStationCount?: number; maxStationUndrawn?: boolean} = {},
): ReportPanelItem[] {
  const color =
    e.released || e.level <= 0
      ? HEAT_RELEASED_COLOR
      : (HEAT_LEVEL_COLORS[e.level] ?? '#757575');
  const items: ReportPanelItem[] = [];
  if (e.maxWbgt !== null && e.maxWbgt !== undefined) {
    items.push({
      label: '日最高WBGT',
      sub: 'Max WBGT',
      values: [`${e.maxWbgt}`],
      kind: 'big',
      color,
    });
  } else {
    items.push({
      label: '熱中症警戒',
      sub: 'Heat Alert',
      values: [e.levelName || '熱中症警戒アラート'],
      kind: 'grade',
      color,
    });
  }
  items.push({
    label: '発表日時',
    sub: 'Date',
    values: dateValues(isoToJstLabel(e.reportDatetime)),
    kind: 'date',
  });
  items.push({
    label: '地域',
    sub: 'Area',
    values: [e.areaName],
    kind: 'epicenter',
    note: e.prefName && e.prefName !== e.areaName ? e.prefName : undefined,
  });
  const targets = heatTargetLine(e);
  if (targets) {
    items.push({
      label: '対象日',
      sub: 'Target Days',
      values: [targets],
      kind: 'epicenter',
    });
  }
  if (e.maxWbgtStation) {
    items.push({
      label: '最高地点',
      sub: 'Max Station',
      values: [e.maxWbgtStation],
      kind: 'value',
    });
  }
  // 📌 未解決地点の注記は最高地点の項目へ、無ければヒーローへ
  // 付ける（件数注記があれば最高地点の未描画もその中に含まれ
  // るため、件数側を優先する）
  const unresolvedStationCount = opts.unresolvedStationCount ?? 0;
  let stationNote: string | undefined;
  if (unresolvedStationCount > 0) {
    stationNote = `${unresolvedStationCount}地点は位置を特定できず表示していません`;
  } else if (opts.maxStationUndrawn) {
    stationNote = '最高地点は位置を特定できず表示していません';
  }
  if (stationNote) {
    const target = items.find(i => i.label === '最高地点') ?? items[0];
    if (target) target.note = stationNote;
  }
  // 📏 WBGT ゲージはヒーロー（日最高 WBGT の数値）の直下に
  // 補完として置く。対象日を落としても概観図へあふれる
  // 場合はゲージごと落とす
  const spec = heatWbgtGaugeSpec(e);
  if (spec) {
    items.splice(1, 0, {
      label: '暑さ指数',
      sub: 'WBGT',
      values: [],
      kind: 'gauge',
      gauge: spec,
    });
  }
  const fitted = dropPanelItemsToFit(items, i => i.label === '対象日');
  if (spec && fittedPanelBottom(fitted) > OVERVIEW_Y) {
    return dropPanelItemsToFit(
      fitted.filter(i => i.kind !== 'gauge'),
      i => i.label === '対象日',
    );
  }
  return fitted;
}

/**
 * 🌡️ 熱中症警戒アラートレポート形式マップの PNG を生成する。
 * 区域も地点も特定できなければ null。
 */
export async function buildHeatMapPng(
  e: HeatEvent,
  regions: RegionPolygons | null,
  amedas: AmedasMaster | null,
  opts: {now?: Date} = {},
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
): Promise<Buffer | null> {
  if (!regions) return null;
  // 📌 塗る区域: 都道府県の全区域 → 引けなければ区域名から解決
  let matched = prefRegionNames(regions, e.prefName);
  if (matched.length === 0) matched = resolveAreaRegions(regions, e.areaName);
  // 📌 地点ドット: 地点別 WBGT があれば解決できた全地点を打ち、
  // 無ければ日最高地点1点だけを置く
  const resolvedStations = resolveHeatStations(amedas, e, regions, matched);
  const stationPoints = heatStationPoints(resolvedStations);
  const station =
    stationPoints.length === 0
      ? resolveAmedasStation(amedas, e.maxWbgtStation, regions, matched)
      : null;
  // 📌 パネル注記用: 解決できなかった地点数（解決側と同じ条件
  // で有効な地点行を数える）と、最高地点がドットに無いか
  const validStationCount = (
    Array.isArray(e.stations) ? e.stations : []
  ).filter(
    s =>
      s &&
      typeof s.name === 'string' &&
      typeof s.wbgt === 'number' &&
      Number.isFinite(s.wbgt),
  ).length;
  const unresolvedStationCount = validStationCount - resolvedStations.length;
  const maxStationDrawn =
    !e.maxWbgtStation ||
    stationPoints.some(p => p.name === e.maxWbgtStation) ||
    station?.name === e.maxWbgtStation;
  if (matched.length === 0 && stationPoints.length === 0 && !station)
    return null;
  const color =
    e.released || e.level <= 0
      ? HEAT_RELEASED_COLOR
      : (HEAT_LEVEL_COLORS[e.level] ?? '#757575');
  const points: MapPoint[] =
    stationPoints.length > 0
      ? stationPoints
      : station
        ? [
            {
              name: station.name,
              lat: station.lat,
              lon: station.lon,
              rank: 100,
              radius: 11,
              color: '#b71c1c',
              markerLabel: '',
              darkLabel: false,
            },
          ]
        : [];
  const items = heatPanelItems(e, {
    unresolvedStationCount,
    maxStationUndrawn: !maxStationDrawn,
  });
  return assembleReportMap({
    titleMain: e.levelName || '熱中症警戒アラート',
    titleSub: 'Heat Stroke Alert',
    issueTime: isoToJstLabel(e.reportDatetime),
    points,
    hypo: null,
    viewCoords: regionAnchors(regions, matched),
    panelItems: items,
    panelYs: panelYsFor(items),
    credit:
      '地図: 国土地理院 / 熱中症: 環境省熱中症予防情報サイトからの提供情報を利用｜ATLAS 編集電文',
    labelMode: 'plan',
    regionFill: fillSpecForRegions(regions, matched, color),
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
