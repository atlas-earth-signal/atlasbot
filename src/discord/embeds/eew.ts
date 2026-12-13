// ==========================================
// 🚨 緊急地震速報（EEW）の Embed
// ==========================================
// 🚨 緊急地震速報（EEW）の Embed。
// 📝 出典表記は「｜」区切り・括弧なしの確立書式。

import {EmbedBuilder} from 'discord.js';
import type {EewEvent} from '../../domain/types.js';
import {setEventTimestamp} from './common.js';
import {knownDisplayName} from '../../domain/presentation/common.js';
import {
  scaleLabel,
  scaleRangeLabel,
  depthLabel,
  magnitudeLabel,
} from '../../domain/scale.js';
import {lgRangeLabel} from './lg.js';

export const EEW_WARN_FOOTER =
  '出典: 気象庁 緊急地震速報（警報）｜ATLAS 編集電文';
export const EEW_FORECAST_FOOTER =
  '出典: 気象庁 緊急地震速報（予報）｜ATLAS 編集電文';

// 📌 行動ガイド（確立仕様の3段階）。推定最大震度で出し分ける:
// - 45以上（5弱〜）: 強い揺れへの備え
// - 40（震度4）: 中間の文言
// - 30以下: 注意のみ
// - 不明（-1）: 警報なら強い側、予報なら注意のみ
// 取消報では行動ガイドを出さない（空文字）。
export function eewActionGuide(
  e: Pick<EewEvent, 'cancel' | 'isWarn' | 'estScale'>,
): string {
  if (e.cancel) return '';
  if (e.estScale >= 45)
    return '強い揺れに備え、頭を守り安全な場所へ移動してください。';
  if (e.estScale === 40)
    return 'やや強い揺れに備えてください。落下物に注意し、頭を守ってください。';
  if (e.estScale > 0) return '揺れに注意してください。';
  return e.isWarn
    ? '強い揺れに備え、頭を守り安全な場所へ移動してください。'
    : '揺れに注意してください。';
}

// 📌 Embed の色。警報と、予報でも推定震度5弱以上は赤。予報で震度4以下
// （不明を含む）は橙、取消は緑
export function eewColor(
  e: Pick<EewEvent, 'cancel' | 'isWarn' | 'estScale'>,
): number {
  if (e.cancel) return 0x43a047;
  if (e.isWarn) return 0xd32f2f;
  return e.estScale >= 45 ? 0xd32f2f : 0xef6c00;
}

// 📍 細分区域ごとの予想震度を1行にまとめる（予想の高い順に上位8件まで）
export function areaScaleLine(e: EewEvent, limit = 8): string {
  if (e.areaScales.length === 0) return '';
  const sorted = [...e.areaScales].sort((a, b) => b.scale - a.scale);
  const parts = sorted.slice(0, limit).map(a => {
    // 📳 区域ごとの予想長周期地震動階級がある場合は震度の後ろに併記する
    const lg =
      a.lgFrom !== null && a.lgFrom !== undefined
        ? `（長周期 ${lgRangeLabel(a.lgFrom, a.lgTo)}）`
        : '';
    return `${a.name} ${scaleRangeLabel(a.scale, a.scaleTo)}${lg}`;
  });
  const rest = sorted.length - parts.length;
  return parts.join(' / ') + (rest > 0 ? ` ほか${rest}地域` : '');
}

// ------------------------------------------
// 🚨 EEW Embed の構築
// ------------------------------------------
export function buildEewEmbed(e: EewEvent): EmbedBuilder {
  const serialLabel = e.serial !== null ? `第${e.serial}報` : '';
  const finalLabel = e.isFinal ? '（最終報）' : '';
  const title = e.cancel
    ? '緊急地震速報（取消）'
    : `緊急地震速報（${e.isWarn ? '警報' : '予報'}）${serialLabel ? ` ${serialLabel}` : ''}${finalLabel}`;
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(eewColor(e))
    .setFooter({text: e.isWarn ? EEW_WARN_FOOTER : EEW_FORECAST_FOOTER})
    .addFields({name: '発生時刻', value: e.originTime, inline: true});
  if (e.time && e.time !== e.originTime) {
    embed.addFields({name: '発表時刻', value: e.time, inline: true});
  }
  // 📌 未判明の項目は「不明」と書かず項目ごと伏せる（地震情報と同じ作法）
  const hypocenter = knownDisplayName(e.hypocenter);
  if (hypocenter)
    embed.addFields({name: '震源', value: hypocenter, inline: true});
  if (e.estScale > 0) {
    embed.addFields({
      name: '予想最大震度',
      value: scaleLabel(e.estScale),
      inline: true,
    });
  }
  if (e.estMagnitude !== null) {
    embed.addFields({
      name: '推定マグニチュード',
      value: magnitudeLabel(e.estMagnitude),
      inline: true,
    });
  }
  if (e.depthKm !== null) {
    embed.addFields({name: '深さ', value: depthLabel(e.depthKm), inline: true});
  }
  const guide = eewActionGuide(e);
  if (guide) embed.setDescription(guide);
  // 📳 予想長周期地震動階級（イベント最大）。震度階級とは別の尺度
  // のため、震度のラベル表は使わず素の整数で出す（仕様.6）
  if (!e.cancel && e.lgForecast) {
    embed.addFields({
      name: '予想長周期地震動',
      value: lgRangeLabel(e.lgForecast.from, e.lgForecast.to),
      inline: true,
    });
  }
  const line = areaScaleLine(e);
  if (line) embed.addFields({name: '各地の予想震度', value: line});
  setEventTimestamp(embed, e.originTime);
  return embed;
}
