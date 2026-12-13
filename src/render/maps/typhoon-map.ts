// ==========================================
// 🌀 台風レポート形式マップ（1280×720）
// ==========================================
// 📌 台風の中心位置を ◎ 印（震源の ×・火山の ▲ とは別の形）で
// 示し、メイン図は台風位置を中心に寄せた画角で描く。日本
// 全域との位置関係は全国概観図が担う（同じ印を出し、枠外では
// 日本と台風の両方が収まる広域ビューへ切り替わる。国外地震と
// 同じ仕組み）。
// 📌 進路予報は、ハブが台風ごとの詳細 JSON（specifications.json）
// を取り込んで予報点列を運ぶようになったため描く: 進路線・
// 予報円・暴風域/暴風警戒域・強風域はすべて気象庁の発表値
// そのまま（推測で足さない原則は維持し、詳細が無いイベントは
// 中心のみの画角にする。DESIGN.md）。
// 📍 座標はハブが位置表記（「北緯20.5度 東経130.0度付近」）から
// 数値化した lat / lon を使う。数値化できなかったイベントは
// 地理アンカーが無いため null（Embed のみ）。
import type {SKRSContext2D} from '@napi-rs/canvas';
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {coordsLabel} from '../../domain/scale.js';
import type {TyphoonEvent, TyphoonWindArea} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  FONT,
  isValidCoord,
  panelYsFor,
  type OverviewLineSpec,
  type PanelGaugeSpec,
  type ReportPanelItem,
} from './core.js';
import {
  EARTH_RADIUS_KM,
  circlePolygon as circlePolygonWithSteps,
} from './geo.js';

// 🎨 台風マーカーと Embed の色
export const TYPHOON_COLOR = '#00838f';
// 🎨 暴風域・暴風警戒域の色（危険側。警報色に合わせる）
export const TYPHOON_STORM_COLOR = '#d32f2f';
// 🎨 強風域の色
export const TYPHOON_GALE_COLOR = '#ef6c00';
// 📝 進路予報を描いた場合の凡例
export const TYPHOON_TRACK_LEGEND =
  '線: 進路予報 / 円: 予報円 / 赤: 暴風域・暴風警戒域 / 橙: 強風域';

// 🗾 メイン図の画角は台風位置を中心に取る。半幅は緯度 3 度・
// 経度 3.5 度で、中心の周辺（島嶼・海岸線・周辺の陸地）が見える
// 広さにしつつ、◎ が画面中央に来るようにする。
// 📌 日本側へ寄せた適応枠（北端を段階的に下げる方式）では
// 南の台風ほど ◎ が下端へ寄る。日本全域との位置関係は
// 全国概観図が担うため、メイン図は台風中心に割り切る
const TYPHOON_FRAME_HALF_LAT = 3;
const TYPHOON_FRAME_HALF_LON = 3.5;

export interface TyphoonFrame {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

// 📍 画角の四隅（ビュー決定専用）
export function typhoonFrameAnchors(
  frame: TyphoonFrame,
): {lat: number; lon: number}[] {
  return [
    {lat: frame.latMin, lon: frame.lonMin},
    {lat: frame.latMin, lon: frame.lonMax},
    {lat: frame.latMax, lon: frame.lonMin},
    {lat: frame.latMax, lon: frame.lonMax},
  ];
}

// 🖼️ 台風位置を中心とする画角を返す（純粋関数）。
// 📌 原点をタイル境界へ吸着させると、スパンに余りが無いケース
// で吸着のずらし（最大1タイル）が台風を画面外へ押し出すため、
// 描画側は吸着なし（freeOrigin）でこの枠を使う。枠の四隅と
// 中心がすべて余白内に収まるズームはエンジン（computeMapView）
// が選ぶ
export function typhoonFrameFor(coord: {
  lat: number;
  lon: number;
}): TyphoonFrame {
  return {
    latMin: Math.max(-85, coord.lat - TYPHOON_FRAME_HALF_LAT),
    latMax: Math.min(85, coord.lat + TYPHOON_FRAME_HALF_LAT),
    lonMin: coord.lon - TYPHOON_FRAME_HALF_LON,
    lonMax: coord.lon + TYPHOON_FRAME_HALF_LON,
  };
}

// 📍 台風の中心座標を解決する。（0, 0）は欠測として扱う
export function typhoonCoord(
  e: Pick<TyphoonEvent, 'lat' | 'lon'>,
): {lat: number; lon: number} | null {
  if (!isValidCoord(e.lat, e.lon)) return null;
  if (e.lat === 0 && e.lon === 0) return null;
  return {lat: e.lat as number, lon: e.lon as number};
}

// ------------------------------------------
// 🌀 進路予報（詳細 JSON 由来の予報点列）
// ------------------------------------------
// 📐 緯度1度あたりの距離 (km)。画角アンカーの概算に使う
const KM_PER_DEG_LAT = 110.574;
// 📐 経度1度あたりの距離 (km、赤道)。同上
const KM_PER_DEG_LON = 111.32;

// 🌀 描画用に整えた予報点1件。風域は方位別の発表値を、描画で
// 使う最大半径へ畳んだ形も持つ (発表値そのものはイベント側に
// 残る。円は最大範囲で描く: 気象庁自身の forecast.json の
// galeWarningArea も単一円への近似であり、それに倣う)
export interface TyphoonTrackPoint {
  lat: number;
  lon: number;
  // 🕐 予報の対象時刻 (ISO 8601)。予報点の時刻ラベルに使う
  validTime: string | null;
  // 🕐 実況からの経過時間 (時間)。実況は 0
  advancedHours: number;
  // ⭕ 予報円の半径 (km)。実況は null
  circleRadiusKm: number | null;
  // 💨 暴風域/暴風警戒域の最大半径 (km)。発表が無ければ null
  stormRadiusKm: number | null;
  // 💨 強風域の最大半径 (km)。発表が無ければ null
  galeRadiusKm: number | null;
}

// 💨 方位別風域から最大半径 (km) を取る。半径が正数でない要素は
// 無視し、1件も無ければ null
export function maxWindRangeKm(
  areas: TyphoonWindArea[] | null | undefined,
): number | null {
  if (!Array.isArray(areas)) return null;
  let max: number | null = null;
  for (const a of areas) {
    if (
      !a ||
      typeof a.rangeKm !== 'number' ||
      !Number.isFinite(a.rangeKm) ||
      a.rangeKm <= 0
    )
      continue;
    if (max === null || a.rangeKm > max) max = a.rangeKm;
  }
  return max;
}

// 🌀 イベントの予報点列を描画用に整える。座標が正しくない点は
// 落とし、対象時刻順に並べる。詳細が無いイベントでは空配列
export function typhoonTrackPoints(e: TyphoonEvent): TyphoonTrackPoint[] {
  const fc = e.forecast;
  if (!Array.isArray(fc)) return [];
  const out: TyphoonTrackPoint[] = [];
  for (const p of fc) {
    if (!p || !isValidCoord(p.lat, p.lon)) continue;
    if (p.lat === 0 && p.lon === 0) continue;
    out.push({
      lat: p.lat as number,
      lon: p.lon as number,
      validTime:
        typeof p.validTime === 'string' && p.validTime !== ''
          ? p.validTime
          : null,
      advancedHours:
        typeof p.advancedHours === 'number' && Number.isFinite(p.advancedHours)
          ? p.advancedHours
          : 0,
      circleRadiusKm:
        typeof p.circleRadiusKm === 'number' &&
        Number.isFinite(p.circleRadiusKm) &&
        p.circleRadiusKm > 0
          ? p.circleRadiusKm
          : null,
      stormRadiusKm: maxWindRangeKm(p.stormWarning),
      galeRadiusKm: maxWindRangeKm(p.galeWarning),
    });
  }
  out.sort((a, b) => a.advancedHours - b.advancedHours);
  return out;
}

// 🕐 予報点の時刻ラベル（「27日6時」形式、JST）。予報円が重なる
// 進路図では、どの円が何時の予報かを示すこのラベルが読み分けの
// 要になる。対象時刻が読めなければ null
export function typhoonPointTimeLabel(validTime: string | null): string | null {
  if (!validTime) return null;
  const d = new Date(validTime);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    day: 'numeric',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(d);
  const day = parts.find(p => p.type === 'day')?.value;
  const hour = parts.find(p => p.type === 'hour')?.value;
  if (!day || !hour) return null;
  return `${day}日${hour}時`;
}

// 📍 2点間の大円距離 (km)
export function haversineKm(
  a: {lat: number; lon: number},
  b: {lat: number; lon: number},
): number {
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ⭕ 円の輪郭 (方位角を刻んだ点列)。実装は geo.ts に集約し、
// ここでは台風側の既定ステップ数 (72) を保持する
export function circlePolygon(
  centre: {lat: number; lon: number},
  radiusKm: number,
  steps = 72,
): {lat: number; lon: number}[] {
  return circlePolygonWithSteps(centre, radiusKm, steps);
}

// 📐 予報点列の画角アンカー: 各点そのものと、その点の最大半径
// (予報円・暴風・強風の最大) を広げた四隅。円まで含めて画角に
// 収めるため (概算で足りる: 厳密な輪郭は描画側が測地で引く)
export function typhoonTrackAnchors(
  points: TyphoonTrackPoint[],
): {lat: number; lon: number}[] {
  const anchors: {lat: number; lon: number}[] = [];
  for (const p of points) {
    anchors.push({lat: p.lat, lon: p.lon});
    const r = Math.max(
      p.circleRadiusKm ?? 0,
      p.stormRadiusKm ?? 0,
      p.galeRadiusKm ?? 0,
    );
    if (r <= 0) continue;
    const dLat = r / KM_PER_DEG_LAT;
    const cosLat = Math.max(0.2, Math.cos((p.lat * Math.PI) / 180));
    const dLon = r / (KM_PER_DEG_LON * cosLat);
    anchors.push(
      {lat: p.lat - dLat, lon: p.lon - dLon},
      {lat: p.lat - dLat, lon: p.lon + dLon},
      {lat: p.lat + dLat, lon: p.lon - dLon},
      {lat: p.lat + dLat, lon: p.lon + dLon},
    );
  }
  return anchors;
}

// 🎨 進路予報の下地描画 (下地タイルの上、マーカーの下)。
// 風域の淡い塗り → 予報円 → 暴風・強風の輪郭 → 進路線 →
// 予報中心の小点の順に描く
export function typhoonTrackUnderlay(
  points: TyphoonTrackPoint[],
): () => (
  ctx: SKRSContext2D,
  toPx: (lat: number, lon: number) => {x: number; y: number},
) => void {
  return () => (ctx, toPx) => {
    const trace = (
      ring: {lat: number; lon: number}[],
      close: boolean,
    ): void => {
      ring.forEach((c, i) => {
        const {x, y} = toPx(c.lat, c.lon);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      if (close) ctx.closePath();
    };
    // 💨 風域の塗り (重なりは薄く重なる程度に留める)
    for (const p of points) {
      if (p.galeRadiusKm !== null) {
        ctx.beginPath();
        trace(circlePolygon(p, p.galeRadiusKm), true);
        ctx.fillStyle = 'rgba(239,108,0,0.07)';
        ctx.fill();
      }
      if (p.stormRadiusKm !== null) {
        ctx.beginPath();
        trace(circlePolygon(p, p.stormRadiusKm), true);
        ctx.fillStyle = 'rgba(211,47,47,0.07)';
        ctx.fill();
      }
    }
    // ⭕ 予報円 (中心の不確かさ) は台風色の輪郭
    ctx.lineWidth = 2;
    ctx.strokeStyle = TYPHOON_COLOR;
    ctx.globalAlpha = 0.85;
    for (const p of points) {
      if (p.circleRadiusKm === null) continue;
      ctx.beginPath();
      trace(circlePolygon(p, p.circleRadiusKm), true);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // 💨 暴風域・暴風警戒域 (赤) と強風域 (橙) の輪郭
    for (const p of points) {
      if (p.stormRadiusKm !== null) {
        ctx.beginPath();
        trace(circlePolygon(p, p.stormRadiusKm), true);
        ctx.lineWidth = 2;
        ctx.strokeStyle = TYPHOON_STORM_COLOR;
        ctx.stroke();
      }
      if (p.galeRadiusKm !== null) {
        ctx.beginPath();
        trace(circlePolygon(p, p.galeRadiusKm), true);
        ctx.lineWidth = 2;
        ctx.strokeStyle = TYPHOON_GALE_COLOR;
        ctx.stroke();
      }
    }
    // 🌀 進路線 (実況→予報点列)。予報円・風域の線と重なるため、
    // 白い縁取りを敷いてから台風色で引き、線の連なりを追える
    // ようにする（縁取りなしでは進路が分かりづらい）
    if (points.length >= 2) {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      trace(points, false);
      ctx.lineWidth = 7;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.stroke();
      ctx.beginPath();
      trace(points, false);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = TYPHOON_COLOR;
      ctx.stroke();
    }
    // 📍 予報中心の小点 (実況中心はエンジン側の ◎ が担う)
    for (const p of points) {
      if (p.advancedHours <= 0) continue;
      const {x, y} = toPx(p.lat, p.lon);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = TYPHOON_COLOR;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    // 🕐 予報点の時刻ラベル。点の右上に置き、ラベル同士が重なる
    // 場合は後ろの点を落とす（位置を推測でずらさない）。実況点
    // は ◎ とパネルが担うため付けない
    const placedLabels: {x: number; y: number; w: number; h: number}[] = [];
    ctx.font = `bold 13px ${FONT}`;
    for (const p of points) {
      if (p.advancedHours <= 0) continue;
      const label = typhoonPointTimeLabel(p.validTime);
      if (!label) continue;
      const {x, y} = toPx(p.lat, p.lon);
      const w = Math.ceil(ctx.measureText(label).width) + 12;
      const h = 20;
      const lx = x + 9;
      const ly = y - 24;
      if (lx < 0 || ly < 0) continue;
      if (
        placedLabels.some(
          r => lx < r.x + r.w && lx + w > r.x && ly < r.y + r.h && ly + h > r.y,
        )
      ) {
        continue;
      }
      placedLabels.push({x: lx, y: ly, w, h});
      ctx.fillStyle = 'rgba(4,10,16,0.78)';
      ctx.beginPath();
      ctx.roundRect(lx, ly, w, h, 4);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 6, ly + h / 2 + 1);
      ctx.textBaseline = 'alphabetic';
    }
  };
}

// 🗺️ 全国概観図用の線群指定 (進路線のみ)
export function typhoonOverviewLines(
  points: TyphoonTrackPoint[],
): OverviewLineSpec | null {
  if (points.length < 2) return null;
  return {
    lines: [points.map(p => ({lat: p.lat, lon: p.lon}))],
    color: TYPHOON_COLOR,
  };
}

// 📝 ヒーローに載せる台風の呼び名（番号優先。無ければ名称）
export function typhoonHeroLabel(e: TyphoonEvent): string {
  if (e.number) return `台風第${e.number}号`;
  return e.name ?? e.englishName ?? '台風情報';
}

// 📝 中心位置の原文表記。fields の position → 表示行の中の位置
// らしい行の順に探し、どちらも無ければ座標表記にする
export function typhoonPositionText(
  e: TyphoonEvent,
  coord: {lat: number; lon: number},
): string {
  const fromFields = e.fields?.position;
  if (typeof fromFields === 'string' && fromFields.trim() !== '')
    return fromFields.trim();
  const fromLines = (e.lines ?? []).find(
    l => typeof l === 'string' && /[北南]緯/.test(l),
  );
  if (fromLines) return fromLines.replace(/^・/, '').trim();
  return coordsLabel(coord.lat, coord.lon);
}

/**
 * 📏 中心気圧スケールの指定（純粋関数）。気圧に公式の階級
 * 境界は無いため帯は分けず、台風色の単帯に現在値マーカーを
 * 置く。スケールは通常の台風の範囲（880–1020hPa）とし、
 * 実値が外れる場合はその側へ広げる。値が無ければ null。
 * 📐 2本のスケールを1パネルへ収めるため compact を使う
 */
export function typhoonPressureGaugeSpec(
  e: Pick<TyphoonEvent, 'pressureHpa'>,
): PanelGaugeSpec | null {
  const v = e.pressureHpa;
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return {
    min: Math.min(880, v - 10),
    max: Math.max(1020, v + 10),
    baseColor: TYPHOON_COLOR,
    boundaries: [],
    current: v,
    currentLabel: `${v} hPa`,
    compact: true,
  };
}

// 📏 最大風速の強さ階級（気象庁の階級の境界: 強い 33m/s /
// 非常に強い 44m/s / 猛烈な 54m/s）。color はその境界より
// 上の帯の色で、風域の色（強風=橙／暴風=赤）に紫を足した
// 深刻度順とする
const TYPHOON_WIND_BANDS = [
  {value: 33, label: '強い 33m/s', aboveColor: '#ef6c00'},
  {value: 44, label: '非常に強い 44m/s', aboveColor: '#d32f2f'},
  {value: 54, label: '猛烈な 54m/s', aboveColor: '#8e24aa'},
] as const;

/**
 * 📏 最大風速スケールの指定（純粋関数）。スケールは
 * 15–60m/s を基本とし、実値が外れる場合はその側へ広げる。
 * 値が無ければ null。compact は気圧スケールと同じ理由。
 */
export function typhoonWindGaugeSpec(
  e: Pick<TyphoonEvent, 'maxWindMs'>,
): PanelGaugeSpec | null {
  const v = e.maxWindMs;
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return {
    min: Math.min(15, v - 3),
    max: Math.max(60, v + 5),
    baseColor: TYPHOON_COLOR,
    boundaries: TYPHOON_WIND_BANDS.map(b => ({
      value: b.value,
      label: b.label,
      color: b.aboveColor,
    })),
    current: v,
    currentLabel: `${v} m/s`,
    compact: true,
  };
}

// 📋 台風レポートのパネル項目
export function typhoonPanelItems(
  e: TyphoonEvent,
  coord: {lat: number; lon: number},
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [
    {
      label: '台風',
      sub: 'Typhoon',
      values: [typhoonHeroLabel(e)],
      kind: 'grade',
      color: TYPHOON_COLOR,
    },
  ];
  // 📌 名称はヒーロー（番号）と重ならない場合だけ出す
  const name = e.englishName ?? e.name;
  if (name && name !== typhoonHeroLabel(e)) {
    items.push({
      label: '名称',
      sub: 'Name',
      values: [name],
      kind: 'value',
    });
  }
  if (e.time) {
    items.push({
      label: '日時',
      sub: 'Date',
      values: dateValues(isoToJstLabel(e.time)),
      kind: 'date',
    });
  }
  // 📏 中心気圧・最大風速はスケール（compact ゲージ）で示す。
  // 数値はゲージの現在値ラベルに残る（河川ゲージと同じ作法で、
  // 文字項目の置き換えではなくスケールへの統合）
  const pressureSpec = typhoonPressureGaugeSpec(e);
  if (pressureSpec) {
    items.push({
      label: '中心気圧',
      sub: 'Pressure',
      values: [],
      kind: 'gauge',
      gauge: pressureSpec,
    });
  }
  const windSpec = typhoonWindGaugeSpec(e);
  if (windSpec) {
    items.push({
      label: '最大風速',
      sub: 'Max Wind',
      values: [],
      kind: 'gauge',
      gauge: windSpec,
    });
  }
  items.push({
    label: '中心位置',
    sub: 'Position',
    values: [typhoonPositionText(e, coord)],
    kind: 'epicenter',
  });
  // 📐 あふれる場合は、まず名称（ヒーローと重なり、地図上の
  // 震源ラベルにも出る）を落とし、それでも収まらなければ
  // 中心位置を落とす（ヒーロー・日時・2本のスケールは
  // 落とさない）
  let fitted = dropPanelItemsToFit(items, i => i.label === '名称');
  fitted = dropPanelItemsToFit(fitted, i => i.label === '中心位置');
  return fitted;
}

/**
 * 🌀 台風レポート形式マップの PNG を生成する。
 * 中心座標を特定できなければ null。
 * 📌 中心位置はイベントの lat / lon を優先し、取れない場合は
 * 予報点列の実況点 (advancedHours 0) で代替する。予報点列が
 * ある場合は画角を進路と円の範囲に合わせ、進路線・予報円・
 * 風域を下地に描く。無い場合は台風中心の画角。
 */
export async function buildTyphoonMapPng(
  e: TyphoonEvent,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const track = typhoonTrackPoints(e);
  const analysis = track.find(p => p.advancedHours <= 0) ?? track[0] ?? null;
  const coord =
    typhoonCoord(e) ??
    (analysis ? {lat: analysis.lat, lon: analysis.lon} : null);
  if (!coord) return null;
  const items = typhoonPanelItems(e, coord);
  const hasTrack = track.length > 0;
  return assembleReportMap({
    titleMain: '台風情報',
    titleSub: 'Typhoon Information',
    issueTime: e.time ? isoToJstLabel(e.time) : '',
    points: [],
    hypo: coord,
    hypoMarker: 'typhoon',
    hypoLabel: e.englishName
      ? `${typhoonHeroLabel(e)}（${e.englishName}）`
      : typhoonHeroLabel(e),
    viewCoords: hasTrack
      ? [...typhoonTrackAnchors(track), coord]
      : typhoonFrameAnchors(typhoonFrameFor(coord)),
    freeOrigin: true,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 台風情報｜ATLAS 編集電文',
    labelMode: 'plan',
    // 🌋 進路が海上の図のため海溝線（PB2002 由来）を重ねる
    trenches: true,
    legend: hasTrack ? TYPHOON_TRACK_LEGEND : undefined,
    underlayFor: hasTrack ? typhoonTrackUnderlay(track) : undefined,
    overviewLines: typhoonOverviewLines(track),
    now: opts.now,
  });
}
