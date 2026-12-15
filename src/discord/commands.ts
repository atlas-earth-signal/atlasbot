// ==========================================
// 📌 スラッシュコマンドの定義とハンドラ
// ==========================================
import {
  AttachmentBuilder,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type {AtlasClient} from '../domain/atlas/client.js';
import {masterCountLines, type MasterData} from '../domain/master.js';
import {
  SubscriptionStore,
  alertVideoEnabled,
  kindEnabled,
  FORECAST_DAILY_KIND,
  NOTIFY_KINDS,
  type NotifyKind,
  type Subscription,
} from '../domain/store.js';
import {
  validMentionSettings,
  validRoleId,
  type MentionSettings,
} from '../domain/mention.js';
import {scaleLabel} from '../domain/scale.js';
import {
  EVENT_KINDS,
  type MasterDatasetInfo,
  type QuakeEvent,
} from '../domain/types.js';
import {buildQuakeEmbed} from './embeds/quake.js';
import {describeError} from '../platform/log.js';
import {aggregateQuakes, scaleCountsLine} from '../domain/stats.js';
import {isoToJstLabel} from '../domain/presentation/common.js';
import type {ChannelSender} from './notify.js';
import type {MapProvider, OutgoingAttachment} from '../domain/ports.js';
import {buildTestEmbed, sampleEvents} from './samples.js';
import {
  findCapital,
  getCapitalForecast,
  searchCapitals,
  type CapitalForecast,
  type CapitalPoint,
} from '../domain/forecast.js';
import {buildForecastEmbed} from './embeds/forecast.js';
import {sanitizeEmbed} from './embeds/common.js';
import {
  FORECAST_TABLE_FILENAME,
  buildForecastTablePng,
} from '../render/maps/forecast-table.js';

// 📌 スラッシュコマンドの定義とハンドラ。
// 購読の変更（subscribe / unsubscribe）はチャンネル管理権限を要求する。

export interface CommandContext {
  // 🗄️ 購読ストア
  store: SubscriptionStore;
  // 📡 ATLAS クライアント
  atlas: AtlasClient;
  // 📦 起動時に取得したマスターデータを返す関数
  getMaster: () => MasterData;
  // 🕐 Bot の起動時刻（/monitor の稼働時間表示用）
  startedAt: number;
  // 🔢 有効集合型の現在件数（/monitor 用）
  getActiveCounts: () => {
    warning: number;
    sediment: number;
    heat: number;
    lightning: number;
    hazardRisk: number;
    fdmaReport: number;
    marineWarning: number;
    outlook: number;
    tide: number;
    trafficAnomaly: number;
  };
  // 📡 /test 用の送信境界と地図生成（実際のパイプラインを通すため）
  sender: ChannelSender;
  // 📍 地図生成（任意。実際のパイプラインを通すため）
  maps?: MapProvider;
  // 天気予報くらべの取得（任意。既定は forecast.ts の共有サービス）
  getForecast?: (capital: CapitalPoint) => Promise<CapitalForecast>;
  // 天気予報くらべの表画像の生成（任意。既定は forecast-table の
  // 生成。失敗しても応答は Embed のみで継続する）
  buildForecastImage?: (fc: CapitalForecast) => Buffer | Promise<Buffer>;
  // 📝 ログ出力（任意）
  log?: (message: string) => void;
  // ------------------
  // 警報音つき動画が全体で有効か（任意）。
  // ------------------
  // /subscribe alert-video の応答で有効化の前提を伝えるために使う
  alertVideoEnabled?: boolean;
}

// 📝 最小震度の選択肢（表示名 → 震度コード）
const MIN_SCALE_CHOICES: {name: string; value: number}[] = [
  {name: '震度1以上', value: 10},
  {name: '震度2以上', value: 20},
  {name: '震度3以上', value: 30},
  {name: '震度4以上', value: 40},
  {name: '震度5弱以上', value: 45},
  {name: '震度5強以上', value: 50},
  {name: '震度6弱以上', value: 55},
  {name: '震度6強以上', value: 60},
  {name: '震度7', value: 70},
];

// 📝 種別オプションの表示名
export const KIND_LABELS: Record<SubscribableKind, string> = {
  quake: '地震情報',
  eew: '緊急地震速報',
  tsunami: '津波情報',
  warning: '気象警報・注意報',
  typhoon: '台風情報',
  flood: '指定河川洪水予報',
  sediment: '土砂災害警戒情報',
  tornado: '竜巻注意情報',
  'record-rain': '記録的短時間大雨情報',
  'linear-rain': '顕著な大雨に関する情報',
  volcano: '火山情報',
  river: '河川情報',
  dam: 'ダム諸量',
  heat: '熱中症警戒アラート',
  evacuation: '避難情報',
  'quake-advisory': '地震関連の臨時・解説情報',
  'weather-info': '気象情報',
  'power-outage': '停電情報',
  'telecom-outage': '通信障害情報',
  'road-closure': '道路規制情報',
  lightning: '雷活動度',
  'hazard-risk': '危険度分布',
  'fdma-report': '災害被害報',
  'marine-warning': '海上警報',
  'marine-forecast': '海上予報',
  outlook: '見通し情報',
  tide: '潮位観測情報',
  'traffic-anomaly': '交通量異常',
  'forecast-daily': '天気日報',
};

// 📌 /subscribe から切り替えられる種別（Bot が通知する全28種別）
const SUBSCRIBABLE_KINDS: NotifyKind[] = [...NOTIFY_KINDS];

// 📌 /subscribe のサブコマンドが扱う対象。イベント種別
// （NotifyKind）に、Bot ローカルの定期投稿である天気日報
// （FORECAST_DAILY_KIND）を加えたもの。天気日報はハブのイベント
// ではないため NOTIFY_KINDS には含めず、購読状態も notifyKinds
// ではなく Subscription.forecastDaily で保持する
export type SubscribableKind = NotifyKind | typeof FORECAST_DAILY_KIND;

// 📌 /subscribe のカテゴリ（サブコマンドグループ）と種別の対応。
// Discord の上限（サブコマンド25件/階層）のため、種別はカテゴリ
// 別のグループへ分ける。全種別がちょうど1つのグループに属する
// ことはテストで固定する。ハブ専用種別（Bot が描画しない種別）は
// ここに含めない（DESIGN.md §5）。グループ名は識別子として英語の
// まま残し、表示名（ラベル）は日本語にする（DESIGN.md）
export const SUBSCRIBE_GROUPS: {
  // 📌 グループ名（識別子。Discord の名前規則に合う短い英語のまま）
  name: string;
  // 📌 表示名（グループの説明と一覧表示の見出しに使う、日本語）
  label: string;
  kinds: SubscribableKind[];
}[] = [
  {
    name: 'earthquake',
    label: '地震・火山',
    kinds: ['quake', 'eew', 'quake-advisory', 'volcano'],
  },
  {
    name: 'tsunami',
    label: '津波・海洋',
    kinds: ['tsunami', 'marine-warning', 'marine-forecast', 'tide'],
  },
  {
    name: 'weather',
    label: '気象',
    kinds: [
      'warning',
      'weather-info',
      'typhoon',
      'heat',
      'tornado',
      'linear-rain',
      'record-rain',
      'lightning',
      'outlook',
      FORECAST_DAILY_KIND,
    ],
  },
  {
    name: 'water',
    label: '水害・河川',
    kinds: ['flood', 'sediment', 'river', 'dam', 'hazard-risk'],
  },
  {
    name: 'infrastructure',
    label: '生活',
    kinds: [
      'power-outage',
      'telecom-outage',
      'evacuation',
      'road-closure',
      'fdma-report',
      'traffic-anomaly',
    ],
  },
];

function buildKindSubcommand(
  kind: SubscribableKind,
): (sub: SlashCommandSubcommandBuilder) => SlashCommandSubcommandBuilder {
  return sub => {
    sub
      .setName(kind)
      .setDescription(`${KIND_LABELS[kind]}の通知を切り替える`)
      .addBooleanOption(o =>
        o.setName('enabled').setDescription('通知を受け取るか（省略時は ON）'),
      );
    if (kind === 'quake') {
      sub.addIntegerOption(o =>
        o
          .setName('min_scale')
          .setDescription('通知する最小震度（地震情報のみ）')
          .addChoices(...MIN_SCALE_CHOICES),
      );
    }
    if (kind === FORECAST_DAILY_KIND) {
      sub.addStringOption(o =>
        o
          .setName('location')
          .setDescription('天気日報の地点（県庁所在地。ON には指定が必要）')
          .setAutocomplete(true),
      );
    }
    return sub;
  };
}

function buildSubscribeCommand(): SlashCommandBuilder {
  const cmd = new SlashCommandBuilder()
    .setName('subscribe')
    .setDescription(
      'このチャンネルで防災情報の通知を受け取る（種別ごとに切り替え）',
    )
    // 📌 定義側でも「チャンネルの管理」で守る（実行時の canManage 再確認と二重化）
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels);
  for (const group of SUBSCRIBE_GROUPS) {
    cmd.addSubcommandGroup(g => {
      g.setName(group.name).setDescription(`${group.label}の情報`);
      for (const kind of group.kinds)
        g.addSubcommand(buildKindSubcommand(kind));
      return g;
    });
  }
  // 📌 購読状態の表示はグループに属さない素のサブコマンドにする
  cmd.addSubcommand(sub =>
    sub
      .setName('list')
      .setDescription(
        'このチャンネルの購読状態（種別ごとの ON/OFF）を表示する',
      ),
  );
  // ------------------
  // ロールメンションの設定（既定 off）。
  // ------------------
  cmd.addSubcommand(sub =>
    sub
      .setName('mention')
      .setDescription(
        '重大情報の新規投稿でメンションするロールと条件を設定する（既定 OFF）',
      )
      .addRoleOption(o =>
        o
          .setName('role')
          .setDescription('メンション先のロール（@everyone は指定不可）'),
      )
      .addBooleanOption(o =>
        o
          .setName('enabled')
          .setDescription('メンションを有効にするか（false で解除）'),
      )
      .addBooleanOption(o =>
        o
          .setName('eew')
          .setDescription('緊急地震速報（警報）でメンションするか'),
      )
      .addBooleanOption(o =>
        o
          .setName('strong_quake')
          .setDescription('最大震度5弱以上の地震でメンションするか'),
      )
      .addBooleanOption(o =>
        o
          .setName('tsunami')
          .setDescription('津波警報・大津波警報でメンションするか'),
      ),
  );
  // ------------------
  // 警報音つき動画の追随投稿の可否。
  // ------------------
  cmd.addSubcommand(sub =>
    sub
      .setName('alert-video')
      .setDescription(
        '重大情報への警報音つき動画の追随投稿を切り替える（全体の有効化が前提）',
      )
      .addBooleanOption(o =>
        o.setName('enabled').setDescription('動画を投稿するか（省略時は ON）'),
      ),
  );
  return cmd;
}

// ------------------------------------------
// 📌 コマンド定義
// ------------------------------------------
export const commandDefinitions = [
  buildSubscribeCommand(),
  new SlashCommandBuilder()
    .setName('unsubscribe')
    .setDescription('このチャンネルの防災情報の通知を止める')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder()
    .setName('status')
    .setDescription('ATLAS との接続状態と、このチャンネルの購読状態を表示する'),
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('ATLAS の使い方を表示する'),
  new SlashCommandBuilder()
    .setName('quake')
    .setDescription('最新の地震情報を表示する'),
  new SlashCommandBuilder()
    .setName('forecast')
    .setDescription(
      '天気予報を複数の情報源（気象庁・ECMWF・GFS・気象庁モデル）で比べて表示する',
    )
    .addStringOption(o =>
      o
        .setName('location')
        .setDescription(
          '地点（県庁所在地。省略すると天気日報の地点、無ければ東京）',
        )
        .setRequired(false)
        .setAutocomplete(true),
    ),
  new SlashCommandBuilder()
    .setName('monitor')
    .setDescription(
      'ATLAS の稼働状態（バージョン・取り込み経路・保持件数）と Bot の状態を表示する',
    ),
  new SlashCommandBuilder()
    .setName('stats')
    .setDescription('保持期間内の地震の集計（件数・最大震度など）を表示する'),
  new SlashCommandBuilder()
    .setName('test')
    .setDescription('テスト通知をこのチャンネルに投稿する（通知の表示確認用）')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption(o =>
      o
        .setName('kind')
        .setDescription('投稿するテスト通知の種類（省略するとすべて）')
        // 📌 選択肢の静的列挙は Discord の上限（25件）に達した
        // （25種別＋「すべて」で26件）ため、オートコンプリート
        // へ切り替えた
        .setAutocomplete(true),
    ),
];

export function canManage(interaction: ChatInputCommandInteraction): boolean {
  return (
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels) ??
    false
  );
}

// 📝 購読状態の要約（OFF の種別と最小震度、天気日報）。/subscribe
// の応答と /status で共用する
function subscriptionStateLine(sub: Subscription): string {
  const offKinds = SUBSCRIBABLE_KINDS.filter(k => !kindEnabled(sub, k));
  const stateLine =
    offKinds.length === 0
      ? '全種別: ON'
      : `OFF の種別: ${offKinds.map(k => KIND_LABELS[k]).join('、')}（他は ON）`;
  const daily = sub.forecastDaily
    ? `天気日報: ON（${sub.forecastDaily.location}）`
    : '天気日報: OFF';
  return `${stateLine}\n地震の最小震度: ${scaleLabel(sub.minScale)}\n${daily}\n${mentionStateLine(sub)}\n警報音つき動画: ${alertVideoEnabled(sub) ? 'ON' : 'OFF'}`;
}

// ------------------
// メンション設定の表示行。
// ------------------
export function mentionStateLine(sub: Subscription): string {
  if (!sub.mention) return 'ロールメンション: OFF';
  const conditions: string[] = [];
  if (sub.mention.conditions.eew) conditions.push('緊急地震速報（警報）');
  if (sub.mention.conditions.strongQuake) {
    conditions.push('最大震度5弱以上');
  }
  if (sub.mention.conditions.tsunamiWarning) {
    conditions.push('津波警報・大津波警報');
  }
  return `ロールメンション: ON（<@&${sub.mention.roleId}> / ${conditions.join('・')}）`;
}

// 📌 /subscribe list: このチャンネルの種別ごとの ON/OFF を
// カテゴリ別に ephemeral で表示する
async function handleSubscribeList(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  const sub = ctx.store.get(interaction.channelId);
  if (!sub) {
    await interaction.reply({
      content:
        'このチャンネルは通知を受け取っていません。/subscribe の種別サブコマンドで開始できます。',
      ephemeral: true,
    });
    return;
  }
  const lines = ['**このチャンネルの購読状態**'];
  for (const group of SUBSCRIBE_GROUPS) {
    const items = group.kinds.map(k =>
      k === FORECAST_DAILY_KIND
        ? `${KIND_LABELS[k]}: ${sub.forecastDaily ? `ON（${sub.forecastDaily.location}）` : 'OFF'}`
        : `${KIND_LABELS[k]}: ${kindEnabled(sub, k) ? 'ON' : 'OFF'}`,
    );
    lines.push(`【${group.label}】${items.join(' / ')}`);
  }
  lines.push(`地震の最小震度: ${scaleLabel(sub.minScale)}`);
  lines.push(mentionStateLine(sub));
  lines.push(
    `警報音つき動画: ${alertVideoEnabled(sub) ? 'ON' : 'OFF'}（全体の有効化が前提）`,
  );
  await interaction.reply({
    content: lines.join('\n'),
    ephemeral: true,
    allowedMentions: {parse: []},
  });
}

async function handleSubscribe(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  if (!canManage(interaction)) {
    await interaction.reply({
      content: '購読の変更には「チャンネルの管理」権限が必要です。',
      ephemeral: true,
    });
    return;
  }
  if (
    !interaction.guildId ||
    interaction.channel?.type !== ChannelType.GuildText
  ) {
    await interaction.reply({
      content: 'サーバーのテキストチャンネルで実行してください。',
      ephemeral: true,
    });
    return;
  }
  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'list') {
    return handleSubscribeList(interaction, ctx);
  }
  if (subcommand === 'mention') {
    return handleSubscribeMention(interaction, ctx, interaction.guildId);
  }
  if (subcommand === 'alert-video') {
    return handleSubscribeAlertVideo(interaction, ctx, interaction.guildId);
  }
  // 📌 天気日報はイベント種別ではないため、種別の汎用経路とは
  // 別に扱う（地点の指定が要るため）
  if (subcommand === FORECAST_DAILY_KIND) {
    return handleSubscribeForecastDaily(interaction, ctx, interaction.guildId);
  }
  // 📌 サブコマンド名 = 種別 ID。定義に無い名前は想定外として無視する
  const kind = subcommand as NotifyKind;
  if (!(SUBSCRIBABLE_KINDS as readonly string[]).includes(kind)) return;
  // 📌 enabled の解決: 明示値が正。省略時は ON とする。したがって
  // quake で min_scale だけを指定した場合も地震情報は ON になる
  // （min_scale の指定は有効化を含意する）。OFF のまま震度だけ
  // 変えたい場合は enabled=false を明示する（その場合も min_scale
  // は更新される）。DESIGN.md §5 に記録
  const enabled = interaction.options.getBoolean('enabled') ?? true;
  const minScale =
    kind === 'quake'
      ? (interaction.options.getInteger('min_scale') ?? undefined)
      : undefined;
  const isNew = ctx.store.get(interaction.channelId) === undefined;
  const sub = ctx.store.upsert({
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    minScale,
    notifyKinds: {[kind]: enabled},
  });
  const head = isNew
    ? `このチャンネルで防災情報の通知を開始しました。${KIND_LABELS[kind]}は ${enabled ? 'ON' : 'OFF'} です。`
    : `${KIND_LABELS[kind]}を ${enabled ? 'ON' : 'OFF'} にしました。`;
  // 📌 設定コマンドの応答は実行した人だけに見せる（ephemeral）
  await interaction.reply({
    content: `${head}\n${subscriptionStateLine(sub)}`,
    ephemeral: true,
  });
}

// ------------------
// ロールメンションの設定。
// ------------------
// 既定 off。@everyone（ギルド ID と同じロール）は誤メンション防止の
// ため受け付けない。条件を省略した場合は既存設定を引き継ぎ、
// 既存も無ければ全条件 ON とする。全条件 OFF の設定は保存しない
async function handleSubscribeMention(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
  guildId: string,
): Promise<void> {
  const enabled = interaction.options.getBoolean('enabled');
  const role = interaction.options.getRole('role');
  const existing = ctx.store.get(interaction.channelId);
  const reply = async (content: string): Promise<void> => {
    await interaction.reply({
      content,
      ephemeral: true,
      allowedMentions: {parse: []},
    });
  };
  if (enabled === false) {
    const sub = ctx.store.upsert({
      guildId,
      channelId: interaction.channelId,
      mention: null,
    });
    await reply(
      `ロールメンションを OFF にしました。\n${subscriptionStateLine(sub)}`,
    );
    return;
  }
  // ------------------
  // @everyone ロールは指定できない。
  // ------------------
  if (role && role.id === guildId) {
    await reply(
      '@everyone はメンション先に指定できません。専用のロールを指定してください。',
    );
    return;
  }
  const roleId = role ? validRoleId(role.id) : existing?.mention?.roleId;
  if (!roleId) {
    await reply(
      'メンション先のロールを指定してください（例: /subscribe mention role:@防災）。解除は enabled:false です。',
    );
    return;
  }
  const prev = existing?.mention?.conditions;
  const pick = (
    name: string,
    key: keyof MentionSettings['conditions'],
  ): boolean => interaction.options.getBoolean(name) ?? prev?.[key] ?? true;
  const settings = validMentionSettings({
    roleId,
    conditions: {
      eew: pick('eew', 'eew'),
      strongQuake: pick('strong_quake', 'strongQuake'),
      tsunamiWarning: pick('tsunami', 'tsunamiWarning'),
    },
  });
  if (!settings) {
    await reply(
      '条件が全て OFF のため保存しませんでした。少なくとも1つの条件を ON にするか、enabled:false で解除してください。',
    );
    return;
  }
  const sub = ctx.store.upsert({
    guildId,
    channelId: interaction.channelId,
    mention: settings,
  });
  // ------------------
  // メンション不可ロールへの注意。
  // ------------------
  const mentionable =
    role !== null && 'mentionable' in role ? role.mentionable : undefined;
  const note =
    mentionable === false
      ? '\n※このロールは「メンション可能」でないため、Bot に「@everyone、@here、すべてのロールにメンション」権限が無いと通知が飛びません。'
      : '';
  await reply(
    `ロールメンションを設定しました。重大情報の新規投稿でのみメンションし、編集の追従では再メンションしません。${note}\n${subscriptionStateLine(sub)}`,
  );
}

// ------------------
// 警報音つき動画の切り替え。
// ------------------
// チャンネル単位の可否だけを保存する。実際に投稿されるのは、
// 運用側で全体が有効化（ATLASBOT_ALERT_VIDEO_ENABLED=1＋ffmpeg）
// されている場合だけ
async function handleSubscribeAlertVideo(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
  guildId: string,
): Promise<void> {
  const enabled = interaction.options.getBoolean('enabled') ?? true;
  const sub = ctx.store.upsert({
    guildId,
    channelId: interaction.channelId,
    alertVideo: enabled,
  });
  const note = ctx.alertVideoEnabled
    ? ''
    : '\n※現在、Bot 全体では警報音つき動画が無効化されているため、この設定だけでは投稿されません（運用側の有効化が必要です）。';
  await interaction.reply({
    content: `警報音つき動画を ${enabled ? 'ON' : 'OFF'} にしました。対象は緊急地震速報（警報）・最大震度5弱以上・津波警報級のみで、本体の通知の後に追随投稿します。${note}\n${subscriptionStateLine(sub)}`,
    ephemeral: true,
    allowedMentions: {parse: []},
  });
}

// 📰 天気日報の切り替え。ON には地点（県庁所在地）が必須で、地点は
// location オプション（オートコンプリート。/forecast の地点指定と
// 同じ作法）で受ける。地点の指定が無く保存済みの地点も無い場合は、
// 状態を変えずに指定を促す。OFF は地点なしで切り替えられる。地点
// だけを変えたい場合は、地点を指定して再実行する（enabled 省略時は
// ON として解決する既存規則のまま）。応答は ephemeral
async function handleSubscribeForecastDaily(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
  guildId: string,
): Promise<void> {
  const enabled = interaction.options.getBoolean('enabled') ?? true;
  const locationInput = interaction.options.getString('location');
  const existing = ctx.store.get(interaction.channelId);
  if (!enabled) {
    const sub = ctx.store.upsert({
      guildId,
      channelId: interaction.channelId,
      forecastDaily: null,
    });
    await interaction.reply({
      content: `天気日報を OFF にしました。\n${subscriptionStateLine(sub)}`,
      ephemeral: true,
    });
    return;
  }
  if (locationInput !== null && !findCapital(locationInput)) {
    await interaction.reply({
      content: `地点「${locationInput}」は県庁所在地の一覧にありません。入力候補から選んでください。`,
      ephemeral: true,
    });
    return;
  }
  const location = locationInput ?? existing?.forecastDaily?.location;
  if (!location) {
    await interaction.reply({
      content:
        '天気日報を ON するには地点の指定が必要です。location に県庁所在地を指定して実行してください（例: /subscribe weather forecast-daily location:東京）。',
      ephemeral: true,
    });
    return;
  }
  const changed =
    existing?.forecastDaily !== undefined &&
    existing.forecastDaily.location !== location;
  const sub = ctx.store.upsert({
    guildId,
    channelId: interaction.channelId,
    forecastDaily: {location},
  });
  const head = changed
    ? `天気日報の地点を ${location} に変更しました。`
    : `天気日報を ON にしました（地点: ${location}）。毎朝7時に天気予報くらべを投稿します。`;
  await interaction.reply({
    content: `${head}\n${subscriptionStateLine(sub)}`,
    ephemeral: true,
  });
}

async function handleUnsubscribe(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  if (!canManage(interaction)) {
    await interaction.reply({
      content: '購読の変更には「チャンネルの管理」権限が必要です。',
      ephemeral: true,
    });
    return;
  }
  const removed = ctx.store.remove(interaction.channelId);
  // 📌 設定コマンドの応答は実行した人だけに見せる（ephemeral）
  await interaction.reply({
    content: removed
      ? 'このチャンネルの通知を停止しました。'
      : 'このチャンネルは通知を受け取っていません。',
    ephemeral: true,
  });
}

// ⚠️ マスターデータの索引を実行時点の最新で取得する。
// 失敗したら起動時スナップショットにフォールバックする
export async function fetchMasterIndex(
  ctx: CommandContext,
): Promise<MasterDatasetInfo[]> {
  try {
    return await ctx.atlas.getMasterIndex();
  } catch {
    return ctx.getMaster().index;
  }
}

async function handleStatus(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  await interaction.deferReply();
  let atlasLine = `接続状態: ${ctx.atlas.connected ? '接続中' : '再接続中'}`;
  try {
    const status = await ctx.atlas.getStatus();
    const total =
      status.counts?.total ??
      Object.values(status.counts ?? {}).reduce((a, b) => a + b, 0);
    atlasLine += `\nATLAS バージョン: ${status.version} / 保持イベント: ${total} 件 / EEW 配信: ${status.eewDelivery ? 'あり' : 'なし'}`;
  } catch {
    atlasLine += '\nATLAS の状態取得に失敗しました';
  }
  const sub = ctx.store.get(interaction.channelId);
  const subLine = sub
    ? (() => {
        const off = SUBSCRIBABLE_KINDS.filter(k => !kindEnabled(sub, k));
        const kinds =
          off.length === 0
            ? '全種別 ON'
            : `OFF: ${off.map(k => KIND_LABELS[k]).join('、')}`;
        return `購読: あり（${kinds}、最小震度 ${scaleLabel(sub.minScale)}）`;
      })()
    : '購読: なし（/subscribe で開始できます）';
  const masterIndex = await fetchMasterIndex(ctx);
  const embed = new EmbedBuilder()
    .setTitle('ATLAS 状態')
    .setColor(0x42a5f5)
    .setDescription(`${atlasLine}\n${subLine}`)
    // 🕐 稼働時間は /monitor と同じ表記（uptimeLabel）で /status
    // にも載せる
    .addFields(
      {
        name: 'Bot 稼働時間',
        value: uptimeLabel(ctx.startedAt, Date.now()),
        inline: true,
      },
      {
        name: 'マスターデータ件数（ATLAS 配信）',
        value: masterCountLines(masterIndex).join('\n'),
      },
    );
  await interaction.editReply({embeds: [sanitizeEmbed(embed)]});
}

async function handleHelp(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const embed = new EmbedBuilder()
    .setTitle('ATLAS の使い方')
    .setColor(0x42a5f5)
    .setDescription(
      [
        'ATLAS は、ATLAS ハブから受け取った防災情報を Discord に届ける Bot です。',
        '',
        '**コマンド**',
        '`/subscribe` — 種別ごとに通知の ON/OFF を切り替える（カテゴリ別のサブコマンド。例: `/subscribe earthquake quake`。地震は最小震度も指定できます。要「チャンネルの管理」権限。応答は実行した人だけに表示されます）',
        '`/subscribe list` — このチャンネルの購読状態（種別ごとの ON/OFF）を表示する（応答は実行した人だけに表示されます）',
        '`/unsubscribe` — このチャンネルの通知を止める（要「チャンネルの管理」権限。応答は実行した人だけに表示されます）',
        '`/status` — ATLAS との接続状態と購読状態を表示する',
        '`/quake` — 最新の地震情報を表示する',
        '`/forecast` — 天気予報を複数の情報源（気象庁・ECMWF・GFS・気象庁モデル）で比べて表示する（地点は県庁所在地から選択。省略すると天気日報の地点、無ければ東京を日報形式で表示）',
        '`/subscribe weather forecast-daily` — 天気日報（毎朝7時に天気予報くらべを投稿）の ON/OFF と地点を設定する（地点は県庁所在地。要「チャンネルの管理」権限。応答は実行した人だけに表示されます）',
        '`/subscribe mention` — 重大情報（緊急地震速報の警報・最大震度5弱以上・津波警報級）の新規投稿でメンションするロールと条件を設定する（既定 OFF。編集の追従では再メンションしません。要「チャンネルの管理」権限）',
        '`/subscribe alert-video` — 重大情報への警報音つき動画の追随投稿を切り替える（全体の有効化が前提。要「チャンネルの管理」権限）',
        '`/monitor` — ATLAS の稼働状態と Bot の状態を表示する',
        '`/stats` — 保持期間内の地震の集計を表示する',
        '`/test` — テスト通知をこのチャンネルに投稿する（通知の表示確認用。要「チャンネルの管理」権限）',
        '`/help` — このヘルプを表示する',
        '',
        '通知される情報: 地震情報 / 緊急地震速報 / 津波情報 / 気象警報・注意報 / 台風情報 / 指定河川洪水予報 / 土砂災害警戒情報 / 竜巻注意情報 / 記録的短時間大雨情報 / 顕著な大雨に関する情報 / 火山情報 / 河川情報 / ダム諸量 / 熱中症警戒アラート / 避難情報 / 地震関連の臨時・解説情報 / 気象情報 / 停電情報 / 通信障害情報 / 道路規制情報 / 雷活動度 / 危険度分布 / 災害被害報 / 海上警報 / 海上予報 / 見通し情報 / 潮位観測情報 / 交通量異常（雷活動度・危険度分布・災害被害報・海上警報・海上予報・見通し情報・潮位観測情報・交通量異常は既定は OFF で、/subscribe で有効化したチャンネルだけに通知します）',
        '全種別の通知に、対象地域や河川・座標などの位置情報を特定できる場合は地図画像（レポート形式）が付きます。位置を特定できない場合はテキストのみで通知します。毎朝7時に前日分の地震まとめを投稿します（地震情報が有効なチャンネル）。天気日報を有効にしたチャンネルには、毎朝7時にその地点の天気予報くらべも投稿します。',
        '出典: 気象庁・P2P地震情報｜ATLAS 編集電文',
      ].join('\n'),
    );
  await interaction.reply({embeds: [embed], ephemeral: true});
}

async function handleQuake(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  await interaction.deferReply();
  try {
    const events = await ctx.atlas.getEvents({kind: 'quake', limit: 1});
    const latest = events[0] as QuakeEvent | undefined;
    if (!latest) {
      await interaction.editReply('保持されている地震情報がありません。');
      return;
    }
    await interaction.editReply({embeds: [buildQuakeEmbed(latest)]});
  } catch {
    await interaction.editReply('地震情報の取得に失敗しました。');
  }
}

// 地点未指定で東京へ既定したときに Embed へ添える注記（1行）
export const FORECAST_TOKYO_FALLBACK_NOTE =
  '地点未指定のため東京を表示しています。/subscribe で天気日報の地点を設定するとその地点になります。';

// 天気予報くらべ。気象庁（公式）と数値予報モデル3つを今日・明日で
// 並べる。データは ATLAS の forecast-compare を優先し、使えない
// ときは Bot が直接引く（forecast.ts）。
// 日本国内の予報のため日本語プロファイル専用で、ATLAS Global には
// 追加しない（道路規制情報と同じ製品差）。
// 地点は任意: 明示指定があれば「天気予報くらべ（地点）」で
// 出し、省略時は (1) そのチャンネルの天気日報の地点 → 日報形式
// （標題「天気日報（地点）」）、(2) どちらも無ければ東京 → 日報
// 形式＋既定の注記、の順に解決する
async function handleForecast(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  const name = interaction.options.getString('location');
  let capital: CapitalPoint | null = null;
  let dailyForm = false;
  let defaultedToTokyo = false;
  if (name) {
    capital = findCapital(name);
    if (!capital) {
      await interaction.reply({
        content: `地点「${name}」は県庁所在地の一覧にありません。入力候補から選んでください。`,
        ephemeral: true,
      });
      return;
    }
  } else {
    const dailyLocation = ctx.store.get(interaction.channelId)?.forecastDaily
      ?.location;
    if (dailyLocation) capital = findCapital(dailyLocation);
    if (capital) {
      dailyForm = true;
    } else {
      // 天気日報の地点が無い（または解決できない）場合は東京へ
      // 既定し、日報形式＋注記で出す
      capital = findCapital('東京');
      dailyForm = true;
      defaultedToTokyo = true;
    }
  }
  if (!capital) {
    await interaction.reply({
      content: '地点を解決できませんでした。',
      ephemeral: true,
    });
    return;
  }
  await interaction.deferReply();
  const getForecast = ctx.getForecast ?? getCapitalForecast;
  const fc = await getForecast(capital);
  const anySource =
    fc.jma !== null || Object.values(fc.models).some(m => m !== null);
  if (!anySource) {
    await interaction.editReply(
      '予報を取得できませんでした。時間をおいて再試行してください。',
    );
    return;
  }
  const embed = dailyForm
    ? buildForecastEmbed(fc, {
        title: `天気日報（${capital.city}）`,
        note: defaultedToTokyo ? FORECAST_TOKYO_FALLBACK_NOTE : undefined,
      })
    : buildForecastEmbed(fc);
  // 表画像は Embed と同じデータから添付する。生成に失敗しても
  // 応答自体は止めず、Embed のみで返す（地図の作法と同じ）
  let files: AttachmentBuilder[] = [];
  try {
    const buildImage = ctx.buildForecastImage ?? buildForecastTablePng;
    const png = await buildImage(fc);
    embed.setImage(`attachment://${FORECAST_TABLE_FILENAME}`);
    files = [new AttachmentBuilder(png, {name: FORECAST_TABLE_FILENAME})];
  } catch (err) {
    ctx.log?.(
      `天気予報くらべの表画像の生成に失敗しました（Embed のみで返します）: ${describeError(err)}`,
    );
  }
  await interaction.editReply({embeds: [embed], files});
}

// /forecast の地点オートコンプリート。県庁所在地47件から、入力を
// 都市名か地方名に含むものを最大25件返す
export async function handleForecastAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const focused = interaction.options.getFocused();
  const choices = searchCapitals(focused).map(c => ({
    name: `${c.city}（${c.region}）`,
    value: c.city,
  }));
  await interaction.respond(choices);
}

// /test の種別オートコンプリート。候補は「すべて」＋全種別で、
// 入力に合うもの（表示名か種別 ID に含むもの）を最大25件返す。
// 入力が空のときは種別25件だけを返す（「すべて」は種別を
// 省略した場合と同じで、入力を始めれば候補に出る）
export function testKindAutocompleteChoices(
  focused: string,
): {name: string; value: string}[] {
  const all = [
    {name: 'すべて', value: 'all'},
    ...EVENT_KINDS.map(kind => ({name: KIND_LABELS[kind], value: kind})),
  ];
  const q = focused.trim().toLowerCase();
  if (q === '') return all.slice(1);
  return all
    .filter(
      c =>
        c.name.toLowerCase().includes(q) || c.value.toLowerCase().includes(q),
    )
    .slice(0, 25);
}

export async function handleTestKindAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const focused = interaction.options.getFocused();
  await interaction.respond(testKindAutocompleteChoices(focused));
}

// オートコンプリートの振り分け（/forecast の地点と、/subscribe
// weather forecast-daily の地点が対象。どちらも県庁所在地の候補。
// /test の種別も対象）
export async function handleAutocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  if (interaction.commandName === 'forecast') {
    return handleForecastAutocomplete(interaction);
  }
  if (interaction.commandName === 'test') {
    return handleTestKindAutocomplete(interaction);
  }
  if (interaction.commandName === 'subscribe') {
    const focused = interaction.options.getFocused(true);
    if (focused.name === 'location') {
      return handleForecastAutocomplete(interaction);
    }
  }
}
// 🕐 稼働時間の表示（"2日 3時間" / "3時間 12分" / "12分"）
export function uptimeLabel(startedAt: number, now: number): string {
  const totalMin = Math.max(0, Math.floor((now - startedAt) / 60000));
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}日 ${hours}時間`;
  if (hours > 0) return `${hours}時間 ${mins}分`;
  return `${mins}分`;
}

// 📝 取り込み経路の表示名
export const SOURCE_LABELS: Record<string, string> = {
  p2p551: 'P2P地震情報',
  jmaWarning: '気象庁 警報',
  jmaTyphoon: '気象庁 台風',
  jmaXmlExtra: '気象庁防災情報XML（気象）',
  jmaXmlEqvol: '気象庁防災情報XML（地震火山）',
  river: '川の防災情報',
  heat: '環境省 WBGT',
  'evac-portal': '自治体防災ポータル',
  'evac-yahoo': 'Yahoo!天気・災害',
  dmdss: 'DMDSS',
  wolfx: 'Wolfx',
};

async function handleMonitor(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  await interaction.deferReply();
  const embed = new EmbedBuilder()
    .setTitle('ATLAS モニター')
    .setColor(0x42a5f5);
  const active = ctx.getActiveCounts();
  embed.addFields(
    {
      name: 'ATLAS 接続',
      value: ctx.atlas.connected ? '接続中' : '再接続中',
      inline: true,
    },
    {
      name: 'Bot 稼働時間',
      value: uptimeLabel(ctx.startedAt, Date.now()),
      inline: true,
    },
    {name: '購読チャンネル', value: `${ctx.store.size} 件`, inline: true},
    {
      name: '現在有効な警報等（Bot 把握分）',
      value: `警報・注意報 ${active.warning} 区域 / 土砂 ${active.sediment} 市町村 / 熱中症 ${active.heat} 区域 / 雷 ${active.lightning} 県 / 危険度 ${active.hazardRisk} 県 / 被害報 ${active.fdmaReport} 災害 / 海上警報 ${active.marineWarning} 系列 / 見通し ${active.outlook} 系列 / 潮位 ${active.tide} 観測点 / 交通量 ${active.trafficAnomaly} 観測点`,
    },
  );
  try {
    const status = await ctx.atlas.getStatus();
    const total =
      status.counts?.total ??
      Object.values(status.counts ?? {}).reduce((a, b) => a + b, 0);
    embed.addFields(
      {name: 'ATLAS バージョン', value: status.version, inline: true},
      {
        name: 'EEW 配信',
        value: status.eewDelivery ? 'あり' : 'なし',
        inline: true,
      },
      {name: 'SSE クライアント', value: `${status.sseClients}`, inline: true},
      {name: '保持イベント', value: `${total} 件`, inline: true},
    );
    const kindCounts = Object.entries(status.counts ?? {})
      .filter(([k, v]) => k !== 'total' && typeof v === 'number' && v > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${KIND_LABELS[k as SubscribableKind] ?? k} ${v}`)
      .join(' / ');
    if (kindCounts)
      embed.addFields({name: '種別ごとの保持件数', value: kindCounts});
    const sourceLines = Object.entries(status.sources ?? {}).map(
      ([name, s]) => {
        const label = SOURCE_LABELS[name] ?? name;
        const last = s.lastSuccessAt ? isoToJstLabel(s.lastSuccessAt) : '―';
        return `${label}: 最終成功 ${last}`;
      },
    );
    if (sourceLines.length > 0) {
      embed.addFields({name: '取り込み経路', value: sourceLines.join('\n')});
    }
  } catch {
    embed.addFields({name: 'ATLAS 状態', value: '取得に失敗しました'});
  }
  const masterIndex = await fetchMasterIndex(ctx);
  embed.addFields({
    name: 'マスターデータ件数',
    value: masterCountLines(masterIndex).join(' / '),
  });
  await interaction.editReply({embeds: [sanitizeEmbed(embed)]});
}

async function handleStats(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  await interaction.deferReply();
  try {
    /*
     * ------------------
     * 1ページ分だけで集計して過少にならないよう全件辿る
     * ------------------
     */
    const events = (await ctx.atlas.getAllEvents({
      kind: 'quake',
      limit: 200,
    })) as QuakeEvent[];
    const stats = aggregateQuakes(events);
    const embed = new EmbedBuilder()
      .setTitle('地震の集計')
      .setColor(0x42a5f5)
      .setDescription(
        'ATLAS の保持期間（最大72時間）内に記録された地震の集計です。保持期間より前の地震は含まれません。',
      );
    if (stats.count === 0) {
      embed.addFields({
        name: '件数',
        value: '0件（保持されている地震情報がありません）',
      });
    } else {
      embed.addFields(
        {name: '件数', value: `${stats.count}件`, inline: true},
        {name: '震度5弱以上', value: `${stats.strongCount}件`, inline: true},
        {name: 'M5.0以上', value: `${stats.bigMagnitudeCount}件`, inline: true},
        {name: '震度別の件数', value: scaleCountsLine(stats)},
      );
      if (stats.maxEvent) {
        const e = stats.maxEvent;
        embed.addFields({
          name: '最大震度の地震',
          value: `${e.hypocenter}（最大震度 ${scaleLabel(e.maxScale)} / ${e.time}）`,
        });
      }
      if (stats.latest) {
        embed.addFields({
          name: '最新の地震',
          value: `${stats.latest.hypocenter}（${stats.latest.time}）`,
        });
      }
    }
    await interaction.editReply({embeds: [embed]});
  } catch {
    await interaction.editReply('集計の取得に失敗しました。');
  }
}

// ⚠️ テスト通知。購読チャンネルで「通知が実際にどう届くか」を確認する
// ためのもので、実際のパイプライン（Embed 変換＋地図生成＋送信）を
// 通す。権限は /subscribe と同じ「チャンネルの管理」を必須とし、
// 投稿先は実行したチャンネルに限る。サンプルは架空の日時・内容で、
// Embed には必ずテスト表記が付く（src/samples.ts）
async function handleTest(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  if (!canManage(interaction)) {
    await interaction.reply({
      content: 'テスト通知の投稿には「チャンネルの管理」権限が必要です。',
      ephemeral: true,
    });
    return;
  }
  if (
    !interaction.guildId ||
    interaction.channel?.type !== ChannelType.GuildText
  ) {
    await interaction.reply({
      content: 'サーバーのテキストチャンネルで実行してください。',
      ephemeral: true,
    });
    return;
  }
  await interaction.deferReply({ephemeral: true});
  const events = sampleEvents(interaction.options.getString('kind'));
  let sent = 0;
  for (const event of events) {
    const embed = buildTestEmbed(event);
    let attachment: OutgoingAttachment | undefined;
    if (ctx.maps) {
      try {
        attachment = (await ctx.maps.generate(event)) ?? undefined;
      } catch (err) {
        ctx.log?.(
          `テスト通知の地図生成に失敗しました (kind=${event.kind}): ${describeError(err)}`,
        );
      }
      if (attachment) embed.setImage(`attachment://${attachment.name}`);
    }
    try {
      await ctx.sender.send(interaction.channelId, {embed, attachment});
      sent++;
    } catch (err) {
      ctx.log?.(
        `テスト通知の送信に失敗しました (kind=${event.kind}): ${describeError(err)}`,
      );
    }
  }
  await interaction.editReply(
    sent > 0
      ? `テスト通知を ${sent} 件、このチャンネルに投稿しました。いずれも架空のサンプルで、実際の防災情報ではありません。`
      : 'テスト通知の投稿に失敗しました。',
  );
}

// ------------------------------------------
// 📌 コマンドの振り分け
// ------------------------------------------
export async function handleInteraction(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  switch (interaction.commandName) {
    case 'subscribe':
      return handleSubscribe(interaction, ctx);
    case 'unsubscribe':
      return handleUnsubscribe(interaction, ctx);
    case 'status':
      return handleStatus(interaction, ctx);
    case 'help':
      return handleHelp(interaction);
    case 'quake':
      return handleQuake(interaction, ctx);
    case 'forecast':
      return handleForecast(interaction, ctx);
    case 'monitor':
      return handleMonitor(interaction, ctx);
    case 'stats':
      return handleStats(interaction, ctx);
    case 'test':
      return handleTest(interaction, ctx);
    default:
      return;
  }
}

// 📝 購読種別の一覧（テスト・表示用）
export function subscribableKinds(): readonly NotifyKind[] {
  return SUBSCRIBABLE_KINDS;
}

export {NOTIFY_KINDS};
