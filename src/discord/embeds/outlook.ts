// ==========================================
// 🔭 長期見通しの Embed
// ==========================================
// 🔭 長期見通し（早期天候情報・季節予報・2週間気温予報）を
// ハブが発表単位で変換したものの Embed。系列（系統＋官署＋
// 標題＋対象周期）の初回だけが通知として届く（早期注意情報
// は定時電文の常設型のため通知対象外。）。
// 📌 表示方針: 系統・発表官署・発表日時・予報対象時刻・
// 有効期限・対象区域を項目として出し、見出しと本文を説明文
// に出すダイジェスト形式（海上予報・気象情報と同じ作法）。
// 本文は Embed の作法どおり上限で切り詰め、末尾の「…」で
// 省略が分かるようにする（黙って落とさない）。

import {EmbedBuilder} from 'discord.js';
import type {OutlookCategory, OutlookEvent} from '../../domain/types.js';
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

// 🏷️ 系統の表示名
export const OUTLOOK_CATEGORY_LABELS: Record<OutlookCategory, string> = {
  possibility: '早期注意情報',
  'early-weather': '早期天候情報',
  seasonal: '季節予報',
  'two-week': '2週間気温予報',
};

// 🎨 系統ごとの色
export function outlookColor(e: Pick<OutlookEvent, 'category'>): number {
  switch (e.category) {
    case 'early-weather':
      return 0xef6c00;
    case 'seasonal':
      return 0x26a69a;
    case 'two-week':
      return 0x5c6bc0;
    default:
      return 0x78909c;
  }
}

export function buildOutlookEmbed(e: OutlookEvent): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(knownDisplayName(e.title) ?? '見通し情報')
    .setColor(outlookColor(e))
    .setFooter({text: JMA_FOOTER})
    .addFields(
      // 📌 未知の分類コード（英語）をそのまま出さない
      {
        name: '分類',
        value: OUTLOOK_CATEGORY_LABELS[e.category] ?? '見通し情報',
        inline: true,
      },
      {name: '発表日時', value: isoToJstLabel(e.reportDatetime), inline: true},
    );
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
  const areas = formatNameList(e.areas ?? [], {maxItems: 15});
  if (areas) embed.addFields({name: '対象区域', value: areas});
  // 📢 見出しは季節予報だけが原文を持ち、それ以外は標題への
  // フォールバックのため、標題と異なる場合だけ本文と合わせて
  // 説明文に出す（海上予報と同じ作法）。本文が空の電文（確率
  // 表のみ）では説明文は付けない
  const desc = joinHeadlineAndText(
    e.headline && e.headline !== e.title ? e.headline : '',
    e.text,
  );
  if (desc) embed.setDescription(truncateText(desc, 1500));
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
