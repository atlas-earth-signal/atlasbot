// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（evacuation）
// ==========================================
// 📌 Embed（src/discord/embeds/evacuation.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {EvacuationEvent} from '../types.js';

// ------------------------------------------
// ⚠️ 警戒レベルの名称と色
// ------------------------------------------
// ⚠️ 警戒レベルの名称（避難情報の区分: 3=高齢者等避難 /
// 4=避難指示 / 5=緊急安全確保）
export function evacuationLevelLabel(level: number): string {
  switch (level) {
    case 3:
      return 'レベル3 高齢者等避難';
    case 4:
      return 'レベル4 避難指示';
    case 5:
      return 'レベル5 緊急安全確保';
    default:
      return `レベル${level}`;
  }
}

// 🎨 Embed の色。発令中は警戒レベルの公式色（3=赤 / 4=紫 / 5=黒）に
// 沿い、レベルが読み取れない発令は警戒色のオレンジ、解除は
// 「終わった」ことが分かる灰色にする
export function evacuationColor(
  e: Pick<EvacuationEvent, 'status' | 'maxLevel'>,
): number {
  if (e.status === 'lifted') return 0x78909c;
  switch (e.maxLevel) {
    case 5:
      return 0x212121;
    case 4:
      return 0x8e24aa;
    case 3:
      return 0xd32f2f;
    default:
      return 0xef6c00;
  }
}
