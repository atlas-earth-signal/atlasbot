// ==========================================
// 📦 マスターデータの読み込み
// ==========================================
import type {AtlasClient} from './atlas/client.js';
import type {MasterDatasetInfo} from './types.js';
import {describeError} from '../platform/log.js';

// 📦 ATLAS のマスターデータ（観測点・地理情報）の読み込み。
// 起動時に索引と、基盤フェーズで参照するデータセット（震度観測点・
// 観測点→都道府県）を取得してメモリに保持する。地図描画などの
// フェーズ2機能が使う土台であり、取得失敗は致命的でない（警告のみ）。

export interface MasterData {
  // 📦 データセットの索引
  index: MasterDatasetInfo[];
  // 📍 震度観測点（{ addr, lat, lon }）
  stations: {addr: string; lat: number; lon: number}[];
  // 📍 観測点名 → 都道府県
  stationPrefs: Record<string, string>;
  // 🕐 読み込み時刻。未取得なら null
  loadedAt: string | null;
}

// 🔢 マスターデータセットの表示名と表示順（/status の件数一覧用）。
// ATLAS が配信する45データセットのうち、/status で表示する固定の
// 12データセットを固定の並びで示す（全データセットではない）
export const MASTER_DATASET_LABELS: Record<string, string> = {
  stations: '震度観測点',
  'station-prefs': '観測点→都道府県',
  'tsunami-stations': '津波観測点',
  'tsunami-zones': '津波予報区',
  coastline: '海岸線',
  'eew-polygons': 'EEW細分区域',
  volcanoes: '火山',
  rivers: '河川',
  amedas: 'アメダス',
  municipalities: '市区町村',
  'municipality-polygons': '市区町村境界',
  'primary-areas': '一次細分区域',
};

export const MASTER_DATASET_ORDER: readonly string[] = Object.keys(
  MASTER_DATASET_LABELS,
);

// 🔢 索引から件数表示の行（データセットごと1行）を作る。
// count が null（未取得）のものと、索引に無いものは「未取得」と表示する
export function masterCountLines(index: MasterDatasetInfo[]): string[] {
  const byName = new Map((index ?? []).map(d => [d.name, d]));
  return MASTER_DATASET_ORDER.map(name => {
    const label = MASTER_DATASET_LABELS[name];
    const info = byName.get(name);
    if (!info || info.count === null || info.count === undefined)
      return `${label}: 未取得`;
    return `${label}: ${info.count.toLocaleString('ja-JP')} 件`;
  });
}

// 📍 観測点名の正規化。自治体・防災科研の震度計には経路によって
// 末尾に「＊」（全角）や「*」（半角）が付く（例: 京丹波町本庄＊）。
// マスターの表記は＊無しのため、索引引きの前に末尾の＊を落として
// そろえる。表示名そのものは変えない（引き当て専用の正規化）
export function normalizeStationName(name: string): string {
  return name.replace(/[＊*]+$/u, '');
}

// 🔍 観測点名（addr）→ 座標の索引。地震イベントの points は名前しか
// 持たないため、地図描画ではこの索引で座標を引く
export function buildStationCoordIndex(
  stations: MasterData['stations'],
): Map<string, {lat: number; lon: number}> {
  const map = new Map<string, {lat: number; lon: number}>();
  const valid = (stations ?? []).filter(
    s =>
      typeof s?.addr === 'string' &&
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lon),
  );
  for (const s of valid) {
    map.set(s.addr, {lat: s.lat, lon: s.lon});
  }
  // 📍 マスター側に将来＊付き表記が入っても＊無しの名前で引ける
  // よう、正規化名の別名も登録する。＊無しの実在エントリがある
  // 場合はそちらを優先し、別名で上書きしない
  for (const s of valid) {
    const normalized = normalizeStationName(s.addr);
    if (normalized !== s.addr && !map.has(normalized)) {
      map.set(normalized, {lat: s.lat, lon: s.lon});
    }
  }
  return map;
}

// ------------------------------------------
// 📦 マスターデータの遅延取得とキャッシュ
// ------------------------------------------
// 🔄 マスターデータの遅延取得＋メモリキャッシュ。
// 地図描画で使うデータセット（coastline / tsunami-zones 等）は大きく、
// 起動時に全て読み込む必要はないため、初回利用時に ATLAS から取得して
// 以後はメモリに保持する。取得失敗時は null を返し、次回利用時に
// 再試行する（失敗をキャッシュしない）。
export class MasterCache {
  private cache = new Map<string, unknown>();
  private inflight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly client: AtlasClient,
    private readonly log: (message: string) => void = () => {},
  ) {}

  // 📌 起動時取得済みのデータセットをキャッシュへ種まきする
  seed(name: string, data: unknown): void {
    this.cache.set(name, data);
  }

  async get<T = unknown>(name: string): Promise<T | null> {
    if (this.cache.has(name)) return this.cache.get(name) as T;
    const pending = this.inflight.get(name);
    if (pending) return pending as Promise<T | null>;
    const p = (async (): Promise<unknown> => {
      try {
        const data = await this.client.getMaster(name);
        this.cache.set(name, data);
        return data;
      } catch (err) {
        this.log(
          `マスターデータ ${name} の取得に失敗しました: ${describeError(err)}`,
        );
        return null;
      } finally {
        this.inflight.delete(name);
      }
    })();
    this.inflight.set(name, p);
    return p as Promise<T | null>;
  }

  // 📌 キャッシュ済みかどうか（テスト・診断用）
  has(name: string): boolean {
    return this.cache.has(name);
  }
}

// ------------------------------------------
// 📦 起動時のマスターデータ読み込み
// ------------------------------------------
export async function loadMasterData(
  client: AtlasClient,
  log: (message: string) => void = () => {},
): Promise<MasterData> {
  const data: MasterData = {
    index: [],
    stations: [],
    stationPrefs: {},
    loadedAt: null,
  };
  try {
    data.index = await client.getMasterIndex();
  } catch (err) {
    log(`マスターデータ索引の取得に失敗しました: ${describeError(err)}`);
    return data;
  }
  try {
    const stations = await client.getMaster<{stations: MasterData['stations']}>(
      'stations',
    );
    data.stations = stations.stations ?? [];
  } catch (err) {
    log(`震度観測点の取得に失敗しました: ${describeError(err)}`);
  }
  try {
    const prefs = await client.getMaster<{prefs: Record<string, string>}>(
      'station-prefs',
    );
    data.stationPrefs = prefs.prefs ?? {};
  } catch (err) {
    log(`観測点→都道府県の取得に失敗しました: ${describeError(err)}`);
  }
  data.loadedAt = new Date().toISOString();
  log(
    `マスターデータを読み込みました（索引 ${data.index.length} 件、震度観測点 ${data.stations.length} 件、都道府県対応 ${Object.keys(data.stationPrefs).length} 件）`,
  );
  return data;
}
