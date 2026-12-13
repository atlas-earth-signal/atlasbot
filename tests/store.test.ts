// ==========================================
// 🧪 購読ストアと購読フィルタのテスト
// ==========================================
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  Notifier,
  type ChannelSender,
  type OutgoingMessage,
} from '../src/discord/notify.js';
import {
  kindEnabled,
  shouldNotify,
  SubscriptionStore,
  type Subscription,
} from '../src/domain/store.js';
import type {QuakeEvent} from '../src/domain/types.js';

function tmpStoreFile(): {dir: string; file: string} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-store-'));
  return {dir, file: join(dir, 'subscriptions.json')};
}

function quake(
  key: string,
  maxScale: number,
  updatedAt = '2026-11-28T00:00:00.000Z',
): QuakeEvent {
  return {
    kind: 'quake',
    key,
    source: 'test',
    sources: ['test'],
    receivedAt: updatedAt,
    updatedAt,
    telegramId: 't1',
    time: '2026/11/28 07:00:00',
    announcedTime: '2026/11/28 07:02:00',
    originTime: null,
    hypocenter: '群馬県南部',
    magnitude: 4.0,
    depthKm: 40,
    maxScale,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'ScalePromptReport',
    issueCorrect: '',
    lat: 36.3,
    lon: 139.0,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
  } as QuakeEvent;
}

test('購読ストア: 作成・永続化・再読み込み', () => {
  const {dir, file} = tmpStoreFile();
  try {
    const store = new SubscriptionStore(file);
    store.load();
    assert.equal(store.size, 0);
    store.upsert({guildId: 'g1', channelId: 'c1', minScale: 40});
    store.upsert({guildId: 'g1', channelId: 'c2'});
    assert.equal(store.size, 2);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as {
      subscriptions: unknown[];
    };
    assert.equal(saved.subscriptions.length, 2);

    const reloaded = new SubscriptionStore(file);
    reloaded.load();
    assert.equal(reloaded.size, 2);
    assert.equal(reloaded.get('c1')?.minScale, 40);
    assert.equal(reloaded.get('c2')?.minScale, 30);
    assert.equal(reloaded.remove('c1'), true);
    assert.equal(reloaded.remove('c1'), false);
    assert.equal(reloaded.size, 1);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('購読ストア: 壊れたファイルは退避して空で起動し、必ずログに残る', () => {
  const {dir, file} = tmpStoreFile();
  try {
    writeFileSync(file, '{ this is not json', 'utf8');
    const logs: string[] = [];
    const store = new SubscriptionStore(file, m => logs.push(m));
    store.load();
    assert.equal(store.size, 0);
    // 📦 元の場所からは退避され、.corrupt-<時刻> の退避ファイルが残る
    assert.equal(existsSync(file), false);
    const aside = readdirSync(dir).filter(n =>
      n.startsWith('subscriptions.json.corrupt-'),
    );
    assert.equal(aside.length, 1);
    assert.ok(logs.some(m => m.includes('退避')));
    // 📦 退避後は通常どおり保存・再読み込みできる
    store.upsert({guildId: 'g', channelId: 'c'});
    const reloaded = new SubscriptionStore(file);
    reloaded.load();
    assert.equal(reloaded.size, 1);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('購読ストア: notifyKinds は種別単位で上書きされ、他は保持される', () => {
  const {dir, file} = tmpStoreFile();
  try {
    const store = new SubscriptionStore(file);
    store.load();
    store.upsert({
      guildId: 'g',
      channelId: 'c',
      notifyKinds: {quake: false, eew: true},
    });
    store.upsert({guildId: 'g', channelId: 'c', notifyKinds: {eew: false}});
    const sub = store.get('c');
    assert.equal(sub?.notifyKinds.quake, false);
    assert.equal(sub?.notifyKinds.eew, false);
    assert.equal(sub?.notifyKinds.tsunami, undefined);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('kindEnabled: 未指定の種別は有効、明示 OFF は無効', () => {
  const sub: Subscription = {
    guildId: 'g',
    channelId: 'c',
    minScale: 30,
    notifyKinds: {eew: false},
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
  };
  assert.equal(kindEnabled(sub, 'quake'), true);
  assert.equal(kindEnabled(sub, 'eew'), false);
});

test('購読フィルタ: 最小震度未満の地震は通知しない', () => {
  const sub: Subscription = {
    guildId: 'g',
    channelId: 'c',
    minScale: 40,
    notifyKinds: {},
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
  };
  assert.equal(shouldNotify(sub, quake('a', 30)), false);
  assert.equal(shouldNotify(sub, quake('b', 40)), true);
  assert.equal(shouldNotify(sub, quake('c', 50)), true);
});

test('購読フィルタ: 種別 OFF の購読には送らない', () => {
  const sub: Subscription = {
    guildId: 'g',
    channelId: 'c',
    minScale: 30,
    notifyKinds: {quake: false},
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
  };
  assert.equal(shouldNotify(sub, quake('a', 70)), false);
});

test('Notifier: 再生分は送らず、実イベントは購読先へ1回だけ送る', async () => {
  const {dir, file} = tmpStoreFile();
  try {
    const store = new SubscriptionStore(file);
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const sent: {channelId: string; message: OutgoingMessage}[] = [];
    const sender: ChannelSender = {
      send: async (channelId, message) => {
        sent.push({channelId, message});
        return 'm1';
      },
      edit: async (channelId, _messageId, message) => {
        sent.push({channelId, message});
      },
    };
    // 🕐 時計を固定し、地震は発生から5分の新鮮なものとして扱う
    // （古さガードに掛からない通常経路の検証）
    const notifier = new Notifier(store, sender, undefined, undefined, () =>
      Date.parse('2026-11-28T00:10:00.000Z'),
    );
    const e = quake('q1', 50);
    e.time = '2026/11/28 09:05:00';
    e.announcedTime = '2026/11/28 09:06:00';
    await notifier.handleEvent(e, {replay: true});
    assert.equal(sent.length, 0);
    await notifier.handleEvent(e, {replay: false});
    assert.equal(sent.length, 0, '再生で既見になった同一 updatedAt は送らない');
    const update = quake('q1', 50, '2026-11-28T00:05:00.000Z');
    update.time = '2026/11/28 09:05:00';
    update.announcedTime = '2026/11/28 09:07:00';
    await notifier.handleEvent(update, {replay: false});
    assert.equal(sent.length, 1);
    assert.equal(sent[0].channelId, 'c1');
    await notifier.handleEvent(update, {replay: false});
    assert.equal(sent.length, 1);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
