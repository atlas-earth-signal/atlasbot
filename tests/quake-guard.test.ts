// ==========================================
// 🧪 地震の古さガードのテスト
// ==========================================
// 📌 発生から60分以上経った地震は、初回検知では通知せず記録だけし、
// 更新は記録済みの最大震度（比較基準）を上回った場合だけ通知する。
// 時計は固定する（NOW = 2026-11-28 16:17 JST）。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {
  EventStateTracker,
  quakeOccurredAtMs,
  STALE_QUAKE_MS,
} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {QuakeEvent} from '../src/domain/types.js';

const NOW = Date.parse('2026-11-28T07:17:00.000Z'); // 🕐 2026-11-28 16:17 JST

function quake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    kind: 'quake',
    key: 'q-stale',
    source: 'test',
    sources: ['test'],
    receivedAt: '2026-11-28T07:17:00.000Z',
    updatedAt: '2026-11-28T07:17:00.000Z',
    telegramId: 't1',
    time: '2026/11/26 07:31:00',
    announcedTime: '2026/11/26 07:33:00',
    originTime: null,
    hypocenter: '熊本県熊本地方',
    magnitude: 4.0,
    depthKm: 10,
    maxScale: 40,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'ScalePromptReport',
    issueCorrect: '',
    lat: 32.8,
    lon: 130.7,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    ...over,
  } as QuakeEvent;
}

test('quakeOccurredAtMs: 国内地震は time を JST として解釈する', () => {
  const ms = quakeOccurredAtMs(quake({time: '2026/11/28 07:31:00'}));
  assert.equal(ms, Date.parse('2026-11-27T22:31:00.000Z'));
});

test('quakeOccurredAtMs: 国外地震は originTime を優先し、無ければ time を使う', () => {
  const withOrigin = quakeOccurredAtMs(
    quake({
      foreign: true,
      time: '2026/11/28 10:00:00',
      originTime: '2026/11/28 07:31:00',
    }),
  );
  assert.equal(withOrigin, Date.parse('2026-11-27T22:31:00.000Z'));
  const without = quakeOccurredAtMs(
    quake({foreign: true, time: '2026/11/28 07:31:00', originTime: null}),
  );
  assert.equal(without, Date.parse('2026-11-27T22:31:00.000Z'));
});

test('quakeOccurredAtMs: 解釈できない表記は null', () => {
  assert.equal(quakeOccurredAtMs(quake({time: '2026-11-28 07:31'})), null);
  assert.equal(quakeOccurredAtMs(quake({time: ''})), null);
  assert.equal(quakeOccurredAtMs(quake({time: '不明'})), null);
});

test('古さガード: 発生から60分未満のイベントは通知する', () => {
  const tracker = new EventStateTracker(() => NOW);
  const fresh = quake({time: '2026/11/28 16:00:00'}); // 🕐 17分前
  assert.deepEqual(tracker.applyQuake(fresh, false), {
    type: 'notify',
    change: 'publish',
  });
});

test('古さガード: ちょうど60分は古い側に倒し、59分59秒は通知する', () => {
  const tracker = new EventStateTracker(() => NOW);
  const exactly = quake({key: 'q-exact', time: '2026/11/28 15:17:00'}); // 🕐 ちょうど60分
  assert.equal(NOW - (quakeOccurredAtMs(exactly) ?? 0), STALE_QUAKE_MS);
  assert.deepEqual(tracker.applyQuake(exactly, false), {type: 'skip'});
  const justFresh = quake({key: 'q-fresh', time: '2026/11/28 15:17:01'}); // 🕐 59分59秒
  assert.deepEqual(tracker.applyQuake(justFresh, false), {
    type: 'notify',
    change: 'publish',
  });
});

test('古さガード: 古いイベントの初回検知は記録だけし、上げ訂正だけ通知する', () => {
  const tracker = new EventStateTracker(() => NOW);
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 40}), false), {
    type: 'skip',
  });
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 40}), false), {
    type: 'skip',
  });
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 30}), false), {
    type: 'skip',
  });
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 45}), false), {
    type: 'notify',
    change: 'change',
  });
});

test('古さガード: 再生分で比較基準を構築し、再配信を初回検知と誤認しない', () => {
  const tracker = new EventStateTracker(() => NOW);
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 40}), true), {
    type: 'skip',
  });
  // 📌 再生で基準が入っているので、同震度の再配信は「初回検知」扱い
  // ではなく基準比較になり、結果は同じ skip。上げ訂正だけ通る
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 40}), false), {
    type: 'skip',
  });
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 50}), false), {
    type: 'notify',
    change: 'change',
  });
});

test('古さガード: 比較基準は最大値で保持する（下げ訂正→元の震度への再上昇は通知しない）', () => {
  const tracker = new EventStateTracker(() => NOW);
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 50}), false), {
    type: 'skip',
  });
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 40}), false), {
    type: 'skip',
  });
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 50}), false), {
    type: 'skip',
  });
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 55}), false), {
    type: 'notify',
    change: 'change',
  });
});

test('古さガード: 震度不明（-1）の古いイベントは記録だけし、実震度が判明した更新は通知する', () => {
  const tracker = new EventStateTracker(() => NOW);
  assert.deepEqual(tracker.applyQuake(quake({maxScale: -1}), false), {
    type: 'skip',
  });
  assert.deepEqual(tracker.applyQuake(quake({maxScale: 30}), false), {
    type: 'notify',
    change: 'change',
  });
});

test('古さガード: 発生時刻を解釈できないイベントはガードを掛けず通知する', () => {
  const tracker = new EventStateTracker(() => NOW);
  assert.deepEqual(tracker.applyQuake(quake({time: '不明'}), false), {
    type: 'notify',
    change: 'publish',
  });
});

function makeNotifier(): {
  notifier: Notifier;
  sent: unknown[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-guard-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1'});
  const sent: unknown[] = [];
  const sender: ChannelSender = {
    send: async (_channelId, message) => {
      sent.push(message);
      return 'm1';
    },
    edit: async (_channelId, _messageId, message) => {
      sent.push(message);
    },
  };
  const notifier = new Notifier(store, sender, undefined, undefined, () => NOW);
  return {
    notifier,
    sent,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('Notifier: 再生で取り込んだ2日前の地震は、updatedAt が進んだ再配信でも送らない', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(quake({maxScale: 40}), {replay: true});
    const redelivered = quake({
      maxScale: 40,
      updatedAt: '2026-11-28T07:20:00.000Z',
    });
    await notifier.handleEvent(redelivered, {replay: false});
    assert.equal(sent.length, 0);
  } finally {
    cleanup();
  }
});

test('Notifier: 再生を挟まない古いイベントの初回検知（REST 回収経路）も送らない', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(quake({maxScale: 40}), {replay: false});
    assert.equal(sent.length, 0);
  } finally {
    cleanup();
  }
});

test('Notifier: 新しい地震は段階マージの続報まで送る', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const fresh = quake({
      key: 'q-new',
      time: '2026/11/28 16:10:00',
      maxScale: 40,
    });
    await notifier.handleEvent(fresh, {replay: false});
    assert.equal(sent.length, 1);
    const followUp = quake({
      key: 'q-new',
      time: '2026/11/28 16:10:00',
      maxScale: 45,
      updatedAt: '2026-11-28T07:19:00.000Z',
    });
    await notifier.handleEvent(followUp, {replay: false});
    assert.equal(sent.length, 2);
  } finally {
    cleanup();
  }
});
