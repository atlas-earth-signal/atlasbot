// ==========================================
// 📰 天気日報スケジューラ
// ==========================================
import {dirname, join} from 'node:path';
import type {SubscriptionStore} from '../domain/store.js';
import type {ChannelSender} from './notify.js';
import type {OutgoingAttachment} from '../domain/ports.js';
import {
  findCapital,
  getCapitalForecast,
  type CapitalForecast,
  type CapitalPoint,
} from '../domain/forecast.js';
import {buildForecastEmbed} from './embeds/forecast.js';
import {
  FORECAST_TABLE_FILENAME,
  buildForecastTablePng,
} from '../render/maps/forecast-table.js';
import {describeError} from '../platform/log.js';
import {jstDateString} from '../domain/stats.js';
import {
  SUMMARY_HOUR_JST,
  loadLastPostedDate,
  saveLastPostedDate,
} from './summary.js';

// 📰 天気日報。
// 天気日報を有効にした購読チャンネルへ、その地点の天気予報くらべ
// （/forecast と同じ Embed＋表画像）を毎日 07:00 JST に投稿する。
// 日刊地震サマリー（summary.ts）と同じ作法のスケジューラとし、
// 投稿済みの日付はファイルに永続化する（再起動のたびに再送しない
// ため）。投稿はチャンネル単位でフェイルソフトとし、1チャンネル
// の失敗は他へ影響させない。全情報源が取得できない地点はその日の
// 投稿をスキップしてログに残す（分かったふりをしない）。

// 🕐 投稿時刻（JST）。日刊地震サマリーと同じ 07:00
export const FORECAST_DAILY_HOUR_JST = SUMMARY_HOUR_JST;

// 🕐 投稿済み日付の保存先。購読ストアと同じディレクトリに置く
export function forecastDailyStatePath(subscriptionsFile: string): string {
  return join(dirname(subscriptionsFile), 'forecast-daily-state.json');
}

export interface ForecastDailyDeps {
  // 🗄️ 購読ストア
  store: SubscriptionStore;
  // 📡 Discord への送信境界
  sender: ChannelSender;
  // 🌦️ 予報の取得（任意。既定は forecast.ts の共有サービス）
  getForecast?: (capital: CapitalPoint) => Promise<CapitalForecast>;
  // 🖼️ 表画像の生成（任意。既定は forecast-table の生成。失敗しても
  // 投稿は Embed のみで継続する）
  buildImage?: (fc: CapitalForecast) => Buffer | Promise<Buffer>;
  // 📝 ログ出力（任意）
  log?: (message: string) => void;
  // 🕐 現在時刻の取得関数（任意。テスト用に差し替えられる）
  now?: () => Date;
  // 🕐 投稿済み日付の永続化先（任意。未指定ならメモリのみで通常動作）
  stateFile?: string;
  /*
   * ------------------
   * 投稿済み日付を永続化するか（dry-runではfalse）
   * ------------------
   */
  recordPosted?: boolean;
}

// ------------------------------------------
// 🕐 天気日報のスケジューラ
// ------------------------------------------
export class ForecastDailyScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastPostedDate: string | null = null;
  private running = false;
  private readonly log: (message: string) => void;
  private readonly now: () => Date;

  constructor(private readonly deps: ForecastDailyDeps) {
    this.log = deps.log ?? (() => {});
    this.now = deps.now ?? (() => new Date());
    // 🕐 再起動しても再送しないよう、投稿済み日付を復元する
    if (deps.stateFile) {
      this.lastPostedDate = loadLastPostedDate(deps.stateFile);
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 60_000);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // 🕐 07:00 JST を過ぎていて、今日まだ投稿していなければ投稿する
  async tick(): Promise<void> {
    if (this.running) return;
    const now = this.now();
    const today = jstDateString(now);
    if (this.lastPostedDate === today) return;
    // ⚠️ format() の文字列（"06時"）を Number() に渡すと NaN になり
    // 時刻チェックが無効化されるため、parts から hour を取る
    // （日刊サマリーと同じ作法）
    const hourPart = new Intl.DateTimeFormat('ja-JP', {
      timeZone: 'Asia/Tokyo',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .find(p => p.type === 'hour');
    const jstHour = Number(hourPart?.value ?? '0');
    if (jstHour < FORECAST_DAILY_HOUR_JST) return;
    this.running = true;
    try {
      const posted = await this.post();
      if (!posted) return;
      this.lastPostedDate = today;
      if (this.deps.stateFile && this.deps.recordPosted !== false) {
        try {
          saveLastPostedDate(this.deps.stateFile, today);
        } catch (err) {
          this.log(
            `天気日報の投稿済み日付の保存に失敗しました: ${describeError(err)}`,
          );
        }
      }
    } catch (err) {
      this.log(`天気日報の投稿に失敗しました: ${describeError(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async post(): Promise<boolean> {
    const getForecast = this.deps.getForecast ?? getCapitalForecast;
    const buildImage = this.deps.buildImage ?? buildForecastTablePng;
    const targets = this.deps.store.targetsForForecastDaily();
    let posted = 0;
    let sendAttempted = 0;
    for (const sub of targets) {
      const location = sub.forecastDaily?.location;
      if (!location) continue;
      const capital = findCapital(location);
      if (!capital) {
        this.log(
          `天気日報の地点を解決できませんでした (channel=${sub.channelId}, location=${location})`,
        );
        continue;
      }
      try {
        const fc = await getForecast(capital);
        // 📌 全情報源が取得できない地点は投稿しない（/forecast の
        // ハンドラと同じ判定）。失敗した源だけの場合は、Embed 側が
        // 「取得できませんでした」と明示して残りで成立する
        const anySource =
          fc.jma !== null || Object.values(fc.models).some(m => m !== null);
        if (!anySource) {
          this.log(
            `天気日報をスキップしました (channel=${sub.channelId}, location=${location}): 全情報源を取得できませんでした`,
          );
          continue;
        }
        // 📝 Embed と表画像は /forecast と同じ部品を使い、標題だけ
        // 天気日報へ差し替える
        const embed = buildForecastEmbed(fc);
        embed.setTitle(`天気日報（${capital.city}）`);
        let attachment: OutgoingAttachment | undefined;
        try {
          const png = await buildImage(fc);
          embed.setImage(`attachment://${FORECAST_TABLE_FILENAME}`);
          attachment = {name: FORECAST_TABLE_FILENAME, data: png};
        } catch (err) {
          this.log(
            `天気日報の表画像の生成に失敗しました (channel=${sub.channelId}): ${describeError(err)}`,
          );
        }
        sendAttempted++;
        await this.deps.sender.send(sub.channelId, {embed, attachment});
        posted++;
      } catch (err) {
        this.log(
          `天気日報の送信に失敗しました (channel=${sub.channelId}): ${describeError(err)}`,
        );
      }
    }
    this.log(
      `天気日報を投稿しました（${posted}/${targets.length} チャンネル）`,
    );
    /*
     * ------------------
     * 宛先があるのに1件も送れなければ次回に再試行する
     * ------------------
     */
    return sendAttempted === 0 || posted > 0;
  }
}
