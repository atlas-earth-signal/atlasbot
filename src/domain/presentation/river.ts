// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（river）
// ==========================================
// 📌 Embed（src/discord/embeds/river.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
// 
export function riverColor(stateSeverity: number): number {
  if (stateSeverity >= 5) return 0x8e24aa;
  if (stateSeverity === 4) return 0xd32f2f;
  if (stateSeverity === 3) return 0xe64a19;
  if (stateSeverity === 2) return 0xef6c00;
  if (stateSeverity === 1) return 0xf9a825;
  if (stateSeverity < 0) return 0x757575;
  return 0x42a5f5;
}
