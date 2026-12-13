// ==========================================
// 🏞️ 河川観測値の Embed
// ==========================================
// 🏞️ 河川観測値の Embed。SSE へは基準水位との比較状態（levelState）の
// 遷移時だけ配信され、Bot 側では氾濫注意水位超過以上への「悪化」
// だけを通知する（state.ts の判定。低下・回復は通知せず、
// クールダウンと水系単位の集約を持つ）。
// ⚠️ 値は速報値（未精査）であり、その旨を本文に明記する。

import {EmbedBuilder} from 'discord.js';
import type {RiverEvent} from '../../domain/types.js';
import {RIVER_FOOTER, setEventTimestamp, truncateText} from './common.js';
import {knownDisplayName} from '../../domain/presentation/common.js';
import {riverColor} from '../../domain/presentation/river.js';

// 🌊 設定されている基準水位だけを1行にまとめる
export function riverThresholdLine(e: RiverEvent): string {
  const t = e.thresholds;
  const parts: string[] = [];
  if (t.standby !== null) parts.push(`水防団待機 ${t.standby}m`);
  if (t.caution !== null) parts.push(`氾濫注意 ${t.caution}m`);
  if (t.refuge !== null) parts.push(`避難判断 ${t.refuge}m`);
  if (t.danger !== null) parts.push(`氾濫危険 ${t.danger}m`);
  if (t.flood !== null) parts.push(`氾濫発生 ${t.flood}m`);
  return parts.join(' / ');
}

// ------------------------------------------
// 🏞️ 河川 Embed の構築
// ------------------------------------------
export function buildRiverEmbed(e: RiverEvent): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(`${e.riverName} ${e.stationName}（${e.levelState}）`)
    .setColor(riverColor(e.stateSeverity))
    .setFooter({text: RIVER_FOOTER})
    .setDescription(
      '値は速報値（未精査）です。正式な観測値は国土交通省の水文水質データベース等で確認してください。',
    )
    .addFields({name: '観測時刻', value: e.observedAt, inline: true});
  const system = knownDisplayName(e.systemName);
  if (system) embed.addFields({name: '水系', value: system, inline: true});
  if (e.metric === 'level') {
    embed.addFields({
      name: '現在水位',
      value: e.value !== null ? `${e.value}m` : '欠測',
      inline: true,
    });
    const line = riverThresholdLine(e);
    if (line) embed.addFields({name: '基準水位', value: line});
  } else {
    const parts: string[] = [];
    if (e.value !== null) parts.push(`時間雨量 ${e.value}mm`);
    if (e.rain10m !== null) parts.push(`10分雨量 ${e.rain10m}mm`);
    embed.addFields({
      name: '雨量',
      value: parts.length > 0 ? parts.join(' / ') : '欠測',
      inline: true,
    });
  }
  setEventTimestamp(embed, e.observedAt);
  return embed;
}

// ------------------------------------------
// 🌊 水系単位の集約 Embed
// ------------------------------------------
// 🌊 同一水系で短時間に悪化した観測所を1件にまとめた Embed。
// notify.ts のバッチが、窓（既定60秒）内に届いた悪化を水系ごとに
// 集めてから呼ぶ。並びは深刻度の高い順で、地図は最も深刻な
// 観測所のものを notify.ts 側が付ける（一覧側は全観測所を載せる）

// 📌 一覧に載せる観測所の上限（Embed の項目値の上限に収める）
export const RIVER_BATCH_MAX_STATIONS = 15;

// 🌊 集約 Embed の観測所1行分
export function riverBatchStationLine(e: RiverEvent): string {
  const value =
    e.metric === 'level'
      ? e.value !== null
        ? `現在 ${e.value}m`
        : '欠測'
      : e.value !== null
        ? `時間雨量 ${e.value}mm`
        : '欠測';
  return `${e.riverName} ${e.stationName}: ${e.levelState}（${value}）`;
}

export function buildRiverBatchEmbed(events: RiverEvent[]): EmbedBuilder {
  const sorted = [...events].sort((a, b) => b.stateSeverity - a.stateSeverity);
  const worst = sorted[0];
  const lines = sorted
    .slice(0, RIVER_BATCH_MAX_STATIONS)
    .map(riverBatchStationLine);
  if (sorted.length > RIVER_BATCH_MAX_STATIONS) {
    lines.push(
      `ほか${sorted.length - RIVER_BATCH_MAX_STATIONS}観測所でも悪化しています`,
    );
  }
  const embed = new EmbedBuilder()
    .setTitle(
      `${worst.systemName || worst.riverName} 河川水位の悪化（${sorted.length}観測所）`,
    )
    .setColor(riverColor(worst.stateSeverity))
    .setFooter({text: RIVER_FOOTER})
    .setDescription(
      '同一水系で短時間に悪化した観測所をまとめて通知しています。値は速報値（未精査）です。正式な観測値は国土交通省の水文水質データベース等で確認してください。',
    )
    .addFields(
      {name: '最も深刻な状態', value: worst.levelState, inline: true},
      {name: '対象観測所', value: truncateText(lines.join('\n'), 1024)},
    );
  const system = knownDisplayName(worst.systemName);
  if (system) embed.addFields({name: '水系', value: system, inline: true});
  // 📌 フッターは最も新しい観測時刻にする
  const latest = sorted
    .map(ev => ev.observedAt)
    .filter(Boolean)
    .sort()
    .at(-1);
  setEventTimestamp(embed, latest ?? worst.observedAt);
  return embed;
}
