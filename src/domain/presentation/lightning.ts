// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（lightning）
// ==========================================
// 📌 Embed（src/discord/embeds/lightning.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
// 
// ⚡ 雷ナウキャストの出典フッター
export const LIGHTNING_FOOTER = "出典: 気象庁 雷ナウキャスト｜ATLAS 編集電文";

// 🎨 地図側で使う16進文字列版（凡例色そのまま）
export function lightningColorHex(level: number): string {
  if (level >= 4) return "#c800ff";
  if (level === 3) return "#ff2800";
  if (level === 2) return "#ffaa00";
  if (level === 1) return "#faf500";
  return "#90a4ae";
}
