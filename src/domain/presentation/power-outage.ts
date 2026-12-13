// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（power-outage）
// ==========================================
// 📌 Embed（src/discord/embeds/power-outage.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {PowerOutageEvent} from '../types.js';

// 🎨 色: 発生中は橙（1万戸以上は赤）、復旧は緑
export function powerOutageColor(
  e: Pick<PowerOutageEvent, 'status' | 'totalHouseholds'>,
): number {
  if (e.status === 'recovered') return 0x43a047;
  return e.totalHouseholds !== null && e.totalHouseholds >= 10000
    ? 0xd32f2f
    : 0xef6c00;
}

// ------------------------------------------
// 🔢 停電戸数（合計）の表示
// ------------------------------------------
// 📌 内訳に「約10戸未満」のような未満表記が含まれる場合、合計を
// 「30戸」と断定しない。ハブ側の合計ラベルが未満を含まない形で
// 届いても、表示側で「約30戸未満」へ言い換える（2026-12-13
// 岐阜県・山口県の実例）。合計ラベル自体が未満を含む場合は原文
// のまま使う
export function powerOutageTotalLabel(
  e: Pick<
    PowerOutageEvent,
    'totalHouseholds' | 'totalHouseholdsLabel' | 'municipalities'
  >,
): string | null {
  const label = e.totalHouseholdsLabel?.trim()
    ? e.totalHouseholdsLabel.trim()
    : null;
  const hasLessThan = (e.municipalities ?? []).some(
    m => m.lessThan || (m.householdsLabel ?? '').includes('未満'),
  );
  if (!hasLessThan) return label;
  if (label?.includes('未満')) return label;
  const unit = label?.includes('軒') ? '軒' : '戸';
  const fromLabel = label ? Number(label.replace(/[^0-9]/g, '')) : Number.NaN;
  const total =
    e.totalHouseholds ??
    (Number.isFinite(fromLabel) && fromLabel > 0 ? fromLabel : null);
  if (total === null) return label;
  return `約${total.toLocaleString('ja-JP')}${unit}未満`;
}
