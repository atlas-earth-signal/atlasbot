// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（record-rain）
// ==========================================
// 📌 Embed（src/discord/embeds/record-rain.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {RecordRainEvent} from '../types.js';

export function rainfallTypeLabel(
  type: RecordRainEvent['rainfallType'],
): string {
  if (type === 'observed') return '観測';
  if (type === 'analysis') return '解析雨量';
  return '';
}
