// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（flood）
// ==========================================
// 📌 Embed（src/discord/embeds/flood.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type { FloodEvent } from "../types.js";

// 📍 対象観測所の現況行（上位8件まで）
export function floodStationLines(e: FloodEvent, limit = 8): string[] {
  return (e.stations ?? []).slice(0, limit).map((s) => {
    const parts = [s.name];
    if (s.waterLevel) parts.push(`水位 ${s.waterLevel}m`);
    if (s.condition) parts.push(s.condition);
    return parts.join(" / ");
  });
}
