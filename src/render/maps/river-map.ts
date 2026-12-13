// ==========================================
// 🏞️ 河川情報レポート形式マップ（1280×720）
// ==========================================
// 📌 観測所が属する河川を河川マスター（ATLAS /v1/master/rivers）
// で引き、状態の色でなぞって強調する。洪水予報と同じ土台。
// 📍 観測所マーカーはイベントに座標がある場合だけ置く。ただし
// 川の防災情報の JSON（rvrlist / rsyslist）は座標フィールドを
// 一切持たないため、現行の上流では座標は常に無く、マーカーは
// 出ない（ハブ側で確認済み。マスタが座標を持つようになれば
// そのまま有効になる）。地図のアンカーは河川線そのもの。
// 📌 河川がマスターに無い場合は null（Embed のみ）。河川名の
// 推測や近似はしない。
import { riverColor } from "../../domain/presentation/river.js";
import type { RiverEvent } from "../../domain/types.js";
import {
  assembleReportMap,
  dropPanelItemsToFit,
  isValidCoord,
  OVERVIEW_Y,
  fittedPanelBottom,
  panelLayout,
  panelYsFor,
  type MapPoint,
  type PanelGaugeSpec,
  type ReportPanelItem,
} from "./core.js";
import {
  resolveRiverLinesForSystem,
  riverAnchors,
  riverLineUnderlay,
  riverOverviewLines,
  type RiversMaster,
} from "./flood-map.js";
import { rainfallGaugeSpec } from "./rainfall-gauge.js";

// 📌 Embed の色（数値）を地図用の #rrggbb へ
export function colorHex(n: number): string {
  return `#${n.toString(16).padStart(6, "0")}`;
}

// 🌊 現在値の表記（水位は m、雨量は mm、欠測はその旨）
export function riverValueLabel(e: Pick<RiverEvent, "metric" | "value">): string {
  if (e.value === null || e.value === undefined) return "欠測";
  return e.metric === "rain" ? `${e.value}mm` : `${e.value}m`;
}

/**
 * 📏 基準水位の階段を現在値の位置つきで1文字列にする（純粋
 * 関数）。設定のある基準水位を値の昇順に並べ、現在値をその
 * 大きさの位置へ差し込む（例: 「待機 1m / 注意 2m / 現在
 * 3.42m / 危険 4m」）。現在値が欠測なら階段だけを返す。
 * 基準水位が1つも設定されていなければ空文字列。
 */
export function riverThresholdLadder(e: Pick<RiverEvent, "thresholds" | "value">): string {
  const t = e.thresholds ?? { standby: null, caution: null, refuge: null, danger: null, flood: null };
  const steps: { label: string; value: number }[] = [];
  if (t.standby !== null) steps.push({ label: "待機", value: t.standby });
  if (t.caution !== null) steps.push({ label: "注意", value: t.caution });
  if (t.refuge !== null) steps.push({ label: "避難判断", value: t.refuge });
  if (t.danger !== null) steps.push({ label: "危険", value: t.danger });
  if (t.flood !== null) steps.push({ label: "発生", value: t.flood });
  if (steps.length === 0) return "";
  steps.sort((a, b) => a.value - b.value);
  const parts = steps.map((s) => `${s.label} ${s.value}m`);
  const current = e.value;
  if (current !== null && current !== undefined) {
    const at = steps.findIndex((s) => current < s.value);
    parts.splice(at < 0 ? parts.length : at, 0, `現在 ${current}m`);
  }
  return parts.join(" / ");
}

// 📏 基準水位の段階（名称と、その水位帯に入ったときの深刻度。
// riverColor の canon と対応する）
const THRESHOLD_STEPS = [
  { key: "standby", name: "待機", severity: 1 },
  { key: "caution", name: "注意", severity: 2 },
  { key: "refuge", name: "避難判断", severity: 3 },
  { key: "danger", name: "危険", severity: 4 },
  { key: "flood", name: "発生", severity: 5 },
] as const;

/**
 * 📏 水位ゲージの指定を作る（純粋関数）。ゲージを出せるのは
 * 水位観測所で現在値があり（欠測でない）、基準水位が1つ以上
 * 設定されている場合だけ。それ以外（雨量観測所・欠測・基準
 * 水位なし）は null を返し、呼び出し側は文字の階段に
 * 倒す。
 * 📐 スケールは最低の基準水位の下から最高の基準水位の上まで、
 * 両端に基準水位の幅の 25% の余白を取る。基準水位が1つだけ
 * （幅 0）の場合は、その値の 10%（下限 0.5m）を余白にする。
 * 現在値がスケール外でも指定は実値のまま返し、クランプと
 * 三角の印は描画側（core の gaugeMarkerY）が担う。
 * 📌 同じ値の基準水位が複数ある場合は1つの境界へ寄せ、帯の色
 * は深刻度の高い側、ラベルは名称を「・」で併記する。
 */
export function riverGaugeSpec(
  e: Pick<RiverEvent, "metric" | "value" | "stateSeverity" | "thresholds">,
): PanelGaugeSpec | null {
  if (e.metric !== "level") return null;
  if (e.value === null || e.value === undefined) return null;
  if (e.stateSeverity < 0) return null;
  const t = e.thresholds;
  if (!t) return null;
  const byValue = new Map<number, { names: string[]; severity: number }>();
  for (const step of THRESHOLD_STEPS) {
    const v = t[step.key];
    if (v === null || v === undefined) continue;
    const cur = byValue.get(v);
    if (cur) {
      cur.names.push(step.name);
      cur.severity = Math.max(cur.severity, step.severity);
    } else {
      byValue.set(v, { names: [step.name], severity: step.severity });
    }
  }
  if (byValue.size === 0) return null;
  const values = [...byValue.keys()].sort((a, b) => a - b);
  const lo = values[0];
  const hi = values[values.length - 1];
  const span = hi - lo;
  const pad = span > 0 ? span * 0.25 : Math.max(0.5, Math.abs(hi) * 0.1);
  return {
    min: lo - pad,
    max: hi + pad,
    baseColor: colorHex(riverColor(0)),
    boundaries: values.map((v) => {
      const g = byValue.get(v)!;
      return { value: v, label: `${g.names.join("・")} ${v}m`, color: colorHex(riverColor(g.severity)) };
    }),
    current: e.value,
    currentLabel: `現在 ${e.value}m`,
  };
}

// 📋 河川情報レポートのパネル項目
export function riverPanelItems(e: RiverEvent): ReportPanelItem[] {
  const spec = riverGaugeSpec(e);
  // 🌧️ 雨量観測所は基準雨量を持たない（thresholds は水位
  // 専用）ため、時間雨量を絶対スケールのゲージで示す
  const rainSpec = e.metric === "rain" ? rainfallGaugeSpec(e.value) : null;
  let items = buildRiverPanelItems(e, spec, rainSpec);
  // 📐 ゲージを入れると概観図へあふれる場合は、文字の階段へ
  // 倒す（階段の方が行数次第で低く収まることがある）。それ
  // でもあふれる場合は階段ごと落とす安全弁が働く
  if (spec && fittedPanelBottom(items) > OVERVIEW_Y) {
    items = buildRiverPanelItems(e, null, rainSpec);
  }
  // 📐 雨量ゲージも同様に、あふれる場合はゲージを落として
  // 通常表示（現在値・10分雨量の文字）に戻す
  if (rainSpec && fittedPanelBottom(items) > OVERVIEW_Y) {
    items = buildRiverPanelItems(e, spec, null);
  }
  // 📐 あふれる場合は基準水位を落とす（ヒーロー・状態・観測所・
  // 観測時刻は落とさない）
  return dropPanelItemsToFit(items, (i) => i.label === "基準水位");
}

function buildRiverPanelItems(
  e: RiverEvent,
  spec: PanelGaugeSpec | null,
  rainSpec: PanelGaugeSpec | null = null,
): ReportPanelItem[] {
  const color = colorHex(riverColor(e.stateSeverity));
  const items: ReportPanelItem[] = [
    {
      label: e.metric === "rain" ? "時間雨量" : "現在水位",
      sub: e.metric === "rain" ? "Rainfall" : "Water Level",
      values: [riverValueLabel(e)],
      kind: "big",
      color,
    },
  ];
  // 📌 雨量観測所の状態は平常／欠測のみで、ゲージが出る
  // （＝欠測でない）場合は常に平常のため、ゲージ表示時の
  // 平常は項目を省いて枠を空ける。平常以外の状態文字列が
  // あれば残し、あふれる場合はゲージ側が譲る
  const omitState = e.metric === "rain" && rainSpec !== null && e.levelState === "平常";
  if (!omitState) {
    items.push({
      label: "状態",
      sub: "State",
      values: [e.levelState],
      kind: "value",
    });
  }
  items.push(
    {
      label: "観測所",
      sub: "Station",
      values: [e.stationName],
      kind: "epicenter",
      // 📌 河川・水系は観測所の注記に寄せる（パネルの枠に
      // 基準水位の階段まで収めるため）
      note: e.riverName
        ? e.systemName && e.systemName !== e.riverName
          ? `${e.riverName}（${e.systemName}）`
          : e.riverName
        : undefined,
    },
  );
  if (e.metric === "level") {
    if (spec) {
      // 📏 ゲージが出せる場合は文字の階段の代わりにゲージを
      // 置く（基準水位の数値はゲージの境界ラベルに残る）
      items.push({
        label: "基準水位",
        sub: "Thresholds",
        values: [],
        kind: "gauge",
        gauge: spec,
      });
    } else {
      const ladder = riverThresholdLadder(e);
      if (ladder) {
        items.push({
          label: "基準水位",
          sub: "Thresholds",
          values: [ladder],
          kind: "epicenter",
          // 📐 階段は安全側の情報（危険・発生の基準水位）まで
          // 欠かさず見せるため3行まで許す。収まらなければ
          // dropPanelItemsToFit が階段ごと落とす
          maxLines: 3,
        });
      }
    }
  } else {
    // 🌧️ 雨量観測所: 時間雨量のゲージ（絶対スケール。基準
    // 雨量はデータに無いため目安線 50/80/100mm で示す）を
    // 出し、10分雨量の数値も併記する
    if (rainSpec) {
      items.push({
        label: "雨量",
        sub: "Rainfall",
        values: [],
        kind: "gauge",
        gauge: rainSpec,
      });
    }
    if (e.rain10m !== null && e.rain10m !== undefined) {
      items.push({
        label: "10分雨量",
        sub: "Rain 10min",
        values: [`${e.rain10m}mm`],
        kind: "value",
      });
    }
  }
  items.push({
    label: "観測時刻",
    sub: "Observed",
    // 📐 日時は1行に寄せる（基準水位の階段を3行まで見せる
    // ための枠のやりくり。2行に分けると階段が収まらず、
    // dropPanelItemsToFit に落とされてしまう）
    values: [e.observedAt],
    kind: "date",
  });
  return items;
}

/**
 * 🏞️ 河川情報レポート形式マップの PNG を生成する。
 * 対象河川がマスターに無ければ null。
 */
export async function buildRiverMapPng(
  e: RiverEvent,
  master: RiversMaster | null,
  opts: { now?: Date } = {},
): Promise<Buffer | null> {
  const resolved = resolveRiverLinesForSystem(e.systemName, e.riverName, master);
  if (resolved.length === 0) return null;
  const anchors = riverAnchors(resolved);
  if (anchors.length === 0) return null;
  const color = colorHex(riverColor(e.stateSeverity));
  // 📍 観測所マーカーは座標がある場合だけ（現行の上流では常に
  // 座標が無いため通常は出ない。将来の座標つきマスタ向け）
  const points: MapPoint[] =
    isValidCoord(e.lat, e.lon) && !(e.lat === 0 && e.lon === 0)
      ? [
          {
            name: e.stationName,
            lat: e.lat as number,
            lon: e.lon as number,
            rank: 100,
            radius: 11,
            color,
            markerLabel: "",
            darkLabel: false,
          },
        ]
      : [];
  const items = riverPanelItems(e);
  return assembleReportMap({
    titleMain: "河川情報",
    titleSub: "River Observation",
    issueTime: e.observedAt,
    points,
    hypo: null,
    viewCoords: anchors,
    panelItems: items,
    panelYs: panelYsFor(items),
    credit: "地図: 国土地理院 / 出典: 国土交通省 川の防災情報｜ATLAS 編集電文",
    labelMode: "plan",
    underlayFor: riverLineUnderlay(resolved, color),
    overviewLines: riverOverviewLines(resolved, color),
    now: opts.now,
  });
}
