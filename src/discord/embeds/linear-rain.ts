// ==========================================
// 🌧️ 顕著な大雨に関する情報（線状降水帯）の Embed
// ==========================================
// 🌧️ 顕著な大雨に関する情報（線状降水帯）の Embed。標題をタイトルに
// し、構造化された対象地域が無い電文では title / headline の原文で
// 地域を表す（ATLAS の保持方針どおり）。

import {EmbedBuilder} from 'discord.js';
import type {LinearRainEvent} from '../../domain/types.js';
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

// ------------------------------------------
// 🌧️ 線状降水帯 Embed の構築
// ------------------------------------------
export function buildLinearRainEmbed(e: LinearRainEvent): EmbedBuilder {
  const baseTitle = knownDisplayName(e.title) ?? '顕著な大雨に関する情報';
  const firstArea = knownDisplayName(e.areas?.[0]);
  const embed = new EmbedBuilder()
    .setTitle(
      firstArea && !baseTitle.includes(firstArea)
        ? `${baseTitle} ${firstArea}`
        : baseTitle,
    )
    .setColor(0x5e35b1)
    .setFooter({text: JMA_FOOTER});
  const office = knownDisplayName(e.office);
  if (office) embed.addFields({name: '発表官署', value: office, inline: true});
  embed.addFields({
    name: '発表日時',
    value: isoToJstLabel(e.reportDatetime),
    inline: true,
  });
  const areas = formatNameList(e.areas ?? [], {maxItems: 15});
  if (areas) embed.addFields({name: '対象地域', value: areas});
  const desc = joinHeadlineAndText(e.headline, e.text);
  if (desc) embed.setDescription(truncateText(desc, 1500));
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
