// ==========================================
// 🌍 Global プロファイル用の型と時刻解釈
// ==========================================
// 📌 英語プロファイル専用の小さな契約。イベント本体の型は
// QuakeEvent（src/domain/types.ts）をそのまま使い、ここには国外地震への
// 絞り込みと時刻解釈だけを置く。

import type {QuakeEvent, TsunamiEvent} from '../types.js';

// 🔍 任意のペイロードを国外地震イベントに絞り込む。対象外
// （国外でない地震・他種別・同一性フィールドの無いもの）は null
export function asForeignQuake(value: unknown): QuakeEvent | null {
  if (typeof value !== 'object' || value === null) return null;
  const e = value as Record<string, unknown>;
  if (e.kind !== 'quake' || e.foreign !== true) return null;
  if (typeof e.key !== 'string' || typeof e.updatedAt !== 'string') return null;
  return value as unknown as QuakeEvent;
}

// PTWC 経路の津波イベントに絞り込む。CAP 原文（cap）を持ち、
// 経路に ptwc を含むものだけを対象とする（気象庁経路の津波は
// 英語プロファイルの対象外）
export function asPtwcTsunami(value: unknown): TsunamiEvent | null {
  if (typeof value !== 'object' || value === null) return null;
  const e = value as Record<string, unknown>;
  if (e.kind !== 'tsunami') return null;
  if (typeof e.key !== 'string' || typeof e.updatedAt !== 'string') return null;
  if (typeof e.cap !== 'object' || e.cap === null) return null;
  const sources = Array.isArray(e.sources) ? e.sources : [];
  if (e.source !== 'ptwc' && !sources.includes('ptwc')) return null;
  return value as unknown as TsunamiEvent;
}

// 🕐 ATLAS の時刻文字列を epoch ミリ秒に変換する。ISO 8601
// （オフセット・Z つき）と、ATLAS 表記 "YYYY/MM/DD HH:mm:ss"
// （JST）の両方を受ける。解釈できない場合は null
export function parseAtlasTime(text: string | null | undefined): number | null {
  if (!text) return null;
  const trimmed = text.trim();
  const m = /^(\d{4})\/(\d{2})\/(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(
    trimmed,
  );
  if (m) {
    const [, y, mo, d, h, mi, s] = m;
    // 📌 JST に夏時間は無いため UTC = JST - 9時間で固定できる
    return Date.UTC(+y, +mo - 1, +d, +h - 9, +mi, +s);
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

// 🕐 地震の発生時刻（epoch ミリ秒）。originTime を優先し、
// 無ければ time にフォールバックする。どちらも解釈できなければ null
export function quakeOriginMs(
  e: Pick<QuakeEvent, 'time' | 'originTime'>,
): number | null {
  return parseAtlasTime(e.originTime ?? e.time) ?? parseAtlasTime(e.time);
}
