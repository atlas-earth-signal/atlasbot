// ==========================================
// 🗾 レポート形式マップ描画エンジン: 地域ごとの描画とレポート図の組み立て
// ==========================================
// 📌 公開名は src/render/maps/core.ts のバレルが再 export する。
import type {Canvas} from '@napi-rs/canvas';
import type {MunicipalityPolygonsMaster} from '../municipality-polygons.js';
import type {RegionPolygons} from '../region-fill.js';
import type {SKRSContext2D} from '@napi-rs/canvas';
import type {StreetProjector} from '../street-map.js';
import {ACCURATE_UNIT_STROKE_MAX_SPAN} from '../street-map.js';
import {
  type LabelRect,
  type PointLabelJob,
  planPointLabels,
  drawHypocenterMark,
  drawVolcanoMark,
  drawTyphoonMark,
} from './labels.js';
import {MUNICIPALITY_POLYGON_CREDIT_SUFFIX} from '../municipality-polygons.js';
import {
  type MapPoint,
  type ReportPanelItem,
  drawLabelRect,
  drawPanel,
  fitPanelYs,
} from './panel.js';
import {
  W,
  H,
  MAP_W,
  MAP_H,
  INSET_H,
  INSET_MARGIN,
  OVERVIEW_X,
  OVERVIEW_Y,
  OVERVIEW_W,
  OVERVIEW_H,
  FONT,
  FALLBACK_BG,
  JAPAN_EXTENT,
  OVERVIEW_ZOOM,
} from './constants.js';
import {createCanvas} from '@napi-rs/canvas';
import {drawRegionFill} from '../region-fill.js';
import {drawStreetMap} from '../street-map.js';
import {
  lonToWorldX,
  latToWorldY,
  worldXToLon,
  worldYToLat,
  type MapView,
  projectInView,
  type HypoMarkerKind,
  planReportRegions,
} from './view.js';
import {regionPolygonsBbox} from '../region-fill.js';

// ------------------------------------------
// 🗾 下地（自前描画の簡易行政地図）
// ------------------------------------------
/**
 * 📝 クレジットの地図帰属を、実際に描いた境界データの出典に
 * 合わせて差し替える（純粋関数）。クレジット方式として、
 * ライセンス必須の出典だけを短い
 * 名前で ・ 連結して「地図: …」の部分に入れる。データ出典の
 * 部分（「震度: 気象庁…」など）はそのまま残す。ライセンス必須
 * の出典が何も描かれていない場合（Natural Earth のみ）は、
 * 地図帰属の部分自体を出さない。
 * 📌 ビルダー側のクレジット文字列は「地図: 国土地理院」
 * の部分を含んで渡され、ここで実描画に合わせて書き換える。
 */
export function mapCreditForSources(credit: string, sources: string[]): string {
  if (!credit.includes('地図: 国土地理院')) return credit;
  if (sources.length === 0) {
    return credit
      .replace('地図: 国土地理院 / ', '')
      .replace('地図: 国土地理院', '');
  }
  return credit.replace('地図: 国土地理院', `地図: ${sources.join('・')}`);
}

// 🗾 地図の下地を自前描画の簡易行政地図で描く。core の Web
// メルカトル投影を street-map へ注入し、下地の陸地・境界と
// この後の重畳（マーカー・区域塗り）の位置を一致させる。
// 戻り値は実際に描いたライセンス必須の出典名（クレジット用）
function drawBase(
  ctx: SKRSContext2D,
  view: MapView,
  ox: number,
  oy: number,
  w: number,
  h: number,
  seafloor = false,
  trenches = false,
): string[] {
  const minLon = worldXToLon(view.left, view.zoom);
  const maxLon = worldXToLon(view.left + w, view.zoom);
  const maxLat = worldYToLat(view.top, view.zoom);
  const minLat = worldYToLat(view.top + h, view.zoom);
  const projector: StreetProjector = {
    project: (lat, lon) => {
      const p = projectInView(view, lat, lon);
      return {x: ox + p.x, y: oy + p.y};
    },
    inverse: (x, y) => ({
      lat: worldYToLat(view.top + (y - oy), view.zoom),
      lon: worldXToLon(view.left + (x - ox), view.zoom),
    }),
    bbox: {minLon, minLat, maxLon, maxLat},
    lonSpanDeg: maxLon - minLon,
  };
  return drawStreetMap(
    ctx,
    {x: ox, y: oy, w, h},
    {
      centerLat: (minLat + maxLat) / 2,
      centerLon: (minLon + maxLon) / 2,
      spanLonDeg: maxLon - minLon,
      labels: true,
      relief: true,
      seafloor,
      trenches,
      projector,
      // 🏷️ 地図内クレジットはレポート図のクレジット帯が担う
      credit: false,
    },
  );
}

// ------------------------------------------
// 🗾 地域ごとの描画
// ------------------------------------------
export interface MapRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  view: MapView;
  label?: string;
  points: MapPoint[];
  hypo: {lat: number; lon: number} | null;
  // 📍 震源マーカーの形（任意。既定は × 印）
  hypoMarker?: HypoMarkerKind;
  // 📝 震源マーカーのラベル（任意。既定は「震源」）
  hypoLabel?: string;
  // 📝 震源ラベルが震源マーカー自体に被らないようにする（任意）
  hypoLabelAvoidsMarker?: boolean;
  // 🚫 ラベルを置かない範囲（緯度経度の多角形列。任意）
  labelAvoidPolygons?: {lat: number; lon: number}[][];
}

export interface DrawRegionOptions {
  labelMode: 'plan' | 'choose';
  // 海底地形の陰影を下地に重ねるか（任意。海が主役の地図だけが
  // 有効化する。津波・地震のビルダーが assembleReportMap 経由で渡す）
  seafloor?: boolean;
  // 🌋 海溝線を下地に重ねるか（任意。海が主役の地図だけが
  // 有効化する。assembleReportMap 経由で渡す）
  trenches?: boolean;
  underlay?: (
    ctx: SKRSContext2D,
    toPx: (lat: number, lon: number) => {x: number; y: number},
  ) => void;
  // 🗺️ 細分区域の塗り（任意。下地の上、マーカーの下に描く）
  regionFill?: RegionFillSpec | null;
  // 🏙️ 市区町村境界の下敷き（任意。市区町村ポリゴンを塗る地図
  // が、塗りの対象以外の市区町村の境界も薄く引くために渡す）
  municipalityBoundaries?: MunicipalityPolygonsMaster['municipalities'] | null;
}

// 📝 区域ポリゴンの出典クレジット（EEW 細分区域ポリゴンの
// 既定）。区域を塗った場合だけクレジットへ追記する。
// 📌 地図フッターはライセンスで必須の出典を短い名前だけで示す
// 規約のため、ここも
// 短名だけにする。正式な帰属表示（『気象庁防災情報発表区域
// データセット』Geoshape リポジトリ、国立情報学研究所作成、
// CC BY 4.0 等）は CREDITS.md が正
export const EEW_REGION_CREDIT_SUFFIX = '／区域：NII Geoshape';

// 🗺️ 細分区域の塗りの指定（区域ポリゴンと区域名→震度の対応）
export interface RegionFillSpec {
  // 📦 区域名 → 区域ポリゴン
  regions: RegionPolygons;
  // 📌 塗る区域名 → 震度
  scaleByName: ReadonlyMap<string, number>;
  // 🎨 区域名 → 塗り色の上書き（任意。震度以外の深刻度で塗る
  // 種別向け。無い区域は震度色で塗る）
  colorByName?: ReadonlyMap<string, string>;
  // 📝 区域ポリゴンの出典クレジットの追記分（任意。一次細分区域
  // ポリゴン・市区町村ポリゴンなど EEW 細分区域以外の出典で
  // 塗る場合に、その出典の表記へ差し替える。未指定なら
  // EEW_REGION_CREDIT_SUFFIX）
  creditSuffix?: string;
  // 🗺️ 塗り形状の差し替え（任意。区域名→市区町村ポリゴンの
  // リング列。region-geometry が組み立てる。区域ポリゴンは
  // 海岸線の一般化が粗いため、形状だけを差し替える）
  geometryByName?: ReadonlyMap<string, [number, number][][]> | null;
}

// 📍 マーカーの重なり回避（描画位置のみをずらす）
function separateMarkers(
  items: {point: MapPoint; x: number; y: number}[],
): {point: MapPoint; x: number; y: number}[] {
  const sorted = [...items].sort((a, b) => b.point.rank - a.point.rank);
  const placed: {point: MapPoint; x: number; y: number}[] = [];
  const overlaps = (x: number, y: number, r: number): boolean =>
    placed.some(
      p => Math.hypot(p.x - x, p.y - y) < (p.point.radius + r) * 0.55,
    );
  for (const item of sorted) {
    let {x, y} = item;
    if (overlaps(x, y, item.point.radius)) {
      let found = false;
      for (const d of [8, 12, 14]) {
        for (let i = 0; i < 8 && !found; i++) {
          const ang = (i / 8) * Math.PI * 2;
          const nx = item.x + Math.cos(ang) * d;
          const ny = item.y + Math.sin(ang) * d;
          if (!overlaps(nx, ny, item.point.radius)) {
            x = nx;
            y = ny;
            found = true;
          }
        }
        if (found) break;
      }
    }
    placed.push({point: item.point, x, y});
  }
  return placed;
}

// 🌋 火山マーカー (drawVolcanoMark, s=13) の実描画範囲 (地域内の
// 相対座標)。白い下地は s*1.3 倍で描かれるため、その外形で取る:
// 横 ±17px、縦は頂点 -0.9 倍〜底辺 +0.7 倍で -16〜+12px
export function volcanoMarkRect(x: number, y: number): LabelRect {
  return {x: x - 17, y: y - 16, w: 34, h: 28};
}

// 🚫 ラベル配置で火山マーカーを避けるための障害物矩形。実描画
// 範囲に 6px の間隔を足したもの。これを障害物に加えると、
// ラベルはマーカーに触れない候補だけから選ばれる
export function volcanoMarkBlockRect(x: number, y: number): LabelRect {
  const r = volcanoMarkRect(x, y);
  return {x: r.x - 6, y: r.y - 6, w: r.w + 12, h: r.h + 12};
}

// 🚫 緯度経度の多角形をビューへ投影した外接矩形 (地域内の相対
// 座標)。頂点が1つも無ければ null
export function polygonBlockRect(
  view: MapView,
  polygon: {lat: number; lon: number}[],
): LabelRect | null {
  if (polygon.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of polygon) {
    const {x, y} = projectInView(view, p.lat, p.lon);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return {x: minX, y: minY, w: maxX - minX, h: maxY - minY};
}

// 🏙️ 市区町村境界の下敷きの線（下地の単位境界線と同じ色系で、
// 塗りの下に敷いても主張しない控えめな値にする）
export const MUNICIPALITY_BOUNDARY_STROKE = 'rgba(133,122,110,0.5)';
export const MUNICIPALITY_BOUNDARY_WIDTH = 1;

/**
 * 🏙️ 表示範囲内の全市区町村の境界線を、塗りの下に薄く引く。
 * 市区町村ポリゴンを塗る地図（停電・避難・土砂）では、対象の
 * 市区町村の塗りだけだと、それ以外の陸地は境界が無く一枚に
 * 見える。データは塗りと同じ市区町村ポリゴンマスター
 * （N03-2024）をそのまま使い、外接矩形が表示範囲と重なる市区
 * 町村だけを描く（呼び出し側で地域矩形にクリップされる）。
 * 📌 二重描きの回避: 下地（street-map）は表示幅が
 * ACCURATE_UNIT_STROKE_MAX_SPAN（4度）以下のときに高精度の単位
 * 境界線を既に引いているため、その範囲では引かない。単位境界線
 * が無くなる広い範囲（都道府県規模など）だけを本関数が担う。
 * 戻り値は実際に描いた市区町村数（クレジット追記と検証用）。
 */
export function drawMunicipalityBoundaryUnderlay(
  ctx: SKRSContext2D,
  view: MapView,
  ox: number,
  oy: number,
  w: number,
  h: number,
  polygons: MunicipalityPolygonsMaster['municipalities'] | null,
): number {
  if (!polygons) return 0;
  const minLon = worldXToLon(view.left, view.zoom);
  const maxLon = worldXToLon(view.left + w, view.zoom);
  // 📐 狭い範囲では下地が単位境界線を引いている（二重描き回避）
  if (maxLon - minLon <= ACCURATE_UNIT_STROKE_MAX_SPAN) return 0;
  const maxLat = worldYToLat(view.top, view.zoom);
  const minLat = worldYToLat(view.top + h, view.zoom);
  ctx.save();
  ctx.strokeStyle = MUNICIPALITY_BOUNDARY_STROKE;
  ctx.lineWidth = MUNICIPALITY_BOUNDARY_WIDTH;
  ctx.beginPath();
  let drawn = 0;
  for (const entry of Object.values(polygons)) {
    if (!entry || !Array.isArray(entry.polygons) || entry.polygons.length === 0)
      continue;
    const bbox = regionPolygonsBbox(entry.polygons);
    if (!bbox) continue;
    if (
      bbox.lonMax < minLon ||
      bbox.lonMin > maxLon ||
      bbox.latMax < minLat ||
      bbox.latMin > maxLat
    )
      continue;
    drawn++;
    for (const polygon of entry.polygons) {
      for (const ring of polygon) {
        ring.forEach(([lon, lat], i) => {
          const p = projectInView(view, lat, lon);
          if (i === 0) ctx.moveTo(ox + p.x, oy + p.y);
          else ctx.lineTo(ox + p.x, oy + p.y);
        });
        ctx.closePath();
      }
    }
  }
  ctx.stroke();
  ctx.restore();
  return drawn;
}

// 📌 戻り値: filled=この地域で実際に描いた区域塗りの件数
// （クレジットへの区域出典の追記要否に使う）、sources=この地域の
// 下地で実際に描いた境界データの出典名（クレジット用）、
// boundaries=市区町村境界の下敷きを描いた市区町村数
async function drawRegion(
  ctx: SKRSContext2D,
  region: MapRegion,
  opts: DrawRegionOptions,
): Promise<{filled: number; sources: string[]; boundaries: number}> {
  ctx.save();
  ctx.beginPath();
  ctx.rect(region.x, region.y, region.w, region.h);
  ctx.clip();
  const baseSources = drawBase(
    ctx,
    region.view,
    region.x,
    region.y,
    region.w,
    region.h,
    opts.seafloor ?? false,
    opts.trenches ?? false,
  );
  if (opts.underlay) {
    opts.underlay(ctx, (lat, lon) => {
      const p = projectInView(region.view, lat, lon);
      return {x: region.x + p.x, y: region.y + p.y};
    });
  }
  // 🏙️ 市区町村境界の下敷きは塗りより下に敷く
  const boundaryCount = opts.municipalityBoundaries
    ? drawMunicipalityBoundaryUnderlay(
        ctx,
        region.view,
        region.x,
        region.y,
        region.w,
        region.h,
        opts.municipalityBoundaries,
      )
    : 0;
  // 🗺️ 区域の塗りは下地の上、マーカーより下に描く
  let filledCount = 0;
  if (opts.regionFill && opts.regionFill.scaleByName.size > 0) {
    filledCount = drawRegionFill(
      ctx,
      region.view,
      region.x,
      region.y,
      region.w,
      region.h,
      opts.regionFill.regions,
      opts.regionFill.scaleByName,
      opts.regionFill.colorByName,
      opts.regionFill.geometryByName,
    );
  }
  const inRegion = (x: number, y: number, margin: number): boolean =>
    x >= -margin &&
    y >= -margin &&
    x <= region.w + margin &&
    y <= region.h + margin;
  const items: {point: MapPoint; x: number; y: number}[] = [];
  for (const p of region.points) {
    const pos = projectInView(region.view, p.lat, p.lon);
    if (inRegion(pos.x, pos.y, p.radius))
      items.push({point: p, x: pos.x, y: pos.y});
  }
  const placed = separateMarkers(items);
  for (const m of [...placed].sort((a, b) => a.point.rank - b.point.rank)) {
    const cx = region.x + m.x;
    const cy = region.y + m.y;
    ctx.beginPath();
    ctx.arc(cx, cy, m.point.radius, 0, Math.PI * 2);
    ctx.fillStyle = m.point.color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    if (m.point.markerLabel) {
      ctx.font = `bold ${m.point.radius >= 15 ? 15 : 12}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = m.point.darkLabel ? '#212121' : '#ffffff';
      ctx.fillText(m.point.markerLabel, cx, cy + 1);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
    }
  }
  // 📍 震源位置のマーカー（既定は × 印。火山は三角形、台風は ◎ で描き分け、
  // ラベルも「震源」ではなく火山名にする）
  let hypoPos: {x: number; y: number} | null = null;
  if (region.hypo) {
    const pos = projectInView(region.view, region.hypo.lat, region.hypo.lon);
    if (inRegion(pos.x, pos.y, 20)) {
      hypoPos = pos;
      if (region.hypoMarker === 'triangle') {
        drawVolcanoMark(ctx, region.x + pos.x, region.y + pos.y, 13);
      } else if (region.hypoMarker === 'typhoon') {
        drawTyphoonMark(ctx, region.x + pos.x, region.y + pos.y, 13);
      } else {
        drawHypocenterMark(ctx, region.x + pos.x, region.y + pos.y, 13);
      }
    }
  }
  // 📝 ラベル（最上位の点と震源位置）
  const jobs: PointLabelJob[] = [];
  const top = [...placed].sort((a, b) => b.point.rank - a.point.rank)[0];
  if (top)
    jobs.push({x: top.x, y: top.y, r: top.point.radius, text: top.point.name});
  if (hypoPos) {
    jobs.push({
      x: hypoPos.x,
      y: hypoPos.y,
      r: 10,
      text: region.hypoLabel ?? '震源',
      isHypo: true,
    });
  }
  // 📝 マーカー脇の詳細ラベル（labelText を持つ点。優先度の高い
  // 点から計画し、名前・震源ラベルと同じ配置規則で置く）
  const detailJobs = placed
    .filter(
      m => typeof m.point.labelText === 'string' && m.point.labelText !== '',
    )
    .sort((a, b) => b.point.rank - a.point.rank);
  for (const m of detailJobs) {
    jobs.push({
      x: m.x,
      y: m.y,
      r: m.point.radius,
      text: m.point.labelText!,
      dropIfBlocked: m.point.labelDropIfBlocked ?? false,
    });
  }
  if (jobs.length > 0) {
    const hardRects: LabelRect[] = placed.map(m => ({
      x: m.x - m.point.radius,
      y: m.y - m.point.radius,
      w: m.point.radius * 2,
      h: m.point.radius * 2,
    }));
    // 🌋 火山マーカー自体も障害物にする (任意指定)。▲ は塗り
    // つぶしで、ラベルの第一候補 (右隣) がマーカーの大部分を
    // 覆ってしまうため (震源の × は線画なので対象外)
    if (region.hypoLabelAvoidsMarker && hypoPos) {
      hardRects.push(volcanoMarkBlockRect(hypoPos.x, hypoPos.y));
    }
    // 🚫 避ける範囲 (噴煙ウェッジ等) の外接矩形も障害物にする。
    // 地域の半分を超える大きな矩形はラベル置き場を奪いすぎる
    // ため加えない
    for (const polygon of region.labelAvoidPolygons ?? []) {
      const block = polygonBlockRect(region.view, polygon);
      if (block && block.w * block.h <= region.w * region.h * 0.5)
        hardRects.push(block);
    }
    const labels = planPointLabels(
      ctx,
      jobs,
      region.w,
      region.h,
      hardRects,
      opts.labelMode,
    );
    for (const label of labels) drawLabelRect(ctx, label, region.x, region.y);
  }
  ctx.restore();
  if (region.label) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(region.x, region.y, region.w, region.h);
    ctx.font = `14px ${FONT}`;
    const tw = Math.ceil(ctx.measureText(region.label).width) + 12;
    ctx.fillStyle = 'rgba(4,10,16,0.78)';
    ctx.fillRect(region.x, region.y, tw, 22);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(region.label, region.x + 6, region.y + 16);
  }
  return {filled: filledCount, sources: baseSources, boundaries: boundaryCount};
}

// 📌 概観図の中でも対象が見えるようにするための線群の指定
export interface OverviewLineSpec {
  // 🗺️ 線群（各線は緯度経度の列）
  lines: {lat: number; lon: number}[][];
  // 🎨 線色（メイン図の下地と同じ色）
  color: string;
}

export interface OverviewPlan {
  // 🗾 概観図のビュー
  view: MapView;
  // 📌 広域ビューへ切り替えたかどうか
  wide: boolean;
  // 📍 描くべき震源（経度は日付変更線を跨ぐ場合に日本の中心へ
  // 寄せて正規化済み）。無ければ null
  hypo: {lat: number; lon: number} | null;
}

// 📐 概観図の標準ビュー（日本全域、原点は自由）。
// 📌 日本範囲の中心をズーム4で置くと、メルカトルの高さ方向は
// 日本範囲（緯度24–46）で約309pxあり、枠の高さ216pxを超えて
// 北海道北部（約42.4度以北）が構造的に切れる（上川・日高の
// 警報図が実例）。日本範囲に余白を取って収まる最大ズームを
// 選ぶ（実質ズーム3で全域が収まる）
function standardOverviewView(): MapView {
  const margin = 8;
  for (let z = OVERVIEW_ZOOM; z >= 0; z--) {
    const w =
      lonToWorldX(JAPAN_EXTENT.lonMax, z) - lonToWorldX(JAPAN_EXTENT.lonMin, z);
    const h =
      latToWorldY(JAPAN_EXTENT.latMin, z) - latToWorldY(JAPAN_EXTENT.latMax, z);
    if (w > OVERVIEW_W - margin * 2 || h > OVERVIEW_H - margin * 2) continue;
    const cx =
      (lonToWorldX(JAPAN_EXTENT.lonMin, z) +
        lonToWorldX(JAPAN_EXTENT.lonMax, z)) /
      2;
    const cy =
      (latToWorldY(JAPAN_EXTENT.latMin, z) +
        latToWorldY(JAPAN_EXTENT.latMax, z)) /
      2;
    return {zoom: z, left: cx - OVERVIEW_W / 2, top: cy - OVERVIEW_H / 2};
  }
  const center = {
    lat: (JAPAN_EXTENT.latMin + JAPAN_EXTENT.latMax) / 2,
    lon: (JAPAN_EXTENT.lonMin + JAPAN_EXTENT.lonMax) / 2,
  };
  return {
    zoom: 0,
    left: lonToWorldX(center.lon, 0) - OVERVIEW_W / 2,
    top: latToWorldY(center.lat, 0) - OVERVIEW_H / 2,
  };
}

/**
 * 📌 全国概観図のビューを決める（純粋関数）。
 * 震源が日本範囲の内側なら標準ビュー（震源もそのまま描く。
 * 標準ビューは日本全域が必ず収まる画角のため、範囲内の震源は
 * 必ず枠内に出る）。範囲外（国外地震）なら、日本全域と震源の
 * 両方が収まる広域ビューへ切り替える: 日本の中心経度へ寄せて
 * 震源経度を正規化し（日付変更線の短い側で結ぶ）、両者を含む
 * 範囲が概観図に収まる最大ズームを選ぶ（: 概観図でも
 * 震源の位置が日本との関係で分かるようにする）。
 */
export function overviewViewFor(
  hypo: {lat: number; lon: number} | null,
): OverviewPlan {
  const standard = standardOverviewView();
  if (!hypo) return {view: standard, wide: false, hypo: null};
  if (
    hypo.lat >= JAPAN_EXTENT.latMin &&
    hypo.lat <= JAPAN_EXTENT.latMax &&
    hypo.lon >= JAPAN_EXTENT.lonMin &&
    hypo.lon <= JAPAN_EXTENT.lonMax
  ) {
    return {view: standard, wide: false, hypo};
  }
  const centerLon = (JAPAN_EXTENT.lonMin + JAPAN_EXTENT.lonMax) / 2;
  let lon = hypo.lon;
  while (lon - centerLon > 180) lon -= 360;
  while (lon - centerLon < -180) lon += 360;
  const latMin = Math.min(JAPAN_EXTENT.latMin, hypo.lat);
  const latMax = Math.max(JAPAN_EXTENT.latMax, hypo.lat);
  const lonMin = Math.min(JAPAN_EXTENT.lonMin, lon);
  const lonMax = Math.max(JAPAN_EXTENT.lonMax, lon);
  const margin = 8;
  for (let z = OVERVIEW_ZOOM; z >= 0; z--) {
    const w = lonToWorldX(lonMax, z) - lonToWorldX(lonMin, z);
    const h = latToWorldY(latMin, z) - latToWorldY(latMax, z);
    if (w > OVERVIEW_W - margin * 2 || h > OVERVIEW_H - margin * 2) continue;
    const cx = (lonToWorldX(lonMin, z) + lonToWorldX(lonMax, z)) / 2;
    const cy = (latToWorldY(latMin, z) + latToWorldY(latMax, z)) / 2;
    return {
      view: {zoom: z, left: cx - OVERVIEW_W / 2, top: cy - OVERVIEW_H / 2},
      wide: true,
      hypo: {lat: hypo.lat, lon},
    };
  }
  // 📌 ズーム0でも収まらない場合は最も広いビューで返す
  return {view: standard, wide: true, hypo: {lat: hypo.lat, lon}};
}

// 🗾 全国概観図を描く。震源が枠内ならマーカーも描き、枠外なら
// 日本と震源の両方が入る広域ビューへ切り替える。
// マーカーの形はメイン図と揃える（火山は三角形、台風は ◎）。
// 線群の指定（overviewLines）があれば、点・マーカーに先立って
// 対象の線（河川線など）もなぞる
async function drawOverview(
  ctx: SKRSContext2D,
  points: MapPoint[],
  hypo: {lat: number; lon: number} | null,
  hypoMarker: HypoMarkerKind = 'cross',
  overviewLines: OverviewLineSpec | null = null,
  overviewDraw: AssembleReportMapOptions['overviewDraw'] = undefined,
  seafloor = false,
  trenches = false,
): Promise<void> {
  // 🌏 自前描画の指定があれば、通常の概観図の代わりにそちらを
  // 描く（枠線だけ共通。クレジットは描画側が担う）
  if (overviewDraw) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(OVERVIEW_X, OVERVIEW_Y, OVERVIEW_W, OVERVIEW_H);
    ctx.clip();
    overviewDraw(
      ctx,
      {x: OVERVIEW_X, y: OVERVIEW_Y, w: OVERVIEW_W, h: OVERVIEW_H},
      hypo,
    );
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.strokeRect(OVERVIEW_X, OVERVIEW_Y, OVERVIEW_W, OVERVIEW_H);
    return;
  }
  const plan = overviewViewFor(hypo);
  const view = plan.view;
  ctx.save();
  ctx.beginPath();
  ctx.rect(OVERVIEW_X, OVERVIEW_Y, OVERVIEW_W, OVERVIEW_H);
  ctx.clip();
  const sources = drawBase(
    ctx,
    view,
    OVERVIEW_X,
    OVERVIEW_Y,
    OVERVIEW_W,
    OVERVIEW_H,
    seafloor,
    trenches,
  );
  // 🗺️ 対象の線（河川線など）は点・マーカーより先に引く。
  // 枠外へ出る部分はクリップで切り落とされる
  if (overviewLines && overviewLines.lines.length > 0) {
    ctx.strokeStyle = overviewLines.color;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const line of overviewLines.lines) {
      line.forEach((c, i) => {
        const pos = projectInView(view, c.lat, c.lon);
        if (i === 0) ctx.moveTo(OVERVIEW_X + pos.x, OVERVIEW_Y + pos.y);
        else ctx.lineTo(OVERVIEW_X + pos.x, OVERVIEW_Y + pos.y);
      });
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const p of points) {
    const pos = projectInView(view, p.lat, p.lon);
    if (pos.x < 0 || pos.y < 0 || pos.x > OVERVIEW_W || pos.y > OVERVIEW_H)
      continue;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(OVERVIEW_X + pos.x, OVERVIEW_Y + pos.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  if (plan.hypo) {
    const pos = projectInView(view, plan.hypo.lat, plan.hypo.lon);
    if (
      pos.x >= 0 &&
      pos.y >= 0 &&
      pos.x <= OVERVIEW_W &&
      pos.y <= OVERVIEW_H
    ) {
      if (hypoMarker === 'triangle') {
        drawVolcanoMark(ctx, OVERVIEW_X + pos.x, OVERVIEW_Y + pos.y, 6);
      } else if (hypoMarker === 'typhoon') {
        drawTyphoonMark(ctx, OVERVIEW_X + pos.x, OVERVIEW_Y + pos.y, 6);
      } else {
        drawHypocenterMark(ctx, OVERVIEW_X + pos.x, OVERVIEW_Y + pos.y, 6);
      }
    }
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1;
  ctx.strokeRect(OVERVIEW_X, OVERVIEW_Y, OVERVIEW_W, OVERVIEW_H);
  // 📝 クレジットは下地の上に直接描くと読みにくいため、
  // 背後にヘッダーと同じ半透明の濃色パネルを敷く。
  // 📌 実際に描いたライセンス必須の出典だけを出す。
  // 何も描かれていない
  // 場合（Natural Earth のみ）は出典行自体を出さない
  if (sources.length > 0) {
    const overviewCredit = `出典：${sources.join('・')}`;
    ctx.font = `11px ${FONT}`;
    const creditTextW = ctx.measureText(overviewCredit).width;
    drawOverviewCreditPanel(ctx, creditTextW);
    ctx.fillStyle = '#dfe9f5';
    // 📐 文字はパネルの左端＋内側余白から左寄せで描く。右寄せで
    // パネルの右端に揃えると余白が左側へ全て寄り、最後の文字が
    // パネルの右端（角丸）に重なってはみ出して見えるため
    ctx.textAlign = 'left';
    const creditPos = overviewCreditTextPos(
      creditTextW,
      OVERVIEW_X + OVERVIEW_W - 6,
      OVERVIEW_Y + OVERVIEW_H,
    );
    ctx.fillText(overviewCredit, creditPos.x, creditPos.baselineY);
  }
}

// ------------------------------------------
// 🗾 レポート形式マップの組み立て（メイン入口）
// ------------------------------------------
// 📐 凡例ボックスの高さ
const LEGEND_H = 26;

/**
 * 📐 凡例ボックスの上端 Y を返す（純粋関数）。
 * 差し込み図が無い場合は地図左下（MAP_H-40）。差し込み図がある
 * 場合は、その上に INSET_MARGIN の余白を空けて逃がす（左下固定
 * のままだと凡例が差し込み図の上に描かれてしまうため。）。
 * insetCount は積み重なる差し込み図の段数（0〜2）。
 */
export function legendTopFor(insetCount: number, mapH: number = MAP_H): number {
  if (insetCount <= 0) return mapH - 40;
  const topInsetY =
    mapH -
    INSET_MARGIN -
    insetCount * INSET_H -
    (insetCount - 1) * INSET_MARGIN;
  return topInsetY - INSET_MARGIN - LEGEND_H;
}

// 🎨 ヘッダーバックパネルの色。左下の凡例（0.72）より少し薄いのは、
// パネルの面積が大きく、下の地図を残すため（DESIGN.md §8）
const HEADER_PANEL_BG = 'rgba(4,10,16,0.62)';
// 📐 ヘッダーバックパネルの配置（ヘッダー文字は x=24 始まり）
const HEADER_PANEL_X = 12;
const HEADER_PANEL_Y = 10;
// 📐 パネルの高さ。タイトル（ベースライン 42）と発行時刻（同 68）の
// 2 行を上下の余白つきで覆う固定値
const HEADER_PANEL_H = 74;
// 📐 パネル内側の左右の余白（文字の左右に取る）
const HEADER_PANEL_PAD_X = 12;

/**
 * 📐 ヘッダーバックパネルの矩形を返す（純粋関数）。
 * 幅はタイトル行の実描画幅と発行時刻の実測幅の広い方に合わせ、
 * 文字の左右に HEADER_PANEL_PAD_X の余白を取る。
 */
export function headerPanelRect(
  titleLineW: number,
  issueTimeW: number,
): {x: number; y: number; w: number; h: number} {
  const contentW = Math.max(titleLineW, issueTimeW);
  return {
    x: HEADER_PANEL_X,
    y: HEADER_PANEL_Y,
    w: contentW + HEADER_PANEL_PAD_X * 2,
    h: HEADER_PANEL_H,
  };
}

// ------------------------------------------
// 📝 クレジットの背景（帯・パネル）
// ------------------------------------------
// 📌 クレジットは下地の上に直接描くと、陸地などの busy な
// 下地の上で読みにくくなる。ヘッダーと同じ半透明の濃色
// （HEADER_PANEL_BG）を背後に敷いて可読性を確保する
// （DESIGN.md §8）。クレジットを描く箇所はメイン
// クレジットと概観図クレジットの2か所だけで、どちらもこの
// 節のヘルパーを通す。

// 📐 メインクレジットのフォントサイズと、ベースラインから
// キャンバス下端までの余白（描画側の fillText 位置と揃える）
const CREDIT_FONT_PX = 13;
const CREDIT_BASELINE_BOTTOM = 14;
// 📐 クレジット帯の上余白（文字の上に取る）
const CREDIT_BAND_PAD_TOP = 7;
// 📐 クレジット帯の高さ（= creditBandRect の h）。地図下部に
// 帯を置くビルダーが、メイン図を縮める量の算出に使う
export const CREDIT_BAND_H =
  CREDIT_BASELINE_BOTTOM + CREDIT_FONT_PX + CREDIT_BAND_PAD_TOP;

/**
 * 📐 メインクレジット帯の矩形を返す（純粋関数）。
 * キャンバス下端に全幅で敷き、クレジット行（ベースライン =
 * canvasH - CREDIT_BASELINE_BOTTOM）を上下の余白つきで覆う。
 */
export function creditBandRect(
  canvasW: number,
  canvasH: number,
): {x: number; y: number; w: number; h: number} {
  return {x: 0, y: canvasH - CREDIT_BAND_H, w: canvasW, h: CREDIT_BAND_H};
}

// 📐 概観図クレジットのフォントサイズと、ベースラインから
// 概観図の下端までの余白（描画側の fillText 位置と揃える）
const OVERVIEW_CREDIT_FONT_PX = 11;
const OVERVIEW_CREDIT_BASELINE_BOTTOM = 6;
// 📐 概観図クレジットパネルの内側の余白
const OVERVIEW_CREDIT_PAD_X = 6;
const OVERVIEW_CREDIT_PAD_TOP = 4;

/**
 * 📐 概観図クレジットのパネル矩形を返す（純粋関数）。
 * パネルは右端（right）と概観図の下端（bottom）を基準に置き、
 * 幅は文字の実測幅へ左右の余白を足したものにする。文字は
 * overviewCreditTextPos の位置（パネルの左端＋余白）から
 * 左寄せで描くため、左右対称の余白で文字を覆う。
 */
export function overviewCreditPanelRect(
  textW: number,
  right: number,
  bottom: number,
): {x: number; y: number; w: number; h: number} {
  const h =
    OVERVIEW_CREDIT_BASELINE_BOTTOM +
    OVERVIEW_CREDIT_FONT_PX +
    OVERVIEW_CREDIT_PAD_TOP;
  const w = Math.ceil(textW) + OVERVIEW_CREDIT_PAD_X * 2;
  return {x: right - w, y: bottom - h, w, h};
}

/**
 * 📐 概観図クレジット文字の描画位置を返す（純粋関数）。
 * パネルの左端に内側余白（OVERVIEW_CREDIT_PAD_X）を足した
 * 位置から左寄せで描く。文字の右端は、パネルの右端から
 * 内側余白以上（実測幅の切り上げ分を含む）内側に収まる。
 */
export function overviewCreditTextPos(
  textW: number,
  right: number,
  bottom: number,
): {x: number; baselineY: number} {
  const panel = overviewCreditPanelRect(textW, right, bottom);
  return {
    x: panel.x + OVERVIEW_CREDIT_PAD_X,
    baselineY: bottom - OVERVIEW_CREDIT_BASELINE_BOTTOM,
  };
}

// 🎨 メインクレジットの帯を描く（クレジット文字の前に呼ぶ）
function drawCreditBand(ctx: SKRSContext2D): void {
  const band = creditBandRect(W, H);
  ctx.fillStyle = HEADER_PANEL_BG;
  ctx.fillRect(band.x, band.y, band.w, band.h);
}

// 🎨 概観図クレジットのパネルを描く（クレジット文字の前に呼ぶ）
function drawOverviewCreditPanel(ctx: SKRSContext2D, textW: number): void {
  const panel = overviewCreditPanelRect(
    textW,
    OVERVIEW_X + OVERVIEW_W - 6,
    OVERVIEW_Y + OVERVIEW_H,
  );
  ctx.fillStyle = HEADER_PANEL_BG;
  ctx.beginPath();
  ctx.roundRect(panel.x, panel.y, panel.w, panel.h, 4);
  ctx.fill();
}

export interface AssembleReportMapOptions {
  // 📝 タイトル（日本語）
  titleMain: string;
  // 📝 タイトル（英語サブ）
  titleSub: string;
  // 🕐 発行時刻の表記
  issueTime: string;
  // 📍 描く点群
  points: MapPoint[];
  // 📍 震源（×印）。無ければ null
  hypo: {lat: number; lon: number} | null;
  // 📍 震源マーカーの形（任意。既定は × 印。火山は三角形、台風は ◎）
  hypoMarker?: HypoMarkerKind;
  // 📝 震源マーカーのラベル（任意。既定は「震源」）
  hypoLabel?: string;
  // 📍 ビュー決定だけに使う座標（任意。区域塗りのみの地図で
  // 塗り範囲へメイン図を寄せるために使う）
  viewCoords?: {lat: number; lon: number}[];
  // 📍 メインビューの原点をタイル境界に吸着させない（任意。台風用）
  freeOrigin?: boolean;
  // 📐 画角の最小スパン（任意。市区町村規模の地図用）
  minSpan?: {lat: number; lon: number};
  // 📝 震源ラベルが震源マーカー自体に被らないようにする（任意。火山用）
  hypoLabelAvoidsMarker?: boolean;
  // 🚫 ラベルを置かない範囲（緯度経度の多角形列。任意。火山の
  // 噴煙ウェッジ用）
  labelAvoidPolygons?: {lat: number; lon: number}[][];
  // 📋 パネルの項目
  panelItems: ReportPanelItem[];
  // 📋 パネル項目の開始 Y 座標列
  panelYs: number[];
  // 📝 地図右下のクレジット表記
  credit: string;
  // 📝 ラベルの配置モード
  labelMode: 'plan' | 'choose';
  // 📝 地図左下の凡例（任意）
  legend?: string;
  // 📍 南西諸島インセットのラベル上書き（任意）
  southwestLabel?: string;
  // 📍 メイン図に収まらなかった点のインセットのラベル上書き（任意）
  overflowLabel?: string;
  // 🗾 下地の上に重ねる描画の工場（任意。地域ごとに呼ばれる）
  underlayFor?: () => (
    ctx: SKRSContext2D,
    toPx: (lat: number, lon: number) => {x: number; y: number},
  ) => void;
  // 海底地形の陰影（ETOPO1 由来）を下地の海へ重ねるか（任意）。
  // 海が主役の地図（津波・地震）だけが有効化する。メイン図・
  // 差し込み図・概観図の全ての下地に効く
  seafloorRelief?: boolean;
  // 🌋 海溝線（PB2002 由来）を下地の海へ重ねるか（任意）。
  // 海が主役の地図（津波・地震・EEW・台風・火山・海上系）だけが
  // 有効化する。メイン図・差し込み図・概観図の全ての下地に効く
  trenches?: boolean;
  // 🗺️ 全国概観図に描く線群（任意。河川線など、点を持たない
  // 種別が概観図でも対象を示すために使う）
  overviewLines?: OverviewLineSpec | null;
  // 🌏 概観図の自前描画（任意。通常の概観図の代わりに使う。
  // 世界地図など、行政地図で表せない概観に使う。クレジット表記は
  // 描画側が担う）
  overviewDraw?: (
    ctx: SKRSContext2D,
    rect: {x: number; y: number; w: number; h: number},
    hypo: {lat: number; lon: number} | null,
  ) => void;
  // 🗺️ 細分区域の塗り（任意。実際に塗れた場合だけクレジットへ
  // 区域データの出典を追記する）
  regionFill?: RegionFillSpec | null;
  // 🏙️ 市区町村境界の下敷き（任意。市区町村ポリゴンを塗る地図
  // が渡す。実際に描けた場合だけクレジットへ市区町村ポリゴンの
  // 出典を追記する）
  municipalityBoundaries?: MunicipalityPolygonsMaster['municipalities'] | null;
  // 📊 地図下部の帯（任意。地震の震度別地点数ストリップ用）。
  // 指定がある場合、メイン図の高さは帯＋クレジット帯の分だけ
  // 縮み（地図の内容に帯が被ることはない）、帯はメイン図の
  // 直下・クレジット帯の直上に、地図幅（MAP_W）いっぱいで
  // 描かれる。右パネルと概観図の配置は変わらない
  bottomStrip?: {
    // 📐 帯の高さ（px）
    height: number;
    // 🎨 帯の描画（矩形は x=0・幅 MAP_W・高さ height）
    draw: (
      ctx: SKRSContext2D,
      rect: {x: number; y: number; w: number; h: number},
    ) => void;
  } | null;
  // 🕐 現在時刻（任意。テスト用）
  now?: Date;
}

export async function assembleReportMap(
  opts: AssembleReportMapOptions,
): Promise<Buffer> {
  const canvas: Canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = FALLBACK_BG;
  ctx.fillRect(0, 0, W, H);

  // 📊 下部の帯がある場合、メイン図は帯＋クレジット帯の分だけ
  // 縮める（帯を指定しない地図の画は同じ）
  const stripH = opts.bottomStrip ? opts.bottomStrip.height : 0;
  const mapH = opts.bottomStrip ? MAP_H - stripH - CREDIT_BAND_H : MAP_H;

  // 🗾 地域構成（メイン図＋差し込み図）の計画は純粋関数へ切り出した
  const regions = planReportRegions(opts.points, opts.hypo, {
    southwestLabel: opts.southwestLabel,
    overflowLabel: opts.overflowLabel,
    hypoMarker: opts.hypoMarker,
    hypoLabel: opts.hypoLabel,
    viewCoords: opts.viewCoords,
    freeOrigin: opts.freeOrigin,
    minSpan: opts.minSpan,
    hypoLabelAvoidsMarker: opts.hypoLabelAvoidsMarker,
    labelAvoidPolygons: opts.labelAvoidPolygons,
    mapH,
  });

  const underlay = opts.underlayFor?.();
  let filledRegions = 0;
  let boundaryRegions = 0;
  // 🗾 クレジットの地図帰属は、全地域（メイン図＋差し込み図）の
  // 下地で実際に描いた境界データの出典の和集合で決める
  const baseSources: string[] = [];
  for (const region of regions) {
    const drawn = await drawRegion(ctx, region, {
      labelMode: opts.labelMode,
      seafloor: opts.seafloorRelief ?? false,
      trenches: opts.trenches ?? false,
      underlay,
      regionFill: opts.regionFill ?? null,
      municipalityBoundaries: opts.municipalityBoundaries ?? null,
    });
    filledRegions += drawn.filled;
    boundaryRegions += drawn.boundaries;
    for (const s of drawn.sources)
      if (!baseSources.includes(s)) baseSources.push(s);
  }
  // 📝 区域を実際に塗った場合だけ、クレジットへ区域データの出典
  // （表示義務）を追記する。出典は塗りの指定が持つ表記に従う。
  // 市区町村の塗りが無く境界の下敷きだけを描いた場合も、同じ
  // マスターの出典を追記する（塗りの追記と重複させない）
  const creditWithRegions =
    filledRegions > 0
      ? `${opts.credit}${opts.regionFill?.creditSuffix ?? EEW_REGION_CREDIT_SUFFIX}`
      : boundaryRegions > 0
        ? `${opts.credit}${MUNICIPALITY_POLYGON_CREDIT_SUFFIX}`
        : opts.credit;
  const credit = mapCreditForSources(creditWithRegions, baseSources);

  // 📝 タイトルと発行時刻（地図左上）。白文字＋薄い影だけでは明るい
  // 下地（海・陸地）の上で洗い出されるため、背後に半透明の濃色
  // パネルを敷いて可読性を確保する（DESIGN.md §8）
  ctx.font = `bold 28px ${FONT}`;
  const titleMainW = ctx.measureText(opts.titleMain).width;
  ctx.font = `15px ${FONT}`;
  const titleSubW = ctx.measureText(opts.titleSub).width;
  ctx.font = `16px ${FONT}`;
  const issueTimeW = ctx.measureText(opts.issueTime).width;
  // 📐 タイトル行の実描画幅（タイトル実測＋間隔 12＋サブタイトル
  // 実測）。呼び出し側の見積り（288/348）は実測（224〜308）を
  // 40〜68px 上回り、サブタイトルとの間に不自然な空きができる
  // ため、実測に一本化する。
  // サブタイトルもタイトル実測幅の直後に描く
  const titleLineW = titleMainW + 12 + titleSubW;
  const headerPanel = headerPanelRect(titleLineW, issueTimeW);
  ctx.fillStyle = HEADER_PANEL_BG;
  ctx.beginPath();
  ctx.roundRect(headerPanel.x, headerPanel.y, headerPanel.w, headerPanel.h, 6);
  ctx.fill();
  // 📝 パネルを敷いたのでヘッダー文字に影は付けない
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 28px ${FONT}`;
  ctx.fillText(opts.titleMain, 24, 42);
  ctx.font = `15px ${FONT}`;
  ctx.fillStyle = '#cfe3f5';
  ctx.fillText(opts.titleSub, 24 + titleMainW + 12, 42);
  ctx.fillStyle = '#ffffff';
  ctx.font = `16px ${FONT}`;
  ctx.fillText(opts.issueTime, 24, 68);

  // 📊 地図下部の帯（メイン図の直下・クレジット帯の直上）。
  // クレジット帯より先に描く（帯同士は重ならない）
  if (opts.bottomStrip) {
    opts.bottomStrip.draw(ctx, {x: 0, y: mapH, w: MAP_W, h: stripH});
  }

  // 📝 クレジットの帯（キャンバス下端・全幅）。クレジット文字と
  // 凡例より先に敷く。凡例は自前の濃色背景を持つため、帯の上に
  // 重なっても読める
  drawCreditBand(ctx);

  // 📝 凡例（地図左下）とクレジット（地図右下）
  // 📐 差し込み図がある場合、凡例は差し込み図の上へ逃がす
  const insetCount = regions.length - 1;
  // 📐 クレジットの実測幅。凡例（左寄せ）とクレジット（右寄せ）が
  // 同じ帯で重なる場合は、凡例を1段上へ逃がす
  // （実例: 台風図で凡例とクレジットの文字が中ほどで重なり、
  // 帯の両端も切れて見える形）
  ctx.font = `13px ${FONT}`;
  const creditW = ctx.measureText(credit).width;
  if (opts.legend) {
    ctx.font = `14px ${FONT}`;
    const lw = Math.ceil(ctx.measureText(opts.legend).width) + 16;
    let legendTop = legendTopFor(insetCount, mapH);
    if (16 + lw > MAP_W - 16 - creditW - 8) {
      legendTop -= LEGEND_H + 8;
    }
    ctx.fillStyle = 'rgba(4,10,16,0.72)';
    ctx.fillRect(16, legendTop, lw, LEGEND_H);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(opts.legend, 24, legendTop + 18);
  }
  ctx.fillStyle = '#dfe9f5';
  ctx.font = `13px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 3;
  ctx.fillText(credit, MAP_W - 16, MAP_H - 14);
  ctx.shadowBlur = 0;
  ctx.textAlign = 'left';

  // 📋 パネルと概観図
  // 📐 パネルの開始 Y は組み立て側で一律に fitPanelYs を通し、
  // 最終項目が概観図の下へ隠れないことを全種別で保証する
  drawPanel(ctx, opts.panelItems, fitPanelYs(opts.panelItems));
  await drawOverview(
    ctx,
    opts.points,
    opts.hypo,
    opts.hypoMarker ?? 'cross',
    opts.overviewLines ?? null,
    opts.overviewDraw,
    opts.seafloorRelief ?? false,
    opts.trenches ?? false,
  );

  return canvas.toBuffer('image/png');
}
