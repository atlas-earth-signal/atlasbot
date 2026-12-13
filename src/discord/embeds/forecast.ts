// ==========================================
// 天気予報くらべの Embed 変換
// ==========================================
// 気象庁（公式）と数値予報モデル3つ（ECMWF / GFS / 気象庁モデル）
// の予報を、今日と明日の2日分、情報源ごとに並べる。取得できな
// かった情報源は「取得できませんでした」と明示し、降水確率を
// 公開していない気象庁モデルは「降水確率 ―」とする（他源の値で
// 埋めない）。出典と取得時刻はフッターに置く。取得時刻は
// データの取得元（ハブ経由ならハブ）の取得時刻であり、出典の
// 文面は取得経路によらず同じとする。フッターに ATLAS 編集
// 電文とは書かない。

import { EmbedBuilder } from "discord.js";
import {
  FORECAST_MODEL_IDS,
  FORECAST_MODEL_LABELS,
  WMO_WEATHER,
  type CapitalForecast,
  type JmaForecastDay,
  type ModelForecastDay,
} from "../../domain/forecast.js";
import { isoToJstLabel } from "../../domain/presentation/common.js";
import { tempRangeLabel, popLabel, dayFieldName, forecastFooterText } from "../../domain/presentation/forecast.js";

function jmaLine(day: JmaForecastDay | null): string {
  if (!day) return "気象庁（公式）: 取得できませんでした";
  const weather = day.weather ?? "―";
  return `気象庁（公式）: ${weather} / ${tempRangeLabel(day.tMin, day.tMax)} / ${popLabel(day.popMax)}`;
}

function modelLine(label: string, day: ModelForecastDay | null): string {
  if (!day) return `${label}: 取得できませんでした`;
  const weather = day.code !== null ? (WMO_WEATHER[day.code] ?? "―") : "―";
  return `${label}: ${weather} / ${tempRangeLabel(day.tMin, day.tMax)} / ${popLabel(day.popMax)}`;
}

function dayFieldValue(fc: CapitalForecast, index: 0 | 1): string {
  const lines = [jmaLine(fc.jma ? fc.jma[index] : null)];
  for (const model of FORECAST_MODEL_IDS) {
    const days = fc.models[model];
    lines.push(modelLine(FORECAST_MODEL_LABELS[model], days ? days[index] : null));
  }
  return lines.join("\n");
}

// Embed の説明文（1行だけに留める）
export const FORECAST_EMBED_DESCRIPTION =
  "複数の情報源を突き合わせた予報です（気温は最低/最高、降水確率はその日の最大値）。";

// 比較予報の Embed を組み立てる。少なくとも1源が取れていること
// は呼び出し側（コマンドハンドラ）が確認する。opts.title で標題
// を差し替え（天気日報形式）、opts.note で説明文へ注記を1行足せる
export function buildForecastEmbed(
  fc: CapitalForecast,
  opts?: { title?: string; note?: string },
): EmbedBuilder {
  const description = opts?.note
    ? `${FORECAST_EMBED_DESCRIPTION}\n${opts.note}`
    : FORECAST_EMBED_DESCRIPTION;
  const embed = new EmbedBuilder()
    .setTitle(opts?.title ?? `天気予報くらべ（${fc.capital.city}）`)
    .setColor(0x42a5f5)
    .setDescription(description)
    .addFields(
      { name: dayFieldName(0, fc.dates[0]), value: dayFieldValue(fc, 0) },
      { name: dayFieldName(1, fc.dates[1]), value: dayFieldValue(fc, 1) },
    );
  embed.setFooter({ text: forecastFooterText(fc) });
  return embed;
}
