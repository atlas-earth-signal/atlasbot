// ==========================================
// 見送り項目（メンション・動画・地点・バッジ・警報集約）のテスト
// ==========================================
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  Notifier,
  type ChannelSender,
  type OutgoingMessage,
} from '../src/discord/notify.js';
import {buildQuakeEmbed} from '../src/discord/embeds/quake.js';
import {SubscriptionStore} from '../src/domain/store.js';
import {
  mentionConditionFor,
  mentionRoleFor,
  validMentionSettings,
  validRoleId,
} from '../src/domain/mention.js';
import {
  isAlertVideoTarget,
  synthesizeAlertWav,
} from '../src/domain/alert-video.js';
import {diffPowerOutageMunicipalities} from '../src/domain/power-outage-diff.js';
import {quakeTopPoints} from '../src/domain/quake-points.js';
import {createAlertVideoProvider} from '../src/render/alert-video.js';
import type {
  EewEvent,
  PowerOutageEvent,
  QuakeEvent,
  TsunamiEvent,
  WarningEvent,
} from '../src/domain/types.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-29T00:00:00.000Z',
  updatedAt: '2026-11-29T00:00:00.000Z',
};
const ROLE_ID = '123456789012345678';

// ------------------
// 送信・編集を記録するフェイク。
// ------------------
class FakeSender implements ChannelSender {
  readonly sends: {channelId: string; message: OutgoingMessage}[] = [];
  readonly edits: {
    channelId: string;
    messageId: string;
    message: OutgoingMessage;
  }[] = [];
  private seq = 0;
  async send(
    channelId: string,
    message: OutgoingMessage,
  ): Promise<string | null> {
    this.sends.push({channelId, message});
    return `m${++this.seq}`;
  }
  async edit(
    channelId: string,
    messageId: string,
    message: OutgoingMessage,
  ): Promise<void> {
    this.edits.push({channelId, messageId, message});
  }
}

function makeNotifier(
  options: {
    mention?: boolean;
    alertVideo?: boolean;
    videoProvider?: boolean;
  } = {},
): {
  notifier: Notifier;
  sender: FakeSender;
  store: SubscriptionStore;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-deferred-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({
    guildId: 'g1',
    channelId: 'c1',
    mention: options.mention
      ? {
          roleId: ROLE_ID,
          conditions: {eew: true, strongQuake: true, tsunamiWarning: true},
        }
      : undefined,
    alertVideo: options.alertVideo,
  });
  const sender = new FakeSender();
  // ------------------
  // 地震の発生時刻（JST 表記）から60分以内の時刻に固定する。
  // ------------------
  const nowMs = Date.parse('2026-11-28T15:05:00.000Z');
  const notifier = new Notifier(
    store,
    sender,
    undefined,
    undefined,
    () => nowMs,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.videoProvider
      ? {
          alertVideo: {
            async generate() {
              return {name: 'alert.mp4', data: Buffer.from('mp4')};
            },
          },
        }
      : {},
  );
  return {
    notifier,
    sender,
    store,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

function eew(serial: number, over: Partial<EewEvent> = {}): EewEvent {
  const sec = String(serial).padStart(2, '0');
  return {
    ...BASE,
    kind: 'eew',
    key: 'eew-1',
    baseKey: 'eew-1',
    time: `2026/11/29 00:00:${sec}`,
    originTime: '2026/11/29 00:00:00',
    cancel: false,
    isWarn: false,
    isFinal: false,
    serial,
    eventId: '20261129000000',
    isAssumption: false,
    hypocenter: '群馬県南部',
    estScale: 45,
    estMagnitude: 5.0,
    prefs: ['群馬県'],
    lat: 36.3,
    lon: 139.0,
    depthKm: 40,
    areaArrivals: [],
    areaScales: [],
    updatedAt: `2026-11-29T00:00:${sec}.000Z`,
    ...over,
  } as EewEvent;
}

function quake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: '551:2026/11/29 00:00:00|不明',
    id: 'quake-1',
    telegramId: 't1',
    time: '2026/11/29 00:00:00',
    announcedTime: '2026/11/29 00:01:00',
    originTime: null,
    hypocenter: '不明',
    magnitude: null,
    depthKm: null,
    maxScale: 45,
    tsunamiKind: 'Checking',
    tsunamiText: null,
    foreign: false,
    issueType: 'ScalePrompt',
    issueCorrect: '',
    lat: null,
    lon: null,
    topPoint: null,
    topPointIsArea: true,
    prefScales: [{pref: '群馬県', scale: 45}],
    points: [{pref: '群馬県', name: '群馬県南部', scale: 45, isArea: true}],
    ...over,
  } as QuakeEvent;
}

function tsunami(over: Partial<TsunamiEvent> = {}): TsunamiEvent {
  return {
    ...BASE,
    kind: 'tsunami',
    key: 'ts1',
    id: 'tsunami-1',
    time: '2026/11/29 00:03:00',
    cancelled: false,
    grade: 'Warning',
    areas: [
      {
        name: '宮城県沿岸',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
    ],
    ...over,
  } as TsunamiEvent;
}

function warning(over: Partial<WarningEvent> = {}): WarningEvent {
  return {
    ...BASE,
    kind: 'warning',
    key: 'w1',
    id: 'warning-1',
    officeCode: '441000',
    prefName: '群馬県',
    areaCode: '200010',
    areaName: '南部',
    reportDatetime: '2026-11-29T00:00:00+09:00',
    headline: '大雨警報が発表されました',
    warnings: [{code: '03', name: '大雨警報', status: '発表', severity: 3}],
    maxSeverity: 3,
    time: '2026/11/29 00:00:00',
    released: false,
    ...over,
  } as WarningEvent;
}

function outage(over: Partial<PowerOutageEvent> = {}): PowerOutageEvent {
  return {
    ...BASE,
    kind: 'power-outage',
    key: 'po1',
    id: 'outage-1',
    utilityId: 'tepco-pg',
    utilityName: '東京電力パワーグリッド',
    prefCode: '10',
    prefName: '群馬県',
    status: 'ongoing',
    municipalities: [
      {
        name: '前橋市',
        households: 100,
        householdsLabel: '約100軒',
        lessThan: false,
      },
    ],
    totalHouseholds: 100,
    totalHouseholdsLabel: '約100軒',
    reportedAt: '2026-11-29T00:00:00.000Z',
    time: '2026-11-29T00:00:00.000Z',
    sourceUrl: 'https://example.com/',
    transition: 'occurred',
    ...over,
  } as PowerOutageEvent;
}

// ------------------
// メンション条件の厳格さ。
// ------------------
test('メンション条件: EEW警報・震度5弱以上・津波警報級だけに当たる', () => {
  assert.equal(mentionConditionFor(eew(1, {isWarn: true})), 'eew');
  assert.equal(mentionConditionFor(eew(1, {isWarn: false})), null);
  assert.equal(mentionConditionFor(eew(1, {isWarn: true, cancel: true})), null);
  assert.equal(mentionConditionFor(quake({maxScale: 45})), 'strongQuake');
  assert.equal(mentionConditionFor(quake({maxScale: 40})), null);
  assert.equal(mentionConditionFor(quake({maxScale: 55, foreign: true})), null);
  assert.equal(mentionConditionFor(tsunami()), 'tsunamiWarning');
  assert.equal(
    mentionConditionFor(tsunami({grade: 'MajorWarning'})),
    'tsunamiWarning',
  );
  assert.equal(mentionConditionFor(tsunami({grade: 'Watch'})), null);
  assert.equal(mentionConditionFor(tsunami({cancelled: true})), null);
  // ------------------
  // 設定が無い・条件が無効ならメンションしない。
  // ------------------
  assert.equal(mentionRoleFor(undefined, eew(1, {isWarn: true})), null);
  assert.equal(
    mentionRoleFor(
      {roleId: ROLE_ID, conditions: {eew: false, strongQuake: true}},
      eew(1, {isWarn: true}),
    ),
    null,
  );
  // ------------------
  // ロール ID の検証（@everyone 等を通さない）。
  // ------------------
  assert.equal(validRoleId('@everyone'), undefined);
  assert.equal(validRoleId(`<@&${ROLE_ID}>`), undefined);
  assert.equal(validRoleId(ROLE_ID), ROLE_ID);
  assert.equal(
    validMentionSettings({roleId: ROLE_ID, conditions: {eew: false}}),
    undefined,
  );
});

// ------------------
// EEW のメンションと編集追従。
// ------------------
test('EEW: 予報ではメンションせず、警報への格上げで新規投稿してメンション、続報の編集では再メンションしない', async () => {
  const {notifier, sender, cleanup} = makeNotifier({mention: true});
  try {
    await notifier.handleEvent(eew(1), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.sends[0].message.mentionRoleId, undefined);

    await notifier.handleEvent(eew(2, {isWarn: true}), {replay: false});
    assert.equal(sender.sends.length, 2, '格上げ時は新規投稿する');
    assert.equal(sender.sends[1].message.mentionRoleId, ROLE_ID);
    assert.equal(sender.sends[1].message.content, `<@&${ROLE_ID}>`);

    await notifier.handleEvent(eew(3, {isWarn: true}), {replay: false});
    assert.equal(sender.sends.length, 2, '続報で新規投稿しない');
    assert.equal(sender.edits.length, 1);
    assert.equal(sender.edits[0].message.mentionRoleId, undefined);
    assert.equal(sender.edits[0].message.content, undefined);
  } finally {
    cleanup();
  }
});

// ------------------
// 地震・津波のメンション重複防止。
// ------------------
test('地震: 震度5弱の速報でメンションし、詳細報の編集では再メンションしない', async () => {
  const {notifier, sender, cleanup} = makeNotifier({mention: true});
  try {
    await notifier.handleEvent(quake(), {replay: false});
    assert.equal(sender.sends[0].message.mentionRoleId, ROLE_ID);
    await notifier.handleEvent(
      quake({
        issueType: 'DetailScale',
        hypocenter: '群馬県南部',
        magnitude: 5.0,
        depthKm: 40,
        updatedAt: '2026-11-29T00:03:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 1);
    assert.equal(sender.edits[0].message.mentionRoleId, undefined);
  } finally {
    cleanup();
  }
});

test('津波: 同じグレードの続報では再メンションせず、大津波警報への格上げで改めてメンションする', async () => {
  const {notifier, sender, cleanup} = makeNotifier({mention: true});
  try {
    await notifier.handleEvent(tsunami(), {replay: false});
    await notifier.handleEvent(
      tsunami({updatedAt: '2026-11-29T00:04:00.000Z'}),
      {replay: false},
    );
    await notifier.handleEvent(
      tsunami({
        grade: 'MajorWarning',
        updatedAt: '2026-11-29T00:05:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 3);
    assert.equal(sender.sends[0].message.mentionRoleId, ROLE_ID);
    assert.equal(sender.sends[1].message.mentionRoleId, undefined);
    assert.equal(sender.sends[2].message.mentionRoleId, ROLE_ID);
  } finally {
    cleanup();
  }
});

// ------------------
// 最大震度地点の一覧。
// ------------------
test('最大震度地点: 観測点を優先し、多い場合は上位を要約する', () => {
  const points = Array.from({length: 20}, (_, i) => ({
    pref: '群馬県',
    name: `地点${i + 1}`,
    scale: 50,
    isArea: false,
  }));
  const top = quakeTopPoints(quake({maxScale: 50, points}));
  assert.ok(top);
  assert.equal(top.total, 20);
  assert.match(top.fieldName, /最大震度5\+の観測地点（20地点）/);
  assert.match(top.value, /ほか8地点/);
  // ------------------
  // 地域代表値しか無い段階では地域名を出す。
  // ------------------
  const areaOnly = quakeTopPoints(quake());
  assert.ok(areaOnly);
  assert.match(areaOnly.fieldName, /地域/);
  assert.match(areaOnly.value, /群馬県南部/);
  // ------------------
  // Embed 本文にも載る。
  // ------------------
  const embed = buildQuakeEmbed(
    quake({
      maxScale: 50,
      issueType: 'DetailScale',
      hypocenter: '群馬県南部',
      points: [
        {pref: '群馬県', name: '前橋市大手町', scale: 50, isArea: false},
        {pref: '埼玉県', name: '深谷市仲町', scale: 45, isArea: false},
      ],
    }),
  ).toJSON();
  const field = (embed.fields ?? []).find(f => f.name.includes('観測地点'));
  assert.ok(field);
  assert.match(field.value, /前橋市大手町/);
  assert.ok(!field.value.includes('深谷市仲町'));
});

// ------------------
// 停電バッジ。
// ------------------
test('停電バッジ: 新たに・増加・継続・復旧を判定する', () => {
  const prev = [
    {
      name: '前橋市',
      households: 100,
      householdsLabel: '約100軒',
      lessThan: false,
    },
    {
      name: '高崎市',
      households: 50,
      householdsLabel: '約50軒',
      lessThan: false,
    },
    {
      name: '桐生市',
      households: 10,
      householdsLabel: '約10軒未満',
      lessThan: true,
    },
  ];
  const current = [
    {
      name: '前橋市',
      households: 200,
      householdsLabel: '約200軒',
      lessThan: false,
    },
    {
      name: '桐生市',
      households: 20,
      householdsLabel: '約20軒',
      lessThan: false,
    },
    {
      name: '伊勢崎市',
      households: 30,
      householdsLabel: '約30軒',
      lessThan: false,
    },
  ];
  const diff = diffPowerOutageMunicipalities(prev, current);
  assert.deepEqual(
    diff.map(d => `${d.badge}:${d.name}`),
    ['増加:前橋市', '継続:桐生市', '新たに:伊勢崎市', '復旧:高崎市'],
  );
  assert.deepEqual(
    diffPowerOutageMunicipalities(null, current).map(d => d.badge),
    ['新たに', '新たに', '新たに'],
  );
});

test('停電: 前回投稿との差分バッジが Embed に出て、復旧時は復旧市区町村を示す', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(outage(), {replay: false});
    const first = sender.sends[0].message.embed.toJSON();
    assert.match(JSON.stringify(first), /前橋市/);

    await notifier.handleEvent(
      outage({
        municipalities: [
          {
            name: '前橋市',
            households: 300,
            householdsLabel: '約300軒',
            lessThan: false,
          },
          {
            name: '高崎市',
            households: 50,
            householdsLabel: '約50軒',
            lessThan: false,
          },
        ],
        transition: 'grew',
        updatedAt: '2026-11-29T00:10:00.000Z',
      }),
      {replay: false},
    );
    const second = JSON.stringify(sender.sends[1].message.embed.toJSON());
    assert.match(second, /前橋市/);
    assert.match(second, /高崎市/);

    await notifier.handleEvent(
      outage({
        status: 'recovered',
        municipalities: [],
        totalHouseholds: 0,
        totalHouseholdsLabel: '',
        transition: 'recovered',
        updatedAt: '2026-11-29T00:20:00.000Z',
      }),
      {replay: false},
    );
    const third = JSON.stringify(sender.sends[2].message.embed.toJSON());
    assert.match(third, /復旧した市区町村/);
    assert.match(third, /前橋市/);
    assert.match(third, /高崎市/);
  } finally {
    cleanup();
  }
});

// ------------------
// 気象警報の都道府県単位集約。
// ------------------
test('気象警報: 同一都道府県の更新は既存メッセージを編集し、解除も編集で反映する', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(warning(), {replay: false});
    assert.equal(sender.sends.length, 1);
    assert.match(sender.sends[0].message.embed.toJSON().title ?? '', /群馬県/);

    // ------------------
    // 別区域の追加は新規投稿せず編集で集約する。
    // ------------------
    await notifier.handleEvent(
      warning({
        key: 'w2',
        id: 'warning-2',
        areaCode: '200020',
        areaName: '北部',
        warnings: [{code: '03', name: '大雨警報', status: '発表', severity: 3}],
        updatedAt: '2026-11-29T00:01:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1, '同一都道府県で新規投稿しない');
    assert.equal(sender.edits.length, 1);
    assert.match(
      JSON.stringify(sender.edits[0].message.embed.toJSON()),
      /2区域/,
    );

    // ------------------
    // 1区域の解除は残りの区域で編集する。
    // ------------------
    await notifier.handleEvent(
      warning({
        released: true,
        warnings: [],
        maxSeverity: 0,
        updatedAt: '2026-11-29T00:02:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1);
    assert.equal(sender.edits.length, 2);
    assert.match(
      JSON.stringify(sender.edits[1].message.embed.toJSON()),
      /1区域/,
    );

    // ------------------
    // 全解除も編集で反映し、まとめの新規投稿をしない。
    // ------------------
    await notifier.handleEvent(
      warning({
        key: 'w2',
        id: 'warning-2',
        areaCode: '200020',
        areaName: '北部',
        released: true,
        warnings: [],
        maxSeverity: 0,
        updatedAt: '2026-11-29T00:03:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 1, '全解除で新規投稿しない');
    assert.equal(sender.edits.length, 3);
    assert.match(sender.edits[2].message.embed.toJSON().title ?? '', /解除/);
  } finally {
    cleanup();
  }
});

// ------------------
// 警報音の合成と動画の対象・追随投稿。
// ------------------
test('警報音: WAV を自前合成し、無音でなく振幅も抑えられている', () => {
  const wav = synthesizeAlertWav(1);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  let max = 0;
  for (let i = 44; i + 1 < wav.length; i += 2) {
    max = Math.max(max, Math.abs(wav.readInt16LE(i)));
  }
  assert.ok(max > 1000, '音が入っている');
  assert.ok(max <= 32767 * 0.3, '音量が抑えられている');
  assert.equal(isAlertVideoTarget(eew(1, {isWarn: true})), true);
  assert.equal(isAlertVideoTarget(eew(1)), false);
  assert.equal(isAlertVideoTarget(quake({maxScale: 40})), false);
  assert.equal(isAlertVideoTarget(tsunami({grade: 'Watch'})), false);
});

test('警報音つき動画: 本体の後に1回だけ追随投稿し、無効チャンネルへは投稿しない', async () => {
  const {notifier, sender, cleanup} = makeNotifier({videoProvider: true});
  try {
    await notifier.handleEvent(quake(), {replay: false});
    assert.equal(sender.sends.length, 2, '本体＋動画');
    assert.equal(sender.sends[1].message.attachment?.name, 'alert.mp4');
    assert.equal(sender.sends[1].message.mentionRoleId, undefined);
    // ------------------
    // 詳細報の編集では動画を再投稿しない。
    // ------------------
    await notifier.handleEvent(
      quake({
        issueType: 'DetailScale',
        hypocenter: '群馬県南部',
        updatedAt: '2026-11-29T00:03:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sender.sends.length, 2);
  } finally {
    cleanup();
  }

  const disabled = makeNotifier({videoProvider: true, alertVideo: false});
  try {
    await disabled.notifier.handleEvent(quake(), {replay: false});
    assert.equal(disabled.sender.sends.length, 1, '動画を投稿しない');
  } finally {
    disabled.cleanup();
  }
});

test('警報音つき動画: ffmpeg が無ければ null を返して通常投稿に倒れる', async () => {
  const logs: string[] = [];
  const provider = createAlertVideoProvider({
    ffmpegPath: '/nonexistent/ffmpeg-atlasbot-test',
    log: m => logs.push(m),
  });
  const result = await provider.generate(quake(), undefined);
  assert.equal(result, null);
  assert.ok(logs.some(m => m.includes('ffmpeg')));
  // ------------------
  // 2回目は試行せず即座に null。
  // ------------------
  assert.equal(await provider.generate(quake(), undefined), null);
});

// ------------------
// 購読ストアの保存・復元。
// ------------------
test('購読ストア: メンション設定と動画可否を保存・復元し、不正値は落とす', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-deferred-store-'));
  try {
    const file = join(dir, 'subscriptions.json');
    const store = new SubscriptionStore(file);
    store.load();
    store.upsert({
      guildId: 'g1',
      channelId: 'c1',
      mention: {roleId: ROLE_ID, conditions: {eew: true}},
      alertVideo: false,
    });
    const reloaded = new SubscriptionStore(file);
    reloaded.load();
    assert.equal(reloaded.get('c1')?.mention?.roleId, ROLE_ID);
    assert.equal(reloaded.get('c1')?.alertVideo, false);
    // ------------------
    // 解除は null で行う。
    // ------------------
    reloaded.upsert({guildId: 'g1', channelId: 'c1', mention: null});
    assert.equal(reloaded.get('c1')?.mention, undefined);
    assert.equal(reloaded.get('c1')?.alertVideo, false);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

// ------------------
// /subscribe mention・alert-video のハンドラ。
// ------------------
import {
  ChannelType,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  handleInteraction,
  type CommandContext,
} from '../src/discord/commands.js';

function fakeSubscribeInteraction(spec: {
  subcommand: string;
  roleId?: string;
  booleans?: Record<string, boolean | null>;
}): {
  interaction: ChatInputCommandInteraction;
  replies: {content?: string}[];
} {
  const replies: {content?: string}[] = [];
  const interaction = {
    commandName: 'subscribe',
    guildId: 'g1',
    channelId: 'c1',
    channel: {type: ChannelType.GuildText},
    memberPermissions: {
      has: (flag: bigint) => flag === PermissionFlagsBits.ManageChannels,
    },
    options: {
      getSubcommandGroup: () => null,
      getSubcommand: () => spec.subcommand,
      getBoolean: (name: string) => spec.booleans?.[name] ?? null,
      getInteger: () => null,
      getString: () => null,
      getRole: () =>
        spec.roleId ? {id: spec.roleId, mentionable: true} : null,
    },
    reply: async (payload: {content?: string}) => {
      replies.push(payload);
    },
  };
  return {
    interaction: interaction as unknown as ChatInputCommandInteraction,
    replies,
  };
}

function commandCtx(store: SubscriptionStore): CommandContext {
  return {
    store,
    atlas: {} as CommandContext['atlas'],
    getMaster: () =>
      ({index: []}) as unknown as ReturnType<CommandContext['getMaster']>,
    startedAt: Date.now(),
    getActiveCounts: () => ({
      warning: 0,
      sediment: 0,
      heat: 0,
      lightning: 0,
      hazardRisk: 0,
      fdmaReport: 0,
      marineWarning: 0,
      outlook: 0,
      tide: 0,
      trafficAnomaly: 0,
    }),
    sender: {send: async () => 'm1'} as unknown as CommandContext['sender'],
  };
}

test('/subscribe mention: ロールと条件を設定でき、@everyone は拒否し、enabled:false で解除する', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-deferred-cmd-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g1', channelId: 'c1'});
    const set = fakeSubscribeInteraction({
      subcommand: 'mention',
      roleId: ROLE_ID,
      booleans: {tsunami: false},
    });
    await handleInteraction(set.interaction, commandCtx(store));
    assert.equal(store.get('c1')?.mention?.roleId, ROLE_ID);
    assert.equal(store.get('c1')?.mention?.conditions.eew, true);
    assert.equal(store.get('c1')?.mention?.conditions.tsunamiWarning, false);

    // ------------------
    // @everyone（ギルド ID と同じロール）は保存しない。
    // ------------------
    const everyone = fakeSubscribeInteraction({
      subcommand: 'mention',
      roleId: 'g1',
    });
    await handleInteraction(everyone.interaction, commandCtx(store));
    assert.equal(store.get('c1')?.mention?.roleId, ROLE_ID);
    assert.match(everyone.replies[0].content ?? '', /@everyone/);

    const off = fakeSubscribeInteraction({
      subcommand: 'mention',
      booleans: {enabled: false},
    });
    await handleInteraction(off.interaction, commandCtx(store));
    assert.equal(store.get('c1')?.mention, undefined);

    const video = fakeSubscribeInteraction({
      subcommand: 'alert-video',
      booleans: {enabled: false},
    });
    await handleInteraction(video.interaction, commandCtx(store));
    assert.equal(store.get('c1')?.alertVideo, false);
    assert.match(video.replies[0].content ?? '', /全体では.*無効/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
