// ==========================================
// 🗺️ シンプル地図（行政界＋地名、自前描画）
// ==========================================
// 📌 行政界（都道府県・郡）と行政名・地名だけを淡く描く
// シンプルな様式とする。
// 道路・鉄道・河川などの線引きは一切描かない。残すのは
// 海・陸・湖沼の塗り、陰影起伏、行政界の線、行政名と地名、
// 海域名・地域名、震源マーカー、出典のみ。
// ベースデータは Natural Earth 10m（パブリックドメイン。
// assets/osmstyle/）で、OSM のデータ自体は使わない。
// 行政界は admin_1（州・県・都道府県）と admin_2（郡）。
// ⚠️ NE 10m の admin_2 は米国の郡のみ収録で、日本・台湾には
// 無い。日本は admin_1 の 47 都道府県、台湾は admin_1 の
// 県・市（21）が最細レベルになる。
// 🎯 精度向上レイヤー（admin-accurate）: 表示範囲が狭いときは、
// 公式データ由来の高精度な行政界に切り替える。
// - 日本: 国土数値情報 行政区域データ（N03, 国土交通省）の
//   全市区町村ポリゴン＋都道府県境ライン。
// - 台湾: 内政部国土測繪中心の郷鎮市區界線（政府資料開放平臺
//   dataset 7441、TWD97）。geoBoundaries の TWN は 2017 年
//   ビンテージで彰化沿岸など現行境界と最大 2.6km（重心）ずれる
//   ため公式データを使う。
// - その他の国々: geoBoundaries (gbOpen) の ADM2（無い国は
//   ADM1）。国ごとに bbox で選択的に読み込む。
// ⚠️ NE 10m の海岸線は正確な境界に対して大きくずれる（実測:
// 東京湾岸で中央値 594m / p90 1.9km、台湾北岸で中央値 664m）。
// そのため高精度データのある国では、高精度ポリゴン自体を陸地
// として描き直し、境界線が海岸線と一致するようにしている
// （drawStreetMap 内「高精度ポリゴンを陸地として描き直す」）。
// あわせて、その国のカバー bbox 内では NE の陸地自体を描かない
// （ずれが消去帯を超えると NE の残片が海上に残るため。野付湾の
// 実例は drawStreetMap 内の陸地クリップの注記を参照）。
// 高精度データのある国については NE の行政界（境界線）を描かず、
// 行政名ラベルだけ NE admin_1 から補う。
import {createCanvas, type SKRSContext2D} from '@napi-rs/canvas';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {assetPath} from '../../platform/assets.js';
import {gunzipSync} from 'node:zlib';
import {MARINE_NAME_JA, REGION_NAME_JA, placeNameJa} from './place-names-ja.js';
import {FONT} from './core/constants.js';
import {drawHypocenterMark} from './core/labels.js';
import {loadWorldCountries} from './world-map.js';
import {
  isJapanTrenchFrame,
  drawTrenchLines,
  TRENCH_LABELS,
} from './trenches.js';

// ------------------------------------------
// 🗂️ データ読み込み（index.json の分割ファイル群）
// ------------------------------------------
export interface StreetPlace {
  n: string;
  lat: number;
  lon: number;
  pop: number;
  cap: number;
  rank: number;
}
export interface StreetLabel {
  n: string;
  lat: number;
  lon: number;
  rank: number;
  cla?: string;
}
// 🏛️ 行政単位: 名前（日本語優先）＋ラベル点＋境界リング群
// （リングは塗りではなく境界線のストローク専用に平坦化してある）
// cc は国コード (ISO 3166-1 alpha-3、NE データのみ)、pr は
// 日本の都道府県コード (N03 由来データのみ)
export interface StreetAdminUnit {
  n: string;
  lat: number;
  lon: number;
  rank: number;
  p: [number, number][][];
  cc?: string;
  pr?: string;
}

interface BBoxed<T> {
  v: T;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface StreetData {
  land: BBoxed<[number, number][][]>[];
  lakes: BBoxed<[number, number][][]>[];
  admin1: BBoxed<StreetAdminUnit>[];
  admin2: BBoxed<StreetAdminUnit>[];
  places: StreetPlace[];
  marineLabels: StreetLabel[];
  regionLabels: StreetLabel[];
}

let cached: StreetData | null = null;

function bboxOfAdmin(u: StreetAdminUnit): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const ring of u.p)
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  return {minX, minY, maxX, maxY};
}

function bboxOfPoly(p: [number, number][][]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const ring of p)
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  return {minX, minY, maxX, maxY};
}

// 📂 同梱データを読む（失敗したら空データ。地図を止めない）
// 📌 道路・鉄道・河川・市街地・緑地・氷河・空港のデータファイルは
// assets に残してあるが、シンプル様式では読み込まない（描かない）
export function loadStreetData(): StreetData {
  if (cached) return cached;
  const empty: StreetData = {
    land: [],
    lakes: [],
    admin1: [],
    admin2: [],
    places: [],
    marineLabels: [],
    regionLabels: [],
  };
  try {
    const base = assetPath('osmstyle');
    const index = JSON.parse(
      readFileSync(join(base, 'index.json'), 'utf8'),
    ) as Record<string, string[]>;
    const readAll = <T>(key: string): T[] => {
      const out: T[] = [];
      for (const f of index[key] ?? [])
        out.push(...(JSON.parse(readFileSync(join(base, f), 'utf8')) as T[]));
      return out;
    };
    cached = {
      land: readAll<[number, number][][]>('land').map(v => ({
        v,
        ...bboxOfPoly(v),
      })),
      lakes: readAll<[number, number][][]>('lakes').map(v => ({
        v,
        ...bboxOfPoly(v),
      })),
      admin1: readAll<StreetAdminUnit>('admin1').map(v => ({
        v,
        ...bboxOfAdmin(v),
      })),
      admin2: readAll<StreetAdminUnit>('admin2').map(v => ({
        v,
        ...bboxOfAdmin(v),
      })),
      places: readAll<StreetPlace>('places'),
      marineLabels: readAll<StreetLabel>('marine-labels'),
      regionLabels: readAll<StreetLabel>('region-labels'),
    };
  } catch {
    cached = empty;
  }
  return cached;
}

// 📊 テスト・診断用: データ件数
export function streetDataCounts(): Record<string, number> {
  const d = loadStreetData();
  return {
    land: d.land.length,
    lakes: d.lakes.length,
    admin1: d.admin1.length,
    admin2: d.admin2.length,
    places: d.places.length,
    marineLabels: d.marineLabels.length,
    regionLabels: d.regionLabels.length,
    adminJp: loadAccurateCountry('JPN')?.units.length ?? 0,
    adminAccurateCountries: Object.keys(loadAccurateIndex()).length,
  };
}

// ------------------------------------------
// 🎯 高精度行政界（admin-accurate）の選択的読み込み
// ------------------------------------------
// 📌 index.json の "admin-accurate" に国ごとのファイル一覧と
// bbox が登録されている。表示範囲と重なる国だけを読み込むので、
// 日本の表示で欧州のデータを読み込むような無駄は無い。
interface AccurateEntry {
  files: string[];
  prefFiles?: string[];
  bbox: [number, number, number, number];
  level: string;
}
export interface AccurateCountry {
  units: BBoxed<StreetAdminUnit>[];
  prefLines: BBoxed<[number, number][]>[];
}
export interface AccurateView {
  units: BBoxed<StreetAdminUnit>[];
  prefLines: BBoxed<[number, number][]>[];
  countries: Set<string>;
  usedJp: boolean;
  usedGb: boolean;
  usedTwn: boolean;
  // 📐 高精度データが実際に表示範囲へ寄与する国の bbox。これらの
  // 範囲内では NE の陸地を描かず、陸地は高精度ポリゴンだけで
  // 決める（drawStreetMap の陸地クリップ。根拠は同関数の注記）
  coverBboxes: [number, number, number, number][];
}

// 📐 高精度レイヤーを出す最大の表示幅（経度°）。これより広域
// （全国表示、ズーム5〜6相当）では NE の行政界のままとする:
// 偏差は最大でも 1〜2px に収まり、データ量も妥当なため。
// 📌 中ズーム（ズーム7〜8、幅 5〜11°）のレポート図では、
// 重ねる塗り・マーカー・海岸線（気象庁の区域ポリゴンや
// 国土数値情報など公式データ由来）が正確な地理に従う一方、
// 下地の NE 境界線・海岸線だけが一般化で最大約 0.04°
// （約4km、実測）ずれるため、塗りが県境を越えて見える
// 「ズレ」が生じる（実測: 群馬県北端で NE admin_1 の北限
// 37.039° に対し正確な境界は 37.0586°。東京湾岸の海岸線でも
// 中央値 594m / p90 1.9km）。そのため
// 陸地の描き直しと日本の都道府県境（prefLines）については
// レポート図の実用域である 12° まで高精度側に寄せる。
// 市区町村単位の境界線の描画は狭い範囲だけに残す
// （ACCURATE_UNIT_STROKE_MAX_SPAN。中ズームで全市区町村の
// 線を引くと密になりすぎ、都道府県境は prefLines が担う）
export const ACCURATE_MAX_SPAN = 12.0;

// 📐 高精度レイヤーの単位境界線（市区町村・郡の線）を引く
// 最大の表示幅（経度°）。これより広い範囲では、陸地の描き
// 直しと都道府県境（prefLines）だけを高精度化し、単位境界
// 線は引かない（他国の単位境界線も同様。広域側の行政界は
// NE admin_1 が担う）
export const ACCURATE_UNIT_STROKE_MAX_SPAN = 4.0;

let cachedAccurateIndex: Record<string, AccurateEntry> | null = null;
const accurateCountryCache = new Map<string, AccurateCountry | null>();

function streetAssetsBase(): string {
  return assetPath('osmstyle');
}

function loadAccurateIndex(): Record<string, AccurateEntry> {
  if (cachedAccurateIndex) return cachedAccurateIndex;
  try {
    const index = JSON.parse(
      readFileSync(join(streetAssetsBase(), 'index.json'), 'utf8'),
    ) as Record<string, unknown>;
    cachedAccurateIndex =
      (index['admin-accurate'] as Record<string, AccurateEntry>) ?? {};
  } catch {
    cachedAccurateIndex = {};
  }
  return cachedAccurateIndex;
}

// 🏛️ 1 国分の高精度行政界を読む（失敗したら null。地図は止めない）
export function loadAccurateCountry(iso: string): AccurateCountry | null {
  const hit = accurateCountryCache.get(iso);
  if (hit !== undefined) return hit;
  let result: AccurateCountry | null = null;
  try {
    const entry = loadAccurateIndex()[iso];
    if (entry) {
      const base = streetAssetsBase();
      const readAll = <T>(files: string[]): T[] => {
        const out: T[] = [];
        for (const f of files) {
          // 高精度データのチャンクは gzip 圧縮 JSON（座標データは
          // 圧縮がよく効く。標高グリッドと同じ流儀）
          const raw = readFileSync(join(base, f));
          const text = f.endsWith('.gz')
            ? gunzipSync(raw).toString('utf8')
            : raw.toString('utf8');
          out.push(...(JSON.parse(text) as T[]));
        }
        return out;
      };
      const units = readAll<StreetAdminUnit>(entry.files).map(v => {
        v.cc = iso;
        return {v, ...bboxOfAdmin(v)};
      });
      const prefLines = (
        entry.prefFiles ? readAll<[number, number][]>(entry.prefFiles) : []
      ).map(v => ({v, ...bboxOfPoly([v])}));
      result = {units, prefLines};
    }
  } catch {
    result = null;
  }
  accurateCountryCache.set(iso, result);
  return result;
}

// 🗺️ 表示範囲と重なる国の高精度行政界を集める
export function loadAccurateAdmin(
  view: {minLon: number; minLat: number; maxLon: number; maxLat: number},
  spanLonDeg: number,
): AccurateView {
  const out: AccurateView = {
    units: [],
    prefLines: [],
    countries: new Set(),
    usedJp: false,
    usedGb: false,
    usedTwn: false,
    coverBboxes: [],
  };
  if (spanLonDeg > ACCURATE_MAX_SPAN) return out;
  const index = loadAccurateIndex();
  const loaded: {
    iso: string;
    country: AccurateCountry;
    bbox: [number, number, number, number];
  }[] = [];
  for (const [iso, entry] of Object.entries(index)) {
    const [minLon, minLat, maxLon, maxLat] = entry.bbox;
    if (
      maxLon < view.minLon ||
      minLon > view.maxLon ||
      maxLat < view.minLat ||
      minLat > view.maxLat
    )
      continue;
    const country = loadAccurateCountry(iso);
    if (!country) continue;
    loaded.push({iso, country, bbox: entry.bbox});
  }
  // ⚠️ 領有主張の重なり対策: geoBoundaries の CHN には台湾の
  // 郷鎮市區（台中市・台北市など）が重複収録されている。両方を
  // 描くと二重線になり、ずれて見える原因になる。一般則として、
  // bbox の小さい国（より限定的な
  // データセット）の実ポリゴン内にラベル点が入る大きい国側の
  // 単位は落とし、小さい国側のデータを優先する。判定は bbox
  // ではなく実ポリゴンへの内外判定なので、バングラデシュを
  // 囲むインドの地区のような正当な隣接単位は落とさない。
  const area = (b: [number, number, number, number]): number =>
    (b[2] - b[0]) * (b[3] - b[1]);
  const pointInUnit = (
    lon: number,
    lat: number,
    u: StreetAdminUnit,
  ): boolean => {
    let inside = false;
    for (const ring of u.p) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[i + 1];
        if (y1 > lat !== y2 > lat) {
          const xin = x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1);
          if (lon < xin) inside = !inside;
        }
      }
    }
    return inside;
  };
  const suppressed = new Set<BBoxed<StreetAdminUnit>>();
  for (const big of loaded) {
    for (const small of loaded) {
      if (big === small || area(big.bbox) <= area(small.bbox)) continue;
      const [sMinX, sMinY, sMaxX, sMaxY] = small.bbox;
      for (const u of big.country.units) {
        if (
          u.v.lon < sMinX ||
          u.v.lon > sMaxX ||
          u.v.lat < sMinY ||
          u.v.lat > sMaxY
        )
          continue;
        const host = small.country.units.find(
          s =>
            u.v.lon >= s.minX &&
            u.v.lon <= s.maxX &&
            u.v.lat >= s.minY &&
            u.v.lat <= s.maxY &&
            pointInUnit(u.v.lon, u.v.lat, s.v),
        );
        if (host) suppressed.add(u);
      }
    }
  }
  const hitsView = (b: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }): boolean =>
    b.maxX >= view.minLon &&
    b.minX <= view.maxLon &&
    b.maxY >= view.minLat &&
    b.minY <= view.maxLat;
  for (const {iso, country, bbox} of loaded) {
    const units = country.units.filter(u => !suppressed.has(u));
    // 📌 push(...arr) は要素数が多いと引数上限で落ちるためループで
    for (const u of units) out.units.push(u);
    for (const l of country.prefLines) out.prefLines.push(l);
    out.countries.add(iso);
    // 出典の出し分けは「実際に表示範囲へ描かれるデータがある国」
    // で判定する（ロシアやフランスのように bbox が地球規模の国を
    // 読み込んだだけで出典に出さない）。陸地クリップの対象
    // （coverBboxes）も同じ条件で決める: 読み込んだだけの国の
    // bbox（地球規模のものを含む）で NE の陸地を消してしまうと、
    // その国の高精度ポリゴンが画面内に無い場所の陸地まで消える
    if (units.some(hitsView) || country.prefLines.some(hitsView)) {
      if (iso === 'JPN') out.usedJp = true;
      else if (iso === 'TWN') out.usedTwn = true;
      else out.usedGb = true;
      out.coverBboxes.push(bbox);
    }
  }
  return out;
}

// ------------------------------------------
// ⛰️ 標高グリッド（0.05°、terrarium 由来）と陰影起伏
// ------------------------------------------
interface ElevGrid {
  latMax: number;
  step: number;
  cols: number;
  rows: number;
  data: Int16Array;
}
let cachedElev: ElevGrid | null | undefined;

export function loadElevationGrid(): ElevGrid | null {
  if (cachedElev !== undefined) return cachedElev;
  try {
    const base = assetPath('osmstyle');
    const meta = JSON.parse(readFileSync(join(base, 'elev.json'), 'utf8')) as {
      latMax: number;
      step: number;
      cols: number;
      rows: number;
      chunks: string[];
    };
    const buf = Buffer.concat(
      meta.chunks.map(f => readFileSync(join(base, f))),
    );
    const raw = gunzipSync(buf);
    const data = new Int16Array(
      raw.buffer,
      raw.byteOffset,
      meta.cols * meta.rows,
    );
    cachedElev = {
      latMax: meta.latMax,
      step: meta.step,
      cols: meta.cols,
      rows: meta.rows,
      data,
    };
  } catch {
    cachedElev = null;
  }
  return cachedElev;
}

// 📏 標高 (m)。グリッド範囲外と海は 0。双線形補間
export function elevationAt(lat: number, lon: number): number {
  const g = loadElevationGrid();
  if (!g) return 0;
  const fx = (lon + 180) / g.step - 0.5;
  const fy = (g.latMax - lat) / g.step - 0.5;
  if (fx < -1 || fy < -1 || fx > g.cols || fy > g.rows) return 0;
  const x0 = Math.max(0, Math.min(g.cols - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(g.rows - 1, Math.floor(fy)));
  const x1 = Math.min(g.cols - 1, x0 + 1);
  const y1 = Math.min(g.rows - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const v00 = g.data[y0 * g.cols + x0],
    v10 = g.data[y0 * g.cols + x1];
  const v01 = g.data[y1 * g.cols + x0],
    v11 = g.data[y1 * g.cols + x1];
  return (
    (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty
  );
}

// ------------------------------------------
// 海底地形グリッド（0.05°、ETOPO1 由来）と海底の陰影
// ------------------------------------------
// 標高グリッドと同じ形式・幾何の水深グリッド。陸とグリッド範囲外は
// 0、海は負値（水深 m）を格納する。生成は scripts/build-bathymetry.mjs
// （出典: NOAA NCEI ETOPO1、パブリックドメイン）。
interface BathyGrid {
  latMax: number;
  step: number;
  cols: number;
  rows: number;
  data: Int16Array;
}
let cachedBathy: BathyGrid | null | undefined;

export function loadBathymetryGrid(): BathyGrid | null {
  if (cachedBathy !== undefined) return cachedBathy;
  try {
    const base = assetPath('osmstyle');
    const meta = JSON.parse(readFileSync(join(base, 'bathy.json'), 'utf8')) as {
      latMax: number;
      step: number;
      cols: number;
      rows: number;
      chunks: string[];
    };
    const buf = Buffer.concat(
      meta.chunks.map(f => readFileSync(join(base, f))),
    );
    const raw = gunzipSync(buf);
    const data = new Int16Array(
      raw.buffer,
      raw.byteOffset,
      meta.cols * meta.rows,
    );
    cachedBathy = {
      latMax: meta.latMax,
      step: meta.step,
      cols: meta.cols,
      rows: meta.rows,
      data,
    };
  } catch {
    cachedBathy = null;
  }
  return cachedBathy;
}

// 水深 (m)。陸・グリッド範囲外は 0、海は負値を返す。双線形補間
export function bathymetryAt(lat: number, lon: number): number {
  const g = loadBathymetryGrid();
  if (!g) return 0;
  const fx = (lon + 180) / g.step - 0.5;
  const fy = (g.latMax - lat) / g.step - 0.5;
  if (fx < -1 || fy < -1 || fx > g.cols || fy > g.rows) return 0;
  const x0 = Math.max(0, Math.min(g.cols - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(g.rows - 1, Math.floor(fy)));
  const x1 = Math.min(g.cols - 1, x0 + 1);
  const y1 = Math.min(g.rows - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const v00 = g.data[y0 * g.cols + x0],
    v10 = g.data[y0 * g.cols + x1];
  const v01 = g.data[y1 * g.cols + x0],
    v11 = g.data[y1 * g.cols + x1];
  return (
    (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty
  );
}

// 海底陰影の深海側の色（海色 SEA へ深さの平方根で混ぜる）。
// 海溝・海嶺の陰影が読める範囲で抑え、重ねる区域塗り・マーカーの
// 視認性を奪わないための控えめな値にする
const SEAFLOOR_DEEP: [number, number, number] = [94, 148, 189];
const SEAFLOOR_BASE: [number, number, number] = [170, 211, 223]; // SEA (#aad3df) と同じ

// 海底地形の陰影を海の画素へ描く。呼び出し時点では rect 内は海色で
// 均一に塗られている前提で、半解像度で色を計算し全解像度へ書き戻す
// （陸地の陰影起伏と同じ構成）。陸地ポリゴンはこの後に描かれるため、
// 水深グリッドと海岸線の僅かなずれは陸の塗りで覆われる。
function drawSeafloorRelief(
  ctx: SKRSContext2D,
  rect: StreetRect,
  locate: (
    px: number,
    py: number,
    sw: number,
    sh: number,
    step: number,
  ) => {lat: number; lon: number},
  cosLat: number,
): void {
  if (!loadBathymetryGrid()) return;
  const step = 2;
  const sw = Math.max(2, Math.floor(rect.w / step));
  const sh = Math.max(2, Math.floor(rect.h / step));
  const rgb = new Uint8ClampedArray(sw * sh * 3);
  const sea = new Uint8Array(sw * sh);
  // 勾配のサンプリング距離はグリッド解像度 (0.05°≒5km) に合わせる
  const sampleKm = 5.0;
  const dLat = sampleKm / 110.57;
  const dLon = sampleKm / (111.32 * cosLat);
  const AZ = (315 * Math.PI) / 180;
  const ALT = (45 * Math.PI) / 180;
  const flat = Math.sin(ALT);
  for (let py = 0; py < sh; py++) {
    for (let px = 0; px < sw; px++) {
      const {lat: latC, lon: lonC} = locate(px, py, sw, sh, step);
      const depth = bathymetryAt(latC, lonC);
      if (depth >= 0) continue;
      const dzdx =
        (bathymetryAt(latC, lonC + dLon) - bathymetryAt(latC, lonC - dLon)) /
        (2 * sampleKm * 1000);
      const dzdy =
        (bathymetryAt(latC + dLat, lonC) - bathymetryAt(latC - dLat, lonC)) /
        (2 * sampleKm * 1000);
      // 海底の勾配は陸より緩いため、陰影の誇張は陸（3.2）より強める
      const slope = Math.atan(Math.hypot(dzdx, dzdy) * 5.0);
      const aspect = Math.atan2(dzdy, -dzdx);
      let v =
        Math.sin(ALT) * Math.cos(slope) +
        Math.cos(ALT) * Math.sin(slope) * Math.cos(AZ - aspect);
      v = Math.max(0, Math.min(1, 0.5 + (v - flat) * 2.6));
      const bright = 0.86 + 0.28 * v;
      const mix = 0.8 * Math.sqrt(Math.min(1, -depth / 7000));
      const si = py * sw + px;
      sea[si] = 1;
      for (let ch = 0; ch < 3; ch++) {
        rgb[si * 3 + ch] =
          (SEAFLOOR_BASE[ch] + (SEAFLOOR_DEEP[ch] - SEAFLOOR_BASE[ch]) * mix) *
          bright;
      }
    }
  }
  const base = ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
  const bd = base.data;
  for (let y = 0; y < rect.h; y++) {
    const sy = Math.min(sh - 1, Math.floor(y / step));
    for (let x = 0; x < rect.w; x++) {
      const sx = Math.min(sw - 1, Math.floor(x / step));
      const si = sy * sw + sx;
      if (!sea[si]) continue;
      const o = (y * rect.w + x) * 4;
      bd[o] = rgb[si * 3];
      bd[o + 1] = rgb[si * 3 + 1];
      bd[o + 2] = rgb[si * 3 + 2];
    }
  }
  ctx.putImageData(base, rect.x, rect.y);
}

// ------------------------------------------
// 🎨 描画
// ------------------------------------------
// 🎯 外部投影の注入（レポート図の下地として使う場合）。
// 呼び出し側（core.ts）の Web メルカトル投影に一致させ、下地の
// 陸地・境界と呼び出し側の重畳（マーカー・区域塗り）の位置を
// ぴったり揃える。未指定なら局地正距円筒で描く
export interface StreetProjector {
  project: (lat: number, lon: number) => {x: number; y: number};
  inverse: (x: number, y: number) => {lat: number; lon: number};
  // 📐 表示範囲（緯度経度）。データの絞り込みと高精度レイヤーの
  // 出し分けに使う
  bbox: {minLon: number; minLat: number; maxLon: number; maxLat: number};
  // 📐 横方向の表示幅（経度°）。ラベルの出し分けに使う
  lonSpanDeg: number;
}

export interface StreetMapOptions {
  centerLat: number;
  centerLon: number;
  // 📐 横方向の表示幅（経度°）
  spanLonDeg: number;
  hypo?: {lat: number; lon: number} | null;
  labels?: boolean;
  // ⛰️ 陰影起伏を重ねるか（既定 true、標高グリッドがある場合のみ）
  relief?: boolean;
  // 海底地形の陰影を重ねるか（既定 false、水深グリッドがある場合
  // のみ）。海が主役の地図（津波・地震）だけが有効化する
  seafloor?: boolean;
  // 🌋 海溝線（PB2002 由来）を重ねるか（既定 false）。海が主役の
  // 地図（津波・地震・EEW・台風・火山・海上系）だけが有効化する。
  // 海底陰影・海岸線より上、区域塗り・マーカー・ラベルより下に
  // 描く。日本周辺の画角では海溝名ラベルも出す
  trenches?: boolean;
  // 🎯 外部投影（任意）。指定時は centerLat/centerLon/spanLonDeg
  // より projector 側の射影・範囲が優先される
  projector?: StreetProjector;
  // 🏷️ 地図内クレジット（出典: …）を描くか（既定 true）。
  // レポート図の下地として使う場合は呼び出し側のクレジット帯が
  // 担うため false にし、戻り値の出典名だけを受け取る
  credit?: boolean;
}

export interface StreetRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const SEA = '#aad3df';
const LAND = '#f7f4ee';

// 🖌️ rect 内にシンプル地図（行政界＋地名）を描く。
// 戻り値は実際に描いたライセンス必須の出典の短い名前（クレジット
// 方式: 仕様）。何も描かれていなければ空配列
export function drawStreetMap(
  ctx: SKRSContext2D,
  rect: StreetRect,
  opts: StreetMapOptions,
): string[] {
  const data = loadStreetData();
  const cosLat = Math.max(0.2, Math.cos((opts.centerLat * Math.PI) / 180));
  // 📐 1km あたりの px を両軸で揃える（正距円筒の局地版）
  const pxPerKmLocal = rect.w / (opts.spanLonDeg * 111.32 * cosLat);
  const projectLocal = (lat: number, lon: number): {x: number; y: number} => ({
    x:
      rect.x +
      rect.w / 2 +
      (lon - opts.centerLon) * 111.32 * cosLat * pxPerKmLocal,
    y: rect.y + rect.h / 2 - (lat - opts.centerLat) * 110.57 * pxPerKmLocal,
  });
  // 🎯 外部投影が注入された場合はそちらを使う（射影・範囲・
  // pxPerKm は全て注入側に一致させる）
  const ext = opts.projector;
  const project = ext ? ext.project : projectLocal;
  const pxPerKm = ext
    ? (ext.project(opts.centerLat, opts.centerLon + 0.01).x -
        ext.project(opts.centerLat, opts.centerLon).x) /
      (0.01 * 111.32 * cosLat)
    : pxPerKmLocal;
  const lonSpan = ext ? ext.lonSpanDeg : opts.spanLonDeg;
  const latSpan = ext
    ? ext.bbox.maxLat - ext.bbox.minLat
    : rect.h / (110.57 * pxPerKmLocal);
  const view = ext
    ? {
        minLon: ext.bbox.minLon - 0.1,
        maxLon: ext.bbox.maxLon + 0.1,
        minLat: ext.bbox.minLat - 0.1,
        maxLat: ext.bbox.maxLat + 0.1,
      }
    : {
        minLon: opts.centerLon - lonSpan / 2 - 0.1,
        maxLon: opts.centerLon + lonSpan / 2 + 0.1,
        minLat: opts.centerLat - latSpan / 2 - 0.1,
        maxLat: opts.centerLat + latSpan / 2 + 0.1,
      };
  const hits = <T>(b: BBoxed<T>): boolean =>
    b.maxX >= view.minLon &&
    b.minX <= view.maxLon &&
    b.maxY >= view.minLat &&
    b.minY <= view.maxLat;
  const scale = rect.w / 2560;

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  // 🌊 海
  ctx.fillStyle = SEA;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

  // 海底地形の陰影（ETOPO1 由来の水深グリッドから。深さの段階色＋
  // 陰影起伏）。陸地はこの後に描かれるため、海底グリッドの海岸線
  // 付近のずれは陸の塗りで覆われる
  if (opts.seafloor) {
    drawSeafloorRelief(
      ctx,
      rect,
      (px, py, sw, sh, step) =>
        ext
          ? ext.inverse(rect.x + (px + 0.5) * step, rect.y + (py + 0.5) * step)
          : {
              lat: opts.centerLat + latSpan / 2 - ((py + 0.5) / sh) * latSpan,
              lon: opts.centerLon - lonSpan / 2 + ((px + 0.5) / sw) * lonSpan,
            },
      cosLat,
    );
  }

  const traceLine = (l: [number, number][]): void => {
    l.forEach(([lon, lat], i) => {
      const p = project(lat, lon);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
  };
  const tracePoly = (poly: [number, number][][]): void => {
    for (const ring of poly) {
      ring.forEach(([lon, lat], i) => {
        const p = project(lat, lon);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
    }
  };

  // 🎯 高精度レイヤーの読み込みは陸地の描画より前に行う（陸地の
  // クリップ判定に使うため）
  const acc = loadAccurateAdmin(view, lonSpan);

  // 🏝️ 陸地（10m の陸地ポリゴンで海岸線を細かく。無ければ国別
  // ポリゴンにフォールバック）
  // 📌 高精度データが寄与する国の bbox 内では NE の陸地を描かない。
  // NE と高精度側の海岸線のずれが後段の消去帯（±2.2km）を超える
  // 場所では、帯の外に NE の陸地が残って海上に浮く（実例:
  // 2026-12-07 の EEW 図で野付湾に残った NE ポリゴン 1983 の
  // ローブ。KSJ の海岸から最大約 4.6km 海側）。そこで、カバー
  // 範囲内では陸地を高精度ポリゴンだけで決める（後段の描き直し
  // が担う）。クリップは「画面全体 − カバー bbox 群」の偶奇規則
  // で作るため、bbox の縁は海上（または自国データで描き直される
  // 外国領内）を通り、縁の両側とも最終的な陸海は同じ規則で決まる
  // ので段差は出ない。カバー範囲外の NE 描画は同じ。
  ctx.save();
  if (acc.coverBboxes.length > 0) {
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    for (const [bMinLon, bMinLat, bMaxLon, bMaxLat] of acc.coverBboxes) {
      const pA = project(bMaxLat, bMinLon);
      const pB = project(bMinLat, bMaxLon);
      ctx.rect(
        Math.min(pA.x, pB.x),
        Math.min(pA.y, pB.y),
        Math.abs(pB.x - pA.x),
        Math.abs(pB.y - pA.y),
      );
    }
    ctx.clip('evenodd');
  }
  ctx.beginPath();
  if (data.land.length > 0) {
    for (const l of data.land) if (hits(l)) tracePoly(l.v);
  } else {
    for (const c of loadWorldCountries())
      for (const poly of c.polys) tracePoly(poly);
  }
  ctx.fillStyle = LAND;
  ctx.fill('evenodd');
  ctx.strokeStyle = 'rgba(96,138,163,0.95)';
  ctx.lineWidth = Math.max(1.2, 2 * scale);
  ctx.stroke();
  ctx.restore();

  // 🎯 高精度ポリゴンを陸地として描き直す（ACCURATE_MAX_SPAN
  // 以下の範囲）。
  // NE の海岸線は正確な行政界から中央値で数百 m ずれるため、NE の
  // 陸地の上に境界線だけ重ねると線が海岸から浮いて見える。そこで
  // (1) 境界リングを太い海色の帯（±2.2km、NE 誤差 p90 ≒ 1.9km を
  // カバー）でなぞって NE の海岸線と陸地のはみ出しを消し、
  // (2) 高精度ポリゴンを陸色で塗り直す（帯の陸側と内陸の境界帯は
  // 塗りで戻る）。これで海岸線は正確な境界と一致する。
  // 📌 カバー bbox 内では前段で NE の陸地自体を描いていないため、
  // この帯は主に bbox の外へはみ出す単位（宣言 bbox より広い
  // データ）に対する保険として残す。bbox 内では消す対象が無く、
  // 描き直しがそのまま最終形になる。
  if (acc.units.length > 0) {
    ctx.beginPath();
    for (const u of acc.units) {
      if (!hits(u)) continue;
      for (const ring of u.v.p) {
        traceLine(ring);
        ctx.closePath();
      }
    }
    ctx.strokeStyle = SEA;
    ctx.lineWidth = Math.max(2, 4.4 * pxPerKm);
    ctx.stroke();
    ctx.beginPath();
    for (const u of acc.units) if (hits(u)) tracePoly(u.v.p);
    ctx.fillStyle = LAND;
    ctx.fill('evenodd');
  }

  // ⛰️ 陰影起伏（標高グリッドから。線引きではなく陰影のみ。
  // 平地は中立グレー＝変化なしになるよう overlay 合成する。
  // 海（標高0以下）は陰影を付けない）
  if (opts.relief !== false && loadElevationGrid()) {
    const step = 2;
    const sw = Math.max(2, Math.floor(rect.w / step));
    const sh = Math.max(2, Math.floor(rect.h / step));
    const shade = createCanvas(sw, sh);
    const sctx = shade.getContext('2d');
    const sImg = sctx.createImageData(sw, sh);
    // 📐 勾配のサンプリング距離はグリッド解像度 (0.05°≒5km) に
    // 合わせる (細かく取りすぎると補間で勾配が消えてしまう)
    const sampleKm = 5.0;
    const dLat = sampleKm / 110.57;
    const dLon = sampleKm / (111.32 * cosLat);
    const AZ = (315 * Math.PI) / 180;
    const ALT = (45 * Math.PI) / 180;
    const flat = Math.sin(ALT);
    for (let py = 0; py < sh; py++) {
      for (let px = 0; px < sw; px++) {
        // 🎯 外部投影時は逆射影でサンプル点の緯度経度を取る
        // （線形補間だとメルカトルの緯度圧縮とずれる）
        const {lat: latC, lon: lonC} = ext
          ? ext.inverse(rect.x + (px + 0.5) * step, rect.y + (py + 0.5) * step)
          : {
              lat: opts.centerLat + latSpan / 2 - ((py + 0.5) / sh) * latSpan,
              lon: opts.centerLon - lonSpan / 2 + ((px + 0.5) / sw) * lonSpan,
            };
        const o = (py * sw + px) * 4;
        if (elevationAt(latC, lonC) <= 0) {
          sImg.data[o] = sImg.data[o + 1] = sImg.data[o + 2] = 128;
          sImg.data[o + 3] = 255;
          continue;
        }
        const dzdx =
          (elevationAt(latC, lonC + dLon) - elevationAt(latC, lonC - dLon)) /
          (2 * sampleKm * 1000);
        const dzdy =
          (elevationAt(latC + dLat, lonC) - elevationAt(latC - dLat, lonC)) /
          (2 * sampleKm * 1000);
        const slope = Math.atan(Math.hypot(dzdx, dzdy) * 3.2);
        const aspect = Math.atan2(dzdy, -dzdx);
        let v =
          Math.sin(ALT) * Math.cos(slope) +
          Math.cos(ALT) * Math.sin(slope) * Math.cos(AZ - aspect);
        // 📌 5km グリッドでは勾配が補間で均され陰影が弱くなるため、
        // 平地 (flat) からの偏差を少し拡大する。ただしシンプル様式
        // では陰影は控えめに留める（主役は行政界と地名）
        v = Math.max(0, Math.min(1, 0.5 + (v - flat) * 3.4));
        const g = Math.round(v * 255);
        sImg.data[o] = sImg.data[o + 1] = sImg.data[o + 2] = g;
        sImg.data[o + 3] = 255;
      }
    }
    sctx.putImageData(sImg, 0, 0);
    // 📌 @napi-rs/canvas は "overlay" 合成を実装しておらず素の
    // alpha 合成に落ちてしまう (実測)。そのため ImageData を
    // 直接読み書きして overlay 式で自前ブレンドする
    const base = ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
    const bd = base.data;
    const sd = sImg.data;
    const alpha = 0.32;
    for (let y = 0; y < rect.h; y++) {
      const sy = Math.min(sh - 1, Math.floor(y / step));
      for (let x = 0; x < rect.w; x++) {
        const sx = Math.min(sw - 1, Math.floor(x / step));
        const sv = sd[(sy * sw + sx) * 4] / 255;
        const o = (y * rect.w + x) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const b = bd[o + ch] / 255;
          const ov = b < 0.5 ? 2 * b * sv : 1 - 2 * (1 - b) * (1 - sv);
          bd[o + ch] = Math.round((b * (1 - alpha) + ov * alpha) * 255);
        }
      }
    }
    ctx.putImageData(base, rect.x, rect.y);
  }

  // 🌊 湖沼
  ctx.beginPath();
  for (const l of data.lakes) if (hits(l)) tracePoly(l.v);
  ctx.fillStyle = SEA;
  ctx.fill('evenodd');

  // 🏛️ 行政界（境界線のみ。塗りはしない）。細かい階層（admin_2）
  // を細く薄く、先に描き、admin_1 を少し強く重ねる。隣接単位同士
  // で共有する境界は二重に描かれるが同色なので見た目は変わらない。
  // 高精度データのある国は NE の境界線を描かず、高精度側に任せる
  const traceAdmin = (units: BBoxed<StreetAdminUnit>[]): void => {
    ctx.beginPath();
    for (const u of units) {
      if (!hits(u)) continue;
      for (const ring of u.v.p) {
        traceLine(ring);
        ctx.closePath();
      }
    }
  };
  // 📌 高精度データのある国は原則として NE の境界線を描かないが、
  // 単位境界線を引かない広さ（ACCURATE_UNIT_STROKE_MAX_SPAN 超）
  // では、日本以外の国は NE admin_1 の境界線が唯一の手がかりに
  // なるため抑止しない（日本の都道府県境は prefLines が担うので、
  // 日本は全範囲で抑止する）
  const unitStrokes = lonSpan <= ACCURATE_UNIT_STROKE_MAX_SPAN;
  const neSkip = (u: BBoxed<StreetAdminUnit>): boolean =>
    u.v.cc !== undefined &&
    acc.countries.has(u.v.cc) &&
    (unitStrokes || u.v.cc === 'JPN');
  traceAdmin(data.admin2.filter(u => !neSkip(u)));
  ctx.strokeStyle = 'rgba(133,122,110,0.55)';
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.stroke();
  // 🎯 高精度の市区町村・郡界（細く。狭い範囲のときだけ引く。
  // 広い範囲では陸地の描き直しと都道府県境だけを高精度化する）
  if (unitStrokes) {
    traceAdmin(acc.units);
    ctx.strokeStyle = 'rgba(133,122,110,0.55)';
    ctx.lineWidth = Math.max(1, 1.5 * scale);
    ctx.stroke();
  }
  traceAdmin(data.admin1.filter(u => !neSkip(u)));
  ctx.strokeStyle = 'rgba(105,95,88,0.8)';
  ctx.lineWidth = Math.max(1.3, 2.3 * scale);
  ctx.stroke();
  // 🎯 日本の都道府県境（高精度データ由来。少し強く重ねる）
  if (acc.prefLines.length > 0) {
    ctx.beginPath();
    for (const l of acc.prefLines) if (hits(l)) traceLine(l.v);
    ctx.strokeStyle = 'rgba(105,95,88,0.8)';
    ctx.lineWidth = Math.max(1.3, 2.3 * scale);
    ctx.stroke();
  }

  // 🌋 海溝線（PB2002 由来の沈み込み帯ポリライン）。海底陰影と
  // 海岸線・行政界より上、区域塗り・マーカー・ラベルより下に
  // 細く引く。警報区域の塗りや海岸線の強調と競合しないよう、
  // 濃紺の半透明に留める。線は海の上だけが意味を持つが、原典
  // ポリラインは全て海溝軸（海上）にあるためクリップは画角の
  // 矩形に任せる
  if (opts.trenches) {
    drawTrenchLines(
      ctx,
      project,
      view,
      'rgba(43,72,133,0.55)',
      Math.max(1.1, 1.8 * scale),
    );
  }

  // 🌊⛰️ 海域名・地域名ラベル（広域表示のときだけ。斜体で
  // 水域名は青、地域名はグレー）
  const placedL: {x0: number; y0: number; x1: number; y1: number}[] = [];
  if (opts.labels !== false && lonSpan >= 1.2) {
    const maxRank = lonSpan > 15 ? 4 : lonSpan > 6 ? 6 : 8;
    const drawAreaLabels = (
      labels: StreetLabel[],
      dict: Record<string, string>,
      color: string,
      baseSize: number,
    ): void => {
      ctx.textAlign = 'center';
      for (const l of labels) {
        if (l.rank > maxRank) continue;
        if (
          l.lon < view.minLon ||
          l.lon > view.maxLon ||
          l.lat < view.minLat ||
          l.lat > view.maxLat
        )
          continue;
        const p = project(l.lat, l.lon);
        const fontSize = Math.max(14, baseSize * scale);
        ctx.font = `italic ${fontSize}px ${FONT}`;
        const text = dict[l.n] ?? l.n;
        const tw = ctx.measureText(text).width;
        const box = {
          x0: p.x - tw / 2 - 3,
          y0: p.y - fontSize,
          x1: p.x + tw / 2 + 3,
          y1: p.y + 4,
        };
        if (box.x0 < rect.x || box.x1 > rect.x + rect.w) continue;
        if (box.y0 < rect.y || box.y1 > rect.y + rect.h) continue;
        if (
          placedL.some(
            b =>
              box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0,
          )
        )
          continue;
        placedL.push(box);
        ctx.lineWidth = Math.max(2.4, 4 * scale);
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.strokeText(text, p.x, p.y);
        ctx.fillStyle = color;
        ctx.fillText(text, p.x, p.y);
      }
    };
    // 🌋 海溝名ラベル（日本周辺の画角だけ。アンカーは同梱データ
    // の実頂点＝線の上。海域名・地名ラベルと重ならないよう、
    // 占有箱を placedL へ先に登録する）
    if (opts.trenches && isJapanTrenchFrame(view)) {
      ctx.textAlign = 'center';
      for (const l of TRENCH_LABELS) {
        if (
          l.lon < view.minLon ||
          l.lon > view.maxLon ||
          l.lat < view.minLat ||
          l.lat > view.maxLat
        )
          continue;
        const p = project(l.lat, l.lon);
        const fontSize = Math.max(13, 24 * scale);
        ctx.font = `italic ${fontSize}px ${FONT}`;
        const tw = ctx.measureText(l.name).width;
        const box = {
          x0: p.x - tw / 2 - 3,
          y0: p.y - fontSize,
          x1: p.x + tw / 2 + 3,
          y1: p.y + 4,
        };
        if (box.x0 < rect.x || box.x1 > rect.x + rect.w) continue;
        if (box.y0 < rect.y || box.y1 > rect.y + rect.h) continue;
        if (
          placedL.some(
            b =>
              box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0,
          )
        )
          continue;
        placedL.push(box);
        ctx.lineWidth = Math.max(2.4, 4 * scale);
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.strokeText(l.name, p.x, p.y);
        ctx.fillStyle = 'rgba(43,72,133,0.95)';
        ctx.fillText(l.name, p.x, p.y);
      }
    }
    drawAreaLabels(
      data.marineLabels,
      MARINE_NAME_JA,
      'rgba(64,105,140,0.95)',
      27,
    );
    drawAreaLabels(
      data.regionLabels,
      REGION_NAME_JA,
      'rgba(105,105,98,0.95)',
      25,
    );
  }

  // 📍 地名（人口の多い順。表示幅に応じて下限を変える）
  if (opts.labels !== false) {
    const minPop =
      lonSpan > 6
        ? 500_000
        : lonSpan > 3
          ? 100_000
          : lonSpan > 1.5
            ? 30_000
            : 10_000;
    const places = data.places
      .filter(
        p =>
          p.lon >= view.minLon &&
          p.lon <= view.maxLon &&
          p.lat >= view.minLat &&
          p.lat <= view.maxLat &&
          (p.pop >= minPop || p.cap === 1),
      )
      .sort((a, b) => b.cap - a.cap || b.pop - a.pop)
      .slice(0, 60);
    // 📌 海域名・地域名ラベルの占有箱を引き継ぎ、地名ラベルが
    // それらと重ならないようにする
    const placed: {x0: number; y0: number; x1: number; y1: number}[] = [
      ...placedL,
    ];
    ctx.textAlign = 'left';
    for (const p of places) {
      const pt = project(p.lat, p.lon);
      const big = p.cap === 1 || p.pop >= 1_000_000;
      const fontSize = Math.max(
        15,
        (big ? 36 : p.pop >= 100_000 ? 29 : 23) * scale,
      );
      ctx.font = `${big ? 'bold ' : ''}${fontSize}px ${FONT}`;
      const label = placeNameJa(p.n, p.lat);
      const tw = ctx.measureText(label).width;
      // 📌 配置候補は 右 → 左 → 上 → 下 の順に試す。右固定では
      // 重なる・はみ出す場合にラベルごと落ち、地点が密集する
      // 場所（河口部の東京・川崎・横浜など）で地名が欠けたり
      // 寄せ集まって見える。他のラベルと重ならず枠に収まる
      // 最初の候補を採る
      const off = fontSize * 0.55;
      const candidates = [
        {lx: pt.x + off, ly: pt.y + fontSize * 0.35},
        {lx: pt.x - off - tw, ly: pt.y + fontSize * 0.35},
        {lx: pt.x - tw / 2, ly: pt.y - fontSize * 0.6},
        {lx: pt.x - tw / 2, ly: pt.y + fontSize * 1.3},
      ];
      let chosen: {
        lx: number;
        ly: number;
        box: {x0: number; y0: number; x1: number; y1: number};
      } | null = null;
      for (const c of candidates) {
        const box = {
          x0: c.lx - 2,
          y0: c.ly - fontSize,
          x1: c.lx + tw + 2,
          y1: c.ly + 4,
        };
        if (box.x1 > rect.x + rect.w || box.x0 < rect.x) continue;
        if (box.y1 > rect.y + rect.h || box.y0 < rect.y) continue;
        if (
          placed.some(
            b =>
              box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0,
          )
        )
          continue;
        chosen = {lx: c.lx, ly: c.ly, box};
        break;
      }
      if (!chosen) continue;
      const {lx, ly} = chosen;
      placed.push(chosen.box);
      // 📍 地点ドット
      ctx.beginPath();
      ctx.arc(
        pt.x,
        pt.y,
        Math.max(2.6, (big ? 6.5 : 4.5) * scale),
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = '#3d3d3d';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.4, 2.2 * scale);
      ctx.stroke();
      // 🏷️ ラベル（白のハロー付き）
      ctx.lineWidth = Math.max(2.6, 4.5 * scale);
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.strokeText(label, lx, ly);
      ctx.fillStyle = '#1f1f1f';
      ctx.fillText(label, lx, ly);
    }

    // 🏛️ 行政名（ラベル点に小さく控えめに。表示幅が小さい
    // ときだけ出す: admin_1 は概ね都道府県スケール、admin_2 は
    // 郡スケール。地名ラベルとの重なりは placed で回避する）
    const drawAdminLabels = (
      units: BBoxed<StreetAdminUnit>[],
      maxSpan: number,
      baseSize: number,
    ): void => {
      if (lonSpan > maxSpan) return;
      const fontSize = Math.max(13, baseSize * scale);
      ctx.font = `${fontSize}px ${FONT}`;
      ctx.textAlign = 'center';
      for (const u of units) {
        if (
          u.v.lon < view.minLon ||
          u.v.lon > view.maxLon ||
          u.v.lat < view.minLat ||
          u.v.lat > view.maxLat
        )
          continue;
        const pt = project(u.v.lat, u.v.lon);
        const tw = ctx.measureText(u.v.n).width;
        const box = {
          x0: pt.x - tw / 2 - 2,
          y0: pt.y - fontSize,
          x1: pt.x + tw / 2 + 2,
          y1: pt.y + 4,
        };
        if (box.x0 < rect.x || box.x1 > rect.x + rect.w) continue;
        if (box.y0 < rect.y || box.y1 > rect.y + rect.h) continue;
        if (
          placed.some(
            b =>
              box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0,
          )
        )
          continue;
        placed.push(box);
        ctx.lineWidth = Math.max(2.4, 4 * scale);
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.strokeText(u.v.n, pt.x, pt.y);
        ctx.fillStyle = 'rgba(92,84,76,0.95)';
        ctx.fillText(u.v.n, pt.x, pt.y);
      }
    };
    drawAdminLabels(data.admin1, 6, 21);
    drawAdminLabels(
      data.admin2.filter(u => !neSkip(u)),
      1.6,
      18,
    );
    // 🎯 高精度側の市区町村・郡名（面積の大きい順に優先して配置。
    // 日本の市区町村は密度が高いので面積順の優先付けが効く）
    if (lonSpan <= 1.6 && acc.units.length > 0) {
      const cands = acc.units
        .filter(
          u =>
            hits(u) &&
            u.v.n &&
            u.v.lon >= view.minLon &&
            u.v.lon <= view.maxLon &&
            u.v.lat >= view.minLat &&
            u.v.lat <= view.maxLat,
        )
        .sort(
          (a, b) =>
            (b.maxX - b.minX) * (b.maxY - b.minY) -
            (a.maxX - a.minX) * (a.maxY - a.minY),
        )
        .slice(0, 120);
      drawAdminLabels(cands, 1.6, 18);
    }
  }

  // 📌 震源マーカー（ファミリー共通の様式）
  if (opts.hypo) {
    const p = project(opts.hypo.lat, opts.hypo.lon);
    if (
      p.x >= rect.x &&
      p.x <= rect.x + rect.w &&
      p.y >= rect.y &&
      p.y <= rect.y + rect.h
    ) {
      drawHypocenterMark(ctx, p.x, p.y, Math.max(13, 22 * scale));
    }
  }

  // 🏷️ 出典（地図上は短縮表記。実際に描いたライセンス必須の
  // 出典だけを短い名前で ・ 連結する。Natural Earth はパブリック
  // ドメイン、標高データも含め、全出典の正式な帰属表示は
  // リポジトリの README / CREDITS 側に置く方針のため、ここには
  // 載せない。ライセンス必須の出典が何も描かれていない表示
  // （NE フォールバックのみ）では出典行自体を出さない）
  const creditParts: string[] = [];
  if (acc.usedJp) creditParts.push('国土数値情報');
  if (acc.usedTwn) creditParts.push('内政部国土測繪中心');
  if (acc.usedGb) creditParts.push('geoBoundaries');
  if (creditParts.length > 0 && opts.credit !== false) {
    ctx.font = `${Math.max(11, 17 * scale)}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(70,90,100,0.9)';
    ctx.fillText(
      `出典: ${creditParts.join('・')}`,
      rect.x + 10 * scale,
      rect.y + rect.h - 10 * scale,
    );
  }

  ctx.restore();
  return creditParts;
}

// 🖼️ 単体確認用: 見出し付き 2560×1440 のシンプル地図画像
export async function buildStreetMapPng(
  opts: StreetMapOptions & {title?: string; subtitle?: string},
): Promise<Buffer> {
  const W = 2560;
  const H = 1440;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0b141b';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 58px ${FONT}`;
  ctx.fillText(opts.title ?? '周辺地図', 48, 92);
  if (opts.subtitle) {
    const tw = ctx.measureText(opts.title ?? '周辺地図').width;
    ctx.font = `30px ${FONT}`;
    ctx.fillStyle = 'rgba(200,220,235,0.85)';
    ctx.fillText(opts.subtitle, 48 + tw + 28, 92);
  }
  drawStreetMap(ctx, {x: 48, y: 130, w: W - 96, h: H - 178}, opts);
  return canvas.encode('png');
}
