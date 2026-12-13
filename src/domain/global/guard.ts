// ==========================================
// 🛡️ 国外地震の古さガードと直近ジャーナル
// ==========================================
// 📌 マグニチュード基準のガード。EventStateTracker.applyQuake
// は最大震度基準だが、国外地震は最大震度が常に -1（不明）のため
// 震度基準では古い系列の更新を一切通せない。国外はマグニチュード
// 基準が正しいため、英語プロファイルはこちらを使う（古い電文の
// 再配信が updatedAt を進めて届き、速報のように再投稿される
// 事故の防止）。
//
// 規則（地震ガードと同型、比較軸だけマグニチュード）:
// - 発生から60分以上経って初見のイベントは、記録だけして通知しない
// - 古い系列の更新は、これまでの最大マグニチュードを上回った場合
//   だけ通知する
// - 新しい系列の更新は、マグニチュードが同じ・下がっても通知する
//   （震源・深さ・情報源の改訂自体が新しい情報のため）

import {eventIdentity, type QuakeEvent} from '../types.js';
import {quakeOriginMs} from './types.js';

// 🕐 初見時点でこの年齢以上のイベントを「古い」とみなす境界。
// ちょうど60分は古い側に倒す
export const STALE_MS = 60 * 60 * 1000;

export type GuardDecision = 'notify' | 'skip';

interface GuardEntry {
  maxMagnitude: number | null;
}

export class QuakeGuard {
  private entries = new Map<string, GuardEntry>();

  constructor(private readonly maxEntries = 5000) {}

  // 📥 通知せずに既知として記録する（起動時のシードと、古い
  // イベントの土台記録が共有する経路）
  recordBaseline(event: QuakeEvent): void {
    const prev = this.entries.get(eventIdentity(event));
    const maxMagnitude =
      event.magnitude !== null &&
      (prev?.maxMagnitude == null || event.magnitude > prev.maxMagnitude)
        ? event.magnitude
        : (prev?.maxMagnitude ?? event.magnitude);
    this.entries.set(eventIdentity(event), {maxMagnitude});
    this.trim();
  }

  // 🔍 この配信が通知を出すべきかを判定する
  apply(event: QuakeEvent, nowMs: number = Date.now()): GuardDecision {
    const prev = this.entries.get(eventIdentity(event));
    const originMs = quakeOriginMs(event);
    // 🕐 新しいイベントと、発生時刻を解釈できないイベント
    // （ガードの対象外）は、初見・更新とも通知する。比較基準の
    // 更新は古い側の規則を正確に保つため常に行う
    if (originMs === null || nowMs - originMs < STALE_MS) {
      this.recordBaseline(event);
      return 'notify';
    }
    // 🕐 古いイベント: 初見は土台記録だけし、更新はこれまでの
    // 最大マグニチュードを上回った場合だけ通知する
    if (prev === undefined) {
      this.recordBaseline(event);
      return 'skip';
    }
    if (
      event.magnitude !== null &&
      (prev.maxMagnitude === null || event.magnitude > prev.maxMagnitude)
    ) {
      this.recordBaseline(event);
      return 'notify';
    }
    return 'skip';
  }

  private trim(): void {
    if (this.entries.size <= this.maxEntries) return;
    const excess = this.entries.size - this.maxEntries;
    let removed = 0;
    for (const key of this.entries.keys()) {
      if (removed >= excess) break;
      this.entries.delete(key);
      removed++;
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

// ------------------------------------------
// 📰 直近の国外地震ジャーナル（/latest 用）
// ------------------------------------------
// 📌 メモリ上のみ、発生時刻の新しい順。マグニチュード不明の
// イベントも保持する（/latest では "M?" と表示する）
export class QuakeJournal {
  private events = new Map<string, QuakeEvent>();

  constructor(private readonly maxEntries = 50) {}

  record(event: QuakeEvent): void {
    this.events.set(eventIdentity(event), event);
    if (this.events.size > this.maxEntries) {
      const sorted = this.sorted();
      for (const e of sorted.slice(this.maxEntries))
        this.events.delete(eventIdentity(e));
    }
  }

  private sorted(): QuakeEvent[] {
    return [...this.events.values()].sort((a, b) => {
      const ta = quakeOriginMs(a) ?? 0;
      const tb = quakeOriginMs(b) ?? 0;
      return tb - ta;
    });
  }

  latest(limit = 10): QuakeEvent[] {
    return this.sorted().slice(0, limit);
  }

  get size(): number {
    return this.events.size;
  }
}
