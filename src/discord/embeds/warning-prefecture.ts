// ==========================================
// 気象警報・注意報の都道府県単位 Embed
// ==========================================
// ------------------
// 同一都道府県の警報更新を1件のメッセージへ集約する。
// ------------------
// 区域ごとのイベントを都道府県単位でまとめ、更新は既存メッセージの
// 編集で反映する（調停は notify.ts）。解除時はその旨を同じ
// メッセージへ編集反映し、新規投稿を増やさない。
import {EmbedBuilder} from 'discord.js';
import type {WarningEvent} from '../../domain/types.js';
import {JMA_FOOTER, setEventTimestamp, truncateText} from './common.js';
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {
  warningAreaLabel,
  warningSeverityLabel,
} from '../../domain/presentation/warning.js';
import {warningColor, warningLines} from './warning.js';

// ------------------
// 都道府県単位で集約できる警報かどうか
// ------------------
// 都道府県名が取れないイベントは集約せず、従来の区域単位投稿へ倒す
export function warningPrefectureKey(e: WarningEvent): string | null {
  const pref = (e.prefName ?? '').trim();
  if (!pref || pref === '不明') return null;
  return pref;
}

// ------------------
// 区域一覧の並び
// ------------------
// 重要度の高い区域を先に、同じ重要度では区域名順に並べる
function sortedAreas(events: readonly WarningEvent[]): WarningEvent[] {
  return [...events].sort(
    (a, b) =>
      b.maxSeverity - a.maxSeverity ||
      a.areaName.localeCompare(b.areaName, 'ja'),
  );
}

// ------------------
// 都道府県単位の警報 Embed
// ------------------
// events はその都道府県で現在発表中の区域イベント全件。
// change は直近の更新の種別（発表 / 切替）で見出しに反映する
export function buildWarningPrefectureEmbed(
  prefName: string,
  events: readonly WarningEvent[],
  change: 'publish' | 'change',
): EmbedBuilder {
  const areas = sortedAreas(events);
  const maxSeverity = areas.reduce((max, e) => Math.max(max, e.maxSeverity), 0);
  const latest = areas.reduce(
    (acc, e) => (e.reportDatetime > acc ? e.reportDatetime : acc),
    '',
  );
  const embed = new EmbedBuilder()
    .setTitle(
      `気象警報・注意報（${change === 'publish' ? '発表' : '切替'}） ${prefName}`,
    )
    .setColor(warningColor(maxSeverity))
    .setFooter({text: JMA_FOOTER});
  if (latest) {
    embed.addFields({
      name: '発表日時',
      value: isoToJstLabel(latest),
      inline: true,
    });
  }
  if (maxSeverity >= 2) {
    embed.addFields({
      name: '最大重要度',
      value: warningSeverityLabel(maxSeverity),
      inline: true,
    });
  }
  // ------------------
  // 区域ごとの発表内容を1項目にまとめる。
  // ------------------
  const lines = areas.map(e => {
    const area = warningAreaLabel(e.prefName, e.areaName) || e.areaName;
    const warnings = warningLines(e).join('、');
    return warnings ? `${area}: ${warnings}` : area;
  });
  if (lines.length > 0) {
    embed.addFields({
      name: `発表中の区域（${areas.length}区域）`,
      value: truncateText(lines.join('\n'), 1024),
    });
  }
  const headline = areas.find(e => e.headline)?.headline;
  if (headline) embed.setDescription(truncateText(headline, 1500));
  if (latest) setEventTimestamp(embed, latest);
  return embed;
}

// ------------------
// 都道府県内の警報が全て解除されたときの Embed
// ------------------
// 既存メッセージをこの内容へ編集して解除を反映する
export function buildWarningPrefectureReleasedEmbed(
  prefName: string,
): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle(`気象警報・注意報（解除） ${prefName}`)
    .setColor(0x43a047)
    .setFooter({text: JMA_FOOTER})
    .setDescription(
      `${prefName}に発表されていた警報・注意報は全て解除されました。`,
    );
}
