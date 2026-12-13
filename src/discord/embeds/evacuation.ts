// ==========================================
// 🏠 避難情報の Embed
// ==========================================
// 🏠 自治体が発表する避難情報（ATLAS が都道府県の防災ポータルから
// 取り込む）。地図は付けず、警戒レベル・対象地区・対象世帯数/人数・
// 出典リンクで構成する。解除はハブ側が市区町村単位に1回だけ
// status: "lifted" のイベントとして配信するため、警報系のような
// 「全解除を1件にまとめる」集約は Bot 側では行わない。

import {EmbedBuilder} from 'discord.js';
import type {EvacuationEvent} from '../../domain/types.js';
import {
  EVACUATION_FOOTER,
  safeMarkdownLink,
  truncateText,
  setEventTimestamp,
} from './common.js';
import {
  knownDisplayName,
  placeDisplayName,
} from '../../domain/presentation/common.js';
import {
  evacuationLevelLabel,
  evacuationColor,
} from '../../domain/presentation/evacuation.js';

// ------------------------------------------
// 📋 対象地区の表示
// ------------------------------------------
// 📋 対象地区の表示行の上限。地区が数百件になる市区町村（横浜市
// など）でも Embed に収まるよう、件数は見出しに出して本文は
// 先頭だけに絞る
export const EVACUATION_DISTRICT_LIMIT = 10;

// 📍 対象地区の表示行（地区名＋ポータル原表記の区分名）
export function evacuationDistrictLines(
  e: EvacuationEvent,
  limit: number = EVACUATION_DISTRICT_LIMIT,
): string[] {
  return (e.districts ?? [])
    .slice(0, limit)
    .map(d => (d.category ? `${d.name}（${d.category}）` : d.name));
}

// ------------------------------------------
// 🏠 避難情報 Embed の構築
// ------------------------------------------
export function buildEvacuationEmbed(e: EvacuationEvent): EmbedBuilder {
  const lifted = e.status === 'lifted';
  const place = placeDisplayName(e.prefName, e.cityName);
  const embed = new EmbedBuilder()
    .setTitle(
      `${lifted ? '避難情報 解除' : '避難情報'}${place ? ` ${place}` : ''}`,
    )
    .setColor(evacuationColor(e))
    .setFooter({text: EVACUATION_FOOTER});
  // ⚠️ 非公式ソース（将来のフォールバック経路）のイベントは、
  // 公式発表と取り違えないよう Embed 内で明示する
  if (!e.official) {
    embed.addFields({
      name: '⚠️ 非公式ソース',
      value:
        'この情報は公式ポータル由来ではありません。避難の判断は自治体・都道府県の公式発表を確認してください',
    });
  }
  if (!lifted && e.maxLevel !== null) {
    embed.addFields({
      name: '警戒レベル',
      value: evacuationLevelLabel(e.maxLevel),
      inline: true,
    });
  }
  if (e.totalHouseholds !== null) {
    embed.addFields({
      name: '対象世帯数',
      value: `${e.totalHouseholds.toLocaleString('ja-JP')}世帯`,
      inline: true,
    });
  }
  if (e.totalPeople !== null) {
    embed.addFields({
      name: '対象人数',
      value: `${e.totalPeople.toLocaleString('ja-JP')}人`,
      inline: true,
    });
  }
  const districts = e.districts ?? [];
  if (districts.length > 0) {
    const lines = evacuationDistrictLines(e);
    const rest = districts.length - lines.length;
    const value = lines.join('\n') + (rest > 0 ? `\nほか${rest}地区` : '');
    embed.addFields({
      name: `対象地区（${districts.length}地区）`,
      value: truncateText(value, 1024),
    });
  }
  // 📌 見出しと発表時刻は混ぜず、時刻の種類が分かる項目名で出す
  const headline = knownDisplayName(e.headline);
  if (headline)
    embed.addFields({name: '発表内容', value: truncateText(headline, 1024)});
  if (e.announcedAt)
    embed.addFields({name: '発表時刻', value: e.announcedAt, inline: true});
  if (e.sourceUrl) {
    // 🔗 出典ラベルは由来に合わせる。公式ポータル由来は
    // 「<都道府県>防災ポータル」、非公式フォールバック（Yahoo!天気・
    // 災害）由来は媒体名そのものにする
    const pref = knownDisplayName(e.prefName);
    const sourceLabel = e.official
      ? `${pref ?? ''}防災ポータル`
      : 'Yahoo!天気・災害';
    const link = safeMarkdownLink(sourceLabel, e.sourceUrl);
    if (link) embed.addFields({name: '出典', value: link});
  }
  setEventTimestamp(embed, e.announcedAt ?? (e.time || null));
  return embed;
}
