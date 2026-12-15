// ==========================================
// 📝 日刊地震サマリー
// ==========================================
import {readFileSync, writeFileSync, renameSync, mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {EmbedBuilder} from 'discord.js';
import type {AtlasClient} from '../domain/atlas/client.js';
import type {SubscriptionStore} from '../domain/store.js';
import type {ChannelSender} from './notify.js';
import type {QuakeEvent} from '../domain/types.js';
import {scaleLabel, magnitudeLabel} from '../domain/scale.js';
import {displayHypocenter} from '../domain/cwa-text.js';
import {describeError} from '../platform/log.js';
import {QUAKE_FOOTER} from './embeds/quake.js';
import {
  aggregateQuakesByOrigin,
  jstDateString,
  jstMidnightEpochMs,
  quakeDayKey,
  scaleCountsLine,
  yesterdayJstString,
} from '../domain/stats.js';

// 🕐 日刊地震サマリー。
// 前日（JST）分の地震を ATLAS REST（since=）から集計し、地震通知が
// 有効な購読チャンネルへ毎日 07:00 JST に投稿する。
// ATLAS の保持は最大72時間のため、前日分は保持範囲内に収まる。
// 投稿は単純なタイマー（1分間隔のチェック）で行い、投稿済みの
// 日付はファイルに永続化する（メモリだけだと再起動のたびに、
// その日の 07:00 を過ぎていれば再送してしまうため）。

export const SUMMARY_HOUR_JST = 7;

// 🕐 前日分の地震だけを取り出す（since= は updatedAt 基準のため、
// 余裕を持って一昨日 0:00 JST 以降を取得し、time の日付で絞る）
export function filterYesterdayQuakes(
  events: QuakeEvent[],
  yesterday: string,
): QuakeEvent[] {
  return events.filter(e => quakeDayKey(e) === yesterday);
}

// ------------------------------------------
// 📝 サマリー Embed の構築
// ------------------------------------------
export function buildDailySummaryEmbed(
  events: QuakeEvent[],
  yesterday: string,
): EmbedBuilder {
  const [, m, d] = yesterday.split('/').map(Number);
  const summary = aggregateQuakesByOrigin(events);
  const embed = new EmbedBuilder()
    .setTitle(`昨日の地震まとめ（${m}月${d}日）`)
    .setColor(0x42a5f5)
    .setFooter({text: QUAKE_FOOTER});
  if (summary.total === 0) {
    embed.setDescription('昨日、記録された地震情報はありませんでした。');
    return embed;
  }
  // 🗾 国内分: 見出しの件数はすべて国内分（気象庁震度階級）だけ
  // で数える。国外分を混ぜると、震度階級を持たない国外地震が
  // 「震度不明」に積まれ、CWA の震度を持つ台湾の地震が国内の
  // 「最大震度」に選ばれてしまう
  const domestic = summary.domestic;
  if (domestic.count > 0) {
    embed.addFields(
      {name: '地震の件数', value: `${domestic.count}件`, inline: true},
      {name: '震度5弱以上', value: `${domestic.strongCount}件`, inline: true},
      {
        name: 'M5.0以上',
        value: `${domestic.bigMagnitudeCount}件`,
        inline: true,
      },
      {name: '震度別の件数', value: scaleCountsLine(domestic)},
    );
    // 📌 最大震度は震度を持つ国内分からだけ選ぶ（震度不明だけの
    // 日は「最大震度 不明」と出さず、欄自体を省く）
    if (domestic.maxEvent && domestic.maxEvent.maxScale >= 0) {
      const e = domestic.maxEvent;
      const mag =
        e.magnitude !== null ? ` / ${magnitudeLabel(e.magnitude)}` : '';
      embed.addFields({
        name: '最大震度の地震',
        value: `${displayHypocenter(e)}（最大震度 ${scaleLabel(e.maxScale)}${mag} / 発生 ${e.time}）`,
      });
    }
  } else {
    embed.addFields({
      name: '国内の地震',
      value: '昨日、国内の地震情報はありませんでした。',
    });
  }
  // 🌍 国外分（台湾を含む）: 震度階級が国内と異なるため独立した
  // 節で出し、集計はマグニチュード基準にする
  if (summary.foreignCount > 0) {
    const lines = [
      `全${summary.foreignCount}件（M5.0以上 ${summary.foreignBigMagnitudeCount}件）`,
    ];
    if (summary.foreignLargest) {
      const e = summary.foreignLargest;
      const mag =
        e.magnitude !== null ? `${magnitudeLabel(e.magnitude)} / ` : '';
      lines.push(`最大の地震: ${displayHypocenter(e)}（${mag}発生 ${e.time}）`);
    }
    embed.addFields({name: '国外の地震', value: lines.join('\n')});
  }
  return embed;
}

// 🕐 投稿済み日付の保存先。購読ストアと同じディレクトリに置く
export function summaryStatePath(subscriptionsFile: string): string {
  return join(dirname(subscriptionsFile), 'summary-state.json');
}

// ⚠️ 保存済みの投稿済み日付を読む。ファイルが無い・壊れている場合は null
export function loadLastPostedDate(stateFile: string): string | null {
  try {
    const data = JSON.parse(readFileSync(stateFile, 'utf-8')) as {
      lastPostedDate?: unknown;
    };
    return typeof data.lastPostedDate === 'string' ? data.lastPostedDate : null;
  } catch {
    return null;
  }
}

// ⚠️ 投稿済み日付を保存する（書き込み途中で壊れないよう一時ファイル経由）
export function saveLastPostedDate(stateFile: string, date: string): void {
  mkdirSync(dirname(stateFile), {recursive: true});
  const tmp = `${stateFile}.tmp`;
  writeFileSync(
    tmp,
    JSON.stringify({lastPostedDate: date}, null, 2) + '\n',
    'utf-8',
  );
  renameSync(tmp, stateFile);
}

export interface DailySummaryDeps {
  // 📡 ATLAS クライアント
  atlas: AtlasClient;
  // 🗄️ 購読ストア
  store: SubscriptionStore;
  // 📡 Discord への送信境界
  sender: ChannelSender;
  // 📝 ログ出力（任意）
  log?: (message: string) => void;
  // 🕐 現在時刻の取得関数（任意。テスト用に差し替えられる）
  now?: () => Date;
  // 🕐 投稿済み日付の永続化先（任意。未指定ならメモリのみで通常動作）
  stateFile?: string;
  /* ------------------
     投稿済み日付を永続化するか（既定true）。dry-runでは
     falseにし、実配信へ切り替えた当日に投稿済み扱いで
     飛ばされないようにする。
     ------------------ */
  recordPosted?: boolean;
}

// ------------------------------------------
// 🕐 日刊サマリーのスケジューラ
// ------------------------------------------
export class DailySummaryScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastPostedDate: string | null = null;
  private running = false;
  private readonly log: (message: string) => void;
  private readonly now: () => Date;

  constructor(private readonly deps: DailySummaryDeps) {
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
    const hourPart = new Intl.DateTimeFormat('ja-JP', {
      timeZone: 'Asia/Tokyo',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .find(p => p.type === 'hour');
    const jstHour = Number(hourPart?.value ?? '0');
    if (jstHour < SUMMARY_HOUR_JST) return;
    this.running = true;
    try {
      const posted = await this.post(now);
      /*
       * ------------------
       * 全宛先で失敗した日は投稿済みにせず次回に再試行する
       * ------------------
       */
      if (!posted) return;
      this.lastPostedDate = today;
      if (this.deps.stateFile && this.deps.recordPosted !== false) {
        try {
          saveLastPostedDate(this.deps.stateFile, today);
        } catch (err) {
          this.log(
            `日刊サマリーの投稿済み日付の保存に失敗しました: ${describeError(err)}`,
          );
        }
      }
    } catch (err) {
      this.log(`日刊サマリーの投稿に失敗しました: ${describeError(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async post(now: Date): Promise<boolean> {
    const yesterday = yesterdayJstString(now);
    // 🔄 一昨日 0:00 JST 以降に更新された地震を取得し、前日分に絞る
    const dayBefore = (() => {
      const [y, m, d] = yesterday.split('/').map(Number);
      const prev = new Date(Date.UTC(y, m - 1, d) - 24 * 60 * 60 * 1000);
      const p = (n: number) => String(n).padStart(2, '0');
      return `${prev.getUTCFullYear()}/${p(prev.getUTCMonth() + 1)}/${p(prev.getUTCDate())}`;
    })();
    /*
     * ------------------
     * 1ページ分だけで集計して過少にならないよう全件辿る
     * ------------------
     */
    const events = (await this.deps.atlas.getAllEvents({
      kind: 'quake',
      since: String(jstMidnightEpochMs(dayBefore)),
      limit: 200,
    })) as QuakeEvent[];
    const target = filterYesterdayQuakes(events, yesterday);
    const embed = buildDailySummaryEmbed(target, yesterday);
    const targets = this.deps.store.targetsForKind('quake');
    let posted = 0;
    for (const sub of targets) {
      try {
        await this.deps.sender.send(sub.channelId, {embed});
        posted++;
      } catch (err) {
        this.log(
          `日刊サマリーの送信に失敗しました (channel=${sub.channelId}): ${describeError(err)}`,
        );
      }
    }
    this.log(
      `日刊サマリーを投稿しました（${yesterday} 分、${target.length} 件、${posted}/${targets.length} チャンネル）`,
    );
    return targets.length === 0 || posted > 0;
  }
}
