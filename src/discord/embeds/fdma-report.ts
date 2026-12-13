// ==========================================
// 🚒 災害被害報（消防庁）の Embed
// ==========================================
// 🚒 消防庁「災害情報」の被害報（災害ごとの被害状況報告 PDF）を
// ハブが1災害1イベントに変換したものの Embed。最新値型のため
// 通知は新規災害と被害数値が変わった報だけ（判定は state.ts の
// トラッカー）。地図は付けない（ペイロードに空間情報が無く、
// 被害の分布図を推測で描かない）。
// 📌 表示方針: 合計の被害数値を全項目出し、都道府県別は人的・
// 住家被害の大きい順に要約する（残りは件数で示し、黙って
// 落とさない）。避難指示等の状況と災害対策本部等の設置状況も
// 項目として出し、原文 PDF へのリンクを必ず添える（数値は
// 速報値で後の報で訂正されうるため）。
// 📌 出典は消防庁の「災害情報」。ATLAS が PDF を解釈・変換した
// 編集データであるため ATLAS 編集電文と明示する（FDMA_FOOTER）。

import {EmbedBuilder} from 'discord.js';
import type {
  FdmaDamageRow,
  FdmaEvacuationRow,
  FdmaReportEvent,
} from '../../domain/types.js';
import {safeMarkdownLink, setEventTimestamp, truncateText} from './common.js';
import {isoToJstLabel} from '../../domain/presentation/common.js';

// 🚒 消防庁被害報の出典フッター
export const FDMA_FOOTER = '出典: 消防庁 災害情報（被害報）｜ATLAS 編集電文';

// 🎨 被害報の色（確定情報の重みとして深い赤）
export const FDMA_REPORT_COLOR = 0xb71c1c;

// 🔢 数値の桁区切り（住家被害など5桁以上になりうるため）
function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

// 📋 被害数値の項目定義（ラベル・単位）。合計行・都道府県行で
// 共通に使う
const DAMAGE_ITEMS: {
  key: keyof FdmaDamageRow & string;
  label: string;
  unit: string;
}[] = [
  {key: 'deaths', label: '死者', unit: '人'},
  {key: 'deathsRelated', label: '災害関連死', unit: '人'},
  {key: 'missing', label: '行方不明者', unit: '人'},
  {key: 'injuredSerious', label: '重傷者', unit: '人'},
  {key: 'injuredMinor', label: '軽傷者', unit: '人'},
  {key: 'injuredTotal', label: '負傷者計', unit: '人'},
  {key: 'humanTotal', label: '人的被害計', unit: '人'},
  {key: 'housesDestroyed', label: '全壊', unit: '棟'},
  {key: 'housesHalfDestroyed', label: '半壊', unit: '棟'},
  {key: 'housesFloodAbove', label: '床上浸水', unit: '棟'},
  {key: 'housesFloodBelow', label: '床下浸水', unit: '棟'},
  {key: 'housesPartial', label: '一部破損', unit: '棟'},
  {key: 'housesTotal', label: '住家被害計', unit: '棟'},
];

// 📋 被害数値の項目行（記載のある項目だけを「死者 2人」の形で
// 並べる。null = 未報告は出さず、出典が明示した 0 は出す）
export function fdmaDamageLines(
  row: FdmaDamageRow,
  keys?: (typeof DAMAGE_ITEMS)[number]['key'][],
): string[] {
  const items = keys
    ? DAMAGE_ITEMS.filter(i => keys.includes(i.key))
    : DAMAGE_ITEMS;
  return items
    .filter(i => row[i.key] !== null)
    .map(i => `${i.label} ${fmt(row[i.key] as number)}${i.unit}`);
}

// 📋 被害数値の要約行（項目行を「・」でつないだ1行形）
export function fdmaDamageSummary(
  row: FdmaDamageRow,
  keys?: (typeof DAMAGE_ITEMS)[number]['key'][],
): string {
  return fdmaDamageLines(row, keys).join('・');
}

// 📋 都道府県別の被害の要約行。人的被害計の降順（未報告は末尾）
// で先頭だけを出し、残りは件数で示す（黙って落とさない）。
// 行の表示は主要4項目（死者・行方不明者・負傷者計・住家被害計）
// に絞る（全項目は合計行と PDF が担う）
export function fdmaPrefectureLines(e: FdmaReportEvent, max = 8): string[] {
  const keys = ['deaths', 'missing', 'injuredTotal', 'housesTotal'] as const;
  const rows = e.damage.prefectures
    .filter(r => keys.some(k => r[k] !== null))
    .slice()
    .sort(
      (a, b) =>
        (b.humanTotal ?? -1) - (a.humanTotal ?? -1) ||
        (b.housesTotal ?? -1) - (a.housesTotal ?? -1),
    );
  const lines = rows
    .slice(0, max)
    .map(r => `${r.name}: ${fdmaDamageSummary(r, [...keys])}`);
  const rest = rows.length - lines.length;
  if (rest > 0) lines.push(`ほか ${rest} 都府県`);
  return lines;
}

// 📋 避難指示等の1群（緊急安全確保 / 避難指示）の要約。
// 記載のある項目だけを並べ、全て null の群は null を返す
function fdmaEvacuationGroup(
  row: FdmaEvacuationRow,
  prefix: 'emergency' | 'instruction',
  label: string,
): string | null {
  const parts: string[] = [];
  const municipalities = row[`${prefix}Municipalities`];
  const households = row[`${prefix}Households`];
  const persons = row[`${prefix}Persons`];
  if (municipalities !== null) parts.push(`${fmt(municipalities)}市区町村`);
  if (households !== null) parts.push(`${fmt(households)}世帯`);
  if (persons !== null) parts.push(`${fmt(persons)}人`);
  return parts.length > 0 ? `${label}: ${parts.join('・')}` : null;
}

// 📋 避難指示等の状況の行。注記（全て解除など）があればそれを
// 先に置き、合計行があれば2群の合計を、無ければ対象の都道府県
// 名を出す（都道府県ごとの内訳数値は PDF が担う）
export function fdmaEvacuationLines(e: FdmaReportEvent): string[] {
  const lines: string[] = [];
  if (e.evacuation.note) lines.push(e.evacuation.note);
  if (e.evacuation.total) {
    for (const group of [
      fdmaEvacuationGroup(e.evacuation.total, 'emergency', '緊急安全確保'),
      fdmaEvacuationGroup(e.evacuation.total, 'instruction', '避難指示'),
    ]) {
      if (group) lines.push(group);
    }
  }
  if (
    lines.length === (e.evacuation.note ? 1 : 0) &&
    e.evacuation.prefectures.length > 0
  ) {
    lines.push(`対象: ${e.evacuation.prefectures.map(r => r.name).join('、')}`);
  }
  return lines;
}

// 📋 災害対策本部等の設置状況の行。設置・廃止の時点は出典表記
// （月日時分）のまま出す
export function fdmaHqLines(e: FdmaReportEvent, max = 10): string[] {
  const lines = e.hq.slice(0, max).map(h => {
    const moments: string[] = [];
    if (h.established) moments.push(`${h.established.text} 設置`);
    if (h.abolished) moments.push(`${h.abolished.text} 廃止`);
    const body = h.body ?? '災害対策本部等';
    return moments.length > 0
      ? `${h.prefecture}: ${body}（${moments.join('、')}）`
      : `${h.prefecture}: ${body}`;
  });
  const rest = e.hq.length - lines.length;
  if (rest > 0) lines.push(`ほか ${rest} 件`);
  return lines;
}

// ------------------------------------------
// 🚒 災害被害報 Embed の構築
// ------------------------------------------
export function buildFdmaReportEmbed(e: FdmaReportEvent): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(truncateText(e.title, 256))
    .setColor(FDMA_REPORT_COLOR)
    .setFooter({text: FDMA_FOOTER})
    .addFields(
      {name: '報数', value: `第${e.reportNo}報`, inline: true},
      {name: '公表日時', value: isoToJstLabel(e.publishedAt), inline: true},
    );
  if (e.issuer) {
    embed.addFields({name: '発行', value: e.issuer, inline: true});
  }
  // 🚒 被害の合計（記載のある項目は全て出す）
  const totalLines = fdmaDamageLines(e.damage.total);
  embed.addFields({
    name: '被害の合計',
    value:
      totalLines.length > 0
        ? truncateText(totalLines.join('\n'), 1024)
        : '被害数値の記載はありません（未報告）',
  });
  // 🗾 都道府県別の被害（主要項目の要約）
  const prefLines = fdmaPrefectureLines(e);
  if (prefLines.length > 0) {
    embed.addFields({
      name: `都道府県別の被害（${e.damage.prefectures.length}都府県）`,
      value: truncateText(prefLines.join('\n'), 1024),
    });
  }
  // 🏃 避難指示等の状況
  const evacLines = fdmaEvacuationLines(e);
  if (evacLines.length > 0) {
    embed.addFields({
      name: '避難指示等の状況',
      value: truncateText(evacLines.join('\n'), 1024),
    });
  }
  // 🏢 災害対策本部等の設置状況
  const hqLines = fdmaHqLines(e);
  if (hqLines.length > 0) {
    embed.addFields({
      name: `災害対策本部等の設置状況（${e.hq.length}件）`,
      value: truncateText(hqLines.join('\n'), 1024),
    });
  }
  // 🔗 原文 PDF（数値は速報値で訂正されうるため必ず添える）
  if (e.sourceUrl) {
    const link = safeMarkdownLink('被害報 PDF（消防庁）', e.sourceUrl);
    if (link) embed.addFields({name: '出典', value: link});
  }
  setEventTimestamp(embed, e.publishedAt);
  return embed;
}
