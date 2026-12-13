// ==========================================
// 🚗 交通量異常レポート形式マップ（1280×720）
// ==========================================
// 📌 観測点のマーカーと、平常交通量との比較（ゲージ）を
// ヒーローにしたレポート形式マップ。座標はイベント自身が
// 持つため（交通量API の観測点座標）、マスター引きは不要で、
// 座標が引けない観測点は地図を付けない（Embed のみ）。
// 📏 交通量は平常値を境界にしたゲージで示す（潮位・河川と
// 同じ共有エンジン）。平常値が引けない場合は文字のパネルに
// 倒す。
// 📌 文言の規律は Embed と同じ: 地図でも原因は断定せず、
// 「交通量の異常な落ち込み」の事実だけを示す。
import {
  trafficAnomalyColor,
  trafficAnomalyDirectionLabel,
} from '../../domain/presentation/traffic-anomaly.js';
import {isoToJstLabel} from '../../domain/presentation/common.js';
import type {TrafficAnomalyEvent} from '../../domain/types.js';
import {
  assembleReportMap,
  dateValues,
  dropPanelItemsToFit,
  isValidCoord,
  panelYsFor,
  type MapPoint,
  type PanelGaugeSpec,
  type ReportPanelItem,
} from './core.js';
import {
  municipalityNameAt,
  type MunicipalityPolygonsMaster,
} from './municipality-polygons.js';
import {colorHex} from './river-map.js';

// 🎨 状態の色（Embed の trafficAnomalyColor と同じ段階）
export function trafficAnomalyStateColor(
  e: Pick<TrafficAnomalyEvent, 'released'>,
): string {
  return colorHex(trafficAnomalyColor(e));
}

// 🔢 ゲージ用の交通量表記（台。整数でない場合は小数第1位）
function gaugeVolumeLabel(v: number): string {
  return `${Number.isInteger(v) ? v : v.toFixed(1)}台`;
}

/**
 * 📏 交通量ゲージの指定を作る（純粋関数）。平常値が正の
 * 有限値で観測値が有限の場合だけゲージを出し、それ以外は
 * null を返し、呼び出し側は文字のパネルに倒す（潮位ゲージ
 * と同じ作法）。
 * 📐 スケールは 0 から平常値の 25% 上まで（観測値がそれを
 * 超える場合は観測値の 10% 上まで）。境界は平常値の1本で、
 * 境界より下の帯（落ち込みの側）を橙、上の帯（平常の側）を
 * 緑にする。現在値がスケール外でも指定は実値のまま返し、
 * クランプと三角の印は描画側が担う（値を偽らない）。
 */
export function trafficAnomalyGaugeSpec(
  e: Pick<TrafficAnomalyEvent, 'observedVolume' | 'typicalVolume'>,
): PanelGaugeSpec | null {
  if (!Number.isFinite(e.observedVolume)) return null;
  if (!Number.isFinite(e.typicalVolume) || e.typicalVolume <= 0) return null;
  const max = Math.max(e.typicalVolume * 1.25, e.observedVolume * 1.1);
  return {
    min: 0,
    max,
    baseColor: '#ef6c00',
    boundaries: [
      {
        value: e.typicalVolume,
        label: `平常 ${gaugeVolumeLabel(e.typicalVolume)}`,
        color: '#43a047',
      },
    ],
    current: e.observedVolume,
    currentLabel: `現在 ${gaugeVolumeLabel(e.observedVolume)}`,
  };
}

// 📋 交通量異常レポートのパネル項目
// 📌 resolvedMunicipality は、ペイロードの municipality が無い
// 場合に地図側が市区町村ポリゴンから逆引きした所在地。ペイ
// ロードの値があればそちらを正とする
export function trafficAnomalyPanelItems(
  e: TrafficAnomalyEvent,
  resolvedMunicipality?: string | null,
): ReportPanelItem[] {
  const spec = trafficAnomalyGaugeSpec(e);
  const municipality = e.municipality ?? resolvedMunicipality ?? null;
  const items: ReportPanelItem[] = [
    {
      // 📌 状態の値は区分バンド（固定幅）に入る長さに留める。
      // 完全な文言（交通量の異常な落ち込み）は Embed 側に出す
      label: '状態',
      sub: 'State',
      values: [e.released ? '解消' : '異常な落ち込み'],
      kind: 'grade',
      color: trafficAnomalyStateColor(e),
    },
    {
      label: '観測点',
      sub: 'Point',
      values: [
        e.roadName
          ? `${e.roadName} 観測点 ${e.pointId}`
          : `観測点 ${e.pointId}`,
      ],
      kind: 'epicenter',
      note: municipality ?? `${trafficAnomalyDirectionLabel(e.direction)}方向`,
    },
  ];
  // 📏 交通量: ゲージが出せる場合は文字の代わりにゲージを
  // 置く（数値はゲージの現在値ラベルに残る）。出せない
  // 場合は文字で示す
  if (spec) {
    items.push({
      label: '交通量',
      sub: 'Volume',
      values: [],
      kind: 'gauge',
      gauge: spec,
    });
  } else {
    items.push({
      label: '観測交通量',
      sub: 'Volume',
      values: [
        `${gaugeVolumeLabel(e.observedVolume)} / 平常 ${gaugeVolumeLabel(e.typicalVolume)}`,
      ],
      kind: 'value',
    });
  }
  items.push(
    {
      label: '継続',
      sub: 'Duration',
      values: [`${e.streakSlots * 5}分`],
      kind: 'value',
    },
    {
      label: '観測時刻',
      sub: 'Observed',
      values: dateValues(isoToJstLabel(e.observedAt)),
      kind: 'date',
    },
  );
  return dropPanelItemsToFit(items, () => false);
}

/**
 * 🚗 交通量異常レポート形式マップの PNG を生成する。
 * 観測点の座標が引けない場合は null（Embed のみ）。
 * 📌 所在地市町村: ペイロード（ハブの観測点マスター整備後に
 * 入る想定の municipality）が無ければ、Bot が既に取得している
 * 市区町村ポリゴンマスターで座標から逆引きして併記する。
 * 道路名は Bot 側のどのマスターにも無いため引かない（ペイ
 * ロードに値が入るまでは観測点コードだけの表示になる部分が
 * 残る。DESIGN.md）。
 */
export async function buildTrafficAnomalyMapPng(
  e: TrafficAnomalyEvent,
  opts: {now?: Date} = {},
  polygons: MunicipalityPolygonsMaster['municipalities'] | null = null,
): Promise<Buffer | null> {
  if (!isValidCoord(e.lat, e.lon) || (e.lat === 0 && e.lon === 0)) return null;
  const color = trafficAnomalyStateColor(e);
  const municipality =
    e.municipality ?? municipalityNameAt(polygons, e.lat, e.lon);
  const points: MapPoint[] = [
    {
      name: e.roadName
        ? `${e.roadName} 観測点 ${e.pointId}`
        : municipality
          ? `${municipality} 観測点 ${e.pointId}`
          : `観測点 ${e.pointId}`,
      lat: e.lat,
      lon: e.lon,
      rank: 100,
      radius: 11,
      color,
      markerLabel: '',
      darkLabel: false,
    },
  ];
  const items = trafficAnomalyPanelItems(e, municipality);
  return assembleReportMap({
    titleMain: '交通量異常',
    titleSub: 'Traffic Anomaly',
    issueTime: isoToJstLabel(e.observedAt),
    points,
    hypo: null,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit:
      '地図: 国土地理院 / 国土交通省API機能による交通量（参考値）を加工して作成｜ATLAS 編集電文',
    labelMode: 'plan',
    now: opts.now,
  });
}
