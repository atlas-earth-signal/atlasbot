// ==========================================
// 🧪 安定イベント IDによる同一視のテスト
// ==========================================
// 📌 2026-12-03 未明の実事例の再現: 伊勢湾 M2.6 が DMDSS（発生
// 00:00）で先に届いて投稿された直後、P2P（発生 00:01）との統合版が
// 届いた。ハブの key は発生時刻を埋め込むため統合で付け替わり、
// キーで同一視していた Bot は別イベントとして2回投稿した。安定 ID
// があれば、キーが変わっても同一イベントとして扱い、投稿は1回に
// なる（統合版は詳細適用済み系列の同程度更新として抑制される）。
// ID が異なるイベントは別々に投稿される。
// 時計は固定する（NOW = 2026-12-03 00:05 JST）。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {DedupeTracker} from '../src/domain/atlas/dedupe.js';
import {
  Notifier,
  quakeSeriesKey,
  type ChannelSender,
  type OutgoingMessage,
} from '../src/discord/notify.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {AtlasEventBase, QuakeEvent} from '../src/domain/types.js';

const NOW = Date.parse('2026-12-02T15:05:00.000Z'); // 🕐 2026-12-03 00:05 JST

// 📬 送信・編集を記録するフェイク。メッセージ ID は採番して返す
class FakeSender implements ChannelSender {
  readonly sends: {
    channelId: string;
    messageId: string;
    message: OutgoingMessage;
  }[] = [];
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
    const messageId = `m${++this.seq}`;
    this.sends.push({channelId, messageId, message});
    return messageId;
  }

  async edit(
    channelId: string,
    messageId: string,
    message: OutgoingMessage,
  ): Promise<void> {
    this.edits.push({channelId, messageId, message});
  }
}

function makeNotifier(): {
  notifier: Notifier;
  sender: FakeSender;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-stable-id-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1', minScale: 10});
  const sender = new FakeSender();
  const notifier = new Notifier(store, sender, undefined, undefined, () => NOW);
  return {
    notifier,
    sender,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

// 📌 伊勢湾 M2.6 の DMDSS 版（発生 00:00、ハブが先に作成した形）
function iseDmdssQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    kind: 'quake',
    id: 'quake:test-ise-1',
    key: '551:2026/12/03 00:00:00|@34.9,136.8',
    source: 'dmdss',
    sources: ['dmdss'],
    receivedAt: '2026-12-02T15:03:45.000Z',
    updatedAt: '2026-12-02T15:03:45.000Z',
    telegramId: '20261203000057',
    time: '2026/12/03 00:00:00',
    announcedTime: '2026/12/03 00:03:00',
    originTime: '2026/12/03 00:00:00',
    hypocenter: '伊勢湾',
    magnitude: 2.6,
    depthKm: 10,
    maxScale: 10,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'DetailScale',
    issueCorrect: '',
    lat: 34.9,
    lon: 136.8,
    topPoint: '名古屋千種区',
    topPointIsArea: false,
    prefScales: [{pref: '愛知県', scale: 10}],
    points: [{pref: '愛知県', name: '名古屋千種区', scale: 10, isArea: false}],
    ...over,
  } as QuakeEvent;
}

// 📌 P2P との統合版（発生 00:01 へキーが付け替わった形。ID は同じ）
function iseMergedQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return iseDmdssQuake({
    key: '551:2026/12/03 00:01:00|@34.9,136.8',
    sources: ['dmdss', 'p2p'],
    time: '2026/12/03 00:01:00',
    announcedTime: '2026/12/03 00:03:44',
    originTime: '2026/12/03 00:01:00',
    updatedAt: '2026-12-02T15:04:00.000Z',
    ...over,
  });
}

test('quakeSeriesKey: 安定 ID があれば ID を系列キーにする', () => {
  assert.equal(quakeSeriesKey(iseDmdssQuake()), 'quake:test-ise-1');
  assert.equal(quakeSeriesKey(iseMergedQuake()), 'quake:test-ise-1');
});

test('今夜の事例: キーが付け替わった統合版（同じ ID）は2回目の投稿にならない', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(iseDmdssQuake(), {replay: false});
    assert.equal(sender.sends.length, 1);
    await notifier.handleEvent(iseMergedQuake(), {replay: false});
    assert.equal(
      sender.sends.length,
      1,
      'キーが変わっても同じ ID なら新規投稿しない',
    );
    assert.equal(sender.edits.length, 0, '同程度の統合版は投稿も編集もしない');
  } finally {
    cleanup();
  }
});

test('ID が異なるイベントは、キーが違えば別々に投稿される', async () => {
  const {notifier, sender, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(iseDmdssQuake(), {replay: false});
    await notifier.handleEvent(iseMergedQuake({id: 'quake:test-ise-2'}), {
      replay: false,
    });
    assert.equal(sender.sends.length, 2);
  } finally {
    cleanup();
  }
});

test('DedupeTracker: 同一性は ID を正とし、updatedAt の前進は続報として通す', () => {
  const dedupe = new DedupeTracker();
  const base: AtlasEventBase = {
    kind: 'quake',
    id: 'quake:test-1',
    key: '551:2026/12/03 00:00:00|@34.9,136.8',
    source: 'dmdss',
    sources: ['dmdss'],
    receivedAt: '2026-12-02T15:03:45.000Z',
    updatedAt: '2026-12-02T15:03:45.000Z',
  };
  assert.equal(dedupe.shouldNotify(base), true);
  dedupe.mark(base);
  // 📌 キーが付け替わっても、updatedAt が同じなら再通知しない
  const rekeyed: AtlasEventBase = {
    ...base,
    key: '551:2026/12/03 00:01:00|@34.9,136.8',
  };
  assert.equal(dedupe.shouldNotify(rekeyed), false);
  // 📌 updatedAt が進んだ正規の改訂は、通知対象に戻す
  const revised: AtlasEventBase = {
    ...rekeyed,
    updatedAt: '2026-12-02T15:04:00.000Z',
  };
  assert.equal(dedupe.shouldNotify(revised), true);
  // 📌 ID の無いハブのイベントは key で同一視する（通常動作）
  const idless: AtlasEventBase = {...base, id: undefined};
  assert.equal(dedupe.shouldNotify(idless), true);
  dedupe.mark(idless);
  assert.equal(dedupe.shouldNotify(idless), false);
  assert.equal(
    dedupe.shouldNotify({
      ...idless,
      key: '551:2026/12/03 00:01:00|@34.9,136.8',
    }),
    true,
  );
});
