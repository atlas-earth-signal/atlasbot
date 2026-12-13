/* ==============================
   全コード見直し（2026-12-14）の回帰テスト
   ============================== */
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {EmbedBuilder} from 'discord.js';
import {loadConfig} from '../src/config/config.js';
import {
  safeMarkdownLink,
  sanitizeEmbed,
  truncateText,
} from '../src/discord/embeds/common.js';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {DedupeTracker} from '../src/domain/atlas/dedupe.js';
import {riverDamPolicyFromEnv} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import {
  eventIdentity,
  type AtlasEventBase,
  type EewEvent,
  type NotifiableEvent,
  type PowerOutageEvent,
} from '../src/domain/types.js';
import {formatLogLine} from '../src/platform/log.js';
import {AtlasCardImageProvider} from '../src/render/atlas-card.js';
import type {MapProvider} from '../src/domain/ports.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0x00, 0x00, 0x00, 0x0d]),
  Buffer.from('IHDR', 'ascii'),
  Buffer.alloc(13),
  Buffer.alloc(4),
  Buffer.from([
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]),
]);

const fallback: MapProvider = {
  async generate() {
    return {name: 'fallback.png', data: PNG};
  },
};

function cardEvent(over: Record<string, unknown> = {}): NotifiableEvent {
  return {
    ...BASE,
    kind: 'quake',
    id: 'series-1',
    key: 'quake:1',
    ...over,
  } as unknown as NotifiableEvent;
}

test('カード取得: 途中で切れたPNGと未知種別はフォールバックする', async () => {
  const truncated = new AtlasCardImageProvider({
    baseUrl: 'http://atlas.example',
    token: 'token',
    fallback,
    fetchFn: (async () =>
      new Response(PNG.subarray(0, 20), {status: 200})) as typeof fetch,
  });
  assert.equal((await truncated.generate(cardEvent()))?.name, 'fallback.png');

  let called = false;
  const unknown = new AtlasCardImageProvider({
    baseUrl: 'http://atlas.example',
    token: 'token',
    fallback,
    fetchFn: (async () => {
      called = true;
      return new Response(PNG, {status: 200});
    }) as typeof fetch,
  });
  assert.equal(
    (await unknown.generate(cardEvent({kind: '../evil'})))?.name,
    'fallback.png',
  );
  assert.equal(called, false);
});

test('カード取得: 上限を超える応答は読み切らずにフォールバックする', async () => {
  const provider = new AtlasCardImageProvider({
    baseUrl: 'http://atlas.example',
    token: 'token',
    fallback,
    fetchFn: (async () =>
      new Response(PNG, {
        status: 200,
        headers: {'content-length': String(64 * 1024 * 1024)},
      })) as typeof fetch,
  });
  assert.equal((await provider.generate(cardEvent()))?.name, 'fallback.png');
});

test('重複排除: 古い版の記録で巻き戻らない', () => {
  const dedupe = new DedupeTracker();
  const event = {
    ...BASE,
    kind: 'quake',
    key: 'q1',
    updatedAt: '2026-12-14T01:00:00.000Z',
  } as AtlasEventBase;
  dedupe.mark(event);
  dedupe.mark({...event, updatedAt: '2026-12-14T00:00:00.000Z'});
  assert.equal(
    dedupe.shouldNotify({
      ...event,
      updatedAt: '2026-12-14T00:30:00.000Z',
    }),
    false,
  );
});

test('集約DTOはidが付け替わってもキーで同一視する', () => {
  const a = {
    ...BASE,
    kind: 'power-outage',
    id: 'member-1',
    key: 'power-outage:tepco:13',
  } as AtlasEventBase;
  const b = {...a, id: 'member-2'};
  assert.equal(eventIdentity(a), eventIdentity(b));
});

function outage(over: Partial<PowerOutageEvent> = {}): PowerOutageEvent {
  return {
    ...BASE,
    kind: 'power-outage',
    id: 'member-1',
    key: 'power-outage:tepco:13',
    utilityId: 'tepco-pg',
    utilityName: '東京電力パワーグリッド',
    prefCode: '13',
    prefName: '東京都',
    status: 'ongoing',
    municipalities: [],
    totalHouseholds: 100,
    totalHouseholdsLabel: '約100軒',
    reportedAt: BASE.updatedAt,
    time: BASE.updatedAt,
    sourceUrl: 'https://example.com/outage',
    transition: null,
    ...over,
  } as PowerOutageEvent;
}

test('停電: transitionが無い集約の同内容再送は抑え、拡大は通す', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-review-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const sent: string[] = [];
    const sender: ChannelSender = {
      send: async channelId => {
        sent.push(channelId);
        return 'm1';
      },
      edit: async () => {},
    };
    const notifier = new Notifier(store, sender);
    await notifier.handleEvent(outage(), {replay: false});
    await notifier.handleEvent(
      outage({
        id: 'member-2',
        updatedAt: '2026-12-14T00:05:00.000Z',
      }),
      {replay: false},
    );
    await notifier.handleEvent(
      outage({
        id: 'member-3',
        totalHouseholds: 200,
        updatedAt: '2026-12-14T00:10:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sent.length, 2);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

function eew(over: Partial<EewEvent> = {}): EewEvent {
  return {
    ...BASE,
    kind: 'eew',
    id: 'eew-1',
    key: 'eew:1',
    baseKey: 'eew:1',
    eventId: '202612140001',
    time: '2026/12/14 09:00:00',
    originTime: '2026/12/14 09:00:00',
    cancel: false,
    isWarn: true,
    isFinal: false,
    serial: 1,
    isAssumption: false,
    hypocenter: '岩手県沿岸北部',
    estScale: 50,
    estMagnitude: 6.0,
    prefs: ['岩手県'],
    lat: 40.0,
    lon: 142.0,
    depthKm: 40,
    areaArrivals: [],
    areaScales: [],
    ...over,
  } as EewEvent;
}

test('EEW: 最終報の後に同報の非終了報で表示を戻さない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-review-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    let sends = 0;
    let edits = 0;
    const sender: ChannelSender = {
      send: async () => {
        sends++;
        return 'm1';
      },
      edit: async () => {
        edits++;
      },
    };
    const notifier = new Notifier(store, sender);
    await notifier.handleEvent(eew({serial: 2, isFinal: true}), {
      replay: false,
    });
    await notifier.handleEvent(
      eew({
        serial: 2,
        isFinal: false,
        updatedAt: '2026-12-14T00:01:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sends, 1);
    assert.equal(edits, 0);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Embed整形: 上限・空項目・サロゲートペアを守る', () => {
  const embed = new EmbedBuilder()
    .setTitle('あ'.repeat(256))
    .setDescription('い'.repeat(4096));
  for (let i = 0; i < 25; i++) {
    embed.addFields({name: `項目${i}`, value: 'う'.repeat(200)});
  }
  const data = sanitizeEmbed(embed).data;
  assert.ok((data.title?.length ?? 0) <= 256);
  assert.ok((data.description?.length ?? 0) <= 4096);
  assert.ok((data.fields?.length ?? 0) <= 25);
  const total =
    (data.title?.length ?? 0) +
    (data.description?.length ?? 0) +
    (data.fields ?? []).reduce(
      (sum, f) => sum + f.name.length + f.value.length,
      0,
    );
  assert.ok(total <= 6000);
  assert.equal(truncateText('𐮷野家', 2), '…');
});

test('出典リンク: http(s)以外と括弧の混入を防ぐ', () => {
  assert.equal(safeMarkdownLink('出典', 'javascript:alert(1)'), null);
  assert.equal(
    safeMarkdownLink('出]典', 'https://example.com/a_(b)'),
    '[出典](https://example.com/a_%28b%29)',
  );
});

test('環境変数ポリシー: 空文字は0ではなく既定へ倒す', () => {
  const policy = riverDamPolicyFromEnv({RIVER_COOLDOWN_MS: ''});
  assert.equal(policy.riverCooldownMs, 3 * 60 * 60 * 1000);
});

test('設定: 認証情報付きATLAS URLを拒否する', () => {
  assert.throws(
    () =>
      loadConfig({
        DISCORD_TOKEN: 'discord-token',
        ATLAS_TOKEN: 'atlas-token',
        ATLAS_BASE_URL: 'http://user:pass@atlas.example',
      }),
    /認証情報/,
  );
});

test('ログ: 外部由来の改行で偽の行を作らない', () => {
  const line = formatLogLine('INFO', 'a\n2026-01-01 [ERROR] fake', 'test');
  assert.equal(line.includes('\n'), false);
});
