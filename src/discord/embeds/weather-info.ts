// ==========================================
// 🌦️ 気象情報の Embed
// ==========================================
// 🌦️ 気象情報（顕著な大雨に関する情報は linear-rain が優先する
// ため、ここに来るのはそれ以外）。線状降水帯の Embed と同じ作法で、
// 標題・発表官署・対象地域・見出し＋本文で構成する。
// 📌 未判明の分類・官署は項目ごと伏せ、対象地域は重複を落として
// 上限を超えた分を「ほかN件」で示す

import {EmbedBuilder} from 'discord.js';
import type {WeatherInfoEvent} from '../../domain/types.js';
import {
  JMA_FOOTER,
  joinHeadlineAndText,
  truncateText,
  setEventTimestamp,
} from './common.js';
import {
  formatNameList,
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';
import {weatherInfoColor} from '../../domain/presentation/weather-info.js';

export function buildWeatherInfoEmbed(e: WeatherInfoEvent): EmbedBuilder {
  const title = knownDisplayName(e.title) ?? '気象情報';
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(weatherInfoColor(e))
    .setFooter({text: JMA_FOOTER});
  const category = knownDisplayName(e.category);
  if (category) {
    embed.addFields({name: '分類', value: category, inline: true});
  }
  const office = knownDisplayName(e.office);
  if (office) embed.addFields({name: '発表官署', value: office, inline: true});
  embed.addFields({
    name: '発表日時',
    value: isoToJstLabel(e.reportDatetime),
    inline: true,
  });
  const areas = formatNameList(e.areas ?? [], {maxItems: 15});
  if (areas) embed.addFields({name: '対象地域', value: areas});
  const headline = e.headline && e.headline.trim() !== title ? e.headline : '';
  const desc = joinHeadlineAndText(headline, e.text);
  if (desc) embed.setDescription(truncateText(desc, 1500));
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
