// ==========================================
// 🔌 停電情報の Embed
// ==========================================
// 🔌 一般送配電事業者の公開ページ由来の停電情報（事業者×都道府県
// が1件）。通知要否は transition で調停側（notify.ts）が決め、
// ここは表示だけを担う。出典は事業者の公開ページであり気象庁では
// ないため、フッターは事業者名を出す。

import {EmbedBuilder} from 'discord.js';
import type {PowerOutageEvent} from '../../domain/types.js';
import {safeMarkdownLink, truncateText, setEventTimestamp} from './common.js';
import {
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';
import {
  powerOutageColor,
  powerOutageTotalLabel,
} from '../../domain/presentation/power-outage.js';
import {
  powerOutageDiffLines,
  type PowerOutageDiffEntry,
} from '../../domain/power-outage-diff.js';

export const POWER_OUTAGE_MUNICIPALITY_LIMIT = 15;

// 📍 市区町村ごとの行（市区町村名＋戸数ラベル）
export function powerOutageMunicipalityLines(
  e: PowerOutageEvent,
  limit = POWER_OUTAGE_MUNICIPALITY_LIMIT,
): string[] {
  return (e.municipalities ?? [])
    .slice(0, limit)
    .map(m => (m.householdsLabel ? `${m.name}: ${m.householdsLabel}` : m.name));
}

// ------------------
// 停電 Embed の構築
// ------------------
// diff は前回投稿との市区町村別差分（新たに / 増加 / 継続 / 復旧）。
// 渡された場合だけバッジつきで表示し、渡されなければ従来表示になる
export function buildPowerOutageEmbed(
  e: PowerOutageEvent,
  diff?: readonly PowerOutageDiffEntry[],
): EmbedBuilder {
  const recovered = e.status === 'recovered';
  const pref = knownDisplayName(e.prefName);
  const utility = knownDisplayName(e.utilityName);
  const embed = new EmbedBuilder()
    .setTitle(`${recovered ? '停電復旧' : '停電情報'}${pref ? ` ${pref}` : ''}`)
    .setColor(powerOutageColor(e))
    .setFooter({
      text: `出典: ${utility ?? '電力会社'} 停電情報｜ATLAS 編集電文`,
    });
  if (utility) embed.addFields({name: '事業者', value: utility, inline: true});
  if (pref) embed.addFields({name: '都道府県', value: pref, inline: true});
  if (recovered) {
    embed.setDescription('県内の停電は復旧しました。');
    // ------------------
    // 復旧した市区町村もバッジで示す。
    // ------------------
    if (diff && diff.length > 0) {
      const lines = powerOutageDiffLines(diff, POWER_OUTAGE_MUNICIPALITY_LIMIT);
      const rest = diff.length - lines.length;
      embed.addFields({
        name: `復旧した市区町村（${diff.length}件）`,
        value: truncateText(
          lines.join('\n') + (rest > 0 ? `\nほか${rest}市区町村` : ''),
          1024,
        ),
      });
    }
  } else {
    const totalLabel = powerOutageTotalLabel(e);
    if (totalLabel) {
      embed.addFields({
        name: '停電戸数（合計）',
        value: totalLabel,
        inline: true,
      });
    }
    if (diff && diff.length > 0) {
      // ------------------
      // バッジつき一覧（復旧分も末尾に含む）。
      // ------------------
      const lines = powerOutageDiffLines(diff, POWER_OUTAGE_MUNICIPALITY_LIMIT);
      const rest = diff.length - lines.length;
      const body = lines.join('\n') + (rest > 0 ? `\nほか${rest}市区町村` : '');
      embed.addFields({
        name: `市区町村別の状況（停電中${e.municipalities.length}件）`,
        value: truncateText(body, 1024),
      });
    } else {
      const lines = powerOutageMunicipalityLines(e);
      if (lines.length > 0) {
        const rest = (e.municipalities?.length ?? 0) - lines.length;
        const body =
          lines.join('\n') + (rest > 0 ? `\nほか${rest}市区町村` : '');
        embed.addFields({
          name: `停電中の市区町村（${e.municipalities.length}件）`,
          value: truncateText(body, 1024),
        });
      }
    }
  }
  if (e.reportedAt) {
    embed.addFields({
      name: '出典時点',
      value: isoToJstLabel(e.reportedAt),
      inline: true,
    });
  }
  if (e.sourceUrl) {
    const link = safeMarkdownLink(
      `${utility ?? '電力会社'} 停電情報`,
      e.sourceUrl,
    );
    if (link) embed.addFields({name: '出典', value: link});
  }
  setEventTimestamp(embed, e.reportedAt ?? (e.time || null));
  return embed;
}
