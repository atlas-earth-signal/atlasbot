// ==========================================
// 🌊 津波情報の Embed
// ==========================================
// 🌊 津波情報の Embed。
// 📝 出典表記は「｜」区切り・括弧なしの確立書式。

import {EmbedBuilder} from 'discord.js';
import type {TsunamiEvent} from '../../domain/types.js';
import {setEventTimestamp} from './common.js';
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {tsunamiGradeLabel} from '../../domain/presentation/tsunami.js';

export const TSUNAMI_FOOTER =
  '出典: 気象庁・P2P地震情報（津波情報）｜ATLAS 編集電文';

// PTWC 経路の出典表記。「気象庁・P2P地震情報」の固定文は
// PTWC（太平洋津波警報センター）の速報には誤った帰属になるため、
// 経路で出し分ける
export const TSUNAMI_PTWC_FOOTER =
  '出典: PTWC（Pacific Tsunami Warning Center）｜ATLAS 編集電文';

// PTWC 経路の津波イベントかどうか。CAP 原文（cap）を持つか、
// 取り込み経路に ptwc が含まれるかで判定する
export function isPtwcTsunami(e: TsunamiEvent): boolean {
  if (e.cap) return true;
  if (e.source === 'ptwc') return true;
  return Array.isArray(e.sources) && e.sources.includes('ptwc');
}

// イベントの経路に応じた出典フッター。PTWC 以外は固定文
export function tsunamiFooterText(e: TsunamiEvent): string {
  return isPtwcTsunami(e) ? TSUNAMI_PTWC_FOOTER : TSUNAMI_FOOTER;
}

// CAP の代表 info（先頭の1件）。cap が無ければ null
export function ptwcPrimaryInfo(e: TsunamiEvent) {
  return e.cap?.infos?.[0] ?? null;
}

// Discord のフィールド値上限（1024文字）に収める
function truncateFieldValue(text: string): string {
  return text.length > 1024 ? text.slice(0, 1021) + '…' : text;
}

// PTWC の震源パラメータ行（規模・深さ・震源地名）。cap.quake が
// 無ければ null
export function ptwcQuakeLine(e: TsunamiEvent): string | null {
  const q = e.cap?.quake;
  if (!q) return null;
  const parts: string[] = [];
  if (q.magnitude !== null) {
    parts.push(
      `M${q.magnitude.toFixed(1)}${q.magnitudeType ? `（${q.magnitudeType}）` : ''}`,
    );
  }
  if (q.depthKm !== null) parts.push(`深さ ${q.depthKm}km`);
  const head = parts.join(' / ');
  const lines = [head, q.locationName ?? ''].filter(s => s !== '');
  return lines.length > 0 ? lines.join('\n') : null;
}

// PTWC の指示文。CAP-TSU の定型プレースホルダ "N/A" は指示では
// ないため表示しない（原文は cap に保持されたまま）
export function ptwcInstructionText(e: TsunamiEvent): string | null {
  const text = ptwcPrimaryInfo(e)?.instruction;
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (trimmed === '' || trimmed === 'N/A') return null;
  return trimmed;
}

export function tsunamiColor(
  e: Pick<TsunamiEvent, 'cancelled' | 'grade'>,
): number {
  if (e.cancelled) return 0x43a047;
  switch (e.grade) {
    case 'MajorWarning':
      return 0x6a1b9a;
    case 'Warning':
      return 0xd32f2f;
    case 'Watch':
      return 0xf9a825;
    default:
      return 0x42a5f5;
  }
}

// 📍 予報区ごとの行（グレード・予想高さ・到達予想）。上位15件まで
export function tsunamiAreaLines(e: TsunamiEvent, limit = 15): string[] {
  return e.areas.slice(0, limit).map(a => {
    const parts = [`${a.name}: ${tsunamiGradeLabel(a.grade)}`];
    if (a.maxHeightLabel) parts.push(`予想 ${a.maxHeightLabel}`);
    if (a.arrivalLabel) parts.push(`第1波到達 ${a.arrivalLabel}`);
    if (a.firstHeightCondition) parts.push(a.firstHeightCondition);
    return parts.join(' / ');
  });
}

// 🌊 観測値の行（地点・沖合/沿岸・高さ・観測時刻）。上位15件まで
export function tsunamiObservationLines(e: TsunamiEvent, limit = 15): string[] {
  return (e.observations ?? []).slice(0, limit).map(o => {
    const place = o.offshore ? `${o.station}（沖合）` : `${o.station}（沿岸）`;
    return `${place}: ${o.heightLabel} / 観測 ${isoToJstLabel(o.observedAt)}`;
  });
}

// ------------------------------------------
// 🌊 津波 Embed の構築
// ------------------------------------------
export function buildTsunamiEmbed(e: TsunamiEvent): EmbedBuilder {
  const ptwc = isPtwcTsunami(e);
  const embed = new EmbedBuilder()
    .setTitle(e.cancelled ? '津波情報（解除）' : tsunamiGradeLabel(e.grade))
    .setColor(tsunamiColor(e))
    .setFooter({text: tsunamiFooterText(e)})
    .addFields({name: '発表時刻', value: e.time, inline: true});
  // PTWC 経路: CAP の見出しを説明文に、震源パラメータと本文・
  // 指示文を原文（英語）のまま載せる。機械翻訳はしない。
  // 見出しが無い速報では本文を説明文に回し、本文の項目は
  // 見出しと本文の両方がある場合だけ出す（重複させない）
  const info = ptwc ? ptwcPrimaryInfo(e) : null;
  if (ptwc && info?.headline) embed.setDescription(info.headline);
  else if (ptwc && info?.description) embed.setDescription(info.description);
  if (ptwc) {
    const quakeLine = ptwcQuakeLine(e);
    if (quakeLine) {
      embed.addFields({name: '震源', value: truncateFieldValue(quakeLine)});
    }
  }
  const lines = tsunamiAreaLines(e);
  if (lines.length > 0) {
    const rest = e.areas.length - lines.length;
    const body = lines.join('\n') + (rest > 0 ? `\nほか${rest}区域` : '');
    embed.addFields({name: '対象区域', value: truncateFieldValue(body)});
  }
  if (ptwc && info?.headline && info?.description) {
    embed.addFields({
      name: '本文',
      value: truncateFieldValue(info.description),
    });
  }
  if (ptwc) {
    const instruction = ptwcInstructionText(e);
    if (instruction) {
      embed.addFields({name: '指示', value: truncateFieldValue(instruction)});
    }
  }
  // 🌊 観測値（沿岸・沖合の観測情報がある場合のみ）。地点・高さ・
  // 観測時刻を出し、沖合観測はその旨を明示する
  const obs = tsunamiObservationLines(e);
  if (obs.length > 0) {
    const rest = (e.observations?.length ?? 0) - obs.length;
    const body = obs.join('\n') + (rest > 0 ? `\nほか${rest}地点` : '');
    embed.addFields({name: '観測値', value: truncateFieldValue(body)});
  }
  // PTWC の取消報で見出しがある場合は見出しが説明文になるため、
  // 解除文は見出しが無い場合だけに使う
  if (e.cancelled && !(ptwc && info?.headline)) {
    embed.setDescription('津波警報・注意報は解除されました。');
  }
  setEventTimestamp(embed, e.time);
  return embed;
}
