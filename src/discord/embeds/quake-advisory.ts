// ==========================================
// 🌏 地震関連の臨時・解説情報の Embed
// ==========================================
// 🌏 南海トラフ地震臨時情報・関連解説情報と北海道・三陸沖後発地震
// 注意情報。標題をタイトルにし、系統とキーワード（巨大地震警戒等）
// を項目で出す。本文は見出しと本文を重複なくつないで載せる。

import {EmbedBuilder} from 'discord.js';
import type {QuakeAdvisoryEvent} from '../../domain/types.js';
import {
  JMA_FOOTER,
  joinHeadlineAndText,
  truncateText,
  setEventTimestamp,
} from './common.js';
import {
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';

// 📌 電文系統の表示名
export function quakeAdvisoryCategoryLabel(category: string): string {
  switch (category) {
    case 'nankai-temporary':
      return '南海トラフ地震臨時情報';
    case 'nankai-commentary':
      return '南海トラフ地震関連解説情報';
    case 'hokkaido-sanriku':
      return '北海道・三陸沖後発地震注意情報';
    default:
      return '地震関連情報';
  }
}

// 🎨 色: 巨大地震警戒は赤、巨大地震注意と後発地震注意は橙、
// 調査中・解説は青、調査終了は緑
export function quakeAdvisoryColor(
  e: Pick<QuakeAdvisoryEvent, 'category' | 'keyword'>,
): number {
  if (e.keyword === '巨大地震警戒') return 0xd32f2f;
  if (e.keyword === '巨大地震注意') return 0xef6c00;
  if (e.keyword === '調査終了') return 0x43a047;
  if (e.category === 'hokkaido-sanriku') return 0xef6c00;
  return 0x42a5f5;
}

export function buildQuakeAdvisoryEmbed(e: QuakeAdvisoryEvent): EmbedBuilder {
  const title =
    knownDisplayName(e.title) ?? quakeAdvisoryCategoryLabel(e.category);
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(quakeAdvisoryColor(e))
    .setFooter({text: JMA_FOOTER});
  const categoryLabel = quakeAdvisoryCategoryLabel(e.category);
  if (categoryLabel) {
    embed.addFields({name: '種別', value: categoryLabel, inline: true});
  }
  const office = knownDisplayName(e.office);
  if (office) embed.addFields({name: '発表官署', value: office, inline: true});
  embed.addFields({
    name: '発表日時',
    value: isoToJstLabel(e.reportDatetime),
    inline: true,
  });
  if (e.keyword) {
    embed.addFields({
      name: 'キーワード',
      value:
        e.keyword === '巨大地震警戒' || e.keyword === '巨大地震注意'
          ? `**${e.keyword}**`
          : e.keyword,
      inline: true,
    });
  }
  const desc = joinHeadlineAndText(e.headline, e.text);
  if (desc) embed.setDescription(truncateText(desc, 1500));
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
