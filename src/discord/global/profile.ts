// ==========================================
// 🌍 Global プロファイル（英語・国外地震専用）
// ==========================================
// 📌 自己完結したプロファイルモジュールとして配線する。
// 構成は2層:
// - GlobalNotifier: 取り込みパイプライン（絞り込み→重複排除→
//   ジャーナル→マグニチュード基準ガード→購読フィルタ→配信）。
//   Discord クライアントに依存せず、送信境界だけを注入する
// - GlobalBot: Discord クライアント＋設定を受け取って配線する
//   ホスト層（購読ストア・ATLAS クライアント・コマンド処理・
//   プレゼンス）
// エントリ（src/index-global.ts）は薄く保ち、将来は別プロセス
// ではなく本体プロセス内の第2クライアントとして載せることも
// できる形にしてある（載せ替えに再構成は要らない）。

import type {
  ChatInputCommandInteraction,
  Client,
  EmbedBuilder,
} from 'discord.js';
import {AtlasClient} from '../../domain/atlas/client.js';
import {DedupeTracker, dedupeStatePath} from '../../domain/atlas/dedupe.js';
import type {Config} from '../../config/config.js';
import {
  createErrorLogger,
  createLogger,
  describeError,
  type LogFn,
} from '../../platform/log.js';
import {formatPostLog} from '../../domain/post-log.js';
import {REGION_NAMES_EN, type RegionId} from '../../domain/regions.js';
import {
  DEFAULT_MIN_MAGNITUDE,
  SubscriptionStore,
  type Subscription,
} from '../../domain/store.js';
import type {
  AtlasEventBase,
  QuakeEvent,
  TsunamiEvent,
} from '../../domain/types.js';
import {canManageChannels} from './commands.js';
import {sanitizeEmbed, truncateText} from '../embeds/common.js';
import {gateSendFn} from '../delivery.js';
import {registerGlobalCommands} from './deploy.js';
import {
  buildAlertEmbed,
  buildHelpEmbed,
  buildLatestEmbed,
  buildStatusEmbed,
  buildTestEvent,
  buildTsunamiAlertEmbed,
} from './embeds.js';
import {QuakeGuard, QuakeJournal} from '../../domain/global/guard.js';
import {startPresence} from './presence.js';
import {asForeignQuake, asPtwcTsunami} from '../../domain/global/types.js';

// 📬 送信境界（テストではフェイクに差し替える）
export type GlobalSendFn = (
  channelId: string,
  embed: EmbedBuilder,
) => Promise<void>;

// ------------------------------------------
// 🌊 取り込みパイプライン
// ------------------------------------------
export class GlobalNotifier {
  readonly dedupe: DedupeTracker;
  readonly guard = new QuakeGuard();
  readonly journal = new QuakeJournal();
  private foreignSeen = 0;
  private ptwcSeen = 0;
  private readonly errorLog: LogFn;
  private readonly postLog: LogFn;

  constructor(
    private readonly store: SubscriptionStore,
    private readonly send: GlobalSendFn,
    errorLog?: LogFn,
    // 🕐 ガード判定の現在時刻（テストで差し替える）
    private readonly now: () => number = Date.now,
    // 📬 投稿記録用ロガー（[notify] タグ。未指定なら標準ロガー）
    postLog?: LogFn,
    // 💾 重複排除の状態ファイル（未指定ならメモリのみ。ハブ側の仕様）
    dedupeFile?: string,
  ) {
    this.dedupe = new DedupeTracker(
      5000,
      dedupeFile
        ? {filePath: dedupeFile, log: postLog ?? createLogger('notify')}
        : undefined,
    );
    this.errorLog = errorLog ?? createErrorLogger('notify');
    this.postLog = postLog ?? createLogger('notify');
  }

  // これまでに見た国外地震の件数（/status 用）
  get foreignEventsSeen(): number {
    return this.foreignSeen;
  }

  // これまでに見た PTWC 津波速報の件数
  get ptwcTsunamiSeen(): number {
    return this.ptwcSeen;
  }

  // 生の ATLAS ペイロード1件の処理（実イベント用）
  handleEvent(raw: AtlasEventBase): void {
    const quake = asForeignQuake(raw);
    if (!quake) {
      this.handlePtwcTsunami(raw);
      return;
    }
    if (!this.dedupe.shouldNotify(quake)) return;
    this.dedupe.mark(quake);
    this.foreignSeen++;
    this.journal.record(quake);
    if (this.guard.apply(quake, this.now()) !== 'notify') return;
    const targets = this.store.targetsForForeignQuake(quake);
    if (targets.length === 0) return;
    // 📬 全チャンネルへの配信を待ち合わせ、成功したチャンネル数で
    // イベントごとに1行だけ投稿記録を残す（配信時間の実測用）
    void Promise.all(targets.map(sub => this.deliver(sub, quake))).then(
      results => {
        const channels = results.filter(Boolean).length;
        if (channels > 0) {
          this.postLog(formatPostLog(quake, channels, this.now()));
        }
      },
    );
  }

  // PTWC 津波速報1件の処理。重複排除は地震と同じトラッカーを
  // 共有し、宛先は CAP の震源パラメータで国外地震と同じ購読判定
  // （規模下限・地域）を通す。地図は付けない（区域が予報区
  // マスターに解決できないため）
  private handlePtwcTsunami(raw: AtlasEventBase): void {
    const tsunami = asPtwcTsunami(raw);
    if (!tsunami) return;
    if (!this.dedupe.shouldNotify(tsunami)) return;
    this.dedupe.mark(tsunami);
    this.ptwcSeen++;
    const targets = this.store.targetsForPtwcTsunami(tsunami);
    if (targets.length === 0) return;
    void Promise.all(
      targets.map(sub => this.deliverTsunami(sub, tsunami)),
    ).then(results => {
      const channels = results.filter(Boolean).length;
      if (channels > 0) {
        this.postLog(formatPostLog(tsunami, channels, this.now()));
      }
    });
  }

  // 起動時シード用の土台記録（通知はしない）
  recordBaseline(raw: AtlasEventBase): void {
    const quake = asForeignQuake(raw);
    if (!quake) {
      const tsunami = asPtwcTsunami(raw);
      if (tsunami) this.dedupe.mark(tsunami);
      return;
    }
    this.dedupe.mark(quake);
    this.guard.recordBaseline(quake);
    this.journal.record(quake);
  }

  // 購読チャンネル1件へ警報 Embed を届ける。戻り値は投稿の成否
  private async deliver(
    sub: Subscription,
    event: QuakeEvent,
  ): Promise<boolean> {
    try {
      await this.send(sub.channelId, buildAlertEmbed(event));
      return true;
    } catch (err) {
      this.errorLog(
        `failed to post to channel ${sub.channelId}: ${describeError(err)}`,
      );
      return false;
    }
  }

  // 購読チャンネル1件へ PTWC 津波速報 Embed を届ける
  private async deliverTsunami(
    sub: Subscription,
    event: TsunamiEvent,
  ): Promise<boolean> {
    try {
      await this.send(sub.channelId, buildTsunamiAlertEmbed(event));
      return true;
    } catch (err) {
      this.errorLog(
        `failed to post to channel ${sub.channelId}: ${describeError(err)}`,
      );
      return false;
    }
  }
}

// ------------------------------------------
// 🤖 プロファイルのホスト層
// ------------------------------------------
export class GlobalBot {
  readonly store: SubscriptionStore;
  readonly notifier: GlobalNotifier;
  readonly atlas: AtlasClient;
  private readonly startedAt = Date.now();
  private readonly mainLog = createLogger('main');
  private readonly mainErrorLog = createErrorLogger('main');
  private readonly atlasLog = createLogger('atlas');
  private readonly atlasErrorLog = createErrorLogger('atlas');
  private readonly commandErrorLog = createErrorLogger('commands');

  constructor(
    private readonly client: Client,
    private readonly config: Config,
  ) {
    this.store = new SubscriptionStore(config.subscriptionsFile);
    this.store.load();
    this.mainLog(`loaded ${this.store.size} subscription(s)`);

    // 📣 送信境界: 送信可能なテキストチャンネルへ Embed を送る
    const send: GlobalSendFn = async (channelId, embed) => {
      const channel = await client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased() || !('send' in channel)) {
        /*
         * ------------------
         * 送れない宛先を成功扱いにしない
         * ------------------
         */
        throw new Error(`channel ${channelId} is not sendable`);
      }
      await channel.send({
        embeds: [sanitizeEmbed(embed)],
        allowedMentions: {parse: []},
      });
    };
    if (!config.deliveryEnabled) {
      this.mainLog(
        'delivery is disabled (dry-run); set ATLASBOT_DELIVERY_ENABLED=1 to enable',
      );
    }
    this.notifier = new GlobalNotifier(
      this.store,
      gateSendFn(
        send,
        config.deliveryEnabled,
        createLogger('notify'),
        (channelId, embed) =>
          `channel=${channelId} ${embed?.data?.title ?? '(no title)'}`,
      ),
      undefined,
      undefined,
      createLogger('notify'),
      dedupeStatePath(config.subscriptionsFile),
    );

    this.atlas = new AtlasClient({
      baseUrl: config.atlasBaseUrl,
      token: config.atlasToken,
      onEvent: event => this.notifier.handleEvent(event),
      // 📥 初回接続の ready 前の再生分は REST シードと同じ土台
      // 記録に回す（シードの200件枠から漏れた分も起動時に
      // 警報化しないため。仕様）
      onReplay: event => this.notifier.recordBaseline(event),
      onConnectionChange: connected =>
        this.atlasLog(connected ? 'connected' : 'disconnected'),
      log: createLogger('atlas'),
    });
  }

  // 🚀 ログイン後の起動列: プレゼンス→コマンド登録→シード→
  // ストリーム開始
  async start(): Promise<void> {
    startPresence(this.client, () => this.atlas.connected);

    // 📣 コマンド登録は起動のたびに行う。失敗は記録だけにし、
    // 警報の配信は止めない
    try {
      const count = await registerGlobalCommands(this.config.discordToken);
      this.mainLog(`registered ${count} global commands`);
    } catch (err) {
      this.mainErrorLog(
        `failed to register global commands: ${describeError(err)}`,
      );
    }

    // 🌱 保持イベントで土台を作ってから live ストリームへ入る
    // （再起動で履歴を再警報しないため）
    try {
      await this.atlas.seedFromRest(event =>
        this.notifier.recordBaseline(event),
      );
      this.atlasLog('seeded from retained events');
    } catch (err) {
      this.atlasErrorLog(
        `seeding failed (continuing to stream): ${describeError(err)}`,
      );
    }
    this.atlas.start();
  }

  // 🛑 取り込みを止める（終了処理はエントリ側）
  stop(): void {
    this.atlas.stop();
    /*
     * ------------------
     * 重複排除の未保存分を終了前に書き出す
     * ------------------
     */
    this.notifier.dedupe.flush();
  }

  // ⌨️ スラッシュコマンドの処理（エントリが InteractionCreate
  // から呼ぶ）
  async handleInteraction(
    interaction: ChatInputCommandInteraction,
  ): Promise<void> {
    try {
      // 🔐 権限の二重ゲートの実行時側（B-4）: 定義側の Manage
      // Channels をここでも再確認する
      if (
        (interaction.commandName === 'subscribe' ||
          interaction.commandName === 'unsubscribe' ||
          interaction.commandName === 'test') &&
        !canManageChannels(interaction.memberPermissions)
      ) {
        await interaction.reply({
          content:
            'You need the Manage Channels permission to use this command.',
          ephemeral: true,
        });
        return;
      }
      switch (interaction.commandName) {
        case 'subscribe': {
          if (!interaction.guildId || !interaction.channelId) {
            await interaction.reply({
              content: 'This command can only be used in a server channel.',
              ephemeral: true,
            });
            return;
          }
          const minMagnitude =
            interaction.options.getNumber('min_magnitude') ?? undefined;
          const region = (interaction.options.getString('region') ??
            undefined) as RegionId | 'all' | undefined;
          const sub = this.store.upsert({
            guildId: interaction.guildId,
            channelId: interaction.channelId,
            minMagnitude,
            region,
          });
          const regionLabel =
            (sub.region ?? 'all') === 'all'
              ? 'All regions'
              : REGION_NAMES_EN[(sub.region ?? 'all') as RegionId];
          await interaction.reply({
            content: `Subscribed this channel to worldwide earthquake alerts (min magnitude M${(sub.minMagnitude ?? DEFAULT_MIN_MAGNITUDE).toFixed(1)}, region: ${regionLabel}).`,
            ephemeral: true,
          });
          break;
        }
        case 'unsubscribe': {
          const removed = this.store.remove(interaction.channelId);
          await interaction.reply({
            content: removed
              ? "Removed this channel's subscription."
              : 'This channel has no subscription.',
            ephemeral: true,
          });
          break;
        }
        case 'subscriptions': {
          if (!interaction.guildId) {
            await interaction.reply({
              content: 'This command can only be used in a server.',
              ephemeral: true,
            });
            return;
          }
          const subs = this.store
            .list()
            .filter(s => s.guildId === interaction.guildId);
          if (subs.length === 0) {
            await interaction.reply({
              content: 'No subscriptions in this server yet.',
              ephemeral: true,
            });
            return;
          }
          const lines = subs.map(
            s =>
              `<#${s.channelId}> — M${(s.minMagnitude ?? DEFAULT_MIN_MAGNITUDE).toFixed(1)}+, ${
                (s.region ?? 'all') === 'all'
                  ? 'All regions'
                  : REGION_NAMES_EN[(s.region ?? 'all') as RegionId]
              }`,
          );
          await interaction.reply({
            content: truncateText(
              `**Subscriptions in this server**\n${lines.join('\n')}`,
              2000,
            ),
            ephemeral: true,
          });
          break;
        }
        case 'latest': {
          // 📰 情報照会は公開返信
          const events = this.notifier.journal.latest(10);
          if (events.length === 0) {
            await interaction.reply({
              content: 'No worldwide earthquakes seen yet.',
            });
            return;
          }
          await interaction.reply({embeds: [buildLatestEmbed(events)]});
          break;
        }
        case 'status': {
          // 📊 情報照会は公開返信
          const embed = buildStatusEmbed({
            connected: this.atlas.connected,
            uptimeMs: Date.now() - this.startedAt,
            eventsReceived: this.atlas.eventsReceived,
            foreignSeen: this.notifier.foreignEventsSeen,
            totalSubscriptions: this.store.size,
            channelSubscription: this.store.get(interaction.channelId),
          });
          await interaction.reply({embeds: [embed]});
          break;
        }
        case 'test': {
          const channel = interaction.channel;
          if (!this.config.deliveryEnabled) {
            this.mainLog('[dry-run] suppressed test alert post');
            await interaction.reply({
              content:
                'Delivery is disabled (dry-run); the test alert was not posted.',
              ephemeral: true,
            });
          } else if (channel && channel.isTextBased() && 'send' in channel) {
            await channel.send({
              embeds: [sanitizeEmbed(buildAlertEmbed(buildTestEvent()))],
              allowedMentions: {parse: []},
            });
            await interaction.reply({
              content: 'Posted a test alert to this channel.',
              ephemeral: true,
            });
          } else {
            await interaction.reply({
              content: 'Could not post to this channel.',
              ephemeral: true,
            });
          }
          break;
        }
        case 'help': {
          await interaction.reply({
            embeds: [buildHelpEmbed()],
            ephemeral: true,
          });
          break;
        }
      }
    } catch (err) {
      this.commandErrorLog(
        `command ${interaction.commandName} failed: ${describeError(err)}`,
      );
      if (interaction.isRepliable() && !interaction.replied) {
        await interaction
          .reply({
            content: 'Something went wrong handling that command.',
            ephemeral: true,
          })
          .catch(() => {});
      }
    }
  }
}
