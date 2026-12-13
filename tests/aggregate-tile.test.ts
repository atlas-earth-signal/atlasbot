// ==========================================
// 🧪 集約タイルイベントの続報抑制テスト
// ==========================================
// 📌 危険度分布・雷ナウキャストのタイルは県単位の集約 DTO として
// 届き、集約 key は安定する一方で id は最新更新メンバーのものへ
// 付け替わり、updatedAt もスナップショットごとに進む。同一 key
// でレベル・対象が変わらない更新を再投稿せず、レベル上昇・対象
// 変化・解除は投稿することを固定する。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {EventStateTracker} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {
  FloodEvent,
  LightningEvent,
  SedimentEvent,
} from '../src/domain/types.js';

const BASE = {
  source: 'jma-risk',
  sources: ['jma-risk'],
  receivedAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T00:00:00.000Z',
};

// 🏔️ 土砂タイル集約イベント（対象地域が特定できない形を既定にする）
function sedimentTile(over: Partial<SedimentEvent> = {}): SedimentEvent {
  return {
    ...BASE,
    kind: 'sediment',
    id: 'member-1',
    key: 'sediment-tile:不明',
    prefName: '不明',
    cityName: '不明',
    reportDatetime: '2026-12-09T00:00:00+09:00',
    time: '2026/12/09 00:00:00',
    headline: '土砂災害の危険度分布',
    released: false,
    level: 2,
    ...over,
  };
}

// ------------------------------------------
// 🏔️ 土砂タイルの節目判定
// ------------------------------------------
test('土砂タイル: id が付け替わり updatedAt が進んでも、レベル・対象が同じ更新は再投稿しない', () => {
  const t = new EventStateTracker();
  // 新規発生はレベル2でも通知する
  assert.deepEqual(t.applySediment(sedimentTile(), false), {
    type: 'notify',
    change: 'publish',
  });
  // 10分ごとのスナップショット: id と updatedAt だけが変わる
  for (const [id, updatedAt] of [
    ['member-2', '2026-12-09T00:10:00.000Z'],
    ['member-3', '2026-12-09T00:20:00.000Z'],
  ] as const) {
    assert.deepEqual(t.applySediment(sedimentTile({id, updatedAt}), false), {
      type: 'skip',
    });
  }
  assert.equal(t.activeCounts.sediment, 1);
});

test('土砂タイル: レベル上昇は通知し、同レベル・低下・低下からの復帰は抑える', () => {
  const t = new EventStateTracker();
  t.applySediment(sedimentTile(), false);
  // 2→3 の上昇は通知する
  assert.deepEqual(
    t.applySediment(sedimentTile({id: 'member-2', level: 3}), false),
    {type: 'notify', change: 'change'},
  );
  // 同レベルの繰り返しは抑える
  assert.deepEqual(
    t.applySediment(sedimentTile({id: 'member-3', level: 3}), false),
    {type: 'skip'},
  );
  // 低下は抑え、元のレベルへ戻っても再通知しない
  assert.deepEqual(
    t.applySediment(sedimentTile({id: 'member-4', level: 2}), false),
    {type: 'skip'},
  );
  assert.deepEqual(
    t.applySediment(sedimentTile({id: 'member-5', level: 3}), false),
    {type: 'skip'},
  );
  // 最大レベルを上回る上昇は通知する
  assert.deepEqual(
    t.applySediment(sedimentTile({id: 'member-6', level: 4}), false),
    {type: 'notify', change: 'change'},
  );
});

test('土砂タイル: 対象が変われば通知し、解除で全解除、再発生は新規になる', () => {
  const t = new EventStateTracker();
  t.applySediment(sedimentTile(), false);
  // 同じ key のまま対象名が変わった更新は通知する
  assert.deepEqual(
    t.applySediment(
      sedimentTile({id: 'member-2', prefName: '熊本県', cityName: '熊本県'}),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  // 対象が特定できて key が変わった集約は新規として通知する
  assert.deepEqual(
    t.applySediment(
      sedimentTile({
        id: 'member-3',
        key: 'sediment-tile:大分県',
        prefName: '大分県',
        cityName: '大分県',
      }),
      false,
    ),
    {type: 'notify', change: 'publish'},
  );
  // 個別解除は通知せず、最後の対象の解除で全解除を1件だけ
  assert.deepEqual(
    t.applySediment(sedimentTile({id: 'member-4', released: true}), false),
    {type: 'skip'},
  );
  assert.deepEqual(
    t.applySediment(
      sedimentTile({
        id: 'member-5',
        key: 'sediment-tile:大分県',
        prefName: '大分県',
        cityName: '大分県',
        released: true,
      }),
      false,
    ),
    {type: 'all-released'},
  );
  // 解除後に再び現れたら新規発生として通知する
  assert.deepEqual(t.applySediment(sedimentTile({id: 'member-6'}), false), {
    type: 'notify',
    change: 'publish',
  });
});

test('土砂タイル: 再生分で構築した状態が基準になり、同レベルの実況は抑える', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applySediment(sedimentTile(), true), {type: 'skip'});
  assert.deepEqual(t.applySediment(sedimentTile({id: 'member-2'}), false), {
    type: 'skip',
  });
  assert.deepEqual(
    t.applySediment(sedimentTile({id: 'member-3', level: 3}), false),
    {type: 'notify', change: 'change'},
  );
});

// ------------------------------------------
// 🌊 洪水タイル・⚡ 雷活動度の節目判定
// ------------------------------------------
// 🌊 洪水タイル集約イベント（深刻度 = タイルの最大レベル）
function floodTile(over: Partial<FloodEvent> = {}): FloodEvent {
  return {
    ...BASE,
    kind: 'flood',
    id: 'member-1',
    key: 'flood-tile:熊本県:flood',
    office: '気象庁',
    river: '熊本県',
    rivers: ['熊本県'],
    area: '熊本県',
    category: '洪水害',
    categoryCode: '',
    severity: 2,
    cancelled: false,
    reportDatetime: '2026-12-09T00:00:00+09:00',
    time: '2026/12/09 00:00:00',
    title: '洪水害の危険度分布',
    headline: '洪水害の危険度分布',
    text: '',
    stations: [],
    ...over,
  };
}

test('洪水タイル: id が付け替わっても同レベルの更新は抑え、危険レベルへの上昇と解除は通知する', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyFlood(floodTile(), false), {
    type: 'notify',
    change: 'publish',
  });
  // 同レベルのスナップショット更新は抑える
  assert.deepEqual(t.applyFlood(floodTile({id: 'member-2'}), false), {
    type: 'skip',
  });
  // レベル4（氾濫危険相当）への上昇はクールダウン中でも通知する
  assert.deepEqual(
    t.applyFlood(floodTile({id: 'member-3', severity: 4}), false),
    {type: 'notify', change: 'change'},
  );
  // 同レベルの繰り返しは抑える
  assert.deepEqual(
    t.applyFlood(floodTile({id: 'member-4', severity: 4}), false),
    {type: 'skip'},
  );
  // 解除は締めとして1件だけ通知する
  assert.deepEqual(
    t.applyFlood(
      floodTile({id: 'member-5', severity: 0, cancelled: true}),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  assert.deepEqual(
    t.applyFlood(
      floodTile({id: 'member-6', severity: 0, cancelled: true}),
      false,
    ),
    {type: 'skip'},
  );
});

// ⚡ 雷活動度の県単位集約イベント
function lightningTile(over: Partial<LightningEvent> = {}): LightningEvent {
  return {
    ...BASE,
    source: 'jma-nowcast',
    sources: ['jma-nowcast'],
    kind: 'lightning',
    id: 'member-1',
    key: 'lightning:熊本県',
    prefCode: '43',
    prefName: '熊本県',
    maxLevel: 1,
    maxLevelName: '雷可能性あり',
    municipalities: [],
    meshCount: 10,
    levelCounts: {'1': 10},
    baseTime: '2026-12-09T00:00:00+09:00',
    validTime: '2026-12-09T00:00:00+09:00',
    forecast: false,
    released: false,
    time: '2026-12-09T00:00:00+09:00',
    sourceUrl: 'https://www.jma.go.jp/bosai/nowc/',
    ...over,
  };
}

test('雷活動度: id が付け替わっても同程度の更新は抑え、活動度3への上昇と全解除は通知する', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyLightning(lightningTile(), false), {
    type: 'notify',
    change: 'publish',
  });
  // 同程度のスナップショット更新は抑える
  assert.deepEqual(t.applyLightning(lightningTile({id: 'member-2'}), false), {
    type: 'skip',
  });
  // 活動度3への上昇は通知する
  assert.deepEqual(
    t.applyLightning(
      lightningTile({
        id: 'member-3',
        maxLevel: 3,
        maxLevelName: 'やや激しい雷',
      }),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  // 全解除は1件だけ通知する
  assert.deepEqual(
    t.applyLightning(
      lightningTile({
        id: 'member-4',
        maxLevel: 0,
        maxLevelName: '活動なし',
        released: true,
      }),
      false,
    ),
    {type: 'all-released'},
  );
});

// ------------------------------------------
// 📡 Notifier 経由の投稿数
// ------------------------------------------
test('Notifier: 土砂タイルはレベル・対象が変わらない更新で再投稿せず、上昇・対象変化・全解除で投稿する', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-aggregate-tile-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1'});
  let sent = 0;
  const sender: ChannelSender = {
    send: async () => {
      sent++;
      return 'm1';
    },
    edit: async () => {},
  };
  const notifier = new Notifier(store, sender);
  try {
    // 新規発生
    await notifier.handleEvent(sedimentTile(), {replay: false});
    assert.equal(sent, 1);
    // 10分ごとのスナップショット更新（id 付け替え・updatedAt 前進）
    await notifier.handleEvent(
      sedimentTile({id: 'member-2', updatedAt: '2026-12-09T00:10:00.000Z'}),
      {replay: false},
    );
    await notifier.handleEvent(
      sedimentTile({id: 'member-3', updatedAt: '2026-12-09T00:20:00.000Z'}),
      {replay: false},
    );
    assert.equal(sent, 1);
    // レベル上昇
    await notifier.handleEvent(
      sedimentTile({
        id: 'member-4',
        level: 3,
        updatedAt: '2026-12-09T00:30:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sent, 2);
    // 対象変化（別の集約単位の新規発生）
    await notifier.handleEvent(
      sedimentTile({
        id: 'member-5',
        key: 'sediment-tile:大分県',
        prefName: '大分県',
        cityName: '大分県',
        updatedAt: '2026-12-09T00:40:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sent, 3);
    // 個別解除は投稿せず、全解除で1件投稿する
    await notifier.handleEvent(
      sedimentTile({
        id: 'member-6',
        released: true,
        updatedAt: '2026-12-09T00:50:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sent, 3);
    await notifier.handleEvent(
      sedimentTile({
        id: 'member-7',
        key: 'sediment-tile:大分県',
        prefName: '大分県',
        cityName: '大分県',
        released: true,
        updatedAt: '2026-12-09T01:00:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(sent, 4);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
