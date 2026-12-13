// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（marine-forecast）
// ==========================================
// 📌 Embed（src/discord/embeds/marine-forecast.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {MarineForecastEvent} from '../types.js';
import {marineWarningsMaxRank} from '../marine.js';

// 🎨 色。有効な海上警報があればその最大段階の色（海上警報の
// Embed と対応）、無ければ予報の青
export function marineForecastColor(
  e: Pick<MarineForecastEvent, 'warnings'>,
): number {
  switch (marineWarningsMaxRank(e.warnings)) {
    case 3:
      return 0xd32f2f;
    case 2:
      return 0xf57c00;
    case 1:
      return 0xfdd835;
    default:
      return 0x0277bd;
  }
}
