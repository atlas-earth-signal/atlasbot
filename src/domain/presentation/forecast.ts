// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（forecast）
// ==========================================
// 📌 Embed（src/discord/embeds/forecast.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import {CapitalForecast} from '../forecast.js';
import {isoToJstLabel} from './common.js';

// 気温 "11°/20°"（最低/最高）。片方だけ欠ける場合はその側を
// 「―」にし、両方欠ける場合は「―」だけを返す
export function tempRangeLabel(
  tMin: number | null,
  tMax: number | null,
): string {
  if (tMin === null && tMax === null) return '―';
  const f = (v: number | null) => (v === null ? '―' : `${Math.round(v)}°`);
  return `${f(tMin)}/${f(tMax)}`;
}

// 降水確率 "降水確率 60%"。源が公開していない場合は「降水確率 ―」
export function popLabel(popMax: number | null): string {
  return popMax === null ? '降水確率 ―' : `降水確率 ${Math.round(popMax)}%`;
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

// 日フィールドの見出し（"今日 12/7（月）"）。日付は JST の暦日と
// して曜日を計算する。日付が無ければ「今日」「明日」だけにする
export function dayFieldName(index: number, date: string | null): string {
  const base = index === 0 ? '今日' : '明日';
  if (!date) return base;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return base;
  const weekday =
    WEEKDAYS[
      new Date(
        Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])),
      ).getUTCDay()
    ];
  return `${base} ${Number(m[2])}/${Number(m[3])}（${weekday}）`;
}

// 出典と取得時刻の表記（Embed のフッターと表画像のクレジット帯で
// 同じ文面を使うための共通部品）
export function forecastFooterText(fc: CapitalForecast): string {
  const reportLabel = fc.jmaReportDatetime
    ? `・${isoToJstLabel(fc.jmaReportDatetime).slice(5)}発表`
    : '';
  return `出典: 気象庁（府県天気予報${reportLabel}）/ Open-Meteo（ECMWF IFS・GFS・気象庁 MSM/GSM）｜取得: ${isoToJstLabel(new Date(fc.fetchedAt).toISOString())}`;
}
