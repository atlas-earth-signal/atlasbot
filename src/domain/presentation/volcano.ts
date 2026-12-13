// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（volcano）
// ==========================================
// 📌 Embed（src/discord/embeds/volcano.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {VolcanoEvent} from '../types.js';

export function volcanoColor(
  e: Pick<VolcanoEvent, 'category' | 'level'>,
): number {
  if (e.category === '噴火速報') return 0xd32f2f;
  if (e.level !== null && e.level >= 4) return 0xd32f2f;
  if (e.level !== null && e.level >= 3) return 0xef6c00;
  // 📌 分類は「噴火警報」「噴火警報・予報」等の表記ゆれがあるため
  // 部分一致で見る（完全一致だけだと噴火警報が灰色になっていた）
  if (e.category.includes('警報')) return 0xef6c00;
  if (e.category.includes('降灰')) return 0xf9a825;
  return 0x607d8b;
}
