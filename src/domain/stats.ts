// ==========================================
// 🔢 地震イベントの集計
// ==========================================
import type {QuakeEvent} from './types.js';
import {scaleLabel} from './scale.js';

// 🕐 地震イベントの集計（/stats と日刊サマリーで共用）。
// ATLAS の保持は最大72時間のため、集計はその範囲内に限られる。
// 地震の時刻（time）は JST 表記 "YYYY/MM/DD HH:mm:ss" で保持されて
// いるため、日付の切り分けはその文字列で行う。

// 🕐 JST の "YYYY/MM/DD" を返す
export function jstDateString(d: Date): string {
  const parts = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${get('year')}/${get('month')}/${get('day')}`;
}

// 🕐 JST で見た前日の "YYYY/MM/DD"
export function yesterdayJstString(now: Date): string {
  const [y, m, d] = jstDateString(now).split('/').map(Number);
  const prev = new Date(Date.UTC(y, m - 1, d) - 24 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prev.getUTCFullYear()}/${p(prev.getUTCMonth() + 1)}/${p(prev.getUTCDate())}`;
}

// 🕐 JST の当日 0:00 に対応する epoch ミリ秒（ATLAS の since= 用）
export function jstMidnightEpochMs(dateStr: string): number {
  const [y, m, d] = dateStr.split('/').map(Number);
  return Date.UTC(y, m - 1, d) - 9 * 60 * 60 * 1000;
}

// 🕐 地震イベントの日付キー（time の日付部分）
export function quakeDayKey(e: Pick<QuakeEvent, 'time'>): string {
  return (e.time ?? '').slice(0, 10);
}

export interface QuakeStats {
  // 🔢 地震の件数
  count: number;
  // 📌 最大震度の地震（maxScale が最大のもの。同点は先に現れたもの）
  maxEvent: QuakeEvent | null;
  // 🔢 震度コードごとの件数
  scaleCounts: Map<number, number>;
  // 🔢 震度5弱以上（45 以上）の件数
  strongCount: number;
  // 🔢 M5.0 以上の件数
  bigMagnitudeCount: number;
  // 📌 最新の地震（time が最大のもの）
  latest: QuakeEvent | null;
}

// ------------------------------------------
// 🔢 地震イベントの集計
// ------------------------------------------
export function aggregateQuakes(events: QuakeEvent[]): QuakeStats {
  const scaleCounts = new Map<number, number>();
  let maxEvent: QuakeEvent | null = null;
  let latest: QuakeEvent | null = null;
  let strongCount = 0;
  let bigMagnitudeCount = 0;
  for (const e of events) {
    scaleCounts.set(e.maxScale, (scaleCounts.get(e.maxScale) ?? 0) + 1);
    if (e.maxScale >= 45) strongCount++;
    if (e.magnitude !== null && e.magnitude >= 5) bigMagnitudeCount++;
    if (!maxEvent || e.maxScale > maxEvent.maxScale) maxEvent = e;
    if (!latest || e.time > latest.time) latest = e;
  }
  return {
    count: events.length,
    maxEvent,
    scaleCounts,
    strongCount,
    bigMagnitudeCount,
    latest,
  };
}

// ------------------------------------------
// 🌍 地震イベントの出自分類
// ------------------------------------------
// 📌 日刊サマリーの集計単位。国外地震の「震度」は国内の気象庁
// 震度階級とは限らない（台湾 CWA の震度は中央気象署の階級で、
// 同じ「震度」という語でも物差しが違う）ため、国内の震度集計へ
// 混ぜない（混ぜると国外分が「震度不明」として数えられ、台湾の
// 地震が「最大震度の地震」に選ばれてしまう）。
// - domestic: 国内電文（foreign=false）。震度は気象庁震度階級
// - foreign: 国外地震（USGS / EMSC / BMKG / Wolfx / 台湾 CWA）。
//   国内の震度集計には混ぜず、マグニチュードのみで集計する
// 📌 台湾分も国外分へ含める（専用の節は作らない）。国外分は
// マグニチュード基準のため CWA の震度が表示へ混ざることはなく、
// 見出しの国内集計にも foreign=true の時点で入らない。
// リアルタイムの台湾地震の通知・描画は対象外
export type QuakeOrigin = 'domestic' | 'foreign';

// 🌍 イベントの出自を返す
export function quakeOrigin(e: QuakeEvent): QuakeOrigin {
  return e.foreign ? 'foreign' : 'domestic';
}

export interface QuakeDaySummary {
  // 🗾 国内分（気象庁震度階級）の集計
  domestic: QuakeStats;
  // 🌍 国外分（台湾を含む）の件数
  foreignCount: number;
  // 🌍 国外分（台湾を含む）の M5.0 以上の件数
  foreignBigMagnitudeCount: number;
  // 🌍 国外分（台湾を含む）で最大のマグニチュードの地震。無ければ null
  foreignLargest: QuakeEvent | null;
  // 🔢 全件数
  total: number;
}

// 🔢 日刊サマリー用に、出自ごとに分けて集計する。見出しの件数
// （件数・震度別・最大震度）は国内分だけで数え、国外分（台湾を
// 含む）はマグニチュード基準の別枠で返す
export function aggregateQuakesByOrigin(events: QuakeEvent[]): QuakeDaySummary {
  const domesticEvents: QuakeEvent[] = [];
  let foreignCount = 0;
  let foreignBigMagnitudeCount = 0;
  let foreignLargest: QuakeEvent | null = null;
  for (const e of events) {
    if (quakeOrigin(e) === 'domestic') {
      domesticEvents.push(e);
      continue;
    }
    foreignCount++;
    if (e.magnitude !== null && e.magnitude >= 5) foreignBigMagnitudeCount++;
    if (
      e.magnitude !== null &&
      (foreignLargest === null ||
        e.magnitude > (foreignLargest.magnitude ?? Number.NEGATIVE_INFINITY))
    ) {
      foreignLargest = e;
    }
  }
  return {
    domestic: aggregateQuakes(domesticEvents),
    foreignCount,
    foreignBigMagnitudeCount,
    foreignLargest,
    total: events.length,
  };
}

// 🔢 震度別の件数を1行にまとめる（震度の高い順。不明は末尾）
export function scaleCountsLine(stats: QuakeStats): string {
  const entries = [...stats.scaleCounts.entries()].sort((a, b) => {
    if (a[0] < 0) return 1;
    if (b[0] < 0) return -1;
    return b[0] - a[0];
  });
  if (entries.length === 0) return 'なし';
  return entries
    .map(([scale, n]) => `震度${scaleLabel(scale)}: ${n}件`)
    .join(' / ');
}
