// ==========================================
// 🌧️ 記録的短時間大雨情報の Embed
// ==========================================
// 🌧️ 記録的短時間大雨情報の Embed。雨量の種別（観測 / 解析雨量）は
// 見出し文の文面上の区別を ATLAS が保持したもので、そのまま示す。

import {EmbedBuilder} from 'discord.js';
import type {RecordRainEvent} from '../../domain/types.js';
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
import {rainfallTypeLabel} from '../../domain/presentation/record-rain.js';

// ------------------------------------------
// 🌧️ 記録的短時間大雨 Embed の構築
// ------------------------------------------
export function buildRecordRainEmbed(e: RecordRainEvent): EmbedBuilder {
  const firstArea = knownDisplayName(e.areas?.[0]);
  const embed = new EmbedBuilder()
    .setTitle(
      firstArea ? `記録的短時間大雨情報 ${firstArea}` : '記録的短時間大雨情報',
    )
    .setColor(0x5e35b1)
    .setFooter({text: JMA_FOOTER})
    .addFields({
      name: '発表日時',
      value: isoToJstLabel(e.reportDatetime),
      inline: true,
    });
  const office = knownDisplayName(e.office);
  if (office) embed.addFields({name: '発表官署', value: office, inline: true});
  const station = knownDisplayName(e.station);
  if (station) embed.addFields({name: '地点', value: station, inline: true});
  if (e.rainfallLabel) {
    const type = rainfallTypeLabel(e.rainfallType);
    embed.addFields({
      name: '雨量（1時間）',
      value: type ? `${e.rainfallLabel}（${type}）` : e.rainfallLabel,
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
