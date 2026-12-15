// ==========================================
// 📚 地震レポート形式マップ（1280×720）
// ==========================================
// 📌 座標解決の入力は ATLAS マスターデータの索引
// （buildStationCoordIndex の出力）から引く。
// - 左に詳細地図、右に黒パネル、パネル下に全国概観図
// - 各地の震度は「都道府県内の最大震度」の丸マーカー（震度ラベル入り）
// - 震源は × 印（白の下地＋赤の本線）
// - 遠方地域は左下へ差し込み図を分離（本土と混在する場合のみ）
// 📍 マーカーの重なり回避で座標データは改変しない。
import type {SKRSContext2D} from '@napi-rs/canvas';
import {coordsLabel, scaleLabel, tsunamiKindTerm} from '../../domain/scale.js';
import {quakeMapCredit} from '../../domain/attribution.js';
import {displayHypocenter} from '../../domain/cwa-text.js';
import {normalizeStationName} from '../../domain/master.js';
import {regionLabel} from '../../domain/regions.js';
import type {QuakeEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  FONT,
  isValidCoord,
  OVERVIEW_Y,
  panelLayout,
  panelYsFor,
  scaleColor,
  scaleRadius,
  type MapPoint,
  type ReportPanelItem,
} from './core.js';
import type {MunicipalityPolygonsMaster} from './municipality-polygons.js';
import {dateValues} from './core.js';
import {
  pointInPolygon,
  regionPolygonsBbox,
  type RegionPolygons,
} from './region-fill.js';
import {regionFillGeometry} from './region-geometry.js';
import {drawWorldMap, useWorldOverview} from './world-map.js';
import {drawRegionMap, regionForHypo} from './region-maps.js';

// 📍 震度観測点の座標索引（addr → 座標）
export type StationCoordIndex = ReadonlyMap<string, {lat: number; lon: number}>;

// 📌 震源座標の正規化（(0,0) は欠測として扱う）
function quakeHypo(e: QuakeEvent): {lat: number; lon: number} | null {
  const {lat, lon} = e;
  if (
    typeof lat !== 'number' ||
    typeof lon !== 'number' ||
    !isValidCoord(lat, lon)
  )
    return null;
  if (lat === 0 && lon === 0) return null;
  return {lat, lon};
}

// 📍 観測点の座標解決。日本の観測点マスター（名前索引）が第一で、
// 引けない場合は点自身が持つ座標（国外イベント用。ハブが付与する）
// を使う。どちらも無ければ null（地域代表点は座標を持たないのが
// 通常で、その場合はマスター解決のみに頼る。）
// 📌 自治体震度計の末尾「＊」は経路によって付いたり付かなかったり
// する（dmdss 経由は＊付き、マスターは＊無し。2026-12-13 京都府
// 南部 M3.4 で13地点中11地点が未解決になった）。完全一致の次に
// ＊を落とした名前、それでも引けなければ＊付き表記（マスター側に
// ＊付きが入った場合）でも引く。表示名 p.name 自体は変えない
function resolvePointCoord(
  p: {name: string; lat?: number; lon?: number},
  index: StationCoordIndex,
): {lat: number; lon: number} | null {
  const normalized = normalizeStationName(p.name);
  const coord =
    index.get(p.name) ??
    index.get(normalized) ??
    index.get(`${normalized}＊`) ??
    index.get(`${normalized}*`);
  if (coord) return coord;
  if (isValidCoord(p.lat, p.lon))
    return {lat: p.lat as number, lon: p.lon as number};
  return null;
}

export interface QuakeMapPoints {
  // 📍 描く点群
  points: MapPoint[];
  // 📍 震源（×印）。無ければ null
  hypo: {lat: number; lon: number} | null;
  // 🔍 座標を解決できなかった観測点数
  unresolved: number;
}

/**
 * 📌 地震イベントを地図の点群へ変換する。
 * - 震度点は prefScales の「都道府県内の最大震度」で描く
 * - 都道府県の座標は、その都道府県の観測点のうち最大震度と
 *   一致する点（無ければ同県内の最大震度点）の座標を使う
 */
export function quakeMapPoints(
  e: QuakeEvent,
  index: StationCoordIndex,
): QuakeMapPoints {
  const points: MapPoint[] = [];
  let unresolved = 0;
  const byPref = new Map<
    string,
    {name: string; lat: number; lon: number; scale: number}[]
  >();
  for (const p of e.points ?? []) {
    if (!p || p.scale <= 0) continue;
    const coord = resolvePointCoord(p, index);
    if (!coord) {
      unresolved++;
      continue;
    }
    const list = byPref.get(p.pref) ?? [];
    list.push({name: p.name, lat: coord.lat, lon: coord.lon, scale: p.scale});
    byPref.set(p.pref, list);
  }
  const prefScales = new Map<string, number>();
  for (const ps of e.prefScales ?? []) {
    if (ps && typeof ps.pref === 'string') prefScales.set(ps.pref, ps.scale);
  }
  for (const [pref, stations] of byPref) {
    const maxScale = Math.max(...stations.map(s => s.scale));
    const prefMax = prefScales.get(pref);
    const target =
      prefMax !== undefined && stations.some(s => s.scale === prefMax)
        ? prefMax
        : maxScale;
    const rep = stations.find(s => s.scale === target) ?? stations[0];
    points.push({
      name: pref,
      lat: rep.lat,
      lon: rep.lon,
      rank: target,
      radius: scaleRadius(target),
      color: scaleColor(target),
      markerLabel: scaleLabel(target),
      darkLabel: target === 40,
    });
  }
  return {points, hypo: quakeHypo(e), unresolved};
}

/**
 * 🗺️ 区域ごとの最大震度を求める（区域塗り用）。
 * バッジ用の都道府県代表点ではなく、座標を解決できた全観測点が
 * 対象。観測点の座標が区域ポリゴン内にあるかを点内判定し、区域
 * ごとに最大の震度を残す。どの区域にも入らない観測点は塗りに
 * 影響しない。
 */
export function quakeRegionScales(
  e: QuakeEvent,
  index: StationCoordIndex,
  regions: RegionPolygons,
): Map<string, number> {
  const entries = Object.entries(regions ?? {}).flatMap(([name, entry]) => {
    if (!entry || !Array.isArray(entry.polygons)) return [];
    const bbox = regionPolygonsBbox(entry.polygons);
    return bbox ? [{name, polygons: entry.polygons, bbox}] : [];
  });
  const result = new Map<string, number>();
  if (entries.length === 0) return result;
  for (const p of e.points ?? []) {
    if (!p || !(p.scale > 0)) continue;
    const coord = resolvePointCoord(p, index);
    if (!coord) continue;
    for (const entry of entries) {
      const b = entry.bbox;
      if (
        coord.lon < b.lonMin ||
        coord.lon > b.lonMax ||
        coord.lat < b.latMin ||
        coord.lat > b.latMax
      ) {
        continue;
      }
      if (!pointInPolygon(coord.lon, coord.lat, entry.polygons)) continue;
      const prev = result.get(entry.name);
      if (prev === undefined || p.scale > prev) result.set(entry.name, p.scale);
    }
  }
  return result;
}

// 📝 津波の文言（パネル用。無ければ null）
// 📌 正規対応表（TSUNAMI_KIND_TEXTS、scale.ts）の短い正規語を
// そのまま使う。Embed（tsunamiKindLabel）も同じ表の同じ行から
// 文言を取るため、同じ値に違う語は出ない。
// 📌 国外の "Unknown" は「情報なし」（Embed と同じ規則）
export function reportTsunamiText(
  tsunamiKind: string | null | undefined,
  foreign = false,
): string | null {
  return tsunamiKindTerm(tsunamiKind, foreign);
}

// 📋 地震レポートのパネル項目
// 📌 unresolved は座標を解決できなかった観測点数。1県の観測点が
// 全て解決不能だとその県の最大震度マーカー自体が描かれないため、
// 件数を震源地の注記に残す（無言で落とさない）
export function quakePanelItems(
  e: QuakeEvent,
  unresolved = 0,
): ReportPanelItem[] {
  // 📌 国外で震度観測が無いイベント（maxScale は -1 の番兵値）は、
  // ヒーローを最大震度「不明」ではなくマグニチュードにする
  // 。規模の項目は重複するため出さない
  const magHero =
    e.maxScale <= 0 && e.magnitude !== null && e.magnitude !== undefined;
  const items: ReportPanelItem[] = [];
  if (magHero) {
    items.push({
      label: '規模',
      sub: 'Magnitude',
      values: [`M${(e.magnitude as number).toFixed(1)}`],
      kind: 'big',
    });
  } else {
    items.push({
      label: '最大震度',
      sub: 'Max Intensity',
      values: [e.maxScale > 0 ? scaleLabel(e.maxScale) : '調査中'],
      kind: 'big',
    });
    items.push({
      label: '規模',
      sub: 'Magnitude',
      values: [
        e.magnitude !== null && e.magnitude !== undefined
          ? `M${e.magnitude.toFixed(1)}`
          : 'M―',
      ],
      kind: 'value',
    });
  }
  const hypoNoteParts: string[] = [];
  if (e.depthKm !== null && e.depthKm !== undefined) {
    hypoNoteParts.push(
      `深さ ${e.depthKm === 0 ? 'ごく浅い' : `約${e.depthKm}km`}`,
    );
  }
  if (unresolved > 0) {
    hypoNoteParts.push(`${unresolved}地点は位置を特定できず表示していません`);
  }
  items.push(
    {
      label: '発生時刻',
      sub: 'Date',
      values: dateValues(e.foreign && e.originTime ? e.originTime : e.time),
      kind: 'date',
    },
    {
      label: '震源地',
      sub: 'Epicenter',
      values: [
        e.hypocenter && e.hypocenter !== '不明'
          ? displayHypocenter(e)
          : '調査中',
      ],
      kind: 'epicenter',
      note: hypoNoteParts.length > 0 ? hypoNoteParts.join(' / ') : undefined,
    },
  );
  if (e.foreign) {
    // 📌 国外地震は地域の行を加える。震度観測が無い
    // イベントでは震源座標も併記する
    const regionItem: ReportPanelItem = {
      label: '地域',
      sub: 'Region',
      values: [regionLabel(e.lat, e.lon)],
      kind: 'value',
    };
    if (e.maxScale < 0 && isValidCoord(e.lat, e.lon)) {
      regionItem.note = coordsLabel(e.lat as number, e.lon as number);
    }
    items.push(regionItem);
  }
  const tsunamiText = reportTsunamiText(e.tsunamiKind, e.foreign);
  if (tsunamiText !== null) {
    items.push({
      label: '津波',
      sub: 'Tsunami',
      values: [tsunamiText],
      kind: 'value',
    });
  }
  return fitPanelItems(items);
}

// 📐 パネル項目が全国概観図（OVERVIEW_Y）の上端までに収まるよう、
// あふれる場合は情報価値の低い項目から落とす（国外地震で項目が
// 増えた場合の安全弁。）。落とす優先順位:
// 1. 国外の「情報なし」の津波（無いことの表示で、Embed には残る）
// 2. 地域の注記（震源座標）
// 3. 「心配なし」の津波（異常なしの表示）
// 4. 地域の項目そのもの
// ヒーロー・規模・発生時刻・震源地と、警報級の津波は落とさない。
// 国内の通常の項目セットでは発動しない
export function fitPanelItems(items: ReportPanelItem[]): ReportPanelItem[] {
  let result = items;
  const over = (): boolean => panelLayout(result).bottom > OVERVIEW_Y;
  if (!over()) return result;
  const dropWhere = (pred: (item: ReportPanelItem) => boolean): boolean => {
    const idx = result.findIndex(pred);
    if (idx < 0) return false;
    result = result.filter((_, i) => i !== idx);
    return true;
  };
  if (
    dropWhere(i => i.label === '津波' && i.values[0] === '情報なし') &&
    !over()
  )
    return result;
  const regionIdx = result.findIndex(
    i => i.label === '地域' && i.note !== undefined,
  );
  if (regionIdx >= 0) {
    result = result.map((item, i) =>
      i === regionIdx ? {...item, note: undefined} : item,
    );
    if (!over()) return result;
  }
  if (
    dropWhere(i => i.label === '津波' && i.values[0] === '心配なし') &&
    !over()
  )
    return result;
  dropWhere(i => i.label === '地域');
  return result;
}

// 📋 レポート図のタイトル。震度観測点が1つでも描ける場合は
// 「各地域の震度情報」。震源のみ（国外地震で国内の震度観測が
// 無い場合など）は震度情報が図に存在しないため「震源情報」と
// する（実例: カムチャツカ・千島列島 M5.0 では震度点ゼロで、
// 「各地域の震度情報」と題すると実態と食い違う）
export function quakeMapTitle(hasIntensityPoints: boolean): {
  titleMain: string;
  titleSub: string;
} {
  return hasIntensityPoints
    ? {titleMain: '各地域の震度情報', titleSub: 'Seismic Intensity Area Report'}
    : {titleMain: '震源情報', titleSub: 'Epicenter Report'};
}

// 📐 震源のみの図の画角アンカー（震源を中心とする枠の四隅）。
// 点群が無いと最小スパン（0.8°×1.0°）で最大ズームまで寄って
// しまい、周辺の地形がほぼ入らず「どこの地震か」がメイン図から
// 分からない（同上の実図: 千島列島が画面端に切れて大半が海）。
// 周辺の島・海岸線が入る広さ（緯度±1.7°・経度±2.1°）を最低限の
// 画角として確保する
export const QUAKE_HYPO_FRAME_HALF_LAT = 1.7;
export const QUAKE_HYPO_FRAME_HALF_LON = 2.1;
/**
 * ------------------
 * 国内震源のみの画角（県〜地方スケール）。
 * ------------------
 */
export const QUAKE_HYPO_FRAME_DOMESTIC_HALF_LAT = 0.65;
export const QUAKE_HYPO_FRAME_DOMESTIC_HALF_LON = 0.8;
export function quakeHypoFrameAnchors(
  hypo: {lat: number; lon: number},
  domestic = false,
): {lat: number; lon: number}[] {
  const halfLat = domestic
    ? QUAKE_HYPO_FRAME_DOMESTIC_HALF_LAT
    : QUAKE_HYPO_FRAME_HALF_LAT;
  const halfLon = domestic
    ? QUAKE_HYPO_FRAME_DOMESTIC_HALF_LON
    : QUAKE_HYPO_FRAME_HALF_LON;
  return [
    {lat: hypo.lat - halfLat, lon: hypo.lon - halfLon},
    {lat: hypo.lat - halfLat, lon: hypo.lon + halfLon},
    {lat: hypo.lat + halfLat, lon: hypo.lon - halfLon},
    {lat: hypo.lat + halfLat, lon: hypo.lon + halfLon},
  ];
}

// 📐 震度点がある図の最小画角（緯度・経度の全幅）。点群の外接
// 矩形へ寄せ切ると、狭い範囲の地震では画面全体が単一区域の
// 塗りになり、震源が端へ寄って「どこの地震か」が分からなく
// なる（群馬県南部のような狭い範囲のケース）。震源
// のみの図の最低画角と同じ考え方で、点群＋震源の外接矩形を
// この幅を下限として中心から広げた枠を画角アンカーにする。
// 大きな地震（点群がこの幅を超える）では点群の
// 範囲そのものが画角になる
export const QUAKE_MIN_VIEW_SPAN_LAT = 1.3;
export const QUAKE_MIN_VIEW_SPAN_LON = 1.6;

// 📍 点群（＋震源）の外接矩形を最小画角まで広げた四隅を返す
// （純粋関数）。座標が無ければ空配列
export function quakeViewAnchors(
  coords: {lat: number; lon: number}[],
): {lat: number; lon: number}[] {
  if (coords.length === 0) return [];
  let latMin = Infinity;
  let latMax = -Infinity;
  let lonMin = Infinity;
  let lonMax = -Infinity;
  for (const c of coords) {
    latMin = Math.min(latMin, c.lat);
    latMax = Math.max(latMax, c.lat);
    lonMin = Math.min(lonMin, c.lon);
    lonMax = Math.max(lonMax, c.lon);
  }
  const cLat = (latMin + latMax) / 2;
  const cLon = (lonMin + lonMax) / 2;
  const halfLat = Math.max((latMax - latMin) / 2, QUAKE_MIN_VIEW_SPAN_LAT / 2);
  const halfLon = Math.max((lonMax - lonMin) / 2, QUAKE_MIN_VIEW_SPAN_LON / 2);
  return [
    {lat: cLat - halfLat, lon: cLon - halfLon},
    {lat: cLat - halfLat, lon: cLon + halfLon},
    {lat: cLat + halfLat, lon: cLon - halfLon},
    {lat: cLat + halfLat, lon: cLon + halfLon},
  ];
}

// ------------------------------------------
// 📊 震度別ストリップ（地図下部の帯）
// ------------------------------------------
// 📌 ArcGIS Dashboards の地震ダッシュボード（ESRIジャパン
// 「気象オンライン（ゲヒルン版）」のアプリ例）の下段にある
// 「最大震度別の市区町村数」の色帯を参考に、地震レポート図の
// 下部へ震度階級ごとの件数の帯を置く。数える対象はペイロード
// の points そのもの（観測点または区域）で、地図マーカーの
// 都道府県代表点への寄せや座標解決の成否には依らない。
// 📐 帯の範囲は震度1から観測された最大の階級までとし、間の
// 階級は件数0でもセルを出す（階級の物差しが連続して読める
// ことを優先する。参考元のダッシュボードも0件のセルを全階級
// 並べている）。最大より上の階級は出さない。

// 📊 ストリップが扱う震度コード列（気象庁の震度階級の全段）
export const INTENSITY_STRIP_SCALES: readonly number[] = [
  10, 20, 30, 40, 45, 50, 55, 60, 70,
];

// 📝 セルの階級ラベル（気象庁の震度階級の日本語表記）。
// マーカー内の 5- / 5+ 表記（scaleLabel）とは別に、帯の見出し
// では公式の「弱・強」で出す
const INTENSITY_STRIP_LABELS: Record<number, string> = {
  10: '1',
  20: '2',
  30: '3',
  40: '4',
  45: '5弱',
  50: '5強',
  55: '6弱',
  60: '6強',
  70: '7',
};

// 📝 ストリップのセルの階級ラベル。対象外のコードは空文字
export function intensityStripLabel(scale: number): string {
  return INTENSITY_STRIP_LABELS[scale] ?? '';
}

// 🎨 セル文字を暗色にする階級（明るい公式色のセル用。マーカーの
// darkLabel は震度4だけだが、帯は面積が大きく文字も大きいため、
// 灰（震度1）と橙（5弱）も暗文字にする）
const INTENSITY_STRIP_DARK_TEXT: ReadonlySet<number> = new Set([10, 40, 45]);

// 📌 数えた点の単位。区域だけなら「区域数」、観測点だけなら
// 「観測地点数」、混在する場合は両方を数えた旨を出す
export type IntensityStripUnit = 'stations' | 'areas' | 'mixed';

// 📊 ストリップのセル（階級と件数）
export interface IntensityStripCell {
  // 📌 震度コード
  scale: number;
  // 🔢 その階級の点の件数（0 でもセルは出す）
  count: number;
}

// 📊 震度別ストリップの内容
export interface QuakeIntensityStrip {
  // 📊 震度1から最大階級までのセル列（昇順）
  cells: IntensityStripCell[];
  // 📌 数えた点の単位
  unit: IntensityStripUnit;
}

/**
 * 📊 イベントの points を震度階級ごとに数える（純粋関数）。
 * 震度コードが正規の階級に無い点は数えない（階級として読めない
 * 値を帯に混ぜない）。数えられる点が1つも無ければ null
 * （帯自体を出さない。件数を推測で作らないため）。
 */
export function quakeIntensityStrip(e: QuakeEvent): QuakeIntensityStrip | null {
  const counts = new Map<number, number>();
  let areas = 0;
  let stations = 0;
  let max = 0;
  for (const p of e.points ?? []) {
    if (!p || !INTENSITY_STRIP_SCALES.includes(p.scale)) continue;
    counts.set(p.scale, (counts.get(p.scale) ?? 0) + 1);
    if (p.isArea) areas++;
    else stations++;
    if (p.scale > max) max = p.scale;
  }
  if (areas + stations === 0) return null;
  const cells = INTENSITY_STRIP_SCALES.filter(s => s <= max).map(scale => ({
    scale,
    count: counts.get(scale) ?? 0,
  }));
  const unit: IntensityStripUnit =
    areas > 0 && stations > 0 ? 'mixed' : areas > 0 ? 'areas' : 'stations';
  return {cells, unit};
}

// 📝 帯の標題（日本語＋英語サブ）。地図全体の作法（パネル項目の
// label / sub）と同じく日英を併記し、ATLAS Global（英語プロファイル）
// でも英語の標題が読めるようにする
export function intensityStripTitle(unit: IntensityStripUnit): {
  main: string;
  sub: string;
} {
  switch (unit) {
    case 'areas':
      return {main: '震度別 区域数', sub: 'Areas by Intensity'};
    case 'mixed':
      return {
        main: '震度別 観測地点・区域数',
        sub: 'Stations & Areas by Intensity',
      };
    default:
      return {main: '震度別 観測地点数', sub: 'Stations by Intensity'};
  }
}

// 📐 帯の高さ
export const INTENSITY_STRIP_H = 54;
// 📐 セル間の間隔と帯の左右の余白
const INTENSITY_STRIP_CELL_GAP = 4;
const INTENSITY_STRIP_PAD_X = 8;
// 📐 標題の基本フォントサイズ（日本語・英語サブ）と、標題
// ブロックの左余白・セル列との間隔
const INTENSITY_STRIP_TITLE_MAIN_PX = 15;
const INTENSITY_STRIP_TITLE_SUB_PX = 11;
const INTENSITY_STRIP_TITLE_PAD_L = 16;
const INTENSITY_STRIP_TITLE_GAP = 14;
// 📐 セルの最小幅。標題が長く、この幅を割るようなら標題の
// フォントを縮めてセル幅を守る
export const INTENSITY_STRIP_MIN_CELL_W = 64;
// 📐 標題フォントの縮小の下限（これ以上は小さくしない）
const INTENSITY_STRIP_TITLE_MIN_SCALE = 0.6;

// 📐 震度別ストリップの標題レイアウト（標題ブロック幅と実際に
// 使うフォントサイズ）
export interface IntensityStripLayout {
  // 📐 標題ブロックの幅（左余白＋本文＋セル列との間隔を含む）
  titleW: number;
  // 📐 標題の日本語行のフォントサイズ（px）
  mainPx: number;
  // 📐 標題の英語サブ行のフォントサイズ（px）
  subPx: number;
}

/**
 * 📐 標題ブロックの幅とフォントサイズを決める（純粋関数）。
 * 📌 標題ブロック幅は固定値にしない。単位が混在の標題
 * （「震度別 観測地点・区域数」／"Stations & Areas by Intensity"）
 * は実測で約163px／約179px（基本サイズ時）あり、固定幅 150px
 * では本文がセル列へはみ出し、先に描いた標題の上へセルが重なって
 * 読めなくなる（単一階級・混在単位の組合せでだけ起きる）。
 * 幅は必ず文字の実測値＋余白
 * から決め、セルはその右から始めるため、単位・階級数・帯幅の
 * どの組合せでも重なりは起きない。
 * 📐 セル列に最小幅（INTENSITY_STRIP_MIN_CELL_W × 段数）を残せ
 * ないほど標題が長い場合は、標題フォントを縮めてセル幅を守る
 * （縮小は下限まで。それでも収まらない極端な帯幅ではセル幅が
 * 最小を割るが、重なりは起きない）。
 * measure は (本文, フォントサイズ px, 太字か) → 描画幅 px。
 */
export function intensityStripLayout(
  rectW: number,
  cellCount: number,
  title: {main: string; sub: string},
  measure: (text: string, px: number, bold: boolean) => number,
): IntensityStripLayout {
  const widthAt = (scale: number): number =>
    Math.max(
      measure(title.main, INTENSITY_STRIP_TITLE_MAIN_PX * scale, true),
      measure(title.sub, INTENSITY_STRIP_TITLE_SUB_PX * scale, false),
    ) +
    INTENSITY_STRIP_TITLE_PAD_L +
    INTENSITY_STRIP_TITLE_GAP;
  const cellsMin =
    cellCount * INTENSITY_STRIP_MIN_CELL_W +
    Math.max(0, cellCount - 1) * INTENSITY_STRIP_CELL_GAP;
  const maxTitleW = Math.max(0, rectW - INTENSITY_STRIP_PAD_X - cellsMin);
  let scale = 1;
  const full = widthAt(1);
  if (full > maxTitleW && full > 0) {
    scale = Math.max(INTENSITY_STRIP_TITLE_MIN_SCALE, maxTitleW / full);
  }
  return {
    titleW: Math.ceil(widthAt(scale)),
    mainPx: INTENSITY_STRIP_TITLE_MAIN_PX * scale,
    subPx: INTENSITY_STRIP_TITLE_SUB_PX * scale,
  };
}

// 🎨 震度別ストリップを描く（core の bottomStrip へ渡す描画）。
// 左に標題（日英2行）、右に階級色のセルを均等割りで並べ、各セル
// に「震度N」の見出しと件数を出す。文字はセルの寸法に対して
// 固定サイズで、件数が3桁でもセル幅に収まる（セル幅は標題
// レイアウトが最小幅を保証する）
export function drawIntensityStrip(
  ctx: SKRSContext2D,
  rect: {x: number; y: number; w: number; h: number},
  strip: QuakeIntensityStrip,
): void {
  ctx.fillStyle = '#0b0f14';
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(rect.x, rect.y, rect.w, 1);
  // 📝 標題（パネルと同じ日英併記。2行に積む）。ブロック幅は
  // 標題の実測値から決める（intensityStripLayout）
  const title = intensityStripTitle(strip.unit);
  const layout = intensityStripLayout(
    rect.w,
    strip.cells.length,
    title,
    (text, px, bold) => {
      ctx.font = `${bold ? 'bold ' : ''}${px}px ${FONT}`;
      return ctx.measureText(text).width;
    },
  );
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${layout.mainPx}px ${FONT}`;
  ctx.fillText(
    title.main,
    rect.x + INTENSITY_STRIP_TITLE_PAD_L,
    rect.y + rect.h / 2 - 11,
  );
  ctx.fillStyle = '#9fb4c8';
  ctx.font = `${layout.subPx}px ${FONT}`;
  ctx.fillText(
    title.sub,
    rect.x + INTENSITY_STRIP_TITLE_PAD_L,
    rect.y + rect.h / 2 + 12,
  );
  // 📊 セル列（標題ブロックの右から帯の右端までを均等割り）
  const cellsX = rect.x + layout.titleW;
  const cellsW = rect.x + rect.w - INTENSITY_STRIP_PAD_X - cellsX;
  const cellW =
    (cellsW - INTENSITY_STRIP_CELL_GAP * (strip.cells.length - 1)) /
    strip.cells.length;
  const cellY = rect.y + 7;
  const cellH = rect.h - 14;
  strip.cells.forEach((cell, i) => {
    const cx = cellsX + i * (cellW + INTENSITY_STRIP_CELL_GAP);
    ctx.fillStyle = scaleColor(cell.scale);
    ctx.beginPath();
    ctx.roundRect(cx, cellY, cellW, cellH, 3);
    ctx.fill();
    const dark = INTENSITY_STRIP_DARK_TEXT.has(cell.scale);
    ctx.fillStyle = dark ? '#0b0f14' : '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = `bold 12px ${FONT}`;
    ctx.fillText(
      `震度${intensityStripLabel(cell.scale)}`,
      cx + cellW / 2,
      cellY + 11,
    );
    ctx.font = `bold 19px ${FONT}`;
    ctx.fillText(String(cell.count), cx + cellW / 2, cellY + 29);
  });
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

/**
 * 🗾 地震レポート形式マップの PNG を生成する。
 * 震度点も震源も無い場合は null（描く意味がないため）。
 */
export async function buildQuakeMapPng(
  e: QuakeEvent,
  index: StationCoordIndex,
  opts: {now?: Date} = {},
  regions: RegionPolygons | null = null,
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
): Promise<Buffer | null> {
  const {points, hypo, unresolved} = quakeMapPoints(e, index);
  if (points.length === 0 && !hypo) return null;
  // 🗺️ 区域ポリゴンが渡された場合だけ区域塗りを有効にする
  const scaleByName = regions ? quakeRegionScales(e, index, regions) : null;
  // 📊 震度別ストリップ（数えられる点がある場合だけ付ける）
  const strip = quakeIntensityStrip(e);
  const items = quakePanelItems(e, unresolved);
  const title = quakeMapTitle(points.length > 0);
  // 🌏 遠方の国外地震は、概観図をオリジナル地図（自前描画）に
  // 切り替える。震源が属する地域があれば地域詳細図、無ければ
  // 世界地図で「世界のどこか」を示す。日本周辺の国外・国内は
  // 広域概観図のまま
  const farForeign = e.foreign && useWorldOverview(hypo);
  const overviewRegion =
    farForeign && hypo ? regionForHypo(hypo.lat, hypo.lon) : null;
  return assembleReportMap({
    titleMain: title.titleMain,
    titleSub: title.titleSub,
    issueTime: e.announcedTime || e.time,
    viewCoords:
      points.length === 0 && hypo
        ? quakeHypoFrameAnchors(hypo, !e.foreign)
        : points.length > 0
          ? quakeViewAnchors([...points, ...(hypo ? [hypo] : [])])
          : undefined,
    // 📐 最小画角の枠（quakeViewAnchors）はタイル吸着なしで使う
    // （台風・火山の枠と同じ方式）。吸着ありだと枠の四隅が
    // マージン判定からこぼれて一段広いズームへ落ち、画角の
    // 指定が効かなくなる
    // ------------------
    // 枠指定時は震源のみでも吸着なし（過度なズームアウト防止）。
    // ------------------
    freeOrigin: true,
    overviewDraw: farForeign
      ? overviewRegion
        ? (ctx, rect, h) =>
            drawRegionMap(ctx, rect, overviewRegion, h ?? hypo, {
              labels: false,
              trenches: true,
            })
        : (ctx, rect, h) => drawWorldMap(ctx, rect, h ?? hypo, {trenches: true})
      : undefined,
    points,
    hypo,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: quakeMapCredit(e),
    // 震源が海域に出る図（国外・沖合）が多いため、海底地形の陰影
    // （ETOPO1 由来）を有効化する。国内・国外で同じビルダーのため
    // 両方に効く（画の様式を震源の内外で分けない）
    seafloorRelief: true,
    // 🌋 海溝線（PB2002 由来）も同じ理由で有効化する
    trenches: true,
    labelMode: 'plan',
    bottomStrip: strip
      ? {
          height: INTENSITY_STRIP_H,
          draw: (ctx, rect) => drawIntensityStrip(ctx, rect, strip),
        }
      : undefined,
    regionFill: scaleByName
      ? {
          regions: regions!,
          scaleByName,
          geometryByName: regionFillGeometry(regions!),
        }
      : null,
    municipalityBoundaries: polygons,
    now: opts.now,
  });
}
