// ==========================================
// 📡 ATLASクライアント（REST・SSE 接続）
// ==========================================
// 📌 ATLASクライアント。
// 🌐 REST: /v1/status、/v1/events（since= 補完・/quake 用）、/v1/master/*
// 📡 SSE: /v1/stream を購読し、切断時は REST で取りこぼしを回収してから
//   再接続する（指数バックオフ）。
// 📌 イベントの通知可否（重複排除・初回再生の扱い）は呼び出し側
// （Notifier）が決める。ここでは「再生中かどうか」を添えて渡す。

import type {AtlasEventBase, AtlasStatus, MasterDatasetInfo} from '../types.js';
import {parseSseFrames} from './sse.js';
import {describeError} from '../../platform/log.js';

// ------------------------------------------
// 📡 クライアント設定
// ------------------------------------------
export interface AtlasClientOptions {
  // 🌐 接続先 ATLAS ハブのベース URL
  baseUrl: string;
  // 📌 認証トークン（Authorization: Bearer で送る）
  token: string;
  // 📌 テストで HTTP 境界を差し替えるための注入（既定は global fetch）
  fetchFn?: typeof fetch;
  // 📡 イベント受信時のコールバック。replay=true は接続直後の再生分
  onEvent?: (
    event: AtlasEventBase,
    opts: {replay: boolean},
  ) => void | Promise<void>;
  // 📡 初回接続で ready フレームより前に届く再生分（起動前の履歴）を
  // 専用に受けるコールバック。指定した場合、初回接続の再生分は
  // onEvent ではなくこちらへ渡る（2回目以降の接続の再生分は
  // 通常イベントとして onEvent
  // へ渡る）。省略時は全て onEvent へ渡る
  onReplay?: (event: AtlasEventBase) => void | Promise<void>;
  // 📡 接続状態が変わったときのコールバック
  onConnectionChange?: (connected: boolean) => void;
  // 📝 ログ出力先（省略時は無出力）
  log?: (message: string) => void;
  /*
   * ------------------
   * REST取得のタイムアウト（ミリ秒、既定30000）
   * ------------------
   */
  requestTimeoutMs?: number;
}

const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 60000;
// 📄 REST 回収のページング上限 (1ページ200件 × 100ページ)。
// ハブの保持上限 (23,500件) を全て辿っても届く範囲に置く
const MAX_RECOVERY_PAGES = 100;
/* ------------------
   REST応答とSSEフレームの上限。マスターデータは数MB級のため
   余裕を持たせつつ、改行の来ないストリームや異常に大きい
   応答でメモリを圧迫しない範囲に置く。
   ------------------ */
const MAX_REST_BYTES = 64 * 1024 * 1024;
const MAX_SSE_BUFFER_CHARS = 16 * 1024 * 1024;

// ------------------------------------------
// 📡 ATLAS クライアント本体
// ------------------------------------------
export class AtlasClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: typeof fetch;
  private readonly onEvent?: AtlasClientOptions['onEvent'];
  private readonly onReplay?: AtlasClientOptions['onReplay'];
  private readonly onConnectionChange?: AtlasClientOptions['onConnectionChange'];
  private readonly log: (message: string) => void;
  private readonly requestTimeoutMs: number;

  private abort: AbortController | null = null;
  private running = false;
  private connectedNow = false;
  // 🕐 最後に受け取ったイベントの updatedAt（REST 補完の since= に使う）
  private lastUpdatedAt: string | null = null;
  // ⚠️ 解釈できなかったフレームの累計（ログの間引きに使う）
  private brokenFrames = 0;
  // 🌱 seedFromRest で初回同期済みかどうか。済みの場合は start() の
  // 初回ループでも REST 回収（catchUp）を先に行う
  private seeded = false;
  // 📡 初回接続の ready フレームをまだ見ていないかどうか。
  // onReplay への振り分けはこの間だけ（ATLAS Global と同じ意味論）
  private replayPending = true;
  // 📥 onEvent へ渡したイベントの累計（/status 等の診断用）
  private deliveredEvents = 0;
  /*
   * ------------------
   * 直近のSSE接続が確立した時刻（バックオフ復帰の判定用）
   * ------------------
   */
  private connectedAtMs = 0;

  constructor(opts: AtlasClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.onEvent = opts.onEvent;
    this.onReplay = opts.onReplay;
    this.onConnectionChange = opts.onConnectionChange;
    this.log = opts.log ?? (() => {});
    this.requestTimeoutMs =
      opts.requestTimeoutMs !== undefined &&
      Number.isFinite(opts.requestTimeoutMs) &&
      opts.requestTimeoutMs > 0
        ? opts.requestTimeoutMs
        : 30000;
  }

  get connected(): boolean {
    return this.connectedNow;
  }

  // 📥 onEvent へ渡したイベントの累計
  get eventsReceived(): number {
    return this.deliveredEvents;
  }

  get lastSeenUpdatedAt(): string | null {
    return this.lastUpdatedAt;
  }

  private headers(): Record<string, string> {
    return {Authorization: `Bearer ${this.token}`};
  }

  /* ------------------
     REST応答はタイムアウトとサイズ上限付きで読む。応答が
     返らない・終わらない接続で起動時シードや切断時回収が
     止まり続け、SSE再接続まで塞ぐ事態を防ぐためである。
     ------------------ */
  private async getJson<T>(path: string): Promise<T> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(this.requestTimeoutMs),
      redirect: 'error',
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`ATLAS ${path} が ${res.status} を返しました`);
    }
    const text = await readBodyTextCapped(res, MAX_REST_BYTES);
    if (text === null) {
      throw new Error(`ATLAS ${path} の応答が上限を超えました`);
    }
    return JSON.parse(text) as T;
  }

  async getStatus(): Promise<AtlasStatus> {
    return this.getJson<AtlasStatus>('/v1/status');
  }

  // 📌 イベント一覧 (1ページ分だけ)。since は ISO 8601 または epoch ミリ秒
  async getEvents(
    params: {kind?: string; since?: string; limit?: number} = {},
  ): Promise<AtlasEventBase[]> {
    const page = await this.getEventsPage(params);
    return page.events;
  }

  // 📄 イベント一覧の1ページ。ハブのカーソルページング
  // (ハブ側の仕様) に対応し、応答の nextCursor / truncated
  // をそのまま返す。ハブ (nextCursor を返さない) に対しては
  // nextCursor は null になり、1ページで終わる
  async getEventsPage(
    params: {
      kind?: string;
      since?: string;
      limit?: number;
      cursor?: string;
    } = {},
  ): Promise<{
    events: AtlasEventBase[];
    nextCursor: string | null;
    truncated: boolean;
  }> {
    const q = new URLSearchParams();
    if (params.kind) q.set('kind', params.kind);
    if (params.since) q.set('since', params.since);
    if (params.limit) q.set('limit', String(params.limit));
    if (params.cursor) q.set('cursor', params.cursor);
    const qs = q.toString();
    const body = await this.getJson<{
      events: AtlasEventBase[];
      nextCursor?: string | null;
      truncated?: boolean;
    }>(`/v1/events${qs ? `?${qs}` : ''}`);
    if (!body || !Array.isArray(body.events)) {
      throw new Error('ATLAS /v1/events の応答形式が不正です');
    }
    return {
      events: body.events.filter(isAtlasEventLike),
      nextCursor:
        typeof body.nextCursor === 'string' && body.nextCursor !== ''
          ? body.nextCursor
          : null,
      truncated: body.truncated === true,
    };
  }

  // 📄 カーソルを辿って該当イベントを全件取得する。1ページの
  // 上限 (200件) を超える回収でも取りこぼさないための土台。
  // 暴走防止にページ数の上限を置き、
  // 達した場合はログに残す
  private async fetchAllEvents(params: {
    kind?: string;
    since?: string;
    limit?: number;
  }): Promise<AtlasEventBase[]> {
    const all: AtlasEventBase[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_RECOVERY_PAGES; page++) {
      const res = await this.getEventsPage({...params, cursor});
      all.push(...res.events);
      if (!res.nextCursor) return all;
      /*
       * ------------------
       * 同じカーソルが返り続ける応答で無限に辿らない
       * ------------------
       */
      if (seenCursors.has(res.nextCursor)) {
        this.log('REST 回収のカーソルが繰り返されたため打ち切りました');
        return all;
      }
      seenCursors.add(res.nextCursor);
      cursor = res.nextCursor;
    }
    this.log(
      `REST 回収がページ上限 (${MAX_RECOVERY_PAGES}) に達しました。これより古い更新は次回の回収で拾います`,
    );
    return all;
  }

  /* ------------------
     カーソルを辿って該当イベントを全件取得する公開口。
     日刊サマリーや集計が1ページ分（200件）だけで数えて
     過少集計しないために使う。
     ------------------ */
  async getAllEvents(params: {
    kind?: string;
    since?: string;
    limit?: number;
  }): Promise<AtlasEventBase[]> {
    return this.fetchAllEvents(params);
  }

  // 📦 マスターデータの索引
  async getMasterIndex(): Promise<MasterDatasetInfo[]> {
    const body = await this.getJson<{datasets: MasterDatasetInfo[]}>(
      '/v1/master',
    );
    if (!body || !Array.isArray(body.datasets)) {
      throw new Error('ATLAS /v1/master の応答形式が不正です');
    }
    return body.datasets.filter(
      d =>
        d !== null &&
        typeof d === 'object' &&
        typeof (d as {name?: unknown}).name === 'string',
    );
  }

  // 📦 マスターデータ1件（原形式の JSON）
  async getMaster<T = unknown>(name: string): Promise<T> {
    return this.getJson<T>(`/v1/master/${encodeURIComponent(name)}`);
  }

  // 🌱 初回同期: ハブが保持しているイベントを REST で取得し、
  // 通知せずに既見として取り込むためのコールバックへ渡す。再起動で
  // 履歴を再通知しないための土台作りで、onSeed へ渡した分は
  // onEvent へは流れない。
  // start() の前に呼ぶと、初回ループでも since= 回収から始まる
  async seedFromRest(
    onSeed: (event: AtlasEventBase) => void | Promise<void>,
  ): Promise<void> {
    // 📄 カーソルで全ページを辿り、保持中の全件を土台にする
    const events = await this.fetchAllEvents({limit: 200});
    for (const e of events) {
      this.noteUpdatedAt(e);
      await onSeed(e);
    }
    this.seeded = true;
  }

  // 📡 SSE 購読を開始する（戻り値はループの完了 Promise。通常は終わらない）
  start(): void {
    if (this.running) return;
    this.running = true;
    void this.runLoop();
  }

  stop(): void {
    this.running = false;
    this.abort?.abort();
    this.setConnected(false);
  }

  private setConnected(v: boolean): void {
    if (this.connectedNow === v) return;
    this.connectedNow = v;
    this.onConnectionChange?.(v);
  }

  // ⚠️ 解釈できないフレームは内容を出さずに数だけ数え、初回と
  // 100 回ごとにログへ出す（黙って捨てると劣化に気づけないため）
  private noteBrokenFrame(): void {
    this.brokenFrames += 1;
    if (this.brokenFrames === 1 || this.brokenFrames % 100 === 0) {
      this.log(
        `解釈できない SSE フレームを破棄しました（累計 ${this.brokenFrames} 件）`,
      );
    }
  }

  private noteUpdatedAt(event: AtlasEventBase): void {
    if (!this.lastUpdatedAt || event.updatedAt > this.lastUpdatedAt) {
      this.lastUpdatedAt = event.updatedAt;
    }
  }

  // 🔄 切断時の取りこぼし回収。最後に受けた updatedAt 以降を REST で取り、
  // 古い順に通常イベントとして流す（重複は呼び出し側の排除で吸収される）
  private async catchUp(): Promise<void> {
    if (!this.lastUpdatedAt) return;
    try {
      // 📄 上限200件で切り捨てず、カーソルで全ページを回収
      // する (切り捨てると古い更新は since の前進で二度と
      // 届かなくなる)
      const events = await this.fetchAllEvents({
        since: this.lastUpdatedAt,
        limit: 200,
      });
      const sorted = sortByUpdatedAt(events);
      for (const e of sorted) {
        this.noteUpdatedAt(e);
        this.deliveredEvents++;
        try {
          await this.onEvent?.(e, {replay: false});
        } catch (err) {
          this.log(
            `回収イベントの処理に失敗しました (kind=${e.kind}): ${describeError(err)}`,
          );
        }
      }
      if (sorted.length > 0)
        this.log(`切断中の ${sorted.length} 件を REST で回収しました`);
    } catch (err) {
      this.log(`REST 回収に失敗しました: ${describeError(err)}`);
    }
  }

  private async runLoop(): Promise<void> {
    let backoff = RECONNECT_MIN_MS;
    let firstConnect = true;
    while (this.running) {
      try {
        // 📌 seedFromRest 済みの場合は初回でも回収から始める
        // （シード以降・接続開始前に届いた分を取りこぼさないため）
        if (!firstConnect || this.seeded) await this.catchUp();
        const connected = await this.connectOnce();
        /* ------------------
           一度でも接続できた場合はバックオフを戻す。切断は
           例外で表れるため、接続成功の記録なしに成功側だけ
           戻す作りでは、長時間つながった後の切断でも再接続
           間隔が上限まで伸びたままになる。
           ------------------ */
        if (connected) backoff = RECONNECT_MIN_MS;
      } catch (err) {
        if (err instanceof ConnectFailedError) {
          if (this.running) {
            this.log(`接続が切れました: ${describeError(err.cause)}`);
          }
        } else {
          /* ------------------
             一定時間つながっていた接続の切断だけ次回を最短
             間隔から始める。接続直後の切断を繰り返す相手へ
             1秒間隔で張り付かないためである。
             ------------------ */
          if (Date.now() - this.connectedAtMs >= 30000) {
            backoff = RECONNECT_MIN_MS;
          }
          if (this.running) {
            this.log(`接続が切れました: ${describeError(err)}`);
          }
        }
      }
      this.setConnected(false);
      firstConnect = false;
      if (!this.running) break;
      await sleep(backoff);
      backoff = Math.min(backoff * 2, RECONNECT_MAX_MS);
    }
  }

  // 📡 SSE に1回接続し、切断されるまでフレームを処理する
  private async connectOnce(): Promise<boolean> {
    this.abort = new AbortController();
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/v1/stream`, {
        headers: this.headers(),
        signal: this.abort.signal,
        redirect: 'error',
      });
    } catch (err) {
      /*
       * ------------------
       * 接続前の失敗は「接続できていない」として投げ直す
       * ------------------
       */
      throw new ConnectFailedError(err);
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      throw new ConnectFailedError(
        new Error(`ATLAS /v1/stream が ${res.status} を返しました`),
      );
    }
    this.setConnected(true);
    this.connectedAtMs = Date.now();
    this.log('SSE に接続しました');
    // 📡 ready フレームが来るまでは再生中（保持イベントの再送）として扱う
    let replay = true;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, {stream: true});
      if (buffer.length > MAX_SSE_BUFFER_CHARS) {
        throw new Error('SSE フレームが上限を超えたため切断します');
      }
      const {frames, rest} = parseSseFrames(buffer);
      buffer = rest;
      for (const frame of frames) {
        if (frame.event === 'ready') {
          replay = false;
          // 🏁 初回接続の ready で「起動前履歴」の区切りは終わる
          this.replayPending = false;
          continue;
        }
        if (!frame.data) continue;
        let event: AtlasEventBase;
        try {
          event = JSON.parse(frame.data) as AtlasEventBase;
        } catch {
          this.noteBrokenFrame();
          continue;
        }
        if (!isAtlasEventLike(event)) {
          this.noteBrokenFrame();
          continue;
        }
        this.noteUpdatedAt(event);
        /* ------------------
           1件の処理失敗で接続全体を落とさない。落とすと再接続
           の再生で同じイベントに再び当たって切断を繰り返し、
           後続の速報まで止まるため、失敗した1件だけを記録
           して次へ進む。
           ------------------ */
        try {
          if (this.replayPending && this.onReplay) {
            // 📥 起動前履歴: 通知せず土台記録に回す。updatedAt の
            // 追跡は済んでいるため since= 回収の精度は保たれる
            await this.onReplay(event);
          } else {
            this.deliveredEvents++;
            await this.onEvent?.(event, {replay});
          }
        } catch (err) {
          this.log(
            `イベントの処理に失敗しました (kind=${event.kind}): ${describeError(err)}`,
          );
        }
      }
    }
    throw new Error('SSE ストリームが終了しました');
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// 🕐 イベントを updatedAt の昇順に並べ替える（入力は変更しない）。
// REST 回収分はハブ側の記録順（古い更新から）に処理する必要がある
// ため（ATLAS Bot 仕様）
export function sortByUpdatedAt<T extends {updatedAt: string}>(
  events: readonly T[],
): T[] {
  return [...events].sort((a, b) =>
    a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0,
  );
}

/*
 * ------------------
 * 接続確立前の失敗を、接続後の切断と区別するための印
 * ------------------
 */
class ConnectFailedError extends Error {
  constructor(override readonly cause: unknown) {
    super('connect failed');
  }
}

/* ------------------
   イベント封筒の最低限の形（種別・キー・更新時刻が文字列）。
   更新時刻が無いイベントを通すと、回収位置の追跡や重複排除の
   比較が壊れて取りこぼし・再投稿の原因になるため落とす。
   ------------------ */
function isAtlasEventLike(value: unknown): value is AtlasEventBase {
  if (value === null || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.kind === 'string' &&
    e.kind !== '' &&
    typeof e.key === 'string' &&
    e.key !== '' &&
    typeof e.updatedAt === 'string' &&
    e.updatedAt !== ''
  );
}

/*
 * ------------------
 * 応答本文を上限まで読み、超えたら打ち切ってnullを返す
 * ------------------
 */
async function readBodyTextCapped(
  res: Response,
  maxBytes: number,
): Promise<string | null> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total).toString('utf-8');
}
