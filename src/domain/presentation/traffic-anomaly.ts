// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（traffic-anomaly）
// ==========================================
// 📌 Embed（src/discord/embeds/traffic-anomaly.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {TrafficAnomalyEvent} from '../types.js';

// 📌 方向の表示名
export function trafficAnomalyDirectionLabel(direction: 'up' | 'down'): string {
  return direction === 'up' ? '上り' : '下り';
}

// 🎨 色: 発火中は橙（代理指標であり、確認済みの規制では
// ないため赤にはしない。停電・通信障害の深刻度ラダーの橙と
// 同じ正典値）。解消は緑（復旧の正典 #43a047）
export function trafficAnomalyColor(
  e: Pick<TrafficAnomalyEvent, 'released'>,
): number {
  return e.released ? 0x43a047 : 0xef6c00;
}
