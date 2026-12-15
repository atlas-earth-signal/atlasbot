// ==========================================
// 📚 ATLAS 日本語プロファイル（ja / dedicated 共通の配線）
// ==========================================
import {
  AttachmentBuilder,
  Client,
  Events,
  GatewayIntentBits,
  type TextChannel,
} from 'discord.js';
import type {Config} from '../config/config.js';
import {gateChannelSender} from './delivery.js';
import {AtlasClient} from '../domain/atlas/client.js';
import {SubscriptionStore} from '../domain/store.js';
import {Notifier, type ChannelSender, type OutgoingMessage} from './notify.js';
import {
  loadMasterData,
  MasterCache,
  type MasterData,
} from '../domain/master.js';
import {MapService} from '../render/maps/service.js';
import {createAlertVideoProvider} from '../render/alert-video.js';
import {AtlasCardImageProvider} from '../render/atlas-card.js';
import {DailySummaryScheduler, summaryStatePath} from './summary.js';
import {dedupeStatePath} from '../domain/atlas/dedupe.js';
import {
  ForecastDailyScheduler,
  forecastDailyStatePath,
} from './forecast-daily.js';
import {setForecastHubFetchFn} from '../domain/forecast.js';
import {handleAutocomplete, handleInteraction} from './commands.js';
import {registerCommands} from './deploy.js';
import {isForeignGuild, isInteractionAllowed} from '../domain/guild-lock.js';
import {startPresence} from './presence.js';
import {createLogger, describeError} from '../platform/log.js';
import {sanitizeEmbed} from './embeds/common.js';

// 🌊 日本語プロファイルの配線本体。エントリポイント
// （src/index.ts / src/index-dedicated.ts）は設定読み込みと
// プロセスハンドラだけを担い、ここへ Config を渡す。
// Discord にログインし、ATLASへ SSE で接続して、防災情報の
// 通知を購読チャンネルへ届ける。情報源は ATLAS のみ。
// フェーズ2: 全25種別の通知、地震・EEW・津波への地図添付、
// /monitor・/stats、日刊地震サマリー（毎朝7時）。

// 📝 ログはコンポーネント付き（ATLAS Bot 仕様）。本体は main、
// 注入先ごとに atlas / notify / master / summary / commands を割り当てる
const log = createLogger('main');
const commandLog = createLogger('commands');

// ------------------------------------------
// 📚 起動処理
// ------------------------------------------
export async function runJaBot(config: Config): Promise<() => void> {
  const startedAt = Date.now();

  const store = new SubscriptionStore(config.subscriptionsFile);
  store.load();
  log(`購読を ${store.size} 件読み込みました`);
  // 🔒 専用インスタンスモード: 購読の解決を対象ギルドに閉じる
  if (config.dedicatedGuildId) {
    store.setGuildScope(config.dedicatedGuildId);
    log(
      `専用インスタンスモードで起動します（対象ギルド ${config.dedicatedGuildId}、対象の購読 ${store.list().length} 件）`,
    );
  }

  const client = new Client({intents: [GatewayIntentBits.Guilds]});

  // 📬 送信可能なテキストチャンネルを引く（送信・編集で共用）
  const fetchSendableChannel = async (
    channelId: string,
  ): Promise<TextChannel> => {
    const channel = await client.channels.fetch(channelId);
    if (!channel || !('send' in channel)) {
      throw new Error(`チャンネル ${channelId} に送信できません`);
    }
    return channel as TextChannel;
  };
  const toFiles = (message: OutgoingMessage) => {
    const attachments = [
      ...(message.attachment ? [message.attachment] : []),
      ...(message.attachments ?? []),
    ];
    return attachments.length > 0
      ? attachments.map(a => new AttachmentBuilder(a.data, {name: a.name}))
      : undefined;
  };

  const sender: ChannelSender = {
    async send(
      channelId: string,
      message: OutgoingMessage,
    ): Promise<string | null> {
      const channel = await fetchSendableChannel(channelId);
      const sent = await channel.send({
        content: message.content,
        embeds: [sanitizeEmbed(message.embed)],
        files: toFiles(message),
        // ------------------
        // メンションは指定ロールだけに限定する。
        // ------------------
        // 指定が無い投稿ではイベント本文のメンション表記も含め
        // 一切メンションしない（誤メンション防止）
        allowedMentions: message.mentionRoleId
          ? {parse: [], roles: [message.mentionRoleId]}
          : {parse: []},
      });
      return sent.id;
    },
    async edit(
      channelId: string,
      messageId: string,
      message: OutgoingMessage,
    ): Promise<void> {
      const channel = await fetchSendableChannel(channelId);
      const target = await channel.messages.fetch(messageId);
      const files = toFiles(message);
      // 📎 添付の差し替え方（discord.js v14 の MessagePayload の作法）:
      // files を渡すと attachments は files から組み直されるため、古い
      // 地図ファイルは残らない。逆に files も attachments も渡さないと
      // 古い添付がそのまま残るため、添付が無い報では attachments: [] を
      // 明示して古い地図を消す
      await target.edit({
        // ------------------
        // 編集では本文を変えず、再メンションもしない。
        // ------------------
        embeds: [sanitizeEmbed(message.embed)],
        files,
        attachments: files ? undefined : [],
        allowedMentions: {parse: []},
      });
    },
  };

  // 📬 配信ゲート: opt-in されていない環境では投稿・編集を
  // ログだけに倒す（受信・判定・地図生成はそのまま動く）
  const gatedSender = gateChannelSender(
    sender,
    config.deliveryEnabled,
    createLogger('notify'),
  );
  if (!config.deliveryEnabled) {
    log(
      '配信は無効です（dry-run）。有効化するには ATLASBOT_DELIVERY_ENABLED=1 を設定してください',
    );
  }

  // 📍 ATLAS クライアントと Notifier は相互参照になる（ATLAS の受信を
  // Notifier が処理し、Notifier の地図生成が ATLAS のマスター取得を
  // 使う）ため、Notifier は let で受けてから配線する。ATLAS の
  // start() は配線後にだけ呼ばれる
  // eslint-disable-next-line prefer-const -- 上記相互参照の配線のため let が必要
  let notifier: Notifier;
  const atlas = new AtlasClient({
    baseUrl: config.atlasBaseUrl,
    token: config.atlasToken,
    onEvent: (event, opts) => notifier.handleEvent(event, opts),
    log: createLogger('atlas'),
  });

  // 天気予報くらべは ATLAS のマスターデータ forecast-compare を
  // 優先取得する（既存の getMaster 経路・認証をそのまま使う）。
  // ハブが使えないときは forecast.ts 側が直接取得へ倒れる
  setForecastHubFetchFn(() => atlas.getMaster('forecast-compare'));

  // 📍 マスターデータ: 起動時に索引＋観測点を取得し、地図用の追加
  // データセットは MasterCache で遅延取得する
  let master: MasterData = {
    index: [],
    stations: [],
    stationPrefs: {},
    loadedAt: null,
  };
  const masterCache = new MasterCache(atlas, createLogger('master'));
  const mapService = new MapService(
    masterCache,
    () => master,
    createLogger('notify'),
  );
  /* ------------------
     配信画像はATLAS速報カード形式を正とし、互換APIの画像口から
     取得する。取得失敗時は自前地図へフォールバックする。
     ------------------ */
  const cardImages = new AtlasCardImageProvider({
    baseUrl: config.atlasBaseUrl,
    token: config.atlasToken,
    fallback: mapService,
    log: createLogger('notify'),
  });
  notifier = new Notifier(
    store,
    gatedSender,
    createLogger('notify'),
    cardImages,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    dedupeStatePath(config.subscriptionsFile),
    // ------------------
    // 警報音つき動画は明示 opt-in の場合だけ生成器を渡す。
    // ------------------
    config.alertVideoEnabled
      ? {
          alertVideo: createAlertVideoProvider({
            ffmpegPath: config.ffmpegPath ?? undefined,
            log: createLogger('notify'),
          }),
        }
      : {},
  );

  const summary = new DailySummaryScheduler({
    atlas,
    store,
    sender: gatedSender,
    log: createLogger('summary'),
    stateFile: summaryStatePath(config.subscriptionsFile),
    recordPosted: config.deliveryEnabled,
  });

  // 📰 天気日報: 有効にしたチャンネルへ毎朝7時に天気予報くらべを投稿
  const forecastDaily = new ForecastDailyScheduler({
    store,
    sender: gatedSender,
    log: createLogger('forecast-daily'),
    stateFile: forecastDailyStatePath(config.subscriptionsFile),
    recordPosted: config.deliveryEnabled,
  });

  const ctx = {
    store,
    atlas,
    getMaster: () => master,
    startedAt,
    getActiveCounts: () => notifier.state.activeCounts,
    // 📡 /test は実際のパイプライン（送信境界＋地図生成）を通す
    sender: gatedSender,
    maps: cardImages,
    log: commandLog,
    alertVideoEnabled: config.alertVideoEnabled,
  };

  // 🔒 専用モードでは、対象ギルド以外へ招待されても即退出する
  const leaveForeignGuild = async (guild: {
    id: string;
    name: string;
    leave: () => Promise<unknown>;
  }) => {
    if (
      !config.dedicatedGuildId ||
      !isForeignGuild(config.dedicatedGuildId, guild.id)
    )
      return;
    log(
      `専用モードの対象外ギルドのため退出します: ${guild.name} (${guild.id})`,
    );
    try {
      await guild.leave();
    } catch (err) {
      log(`ギルド ${guild.id} からの退出に失敗しました: ${describeError(err)}`);
    }
  };
  client.on(Events.GuildCreate, guild => {
    void leaveForeignGuild(guild);
  });

  client.on('interactionCreate', async interaction => {
    // 🔒 専用モードでは対象ギルド以外のインタラクションに応答しない
    if (!isInteractionAllowed(config.dedicatedGuildId, interaction.guildId))
      return;
    // オートコンプリート（/forecast の地点候補）はチャット入力
    // コマンドとは別に捌く。失敗しても候補が空になるだけで、
    // ログに残して握りつぶす
    if (interaction.isAutocomplete()) {
      try {
        await handleAutocomplete(interaction);
      } catch (err) {
        commandLog(
          `オートコンプリート処理に失敗しました: ${describeError(err)}`,
        );
      }
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    try {
      await handleInteraction(interaction, ctx);
    } catch (err) {
      commandLog(`コマンド処理に失敗しました: ${describeError(err)}`);
      // 📣 未応答なら利用者にも一般的なエラー文を返す（ATLAS Bot
      // 仕様）。deferred 済みなら editReply で返す
      if (!interaction.replied) {
        const content =
          'コマンドの処理中にエラーが発生しました。時間をおいて再試行してください。';
        try {
          if (interaction.deferred) {
            await interaction.editReply(content);
          } else {
            await interaction.reply({content, ephemeral: true});
          }
        } catch {
          // ⚠️ エラー応答にも失敗した場合はログのみ（上記で記録済み）
        }
      }
    }
  });

  client.once(Events.ClientReady, async () => {
    log(`Discord にログインしました: ${client.user?.tag ?? ''}`);
    // 🔒 専用モード: 起動時点で参加している対象外ギルドから退出する
    if (config.dedicatedGuildId) {
      for (const guild of client.guilds.cache.values()) {
        await leaveForeignGuild(guild);
      }
    }
    // 📣 コマンド登録は起動時に1回行う。失敗しても Bot は落とさない
    // （通知の配信を止めないため。単独スクリプト npm run deploy でも
    // 登録できる）
    void registerCommands(config)
      .then(count => commandLog(`スラッシュコマンドを ${count} 件登録しました`))
      .catch(err =>
        commandLog(
          `スラッシュコマンドの登録に失敗しました: ${describeError(err)}`,
        ),
      );
    startPresence(client, atlas);
    master = await loadMasterData(atlas, createLogger('master'));
    masterCache.seed('stations', {stations: master.stations});
    masterCache.seed('station-prefs', {prefs: master.stationPrefs});
    atlas.start();
    summary.start();
    forecastDaily.start();
  });

  const shutdown = () => {
    log('終了します');
    summary.stop();
    forecastDaily.stop();
    atlas.stop();
    /*
     * ------------------
     * 重複排除の未保存分を終了前に書き出す
     * ------------------
     */
    notifier.dedupe.flush();
    void client.destroy();
    process.exit(0);
  };

  await client.login(config.discordToken);
  return shutdown;
}
