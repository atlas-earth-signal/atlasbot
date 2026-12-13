// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（tide）
// ==========================================
// 📌 Embed（src/discord/embeds/tide.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type { TideEvent, TideStandardState } from "../types.js";

// 🏷️ 基準との位置づけの表示名
export function tideStateLabel(state: TideStandardState): string {
  switch (state) {
    case "above-level5":
      return "特別警報級の基準潮位を超過";
    case "above-level4":
      return "警報級の基準潮位を超過";
    case "below":
      return "基準潮位未満";
    default:
      return "基準潮位なし";
  }
}

// 🎨 状態ごとの色（警報級 = 赤、特別警報級 = 紫は警報系の
// 段階色に合わせる。回復は灰色）
export function tideColor(e: Pick<TideEvent, "standardState">): number {
  switch (e.standardState) {
    case "above-level5":
      return 0x8e24aa;
    case "above-level4":
      return 0xd32f2f;
    case "below":
      return 0x78909c;
    default:
      return 0x42a5f5;
  }
}
