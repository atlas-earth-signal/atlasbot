// ==========================================
// 🧪 種別ごとの購読既定（基盤）と雷活動度のテスト
// ==========================================
// 📌 基盤: 未設定の種別の既定は
// store.ts の KIND_DEFAULTS が正。既定 OFF の種別以外は既定 ON
// （「未設定 = 有効」）、雷活動度は
// 既定 OFF（明示的に有効化したチャンネルだけに届く）。
// 📌 雷活動度: 県単位の節目通知（新規発生・活動度3以上への上昇・
// 全解除）と地図の描画を検証する。
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {EventStateTracker} from '../src/domain/state.js';
import {
  KIND_DEFAULTS,
  NOTIFY_KINDS,
  SubscriptionStore,
  kindDefaultEnabled,
  kindEnabled,
  type Subscription,
} from '../src/domain/store.js';
import {EVENT_KINDS, type LightningEvent} from '../src/domain/types.js';
import {
  buildLightningAllReleasedEmbed,
  buildLightningEmbed,
} from '../src/discord/embeds/lightning.js';
import {
  buildLightningMapPng,
  resolveLightningMunicipalities,
} from '../src/render/maps/lightning-map.js';
import type {MunicipalitiesMaster} from '../src/render/maps/municipalities.js';
import type {MunicipalityPolygonsMaster} from '../src/render/maps/municipality-polygons.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T00:00:00.000Z',
};

function lightning(over: Partial<LightningEvent> = {}): LightningEvent {
  return {
    ...BASE,
    kind: 'lightning',
    key: 'lightning:10',
    prefCode: '10',
    prefName: '群馬県',
    maxLevel: 1,
    maxLevelName: '雷可能性あり',
    municipalities: [
      {code: '10201', name: '前橋市', maxLevel: 1, meshCount: 3},
    ],
    meshCount: 3,
    levelCounts: {'1': 3},
    baseTime: '2026-12-09T00:00:00+09:00',
    validTime: '2026-12-09T00:00:00+09:00',
    forecast: false,
    released: false,
    time: '2026-12-09T00:00:00+09:00',
    sourceUrl: 'https://www.jma.go.jp/bosai/nowc/',
    ...over,
  };
}

// ------------------------------------------
// 🧩 基盤: 種別ごとの既定
// ------------------------------------------
test('基盤: KIND_DEFAULTS は全種別に宣言があり、既存20種別は全て既定 ON・雷活動度と危険度分布と災害被害報と海上警報と海上予報と見通し情報と潮位観測情報と交通量異常は既定 OFF', () => {
  for (const kind of NOTIFY_KINDS) {
    assert.equal(typeof KIND_DEFAULTS[kind], 'boolean', kind);
    assert.equal(
      kindDefaultEnabled(kind),
      kind !== 'lightning' &&
        kind !== 'hazard-risk' &&
        kind !== 'fdma-report' &&
        kind !== 'marine-warning' &&
        kind !== 'marine-forecast' &&
        kind !== 'outlook' &&
        kind !== 'tide' &&
        kind !== 'traffic-anomaly',
      kind,
    );
  }
  assert.equal(EVENT_KINDS.length, 28);
  assert.ok(EVENT_KINDS.includes('lightning'));
});

test('基盤: 未設定の購読では雷活動度と危険度分布と災害被害報と海上警報と海上予報と見通し情報と潮位観測情報と交通量異常だけが無効で、他は有効', () => {
  const sub: Subscription = {
    guildId: 'g',
    channelId: 'c',
    minScale: 30,
    notifyKinds: {},
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
  for (const kind of NOTIFY_KINDS) {
    assert.equal(
      kindEnabled(sub, kind),
      kind !== 'lightning' &&
        kind !== 'hazard-risk' &&
        kind !== 'fdma-report' &&
        kind !== 'marine-warning' &&
        kind !== 'marine-forecast' &&
        kind !== 'outlook' &&
        kind !== 'tide' &&
        kind !== 'traffic-anomaly',
      kind,
    );
  }
});

test('基盤: 明示値が既定に勝つ（雷を ON・地震を OFF）', () => {
  const sub: Subscription = {
    guildId: 'g',
    channelId: 'c',
    minScale: 30,
    notifyKinds: {lightning: true, quake: false},
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
  assert.equal(kindEnabled(sub, 'lightning'), true);
  assert.equal(kindEnabled(sub, 'quake'), false);
  assert.equal(kindEnabled(sub, 'warning'), true);
});

test('基盤: 雷のキーを持たない購読ファイルは読み込んでも内容が変わらない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-kind-defaults-'));
  try {
    const file = join(dir, 'subscriptions.json');
    // 📌 notifyKinds に lightning キーが無いファイルの形。
    // 読み込みで既定を書き戻さないこと
    const withoutKey = JSON.stringify(
      {
        subscriptions: [
          {
            guildId: 'g1',
            channelId: 'c1',
            minScale: 45,
            notifyKinds: {quake: false},
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
          {
            guildId: 'g1',
            channelId: 'c2',
            minScale: 30,
            notifyKinds: {},
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      },
      null,
      2,
    );
    writeFileSync(file, withoutKey, 'utf8');
    const store = new SubscriptionStore(file);
    store.load();
    assert.equal(readFileSync(file, 'utf8'), withoutKey);
    const c1 = store.get('c1');
    const c2 = store.get('c2');
    assert.ok(c1 && c2);
    // 📌 解決結果: 地震は明示 OFF、未設定の種別は有効。
    // 雷は既定 OFF
    assert.equal(kindEnabled(c1, 'quake'), false);
    assert.equal(kindEnabled(c1, 'warning'), true);
    assert.equal(kindEnabled(c1, 'lightning'), false);
    assert.equal(kindEnabled(c2, 'quake'), true);
    assert.equal(kindEnabled(c2, 'lightning'), false);
    // 📌 配送先の解決も同じ（雷はどちらのチャンネルにも届かない）
    assert.deepEqual(store.targetsForKind('lightning'), []);
    assert.deepEqual(
      store.targetsForKind('warning').map(s => s.channelId),
      ['c1', 'c2'],
    );
    assert.deepEqual(
      store.targetsForKind('quake').map(s => s.channelId),
      ['c2'],
    );
    // 📌 明示的に有効化すれば届くようになる
    store.upsert({
      guildId: 'g1',
      channelId: 'c2',
      notifyKinds: {lightning: true},
    });
    assert.deepEqual(
      store.targetsForKind('lightning').map(s => s.channelId),
      ['c2'],
    );
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

// ------------------------------------------
// ⚡ トラッカーの節目判定
// ------------------------------------------
test('雷活動度トラッカー: 新規発生→1〜2の変動は抑止→3への上昇→低下は抑止→全解除', () => {
  const t = new EventStateTracker();
  // 新規発生（活動度1でも通知する）
  assert.deepEqual(t.applyLightning(lightning(), false), {
    type: 'notify',
    change: 'publish',
  });
  // 同程度の続報は送らない
  assert.deepEqual(
    t.applyLightning(lightning({updatedAt: '2026-12-09T00:05:00.000Z'}), false),
    {type: 'skip'},
  );
  // 1→2 の上昇は送らない（3未満の変動は抑える）
  assert.deepEqual(
    t.applyLightning(
      lightning({
        maxLevel: 2,
        maxLevelName: '雷あり',
        updatedAt: '2026-12-09T00:10:00.000Z',
      }),
      false,
    ),
    {type: 'skip'},
  );
  // 2→3 の上昇は送る
  assert.deepEqual(
    t.applyLightning(
      lightning({
        maxLevel: 3,
        maxLevelName: 'やや激しい雷',
        updatedAt: '2026-12-09T00:15:00.000Z',
      }),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  // 3→4 も送る
  assert.deepEqual(
    t.applyLightning(
      lightning({
        maxLevel: 4,
        maxLevelName: '激しい雷',
        updatedAt: '2026-12-09T00:20:00.000Z',
      }),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  // 低下は送らない
  assert.deepEqual(
    t.applyLightning(
      lightning({
        maxLevel: 2,
        maxLevelName: '雷あり',
        updatedAt: '2026-12-09T00:25:00.000Z',
      }),
      false,
    ),
    {type: 'skip'},
  );
  // 解除（個別県）は送らず、全解除として1件だけ
  assert.deepEqual(
    t.applyLightning(
      lightning({
        released: true,
        maxLevel: 0,
        maxLevelName: '活動なし',
        updatedAt: '2026-12-09T00:30:00.000Z',
      }),
      false,
    ),
    {type: 'all-released'},
  );
  // 既に空なら解除の再送もしない
  assert.deepEqual(
    t.applyLightning(
      lightning({
        released: true,
        maxLevel: 0,
        maxLevelName: '活動なし',
        updatedAt: '2026-12-09T00:35:00.000Z',
      }),
      false,
    ),
    {type: 'skip'},
  );
});

test('雷活動度トラッカー: 複数県では最後の県の解除でだけ全解除になる', () => {
  const t = new EventStateTracker();
  const saitama = (over: Partial<LightningEvent> = {}): LightningEvent =>
    lightning({
      key: 'lightning:11',
      prefCode: '11',
      prefName: '埼玉県',
      municipalities: [
        {code: '11100', name: 'さいたま市', maxLevel: 2, meshCount: 4},
      ],
      ...over,
    });
  assert.deepEqual(t.applyLightning(lightning(), false), {
    type: 'notify',
    change: 'publish',
  });
  assert.deepEqual(t.applyLightning(saitama(), false), {
    type: 'notify',
    change: 'publish',
  });
  // 片方の県だけ解除されても全解除にはならない
  assert.deepEqual(
    t.applyLightning(
      lightning({released: true, maxLevel: 0, maxLevelName: '活動なし'}),
      false,
    ),
    {type: 'skip'},
  );
  assert.deepEqual(
    t.applyLightning(
      saitama({released: true, maxLevel: 0, maxLevelName: '活動なし'}),
      false,
    ),
    {type: 'all-released'},
  );
});

test('雷活動度トラッカー: 再生分は状態だけを構築し通知しない', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyLightning(lightning(), true), {type: 'skip'});
  assert.deepEqual(
    t.applyLightning(lightning({maxLevel: 2, maxLevelName: '雷あり'}), true),
    {type: 'skip'},
  );
  // 再生で構築した状態が基準になり、実況の同程度は送らない
  assert.deepEqual(
    t.applyLightning(lightning({maxLevel: 2, maxLevelName: '雷あり'}), false),
    {type: 'skip'},
  );
  // 再生中の解除で全解除も送らない
  assert.deepEqual(
    t.applyLightning(
      lightning({released: true, maxLevel: 0, maxLevelName: '活動なし'}),
      true,
    ),
    {type: 'skip'},
  );
  assert.equal(t.activeCounts.lightning, 0);
});

// ------------------------------------------
// ⚡ Notifier 経由の配送（既定 OFF の効き方）
// ------------------------------------------
function makeNotifier(): {
  notifier: Notifier;
  sent: {channelId: string}[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-lightning-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  // c1: 未設定（雷は既定 OFF） / c2: 雷を明示的に有効化
  store.upsert({guildId: 'g', channelId: 'c1'});
  store.upsert({guildId: 'g', channelId: 'c2', notifyKinds: {lightning: true}});
  const sent: {channelId: string}[] = [];
  const sender: ChannelSender = {
    send: async channelId => {
      sent.push({channelId});
      return 'm1';
    },
    edit: async channelId => {
      sent.push({channelId});
    },
  };
  return {
    notifier: new Notifier(store, sender),
    sent,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('Notifier: 雷活動度は既定 OFF のチャンネルに届かず、有効化したチャンネルにだけ節目が届く', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const to = (ch: string) => sent.filter(s => s.channelId === ch).length;
    // 新規発生: c2 にだけ届く
    await notifier.handleEvent(lightning(), {replay: false});
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 1);
    // 同程度の続報はどちらにも増えない
    await notifier.handleEvent(
      lightning({updatedAt: '2026-12-09T00:05:00.000Z'}),
      {replay: false},
    );
    assert.equal(to('c2'), 1);
    // 活動度3への上昇
    await notifier.handleEvent(
      lightning({
        maxLevel: 3,
        maxLevelName: 'やや激しい雷',
        updatedAt: '2026-12-09T00:10:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 2);
    // 全解除も c2 にだけ1件
    await notifier.handleEvent(
      lightning({
        released: true,
        maxLevel: 0,
        maxLevelName: '活動なし',
        updatedAt: '2026-12-09T00:15:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 3);
  } finally {
    cleanup();
  }
});

// ------------------------------------------
// ⚡ Embed
// ------------------------------------------
test('雷活動度 Embed: 県・活動度・市区町村の要約と出典が出る', () => {
  const json = buildLightningEmbed(
    lightning({
      maxLevel: 3,
      maxLevelName: 'やや激しい雷',
      municipalities: [
        {code: '10201', name: '前橋市', maxLevel: 3, meshCount: 12},
        {code: '10202', name: '高崎市', maxLevel: 2, meshCount: 5},
      ],
    }),
  ).toJSON();
  assert.equal(json.title, '雷活動度 群馬県');
  assert.equal(json.color, 0xff2800);
  assert.ok(json.footer?.text.includes('気象庁 雷ナウキャスト'));
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['最大活動度'], 'やや激しい雷（活動度3）');
  assert.ok(fields['活動のある市区町村（2件）']?.includes('前橋市（活動度3）'));
});

test('雷活動度 Embed: 全解除は緑のまとめ通知になる', () => {
  const json = buildLightningAllReleasedEmbed().toJSON();
  assert.equal(json.title, '雷活動度（全解除）');
  assert.equal(json.color, 0x43a047);
});

// ------------------------------------------
// ⚡ 地図
// ------------------------------------------
const MUNICIPALITIES: MunicipalitiesMaster['municipalities'] = {
  '10201': {
    code: '10201',
    name: '前橋市',
    prefCode: '10',
    prefName: '群馬県',
    lat: 36.39,
    lon: 139.06,
  },
  '10202': {
    code: '10202',
    name: '高崎市',
    prefCode: '10',
    prefName: '群馬県',
    lat: 36.32,
    lon: 139.0,
  },
};

function square(lon0: number, lat0: number, size = 1): [number, number][][][] {
  return [
    [
      [
        [lon0, lat0],
        [lon0 + size, lat0],
        [lon0 + size, lat0 + size],
        [lon0, lat0 + size],
        [lon0, lat0],
      ],
    ],
  ];
}

const MUNI_POLYGONS: MunicipalityPolygonsMaster['municipalities'] = {
  '10201': {
    name: '前橋市',
    pref: '群馬県',
    polygons: square(138.95, 36.35, 0.25),
  },
  '10202': {
    name: '高崎市',
    pref: '群馬県',
    polygons: square(138.9, 36.25, 0.25),
  },
};

function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

test('雷活動度地図: 市区町村が解決できれば 1280x720 で描ける', async () => {
  const e = lightning({
    maxLevel: 3,
    maxLevelName: 'やや激しい雷',
    municipalities: [
      {code: '10201', name: '前橋市', maxLevel: 3, meshCount: 12},
      {code: '10202', name: '高崎市', maxLevel: 2, meshCount: 5},
    ],
  });
  const resolved = resolveLightningMunicipalities(e, MUNICIPALITIES);
  assert.equal(resolved.length, 2);
  const png = await buildLightningMapPng(e, MUNICIPALITIES, MUNI_POLYGONS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

test('雷活動度地図: 市区町村が1件も解決できなければ null（推測で描かない）', async () => {
  const e = lightning({
    municipalities: [
      {code: '99999', name: '存在しない市', maxLevel: 2, meshCount: 1},
    ],
  });
  assert.equal(
    await buildLightningMapPng(e, MUNICIPALITIES, MUNI_POLYGONS),
    null,
  );
  assert.equal(await buildLightningMapPng(e, null, null), null);
});
