// ==========================================
// 📚 EEW 細分区域の代表座標の導出
// ==========================================
// 座標リソースは ATLAS マスターデータ（stations + station-prefs）
// から組み立てた索引を使う。
//
// 📍 導出規則（地域名の構造を利用する）:
// - 地域名から都道府県の接頭辞と末尾の「地方」を除いた残りを
//   「・」で分け、各要素を「地名キーワード」と「方角」に分解する
// - キーワードがある場合は、その都道府県の観測点のうち地点名に
//   キーワードを含むものを候補群とする
// - 方角もある場合は、観測点群の中央値を境に方角側の部分集合を
//   候補群とする
// - 東京都の「23区」は、都の観測点のうち地点名に「区」を含む
//   ものを候補群とする（特例）
// - 代表座標は候補群の重心そのものではなく、重心に最も近い
//   観測点の座標とする。重心は沿岸・島嶼の地域では海上に落ちる
//   ことがある（熊本県天草・芦北で重心が八代海に出るのが実例）。
//   実在の観測点を採れば、代表点は必ず地域内の
//   陸上にあることが保証される
//
// 📍 代表座標はあくまで「その地域のおおよその位置」を示す概略値で、
// 地図上のマーカー配置専用である。導出できない地域は推測で置かず
// null を返し、呼び出し側で描画対象から外す（誤った位置に置く
// より出さない方が正しい）。
import type {EewEvent} from '../../domain/types.js';

export interface PrefStation {
  // 📝 観測点名
  name: string;
  // 📍 緯度
  lat: number;
  // 📍 経度
  lon: number;
}

// 📍 都道府県名 → その都道府県の観測点（座標つき）の一覧
export type PrefStationIndex = ReadonlyMap<string, PrefStation[]>;

// ------------------------------------------
// 📦 索引の構築
// ------------------------------------------
/**
 * 📦 ATLAS マスターデータ（震度観測点と観測点→都道府県）から索引を作る。
 * station-prefs のキーは観測点名で、座標は stations の addr で引く。
 */
export function buildPrefStationIndex(
  stations: {addr: string; lat: number; lon: number}[],
  stationPrefs: Record<string, string>,
): PrefStationIndex {
  const coordByName = new Map<string, {lat: number; lon: number}>();
  for (const s of stations ?? []) {
    if (
      typeof s?.addr === 'string' &&
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lon)
    ) {
      coordByName.set(s.addr, {lat: s.lat, lon: s.lon});
    }
  }
  const map = new Map<string, PrefStation[]>();
  for (const [name, pref] of Object.entries(stationPrefs ?? {})) {
    if (typeof pref !== 'string' || pref === '') continue;
    const coord = coordByName.get(name);
    if (!coord) continue;
    const list = map.get(pref) ?? [];
    list.push({name, lat: coord.lat, lon: coord.lon});
    map.set(pref, list);
  }
  return map;
}

// 🔍 都道府県の正式名 → 接頭辞照合用の短縮形（北海道は正式名のまま）
function prefCore(full: string): string {
  if (full === '北海道') return full;
  return full.replace(/(県|府|都)$/, '');
}

function prefByCore(index: PrefStationIndex): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const full of index.keys()) {
    map.set(full, full);
    map.set(prefCore(full), full);
  }
  return map;
}

/** 都道府県名を正式名へ正規化する。未知の表記は null。 */
export function normalizeEewPref(
  index: PrefStationIndex,
  pref: string | null | undefined,
): string | null {
  if (typeof pref !== 'string') return null;
  const s = pref.trim();
  if (s === '') return null;
  return prefByCore(index).get(s) ?? null;
}

// 地域名の先頭から都道府県を割り出す（pref が引けない場合の補助）
function prefFromAreaName(
  index: PrefStationIndex,
  areaName: string,
): string | null {
  for (const full of index.keys()) {
    if (areaName.startsWith(full) || areaName.startsWith(prefCore(full)))
      return full;
  }
  return null;
}

// ------------------------------------------
// 📍 地域名の分解（キーワード + 方角）
// ------------------------------------------
const DIRECTIONS = [
  '北東部',
  '北西部',
  '南東部',
  '南西部',
  '北部',
  '南部',
  '東部',
  '西部',
  '中部',
] as const;
type Direction = (typeof DIRECTIONS)[number];

interface AreaComponent {
  // 📝 地名キーワード（無ければ null）
  keyword: string | null;
  // 📍 方角（無ければ null）
  direction: Direction | null;
}

function parseComponent(comp: string): AreaComponent {
  for (const dir of DIRECTIONS) {
    if (comp === dir) return {keyword: null, direction: dir};
    if (comp.length > dir.length && comp.endsWith(dir)) {
      return {keyword: comp.slice(0, -dir.length), direction: dir};
    }
  }
  return {keyword: comp, direction: null};
}

function centroid(points: PrefStation[]): {lat: number; lon: number} {
  const lat = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const lon = points.reduce((s, p) => s + p.lon, 0) / points.length;
  return {
    lat: Math.round(lat * 10000) / 10000,
    lon: Math.round(lon * 10000) / 10000,
  };
}

// 📍 候補群の重心に最も近い観測点の座標（代表点）。同距離の
// 場合は候補群の並び順で最初のものを採る（決定的）
function medoidCoord(points: PrefStation[]): {lat: number; lon: number} {
  const c = centroid(points);
  let best = points[0];
  let bestD = Infinity;
  for (const p of points) {
    const d = (p.lat - c.lat) ** 2 + (p.lon - c.lon) ** 2;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return {lat: best.lat, lon: best.lon};
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor(q * sorted.length)),
  );
  return sorted[idx];
}

// 観測点群を方角側の部分集合に絞る。境は観測点群自身の中央値
function directionalSubset(
  points: PrefStation[],
  dir: Direction,
): PrefStation[] {
  const medLat = median(points.map(p => p.lat));
  const medLon = median(points.map(p => p.lon));
  const north = (p: PrefStation) => p.lat >= medLat;
  const south = (p: PrefStation) => p.lat < medLat;
  const east = (p: PrefStation) => p.lon >= medLon;
  const west = (p: PrefStation) => p.lon < medLon;
  switch (dir) {
    case '北部':
      return points.filter(north);
    case '南部':
      return points.filter(south);
    case '東部':
      return points.filter(east);
    case '西部':
      return points.filter(west);
    case '北東部':
      return points.filter(p => north(p) && east(p));
    case '北西部':
      return points.filter(p => north(p) && west(p));
    case '南東部':
      return points.filter(p => south(p) && east(p));
    case '南西部':
      return points.filter(p => south(p) && west(p));
    case '中部': {
      const latLo = percentile(
        points.map(p => p.lat),
        1 / 3,
      );
      const latHi = percentile(
        points.map(p => p.lat),
        2 / 3,
      );
      const lonLo = percentile(
        points.map(p => p.lon),
        1 / 3,
      );
      const lonHi = percentile(
        points.map(p => p.lon),
        2 / 3,
      );
      return points.filter(
        p =>
          p.lat >= latLo && p.lat <= latHi && p.lon >= lonLo && p.lon <= lonHi,
      );
    }
  }
}

// ------------------------------------------
// 📍 地域の代表座標
// ------------------------------------------
/**
 * 📍 EEW の細分区域1件の代表座標を導出する。導出できなければ null
 * （呼び出し側は描画対象から外す）。規則はファイル冒頭のとおり。
 */
export function resolveEewAreaCoord(
  index: PrefStationIndex,
  prefInput: string | null | undefined,
  areaName: string,
): {lat: number; lon: number} | null {
  if (typeof areaName !== 'string' || areaName.trim() === '') return null;
  const pref =
    normalizeEewPref(index, prefInput) ?? prefFromAreaName(index, areaName);
  if (!pref) return null;
  const pool0 = index.get(pref);
  if (!pool0 || pool0.length === 0) return null;

  let core = areaName.trim();
  if (core.startsWith(pref)) core = core.slice(pref.length);
  else if (core.startsWith(prefCore(pref)))
    core = core.slice(prefCore(pref).length);
  if (core.endsWith('地方')) core = core.slice(0, -'地方'.length);
  core = core.replace(/[０-９]/g, c =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );
  if (core === '') return null;

  // 📍 特例: 東京都の「23区」は区部の観測点を候補群とする
  if (core === '23区') {
    const wards = pool0.filter(s => s.name.includes('区'));
    return wards.length >= 3 ? medoidCoord(wards) : null;
  }

  const components = core
    .split('・')
    .filter(c => c !== '')
    .map(parseComponent);
  const keywords = components.flatMap(c => (c.keyword ? [c.keyword] : []));
  const directions = components.flatMap(c =>
    c.direction ? [c.direction] : [],
  );

  let pool = pool0;
  if (keywords.length > 0) {
    const matched = pool0.filter(s => keywords.some(k => s.name.includes(k)));
    if (matched.length === 0) return null;
    pool = matched;
  }
  if (directions.length > 0) {
    const dir = directions[directions.length - 1];
    const subset = directionalSubset(pool, dir);
    if (subset.length >= 3) {
      pool = subset;
    } else if (keywords.length === 0) {
      // 📍 方角だけの地域で部分集合が少なすぎる場合は導出しない
      return null;
    }
  }
  if (pool.length === 0) return null;
  return medoidCoord(pool);
}

// ------------------------------------------
// 📍 EEW 全地域の解決
// ------------------------------------------
export interface EewAreaPoint {
  // 📝 都道府県名
  pref: string;
  // 📝 地域名
  name: string;
  // 📌 予想震度（下限）
  scale: number;
  // 🔢 予想震度の上限。99 は「〜程度以上」（下限のみ判明）
  scaleTo: number | null;
  // 📌 「程度以上」（下限のみ判明）かどうか
  openEnded: boolean;
  // 📍 代表座標の緯度
  lat: number;
  // 📍 代表座標の経度
  lon: number;
}

/**
 * 📍 EEW イベントの対象地域（areaScales）を代表座標つきの点へ変換する。
 * 同名地域は最大震度のものを残す。座標を導出できなかった地域名は
 * unresolved に集める。
 */
export function resolveEewAreaPoints(
  index: PrefStationIndex,
  eew: Pick<EewEvent, 'areaScales'>,
): {points: EewAreaPoint[]; unresolved: string[]} {
  const byName = new Map<string, EewEvent['areaScales'][number]>();
  for (const a of eew.areaScales ?? []) {
    if (!a || typeof a.name !== 'string' || a.name === '' || !(a.scale > 0))
      continue;
    const prev = byName.get(a.name);
    if (!prev || a.scale > prev.scale) byName.set(a.name, a);
  }
  const points: EewAreaPoint[] = [];
  const unresolved: string[] = [];
  for (const a of byName.values()) {
    const coord = resolveEewAreaCoord(index, a.pref, a.name);
    if (!coord) {
      unresolved.push(a.name);
      continue;
    }
    points.push({
      pref: a.pref,
      name: a.name,
      scale: a.scale,
      scaleTo: typeof a.scaleTo === 'number' ? a.scaleTo : null,
      openEnded: a.scaleTo === 99,
      lat: coord.lat,
      lon: coord.lon,
    });
  }
  points.sort((x, y) => y.scale - x.scale || (x.name < y.name ? -1 : 1));
  return {points, unresolved};
}

// ------------------------------------------
// 📍 震源地域のフォールバック（地域別震度が無い電文向け）
// ------------------------------------------
// 📌 予報級の EEW では ATLAS の areaScales が空で届くことがある
// （P2P 556 は警報対象のみ、Wolfx の WarnArea は警報寄り、DMDSS の
// 予報電文は地域別の行にならない）。そのままだと地図に震源の × しか
// 出ず、推定最大震度のマーカーがどこにも描かれない。
// 📌 そこで、地域が1件も解決できない場合に限り、電文の見出し
// （震源地名＋推定最大震度）の範囲内で、震源地域の代表座標に
// 推定最大震度の点を1件だけ補う。他の地域は推測で足さない。
// 震源地名から候補形を決まった順に試し、最初に解決できた形を採る:
//  1. 震源地名そのまま（都道府県・「地方」の処理は解決側が行う）
//  2. 先頭の都道府県を pref として分離した形
//  3. 末尾の「地方」を落とした形
// どれも解決できなければ null（推測で位置を作らない）。

// 🔍 震源地名の先頭にある都道府県（正式名）を返す。無ければ null
function prefPrefixOf(index: PrefStationIndex, s: string): string | null {
  for (const full of index.keys()) {
    if (s.startsWith(full) || s.startsWith(prefCore(full))) return full;
  }
  return null;
}

// 🔍 震源地名から (pref, 地域名) の候補を決まった順に列挙する
function hypocenterCandidates(
  index: PrefStationIndex,
  hypocenter: string,
): {pref: string | null; name: string}[] {
  const candidates: {pref: string | null; name: string}[] = [
    {pref: null, name: hypocenter},
  ];
  // 📌 都道府県の分離は、正式名→短縮形の順に、最も長い接頭辞を1つだけ採る
  const prefs = [...index.keys()].sort(
    (a, b) => b.length - a.length || (a < b ? -1 : 1),
  );
  for (const full of prefs) {
    if (hypocenter.startsWith(full) && hypocenter.length > full.length) {
      candidates.push({pref: full, name: hypocenter.slice(full.length)});
      break;
    }
    const core = prefCore(full);
    if (
      core !== full &&
      hypocenter.startsWith(core) &&
      hypocenter.length > core.length
    ) {
      candidates.push({pref: full, name: hypocenter.slice(core.length)});
      break;
    }
  }
  if (hypocenter.endsWith('地方')) {
    candidates.push({pref: null, name: hypocenter.slice(0, -'地方'.length)});
  }
  return candidates;
}

/**
 * 📍 震源地域の代表点（推定最大震度つき）を導出する。震源地名が
 * 空、または推定最大震度が不明（0以下）の場合は null。
 * 地図側のフォールバック専用で、areaScales の解決とは独立に使う。
 */
export function resolveEewHypocenterPoint(
  index: PrefStationIndex,
  eew: Pick<EewEvent, 'hypocenter' | 'estScale'>,
): EewAreaPoint | null {
  const hypocenter =
    typeof eew.hypocenter === 'string' ? eew.hypocenter.trim() : '';
  if (hypocenter === '' || !(eew.estScale > 0)) return null;
  for (const cand of hypocenterCandidates(index, hypocenter)) {
    const coord = resolveEewAreaCoord(index, cand.pref, cand.name);
    if (!coord) continue;
    return {
      pref: cand.pref ?? prefPrefixOf(index, hypocenter) ?? '',
      name: hypocenter,
      scale: eew.estScale,
      scaleTo: null,
      openEnded: false,
      lat: coord.lat,
      lon: coord.lon,
    };
  }
  return null;
}
