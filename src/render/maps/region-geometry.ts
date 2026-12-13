// ==========================================
// 🗺️ 区域塗りの形状（市区町村ポリゴンによる組み立て）
// ==========================================
// 📌 気象庁の細分区域ポリゴン（eew-polygons、NII Geoshape 由来）
// は区域のおおよその輪郭で、海岸線は実測で平均約 0.009°（約
// 900m）間隔まで一般化され、小さな島は丸ごと欠落する。熊本県
// 天草・芦北地方では区域ポリゴンが 33 リング・694 頂点なのに
// 対し、構成市区町村の実ポリゴンは 1,939 リング・6,970 頂点
// あり、区域ポリゴンが区域の陸地を覆う割合は面積比で 98.3%
// （残りの 1.7% は小島など目立つ部分に偏る。実測値。区域
// ポリゴンのままでは境界線が粗く見える）。
// 📌 そこで塗りの「形状」は、同梱の高精度行政界（国土数値情報
// N03 由来。street-map の下地が陸地の描き直しに使うのと同じ
// データ）の市区町村ポリゴンを区域ごとに束ねて作る。区域への
// 割り当ては、市区町村の最大リング（面積最大）の重心が区域
// ポリゴン内にあることで決める。細分区域は市区町村の集合と
// して定義されるため、この割り当ては構成市区町村と一致する
// （天草・芦北地方では天草市・上天草市・苓北町・芦北町・
// 津奈木町・水俣市の 6 市町と一致したことを実測で確認）。
// 📌 区域ポリゴン自体は「どの区域を塗るか」の定義と割り当ての
// 基準として使い続け、差し替えるのは描く形状だけ。市区町村
// データで割り当てられない区域（国外・データ欠落）は、呼び
// 出し側が区域ポリゴンで塗る。
import {loadAccurateCountry} from './street-map.js';
import {
  pointInPolygon,
  regionPolygonsBbox,
  type RegionPolygons,
} from './region-fill.js';

// 📦 区域名 → 塗り形状（[経度, 緯度] のリング列。even-odd で
// 塗る。市区町村の外周・穴・島のリングを平坦に並べたもの）
export type RegionFillGeometry = ReadonlyMap<string, [number, number][][]>;

// 📐 リングの面積（靴紐公式の符号つき面積）と重心。面積が
// ほぼ 0 のリング（線状）は null
function ringAreaCentroid(
  ring: [number, number][],
): {area: number; lon: number; lat: number} | null {
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const f = xj * yi - xi * yj;
    twiceArea += f;
    cx += (xj + xi) * f;
    cy += (yj + yi) * f;
  }
  if (Math.abs(twiceArea) < 1e-12) return null;
  return {
    area: twiceArea / 2,
    lon: cx / (3 * twiceArea),
    lat: cy / (3 * twiceArea),
  };
}

const geometryCache = new WeakMap<RegionPolygons, RegionFillGeometry>();

/**
 * 🗺️ 区域ごとの塗り形状を市区町村ポリゴンから組み立てる。
 * 戻り値に無い区域は形状の差し替え対象外（区域ポリゴンで塗る）。
 * 結果は区域マスターのオブジェクト同一性でキャッシュする
 * （実運用ではマスターはキャッシュ済みオブジェクトが使い回され、
 * 組み立ては初回だけ走る）。
 */
export function regionFillGeometry(
  regions: RegionPolygons,
): RegionFillGeometry {
  const cached = geometryCache.get(regions);
  if (cached) return cached;
  const out = new Map<string, [number, number][][]>();
  const jp = loadAccurateCountry('JPN');
  if (jp) {
    const entries = Object.entries(regions ?? {}).flatMap(([name, entry]) => {
      if (!entry || !Array.isArray(entry.polygons)) return [];
      const bbox = regionPolygonsBbox(entry.polygons);
      return bbox ? [{name, polygons: entry.polygons, bbox}] : [];
    });
    for (const unit of jp.units) {
      const rings = unit.v.p;
      if (!Array.isArray(rings) || rings.length === 0) continue;
      // 📍 割り当て判定は最大リングの重心で行う（ラベル点は
      // 海上や隣接区域に出る場合があるため使わない）
      let main: {area: number; lon: number; lat: number} | null = null;
      for (const ring of rings) {
        const ac = ringAreaCentroid(ring);
        if (ac && (!main || Math.abs(ac.area) > Math.abs(main.area))) main = ac;
      }
      if (!main) continue;
      for (const entry of entries) {
        const b = entry.bbox;
        if (
          main.lon < b.lonMin ||
          main.lon > b.lonMax ||
          main.lat < b.latMin ||
          main.lat > b.latMax
        ) {
          continue;
        }
        if (!pointInPolygon(main.lon, main.lat, entry.polygons)) continue;
        const list = out.get(entry.name) ?? [];
        for (const ring of rings) list.push(ring);
        out.set(entry.name, list);
        break;
      }
    }
  }
  geometryCache.set(regions, out);
  return out;
}
