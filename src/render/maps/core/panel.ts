// ==========================================
// 🗾 レポート形式マップ描画エンジン: 右パネル（項目・ゲージ・ラダー・配置）
// ==========================================
// 📌 公開名は src/render/maps/core.ts のバレルが再 export する。
import type {SKRSContext2D} from '@napi-rs/canvas';
import {
  H,
  PANEL_X,
  PANEL_W,
  OVERVIEW_Y,
  FONT,
  ACCENT,
  PANEL_BG,
  PANEL_SUB_COLOR,
} from './constants.js';
import {type PlacedPointLabel, LABEL_FONT} from './labels.js';
import {createCanvas} from '@napi-rs/canvas';

// ------------------------------------------
// 📍 描画点とパネル項目
// ------------------------------------------
export interface MapPoint {
  // 📝 点の名称
  name: string;
  // 📍 緯度
  lat: number;
  // 📍 経度
  lon: number;
  // 📌 優先度（大きいほど後に描き、ラベルを取りやすい）
  rank: number;
  // 📌 マーカーの半径（px）
  radius: number;
  // 📌 マーカーの塗り色
  color: string;
  // 📝 マーカー内に描く文字列
  markerLabel: string;
  // 📌 マーカー内文字を暗色にするか（明るい色のマーカー用）
  darkLabel: boolean;
  // 📝 マーカーの脇に添えるラベル（任意。予想高さ・到達予想時刻
  // など、マーカー内に入り切らない詳細を、その点の近くへ通常の
  // ラベル配置規則（マーカーを覆わない・座標は動かさない）で
  // 添える。未指定の点は最上位の点の名前だけが付く）
  labelText?: string;
  // 🚫 脇ラベルが重ならずに置けない場合は落とす（任意。津波の
  // 詳細ラベル用。密集時に重ね描き・欠け描きをしない）
  labelDropIfBlocked?: boolean;
}

// 📏 水位ゲージの境界（基準水位1件分）。この境界より上の帯は、
// その水位帯に入ったときの状態色で塗る
export interface PanelGaugeBoundary {
  // 📌 境界の値（スケール座標）
  value: number;
  // 📝 境界のラベル（名称＋数値。例: 「危険 4m」）
  label: string;
  // 🎨 この境界より上の帯の色
  color: string;
}

// 📏 ゲージの副マーカー（任意）。現在値とは別の実測値（例:
// 津波の観測最大値）を破線で示す。主マーカーの見た目・配置
// には影響しない
export interface PanelGaugeMarker {
  // 📌 値（スケール座標）
  value: number;
  // 📝 ラベル（例: 「観測 0.5m」）
  label: string;
  // 🎨 線とラベルの色（任意。既定は水色）
  color?: string;
}

// 📏 水位ゲージの指定（パネル項目 kind="gauge" が持つ）。
// スケールは [min, max] で、境界列の外側（最低の基準水位より下・
// 最高の基準水位より上）まで余白を持たせた範囲をビルダー側が
// 決める。現在値がスケール外なら描画時に端へクランプし、
// 端に三角の印を付ける（値を偽らないため、ラベルは実値を出す）
export interface PanelGaugeSpec {
  // 📌 スケール下限
  min: number;
  // 📌 スケール上限
  max: number;
  // 🎨 最下の境界より下の帯の色（平常の状態色）
  baseColor: string;
  // 📌 境界列（値の昇順）
  boundaries: PanelGaugeBoundary[];
  // 📌 現在値
  current: number;
  // 📝 現在値のラベル（例: 「現在 3.42m」）
  currentLabel: string;
  // 📏 副マーカー列（任意。観測値など主値以外の実測）
  markers?: PanelGaugeMarker[];
  // 📐 本体を低くする（任意。2本のスケールを1パネルに収める
  // 種別向け。未指定は通常の高さ）
  compact?: boolean;
}

// 🪜 レベルラダーの段（1件分）。色は種別側の正典（火山の
// 噴火警戒レベル色・避難情報の警戒レベル公式色など）から渡す
export interface PanelLadderStep {
  // 📝 段のラベル（例: 「レベル5 避難」）
  label: string;
  // 🎨 段の色（現在段の塗りと、非現在段の左帯・強調ラベルに使う）
  color: string;
  // 📌 明るい色の段で現在段の文字を暗色にするか（黄色など）
  darkText?: boolean;
  // 📌 公式スキームで強調される段か（避難情報のレベル4・5）。
  // 非現在でもラベルを段の色で出す（色そのものが公式の強調）
  emphasized?: boolean;
  // 📌 強調ラベルの色の上書き（段色が暗く、暗地では読めない
  // 場合に明色を指定する。例: 避難レベル5の黒）
  labelColor?: string;
}

// 🪜 レベルラダーの指定（パネル項目 kind="ladder" が持つ）。
// steps は昇順（先頭が最下位のレベル）。描画は最上位を一番上に
// 置く階段として出す。currentIndex は steps への添字
export interface PanelLadderSpec {
  // 📌 段列（レベルの昇順）
  steps: PanelLadderStep[];
  // 📌 現在の段の添字（steps の範囲内）
  currentIndex: number;
}

export interface ReportPanelItem {
  // 📝 項目名（日本語）
  label: string;
  // 📝 項目名（英語サブ）
  sub: string;
  // 📝 値（複数行になる場合は複数要素）
  values: string[];
  // 📌 項目の種別
  kind: 'big' | 'date' | 'epicenter' | 'grade' | 'value' | 'gauge' | 'ladder';
  // 📝 補足（任意）
  note?: string;
  // 📌 区分バンドの色（grade のみ）
  color?: string;
  // 📐 折り返しの最大行数（epicenter のみ。既定 2）
  maxLines?: number;
  // 📐 注記の折り返しの最大行数（epicenter / value。既定 3）
  noteMaxLines?: number;
  // 📏 水位ゲージの指定（gauge のみ）
  gauge?: PanelGaugeSpec;
  // 🪜 レベルラダーの指定（ladder のみ）
  ladder?: PanelLadderSpec;
}

// 🕐 日時文字列をパネルの日付項目用に [日付, 時刻] へ分ける
export function dateValues(s: string): string[] {
  const m = /^(\d{4}\/\d{2}\/\d{2})[ ](\d{2}:\d{2})(?::\d{2})?$/.exec(s ?? '');
  if (m) return [m[1], m[2]];
  return [s];
}

// 📝 ラベル矩形を描く（半透明の黒地＋白文字。震源は赤系）
export function drawLabelRect(
  ctx: SKRSContext2D,
  label: PlacedPointLabel,
  ox: number,
  oy: number,
): void {
  const {rect} = label;
  ctx.fillStyle = 'rgba(4,10,16,0.78)';
  ctx.beginPath();
  ctx.roundRect(ox + rect.x, oy + rect.y, rect.w, rect.h);
  ctx.fill();
  ctx.fillStyle = label.isHypo ? '#ff8a80' : '#ffffff';
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    label.text,
    ox + rect.x + rect.w / 2,
    oy + rect.y + rect.h / 2 + 1,
  );
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

// ------------------------------------------
// 📏 水位ゲージのジオメトリ（項目内の相対座標）
// ------------------------------------------
// 📐 本体は項目見出しの下（+28）から GAUGE_BODY_H の高さで置く。
// 左に境界ラベル（右寄せ）、中央に帯、右に現在値ラベルを並べる
export const GAUGE_BODY_TOP = 28;
// 📐 本体の高さは、近い値の境界と副マーカー（例: 津波の 1m 境界と
// 0.5m 観測）が線同士で密集しないよう広く取る（三陸ケースでは
// 1m 境界と観測 0.5m の破線が約7pxしか離れず、ラベルと合わせて
// 読みにくい）
export const GAUGE_BODY_H = 92;
// 📐 compact 指定時の本体の高さ（台風の2スケール向け）
export const GAUGE_BODY_H_COMPACT = 44;

// 📏 ゲージ本体の高さ（compact 指定で切り替える）
export function gaugeBodyH(spec: PanelGaugeSpec): number {
  return spec.compact ? GAUGE_BODY_H_COMPACT : GAUGE_BODY_H;
}
// 📐 境界ラベルの最小間隔（12px フォントの行高＋余白）
export const GAUGE_LABEL_GAP = 15;
// 📐 境界ラベルの右端（項目左端からの相対 px）。この左側に
// ラベルを右寄せで置く
export const GAUGE_LABEL_RIGHT = 148;
// 📐 帯の左端と幅（項目左端からの相対 px）
export const GAUGE_BAR_X = 160;
export const GAUGE_BAR_W = 30;

/**
 * 📏 値をゲージ本体内の Y へ写す（純粋関数）。スケール外の値は
 * 本体の端へクランプし、clamped に方向（"above" = 上限超え、
 * "below" = 下限未満）を返す。クランプしてもラベルは実値を
 * 出すため、ここでは座標だけを丸める。
 */
export function gaugeMarkerY(
  spec: PanelGaugeSpec,
  value: number,
  bodyTop: number,
): {y: number; clamped: 'above' | 'below' | null} {
  const bodyH = gaugeBodyH(spec);
  const t = (spec.max - value) / (spec.max - spec.min);
  if (t < 0) return {y: bodyTop, clamped: 'above'};
  if (t > 1) return {y: bodyTop + bodyH, clamped: 'below'};
  return {y: bodyTop + t * bodyH, clamped: null};
}

/**
 * 📏 境界ラベルの Y 配置を計画する（純粋関数）。境界の Y
 * （desired、入力順）を、最小間隔 GAUGE_LABEL_GAP を保ちながら
 * [top, bottom] の内側へ寄せる。前方パスで間隔を確保し、
 * 下端からはみ出す場合は後方パスで引き上げる。戻り値は入力と
 * 同じ順序のラベル中心 Y。
 */
export function planGaugeLabelYs(
  desired: number[],
  top: number,
  bottom: number,
): number[] {
  const half = 6;
  const lo = top + half;
  const hi = bottom - half;
  const order = desired.map((y, i) => ({y, i})).sort((a, b) => a.y - b.y);
  const ys = order.map(o => Math.min(hi, Math.max(lo, o.y)));
  for (let i = 1; i < ys.length; i++) {
    ys[i] = Math.max(ys[i], ys[i - 1] + GAUGE_LABEL_GAP);
  }
  if (ys.length > 0 && ys[ys.length - 1] > hi) {
    ys[ys.length - 1] = hi;
    for (let i = ys.length - 2; i >= 0; i--) {
      ys[i] = Math.min(ys[i], ys[i + 1] - GAUGE_LABEL_GAP);
    }
  }
  const result = new Array<number>(desired.length);
  order.forEach((o, k) => {
    result[o.i] = ys[k];
  });
  return result;
}

// ------------------------------------------
// 🪜 レベルラダーのジオメトリ（項目内の相対座標）
// ------------------------------------------
// 📐 本体は項目見出しの下（+28、ゲージと同じ）から置く。
// 段は最上位レベルを一番上に積む（階段として昇る見え方）
export const LADDER_BODY_TOP = 28;
export const LADDER_ROW_H = 15;
export const LADDER_ROW_GAP = 1;

// 📏 ラダー本体の高さ（段数から決まる純粋計算）
export function ladderBodyH(stepCount: number): number {
  if (stepCount <= 0) return 0;
  return stepCount * LADDER_ROW_H + (stepCount - 1) * LADDER_ROW_GAP;
}

// ------------------------------------------
// 📋 右パネルを描く
// ------------------------------------------
// 📏 水位ゲージを描く（パネル項目 kind="gauge" の本体）。
// 帯は下端（baseColor）から境界ごとの状態色で積み、境界には
// 区切り線と目盛り、左に数値ラベル（重なる場合は引き出し線で
// ずらす）、右に現在値のラベルを出す
function drawGauge(
  ctx: SKRSContext2D,
  spec: PanelGaugeSpec,
  x: number,
  y: number,
): void {
  const bodyTop = y + GAUGE_BODY_TOP;
  const bodyH = gaugeBodyH(spec);
  const bodyBottom = bodyTop + bodyH;
  const barX = x + GAUGE_BAR_X;
  // 🎨 帯: [min, 境界1, …, max] の区間を下から順に塗る
  const cuts = [spec.min, ...spec.boundaries.map(b => b.value), spec.max];
  const colors = [spec.baseColor, ...spec.boundaries.map(b => b.color)];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const yTop = gaugeMarkerY(spec, cuts[i + 1], bodyTop).y;
    const yBottom = gaugeMarkerY(spec, cuts[i], bodyTop).y;
    if (yBottom - yTop <= 0) continue;
    ctx.fillStyle = colors[i];
    ctx.fillRect(barX, yTop, GAUGE_BAR_W, yBottom - yTop);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.lineWidth = 1;
  ctx.strokeRect(barX, bodyTop, GAUGE_BAR_W, bodyH);
  // 📏 境界の区切り線と目盛り。ラベルは planGaugeLabelYs で
  // 重ならない位置へ寄せ、ずれた分は引き出し線で結ぶ
  const bounds = spec.boundaries.map(b => ({
    b,
    y: gaugeMarkerY(spec, b.value, bodyTop).y,
  }));
  const labelYs = planGaugeLabelYs(
    bounds.map(d => d.y),
    bodyTop,
    bodyBottom,
  );
  bounds.forEach((d, i) => {
    ctx.strokeStyle = 'rgba(11,15,20,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(barX, d.y);
    ctx.lineTo(barX + GAUGE_BAR_W, d.y);
    ctx.stroke();
    ctx.strokeStyle = d.b.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(barX - 6, d.y);
    ctx.lineTo(barX, d.y);
    ctx.stroke();
    if (Math.abs(labelYs[i] - d.y) > 2) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(barX - 6, d.y);
      ctx.lineTo(x + GAUGE_LABEL_RIGHT + 4, labelYs[i]);
      ctx.stroke();
    }
  });
  ctx.font = `12px ${FONT}`;
  ctx.fillStyle = '#dfe9f5';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  bounds.forEach((d, i) => {
    ctx.fillText(d.b.label, x + GAUGE_LABEL_RIGHT, labelYs[i]);
  });
  // 📍 現在値: 白いマーカー線。スケール外なら端へクランプし、
  // 帯の内側に三角の印を付ける（ラベルは実値のまま出す）
  const marker = gaugeMarkerY(spec, spec.current, bodyTop);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(barX - 8, marker.y);
  ctx.lineTo(barX + GAUGE_BAR_W + 8, marker.y);
  ctx.stroke();
  if (marker.clamped) {
    const cx = barX + GAUGE_BAR_W / 2;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    if (marker.clamped === 'above') {
      ctx.moveTo(cx, bodyTop + 1);
      ctx.lineTo(cx - 6, bodyTop + 9);
      ctx.lineTo(cx + 6, bodyTop + 9);
    } else {
      ctx.moveTo(cx, bodyBottom - 1);
      ctx.lineTo(cx - 6, bodyBottom - 9);
      ctx.lineTo(cx + 6, bodyBottom - 9);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.font = `bold 14px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  const labelY = Math.min(bodyBottom - 7, Math.max(bodyTop + 7, marker.y));
  ctx.fillText(spec.currentLabel, barX + GAUGE_BAR_W + 10, labelY);
  // 📏 副マーカー: 破線で示し、ラベルは現在値ラベルと重なる
  // 場合は本体の内側で上下へずらす（収まらなければ線だけ）
  for (const sub of spec.markers ?? []) {
    const sm = gaugeMarkerY(spec, sub.value, bodyTop);
    const color = sub.color ?? '#4dd0e1';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(barX - 6, sm.y);
    ctx.lineTo(barX + GAUGE_BAR_W + 6, sm.y);
    ctx.stroke();
    ctx.setLineDash([]);
    let subY = Math.min(bodyBottom - 6, Math.max(bodyTop + 6, sm.y));
    if (Math.abs(subY - labelY) < 13) {
      const below = subY + 14 <= bodyBottom - 6 ? subY + 14 : subY - 14;
      if (below >= bodyTop + 6 && Math.abs(below - labelY) >= 13) subY = below;
      else continue;
    }
    ctx.font = `12px ${FONT}`;
    ctx.fillStyle = color;
    ctx.fillText(sub.label, barX + GAUGE_BAR_W + 10, subY);
  }
  ctx.textBaseline = 'alphabetic';
}

// 🪜 レベルラダーを描く（パネル項目 kind="ladder" の本体）。
// 最上位の段を一番上に置き、現在の段は段の色で全面を塗って
// 白枠と「現在」で示す。非現在の段は暗地に段色の左帯を付け、
// 強調段（公式スキームで色自体が強調になる段）だけはラベルも
// 段色で出す。数値・名称の文字項目は呼び出し側が別に残す前提
// （ラダーは置き換えではなく補完）
function drawLadder(
  ctx: SKRSContext2D,
  spec: PanelLadderSpec,
  x: number,
  y: number,
): void {
  const bodyTop = y + LADDER_BODY_TOP;
  const w = PANEL_W - 40;
  const n = spec.steps.length;
  for (let r = 0; r < n; r++) {
    const s = n - 1 - r;
    const step = spec.steps[s];
    const rowY = bodyTop + r * (LADDER_ROW_H + LADDER_ROW_GAP);
    const current = s === spec.currentIndex;
    if (current) {
      ctx.fillStyle = step.color;
      ctx.fillRect(x, rowY, w, LADDER_ROW_H);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.75, rowY + 0.75, w - 1.5, LADDER_ROW_H - 1.5);
    } else {
      ctx.fillStyle = '#141e2a';
      ctx.fillRect(x, rowY, w, LADDER_ROW_H);
      ctx.fillStyle = step.color;
      ctx.fillRect(x, rowY, 5, LADDER_ROW_H);
    }
    ctx.font =
      current || step.emphasized ? `bold 12px ${FONT}` : `12px ${FONT}`;
    ctx.fillStyle = current
      ? step.darkText
        ? '#0b0f14'
        : '#ffffff'
      : step.emphasized
        ? (step.labelColor ?? step.color)
        : PANEL_SUB_COLOR;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(step.label, x + 10, rowY + LADDER_ROW_H / 2 + 1);
    if (current) {
      ctx.font = `bold 11px ${FONT}`;
      ctx.fillStyle = step.darkText ? '#0b0f14' : '#ffffff';
      ctx.textAlign = 'right';
      ctx.fillText('現在', x + w - 8, rowY + LADDER_ROW_H / 2 + 1);
      ctx.textAlign = 'left';
    }
  }
  ctx.textBaseline = 'alphabetic';
}

export function drawPanel(
  ctx: SKRSContext2D,
  items: ReportPanelItem[],
  ys: number[],
): void {
  ctx.fillStyle = PANEL_BG;
  ctx.fillRect(PANEL_X, 0, PANEL_W, H);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(PANEL_X, 0, 4, H);
  const x = PANEL_X + 20;
  const maxW = PANEL_W - 40;
  items.forEach((item, i) => {
    const y = ys[i] ?? 24;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 15px ${FONT}`;
    ctx.fillText(item.label, x, y + 16);
    const labelW = ctx.measureText(item.label).width;
    ctx.fillStyle = PANEL_SUB_COLOR;
    ctx.font = `11px ${FONT}`;
    ctx.fillText(item.sub, x + labelW + 8, y + 16);
    switch (item.kind) {
      case 'big': {
        ctx.fillStyle = item.color ?? '#ffffff';
        // 📐 長い値（停電の「約30戸未満」等）はフォントを縮めて
        // パネル右端で切れないようにする
        const size = fitValueFontSize(ctx, item.values[0] ?? '', maxW, 62, 24);
        ctx.font = `bold ${size}px ${FONT}`;
        ctx.fillText(item.values[0] ?? '', x, y + 16 + 62);
        break;
      }
      case 'grade': {
        ctx.fillStyle = item.color ?? '#64b5f6';
        const gw = Math.min(maxW, 220);
        ctx.beginPath();
        ctx.roundRect(x, y + 26, gw, 46);
        ctx.fill();
        ctx.fillStyle = '#0b0f14';
        const gradeSize = fitValueFontSize(
          ctx,
          item.values[0] ?? '',
          gw - 16,
          26,
          14,
        );
        ctx.font = `bold ${gradeSize}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(item.values[0] ?? '', x + gw / 2, y + 26 + 33);
        ctx.textAlign = 'left';
        break;
      }
      case 'date': {
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 22px ${FONT}`;
        ctx.fillText(item.values[0] ?? '', x, y + 16 + 30);
        if (item.values[1]) ctx.fillText(item.values[1], x, y + 16 + 58);
        break;
      }
      case 'epicenter': {
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 23px ${FONT}`;
        const lines = wrapText(
          ctx,
          item.values[0] ?? '',
          maxW,
          item.maxLines ?? 2,
        );
        lines.forEach((line, li) =>
          ctx.fillText(line, x, y + 16 + 30 + li * 29),
        );
        // 📝 注記も値と同じくパネル幅で折り返す（1行で描くと
        // 長い注記が右端で切れる）
        const noteLines = panelNoteLines(item, ctx);
        ctx.fillStyle = PANEL_SUB_COLOR;
        ctx.font = `${NOTE_FONT_SIZE}px ${FONT}`;
        noteLines.forEach((line, li) =>
          ctx.fillText(
            line,
            x,
            y + 16 + 30 + lines.length * 29 + 6 + li * NOTE_LINE_H,
          ),
        );
        break;
      }
      case 'value': {
        ctx.fillStyle = '#ffffff';
        // 📐 長い値はフォントを縮めてパネル幅に収める（基準の
        // ベースライン位置は変えないため配置モデルと矛盾しない）
        const size = fitValueFontSize(ctx, item.values[0] ?? '', maxW);
        ctx.font = `bold ${size}px ${FONT}`;
        ctx.fillText(item.values[0] ?? '', x, y + 16 + 34);
        // 📝 注記（市区町村の列挙など）もパネル幅で折り返す
        const noteLines = panelNoteLines(item, ctx);
        ctx.fillStyle = PANEL_SUB_COLOR;
        ctx.font = `${NOTE_FONT_SIZE}px ${FONT}`;
        noteLines.forEach((line, li) =>
          ctx.fillText(line, x, y + 16 + 34 + 22 + li * NOTE_LINE_H),
        );
        break;
      }
      case 'gauge': {
        if (item.gauge) drawGauge(ctx, item.gauge, x, y);
        break;
      }
      case 'ladder': {
        if (item.ladder) drawLadder(ctx, item.ladder, x, y);
        break;
      }
    }
  });
}

// 📝 パネル注記の寸法（14px で描き、行間 18px で折り返す）
// 📐 行間は、注記が複数行になっても項目構成（火山のラダー＋
// 対象市町村など）が概観図ガードを超えて項目ごと落ちないよう、
// 14px のキャプションとして読める範囲で詰めた値にする
export const NOTE_FONT_SIZE = 14;
// 📏 パネル注記の行間
export const NOTE_LINE_H = 18;
// 📐 パネル注記の折り返し最大行数（既定。項目側で上書き可）
export const NOTE_MAX_LINES = 3;

/**
 * 📝 項目の注記をパネル幅で折り返した行列を返す（注記が無ければ
 * 空配列）。描画（drawPanel）と配置モデル（panelItemContentBottom）
 * の双方が同じ条件で数えるための共通関数。コンテキストのフォントは
 * 注記サイズへ切り替える。
 * 📌 注記を1行で描くと、長い注記（停電の市区町村列挙、地震の
 * 「N地点は位置を特定できず」等）がパネル右端で無言に切れる。
 * 値側と同じく折り返し、上限を超える残りは
 * wrapText の「…」で省略を明示する。
 */
export function panelNoteLines(
  item: ReportPanelItem,
  ctx: SKRSContext2D,
): string[] {
  if (!item.note) return [];
  ctx.font = `${NOTE_FONT_SIZE}px ${FONT}`;
  return wrapText(
    ctx,
    item.note,
    PANEL_W - 40,
    item.noteMaxLines ?? NOTE_MAX_LINES,
  );
}

// 📝 折り返しのトークン分割（純粋関数）。英数字と記号の連続
// （半角の印字可能文字の列）は1トークンとし、その途中では割ら
// ない。「3.7km」「M5.0」「2026/11/27」のような数値＋単位・
// 日付が「3.7k / m」の形に割れるのを防ぐため（実例: 台湾の
// 地震で震源地名の km が割れる形）。日本語の文字は1文字ずつの
// トークンで、どこでも割れる。空白も独立したトークンとする
function wrapTokens(text: string): string[] {
  const tokens: string[] = [];
  let run = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x21 && code <= 0x7e) {
      run += ch;
      continue;
    }
    if (run) {
      tokens.push(run);
      run = '';
    }
    tokens.push(ch);
  }
  if (run) tokens.push(run);
  return tokens;
}

// 📝 文字列を最大幅で折り返した全行を返す（行数上限なし）。
// トークン単体が行幅を超える場合（長い英字列など）だけ、その
// トークンの内部を文字単位で割る
function splitWrappedLines(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let line = '';
  const pushLine = (): void => {
    lines.push(line);
    line = '';
  };
  for (const token of wrapTokens(text)) {
    if (ctx.measureText(line + token).width <= maxWidth) {
      line += token;
      continue;
    }
    if (line) pushLine();
    if (ctx.measureText(token).width <= maxWidth) {
      line = token;
      continue;
    }
    for (const ch of token) {
      if (ctx.measureText(line + ch).width > maxWidth && line) pushLine();
      line += ch;
    }
  }
  if (line) pushLine();
  return lines;
}

// 📝 文字列を最大幅で折り返す（最大 maxLines 行）
// 📌 行数に収まらない場合は最終行の末尾を「…」に置き換え、
// 省略されたことが見た目で分かるようにする（残りが無言で
// 落ちると、見出しや基準水位が途中で切れて見える）
export function wrapText(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const all = splitWrappedLines(ctx, text, maxWidth);
  if (all.length <= maxLines) return all;
  const lines = all.slice(0, maxLines);
  if (lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 0 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

// 📐 wrapText と同じ折り返し規則で行数だけを数える（切り捨てない）
function wrappedLineCount(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
): number {
  if (!text) return 0;
  return splitWrappedLines(ctx, text, maxWidth).length;
}

/**
 * 📝 リスト項目（警報名・区域名・河川名など）を、パネル幅
 * （epicenter の書体・幅）で maxLines 行に収まる文字列へ整形
 * する。全項目が収まれば区切りで連結した全文を返し、収まら
 * なければ項目の境界で落として末尾に「ほかN件」を付ける。
 * 📌 連結文字列をそのまま values へ渡すと、drawPanel の
 * wrapText が行数超過分を単語の途中で「…」にするため、落ちた
 * 項目が何かも件数も読めない（日高地方の警報地図で「着雪注…」
 * と切れたのが実例）。項目単位で
 * 落とせば、欠落の有無と件数が見た目で分かる。
 */
export function fitPanelListText(
  segments: string[],
  maxLines: number,
  separator = '、',
  ctx: SKRSContext2D = measureCtx(),
): string {
  const list = segments.filter(s => typeof s === 'string' && s !== '');
  if (list.length === 0) return '';
  ctx.font = `bold 23px ${FONT}`;
  const maxW = PANEL_W - 40;
  const fits = (text: string): boolean =>
    wrappedLineCount(ctx, text, maxW) <= maxLines;
  const full = list.join(separator);
  if (fits(full)) return full;
  for (let keep = list.length - 1; keep >= 1; keep--) {
    const candidate = `${list.slice(0, keep).join(separator)}${separator}ほか${list.length - keep}件`;
    if (fits(candidate)) return candidate;
  }
  // 📌 1項目だけなら項目自体を返す（省略は描画側の
  // wrapText に委ねる）。複数項目で1件も残せなければ、欠落を
  // 件数だけで明示する
  return list.length === 1 ? list[0] : `ほか${list.length}件`;
}

// 📐 値（value 種別）のフォントサイズを、パネル幅に収まる範囲で
// 決める（純粋関数）。既定 29px で収まらなければ 1px ずつ下げ、
// 下限 15px まで試す。幅を見ずに描くと、長い値（例: 津波の
// 「若干の海面変動（心配なし）」）がパネルの右端を突き抜けて
// キャンバス外へはみ出す
export function fitValueFontSize(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
  baseSize = 29,
  minSize = 15,
): number {
  for (let size = baseSize; size > minSize; size--) {
    ctx.font = `bold ${size}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth) return size;
  }
  return minSize;
}

// ------------------------------------------
// 📋 パネル配置（項目の高さモデル）
// ------------------------------------------
// 📌 配置計算はここに統一する: 各項目の開始 Y は、前の項目の
// 「中身の高さ＋余白」（スロット高さ）で積み上げる。固定の
// 開始 Y 列では、EEW で項目数が多い場合に最終項目の注記
// （第N報）が固定位置の全国概観図（OVERVIEW_Y〜）の下に
// 隠れてしまうため。
// 📐 中身の下端は drawPanel の描画ジオメトリ（ベースライン位置）
// と、同梱フォント（Noto Sans JP）のディセンダント実測から
// 求める。スロット高さは固定間隔（地震・EEW・津波）をほぼ
// 再現しつつ、震源地の折り返し行数と注記の有無で伸縮する。

// 📌 パネル先頭項目の開始 Y
export const PANEL_TOP = 24;

// 📏 レイアウト計測用の使い回しコンテキスト（登録済みの同梱
// フォントを使うため、実描画と同じ寸法になる）
let panelMeasureCtx: SKRSContext2D | null = null;
function measureCtx(): SKRSContext2D {
  panelMeasureCtx ??= createCanvas(1, 1).getContext('2d');
  return panelMeasureCtx;
}

// 📐 震源地項目の折り返し行数（drawPanel と同じ条件で数える）
function epicenterLineCount(item: ReportPanelItem, ctx: SKRSContext2D): number {
  ctx.font = `bold 23px ${FONT}`;
  return Math.max(
    1,
    wrapText(ctx, item.values[0] ?? '', PANEL_W - 40, item.maxLines ?? 2)
      .length,
  );
}

/**
 * 📐 項目の「中身の下端」を、項目先頭からの相対 px で返す。
 * drawPanel のベースライン位置に、同梱フォントのディセンダント
 * 実測（62px で最大 7、22px で最大 5、23px で 3、29px で最大 3、
 * 14px で 1）を加えたもの。概観図へ重ならないことの保証と、
 * スロット高さの基礎になる。
 */
export function panelItemContentBottom(
  item: ReportPanelItem,
  ctx: SKRSContext2D = measureCtx(),
): number {
  switch (item.kind) {
    case 'big':
      // 📌 値のベースライン +78
      return 85;
    case 'grade':
      // 📌 区分バンドの矩形下端（+26 から高さ 46）
      return 72;
    case 'date': {
      // 📌 行ベースライン +46 / +74（行間 28）
      const lines = Math.min(2, Math.max(1, item.values.length));
      return 51 + 28 * (lines - 1);
    }
    case 'epicenter': {
      // 📌 値のベースライン +46（行間 29）。注記がある場合は
      // 注記の最終行のベースライン（+52+29×値行数+20×(注記行数-1)）
      // が下端になる
      const lines = epicenterLineCount(item, ctx);
      const noteLines = panelNoteLines(item, ctx).length;
      return noteLines > 0
        ? 53 + 29 * lines + NOTE_LINE_H * (noteLines - 1)
        : 49 + 29 * (lines - 1);
    }
    case 'value': {
      // 📌 値のベースライン +50。注記がある場合は注記の最終行の
      // ベースライン（+72+20×(注記行数-1)）が下端になる
      const noteLines = panelNoteLines(item, ctx).length;
      return noteLines > 0 ? 73 + NOTE_LINE_H * (noteLines - 1) : 53;
    }
    case 'gauge':
      // 📌 ゲージ本体の下端（見出しの下 +28 から本体の高さ）
      return (
        GAUGE_BODY_TOP + (item.gauge ? gaugeBodyH(item.gauge) : GAUGE_BODY_H)
      );
    case 'ladder':
      // 📌 ラダー本体の下端（見出しの下 +28 から段数分の高さ）
      return LADDER_BODY_TOP + ladderBodyH(item.ladder?.steps.length ?? 0);
  }
}

/**
 * 📐 項目のスロット高さ（次の項目の開始位置までの距離）。
 * 中身の下端に、次項目の見出しとの間の余白を加えたもの。
 */
export function panelItemHeight(
  item: ReportPanelItem,
  ctx: SKRSContext2D = measureCtx(),
): number {
  switch (item.kind) {
    case 'big':
      return 108;
    case 'grade':
      return 96;
    case 'date': {
      const lines = Math.min(2, Math.max(1, item.values.length));
      return 54 + 28 * (lines - 1);
    }
    case 'epicenter':
      // 📌 中身の下端 + 10（折り返し行数と注記の有無で伸縮）
      return panelItemContentBottom(item, ctx) + 10;
    case 'value': {
      // 📌 中身の下端 + 9（注記の折り返し行数で伸縮）
      const noteLines = panelNoteLines(item, ctx).length;
      return noteLines > 0 ? 82 + NOTE_LINE_H * (noteLines - 1) : 60;
    }
    case 'gauge':
      // 📌 中身の下端 + 8
      return (
        GAUGE_BODY_TOP +
        (item.gauge ? gaugeBodyH(item.gauge) : GAUGE_BODY_H) +
        8
      );
    case 'ladder':
      // 📌 中身の下端 + 8
      return LADDER_BODY_TOP + ladderBodyH(item.ladder?.steps.length ?? 0) + 8;
  }
}

export interface PanelLayout {
  // 📋 各項目の開始 Y 座標
  ys: number[];
  // 📋 各項目の中身の下端（絶対 Y）
  bottoms: number[];
  // 📋 最終項目の中身の下端（絶対 Y。項目が無ければ PANEL_TOP）
  bottom: number;
}

// 📋 パネル項目の配置を計算する（先頭は PANEL_TOP、以後は前項目の
// スロット高さで積み上げる）
export function panelLayout(
  items: ReportPanelItem[],
  ctx: SKRSContext2D = measureCtx(),
): PanelLayout {
  const ys: number[] = [];
  const bottoms: number[] = [];
  let y = PANEL_TOP;
  for (const item of items) {
    ys.push(y);
    bottoms.push(y + panelItemContentBottom(item, ctx));
    y += panelItemHeight(item, ctx);
  }
  return {ys, bottoms, bottom: bottoms[bottoms.length - 1] ?? PANEL_TOP};
}

// 📋 パネル項目の開始 Y 座標列（panelLayout の Y だけが要る場合）
export function panelYsFor(
  items: ReportPanelItem[],
  ctx: SKRSContext2D = measureCtx(),
): number[] {
  return panelLayout(items, ctx).ys;
}

// 📐 パネル全体を全国概観図の上端（OVERVIEW_Y）までに必ず収める
// ための開始 Y の調整（純粋関数）。配置モデル（panelLayout）の
// 下端が OVERVIEW_Y を超える場合に、(1) パネル全体を上へずらし
// （先頭の余白 PANEL_TOP を最小 PANEL_MIN_TOP まで使う）、
// (2) それでも収まらなければ項目間の余白だけを一律の比率で
// 圧縮する（項目の中身の高さには触れない）。項目を落とす判断
// は種別側（dropPanelItemsToFit 等）に残し、ここでは「描いた
// 項目が概観図の下に隠れる」ことだけを全種別で防ぐ。
// 📌 収まりの強制を種別ごとの任意呼び出しにすると、EEW（第N報
// の注記）と交通量異常（観測時刻）が概観図に最大 9px 上書き
// されるため、ここで全種別に強制する
export const PANEL_MIN_TOP = 8;
// 📐 圧縮時の項目間の最小余白
const PANEL_MIN_GAP = 2;
// 📐 調整の目標: 最終項目の下端は概観図の上端からこの分だけ
// 手前で止める。下端が上端と一致すると、後から描かれる
// 概観図の枠に最終項目の末端（ゲージの下端など）が触れて
// 切れたように見えるため
const PANEL_FIT_CLEARANCE = 6;

export function fitPanelYs(
  items: ReportPanelItem[],
  ctx: SKRSContext2D = measureCtx(),
): number[] {
  const limit = OVERVIEW_Y - PANEL_FIT_CLEARANCE;
  const layout = panelLayout(items, ctx);
  const ys = [...layout.ys];
  if (items.length === 0 || layout.bottom <= limit) return ys;
  // (1) 全体を上へずらす
  const shift = Math.min(layout.bottom - limit, ys[0] - PANEL_MIN_TOP);
  if (shift > 0) {
    for (let i = 0; i < ys.length; i++) ys[i] -= shift;
    if (layout.bottom - shift <= limit) return ys;
  }
  // (2) 項目間の余白を一律に圧縮する
  const contentH = items.map((item, i) => layout.bottoms[i] - layout.ys[i]);
  const gaps: number[] = [];
  for (let i = 0; i + 1 < items.length; i++) {
    gaps.push(layout.ys[i + 1] - layout.bottoms[i]);
  }
  const gapSum = gaps.reduce((s, g) => s + g, 0);
  const contentSum = contentH.reduce((s, h) => s + h, 0);
  const avail = limit - PANEL_MIN_TOP;
  let f = 0;
  if (gapSum > 0) {
    f = Math.max(
      0,
      Math.min(1, (avail - contentSum - PANEL_MIN_GAP * gaps.length) / gapSum),
    );
  }
  const out: number[] = [];
  let y = PANEL_MIN_TOP;
  for (let i = 0; i < items.length; i++) {
    out.push(y);
    y += contentH[i];
    if (i < gaps.length) y += Math.max(PANEL_MIN_GAP, Math.floor(gaps[i] * f));
  }
  return out;
}

// 📐 fitPanelYs で調整した後の最終項目の下端（純粋関数）。
// 種別側が「ゲージを入れるとあふれる場合は文字表示へ倒す」等の
// 判断をするときは、生の配置（panelLayout）の下端ではなく
// こちらを見ること（組み立て側の調整で吸収できるあふれを、
// 種別側が先回りして情報を落とさないため）
export function fittedPanelBottom(
  items: ReportPanelItem[],
  ctx: SKRSContext2D = measureCtx(),
): number {
  if (items.length === 0) return PANEL_TOP;
  const ys = fitPanelYs(items, ctx);
  const last = items.length - 1;
  return ys[last] + panelItemContentBottom(items[last], ctx);
}

/**
 * 📐 パネル項目が全国概観図（OVERVIEW_Y）の上端までに収まるよう、
 * あふれる場合は「落としてよい」項目を後ろ（情報価値が低い側）
 * から順に落とす汎用の安全弁。収まるかの判定は組み立て側の
 * 調整後（fittedPanelBottom）で見る: ずらし・余白圧縮で収まる
 * あふれでは項目を落とさず、本当に収まらない場合だけ落とす。
 * 地震の fitPanelItems（quake-map.ts）は種別固有の優先順位を
 * 持つため別に残し、こちらは項目の並び順（後ろほど落とし
 * やすい）だけに依存する種別向け。
 */
export function dropPanelItemsToFit(
  items: ReportPanelItem[],
  droppable: (item: ReportPanelItem) => boolean,
): ReportPanelItem[] {
  let result = items;
  while (fittedPanelBottom(result) > OVERVIEW_Y) {
    let idx = -1;
    for (let i = result.length - 1; i >= 0; i--) {
      if (droppable(result[i])) {
        idx = i;
        break;
      }
    }
    if (idx < 0) return result;
    result = result.filter((_, i) => i !== idx);
  }
  return result;
}
