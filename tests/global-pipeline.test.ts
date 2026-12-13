// ==========================================
// 🧪 英語プロファイル 取り込みパイプラインのテスト
// ==========================================
// 📌 GlobalNotifier の振る舞い: 国外地震だけを対象にし、重複
// 排除・ジャーナル・マグニチュード基準ガード（60分）・購読
// フィルタ（ステージ2の統一スキーマ）を経て配信する。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import type {EmbedBuilder} from 'discord.js';
import {GlobalNotifier} from '../src/discord/global/profile.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {AtlasEventBase, QuakeEvent} from '../src/domain/types.js';

const NOW = Date.parse('2026-11-29T12:00:00Z');

function jstStamp(epochMs: number): string {
  const jst = new Date(epochMs + 9 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${jst.getUTCFullYear()}/${pad(jst.getUTCMonth() + 1)}/${pad(jst.getUTCDate())} ${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}:${pad(jst.getUTCSeconds())}`;
}

let counter = 0;
function makeQuake(overrides: Partial<QuakeEvent> = {}): QuakeEvent {
  counter++;
  const origin = jstStamp(NOW - 5 * 60 * 1000); // 📌 5分前（新鮮）
  return {
    kind: 'quake',
    key: `usgs:pipe-${counter}`,
    source: 'usgs',
    sources: ['usgs'],
    receivedAt: '2026-11-29T12:00:00.000Z',
    updatedAt: '2026-11-29T12:00:00.000Z',
    telegramId: `pipe-${counter}`,
    time: origin,
    announcedTime: origin,
    originTime: origin,
    hypocenter: 'Test Hypocenter',
    magnitude: 6.0,
    depthKm: 40,
    maxScale: -1,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: '',
    lat: 23.5,
    lon: 120.8,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    ...overrides,
  };
}

// 🧰 テスト用ハーネス: 実ストア（tmp ファイル）＋送信記録
function harness(subs: {minMagnitude?: number; region?: string}[] = [{}]) {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-global-pipe-'));
  const store = new SubscriptionStore(
    join(dir, 'subscriptions.json'),
    () => {},
  );
  subs.forEach((s, i) =>
    store.upsert({guildId: 'g1', channelId: `c${i + 1}`, ...s}),
  );
  const sent: {channelId: string; title?: string}[] = [];
  const notifier = new GlobalNotifier(
    store,
    async (channelId, embed: EmbedBuilder) => {
      sent.push({channelId, title: embed.data.title});
    },
    () => {},
    () => NOW,
  );
  return {
    store,
    notifier,
    sent,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('a fresh foreign quake is delivered to matching subscriptions', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    notifier.handleEvent(makeQuake() as unknown as AtlasEventBase);
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].channelId, 'c1');
    assert.match(sent[0].title ?? '', /^M6\.0 Earthquake/);
    assert.equal(notifier.foreignEventsSeen, 1);
    assert.equal(notifier.journal.latest(10).length, 1);
  } finally {
    cleanup();
  }
});

test('domestic quakes and other kinds are ignored', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    notifier.handleEvent(
      makeQuake({foreign: false}) as unknown as AtlasEventBase,
    );
    notifier.handleEvent({
      kind: 'eew',
      key: 'eew:1',
      updatedAt: 'x',
    } as AtlasEventBase);
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 0);
    assert.equal(notifier.foreignEventsSeen, 0);
  } finally {
    cleanup();
  }
});

test('the same updatedAt is deduplicated', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    const event = makeQuake();
    notifier.handleEvent(event as unknown as AtlasEventBase);
    notifier.handleEvent(event as unknown as AtlasEventBase);
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 1);
    assert.equal(notifier.foreignEventsSeen, 1);
  } finally {
    cleanup();
  }
});

test('subscription filters apply: below min magnitude and wrong region are skipped', async () => {
  const {notifier, sent, cleanup} = harness([
    {minMagnitude: 6.5},
    {region: 'europe'},
    {},
  ]);
  try {
    notifier.handleEvent(
      makeQuake({magnitude: 6.0}) as unknown as AtlasEventBase,
    );
    await new Promise(r => setImmediate(r));
    // 📌 c1 は M6.5+ のみ、c2 は europe のみ → 届くのは既定の c3 だけ
    assert.deepEqual(
      sent.map(s => s.channelId),
      ['c3'],
    );
  } finally {
    cleanup();
  }
});

test('unknown-magnitude quakes are journaled but never notified', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    notifier.handleEvent(
      makeQuake({magnitude: null}) as unknown as AtlasEventBase,
    );
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 0);
    assert.equal(notifier.journal.latest(10).length, 1);
    assert.equal(notifier.journal.latest(10)[0].magnitude, null);
  } finally {
    cleanup();
  }
});

test('a stale first sighting is recorded silently; a magnitude increase re-notifies', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    const stale = jstStamp(NOW - 2 * 60 * 60 * 1000); // 📌 2時間前（古い）
    const first = makeQuake({originTime: stale, time: stale, magnitude: 6.0});
    notifier.handleEvent(first as unknown as AtlasEventBase);
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 0);
    assert.equal(notifier.journal.latest(10).length, 1);
    // 📌 同じ震源の更新で M が上がれば通知する
    const raised = makeQuake({
      key: first.key,
      originTime: stale,
      time: stale,
      magnitude: 6.4,
      updatedAt: '2026-11-29T12:01:00.000Z',
    });
    notifier.handleEvent(raised as unknown as AtlasEventBase);
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 1);
  } finally {
    cleanup();
  }
});

test('baseline recording never notifies and blocks later stale delivery', async () => {
  const {notifier, sent, cleanup} = harness();
  try {
    const stale = jstStamp(NOW - 2 * 60 * 60 * 1000);
    const event = makeQuake({originTime: stale, time: stale});
    notifier.recordBaseline(event as unknown as AtlasEventBase);
    // 📌 シード後に同じ版が live で来ても重複排除で落ちる
    notifier.handleEvent(event as unknown as AtlasEventBase);
    await new Promise(r => setImmediate(r));
    assert.equal(sent.length, 0);
    assert.equal(notifier.foreignEventsSeen, 0);
    assert.equal(notifier.journal.latest(10).length, 1);
  } finally {
    cleanup();
  }
});
