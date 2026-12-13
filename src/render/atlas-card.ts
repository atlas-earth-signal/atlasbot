/* ==============================
   ATLAS速報カード画像の取得
   ============================== */
/* ------------------
   実際の配信画像はATLAS速報カード形式（紺地カード、地震は
   震度分布図）を正とし、互換APIの画像口から取得する。
   取得できない場合（id無し、404、501、通信失敗、PNGでない
   応答）は自前地図生成へフォールバックし、投稿を落とさない。
   ------------------ */
import type {MapProvider, OutgoingAttachment} from '../domain/ports.js';
import type {NotifiableEvent} from '../domain/types.js';
import {describeError} from '../platform/log.js';

/** ------- ATLASカード取得の設定。接続先・トークンとテスト用の差し替え口。 ----------- */
export interface AtlasCardOptions {
  /* ------- ATLAS互換APIのベースURL ----------- */
  baseUrl: string;
  /* ------- クライアント別トークン（Bearer） ----------- */
  token: string;
  /* ------- 取得失敗時のフォールバック（自前地図生成） ----------- */
  fallback: MapProvider;
  /* ------- テスト用のfetch差し替え ----------- */
  fetchFn?: typeof fetch;
  /* ------- 取得タイムアウト（ミリ秒、既定5000） ----------- */
  timeoutMs?: number;
  /* ------- ログ出力先（省略時は無出力） ----------- */
  log?: (message: string) => void;
}

/* ------- PNG上限。カードは通常数百KBで、異常応答を添付しない。 ----------- */
const MAX_PNG_BYTES = 8 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** ------- ATLAS速報カードを優先し、失敗時は自前地図へ倒す画像プロバイダ。 ----------- */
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
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.log = opts.log ?? (() => {});
  }

  /** ------- カード画像を取得する。失敗時はフォールバックの結果を返す。 ----------- */
  async generate(event: NotifiableEvent): Promise<OutgoingAttachment | null> {
    const card = await this.fetchCard(event);
    if (card) return card;
    return this.fallback.generate(event);
  }

  private async fetchCard(
    event: NotifiableEvent,
  ): Promise<OutgoingAttachment | null> {
    if (!event.id) return null;
    const url =
      `${this.baseUrl}/v1/events/` +
      `${encodeURIComponent(event.id)}/image.png`;
    try {
      const res = await this.fetchFn(url, {
        headers: {Authorization: `Bearer ${this.token}`},
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        this.log(
          'ATLASカード画像を取得できませんでした ' +
            `(kind=${event.kind}, status=${res.status})。自前地図へ倒します`,
        );
        return null;
      }
      const data = Buffer.from(await res.arrayBuffer());
      const isPng =
        data.length > PNG_SIGNATURE.length &&
        data.length <= MAX_PNG_BYTES &&
        PNG_SIGNATURE.every((byte, i) => data[i] === byte);
      if (!isPng) {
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
