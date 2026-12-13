// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（telecom-outage）
// ==========================================
// 📌 Embed（src/discord/embeds/telecom-outage.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {TelecomOutageEvent, TelecomOutageStatus} from '../types.js';

// 📶 状態の日本語ラベル。ハブの英語値をそのまま出さず、既知の
// 値は必ずこの表で訳す（未知の値はクライアント各面の作法に
// 合わせ原文のまま通す）
export const TELECOM_OUTAGE_STATUS_LABELS: Record<string, string> = {
  degraded: '利用しづらい',
  down: '利用不可',
  recovered: '復旧',
};

export function telecomOutageStatusLabel(
  status: TelecomOutageStatus | string,
): string {
  // 📌 未知の英語値をそのまま出さない
  return TELECOM_OUTAGE_STATUS_LABELS[status] ?? '状態を確認中';
}

// 🎨 色（通信障害の色の正典。DESIGN.mdに明記）:
// 利用不可（down）は赤 #d32f2f、利用しづらい（degraded）は
// 橙 #ef6c00、復旧（recovered）は緑 #43a047。停電情報の
// 深刻度ラダーと同じ値で、クライアント各面が先行して採用した
// パレットと一致させる
export function telecomOutageColor(
  e: Pick<TelecomOutageEvent, 'status'>,
): number {
  if (e.status === 'recovered') return 0x43a047;
  if (e.status === 'down') return 0xd32f2f;
  return 0xef6c00;
}
