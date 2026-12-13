// ==========================================
// 🌊 潮位観測情報レポート形式マップ（1280×720）
// ==========================================
// 📌 観測点のマーカーと、基準潮位との位置づけをヒーローに
// したレポート形式マップ。座標はイベント自身が持つため
// （ハブの潮位観測点マスター tide-stations と同じ出典）、
// マスター引きは不要で、座標が引けない観測点は地図を付け
// ない（Embed のみ）。
// 📏 潮位は基準潮位（警報級・特別警報級）の階段つきゲージ
// で示す（河川マップの水位ゲージと同じ共有エンジン）。
// 基準潮位はハブが持つ区域の公式値であり、Bot 側で作った
// 閾値ではない。基準が無い区域（ゲージが出せない場合）は
// 文字のパネルに倒す。
import {tideColor, tideStateLabel} from '../../domain/presentation/tide.js';
import {isoToJstLabel} from '../../domain/presentation/common.js';
import type {TideEvent} from '../../domain/types.js';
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
import {colorHex} from './river-map.js';

// 🎨 状態の色（Embed の tideColor と同じ段階）
export function tideStateColor(e: Pick<TideEvent, 'standardState'>): string {
  return colorHex(tideColor(e));
}

/**
 * 📏 潮位ゲージの指定を作る（純粋関数）。基準潮位が1つ以上
 * 設定されている場合だけゲージを出し、それ以外（区域に
 * 基準が無い・現在値が非有限）は null を返し、呼び出し側は
 * 文字のパネルに倒す（河川ゲージと同じ作法）。
 * 📐 スケールは最低の基準潮位の下から最高の基準潮位の上
 * まで、両端に基準潮位の幅の 25% の余白を取る。基準潮位が
 * 1つだけ（幅 0）の場合は、その値の 10%（下限 10cm）を
 * 余白にする。現在値がスケール外でも指定は実値のまま返し、
 * クランプと三角の印は描画側が担う（値を偽らない）。
 * 📌 警報級と特別警報級が同値の場合は1つの境界へ寄せ、
 * ラベルは名称を「・」で併記し、帯の色は深刻度の高い側を
 * 採る（河川ゲージの同値の寄せと同じ作法）。
 */
export function tideGaugeSpec(
  e: Pick<TideEvent, 'levelCm' | 'standardLevel4Cm' | 'standardLevel5Cm'>,
): PanelGaugeSpec | null {
  if (!Number.isFinite(e.levelCm)) return null;
  const byValue = new Map<number, {names: string[]; color: string}>();
  const steps: {value: number | null; name: string; color: string}[] = [
    {value: e.standardLevel4Cm, name: '警報級', color: '#d32f2f'},
    {value: e.standardLevel5Cm, name: '特別警報級', color: '#8e24aa'},
  ];
  for (const step of steps) {
    if (
      step.value === null ||
      step.value === undefined ||
      !Number.isFinite(step.value)
    )
      continue;
    const cur = byValue.get(step.value);
    if (cur) {
      cur.names.push(step.name);
      cur.color = step.color;
    } else {
      byValue.set(step.value, {names: [step.name], color: step.color});
    }
  }
  if (byValue.size === 0) return null;
  const values = [...byValue.keys()].sort((a, b) => a - b);
  const lo = Math.min(values[0], e.levelCm);
  const hi = Math.max(values[values.length - 1], e.levelCm);
  const span = hi - lo;
  const pad = span > 0 ? span * 0.25 : Math.max(10, Math.abs(hi) * 0.1);
  const boundaries: PanelGaugeBoundary[] = values.map(v => {
    const g = byValue.get(v)!;
    return {value: v, label: `${g.names.join('・')} ${v}cm`, color: g.color};
  });
  return {
    min: lo - pad,
    max: hi + pad,
    baseColor: '#42a5f5',
    boundaries,
    current: e.levelCm,
    currentLabel: `現在 ${e.levelCm}cm`,
  };
}

// 📐 パネルから落としてよい項目（状態・観測点・潮位・観測
// 時刻は落とさない）
const TIDE_DROPPABLE = (i: ReportPanelItem): boolean =>
  i.label === '潮位偏差' || i.label === '本日の最大潮位';

// 📋 潮位レポートのパネル項目
export function tidePanelItems(e: TideEvent): ReportPanelItem[] {
  const spec = tideGaugeSpec(e);
  let items = buildTidePanelItems(e, spec);
  // 📐 ゲージを入れると（落とせる項目を落としても）概観図へ
  // あふれる場合は、文字だけのパネルへ倒す（ダム・河川ゲージ
  // と同じ作法）。それでもあふれる場合は落とす
  if (
    spec &&
    fittedPanelBottom(dropPanelItemsToFit(items, TIDE_DROPPABLE)) > OVERVIEW_Y
  ) {
    items = buildTidePanelItems(e, null);
  }
  return dropPanelItemsToFit(items, TIDE_DROPPABLE);
}

function buildTidePanelItems(
  e: TideEvent,
  spec: PanelGaugeSpec | null,
): ReportPanelItem[] {
  const items: ReportPanelItem[] = [
    {
      label: '状態',
      sub: 'State',
      values: [tideStateLabel(e.standardState)],
      kind: 'grade',
      color: tideStateColor(e),
    },
    {
      label: '観測点',
      sub: 'Station',
      values: [e.stationName],
      kind: 'epicenter',
      note: e.cityName || undefined,
    },
  ];
  // 📏 潮位: ゲージが出せる場合は文字の代わりにゲージを置く
  // （数値はゲージの現在値ラベル「現在 Ncm」に残る）。出せ
  // ない場合は文字で示す
  if (spec) {
    items.push({
      label: '潮位',
      sub: 'Tide Level',
      values: [],
      kind: 'gauge',
      gauge: spec,
    });
  } else {
    items.push({
      label: '現在潮位',
      sub: 'Tide Level',
      values: [`${e.levelCm}cm`],
      kind: 'value',
    });
  }
  items.push(
    {
      label: '潮位偏差',
      sub: 'Departure',
      values: [
        `${e.departureCm > 0 ? `+${e.departureCm}` : `${e.departureCm}`}cm`,
      ],
      kind: 'value',
    },
    {
      label: '本日の最大潮位',
      sub: 'Daily Max',
      values: [`${e.maxLevelCm}cm`],
      kind: 'value',
    },
    {
      label: '観測時刻',
      sub: 'Observed',
      values: dateValues(isoToJstLabel(e.observedAt)),
      kind: 'date',
    },
  );
  return items;
}

/**
 * 🌊 潮位観測情報レポート形式マップの PNG を生成する。
 * 観測点の座標が引けない場合は null（Embed のみ）。
 */
export async function buildTideMapPng(
  e: TideEvent,
  opts: {now?: Date} = {},
): Promise<Buffer | null> {
  if (!isValidCoord(e.lat, e.lon) || (e.lat === 0 && e.lon === 0)) return null;
  const color = tideStateColor(e);
  const points: MapPoint[] = [
    {
      name: e.stationName,
      lat: e.lat,
      lon: e.lon,
      rank: 100,
      radius: 11,
      color,
      markerLabel: '',
      darkLabel: false,
    },
  ];
  const items = tidePanelItems(e);
  return assembleReportMap({
    titleMain: '潮位観測情報',
    titleSub: 'Tide Observation',
    issueTime: isoToJstLabel(e.observedAt),
    points,
    hypo: null,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: '地図: 国土地理院 / 出典: 気象庁 潮位観測情報｜ATLAS 編集電文',
    labelMode: 'plan',
    // 🌋 沿岸の図のため海溝線（PB2002 由来）を重ねる
    trenches: true,
    now: opts.now,
  });
}
