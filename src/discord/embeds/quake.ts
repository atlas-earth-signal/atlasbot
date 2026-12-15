// ==========================================
// 🌍 地震情報の Embed
// ==========================================
// 🌍 地震情報の Embed。
// 📝 出典表記は「｜」区切り・括弧なしの確立書式（国内は
// 気象庁・P2P地震情報、国外は実際の提供機関。attribution.ts）。

import {EmbedBuilder} from 'discord.js';
import type {QuakeEvent} from '../../domain/types.js';
import {setEventTimestamp, truncateText} from './common.js';
import {
  scaleLabel,
  depthLabel,
  magnitudeLabel,
  TSUNAMI_KIND_TEXTS,
} from '../../domain/scale.js';
import {regionLabel} from '../../domain/regions.js';
import {lgClassLabel} from './lg.js';
import {quakeFooterText} from '../../domain/attribution.js';
import {displayHypocenter, displayPrefName} from '../../domain/cwa-text.js';
import {quakeTopPoints} from '../../domain/quake-points.js';

export const QUAKE_FOOTER = '出典: 気象庁・P2P地震情報｜ATLAS 編集電文';

// 🌊 津波の見通し（domesticTsunami の原文キー）の表示文。
// 📌 正規対応表（TSUNAMI_KIND_TEXTS、scale.ts）から取る。地図
// パネル（reportTsunamiText）も同じ表の同じ行を使うため、同じ値に
// 違う語が出ることはない。
// 📌 国外イベントの "Unknown" は「情報が無い」の意味（津波情報を
// 含まないデータセット由来）なので「情報なし」とする
// （地図パネル側も同じ規則）
// 📌 表に無い値は原文（英語の列挙値）を出さず、"Unknown" と同じ
// 文へ倒す（国内は「調査中」、国外は「情報なし」）。ハブの語彙は
// 閉じているため通常は到達しないが、表自体に原文漏れの経路を
// 残さない（原文フォールバックは置かず、番兵の役割は語彙列挙の
// 回帰テストが担う）
export function tsunamiKindLabel(kind: string, foreign = false): string {
  if (foreign && (kind === 'Unknown' || !TSUNAMI_KIND_TEXTS[kind]))
    return '情報なし';
  return TSUNAMI_KIND_TEXTS[kind]?.embed ?? TSUNAMI_KIND_TEXTS.Unknown.embed;
}

// 📌 地震 Embed の見出し（発表段階に応じた情報名）。
// 震度速報（ScalePrompt）の段階では震源・マグニチュード・深さがまだ
// 無く、詳細報（震源・震度情報）とは別物として読める必要がある
export function quakeKindLabel(e: QuakeEvent): string {
  if (e.foreign) return '国外地震情報';
  return e.issueType === 'ScalePrompt' ? '震度速報' : '震源・震度情報';
}

// 📌 震度速報の段階かどうか（震源・規模・深さがまだ届いていない）
export function isQuakePromptStage(e: QuakeEvent): boolean {
  return !e.foreign && e.issueType === 'ScalePrompt';
}

// 📌 詳細報の段階かどうか（震源・震度情報／各地の震度情報。震源・
// マグニチュード・深さが揃い、震度速報の内容を置き換えられる段階）
export function isQuakeDetailStage(e: QuakeEvent): boolean {
  return (
    !e.foreign &&
    (e.issueType === 'ScaleAndDestination' || e.issueType === 'DetailScale')
  );
}

// 📍 震源地名が判明しているか。ハブ側変換は未判明時にプレースホルダ
// 「不明」を入れるため、空文字と併せて「不明」も未判明として扱う
export function hypocenterKnown(e: QuakeEvent): boolean {
  const name = e.hypocenter?.trim() ?? '';
  return name !== '' && name !== '不明';
}

export function quakeColor(maxScale: number): number {
  if (maxScale >= 45) return 0xd32f2f;
  if (maxScale === 40) return 0xef6c00;
  if (maxScale === 30) return 0xf9a825;
  if (maxScale > 0) return 0x42a5f5;
  return 0x757575;
}

// 📍 都道府県別の最大震度を1行にまとめる（上位10件まで）
export function prefScaleLine(e: QuakeEvent, limit = 10): string {
  // 📌 「、」で連結された都道府県名（国外イベントで複数県が1件に
  // 結合されたもの）は1都道府県として表示しない
  // （保存済みデータ向けの表示ガード）
  const prefs = e.prefScales.filter(p => !p.pref.includes('、'));
  if (prefs.length === 0) return '';
  const parts = prefs
    .slice(0, limit)
    .map(p => `${displayPrefName(e, p.pref)} ${scaleLabel(p.scale)}`);
  const rest = prefs.length - parts.length;
  return parts.join(' / ') + (rest > 0 ? ` ほか${rest}都道府県` : '');
}

// ------------------------------------------
// 🌍 地震 Embed の構築
// ------------------------------------------
export function buildQuakeEmbed(e: QuakeEvent): EmbedBuilder {
  // 📌 国外地震は見出しに地域を併記する（震源地名だけでは
  // どのあたりの地震か分からないため。）
  const region = e.foreign ? regionLabel(e.lat, e.lon) : null;
  const label = e.foreign ? `国外地震情報（${region}）` : quakeKindLabel(e);
  // 📌 震源地名が未判明の段階ではタイトルに付けない（「地震情報 不明」
  // のようなプレースホルダ入りの見出しにしない）
  const title = hypocenterKnown(e) ? `${label} ${displayHypocenter(e)}` : label;
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(quakeColor(e.maxScale))
    .setFooter({text: quakeFooterText(e)})
    .addFields({
      name: '発生時刻',
      value: e.foreign && e.originTime ? e.originTime : e.time,
      inline: true,
    });
  // 📌 発表時刻も併記する（発生と発表を取り違えないため）
  if (e.announcedTime && e.announcedTime !== e.time) {
    embed.addFields({name: '発表時刻', value: e.announcedTime, inline: true});
  }
  // 📌 国外で震度観測が無いイベント（maxScale は -1 の番兵値）は
  // 「最大震度 不明」を出さず、地域と規模で伝える
  // ------------------
  // 最大震度が未確定の段階では「不明」を出さず項目を伏せる。
  // ------------------
  if (e.maxScale > 0) {
    embed.addFields({
      name: '最大震度',
      value: scaleLabel(e.maxScale),
      inline: true,
    });
  }
  if (region !== null) {
    embed.addFields({name: '地域', value: region, inline: true});
  }
  // 📌 未判明の項目は「不明」と書かず、項目ごと出さない（震度速報の
  // 段階ではマグニチュード・深さがまだ無いのが通常の状態のため）
  if (e.magnitude !== null) {
    embed.addFields({
      name: 'マグニチュード',
      value: magnitudeLabel(e.magnitude),
      inline: true,
    });
  }
  if (e.depthKm !== null) {
    embed.addFields({name: '深さ', value: depthLabel(e.depthKm), inline: true});
  }
  embed.addFields({
    name: '津波',
    value: tsunamiKindLabel(e.tsunamiKind, e.foreign),
    inline: true,
  });
  const line = prefScaleLine(e);
  if (line) embed.addFields({name: '各地の最大震度', value: line});
  // ------------------
  // 最大震度を観測した地点の一覧。
  // ------------------
  // 分布図（カード画像）と重複する追随投稿は作らず、本文に要約を
  // 載せる。地点数が多い場合は上位だけを示し残りを件数で要約する
  const topPoints = quakeTopPoints(e);
  if (topPoints) {
    embed.addFields({
      name: topPoints.fieldName,
      value: truncateText(topPoints.value, 1024),
    });
  }
  // 📳 観測された長周期地震動（VXSE62 由来がある場合のみ）。最大階級
  // と区域別の内訳を出す。階級は震度とは別の 1〜4 の素の整数
  if (e.lg) {
    embed.addFields({
      name: '最大長周期地震動',
      value: lgClassLabel(e.lg.maxLgInt),
      inline: true,
    });
    const lgAreas = [...e.lg.areas].sort((a, b) => b.maxLgInt - a.maxLgInt);
    if (lgAreas.length > 0) {
      const parts = lgAreas
        .slice(0, 10)
        .map(a => `${a.name} ${lgClassLabel(a.maxLgInt)}`);
      const rest = lgAreas.length - parts.length;
      embed.addFields({
        name: '各地の長周期地震動',
        value: parts.join(' / ') + (rest > 0 ? ` ほか${rest}区域` : ''),
      });
    }
  }
  if (e.foreign && e.tsunamiText) embed.setDescription(e.tsunamiText);
  // 📳 有感報告 (BMKG の Dirasakan) は津波の見通しではないため、
  // 津波コメント (説明文) へは混ぜず専用の項目で出す
  // （別フィールドで届く）
  if (e.feltText)
    embed.addFields({name: '有感情報', value: e.feltText.slice(0, 1024)});
  setEventTimestamp(embed, e.foreign && e.originTime ? e.originTime : e.time);
  return embed;
}
