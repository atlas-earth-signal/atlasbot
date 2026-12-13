// ==========================================
// 🏔️ 土砂災害警戒情報の Embed
// ==========================================
// 🏔️ 土砂災害警戒情報の Embed。warning と同じ「現在有効な集合」型で、
// 通知は発表（対象市町村の新規追加）のみ。個別の解除は通知せず、
// 全解除だけを buildSedimentAllReleasedEmbed で1件にまとめる。
// 📌 地域名が取れないイベント（タイル由来で prefName/cityName が
// 「不明」）では、未判明の項目を出さず、対象を特定できていない
// 旨を本文で伝える（「不明不明」と出さない。2026-12-13 実例）

import {EmbedBuilder} from 'discord.js';
import type {SedimentEvent} from '../../domain/types.js';
import {JMA_FOOTER, setEventTimestamp} from './common.js';
import {
  isoToJstLabel,
  knownDisplayName,
  placeDisplayName,
} from '../../domain/presentation/common.js';

// ------------------------------------------
// 🏔️ 土砂災害 Embed の構築
// ------------------------------------------
export function buildSedimentEmbed(e: SedimentEvent): EmbedBuilder {
  const place = placeDisplayName(e.prefName, e.cityName);
  const embed = new EmbedBuilder()
    .setTitle(place ? `土砂災害警戒情報 ${place}` : '土砂災害警戒情報')
    .setColor(0xd32f2f)
    .setFooter({text: JMA_FOOTER});
  const pref = knownDisplayName(e.prefName);
  const city = knownDisplayName(e.cityName);
  if (pref) embed.addFields({name: '都道府県', value: pref, inline: true});
  if (city) embed.addFields({name: '対象市町村', value: city, inline: true});
  embed.addFields({
    name: '発表日時',
    value: isoToJstLabel(e.reportDatetime),
    inline: true,
  });
  const descParts: string[] = [];
  if (e.headline) descParts.push(e.headline);
  if (!place) {
    descParts.push(
      '対象市町村は特定できていません。気象庁・自治体の発表で対象地域を確認してください。',
    );
  }
  if (descParts.length > 0) embed.setDescription(descParts.join('\n'));
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}

// 📌 全解除（対象市町村が全て解除された）ときのまとめ通知
export function buildSedimentAllReleasedEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle('土砂災害警戒情報（全解除）')
    .setColor(0x43a047)
    .setFooter({text: JMA_FOOTER})
    .setDescription('土砂災害警戒情報は全ての市町村で解除されました。');
}
