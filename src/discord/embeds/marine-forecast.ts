// ==========================================
// 🚢 海上予報の Embed
// ==========================================
// 🚢 海上予報（地方海上予報 VPCY51）をハブが電文ごとに変換
// したものの Embed。定時の発表ごとに通知する（購読は海上
// 警報と同じグループの既定 OFF で、明示的に有効化した
// チャンネルだけに届く）。
// 📌 表示方針: 予報海域と、予報時点で有効な海上警報を項目
// として出し、見出し・本文を説明文に出すダイジェスト形式。
// 予報対象時刻・有効期限も項目として出す（黙って落とさない）。

import {EmbedBuilder} from 'discord.js';
import type {MarineForecastEvent} from '../../domain/types.js';
import {groupMarineWarnings} from '../../domain/marine.js';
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
import {marineForecastColor} from '../../domain/presentation/marine-forecast.js';

export function buildMarineForecastEmbed(e: MarineForecastEvent): EmbedBuilder {
  const rawTitle = knownDisplayName(e.title) ?? '海上予報';
  const embed = new EmbedBuilder()
    .setTitle(rawTitle.includes('海上予報') ? rawTitle : `海上予報 ${rawTitle}`)
    .setColor(marineForecastColor(e))
    .setFooter({text: JMA_FOOTER})
    .addFields({
      name: '発表日時',
      value: isoToJstLabel(e.reportDatetime),
      inline: true,
    });
  const office = knownDisplayName(e.office);
  if (office) embed.addFields({name: '発表官署', value: office, inline: true});
  if (e.targetDateTime) {
    embed.addFields({
      name: '予報対象時刻',
      value: isoToJstLabel(e.targetDateTime),
      inline: true,
    });
  }
  if (e.validUntil) {
    embed.addFields({
      name: '有効期限',
      value: isoToJstLabel(e.validUntil),
      inline: true,
    });
  }
  const areas = formatNameList(e.areas ?? [], {maxItems: 15, restUnit: '海域'});
  if (areas) embed.addFields({name: '予報海域', value: areas});
  // ⚠️ 予報時点で有効な海上警報（「海上警報なし」の海域は
  // ペイロードに含まれない）。警報が無ければその旨を出す
  const groups = groupMarineWarnings(e.warnings);
  embed.addFields({
    name: '有効な海上警報',
    value:
      groups.length > 0
        ? truncateText(
            groups
              .map(
                g =>
                  `${g.name}: ${formatNameList(g.areas, {maxItems: 10, restUnit: '海域'})}`,
              )
              .join('\n'),
            1024,
          )
        : '海上警報なし',
  });
  // 📢 見出しは標題へのフォールバックがあるため、標題と異なる
  // 場合だけ本文と合わせて説明文に出す
  const desc = joinHeadlineAndText(
    e.headline && e.headline !== e.title ? e.headline : '',
    e.text,
  );
  if (desc) embed.setDescription(truncateText(desc, 1500));
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
