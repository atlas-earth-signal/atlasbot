// ==========================================
// 📌 イベントの重複排除
// ==========================================
// 📌 ATLAS は SSE 再接続時に保持イベントを全て再生し、切断時は REST の
// since= 補完でも同じイベントが届くため、同一内容の再配信を抑える
// 必要がある。判定単位は (同一性, updatedAt): 同じイベントでも
// updatedAt が進んだものは続報として通知対象に戻す。
// 🆔 同一性は安定 ID (id) を正とし、ID の無いハブのイベントだけ
// key で見る (types.ts の eventIdentity)。ハブの key は統合で付け
// 替わりうるため、key のままでは付け替えのたびに未見扱いになって
// 二重投稿する (2026-12-03 伊勢湾 M2.6 の事例。ハブ側の仕様)
// 💾 既見の状態はファイルへ永続化できる (任意)。再起動直後の
// seed (最新200件) だけでは防御に隙間があるためで、保存先は
// 購読ファイルと同じ場所の dedupe-state.json (summary 等の状態
// ファイルと同じ作法)

import {mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {eventIdentity, type AtlasEventBase} from '../types.js';
import {describeError} from '../../platform/log.js';

// 💾 重複排除の状態ファイルの場所 (購読ファイルと同じフォルダ)
export function dedupeStatePath(subscriptionsFile: string): string {
  return join(dirname(subscriptionsFile), 'dedupe-state.json');
}

// 💾 永続化の指定 (ファイルパスとログ出力先)
export interface DedupePersistenceOptions {
  filePath: string;
  log?: (message: string) => void;
}

// 💾 保存の間引き間隔 (ミリ秒)。mark のたびに書くと投稿バーストで
// ディスクを叩き続けるため、変更をまとめてから書く
const SAVE_DEBOUNCE_MS = 2000;

export class DedupeTracker {
  private seen = new Map<string, string>();
  private readonly maxEntries: number;
  private readonly filePath?: string;
  private readonly log: (message: string) => void;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  constructor(maxEntries = 5000, persistence?: DedupePersistenceOptions) {
    this.maxEntries = maxEntries;
    this.filePath = persistence?.filePath;
    this.log = persistence?.log ?? (() => {});
    if (this.filePath) this.load();
  }

  // 🔍 このイベントを通知すべきか（未見、または既通知より新しい更新か）
  shouldNotify(event: AtlasEventBase): boolean {
    const prev = this.seen.get(eventIdentity(event));
    if (prev === undefined) return true;
    return event.updatedAt > prev;
  }

  // 📦 通知済み（または再生で確認済み）として記録する
  mark(event: AtlasEventBase): void {
    const identity = eventIdentity(event);
    const prev = this.seen.get(identity);
    /* ------------------
       古い版の再生で記録を巻き戻さない（巻き戻すと中間の版が
       未見に戻って再投稿される）。あわせて挿入順を新しくし、
       活発に更新される系列が古い記録として間引かれないように
       する。
       ------------------ */
    const next =
      prev !== undefined && prev > event.updatedAt ? prev : event.updatedAt;
    this.seen.delete(identity);
    this.seen.set(identity, next);
    this.trim();
    this.scheduleSave();
  }

  // 📡 初回接続時の再生分など、通知せずに既見として取り込む
  seed(events: Iterable<AtlasEventBase>): void {
    for (const e of events) this.mark(e);
  }

  get size(): number {
    return this.seen.size;
  }

  // 📌 上限を超えた分を挿入順に古いものから間引く（Map は挿入順を保持する）
  private trim(): void {
    if (this.seen.size <= this.maxEntries) return;
    const excess = this.seen.size - this.maxEntries;
    let removed = 0;
    for (const key of this.seen.keys()) {
      if (removed >= excess) break;
      this.seen.delete(key);
      removed++;
    }
  }

  // 💾 保存済みの既見状態を読み込む。ファイルが無い・壊れている
  // 場合は空から始める (seed が土台として残るため致命的ではない)
  private load(): void {
    try {
      const raw = JSON.parse(readFileSync(this.filePath!, 'utf-8')) as {
        entries?: unknown;
      };
      if (!Array.isArray(raw.entries)) return;
      for (const pair of raw.entries.slice(-this.maxEntries * 2)) {
        if (
          Array.isArray(pair) &&
          typeof pair[0] === 'string' &&
          typeof pair[1] === 'string'
        ) {
          this.seen.set(pair[0], pair[1]);
        }
      }
      this.trim();
    } catch {
      // 初回起動 (ファイル無し) や破損時は空から始める
    }
  }

  // 💾 変更をまとめて保存する (デバウンス)。タイマーはプロセスの
  // 終了を妨げない
  private scheduleSave(): void {
    if (!this.filePath) return;
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, SAVE_DEBOUNCE_MS);
    this.saveTimer.unref?.();
  }

  // 💾 未保存の変更を今すぐ書き出す (終了時・テスト用)。一時ファイル
  // へ書いてから rename する (書き込み途中の終了で壊れた状態を
  // 次回に持ち越さない。src/store.ts と同じ作法)
  flush(): void {
    if (!this.filePath || !this.dirty) return;
    this.dirty = false;
    try {
      mkdirSync(dirname(this.filePath), {recursive: true});
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(
        tmp,
        JSON.stringify({
          version: 1,
          savedAt: new Date().toISOString(),
          entries: [...this.seen],
        }) + '\n',
      );
      renameSync(tmp, this.filePath);
    } catch (err) {
      /*
       * ------------------
       * 保存失敗時は未保存のまま残し、次回に再試行する
       * ------------------
       */
      this.dirty = true;
      this.log(`重複排除の状態保存に失敗しました: ${describeError(err)}`);
    }
  }
}
