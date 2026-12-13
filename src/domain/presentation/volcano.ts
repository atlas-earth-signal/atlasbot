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

// ------------------------------------------
// 📍 対象市町村の正規化
// ------------------------------------------
// 📌 旧ATLASの detailAreas には先頭に火山名そのものが混入して
// いた（降灰予報の「対象火山」項目を地域として集めていた）。
// 既存DBイベントの再表示でも市町村数・列挙・未特定件数を誤ら
// ないよう、火山名（火口限定の括弧書きを落とした山名を含む）と
// 同名の要素・重複・空要素を除いた列を対象市町村として扱う。
export function volcanoTargetAreas(
  e: Pick<VolcanoEvent, 'areas' | 'volcanoName'>,
): string[] {
  const volcanoName = (e.volcanoName ?? '').trim();
  const baseName = volcanoName.replace(/（[^）]*）$/, '').trim();
  const out: string[] = [];
  for (const area of e.areas ?? []) {
    if (typeof area !== 'string') continue;
    const name = area.trim();
    if (name === '' || name === volcanoName || name === baseName) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}
