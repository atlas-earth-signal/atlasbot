/* ==============================
   ATLAS速報カード画像の取得
   ============================== */
/* ------------------
   実際の配信画像はATLAS速報カード形式（紺地カード、地震は
   震度分布図）を正とし、互換APIの画像口から取得する。
   取得できない場合（id無し、404、501、通信失敗、PNGでない
   応答）は自前地図生成へフォールバックし、投稿を落とさない。
   応答は上限までストリーミングで読み、異常に大きい応答や
   途中で切れたPNGを添付して投稿自体を失敗させない。
   ------------------ */
import type {MapProvider, OutgoingAttachment} from '../domain/ports.js';
import {EVENT_KINDS, type NotifiableEvent} from '../domain/types.js';
import {describeError} from '../platform/log.js';

/**
 * ------------------
 * ATLASカード取得の設定。接続先・トークンとテスト用の差し替え口。
 * ------------------
 */
export interface AtlasCardOptions {
  /*
   * ------------------
   * ATLAS互換APIのベースURL
   * ------------------
   */
  baseUrl: string;
  /*
   * ------------------
   * クライアント別トークン（Bearer）
   * ------------------
   */
  token: string;
  /*
   * ------------------
   * 取得失敗時のフォールバック（自前地図生成）
   * ------------------
   */
  fallback: MapProvider;
  /*
   * ------------------
   * テスト用のfetch差し替え
   * ------------------
   */
  fetchFn?: typeof fetch;
  /*
   * ------------------
   * 取得タイムアウト（ミリ秒、既定5000）
   * ------------------
   */
  timeoutMs?: number;
  /*
   * ------------------
   * ログ出力先（省略時は無出力）
   * ------------------
   */
  log?: (message: string) => void;
}

/*
 * ------------------
 * PNG上限。カードは通常数百KBで、異常応答を添付しない。
 * ------------------
 */
const MAX_PNG_BYTES = 8 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/*
 * ------------------
 * PNG終端チャンク（長さ0のIEND＋CRC）
 * ------------------
 */
const PNG_IEND = [
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

/**
 * ------------------
 * ATLAS速報カードを優先し、失敗時は自前地図へ倒す画像プロバイダ。
 * ------------------
 */
export class AtlasCardImageProvider implements MapProvider {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fallback: MapProvider;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly log: (message: string) => void;

  constructor(opts: AtlasCardOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token;
    this.fallback = opts.fallback;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.timeoutMs =
      opts.timeoutMs !== undefined &&
      Number.isFinite(opts.timeoutMs) &&
      opts.timeoutMs > 0
        ? opts.timeoutMs
        : 5000;
    this.log = opts.log ?? (() => {});
  }

  /**
   * ------------------
   * カード画像を取得する。失敗時はフォールバックの結果を返す。
   * ------------------
   */
  async generate(event: NotifiableEvent): Promise<OutgoingAttachment | null> {
    const card = await this.fetchCard(event);
    if (card) return card;
    return this.fallback.generate(event);
  }

  private async fetchCard(
    event: NotifiableEvent,
  ): Promise<OutgoingAttachment | null> {
    if (!event.id || typeof event.id !== 'string') return null;
    /* ------------------
       種別は添付ファイル名とログへ入るため、既知の種別以外は
       カード取得自体を行わず自前地図へ倒す（未知種別の文字列を
       ファイル名やログへそのまま流さない）。
       ------------------ */
    if (!(EVENT_KINDS as readonly string[]).includes(event.kind)) return null;
    const url =
      `${this.baseUrl}/v1/events/` +
      `${encodeURIComponent(event.id)}/image.png`;
    try {
      const res = await this.fetchFn(url, {
        headers: {Authorization: `Bearer ${this.token}`},
        signal: AbortSignal.timeout(this.timeoutMs),
        /*
         * ------------------
         * 認証付き取得をリダイレクト先へ追随させない
         * ------------------
         */
        redirect: 'error',
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        this.log(
          'ATLASカード画像を取得できませんでした ' +
            `(kind=${event.kind}, status=${res.status})。自前地図へ倒します`,
        );
        return null;
      }
      const data = await readBodyCapped(res, MAX_PNG_BYTES);
      if (data === null || !isCompletePng(data)) {
        this.log(
          `ATLASカード画像がPNGではありません (kind=${event.kind})。` +
            '自前地図へ倒します',
        );
        return null;
      }
      return {name: `atlas-${event.kind}.png`, data};
    } catch (err) {
      this.log(
        `ATLASカード画像の取得に失敗しました (kind=${event.kind}): ` +
          `${describeError(err)}。自前地図へ倒します`,
      );
      return null;
    }
  }
}

/* ------------------
   応答本文を上限まで読み、上限を超えたら読み切りを待たずに
   打ち切ってnullを返す。本文全体をメモリへ載せてから大きさを
   判定すると、異常応答でメモリを圧迫するためである。
   ------------------ */
async function readBodyCapped(
  res: Response,
  maxBytes: number,
): Promise<Buffer | null> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) return null;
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
  return Buffer.concat(chunks, total);
}

/* ------------------
   PNG署名に加え、先頭チャンクがIHDRで末尾がIENDであること
   まで確かめる。署名だけ合う途中で切れた応答を添付すると、
   Discord側で投稿全体が失敗しフォールバックも効かないため。
   ------------------ */
function isCompletePng(data: Buffer): boolean {
  if (data.length < PNG_SIGNATURE.length + 8 + PNG_IEND.length) return false;
  if (!PNG_SIGNATURE.every((byte, i) => data[i] === byte)) return false;
  /*
   * ------------------
   * 先頭チャンク種別（長さ4バイトの次）がIHDRか
   * ------------------
   */
  if (data.toString('ascii', 12, 16) !== 'IHDR') return false;
  const tail = data.subarray(data.length - PNG_IEND.length);
  return PNG_IEND.every((byte, i) => tail[i] === byte);
}
