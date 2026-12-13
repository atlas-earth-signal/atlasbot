// ==========================================
// 🛣️ 道路規制情報の Embed
// ==========================================
// 🛣️ 国土交通省「道路情報提供システム」の通行規制一覧と NEXCO東日本
// の発表 RSS 由来の通行止め（都道府県×路線×区間が1件）。通知要否は
// 調停側（notify.ts の状態トラッカー）が決め、ここは表示だけを担う。
// 出典は気象庁ではないため、フッターは提供元に合わせる。座標は出典
// のどちらにも無いため、地図は付けない（地震関連の臨時・解説情報と
// 同じテキストのみの扱い）。

import {EmbedBuilder} from 'discord.js';
import type {
  RoadClosureCategory,
  RoadClosureEvent,
} from '../../domain/types.js';
import {safeMarkdownLink, truncateText, setEventTimestamp} from './common.js';
import {isoToJstLabel} from '../../domain/presentation/common.js';

// 📌 原因分類の表示名
export function roadClosureCategoryLabel(
  category: RoadClosureCategory,
): string {
  switch (category) {
    case 'accident':
      return '事故';
    case 'debris':
      return '落下物';
    case 'vehicle':
      return '故障車';
    case 'emergency-work':
      return '緊急工事';
    case 'weather-disaster':
      return '気象・災害';
    case 'planned-work':
      return '工事・作業';
    default:
      return 'その他';
  }
}

// 🛣️ 路線の表示名（路線番号があれば前置する。例: "E5 道央自動車道"）
export function roadClosureRoadLabel(
  e: Pick<RoadClosureEvent, 'roadName' | 'routeCode'>,
): string {
  return e.routeCode ? `${e.routeCode} ${e.roadName}` : e.roadName;
}

// 🎨 色: 解除は緑（復旧の正典 #43a047）。通行止めは、事故・気象災害・
// 緊急工事（急を要するもの）は赤、冬期通行止めは青、それ以外は橙
// （停電・通信障害の深刻度ラダーと同じ正典値で揃える）
export function roadClosureColor(
  e: Pick<RoadClosureEvent, 'status' | 'category' | 'winter'>,
): number {
  if (e.status === 'lifted') return 0x43a047;
  if (
    e.category === 'accident' ||
    e.category === 'weather-disaster' ||
    e.category === 'emergency-work'
  ) {
    return 0xd32f2f;
  }
  if (e.winter) return 0x42a5f5;
  return 0xef6c00;
}

// 📝 出典フッター（提供元で出し分ける）
export function roadClosureFooter(
  e: Pick<RoadClosureEvent, 'provider'>,
): string {
  return e.provider === 'nexco-east-rss'
    ? '出典: NEXCO東日本 発表情報｜ATLAS 編集電文'
    : '出典: 国土交通省 道路情報提供システム｜ATLAS 編集電文';
}

// 🛣️ 集約バッチのグループ名。都道府県が取れる MLIT 由来は都道府県で
// まとめ、都道府県の無い RSS 由来（高速道路のみ）は「高速道路」に
// まとめる（notify.ts のバッチキーの表示名も兼ねる）
export function roadClosureGroupLabel(
  e: Pick<RoadClosureEvent, 'prefecture'>,
): string {
  return e.prefecture ?? '高速道路';
}

export function buildRoadClosureEmbed(e: RoadClosureEvent): EmbedBuilder {
  const lifted = e.status === 'lifted';
  const road = roadClosureRoadLabel(e);
  const embed = new EmbedBuilder()
    .setTitle(lifted ? `道路規制解除 ${road}` : `道路規制情報 ${road}`)
    .setColor(roadClosureColor(e))
    .setFooter({text: roadClosureFooter(e)});
  if (lifted) {
    embed.setDescription('この区間の通行止めは解除されました。');
  }
  if (e.title) {
    embed.addFields({name: '見出し', value: truncateText(e.title, 1024)});
  }
  if (e.prefecture) {
    embed.addFields({name: '都道府県', value: e.prefecture, inline: true});
  }
  embed.addFields({name: '路線', value: road, inline: true});
  if (e.section) {
    embed.addFields({name: '区間', value: truncateText(e.section, 1024)});
  }
  if (e.direction) {
    embed.addFields({name: '方向', value: e.direction, inline: true});
  }
  embed.addFields({
    name: '原因',
    value: e.causeText
      ? `${e.causeText}（${roadClosureCategoryLabel(e.category)}）`
      : roadClosureCategoryLabel(e.category),
    inline: true,
  });
  if (e.winter) {
    embed.addFields({name: '区分', value: '冬期通行規制', inline: true});
  }
  if (e.startedAt) {
    embed.addFields({
      name: '規制開始',
      value: isoToJstLabel(e.startedAt),
      inline: true,
    });
  }
  if (e.announcedAt) {
    embed.addFields({
      name: '発表時刻',
      value: isoToJstLabel(e.announcedAt),
      inline: true,
    });
  } else if (lifted && e.updatedAt) {
    // 📌 解除の発表時刻が無い場合は、解除を確認した時刻（イベントの
    // 更新時刻）を出す。規制開始時刻を解除時刻のように見せない
    embed.addFields({
      name: '解除を確認',
      value: isoToJstLabel(e.updatedAt),
      inline: true,
    });
  }
  if (!lifted && e.liftPlannedAt) {
    embed.addFields({
      name: '解除予定',
      value: isoToJstLabel(e.liftPlannedAt),
      inline: true,
    });
  }
  if (e.lengthKm !== null) {
    embed.addFields({name: '規制延長', value: `${e.lengthKm}km`, inline: true});
  }
  if (e.note) {
    embed.addFields({name: '備考', value: truncateText(e.note, 1024)});
  }
  if (e.sourceUrl) {
    const link = safeMarkdownLink(
      e.provider === 'nexco-east-rss'
        ? 'NEXCO東日本 発表情報'
        : '道路情報提供システム',
      e.sourceUrl,
    );
    if (link) embed.addFields({name: '出典', value: link});
  }
  // 📌 フッター時刻は「この通知の時刻」にする。解除では開始時刻
  // （e.time）ではなく発表・解除確認の時刻を使う（2026-12-13 実例:
  // 解除投稿のフッターが規制開始の10:00になっていた）
  setEventTimestamp(
    embed,
    lifted
      ? (e.announcedAt ?? e.updatedAt ?? null)
      : (e.announcedAt ?? e.startedAt ?? e.time ?? null),
  );
  return embed;
}

// ------------------------------------------
// 🛣️ 都道府県単位の集約 Embed（河川の水系集約と同じ作法）
// ------------------------------------------
// 🛣️ 同じポーリングで多数の規制が同時に始まる（降雪・冬期通行止めの
// 一覧切替など）ため、notify.ts のバッチが窓（既定60秒）内に届いた
// 同じグループ・同じ状態の規制を1件にまとめてから呼ぶ。一覧には
// 全規制を載せ（上限を超えたら「ほかN件」）、情報は落とさない

// 📌 一覧に載せる規制の上限（Embed の項目値の上限に収める）
export const ROAD_CLOSURE_BATCH_MAX_LINES = 15;

// 🛣️ 集約 Embed の規制1行分
export function roadClosureBatchLine(e: RoadClosureEvent): string {
  const parts = [
    roadClosureRoadLabel(e),
    e.section,
    `（${e.causeText || roadClosureCategoryLabel(e.category)}）`,
  ];
  return parts.filter(p => p !== '').join(' ');
}

export function buildRoadClosureBatchEmbed(
  events: RoadClosureEvent[],
): EmbedBuilder {
  const first = events[0];
  const lifted = first.status === 'lifted';
  const group = roadClosureGroupLabel(first);
  const lines = events
    .slice(0, ROAD_CLOSURE_BATCH_MAX_LINES)
    .map(roadClosureBatchLine);
  if (events.length > ROAD_CLOSURE_BATCH_MAX_LINES) {
    lines.push(`ほか${events.length - ROAD_CLOSURE_BATCH_MAX_LINES}件`);
  }
  const embed = new EmbedBuilder()
    .setTitle(
      lifted
        ? `道路規制解除 ${group}（${events.length}件）`
        : `道路規制情報 ${group}（${events.length}件）`,
    )
    .setColor(lifted ? 0x43a047 : roadClosureColor(first))
    .setFooter({text: roadClosureFooter(first)})
    .setDescription(
      lifted
        ? '短時間に複数の区間で通行止めが解除されました。まとめて通知しています。'
        : '短時間に複数の区間で通行止めが始まりました。まとめて通知しています。',
    )
    .addFields({
      name: lifted ? '解除された区間' : '通行止めの区間',
      value: truncateText(lines.join('\n'), 1024),
    });
  // 📌 集約でもフッターは最も新しい発表・解除確認の時刻にする
  const latest = events
    .map(ev => ev.announcedAt ?? ev.updatedAt ?? ev.time)
    .filter((v): v is string => Boolean(v))
    .sort()
    .at(-1);
  setEventTimestamp(embed, latest ?? null);
  return embed;
}
