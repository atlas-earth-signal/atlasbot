// ==========================================
// ⚠️ 気象警報・注意報の Embed
// ==========================================
// ⚠️ 気象警報・注意報の Embed。
// 📌 warning は「現在有効な集合」型で、通知対象になるのは発表と切替
// （重要度の変化等）のみ。個別地域の解除は通知せず、全解除だけを
// buildWarningAllReleasedEmbed で1件にまとめる（判断は DESIGN.md）。

import {EmbedBuilder} from 'discord.js';
import type {WarningEvent} from '../../domain/types.js';
import {JMA_FOOTER, setEventTimestamp, truncateText} from './common.js';
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {
  warningAreaLabel,
  warningEntryLabel,
  warningSeverityLabel,
} from '../../domain/presentation/warning.js';

export function warningColor(maxSeverity: number): number {
  if (maxSeverity >= 4) return 0x8e24aa;
  if (maxSeverity === 3) return 0xd32f2f;
  if (maxSeverity === 2) return 0xf9a825;
  return 0x757575;
}

// ⚠️ 発表中の警報・注意報を重要度ごとの行にまとめる
export function warningLines(e: WarningEvent): string[] {
  const lines: string[] = [];
  for (const sev of [4, 3, 2]) {
    const names = e.warnings
      .filter(w => w.severity === sev)
      .map(warningEntryLabel);
    if (names.length > 0) lines.push(`${names.join('、')}`);
  }
  const others = e.warnings.filter(
    w => w.severity !== 4 && w.severity !== 3 && w.severity !== 2,
  );
  if (others.length > 0) lines.push(others.map(w => w.name).join('、'));
  return lines;
}

// ------------------------------------------
// ⚠️ 警報・注意報 Embed の構築
// ------------------------------------------
// 📌 change は通知の種別: "publish" = 新規発表、"change" = 切替（続報）
export function buildWarningEmbed(
  e: WarningEvent,
  change: 'publish' | 'change' = 'publish',
): EmbedBuilder {
  const area = warningAreaLabel(e.prefName, e.areaName);
  const embed = new EmbedBuilder()
    .setTitle(
      `気象警報・注意報（${change === 'publish' ? '発表' : '切替'}）${area ? ` ${area}` : ''}`,
    )
    .setColor(warningColor(e.maxSeverity))
    .setFooter({text: JMA_FOOTER})
    .addFields({
      name: '発表日時',
      value: isoToJstLabel(e.reportDatetime),
      inline: true,
    });
  if (e.maxSeverity >= 2) {
    embed.addFields({
      name: '最大重要度',
      value: warningSeverityLabel(e.maxSeverity),
      inline: true,
    });
  }
  if (e.headline) embed.setDescription(truncateText(e.headline, 1500));
  const lines = warningLines(e);
  if (lines.length > 0) {
    embed.addFields({
      name: '発表中の警報・注意報',
      value: truncateText(lines.join('\n'), 1024),
    });
  }
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}

// 📌 全解除（発表中だった区域が全て解除された）ときのまとめ通知
export function buildWarningAllReleasedEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle('気象警報・注意報（全解除）')
    .setColor(0x43a047)
    .setFooter({text: JMA_FOOTER})
    .setDescription('発表されていた警報・注意報は全て解除されました。');
}
