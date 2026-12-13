// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（heat）
// ==========================================
// 📌 Embed（src/discord/embeds/heat.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type { HeatEvent } from "../types.js";

// 🕐 対象日（当日・翌日）のうち発表があるものを1行にまとめる
export function heatTargetLine(e: HeatEvent): string {
  const parts: string[] = [];
  const fmt = (date: string) => date.replace(/-/g, "/");
  if (e.target1.flag >= 1) parts.push(`${fmt(e.target1.date)}（当日）`);
  if (e.target2.flag >= 1) parts.push(`${fmt(e.target2.date)}（翌日）`);
  return parts.join(" / ");
}
