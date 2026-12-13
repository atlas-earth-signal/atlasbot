// ==========================================
// 🌪️ 竜巻注意情報の Embed
// ==========================================
// 🌪️ 竜巻注意情報の Embed。目撃情報付き（VPHW51）はタイトルで示す。

import {EmbedBuilder} from 'discord.js';
import type {TornadoEvent} from '../../domain/types.js';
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
// 🌪️ 竜巻 Embed の構築
// ------------------------------------------
export function buildTornadoEmbed(e: TornadoEvent): EmbedBuilder {
  const firstArea = knownDisplayName(e.areas?.[0]);
  const baseTitle = e.witnessed
    ? '竜巻注意情報（目撃情報あり）'
    : '竜巻注意情報';
  const embed = new EmbedBuilder()
    .setTitle(firstArea ? `${baseTitle} ${firstArea}` : baseTitle)
    .setColor(0xe64a19)
    .setFooter({text: JMA_FOOTER})
    .addFields({
      name: '発表日時',
      value: isoToJstLabel(e.reportDatetime),
      inline: true,
    });
  const office = knownDisplayName(e.office);
  if (office) embed.addFields({name: '発表官署', value: office, inline: true});
  if (e.validUntil) {
    embed.addFields({
      name: '有効期限',
      value: isoToJstLabel(e.validUntil),
      inline: true,
    });
  }
  const areas = formatNameList(e.areas ?? [], {maxItems: 15});
  if (areas) embed.addFields({name: '対象地域', value: areas});
  const desc = joinHeadlineAndText(e.headline, e.text);
  if (desc) embed.setDescription(truncateText(desc, 1200));
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
