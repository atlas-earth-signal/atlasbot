// ==========================================
// 🧪 統合購読スキーマの国外フィルタと永続化のテスト
// ==========================================
// 📌 国外フィルタの検証と、統合スキーマ（minMagnitude / region
// は任意項目）の読み書き検証。国外フィルタ項目を持たない
// ファイルがそのまま読み込めることもここで担保する。
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  matchesForeignSubscription,
  SubscriptionStore,
  type Subscription,
} from '../src/domain/store.js';
import type {QuakeEvent} from '../src/domain/types.js';

function tempStorePath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-unified-store-'));
  return join(dir, 'subscriptions.json');
}

let counter = 0;
function makeQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  counter++;
  return {
    kind: 'quake',
    key: `usgs:test-${counter}`,
    source: 'usgs',
    sources: ['usgs'],
    receivedAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
    telegramId: `test-${counter}`,
    time: '2026/11/29 09:00:00',
    announcedTime: '2026/11/29 09:05:00',
    originTime: '2026/11/29 09:00:00',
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
    ...over,
  } as QuakeEvent;
}

function sub(partial: Partial<Subscription>): Subscription {
  return {
    guildId: 'g1',
    channelId: 'c1',
    minScale: 30,
    notifyKinds: {},
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
    ...partial,
  };
}

test('国外フィルタ: マグニチュード下限', () => {
  const taiwanQuake = makeQuake({magnitude: 5.4, lat: 23.5, lon: 120.8});
  assert.equal(
    matchesForeignSubscription(sub({minMagnitude: 5.0}), taiwanQuake),
    true,
  );
  assert.equal(
    matchesForeignSubscription(sub({minMagnitude: 5.4}), taiwanQuake),
    true,
  );
  assert.equal(
    matchesForeignSubscription(sub({minMagnitude: 5.5}), taiwanQuake),
    false,
  );
});

test('国外フィルタ: 地域の一致', () => {
  const taiwanQuake = makeQuake({magnitude: 6.0, lat: 23.5, lon: 120.8});
  assert.equal(
    matchesForeignSubscription(sub({region: 'all'}), taiwanQuake),
    true,
  );
  assert.equal(
    matchesForeignSubscription(sub({region: 'taiwan'}), taiwanQuake),
    true,
  );
  assert.equal(
    matchesForeignSubscription(sub({region: 'indonesia'}), taiwanQuake),
    false,
  );
});

test('国外フィルタ: マグニチュード不明は通知しない', () => {
  const unknown = makeQuake({magnitude: null});
  assert.equal(
    matchesForeignSubscription(sub({minMagnitude: 0}), unknown),
    false,
  );
});

test('国外フィルタ: 未設定は既定（M5.0・全地域）として解決する', () => {
  const bare = sub({});
  assert.equal(
    matchesForeignSubscription(bare, makeQuake({magnitude: 5.0})),
    true,
  );
  assert.equal(
    matchesForeignSubscription(bare, makeQuake({magnitude: 4.9})),
    false,
  );
  // 📌 地域未設定は全地域: インドネシアの地震も通る
  assert.equal(
    matchesForeignSubscription(
      bare,
      makeQuake({magnitude: 6.0, lat: -2.5, lon: 118.0}),
    ),
    true,
  );
});

test('targetsForForeignQuake: ストア経由でも同じ判定行列になる', () => {
  const path = tempStorePath();
  const store = new SubscriptionStore(path, () => {});
  store.upsert({
    guildId: 'g1',
    channelId: 'c-all',
    minMagnitude: 5.0,
    region: 'all',
  });
  store.upsert({
    guildId: 'g1',
    channelId: 'c-tw',
    minMagnitude: 6.0,
    region: 'taiwan',
  });
  store.upsert({
    guildId: 'g2',
    channelId: 'c-big',
    minMagnitude: 7.0,
    region: 'all',
  });
  const quake = makeQuake({magnitude: 6.2, lat: 23.5, lon: 120.8});
  assert.deepEqual(
    store.targetsForForeignQuake(quake).map(s => s.channelId),
    ['c-all', 'c-tw'],
  );
});

test('統合スキーマ: minMagnitude / region が保存・再読込で保持される', () => {
  const path = tempStorePath();
  const store = new SubscriptionStore(path, () => {});
  store.load();
  store.upsert({
    guildId: 'g1',
    channelId: 'c1',
    minMagnitude: 5.5,
    region: 'taiwan',
  });
  store.upsert({guildId: 'g1', channelId: 'c2'});

  const reloaded = new SubscriptionStore(path, () => {});
  reloaded.load();
  assert.equal(reloaded.size, 2);
  const c1 = reloaded.get('c1');
  assert.equal(c1?.minMagnitude, 5.5);
  assert.equal(c1?.region, 'taiwan');
  const c2 = reloaded.get('c2');
  // 📌 未設定は undefined のまま（既定は判定時に解決する）
  assert.equal(c2?.minMagnitude, undefined);
  assert.equal(c2?.region, undefined);
});

test('統合スキーマ: upsert は省略した国外フィルタを既存値で保つ', () => {
  const path = tempStorePath();
  const store = new SubscriptionStore(path, () => {});
  store.upsert({
    guildId: 'g1',
    channelId: 'c1',
    minMagnitude: 5.5,
    region: 'taiwan',
  });
  const second = store.upsert({guildId: 'g1', channelId: 'c1', minScale: 40});
  assert.equal(second.minMagnitude, 5.5);
  assert.equal(second.region, 'taiwan');
  assert.equal(second.minScale, 40);
  const third = store.upsert({
    guildId: 'g1',
    channelId: 'c1',
    minMagnitude: 6.5,
  });
  assert.equal(third.minMagnitude, 6.5);
  assert.equal(third.region, 'taiwan');
});

test('統合スキーマ: 国外フィルタ項目を持たないファイルはそのまま読み込める', () => {
  const path = tempStorePath();
  writeFileSync(
    path,
    JSON.stringify({
      subscriptions: [
        {
          guildId: 'g1',
          channelId: 'c1',
          minScale: 45,
          notifyKinds: {quake: true, eew: false},
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-02T00:00:00.000Z',
        },
      ],
    }),
    'utf8',
  );
  const store = new SubscriptionStore(path, () => {});
  store.load();
  assert.equal(store.size, 1);
  const loaded = store.get('c1');
  assert.equal(loaded?.minScale, 45);
  assert.deepEqual(loaded?.notifyKinds, {quake: true, eew: false});
  assert.equal(loaded?.minMagnitude, undefined);
  assert.equal(loaded?.region, undefined);
});

test('統合スキーマ: 未知の地域 ID は値だけ落とし、購読は保持する', () => {
  const path = tempStorePath();
  writeFileSync(
    path,
    JSON.stringify({
      subscriptions: [
        {guildId: 'g1', channelId: 'c-ok', minMagnitude: 5.0, region: 'taiwan'},
        {
          guildId: 'g1',
          channelId: 'c-bad',
          minMagnitude: 5.0,
          region: 'atlantis',
        },
      ],
    }),
    'utf8',
  );
  const store = new SubscriptionStore(path, () => {});
  store.load();
  assert.equal(store.size, 2);
  assert.equal(store.get('c-ok')?.region, 'taiwan');
  // 📌 Global 側の読み込み（記録ごと落とす）と違い、統合スキーマ
  // では購読を失わないことを意図した仕様として固定する
  assert.equal(store.get('c-bad')?.region, undefined);
});
