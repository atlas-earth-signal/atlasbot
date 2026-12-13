// ==========================================
// 🏙️ 市区町村ポリゴンマスターの解決（土砂災害・避難情報の地図用）
// ==========================================
// 📌 ATLAS /v1/master/municipality-polygons（国土数値情報 行政区域
// データ N03-2024 由来の市区町村境界ポリゴン、JIS 5桁コードが
// キー）を、区域塗りの仕組み（RegionPolygons / RegionFillSpec）
// へ橋渡しする共有部品。
// 📌 塗りは実ポリゴン（本物の形状があること）が引ける場合
// だけ行う。ポリゴンが引けない市区町村は代表点マーカーへ
// 縮退する（分かったふりをしない）。
// 📍 解決は municipalities.json と同じ解決結果（コード確定済み
// の MunicipalityEntry）を起点に、そのコードでポリゴンを引く。
// 名前だけでは引かない（同名市区町村を誤って塗らないため）。
import {
  pointInPolygon,
  regionPolygonsBbox,
  type RegionPolygons,
} from './region-fill.js';
import type {MunicipalityEntry} from './municipalities.js';

// 📦 ATLAS /v1/master/municipality-polygons の形式（コード → 境界）
export interface MunicipalityPolygonEntry {
  // 📍 市区町村名（政令市の区は「横浜市中区」の形で1件）
  name: string;
  // 📍 都道府県名
  pref: string;
  // 🗺️ ポリゴン列（[経度, 緯度] のリング列の列。eew-polygons
  // と同じ形式）
  polygons: [number, number][][][];
}

export interface MunicipalityPolygonsMaster {
  municipalities: Record<string, MunicipalityPolygonEntry>;
}

// 📝 市区町村ポリゴンの出典クレジット追記（国土数値情報利用
// 約款の出典明示。塗った場合だけクレジットへ付く）。
// 📌 地図フッターはライセンスで必須の出典を短い名前だけで示す
// 規約のため、ここも
// 短名だけにする。正式な帰属表示（「国土数値情報（行政区域
// データ）（国土交通省）を加工して作成」等）は CREDITS.md が正
export const MUNICIPALITY_POLYGON_CREDIT_SUFFIX = '／境界：国土数値情報';

/**
 * 🗺️ 市区町村のポリゴンを区域塗り用の表（名前 → ポリゴン、1件
 * だけ）へ変換する。マスターに無い・形状が不正な場合は null
 * （呼び出し側は代表点マーカーへ縮退する）。
 * anchors はポリゴン全体の外接矩形の四隅で、画角を塗りの範囲
 * へ寄せるために assembleReportMap の viewCoords へ渡す。
 */
/**
 * 📍 座標が属する市区町村名をポリゴンマスターから引く（逆引き）。
 * 外接矩形で候補を絞ってから内外判定する。どの市区町村にも
 * 属さなければ null（推測で最も近い市区町村は返さない）。
 * 📌 用途は、所在地名を持たない観測点（交通量API の観測点など）
 * の地図表示への併記。名前の表記はマスターの name（政令市の区は
 * 「横浜市中区」の形）そのまま。
 */
export function municipalityNameAt(
  polygons: MunicipalityPolygonsMaster['municipalities'] | null,
  lat: number,
  lon: number,
): string | null {
  if (!polygons || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  for (const entry of Object.values(polygons)) {
    if (!entry || !Array.isArray(entry.polygons) || entry.polygons.length === 0)
      continue;
    const bbox = regionPolygonsBbox(entry.polygons);
    if (!bbox) continue;
    if (
      lon < bbox.lonMin ||
      lon > bbox.lonMax ||
      lat < bbox.latMin ||
      lat > bbox.latMax
    )
      continue;
    if (pointInPolygon(lon, lat, entry.polygons)) return entry.name;
  }
  return null;
}

export function resolveMunicipalityFill(
  polygons: MunicipalityPolygonsMaster['municipalities'] | null,
  entry: Pick<MunicipalityEntry, 'code' | 'name' | 'prefName'> | null,
): {
  regions: RegionPolygons;
  key: string;
  anchors: {lat: number; lon: number}[];
} | null {
  if (!polygons || !entry) return null;
  const found = polygons[entry.code];
  if (!found || !Array.isArray(found.polygons) || found.polygons.length === 0)
    return null;
  const bbox = regionPolygonsBbox(found.polygons);
  if (!bbox) return null;
  const key = entry.name;
  return {
    regions: {
      [key]: {
        code: Number(entry.code) || 0,
        pref: entry.prefName,
        polygons: found.polygons,
      },
    },
    key,
    anchors: [
      {lat: bbox.latMin, lon: bbox.lonMin},
      {lat: bbox.latMin, lon: bbox.lonMax},
      {lat: bbox.latMax, lon: bbox.lonMin},
      {lat: bbox.latMax, lon: bbox.lonMax},
    ],
  };
}
