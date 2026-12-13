// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（hazard-risk）
// ==========================================
// 📌 Embed（src/discord/embeds/hazard-risk.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
//
// 🌧️ キキクルの出典フッター
export const HAZARD_RISK_FOOTER =
  '出典: 気象庁 キキクル（危険度分布）｜ATLAS 編集電文';

// 🎨 地図側で使う16進文字列版（凡例色そのまま）
export function hazardRiskColorHex(level: number): string {
  if (level >= 5) return '#0c000c';
  if (level === 4) return '#aa00aa';
  if (level === 3) return '#ff2800';
  if (level === 2) return '#f2e700';
  return '#90a4ae';
}
