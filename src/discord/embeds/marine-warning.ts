// ==========================================
// 🚢 海上警報の Embed
// ==========================================
// 🚢 海上警報（全般海上警報 VPZU54/53・地方海上警報 VPCU51）を
// ハブが電文ごとに変換したものの Embed。通知は系列（系統＋
// 官署）単位の節目だけ（判定は state.ts のトラッカー）。
// 📌 表示方針: 警報は種別名ごとに海域をまとめて項目として
// 出す（ハブの見出し文は warnings から決定的に生成された
// 要約であり、同じ内容を項目の形で出すため説明文には回さ
// ない）。本文がある電文では本文を説明文に出す。有効期限も
// 項目として出す（黙って落とさない）。

import {EmbedBuilder} from 'discord.js';
import type {MarineWarningEvent} from '../../domain/types.js';
import {groupMarineWarnings} from '../../domain/marine.js';
import {JMA_FOOTER, truncateText, setEventTimestamp} from './common.js';
import {
  formatNameList,
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';
import {marineWarningColor} from '../../domain/presentation/marine-warning.js';

// 📋 発表中の海上警報の行（種別名ごとに海域をまとめる）
export function marineWarningLines(
  e: Pick<MarineWarningEvent, 'warnings'>,
): string[] {
  return groupMarineWarnings(e.warnings).map(
    g =>
      `${g.name}: ${formatNameList(g.areas, {maxItems: 10, restUnit: '海域'})}`,
  );
}

export function buildMarineWarningEmbed(e: MarineWarningEvent): EmbedBuilder {
  const rawTitle = knownDisplayName(e.title) ?? '海上警報';
  const embed = new EmbedBuilder()
    // 📌 標題だけでは警報か予報か分からないため、種別名を前置する
    .setTitle(rawTitle.includes('海上警報') ? rawTitle : `海上警報 ${rawTitle}`)
    .setFooter({text: JMA_FOOTER});
  // 📌 警報が0件の電文は全解除の締め（トラッカーが節目として
  // 通した場合だけここへ来る）。解除の形で出す
  if (!e.warnings || e.warnings.length === 0) {
    embed
      .setColor(0x43a047)
      .setDescription('発表されていた海上警報は全て解除されました。')
      .addFields({
        name: '発表日時',
        value: isoToJstLabel(e.reportDatetime),
        inline: true,
      });
    const office = knownDisplayName(e.office);
    if (office)
      embed.addFields({name: '発表官署', value: office, inline: true});
    setEventTimestamp(embed, e.reportDatetime);
    return embed;
  }
  embed.setColor(marineWarningColor(e)).addFields({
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
  const lines = marineWarningLines(e);
  if (lines.length > 0) {
    embed.addFields({
      name: '発表中の海上警報',
      value: truncateText(lines.join('\n'), 1024),
    });
  }
  if (e.text) {
    embed.setDescription(truncateText(e.text, 1500));
  }
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
