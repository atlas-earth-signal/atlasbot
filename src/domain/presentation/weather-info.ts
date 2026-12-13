// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（weather-info）
// ==========================================
// 📌 Embed（src/discord/embeds/weather-info.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type {WeatherInfoEvent} from '../types.js';

// 🎨 分類ごとの色
export function weatherInfoColor(
  e: Pick<WeatherInfoEvent, 'category'>,
): number {
  switch (e.category) {
    case '大雨':
      return 0x5e35b1;
    case '大雪・暴風雪':
      return 0x42a5f5;
    case '台風':
      return 0xd32f2f;
    case '高温':
      return 0xef6c00;
    case '低温':
      return 0x42a5f5;
    default:
      return 0x78909c;
  }
}
