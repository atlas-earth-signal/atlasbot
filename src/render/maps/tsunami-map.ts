// ==========================================
// 📚 津波レポート形式マップ（1280×720）
// ==========================================
// 📌 座標・海岸線の入力は ATLAS マスターデータ
// （tsunami-zones / coastline）から引く。
// - 予報区の代表座標に区分色の丸マーカー（予想高さラベル入り）
// - 海岸線データがあれば、対象予報区の海岸線を区分色で強調する
// - 解除・座標解決ゼロ件は描かない（null）
// 📍 マーカーの重なり回避で座標データは改変しない。
import type {SKRSContext2D} from '@napi-rs/canvas';
import type {TsunamiEvent} from '../../domain/types.js';
import {tsunamiGradeLabel} from '../../domain/presentation/tsunami.js';
import {
  assembleReportMap,
  dateValues,
  OVERVIEW_Y,
  fittedPanelBottom,
  panelYsFor,
  type PanelGaugeSpec,
  type ReportPanelItem,
} from './core.js';
import {
  modalTsunamiHeight,
  resolveTsunamiAreaPoints,
  tsunamiGradeColor,
  tsunamiGradeRank,
  tsunamiHeightLegend,
  tsunamiMarkerLabel,
  tsunamiPointLabel,
  tsunamiZoneCode,
  type CoastlineMaster,
  type TsunamiAreaPoint,
  type TsunamiZonesMaster,
} from './tsunami-zones.js';

// 📌 区分のマーカー半径
export function gradeRadius(grade: string): number {
  const rank = tsunamiGradeRank(grade);
  if (rank >= 3) return 17;
  if (rank === 2) return 15;
  if (rank === 1) return 13;
  return 11;
}

// 📝 予想高さラベルの順位付け（代表ラベルの選定用）
export function heightLabelRank(label: string | null | undefined): number {
  if (!label) return -1;
  if (label.includes('巨大')) return 1000;
  const m = /(\d+(?:\.\d+)?)\s*m/.exec(label);
  if (m) return Number.parseFloat(m[1]) + (label.includes('超') ? 0.5 : 0);
  if (label.includes('高い')) return 500;
  return 0;
}

/**
 * 📝 代表となる予想高さラベル。情報全体の区分と一致する区域の
 * ラベルを優先し、その中で最も高いものを返す。ラベルが全く
 * 無ければ null。
 */
export function representativeHeightLabel(t: TsunamiEvent): string | null {
  const areas = t.areas ?? [];
  const sameGrade = areas.filter(a => a.grade === t.grade && a.maxHeightLabel);
  const pool =
    sameGrade.length > 0 ? sameGrade : areas.filter(a => a.maxHeightLabel);
  let best: string | null = null;
  let bestRank = -1;
  for (const a of pool) {
    const rank = heightLabelRank(a.maxHeightLabel);
    if (rank > bestRank) {
      bestRank = rank;
      best = a.maxHeightLabel ?? null;
    }
  }
  return best;
}

// 📏 予想高さゲージの境界（気象庁の区分の上限: 注意報 1m /
// 警報 3m / 大津波警報 5m・10m超）。color はその境界より上の
// 帯の色で、区分色（tsunamiGradeColor）に合わせる: 1m 未満は
// 注意報級（黄）、1–3m は警報級（赤）、3m 超は大津波警報級（紫）
const TSUNAMI_HEIGHT_BANDS = [
  {value: 1, label: '注意報 1m', aboveColor: '#e53935'},
  {value: 3, label: '警報 3m', aboveColor: '#8e24aa'},
  {value: 5, label: '大津波警報 5m', aboveColor: '#8e24aa'},
  {value: 10, label: '10m超', aboveColor: '#8e24aa'},
] as const;

// 📏 高さの数値表記（整数はそのまま、小数は原文の精度を保つ）
function heightValueLabel(v: number): string {
  return String(v);
}

/**
 * 📏 予想高さが最大の区域（数値があるものだけ）。同値なら
 * ラベルの順位（heightLabelRank）が高い方を代表にする。
 * 数値を持つ区域が無ければ null。
 */
export function tsunamiMaxHeightArea(
  t: TsunamiEvent,
): {name: string; value: number} | null {
  let best: {name: string; value: number; rank: number} | null = null;
  for (const a of t.areas ?? []) {
    if (
      !a ||
      typeof a.maxHeightValue !== 'number' ||
      !Number.isFinite(a.maxHeightValue)
    )
      continue;
    if (a.maxHeightValue <= 0) continue;
    const rank = heightLabelRank(a.maxHeightLabel);
    if (
      !best ||
      a.maxHeightValue > best.value ||
      (a.maxHeightValue === best.value && rank > best.rank)
    ) {
      best = {name: a.name, value: a.maxHeightValue, rank};
    }
  }
  return best ? {name: best.name, value: best.value} : null;
}

/**
 * 📏 予想高さゲージの指定を作る（純粋関数）。区域の予想高さ
 * （数値）が無ければ null（通常表示に戻す）。スケールは 0 から、
 * 現在値の入る区分の次の上限まで（3 / 5 / 10 / 15m）を取り、
 * 境界はスケール内のものだけを出す。観測値（数値）があれば
 * 最大のものを副マーカーで重ねる。
 */
export function tsunamiGaugeSpec(t: TsunamiEvent): PanelGaugeSpec | null {
  const top = tsunamiMaxHeightArea(t);
  if (!top) return null;
  const scaleMax = [3, 5, 10, 15].find(c => c > top.value) ?? top.value + 5;
  const spec: PanelGaugeSpec = {
    min: 0,
    max: scaleMax,
    baseColor: '#fdd835',
    boundaries: TSUNAMI_HEIGHT_BANDS.filter(b => b.value < scaleMax).map(b => ({
      value: b.value,
      label: b.label,
      color: b.aboveColor,
    })),
    current: top.value,
    currentLabel: `最大 ${heightValueLabel(top.value)}m`,
  };
  // 🌊 観測された最大値（数値が読めたものだけ）を副マーカーに
  let observed: number | null = null;
  for (const o of t.observations ?? []) {
    if (!o || typeof o.height !== 'number' || !Number.isFinite(o.height))
      continue;
    if (observed === null || o.height > observed) observed = o.height;
  }
  if (observed !== null && observed > 0) {
    spec.markers = [
      {
        value: observed,
        label: `観測 ${heightValueLabel(observed)}m`,
        color: '#4dd0e1',
      },
    ];
  }
  return spec;
}

const GRADE_PANEL_COLORS: Record<string, string> = {
  MajorWarning: '#ba68c8',
  Warning: '#ef5350',
  Watch: '#fdd835',
  Unknown: '#64b5f6',
};

// 📰 地図の見出し（純粋関数）。区分名が「津波情報」そのもの
// （Unknown 等）のときは括弧書きを付けない（「津波情報
// （津波情報）」と重なるため。Embed の見出しと同じ表記）
export function tsunamiMapTitle(grade: string): string {
  const label = tsunamiGradeLabel(grade);
  return label === '津波情報' ? '津波情報' : `津波情報（${label}）`;
}

// 📋 津波レポートのパネル項目
export function tsunamiPanelItems(
  t: TsunamiEvent,
  plotted: {plottedCount: number},
): ReportPanelItem[] {
  const names = new Set<string>();
  for (const a of t.areas ?? []) {
    if (a && typeof a.name === 'string' && a.name !== '') names.add(a.name);
  }
  const items: ReportPanelItem[] = [
    {
      label: '区分',
      sub: 'Grade',
      values: [tsunamiGradeLabel(t.grade)],
      kind: 'grade',
      color: GRADE_PANEL_COLORS[t.grade] ?? '#64b5f6',
    },
    {label: '発表時刻', sub: 'Date', values: dateValues(t.time), kind: 'date'},
    {
      label: '対象予報区',
      sub: 'Zones',
      values: [`${names.size}区`],
      kind: 'value',
      note:
        plotted.plottedCount < names.size
          ? `地図には${plotted.plottedCount}区を表示`
          : undefined,
    },
  ];
  const height = representativeHeightLabel(t);
  if (height !== null) {
    items.push({
      label: '予想される高さ',
      sub: 'Expected Height',
      values: [height],
      kind: 'value',
      // 📝 注記は「この値が何か」をそのまま書く。「最も高い
      // 区分の地域」のような文言は、値（予想高さ）ではなく
      // 地域を指す読み方になり分かりにくい
      note: '対象区域の中で最も高い予想高さ',
    });
  }
  // 📏 予想高さのゲージ（数値がある場合だけ）。最大の区域を
  // 主値とし、その区域名を項目のサブに添える。数値項目は
  // 残し、ゲージは補完とする。入れると概観図へ
  // あふれる場合はゲージだけを落とす
  const spec = tsunamiGaugeSpec(t);
  if (spec) {
    const top = tsunamiMaxHeightArea(t);
    items.push({
      label: '予想高さ',
      sub: top ? top.name : 'Expected Height',
      values: [],
      kind: 'gauge',
      gauge: spec,
    });
    if (fittedPanelBottom(items) > OVERVIEW_Y) items.pop();
  }
  return items;
}

const ISLAND_SOUTHWEST = new Set([
  '沖縄本島地方',
  '大東島地方',
  '宮古島・八重山地方',
  '奄美群島・トカラ列島',
  '種子島・屋久島地方',
]);

// 🌊 海岸線の強調描画（対象予報区のみ、区分色でなぞる）
function underlayFor(
  t: TsunamiEvent,
  points: TsunamiAreaPoint[],
  coastline: CoastlineMaster['zones'] | null,
  zones: TsunamiZonesMaster['zones'],
):
  | (() => (
      ctx: SKRSContext2D,
      toPx: (lat: number, lon: number) => {x: number; y: number},
    ) => void)
  | undefined {
  if (!coastline) return undefined;
  const gradeByName = new Map<string, string>();
  for (const a of t.areas ?? []) {
    if (a && typeof a.name === 'string') gradeByName.set(a.name, a.grade);
  }
  const drawn = new Set<string>();
  return () => (ctx, toPx) => {
    // 📌 対象予報区の海岸線を先に集める（同じ予報区は1回だけ）
    const targets: {lines: [number, number][][]; color: string}[] = [];
    for (const p of points) {
      if (drawn.has(p.name)) continue;
      drawn.add(p.name);
      // 📌 海岸線マスターのキーは予報区コードで、値は線分列を
      // 持つオブジェクト。名称のまま・線分列そのもののつもりで
      // 引いていた間は一度も一致せず、強調線が描かれていな
      // かった。名称キーで引く形は将来の形式変更への保険と
      // して残す
      const code = tsunamiZoneCode(zones, p.name);
      const entry =
        (code !== null ? coastline[String(code)] : undefined) ??
        coastline[p.name] ??
        (p.name.endsWith('沿岸')
          ? coastline[p.name.slice(0, -'沿岸'.length)]
          : undefined) ??
        coastline[`${p.name}沿岸`];
      const lines = entry?.lines;
      if (!lines) continue;
      targets.push({
        lines,
        color: tsunamiGradeColor(gradeByName.get(p.name) ?? p.grade),
      });
    }
    // 🎨 二度なぞり: 先に白いハロー（太め）を敷き、その上に区分色
    // を引く。海底陰影（ETOPO1 由来）で海が暗くなり、
    // 区分色の線（3px・不透明度0.85）だけでは赤い線が海に
    // 沈んで読みにくい。区分色
    // そのものは変えず、視認性だけを上げる
    const traceAll = (): void => {
      ctx.beginPath();
      for (const t of targets) {
        for (const line of t.lines) {
          line.forEach(([lon, lat], i) => {
            const {x, y} = toPx(lat, lon);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
        }
      }
    };
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 7;
    traceAll();
    ctx.stroke();
    ctx.lineWidth = 4;
    for (const t of targets) {
      ctx.strokeStyle = t.color;
      ctx.beginPath();
      for (const line of t.lines) {
        line.forEach(([lon, lat], i) => {
          const {x, y} = toPx(lat, lon);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
      }
      ctx.stroke();
    }
  };
}

/**
 * 🌊 津波レポート形式マップの PNG を生成する。
 * 解除・座標解決ゼロ件は null。
 */
export async function buildTsunamiMapPng(
  t: TsunamiEvent,
  zones: TsunamiZonesMaster['zones'],
  coastline: CoastlineMaster['zones'] | null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  if (t.cancelled) return null;
  const {points} = resolveTsunamiAreaPoints(zones, t);
  if (points.length === 0) return null;
  const items = tsunamiPanelItems(t, {plottedCount: points.length});

  // 📊 予想高さの最頻値は区域ごとの脇ラベルから外し、凡例の
  // 既定として1回だけ示す（同じ文面を全区域に繰り返さない。
  // 実例では津波予報31区域の全区域が「０．２ｍ未満」で、同一
  // ラベルが31個並ぶと密集域で重なり・欠ける）
  const heightDefault = modalTsunamiHeight(points);

  // 📍 南西諸島インセットのラベル: 島嶼部だけなら既定、九州南部の
  // 沿岸が混ざる場合は広い表記にする
  const swPoints = points.filter(p => p.lat < 31.5 && p.lon < 132.0);
  let southwestLabel: string | undefined;
  if (
    swPoints.length > 0 &&
    !swPoints.every(p => ISLAND_SOUTHWEST.has(p.name))
  ) {
    southwestLabel = '九州南部・南西諸島';
  }

  return assembleReportMap({
    titleMain: tsunamiMapTitle(t.grade),
    titleSub: 'Tsunami Information',
    issueTime: t.time,
    points: points.map(p => ({
      name: p.name,
      lat: p.lat,
      lon: p.lon,
      rank: tsunamiGradeRank(p.grade),
      radius: gradeRadius(p.grade),
      color: tsunamiGradeColor(p.grade),
      markerLabel: tsunamiMarkerLabel(p),
      darkLabel: p.grade === 'Watch',
      // 📝 予想高さ（マーカー内に入り切らない場合）と、警報・
      // 注意報級の第1波到達予想をマーカー脇へ添える。既定の
      // 高さ（最頻値）の区域は高さを出さず、凡例が担う
      labelText:
        tsunamiPointLabel(p, {
          defaultHeightLabel: heightDefault?.label ?? null,
        }) ?? undefined,
      // 🚫 密集域で重ならずに置けない脇ラベルは、重ね描き・
      // 欠け描きせず落とす（情報は凡例・パネル・Embed に残る）
      labelDropIfBlocked: true,
    })),
    hypo: null,
    panelItems: items,
    panelYs: panelYsFor(items),
    legend: heightDefault ? tsunamiHeightLegend(heightDefault) : undefined,
    credit: '地図: 国土地理院 / 出典: 気象庁 津波情報｜ATLAS 編集電文',
    // 海が主役の地図のため、海底地形の陰影（ETOPO1 由来）を有効化する
    seafloorRelief: true,
    // 🌋 海溝線（PB2002 由来）も重ねる。警報区域の海岸線強調は
    // underlay 側（下地より後）で引くため、海溝線はその下に残る
    trenches: true,
    labelMode: 'plan',
    southwestLabel,
    underlayFor: underlayFor(t, points, coastline, zones),
    now: opts.now,
  });
}
