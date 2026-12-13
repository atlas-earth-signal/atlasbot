// ==========================================
// 🌋 火山レポートの詳細図化（噴煙ウェッジ・降灰範囲・噴石圏）
// ==========================================
// 📌 火山報の詳細はこれまでパネルの文字でしか示せなかった。
// ハブが型付きで運ぶ構造化詳細のうち
// 地図に描けるものを、レポート地図の下地（underlay）として
// 重ねる:
// - 推定噴煙流向報: 火口から流向への扇形（ウェッジ）
// - 降灰予報: 電文自身の降灰範囲ポリゴン（時間帯別）＋小さな
//   噴石の到達圏（円）＋対象市町村の代表点マーカー
// - 噴火警報・予報など対象市町村を持つ種別: 代表点マーカー
// 📌 市町村はポリゴンをマスターが持たないため、土砂災害警戒
// 情報と同じ作法で「塗り」ではなく代表点マーカーで示す
// （分かったふりをしない）。降灰の範囲そのものは電文の
// ポリゴンで描くので、こちらは実形状になる。
import type {SKRSContext2D} from '@napi-rs/canvas';
import {volcanoTargetAreas} from '../../domain/presentation/volcano.js';
import type {VolcanoEvent} from '../../domain/types.js';
import {
  destinationPoint,
  circlePolygon as circlePolygonWithSteps,
} from './geo.js';
import {
  resolveMunicipality,
  type MunicipalitiesMaster,
} from './municipalities.js';

// ------------------------------------------
// 🧭 噴煙の流向（16方位 → 方位角）
// ------------------------------------------
// 📐 方位角は北=0度・東=90度（時計回り）。地図上では
// x = sin(方位角), y = -cos(方位角) の向きになる
export const PLUME_DIRECTION_BEARINGS: ReadonlyMap<string, number> = new Map([
  ['北', 0],
  ['北北東', 22.5],
  ['北東', 45],
  ['東北東', 67.5],
  ['東', 90],
  ['東南東', 112.5],
  ['南東', 135],
  ['南南東', 157.5],
  ['南', 180],
  ['南南西', 202.5],
  ['南西', 225],
  ['西南西', 247.5],
  ['西', 270],
  ['西北西', 292.5],
  ['北西', 315],
  ['北北西', 337.5],
]);

// 🧭 流向表記から方位角を引く。16方位に無い表記は null
export function plumeDirectionBearing(
  direction: string | null | undefined,
): number | null {
  if (!direction) return null;
  return PLUME_DIRECTION_BEARINGS.get(direction.trim()) ?? null;
}

// ⭕ 中心から半径 km の円の頂点列（純粋関数）。実装は geo.ts に
// 集約し、ここでは火山側の既定ステップ数 (48) を保持する
export function circlePolygon(
  center: {lat: number; lon: number},
  radiusKm: number,
  steps = 48,
): {lat: number; lon: number}[] {
  return circlePolygonWithSteps(center, radiusKm, steps);
}

// 🌋 噴煙ウェッジの長さ (km) と半開き角 (度)。推定噴煙流向報の
// 画角は火山中心の枠（ズーム 9、幅 約245km）で固定されるため、
// 25km なら約130px になり、方向が一目で読める大きさになる
export const PLUME_WEDGE_LENGTH_KM = 25;
export const PLUME_WEDGE_HALF_ANGLE_DEG = 20;

/**
 * 🌋 噴煙ウェッジの多角形（火口 → 流向 ±半開き角の弧）を返す
 * （純粋関数）。ラベル回避の障害物にも同じ多角形を使うため、
 * 描画と配置計画で形がずれることはない。
 */
export function plumeWedgePolygon(
  center: {lat: number; lon: number},
  bearingDeg: number,
  lengthKm: number = PLUME_WEDGE_LENGTH_KM,
  halfAngleDeg: number = PLUME_WEDGE_HALF_ANGLE_DEG,
): {lat: number; lon: number}[] {
  const points: {lat: number; lon: number}[] = [{...center}];
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const b = bearingDeg - halfAngleDeg + (2 * halfAngleDeg * i) / steps;
    points.push(destinationPoint(center, b, lengthKm));
  }
  return points;
}

// ------------------------------------------
// 🎨 図化の色
// ------------------------------------------
// 📌 降灰は灰褐色、噴石圏は警戒の赤、噴煙は灰青。火山マーカー
// の橙 (#e64a19) とは混同しない色味にそろえる
export const ASH_FILL = 'rgba(121,85,72,0.20)';
export const ASH_STROKE = 'rgba(93,64,55,0.55)';
export const ASH_DOT_COLOR = '#4e342e';
export const EJECTA_FILL = 'rgba(211,47,47,0.07)';
export const EJECTA_STROKE = '#d32f2f';
export const PLUME_FILL = 'rgba(96,125,139,0.38)';
export const PLUME_STROKE = 'rgba(55,71,79,0.85)';

// 📍 対象市町村の代表点（都道府県名つき名称から解決する。
// 引けない名称は描かない）
export function resolveAreaPoints(
  areas: readonly string[] | null | undefined,
  municipalities: MunicipalitiesMaster['municipalities'] | null,
): {name: string; lat: number; lon: number}[] {
  const out: {name: string; lat: number; lon: number}[] = [];
  const seen = new Set<string>();
  for (const area of areas ?? []) {
    if (typeof area !== 'string' || area === '' || seen.has(area)) continue;
    const m = /^(.+?[都道府県])(.+)$/.exec(area.trim());
    if (!m) continue;
    const entry = resolveMunicipality(municipalities, {
      prefName: m[1],
      cityName: m[2],
    });
    if (!entry) continue;
    seen.add(area);
    out.push({name: area, lat: entry.lat, lon: entry.lon});
  }
  return out;
}

// 🗾 図化要素の外接範囲の四隅（画角決定用）。降灰ポリゴンの
// 全頂点と噴石圏を含む。何も無ければ空配列
export function volcanoDiagramViewCoords(
  e: Pick<VolcanoEvent, 'ashfall'>,
  coord: {lat: number; lon: number},
): {lat: number; lon: number}[] {
  const ash = e.ashfall ?? null;
  if (!ash) return [];
  const pts: {lat: number; lon: number}[] = [];
  for (const w of ash.windows ?? []) pts.push(...w.polygon);
  if (pts.length === 0) return [];
  let minLat = Number.POSITIVE_INFINITY;
  let minLon = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let maxLon = Number.NEGATIVE_INFINITY;
  for (const p of pts) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon > maxLon) maxLon = p.lon;
  }
  // 📌 噴石圏も範囲に含める（降灰範囲より小さいのが普通だが、
  // 方向によっては圏だけがはみ出すことがある）
  if (ash.ejectaDistanceKm !== null && ash.ejectaDistanceKm > 0) {
    const ring = circlePolygon(coord, ash.ejectaDistanceKm, 16);
    for (const p of ring) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon > maxLon) maxLon = p.lon;
    }
  }
  return [
    {lat: minLat, lon: minLon},
    {lat: minLat, lon: maxLon},
    {lat: maxLat, lon: minLon},
    {lat: maxLat, lon: maxLon},
  ];
}

// 📝 図の凡例（左下）。描いた要素の意味と数値を1行で示す。
// 描くものが無ければ undefined
export function volcanoDiagramLegend(e: VolcanoEvent): string | undefined {
  const parts: string[] = [];
  const bearing = plumeDirectionBearing(e.plume?.direction);
  if (bearing !== null) {
    const height = e.plume?.heightAboveCraterM;
    parts.push(
      `噴煙の流向：${e.plume?.direction}` +
        (height ? `（火口上 ${height} m）` : ''),
    );
  }
  const ash = e.ashfall ?? null;
  if (ash && (ash.windows?.length ?? 0) > 0) {
    const distances = (ash.windows ?? [])
      .map(w => w.distanceKm)
      .filter((d): d is number => typeof d === 'number');
    const direction =
      (ash.windows ?? []).find(w => w.direction)?.direction ?? null;
    const maxDist = distances.length > 0 ? Math.max(...distances) : null;
    parts.push(
      `降灰範囲：${direction ? `${direction}へ` : ''}${maxDist !== null ? `最大 ${maxDist} km` : ''}`.trim(),
    );
  }
  if (
    ash &&
    ash.ejectaDistanceKm !== null &&
    ash.ejectaDistanceKm !== undefined &&
    ash.ejectaDistanceKm > 0
  ) {
    parts.push(`小さな噴石の到達範囲：最大 ${ash.ejectaDistanceKm} km`);
  }
  return parts.length > 0 ? parts.join(' ／ ') : undefined;
}

/**
 * 🌋 図化の下地描画を作る（河川線の underlay と同じ作法）。
 * 描く要素が1つも無ければ undefined を返す。
 * areaDotColor は対象市町村マーカーの色（降灰予報は灰褐色、
 * それ以外はレベルの色を呼び出し側が渡す）。
 */
export function volcanoDiagramUnderlay(
  e: VolcanoEvent,
  coord: {lat: number; lon: number},
  municipalities: MunicipalitiesMaster['municipalities'] | null,
  areaDotColor: string,
):
  | (() => (
      ctx: SKRSContext2D,
      toPx: (lat: number, lon: number) => {x: number; y: number},
    ) => void)
  | undefined {
  const bearing = plumeDirectionBearing(e.plume?.direction);
  const ash = e.ashfall ?? null;
  const windows = ash?.windows ?? [];
  const ejectaKm =
    ash && typeof ash.ejectaDistanceKm === 'number' && ash.ejectaDistanceKm > 0
      ? ash.ejectaDistanceKm
      : null;
  // 📍 市町村マーカーは降灰予報（対象 = 降灰範囲の市町村）と、
  // 警報・予報など対象市町村を持つ種別で描く。観測報・解説情報
  // の areas は火山周辺の参考列挙で対象範囲ではないため描かない
  const showAreaDots =
    e.category === '降灰予報' || e.category === '噴火警報・予報';
  const dots = showAreaDots
    ? resolveAreaPoints(volcanoTargetAreas(e), municipalities)
    : [];
  if (
    bearing === null &&
    windows.length === 0 &&
    ejectaKm === null &&
    dots.length === 0
  ) {
    return undefined;
  }
  const wedge = bearing !== null ? plumeWedgePolygon(coord, bearing) : null;
  const ring = ejectaKm !== null ? circlePolygon(coord, ejectaKm) : null;
  return () => (ctx, toPx) => {
    const path = (polygon: {lat: number; lon: number}[]): void => {
      ctx.beginPath();
      polygon.forEach((p, i) => {
        const {x, y} = toPx(p.lat, p.lon);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    };
    // 🗾 降灰範囲: 遠い時間帯（後ろの窓）から手前に重ねる。
    // 重なった部分ほど濃くなり、直近の範囲が最も濃く読める
    for (let i = windows.length - 1; i >= 0; i--) {
      path(windows[i].polygon);
      ctx.fillStyle = ASH_FILL;
      ctx.fill();
      ctx.strokeStyle = ASH_STROKE;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    // ⭕ 小さな噴石の到達圏
    if (ring) {
      path(ring);
      ctx.fillStyle = EJECTA_FILL;
      ctx.fill();
      ctx.strokeStyle = EJECTA_STROKE;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    // 🌫️ 噴煙ウェッジ（扇形＋中心線の矢）
    if (wedge && bearing !== null) {
      path(wedge);
      ctx.fillStyle = PLUME_FILL;
      ctx.fill();
      ctx.strokeStyle = PLUME_STROKE;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const tip = destinationPoint(coord, bearing, PLUME_WEDGE_LENGTH_KM);
      const o = toPx(coord.lat, coord.lon);
      const t = toPx(tip.lat, tip.lon);
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(t.x, t.y);
      ctx.strokeStyle = PLUME_STROKE;
      ctx.lineWidth = 2;
      ctx.stroke();
      // 📌 矢尻
      const ang = Math.atan2(t.y - o.y, t.x - o.x);
      ctx.beginPath();
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(
        t.x - 10 * Math.cos(ang - 0.42),
        t.y - 10 * Math.sin(ang - 0.42),
      );
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(
        t.x - 10 * Math.cos(ang + 0.42),
        t.y - 10 * Math.sin(ang + 0.42),
      );
      ctx.stroke();
    }
    // 📍 対象市町村の代表点
    for (const d of dots) {
      const {x, y} = toPx(d.lat, d.lon);
      ctx.beginPath();
      ctx.arc(x, y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = areaDotColor;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
  };
}
