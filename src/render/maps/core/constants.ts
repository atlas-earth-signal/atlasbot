// ==========================================
// 🗾 レポート形式マップ描画エンジン: 寸法・レイアウト・震度色
// ==========================================
// 📌 公開名は src/render/maps/core.ts のバレルが再 export する。
import {FONT_STACK} from '../../fonts.js';

// ------------------------------------------
// 🗾 寸法とレイアウト
// ------------------------------------------
export const W = 1280;
export const H = 720;
export const MAP_X = 0;
export const MAP_Y = 0;
export const MAP_W = 960;
export const MAP_H = 720;
export const PANEL_X = MAP_W;
export const PANEL_W = W - MAP_W;

export const INSET_W = 330;
export const INSET_H = 250;
export const INSET_MARGIN = 12;
export const INSET_SNAP = 128;
export const INSET_LABEL = '沖縄・奄美地方';
export const INSET_LABEL_OGASAWARA = '小笠原・伊豆諸島';
// 📍 メイン図に収まらなかった点を移す差し込み図のラベルと、
// 差し込み図の最大段数（左下に積めるのは2段まで）
export const INSET_LABEL_OVERFLOW = '離れた地域';
export const MAX_INSETS = 2;

export const TILE_SIZE = 256;
export const FALLBACK_BG = '#0d2138';
export const MIN_ZOOM = 5;
// 📐 詳細図のズーム上限
export const MAX_ZOOM = 11;

export const JAPAN_EXTENT = {
  latMin: 24.0,
  latMax: 46.0,
  lonMin: 124.0,
  lonMax: 146.5,
};
export const OVERVIEW_ZOOM = 4;
export const OVERVIEW_X = PANEL_X + 16;
export const OVERVIEW_Y = 452;
export const OVERVIEW_W = PANEL_W - 32;
export const OVERVIEW_H = 216;

export const FONT = `${FONT_STACK}, sans-serif`;
export const ACCENT = '#f57c00';
export const PANEL_BG = '#0b0f14';
export const PANEL_SUB_COLOR = '#9fb4c8';

// ------------------------------------------
// 🔢 震度の色とマーカー半径
// ------------------------------------------
export const SCALE_COLORS: Record<number, string> = {
  10: '#9e9e9e',
  20: '#1e88e5',
  30: '#43a047',
  40: '#fdd835',
  45: '#fb8c00',
  50: '#e53935',
  55: '#c2185b',
  60: '#8e24aa',
  70: '#6a1b9a',
};

const SCALE_ORDER = [10, 20, 30, 40, 45, 50, 55, 60, 70];

// 📌 震度コードの色。未定義の値は、以下で最も大きい定義済み震度の色
export function scaleColor(scale: number): string {
  if (SCALE_COLORS[scale]) return SCALE_COLORS[scale];
  let best = 10;
  for (const s of SCALE_ORDER) {
    if (s <= scale) best = s;
  }
  return SCALE_COLORS[best];
}

// 📌 震度コードのマーカー半径
export function scaleRadius(scale: number): number {
  if (scale >= 45) return 16;
  if (scale >= 30) return 13;
  return 11;
}
