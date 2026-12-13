// ==========================================
// 🏞️ ダム諸量レポート形式マップ（1280×720）
// ==========================================
// 📌 ダムが属する河川を河川マスター（ATLAS /v1/master/rivers）で
// 引き、放流状態の色でなぞって強調する。河川観測値と同じ土台。
// 📍 ダムマーカーはイベントに座標がある場合だけ置く。河川観測
// 値と同じく、現行の川の防災情報 JSON は座標を持たないため
// 常に無く、マーカーは出ない（地図のアンカーは河川線）。
// 📌 ヒーローは放流状態にする: ダム諸量の通知は放流の開始/停止
// （discharging の遷移）のときだけ届くため、その遷移こそが
// 通知の意味になる。貯水率はゲージで併記する（河川の水位
// ゲージと同じ共有エンジン。貯水率が欠測なら文字だけに戻す）。
// 📌 河川がマスターに無い場合は null（Embed のみ）。
import type {DamEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  isValidCoord,
  OVERVIEW_Y,
  fittedPanelBottom,
  panelYsFor,
  type MapPoint,
  type PanelGaugeBoundary,
  type PanelGaugeSpec,
  type ReportPanelItem,
} from './core.js';
import {
  resolveRiverLinesForSystem,
  riverAnchors,
  riverLineUnderlay,
  riverOverviewLines,
  type RiversMaster,
} from './flood-map.js';

// 🎨 放流状態の色（Embed の buildDamEmbed と同じ段階）
export function damStateColor(e: Pick<DamEvent, 'discharging'>): string {
  return e.discharging ? '#ef6c00' : '#42a5f5';
}

// 🔢 数値の表記（Embed と同じく欠測はその旨）
function numLabel(v: number | null | undefined, unit: string): string {
  return v !== null && v !== undefined ? `${v}${unit}` : '欠測';
}

// 🎨 貯水率ゲージの「空き」側（現在値より上）の帯の色。塗り
// （現在値まで）は放流状態の色（damStateColor）で示し、残りは
// 落ち着いた青灰で「まだ入っていない」ことを示す
export const DAM_GAUGE_TRACK_COLOR = '#455a64';

/**
 * 📏 貯水率ゲージの指定を作る（純粋関数）。スケールは 0〜100%
 * 固定で、現在値までは放流状態の色で塗り、それより上は空き
 * として DAM_GAUGE_TRACK_COLOR で示す。境界は目盛りとして
 * 0%・現在・100% だけを置き、利水/洪水調節のような容量の
 * 内訳はイベントに含まれないため引かない（推測で線を引か
 * ない）。貯水率が欠測（null・非有限）なら null を返し、
 * 呼び出し側は文字だけのパネルに倒す。
 * 📐 貯水率が 0〜100 の範囲外でも、境界とスケールは範囲内に
 * 丸め、現在値とラベルは実値のまま返す（マーカーのクランプ
 * と三角の印は描画側が担う。値を偽らない）。
 * 📌 0% または 100% ちょうどでは、現在位置の境界が端の目盛り
 * と重なるため1つの境界へ寄せ、ラベルを「・」で併記する
 * （河川ゲージの同値の寄せと同じ作法）。
 */
export function damGaugeSpec(
  e: Pick<DamEvent, 'storageRate' | 'discharging'>,
): PanelGaugeSpec | null {
  const rate = e.storageRate;
  if (rate === null || rate === undefined || !Number.isFinite(rate))
    return null;
  const fill = damStateColor(e);
  const clamped = Math.min(100, Math.max(0, rate));
  const boundaries: PanelGaugeBoundary[] = [];
  if (clamped > 0) {
    boundaries.push({value: 0, label: '0%', color: fill});
  }
  boundaries.push({
    value: clamped,
    label: clamped === 0 ? '0%・現在' : clamped === 100 ? '現在・100%' : '現在',
    color: DAM_GAUGE_TRACK_COLOR,
  });
  if (clamped < 100) {
    boundaries.push({value: 100, label: '100%', color: DAM_GAUGE_TRACK_COLOR});
  }
  return {
    min: 0,
    max: 100,
    baseColor: fill,
    boundaries,
    current: rate,
    currentLabel: `貯水率 ${rate}%`,
  };
}

// 📐 パネルから落としてよい項目（ヒーロー・ダム名・貯水率・
// 観測時刻は落とさない）
const DAM_DROPPABLE = (i: ReportPanelItem): boolean =>
  i.label === '全流入量' || i.label === '貯水位' || i.label === '河川';

// 📋 ダム諸量レポートのパネル項目
export function damPanelItems(e: DamEvent): ReportPanelItem[] {
  const spec = damGaugeSpec(e);
  let items = buildDamPanelItems(e, spec);
  // 📐 ゲージを入れると（落とせる項目を落としても）概観図へ
  // あふれる場合は、文字だけのパネルへ倒す（河川ゲージと
  // 同じ作法）。それでもあふれる場合は落とす
  if (
    spec &&
    fittedPanelBottom(dropPanelItemsToFit(items, DAM_DROPPABLE)) > OVERVIEW_Y
  ) {
    items = buildDamPanelItems(e, null);
  }
  return dropPanelItemsToFit(items, DAM_DROPPABLE);
}

function buildDamPanelItems(
  e: DamEvent,
  spec: PanelGaugeSpec | null,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [
    {
      label: '放流状態',
      sub: 'Discharge',
      values: [e.discharging ? '放流中' : '放流なし'],
      kind: 'grade',
      color: damStateColor(e),
    },
    {
      label: 'ダム名',
      sub: 'Dam',
      values: [e.name],
      kind: 'epicenter',
    },
  ];
  if (e.riverName) {
    items.push({
      label: '河川',
      sub: 'River',
      values: [e.riverName],
      kind: 'epicenter',
      note:
        e.systemName && e.systemName !== e.riverName
          ? `${e.systemName}`
          : undefined,
    });
  }
  // 📏 貯水率: ゲージが出せる場合は文字の代わりにゲージを置く
  // （数値はゲージの現在値ラベル「貯水率 N%」に残る）。欠測で
  // ゲージが出せない場合は文字（欠測）で示す
  if (spec) {
    items.push({
      label: '貯水率',
      sub: 'Storage Rate',
      values: [],
      kind: 'gauge',
      gauge: spec,
    });
  } else {
    items.push({
      label: '貯水率',
      sub: 'Storage Rate',
      values: [numLabel(e.storageRate, '%')],
      kind: 'value',
    });
  }
  items.push(
    {
      label: '貯水位',
      sub: 'Storage Level',
      values: [numLabel(e.storageLevel, 'm')],
      kind: 'value',
    },
    {
      label: '全流入量',
      sub: 'Inflow',
      values: [numLabel(e.inflow, 'm³/s')],
      kind: 'value',
    },
    {
      label: '全放流量',
      sub: 'Outflow',
      values: [numLabel(e.outflow, 'm³/s')],
      kind: 'value',
    },
    {
      label: '観測時刻',
      sub: 'Observed',
      values: dateValues(e.observedAt),
      kind: 'date',
    },
  );
  return items;
}

/**
 * 🏞️ ダム諸量レポート形式マップの PNG を生成する。
 * 対象河川がマスターに無ければ null。
 */
export async function buildDamMapPng(
  e: DamEvent,
  master: RiversMaster | null,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  const resolved = resolveRiverLinesForSystem(
    e.systemName,
    e.riverName,
    master,
  );
  if (resolved.length === 0) return null;
  const anchors = riverAnchors(resolved);
  if (anchors.length === 0) return null;
  const color = damStateColor(e);
  // 📍 ダムマーカーは座標がある場合だけ（現行の上流では常に
  // 座標が無いため通常は出ない。将来の座標つきマスタ向け）
  const points: MapPoint[] =
    isValidCoord(e.lat, e.lon) && !(e.lat === 0 && e.lon === 0)
      ? [
          {
            name: e.name,
            lat: e.lat as number,
            lon: e.lon as number,
            rank: 100,
            radius: 11,
            color,
            markerLabel: '',
            darkLabel: false,
          },
        ]
      : [];
  const items = damPanelItems(e);
  return assembleReportMap({
    titleMain: 'ダム諸量',
    titleSub: 'Dam Observation',
    issueTime: e.observedAt,
    points,
    hypo: null,
    viewCoords: anchors,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 国土交通省 川の防災情報｜ATLAS 編集電文',
    labelMode: 'plan',
    underlayFor: riverLineUnderlay(resolved, color),
    overviewLines: riverOverviewLines(resolved, color),
    now: opts.now,
  });
}
