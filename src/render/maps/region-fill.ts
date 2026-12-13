// ==========================================
// 🗺️ 細分区域ポリゴンの塗りつぶし
// ==========================================
// 📌 ATLAS マスターデータ「eew-polygons」（気象庁の細分区域 188 件、
// NII Geoshape 由来・CC BY 4.0）を使い、地震・EEW のレポート形式
// マップで対象地域を震度色で半透明に塗るための部品。
// - 地震: 観測点の座標が区域内にあるかを点内判定（レイキャスト）
//   し、区域ごとの最大震度を求める
// - EEW: areaScales の地域名が区域キーと完全一致するため、名前で
//   そのまま塗る
// 📍 ポリゴンは [経度, 緯度] の列。polygons は「ポリゴンの列」で、
// 各ポリゴンは「リングの列」（先頭が外周、残りは穴）。
// ⚠️ 塗りはマーカーの下地であり、座標データそのものは変更しない。
import type {SKRSContext2D} from '@napi-rs/canvas';
import {scaleColor} from './core/constants.js';
import {projectInView, type MapView} from './core/view.js';

// 📌 ATLAS /v1/master/eew-polygons の形式
export interface EewPolygonsMaster {
  // 📦 細分区域名（気象庁の区域名そのまま）→ 区域ポリゴン
  regions: Record<string, EewRegionEntry>;
}

export interface EewRegionEntry {
  // 🔢 区域コード
  code: number;
  // 📝 都道府県名
  pref: string;
  // 🗺️ ポリゴン列（[経度, 緯度] のリング列の列）
  polygons: [number, number][][][];
}

// 📦 区域名 → 区域ポリゴンの対応表
export type RegionPolygons = Readonly<Record<string, EewRegionEntry>>;

// ------------------------------------------
// 📍 点内判定（レイキャスト）
// ------------------------------------------
/**
 * 📍 点がリングの内側にあるか（レイキャスト法）。
 * リングは [経度, 緯度] の列で、閉じているかどうかは問わない。
 */
export function pointInRing(
  lon: number,
  lat: number,
  ring: [number, number][],
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * 📍 点が区域ポリゴンの内側にあるか。いずれかのポリゴンの外周に
 * 入り、その穴のどれにも入っていなければ内側とする。
 */
export function pointInPolygon(
  lon: number,
  lat: number,
  polygons: [number, number][][][],
): boolean {
  for (const polygon of polygons ?? []) {
    if (!polygon || polygon.length === 0) continue;
    if (!pointInRing(lon, lat, polygon[0])) continue;
    let inHole = false;
    for (let r = 1; r < polygon.length; r++) {
      if (pointInRing(lon, lat, polygon[r])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

// 🗺️ 区域ポリゴン全体の外接矩形（ビューとの重なり判定用）
export function regionPolygonsBbox(
  polygons: [number, number][][][],
): {lonMin: number; lonMax: number; latMin: number; latMax: number} | null {
  let lonMin = Infinity;
  let lonMax = -Infinity;
  let latMin = Infinity;
  let latMax = -Infinity;
  for (const polygon of polygons ?? []) {
    for (const ring of polygon ?? []) {
      for (const [lon, lat] of ring ?? []) {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        if (lon < lonMin) lonMin = lon;
        if (lon > lonMax) lonMax = lon;
        if (lat < latMin) latMin = lat;
        if (lat > latMax) latMax = lat;
      }
    }
  }
  if (!Number.isFinite(lonMin)) return null;
  return {lonMin, lonMax, latMin, latMax};
}

// ------------------------------------------
// 🎨 ビューへの塗りつぶし描画
// ------------------------------------------
// 📌 塗りの不透明度。描画サンプル比較（0.30 / 0.45 / 0.65）で
// 濃いめの 0.65 を確定値とする
export const REGION_FILL_ALPHA = 0.65;
// 📌 輪郭線の色係数。震度色をこの倍率で暗くした色を、不透明の実線
// で引く。同色の半透明線では塗りとの差が付かず、隣接区域の
// 境界がほぼ見えないため
export const REGION_STROKE_DARKEN = 0.62;
// 📌 輪郭線の線幅（px）。1px では細くて境界が追いにくい
export const REGION_STROKE_WIDTH = 1.5;

/**
 * 🎨 `#rrggbb`（または `#rgb`）の各成分に係数を掛けて暗くした色を
 * 返す。係数は [0, 1] にクランプする（1 で同色、0 で黒）。解釈
 * できない文字列はそのまま返す（呼び出し側の色指定を壊さない）。
 */
export function darkenColor(hex: string, factor: number): string {
  const f = Number.isFinite(factor) ? Math.min(1, Math.max(0, factor)) : 1;
  const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return hex;
  let digits = m[1];
  if (digits.length === 3) {
    digits = digits
      .split('')
      .map(c => c + c)
      .join('');
  }
  const channel = (i: number): string => {
    const v = Math.round(parseInt(digits.slice(i, i + 2), 16) * f);
    return Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(2)}${channel(4)}`;
}

// 📐 リング列（[経度, 緯度]）の外接矩形。点が無ければ null
function ringsBbox(
  rings: [number, number][][],
): {lonMin: number; lonMax: number; latMin: number; latMax: number} | null {
  let lonMin = Infinity;
  let lonMax = -Infinity;
  let latMin = Infinity;
  let latMax = -Infinity;
  for (const ring of rings ?? []) {
    for (const [lon, lat] of ring ?? []) {
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      if (lon < lonMin) lonMin = lon;
      if (lon > lonMax) lonMax = lon;
      if (lat < latMin) latMin = lat;
      if (lat > latMax) latMax = lat;
    }
  }
  if (!Number.isFinite(lonMin)) return null;
  return {lonMin, lonMax, latMin, latMax};
}

/**
 * 🎨 1つのビュー（本図・差し込み図）へ区域の塗りを描く。
 * scaleByName にある区域だけを対象とし、投影した外接矩形がビュー
 * と重ならない区域は描かずに飛ばす。実際に描いた区域数を返す
 * （クレジットへの出典追記の要否に使う）。
 * 📌 geometryByName に区域がある場合は、区域ポリゴンの代わりに
 * その形状（市区町村ポリゴンを束ねたリング列。region-geometry）
 * で塗り・輪郭を描く。区域ポリゴンは海岸線の一般化が粗く小島が
 * 欠落するため、形状だけを差し替える（どの区域を塗るかは
 * scaleByName が決める）。
 */
export function drawRegionFill(
  ctx: SKRSContext2D,
  view: MapView,
  ox: number,
  oy: number,
  w: number,
  h: number,
  regions: RegionPolygons,
  scaleByName: ReadonlyMap<string, number>,
  colorByName?: ReadonlyMap<string, string>,
  geometryByName?: ReadonlyMap<string, [number, number][][]> | null,
): number {
  let filled = 0;
  for (const [name, scale] of scaleByName) {
    const entry = regions[name];
    if (!entry || !Array.isArray(entry.polygons)) continue;
    // 🗺️ 形状の差し替え（市区町村ポリゴン）があればそちらを使う
    const geometry = geometryByName?.get(name);
    const useGeometry = geometry !== undefined && geometry.length > 0;
    const bbox = useGeometry
      ? ringsBbox(geometry)
      : regionPolygonsBbox(entry.polygons);
    if (!bbox) continue;
    const nw = projectInView(view, bbox.latMax, bbox.lonMin);
    const se = projectInView(view, bbox.latMin, bbox.lonMax);
    if (se.x < 0 || nw.x > w || se.y < 0 || nw.y > h) continue;
    // 📌 colorByName が与えられた区域は震度色ではなくその色で塗る
    // （警報・熱中症など、震度以外の深刻度で塗る種別向け）
    const color = colorByName?.get(name) ?? scaleColor(scale);
    ctx.save();
    ctx.beginPath();
    const traceRing = (ring: [number, number][]): void => {
      (ring ?? []).forEach(([lon, lat], i) => {
        const p = projectInView(view, lat, lon);
        if (i === 0) ctx.moveTo(ox + p.x, oy + p.y);
        else ctx.lineTo(ox + p.x, oy + p.y);
      });
      ctx.closePath();
    };
    if (useGeometry) {
      for (const ring of geometry) traceRing(ring);
    } else {
      for (const polygon of entry.polygons) {
        for (const ring of polygon ?? []) traceRing(ring);
      }
    }
    // 📌 穴は even-odd で抜く（外周と穴を1パスで描くため）
    ctx.globalAlpha = REGION_FILL_ALPHA;
    ctx.fillStyle = color;
    ctx.fill('evenodd');
    // 📌 輪郭は震度色を暗くした色の実線（不透明）で引く。同色の
    // 半透明線では塗りとの差が付かず境界が見えなかったため
    ctx.globalAlpha = 1;
    ctx.strokeStyle = darkenColor(color, REGION_STROKE_DARKEN);
    ctx.lineWidth = REGION_STROKE_WIDTH;
    ctx.stroke();
    ctx.restore();
    filled++;
  }
  return filled;
}
