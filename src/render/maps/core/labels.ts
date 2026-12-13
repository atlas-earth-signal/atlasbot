// ==========================================
// 🗾 レポート形式マップ描画エンジン: テキストラベルの配置計画とマーカー描画
// ==========================================
// 📌 公開名は src/render/maps/core.ts のバレルが再 export する。
import type {SKRSContext2D} from '@napi-rs/canvas';
import {FONT} from './constants.js';

// ------------------------------------------
// 📝 テキストラベルの配置計画
// ------------------------------------------
export interface LabelRect {
  // 📌 左
  x: number;
  // 📌 上
  y: number;
  // 📌 幅
  w: number;
  // 📌 高さ
  h: number;
}

function rectOverlapArea(a: LabelRect, b: LabelRect, pad: number): number {
  const ox =
    Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad);
  const oy =
    Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

function insideRect(r: LabelRect, w: number, h: number): boolean {
  return r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;
}

// 📌 choose モードの候補（上→下→右→左）
export function chooseLabelRect(
  marker: {x: number; y: number; r: number},
  w: number,
  h: number,
  regionW: number,
  regionH: number,
  blocked: LabelRect[],
): LabelRect | null {
  const gap = marker.r + 6;
  const candidates: LabelRect[] = [
    {x: marker.x - w / 2, y: marker.y - gap - h, w, h},
    {x: marker.x - w / 2, y: marker.y + gap, w, h},
    {x: marker.x + gap, y: marker.y - h / 2, w, h},
    {x: marker.x - gap - w, y: marker.y - h / 2, w, h},
  ];
  for (const c of candidates) {
    if (
      insideRect(c, regionW, regionH) &&
      !blocked.some(b => rectOverlapArea(c, b, 2) > 0)
    )
      return c;
  }
  return null;
}

export interface PointLabelJob {
  // 📍 マーカーの位置（x）
  x: number;
  // 📍 マーカーの位置（y）
  y: number;
  // 📌 マーカーの半径
  r: number;
  // 📝 ラベル文字列
  text: string;
  // 📌 震源ラベルかどうか（色を変える）
  isHypo?: boolean;
  // 🚫 重ならない候補が無ければ落とす（任意。指定しないジョブは
  // 重なり最小の候補へ置く。重なったまま・欠けたまま
  // 描くより出さない方が正しい詳細ラベル用。津波のみが使う）
  dropIfBlocked?: boolean;
}

export interface PlacedPointLabel {
  // 📝 ラベル文字列
  text: string;
  // 📌 ラベルの矩形
  rect: LabelRect;
  // 📌 震源ラベルかどうか
  isHypo: boolean;
}

export const LABEL_FONT = `bold 15px ${FONT}`;

// 📏 ラベルの寸法を測る
export function measureLabel(
  ctx: SKRSContext2D,
  text: string,
): {w: number; h: number} {
  ctx.font = LABEL_FONT;
  return {w: Math.ceil(ctx.measureText(text).width) + 14, h: 24};
}

// 📌 ラベルの配置を計画する。
// mode="plan": 近傍8方向（マーカー半径+6px）→44px→72px の順に探す。
//   全て塞がっていれば、試した候補の中で重なり面積が最小のものに置く。
//   72px より遠くには置かない（引き出し線で遠方へ逃がす方式は
//   線が読みにくく、対応関係も分かりにくいため採らない）。
//   dropIfBlocked のジョブは最小重なりへの逃がしをせず、中心合わせ
//   で置けなければ縁合わせ（上下左右）の候補も試し、それでも完全に
//   空いた候補が無ければ落とす。
// mode="choose": 上下左右の chooseLabelRect で探す。
export function planPointLabels(
  ctx: SKRSContext2D,
  jobs: PointLabelJob[],
  regionW: number,
  regionH: number,
  hardRects: LabelRect[],
  mode: 'plan' | 'choose' = 'plan',
): PlacedPointLabel[] {
  const placed: PlacedPointLabel[] = [];
  const blocked: LabelRect[] = [...hardRects];
  for (const job of jobs) {
    const {w, h} = measureLabel(ctx, job.text);
    const gap = job.r + 6;
    let rect: LabelRect | null = null;
    if (mode === 'choose') {
      rect = chooseLabelRect(job, w, h, regionW, regionH, blocked);
    } else {
      const at = (dist: number, ang: number): LabelRect => ({
        x: job.x + Math.cos(ang) * dist - w / 2,
        y: job.y + Math.sin(ang) * dist - h / 2,
        w,
        h,
      });
      // 📌 候補の重なり総面積（0 なら完全に空いている）
      const overlapTotal = (c: LabelRect): number =>
        blocked.reduce((sum, b) => sum + rectOverlapArea(c, b, 2), 0);
      // 📌 空きが無い場合の予備: 重なりが最小だった候補（同点は先に試した方）
      let best: LabelRect | null = null;
      let bestOverlap = Number.POSITIVE_INFINITY;
      for (const dist of [gap, 44, 72]) {
        if (rect) break;
        for (let i = 0; i < 8; i++) {
          const c = at(dist, (i / 8) * Math.PI * 2);
          if (!insideRect(c, regionW, regionH)) continue;
          const overlap = overlapTotal(c);
          if (overlap <= 0) {
            rect = c;
            break;
          }
          if (overlap < bestOverlap) {
            bestOverlap = overlap;
            best = c;
          }
        }
      }
      // 📐 落下指定のジョブだけ、中心合わせで置けなければ縁を
      // 合わせた候補（マーカーの縁＋6px にラベルの縁を寄せる）
      // も試す。幅の広いラベルは、中心合わせでは最遠の 72px
      // 候補でも自分のマーカーへ被ってしまうため、この置き方
      // でなら重ならずに置ける場合がある。それでも完全に空い
      // た候補が無ければ落とす
      if (!rect && job.dropIfBlocked) {
        const edgeCandidates: LabelRect[] = [
          {x: job.x + gap, y: job.y - h / 2, w, h},
          {x: job.x - gap - w, y: job.y - h / 2, w, h},
          {x: job.x - w / 2, y: job.y + gap, w, h},
          {x: job.x - w / 2, y: job.y - gap - h, w, h},
        ];
        for (const c of edgeCandidates) {
          if (insideRect(c, regionW, regionH) && overlapTotal(c) <= 0) {
            rect = c;
            break;
          }
        }
      }
      // 🚫 落下指定のジョブは、完全に空いた候補が無ければ最小
      // 重なりの候補へも逃がさず落とす（planPointLabels の呼び
      // 出し側のうち津波の詳細ラベルだけが指定する）
      if (!job.dropIfBlocked) rect ??= best;
    }
    if (!rect) continue;
    placed.push({text: job.text, rect, isHypo: job.isHypo ?? false});
    blocked.push(rect);
  }
  return placed;
}

// 📍 震源の × 印を描く（白の下地＋赤の本線）。s は半辺の長さ、
// 線幅は大きさに比例させる（s=13 で 6 / 3.5）
export function drawHypocenterMark(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  s: number,
): void {
  for (const [color, width] of [
    ['#ffffff', s * 0.46],
    ['#d32f2f', s * 0.27],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(cx - s, cy - s);
    ctx.lineTo(cx + s, cy + s);
    ctx.moveTo(cx + s, cy - s);
    ctx.lineTo(cx - s, cy + s);
    ctx.stroke();
  }
}

// 🌋 火山の ▲ 印を描く（白の下地＋オレンジ赤の塗り）。
// 震源の × 印と形で区別し、火口位置を示す。s は三角形の半幅、
// 高さは 1.6s（頂点が上）。概観図では小さい s で呼ばれる
export function drawVolcanoMark(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  s: number,
): void {
  const triangle = (half: number): void => {
    ctx.beginPath();
    ctx.moveTo(cx, cy - half * 0.9);
    ctx.lineTo(cx + half, cy + half * 0.7);
    ctx.lineTo(cx - half, cy + half * 0.7);
    ctx.closePath();
  };
  // 📌 白の下地（少し大きく塗って縁取りにする）
  triangle(s * 1.3);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  // 📌 本体は噴火を思わせるオレンジ赤の塗り
  triangle(s);
  ctx.fillStyle = '#e64a19';
  ctx.fill();
}

// 🌀 台風の ◎ 印を描く（白の縁取り＋青緑の二重円）。震源の × 印・
// 火山の ▲ と形で区別し、中心位置を示す。s は外円の半径。
// 概観図では小さい s で呼ばれる
export function drawTyphoonMark(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  s: number,
): void {
  const circle = (r: number, color: string): void => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  // 📌 白の縁取り（下地）→ 青緑の外円 → 白の内円 → 青緑の中心
  circle(s * 1.3, '#ffffff');
  circle(s, '#00838f');
  circle(s * 0.55, '#ffffff');
  circle(s * 0.27, '#00838f');
}

// 🗺️ 全国概観図に描く線群の指定（河川線など）。概観図は通常、
// 描画点（小さい丸）と震源マーカーしか描かないため、点を持たない
// 種別（河川・ダム・洪水予報は河川線が地理アンカー）は概観図に
// 何も出なかった。対象の線を概観図にもなぞり、全国との位置関係
