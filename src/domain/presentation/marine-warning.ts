// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（marine-warning）
// ==========================================
// 📌 Embed（src/discord/embeds/marine-warning.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {MarineWarningEvent} from '../types.js';
import {marineWarningsMaxRank} from '../marine.js';

// 🎨 最大段階ごとの色（地図の塗り色 marineRankColor と対応。
// 3=暴風系は赤、2=強風は橙、1=風・その他の現象は黄）
export function marineWarningColor(
  e: Pick<MarineWarningEvent, 'warnings'>,
): number {
  switch (marineWarningsMaxRank(e.warnings)) {
    case 3:
      return 0xd32f2f;
    case 2:
      return 0xf57c00;
    case 1:
      return 0xfdd835;
    default:
      return 0x78909c;
  }
}
