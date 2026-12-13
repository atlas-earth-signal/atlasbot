// ==========================================
// 🧪 通知の投稿記録（配信時間の実測用）のテスト
// ==========================================
// 📌 純粋関数（時刻解釈・lag 計算・本文整形）と、Notifier /
// GlobalNotifier が「新規投稿の成功時にイベントごと1行だけ」
// 記録し、編集では記録しないことを固定する。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {GlobalNotifier} from '../src/discord/global/profile.js';
import {
  Notifier,
  type ChannelSender,
  type OutgoingMessage,
} from '../src/discord/notify.js';
import {
  announcedTimeOf,
  computeLagMs,
  computeReceivedLagMs,
  computeUpdatedLagMs,
  formatPostLog,
  parseEventTimeMs,
} from '../src/domain/post-log.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {
  AtlasEventBase,
  EewEvent,
  QuakeEvent,
} from '../src/domain/types.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-28T00:01:00.000Z',
  updatedAt: '2026-11-28T00:01:00.000Z',
};

function quake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: '551:2026/11/28 07:00:00|@36.3,139.0',
    telegramId: 't1',
    time: '2026/11/28 07:00:00',
    announcedTime: '2026/11/28 07:02:00',
    originTime: null,
    hypocenter: '群馬県南部',
    magnitude: 4.0,
    depthKm: 40,
    maxScale: 50,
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
    ...over,
  } as QuakeEvent;
}

test('parseEventTimeMs: JST 表記（タイムゾーン無し）は JST として解釈する', () => {
  assert.equal(
    parseEventTimeMs('2026/11/29 12:05:00'),
    Date.parse('2026-11-29T03:05:00.000Z'),
  );
});

test('parseEventTimeMs: ISO 8601 はそのまま解釈する', () => {
  assert.equal(
    parseEventTimeMs('2026-11-29T03:05:00.000Z'),
    Date.parse('2026-11-29T03:05:00.000Z'),
  );
  assert.equal(
    parseEventTimeMs('2026-11-29T12:05:00+09:00'),
    Date.parse('2026-11-29T03:05:00.000Z'),
  );
});

test('parseEventTimeMs: 解釈できない値・空値は null', () => {
  assert.equal(parseEventTimeMs(null), null);
  assert.equal(parseEventTimeMs(undefined), null);
  assert.equal(parseEventTimeMs(''), null);
  assert.equal(parseEventTimeMs('不明'), null);
});

test('announcedTimeOf: announcedTime を持つ種別だけ値を返す', () => {
  assert.equal(announcedTimeOf(quake()), '2026/11/28 07:02:00');
  const eew = {...BASE, kind: 'eew', key: 'eew-1'} as unknown as AtlasEventBase;
  assert.equal(announcedTimeOf(eew), null);
  assert.equal(announcedTimeOf(quake({announcedTime: ''})), null);
});

test('computeLagMs: 発表から投稿までの経過ミリ秒を返す', () => {
  // 📌 発表 07:02:00 JST、投稿 07:03:30 JST（= 前日 22:03:30 UTC）
  const posted = Date.parse('2026-11-27T22:03:30.000Z');
  assert.equal(computeLagMs('2026/11/28 07:02:00', posted), 90_000);
  assert.equal(computeLagMs(null, posted), null);
  assert.equal(computeLagMs('不明', posted), null);
});

test('computeReceivedLagMs / computeUpdatedLagMs: 取り込み・更新から投稿までの経過ミリ秒を返す', () => {
  const posted = Date.parse('2026-11-27T22:03:30.000Z');
  const event = quake({
    receivedAt: '2026-11-27T22:03:00.000Z',
    updatedAt: '2026-11-27T22:03:10.000Z',
  });
  assert.equal(computeReceivedLagMs(event, posted), 30_000);
  assert.equal(computeUpdatedLagMs(event, posted), 20_000);
  const missing = {
    ...BASE,
    kind: 'eew',
    key: 'eew-1',
    receivedAt: '',
    updatedAt: '',
  } as unknown as AtlasEventBase;
  assert.equal(computeReceivedLagMs(missing, posted), null);
  assert.equal(computeUpdatedLagMs(missing, posted), null);
});

test('formatPostLog: 項目を key=value 形式で並べ、欠損は - にする', () => {
  const posted = Date.parse('2026-11-27T22:03:30.000Z');
  assert.equal(
    formatPostLog(
      quake({
        receivedAt: '2026-11-27T22:03:00.000Z',
        updatedAt: '2026-11-27T22:03:10.000Z',
      }),
      2,
      posted,
    ),
    '通知を投稿しました kind=quake ' +
      'key=551:2026/11/28 07:00:00|@36.3,139.0 ' +
      'announcedAt=2026/11/28 07:02:00 receivedAt=2026-11-27T22:03:00.000Z ' +
      'updatedAt=2026-11-27T22:03:10.000Z ' +
      'lagMs=90000 receivedLagMs=30000 updatedLagMs=20000 channels=2',
  );
  const eew = {
    ...BASE,
    kind: 'eew',
    key: 'eew-1',
    receivedAt: '',
    updatedAt: '',
  } as unknown as AtlasEventBase;
  assert.equal(
    formatPostLog(eew, 1, posted),
    '通知を投稿しました kind=eew key=eew-1 announcedAt=- ' +
      'receivedAt=- updatedAt=- lagMs=- receivedLagMs=- updatedLagMs=- channels=1',
  );
});

// 📬 送信・編集を記録するフェイク（メッセージ ID を採番して返す）
class FakeSender implements ChannelSender {
  readonly sends: {channelId: string}[] = [];
  readonly edits: {channelId: string}[] = [];
  private seq = 0;

  async send(
    channelId: string,
    _message: OutgoingMessage,
  ): Promise<string | null> {
    this.sends.push({channelId});
    return `m${++this.seq}`;
  }

  async edit(
    channelId: string,
    _messageId: string,
    _message: OutgoingMessage,
  ): Promise<void> {
    this.edits.push({channelId});
  }
}

function makeJapaneseNotifier(
  channels: string[],
  logs: string[],
  nowMs: number,
) {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-post-log-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  for (const channelId of channels) store.upsert({guildId: 'g', channelId});
  const sender = new FakeSender();
  const notifier = new Notifier(
    store,
    sender,
    m => logs.push(m),
    undefined,
    () => nowMs,
  );
  return {
    notifier,
    sender,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('Notifier: 新規投稿が成功するとイベントごとに1行だけ投稿記録が残る', async () => {
  const logs: string[] = [];
  // 🕐 投稿完了時刻は 09:10 JST に固定。発表 09:06 JST からの lag は 240000ms
  const nowMs = Date.parse('2026-11-28T00:10:00.000Z');
  const {notifier, sender, cleanup} = makeJapaneseNotifier(
    ['c1', 'c2'],
    logs,
    nowMs,
  );
  try {
    const event = quake({
      key: 'q-post-log',
      time: '2026/11/28 09:05:00',
      announcedTime: '2026/11/28 09:06:00',
      receivedAt: '2026-11-28T00:06:30.000Z',
      updatedAt: '2026-11-28T00:06:30.000Z',
    });
    await notifier.handleEvent(event, {replay: false});
    assert.equal(sender.sends.length, 2);
    const postLogs = logs.filter(m => m.includes('通知を投稿しました'));
    assert.equal(postLogs.length, 1);
    assert.match(postLogs[0], /kind=quake key=q-post-log /);
    assert.match(postLogs[0], /announcedAt=2026\/11\/28 09:06:00 /);
    assert.match(
      postLogs[0],
      /lagMs=240000 receivedLagMs=210000 updatedLagMs=210000 channels=2$/,
    );
  } finally {
    cleanup();
  }
});

test('Notifier: EEW の初回投稿は記録し、続報の編集では記録しない', async () => {
  const logs: string[] = [];
  const nowMs = Date.parse('2026-11-29T00:00:30.000Z');
  const {notifier, sender, cleanup} = makeJapaneseNotifier(['c1'], logs, nowMs);
  try {
    const report = (serial: number): EewEvent =>
      ({
        ...BASE,
        kind: 'eew',
        key: 'eew-1',
        baseKey: 'eew-1',
        time: `2026/11/29 00:00:0${serial}`,
        originTime: '2026/11/29 00:00:00',
        cancel: false,
        isWarn: false,
        isFinal: false,
        serial,
        eventId: '20261129000000',
        isAssumption: false,
        hypocenter: '群馬県南部',
        estScale: 40,
        estMagnitude: 4.5,
        prefs: ['群馬県'],
        lat: 36.3,
        lon: 139.0,
        depthKm: 40,
        areaArrivals: [],
        areaScales: [],
        updatedAt: `2026-11-29T00:00:0${serial}.000Z`,
      }) as EewEvent;
    await notifier.handleEvent(report(1), {replay: false});
    assert.equal(sender.sends.length, 1);
    let postLogs = logs.filter(m => m.includes('通知を投稿しました'));
    assert.equal(postLogs.length, 1);
    assert.match(postLogs[0], /kind=eew key=eew-1 announcedAt=- /);
    assert.match(
      postLogs[0],
      /lagMs=- receivedLagMs=\d+ updatedLagMs=29000 channels=1$/,
    );

    await notifier.handleEvent(report(2), {replay: false});
    assert.equal(sender.sends.length, 1, '第2報は編集のみ');
    assert.equal(sender.edits.length, 1);
    postLogs = logs.filter(m => m.includes('通知を投稿しました'));
    assert.equal(postLogs.length, 1, '編集では投稿記録を追加しない');
  } finally {
    cleanup();
  }
});

test('GlobalNotifier: 新規投稿が成功するとイベントごとに1行だけ投稿記録が残る', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-post-log-global-'));
  try {
    const store = new SubscriptionStore(
      join(dir, 'subscriptions.json'),
      () => {},
    );
    store.upsert({guildId: 'g1', channelId: 'c1'});
    const logs: string[] = [];
    const NOW = Date.parse('2026-11-29T12:00:00Z');
    const notifier = new GlobalNotifier(
      store,
      async () => {},
      () => {},
      () => NOW,
      m => logs.push(m),
    );
    // 📌 発表は NOW の5分前（JST 表記）。lag は 300000ms になる
    const jst = new Date(NOW - 5 * 60 * 1000 + 9 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp =
      `${jst.getUTCFullYear()}/${pad(jst.getUTCMonth() + 1)}/${pad(jst.getUTCDate())} ` +
      `${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}:${pad(jst.getUTCSeconds())}`;
    const event = quake({
      key: 'usgs:post-log-1',
      foreign: true,
      time: stamp,
      announcedTime: stamp,
      originTime: stamp,
      magnitude: 6.0,
      maxScale: -1,
      receivedAt: '2026-11-29T12:00:00.000Z',
      updatedAt: '2026-11-29T12:00:00.000Z',
    });
    notifier.handleEvent(event as unknown as AtlasEventBase);
    await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
    const postLogs = logs.filter(m => m.includes('通知を投稿しました'));
    assert.equal(postLogs.length, 1);
    assert.match(postLogs[0], /kind=quake key=usgs:post-log-1 /);
    assert.match(
      postLogs[0],
      /lagMs=300000 receivedLagMs=0 updatedLagMs=0 channels=1$/,
    );
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
