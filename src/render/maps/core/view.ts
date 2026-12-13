// ==========================================
// 🗾 レポート形式マップ描画エンジン: Web メルカトル射影と画角計画
// ==========================================
// 📌 公開名は src/render/maps/core.ts のバレルが再 export する。
import {
  MAP_X,
  MAP_Y,
  MAP_W,
  MAP_H,
  INSET_W,
  INSET_H,
  INSET_MARGIN,
  INSET_SNAP,
  INSET_LABEL,
  INSET_LABEL_OGASAWARA,
  INSET_LABEL_OVERFLOW,
  MAX_INSETS,
  TILE_SIZE,
  MIN_ZOOM,
  MAX_ZOOM,
  JAPAN_EXTENT,
} from './constants.js';
import {type MapPoint} from './panel.js';
import {type MapRegion} from './assemble.js';

// ------------------------------------------
// 🌐 Web メルカトルの射影
// ------------------------------------------
export function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * TILE_SIZE * 2 ** zoom;
}

export function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
    TILE_SIZE *
    2 ** zoom
  );
}

export function worldXToLon(x: number, zoom: number): number {
  return (x / (TILE_SIZE * 2 ** zoom)) * 360 - 180;
}

export function worldYToLat(y: number, zoom: number): number {
  const n = Math.PI - (2 * Math.PI * y) / (TILE_SIZE * 2 ** zoom);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export function isValidCoord(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

// ------------------------------------------
// 📍 表示範囲とズームの決定
// ------------------------------------------
export interface MapView {
  // 📌 ズームレベル
  zoom: number;
  // 📍 ビューの左端（ワールド座標 px）
  left: number;
  // 📍 ビューの上端（ワールド座標 px）
  top: number;
}

// 📌 収容判定のマージン（px）。点の中心ではなく、マーカーの半径と
// ラベルの高さまで含めて端の内側に収まる値にする。ビュー原点はタイル
// 境界（256px）へスナップされ、中心寄せの余白が最大 255px 食われる
// ため、小さいと判定を通っても描画が端にはりついて見切れる。
// 📐 ビュー端から対象点を離す余白（px）。ビルダーが「この枠なら
// ビューに収まるか」を事前に判定するときにも使う
export const VIEW_MARGIN = 64;
const MIN_LAT_SPAN = 0.8;
const MIN_LON_SPAN = 1.0;

/**
 * 📌 全点がスナップ後のビューポート内にマージンつきで収まる最大
 * ズームと原点を返す（スナップ後の実ビューポートで収容を
 * 検証し、全点の描画を保証する）。
 * 📌 最小ズームでも収まらない場合は、切り捨て（floor）以外の
 * スナップ位置（ceil との組み合わせ）も試す。中心寄せした原点を
 * floor でスナップすると最大でタイル1枚分ずれて、収まるはずの
 * 点が画面外へ押し出されることがあるため（カムチャツカ
 * M6.8 の実例では国内2点が y=744/764 へ落ちた）。通常の規則
 * で収まるビューは同じものを返す（候補の先頭が通常の
 * floor スナップで、最小ズーム以外では floor のみ）。
 * それでも収まらない場合は最小ズームのビューを返し、
 * 収まらなかった点の扱いは呼び出し側（planMainView）が担う。
 */
export function computeMapView(
  coords: {lat: number; lon: number}[],
  vpW: number = MAP_W,
  vpH: number = MAP_H,
  snap: number = TILE_SIZE,
  allowFreeOrigin: boolean = false,
  maxZoom: number = MAX_ZOOM,
  minSpan?: {lat: number; lon: number},
): MapView {
  const minLatSpan = minSpan?.lat ?? MIN_LAT_SPAN;
  const minLonSpan = minSpan?.lon ?? MIN_LON_SPAN;
  const pts =
    coords.length > 0
      ? coords
      : [
          {lat: JAPAN_EXTENT.latMin, lon: JAPAN_EXTENT.lonMin},
          {lat: JAPAN_EXTENT.latMax, lon: JAPAN_EXTENT.lonMax},
        ];
  const lats = pts.map(c => c.lat);
  const lons = pts.map(c => c.lon);
  let latMin = Math.min(...lats);
  let latMax = Math.max(...lats);
  let lonMin = Math.min(...lons);
  let lonMax = Math.max(...lons);
  if (latMax - latMin < minLatSpan) {
    const c = (latMin + latMax) / 2;
    latMin = c - minLatSpan / 2;
    latMax = c + minLatSpan / 2;
  }
  if (lonMax - lonMin < minLonSpan) {
    const c = (lonMin + lonMax) / 2;
    lonMin = c - minLonSpan / 2;
    lonMax = c + minLonSpan / 2;
  }
  const centredOrigin = (zoom: number): {left: number; top: number} => {
    const cx = (lonToWorldX(lonMin, zoom) + lonToWorldX(lonMax, zoom)) / 2;
    const cy = (latToWorldY(latMin, zoom) + latToWorldY(latMax, zoom)) / 2;
    return {left: cx - vpW / 2, top: cy - vpH / 2};
  };
  const makeView = (zoom: number): MapView => {
    const {left, top} = centredOrigin(zoom);
    if (allowFreeOrigin || snap <= 0) return {zoom, left, top};
    return {
      zoom,
      left: Math.floor(left / snap) * snap,
      top: Math.floor(top / snap) * snap,
    };
  };
  // 📌 最小ズームでのみ試す追加のスナップ候補。中心寄せ原点の
  // floor / ceil の組み合わせ（先頭は通常の floor/floor）。
  // 収容可能なタイル整列原点が存在すれば、そのうち中心に最も
  // 近いものは必ずこの4候補のどれかになる
  const snapCandidates = (zoom: number): MapView[] => {
    const first = makeView(zoom);
    if (allowFreeOrigin || snap <= 0) return [first];
    const {left, top} = centredOrigin(zoom);
    const xs = [Math.floor(left / snap) * snap, Math.ceil(left / snap) * snap];
    const ys = [Math.floor(top / snap) * snap, Math.ceil(top / snap) * snap];
    const views: MapView[] = [];
    for (const y of ys) {
      for (const x of xs) {
        if (!views.some(v => v.left === x && v.top === y))
          views.push({zoom, left: x, top: y});
      }
    }
    return views;
  };
  const fits = (view: MapView): boolean =>
    pts.every(c => {
      const x = lonToWorldX(c.lon, view.zoom) - view.left;
      const y = latToWorldY(c.lat, view.zoom) - view.top;
      return (
        x >= VIEW_MARGIN &&
        y >= VIEW_MARGIN &&
        x <= vpW - VIEW_MARGIN &&
        y <= vpH - VIEW_MARGIN
      );
    });
  for (let z = maxZoom; z >= MIN_ZOOM; z--) {
    const candidates = z === MIN_ZOOM ? snapCandidates(z) : [makeView(z)];
    for (const view of candidates) {
      if (fits(view)) return view;
    }
  }
  return makeView(MIN_ZOOM);
}

// 📍 ビューに対する射影（ビューポート内のピクセル座標）
export function projectInView(
  view: MapView,
  lat: number,
  lon: number,
): {x: number; y: number} {
  return {
    x: lonToWorldX(lon, view.zoom) - view.left,
    y: latToWorldY(lat, view.zoom) - view.top,
  };
}

export interface MainViewPlan<T> {
  // 🗾 メイン図のビュー（kept と震源がマージン内に収まる）
  view: MapView;
  // 📍 メイン図に残す点
  kept: T[];
  // 📍 メイン図に収まらず差し込み図へ移す点
  overflow: T[];
}

/**
 * 📌 メイン図のビューと点の振り分けを計画する（純粋関数）。
 * computeMapView が全点＋震源を収めるビューを見つけられれば
 * overflow は空。見つからない場合は、ビュー中心から最も遠くへ
 * はみ出す点から順に overflow へ移し、残り（kept＋震源）が
 * 収まるまで繰り返す。震源は常に対象外で、メイン図に残る
 * （: 点を黙って落とさないための振り分け）。
 */
export function planMainView<T extends {lat: number; lon: number}>(
  points: T[],
  hypo: {lat: number; lon: number} | null,
  vpW: number = MAP_W,
  vpH: number = MAP_H,
  snap: number = TILE_SIZE,
  anchors: {lat: number; lon: number}[] = [],
  freeOrigin = false,
  minSpan?: {lat: number; lon: number},
): MainViewPlan<T> {
  let kept = [...points];
  const overflow: T[] = [];
  for (;;) {
    // 📌 anchors はビューの範囲決めにだけ含める（描画も overflow
    // 判定もしない。区域塗りのみの地図で塗り範囲へ寄せるため）
    const coords = [...(hypo ? [...kept, hypo] : kept), ...anchors];
    const view = computeMapView(
      coords,
      vpW,
      vpH,
      snap,
      freeOrigin,
      MAX_ZOOM,
      minSpan,
    );
    let worst: T | null = null;
    let worstOver = 0;
    for (const p of kept) {
      const {x, y} = projectInView(view, p.lat, p.lon);
      const over = Math.hypot(
        Math.max(VIEW_MARGIN - x, x - (vpW - VIEW_MARGIN), 0),
        Math.max(VIEW_MARGIN - y, y - (vpH - VIEW_MARGIN), 0),
      );
      if (over > worstOver) {
        worstOver = over;
        worst = p;
      }
    }
    if (!worst) return {view, kept, overflow};
    kept = kept.filter(p => p !== worst);
    overflow.push(worst);
  }
}

// ------------------------------------------
// 📍 遠方地域の振り分け
// ------------------------------------------
const SW_LAT_MAX = 31.5;
const SW_LON_MAX = 132.0;
const OG_LAT_MAX = 33.5;
const OG_LON_MIN = 139.5;

export type RemoteRegionId = 'southwest' | 'ogasawara';

export function remoteRegionOf(
  lat: number,
  lon: number,
): RemoteRegionId | null {
  if (lat < SW_LAT_MAX && lon < SW_LON_MAX) return 'southwest';
  if (lat < OG_LAT_MAX && lon >= OG_LON_MIN) return 'ogasawara';
  return null;
}

export function splitRemotePoints<T extends {lat: number; lon: number}>(
  points: T[],
): {main: T[]; southwest: T[]; ogasawara: T[]} {
  const main: T[] = [];
  const southwest: T[] = [];
  const ogasawara: T[] = [];
  for (const p of points) {
    const region = remoteRegionOf(p.lat, p.lon);
    if (region === 'southwest') southwest.push(p);
    else if (region === 'ogasawara') ogasawara.push(p);
    else main.push(p);
  }
  return {main, southwest, ogasawara};
}

export interface ReportRegionPlanOptions {
  // 📝 南西諸島インセットのラベル上書き（任意）
  southwestLabel?: string;
  // 📝 収まらなかった点のインセットのラベル上書き（任意）
  overflowLabel?: string;
  // 📍 震源マーカーの形（任意。既定は震源の × 印。火山は三角形、台風は ◎）
  hypoMarker?: HypoMarkerKind;
  // 📝 震源マーカーのラベル（任意。既定は「震源」。火山は火山名）
  hypoLabel?: string;
  // 📍 ビュー決定だけに使う座標（任意。描画はしない）。
  // 区域塗りのみの地図（警報など）で、塗る区域の範囲にメイン図を
  // 合わせるために使う。メイン図に収まらなくても差し込み図へは
  // 移さない（点ではないため）
  viewCoords?: {lat: number; lon: number}[];
  // 📍 メインビューの原点をタイル境界に吸着させない（任意）。
  // 台風のように対象が遠方でスパンの余りが小さく、吸着のずらし
  // （最大1タイル）で対象が画面外へ押し出される場合に使う
  freeOrigin?: boolean;
  // 📐 画角の最小スパン（任意。市区町村規模の地図が最小スパン
  // 0.8/1.0度に引きずられて広くなりすぎる場合に小さくする）
  minSpan?: {lat: number; lon: number};
  // 📝 震源ラベルが震源マーカー自体に被らないようにする（任意）。
  // 火山の ▲ は塗りつぶしマーカーで、ラベルが右隣の第一候補に
  // 置かれるとマーカーの大部分を覆ってしまうため、火山だけが
  // 有効化する（震源の × は線画で。描画は不変）
  hypoLabelAvoidsMarker?: boolean;
  // 🚫 ラベルを置かない範囲（緯度経度の多角形列。任意）。各地域の
  // ビューへ投影した外接矩形がラベル配置の障害物になる。噴煙の
  // 流向ウェッジのように「図形の上へラベルを置きたくない」場合
  // に使う
  labelAvoidPolygons?: {lat: number; lon: number}[][];
  // 📐 メイン図の高さ（任意。既定は MAP_H）。地図下部に帯
  // （震度別ストリップなど）を置くビルダーが、帯の分だけ
  // メイン図を縮めるために指定する。差し込み図の積み位置も
  // この高さを基準にする
  mapH?: number;
}

// 📍 震源位置マーカーの形。cross=震源の × 印、triangle=火山の ▲、
// typhoon=台風の ◎
export type HypoMarkerKind = 'cross' | 'triangle' | 'typhoon';

/**
 * 🗾 レポート形式マップの地域構成を計画する（純粋関数）。
 * 先頭がメイン図、以降が左下へ積む差し込み図（遠方地域→
 * メイン図に収まらなかった点の順）。差し込み図は最大 MAX_INSETS
 * 段で、枠が無い場合の overflow はメイン図に残す（通常動作）。
 * 震源は必ずメイン図に置く。
 */
export function planReportRegions(
  points: MapPoint[],
  hypo: {lat: number; lon: number} | null,
  opts: ReportRegionPlanOptions = {},
): MapRegion[] {
  // 📐 メイン図の高さ（帯を置く場合は呼び出し側が縮めた値を渡す）
  const mapH = opts.mapH ?? MAP_H;
  const allCoords: {lat: number; lon: number}[] = [...points];
  if (hypo) allCoords.push(hypo);
  const split = splitRemotePoints(allCoords);
  const hasRemote =
    (split.southwest.length > 0 || split.ogasawara.length > 0) &&
    split.main.length > 0;
  const pointsOf = (list: {lat: number; lon: number}[]): MapPoint[] =>
    points.filter(p => list.some(c => c.lat === p.lat && c.lon === p.lon));
  const hypoIn = (
    list: {lat: number; lon: number}[],
  ): {lat: number; lon: number} | null =>
    hypo && list.some(c => c.lat === hypo.lat && c.lon === hypo.lon)
      ? hypo
      : null;

  const insets: {
    points: MapPoint[];
    hypo: {lat: number; lon: number} | null;
    label: string;
  }[] = [];
  let mainPoints = points;
  let mainHypo = hypo;
  if (hasRemote) {
    mainPoints = pointsOf(split.main);
    mainHypo = hypoIn(split.main);
    if (split.southwest.length > 0) {
      insets.push({
        points: pointsOf(split.southwest),
        hypo: hypoIn(split.southwest),
        label: opts.southwestLabel ?? INSET_LABEL,
      });
    }
    if (split.ogasawara.length > 0) {
      insets.push({
        points: pointsOf(split.ogasawara),
        hypo: hypoIn(split.ogasawara),
        label: INSET_LABEL_OGASAWARA,
      });
    }
  }

  // 📍 メイン図に収まらない点は、差し込み図の枠が残っていれば
  // 「離れた地域」として分離する
  const plan = planMainView(
    mainPoints,
    mainHypo,
    MAP_W,
    mapH,
    TILE_SIZE,
    opts.viewCoords ?? [],
    opts.freeOrigin ?? false,
    opts.minSpan,
  );
  let mainView: MapView;
  if (plan.overflow.length > 0 && insets.length < MAX_INSETS) {
    mainView = plan.view;
    mainPoints = plan.kept;
    insets.push({
      points: plan.overflow,
      hypo: null,
      label: opts.overflowLabel ?? INSET_LABEL_OVERFLOW,
    });
  } else {
    const coords = [
      ...(mainHypo ? [...mainPoints, mainHypo] : mainPoints),
      ...(opts.viewCoords ?? []),
    ];
    mainView = computeMapView(
      coords,
      MAP_W,
      mapH,
      TILE_SIZE,
      opts.freeOrigin ?? false,
      MAX_ZOOM,
      opts.minSpan,
    );
  }

  const regions: MapRegion[] = [
    {
      x: MAP_X,
      y: MAP_Y,
      w: MAP_W,
      h: mapH,
      view: mainView,
      points: mainPoints,
      hypo: mainHypo,
      hypoMarker: opts.hypoMarker,
      hypoLabel: opts.hypoLabel,
      hypoLabelAvoidsMarker: opts.hypoLabelAvoidsMarker,
      labelAvoidPolygons: opts.labelAvoidPolygons,
    },
  ];
  let insetY = mapH - INSET_MARGIN - INSET_H;
  for (const inset of insets) {
    const coords = inset.hypo ? [...inset.points, inset.hypo] : inset.points;
    regions.push({
      x: INSET_MARGIN,
      y: insetY,
      w: INSET_W,
      h: INSET_H,
      view: computeMapView(coords, INSET_W, INSET_H, INSET_SNAP),
      label: inset.label,
      points: inset.points,
      hypo: inset.hypo,
      hypoMarker: opts.hypoMarker,
      hypoLabel: opts.hypoLabel,
      hypoLabelAvoidsMarker: opts.hypoLabelAvoidsMarker,
      labelAvoidPolygons: opts.labelAvoidPolygons,
    });
    insetY -= INSET_H + INSET_MARGIN;
  }
  return regions;
}
