// ==========================================
// 🏞️ 指定河川洪水予報の Embed
// ==========================================
// 🏞️ 指定河川洪水予報の Embed。標題（title）をそのままタイトルにし、
// 解除は色と表記で示す。

import {EmbedBuilder} from 'discord.js';
import type {FloodEvent} from '../../domain/types.js';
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
import {floodStationLines} from '../../domain/presentation/flood.js';

export function floodColor(
  e: Pick<FloodEvent, 'severity' | 'cancelled'>,
): number {
  if (e.cancelled || e.severity <= 0) return 0x43a047;
  if (e.severity >= 5) return 0x8e24aa;
  if (e.severity === 4) return 0xd32f2f;
  if (e.severity === 3) return 0xef6c00;
  return 0xf9a825;
}

// ------------------------------------------
// 🏞️ 洪水予報 Embed の構築
// ------------------------------------------
export function buildFloodEmbed(e: FloodEvent): EmbedBuilder {
  const title =
    knownDisplayName(e.title) ??
    [knownDisplayName(e.river), knownDisplayName(e.category)]
      .filter(Boolean)
      .join(' ') ??
    '指定河川洪水予報';
  const embed = new EmbedBuilder()
    .setTitle(e.cancelled ? `${title}（解除）` : title)
    .setColor(floodColor(e))
    .setFooter({text: JMA_FOOTER});
  const rivers = formatNameList(e.rivers?.length ? e.rivers : [e.river], {
    maxItems: 10,
    restUnit: '河川',
  });
  if (rivers) embed.addFields({name: '対象河川', value: rivers, inline: true});
  const area = knownDisplayName(e.area);
  if (area) embed.addFields({name: '予報区域', value: area, inline: true});
  const category = knownDisplayName(e.category);
  if (category && !title.includes(category)) {
    embed.addFields({name: '種別', value: category, inline: true});
  }
  const office = knownDisplayName(e.office);
  if (office) embed.addFields({name: '発表官署', value: office, inline: true});
  embed.addFields({
    name: '発表日時',
    value: isoToJstLabel(e.reportDatetime),
    inline: true,
  });
  const desc = joinHeadlineAndText(e.headline, e.text);
  if (desc) embed.setDescription(truncateText(desc, 1200));
  const lines = floodStationLines(e);
  if (lines.length > 0) {
    const rest = (e.stations?.length ?? 0) - lines.length;
    embed.addFields({
      name: '対象観測所の現況',
      value: truncateText(
        lines.join('\n') + (rest > 0 ? `\nほか${rest}観測所` : ''),
        1024,
      ),
    });
  }
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
