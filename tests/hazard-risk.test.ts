// ==========================================
// 🧪 危険度分布（キキクル）のテスト
// ==========================================
// 📌 危険度分布: 県単位の節目通知（新規発生・危険度4以上への
// 上昇・全解除）と、既定 OFF（KIND_DEFAULTS）の効き方、地図の
// 描画を検証する。基盤の宣言そのものは lightning.test.ts が
// 全種別分を固定している（危険度分布も既定 OFF 側で含む）。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {EventStateTracker} from '../src/domain/state.js';
import {
  SubscriptionStore,
  kindEnabled,
  type Subscription,
} from '../src/domain/store.js';
import type {HazardRiskEvent} from '../src/domain/types.js';
import {
  buildHazardRiskAllReleasedEmbed,
  buildHazardRiskEmbed,
  hazardRiskColor,
} from '../src/discord/embeds/hazard-risk.js';
import {
  buildHazardRiskMapPng,
  mergeHazardRiskMunicipalities,
  resolveHazardRiskMunicipalities,
} from '../src/render/maps/hazard-risk-map.js';
import type {MunicipalitiesMaster} from '../src/render/maps/municipalities.js';
import type {MunicipalityPolygonsMaster} from '../src/render/maps/municipality-polygons.js';

const BASE = {
  source: 'jma-risk',
  sources: ['jma-risk'],
  receivedAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T00:00:00.000Z',
};

const LEVEL_NAMES: Record<number, string> = {
  0: '危険度なし',
  2: '注意',
  3: '警戒',
  4: '危険',
  5: '災害切迫',
};

function hazardRisk(over: Partial<HazardRiskEvent> = {}): HazardRiskEvent {
  const maxLevel = over.maxLevel ?? 2;
  return {
    ...BASE,
    kind: 'hazard-risk',
    key: 'hazard-risk:43',
    prefCode: '43',
    prefName: '熊本県',
    maxLevel,
    maxLevelName: LEVEL_NAMES[maxLevel],
    hazards: [
      {
        hazard: 'land',
        hazardName: '土砂災害',
        maxLevel,
        maxLevelName: LEVEL_NAMES[maxLevel],
        meshCount: 100,
        levelCounts: {'2': 100},
        municipalities: [
          {code: '43208', name: '山鹿市', maxLevel, meshCount: 60},
        ],
      },
    ],
    baseTime: '2026-12-09T00:00:00+09:00',
    validTime: '2026-12-09T00:00:00+09:00',
    released: false,
    time: '2026-12-09T00:00:00+09:00',
    sourceUrl: 'https://www.jma.go.jp/bosai/risk/',
    ...over,
  };
}

// ------------------------------------------
// 🌧️ トラッカーの節目判定
// ------------------------------------------
test('危険度分布トラッカー: 新規発生→2〜3の変動は抑止→4への上昇→5への上昇→低下は抑止→全解除', () => {
  const t = new EventStateTracker();
  // 新規発生（危険度2でも通知する）
  assert.deepEqual(t.applyHazardRisk(hazardRisk(), false), {
    type: 'notify',
    change: 'publish',
  });
  // 同程度の続報は送らない
  assert.deepEqual(
    t.applyHazardRisk(
      hazardRisk({updatedAt: '2026-12-09T00:10:00.000Z'}),
      false,
    ),
    {type: 'skip'},
  );
  // 2→3 の上昇は送らない（4未満の変動は抑える）
  assert.deepEqual(
    t.applyHazardRisk(
      hazardRisk({maxLevel: 3, updatedAt: '2026-12-09T00:20:00.000Z'}),
      false,
    ),
    {type: 'skip'},
  );
  // 3→4 の上昇は送る
  assert.deepEqual(
    t.applyHazardRisk(
      hazardRisk({maxLevel: 4, updatedAt: '2026-12-09T00:30:00.000Z'}),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  // 4→5 も送る
  assert.deepEqual(
    t.applyHazardRisk(
      hazardRisk({maxLevel: 5, updatedAt: '2026-12-09T00:40:00.000Z'}),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  // 低下は送らない（4へ戻っても、既に5で通知済みの県では節目にしない）
  assert.deepEqual(
    t.applyHazardRisk(
      hazardRisk({maxLevel: 4, updatedAt: '2026-12-09T00:50:00.000Z'}),
      false,
    ),
    {type: 'skip'},
  );
  // 解除（個別県）は送らず、全解除として1件だけ
  assert.deepEqual(
    t.applyHazardRisk(
      hazardRisk({
        released: true,
        maxLevel: 0,
        updatedAt: '2026-12-09T01:00:00.000Z',
      }),
      false,
    ),
    {type: 'all-released'},
  );
  // 既に空なら解除の再送もしない
  assert.deepEqual(
    t.applyHazardRisk(
      hazardRisk({
        released: true,
        maxLevel: 0,
        updatedAt: '2026-12-09T01:10:00.000Z',
      }),
      false,
    ),
    {type: 'skip'},
  );
});

test('危険度分布トラッカー: 複数県では最後の県の解除でだけ全解除になる', () => {
  const t = new EventStateTracker();
  const oita = (over: Partial<HazardRiskEvent> = {}): HazardRiskEvent =>
    hazardRisk({
      key: 'hazard-risk:44',
      prefCode: '44',
      prefName: '大分県',
      ...over,
    });
  assert.deepEqual(t.applyHazardRisk(hazardRisk(), false), {
    type: 'notify',
    change: 'publish',
  });
  assert.deepEqual(t.applyHazardRisk(oita(), false), {
    type: 'notify',
    change: 'publish',
  });
  assert.equal(t.activeCounts.hazardRisk, 2);
  // 片方の県だけ解除されても全解除にはならない
  assert.deepEqual(
    t.applyHazardRisk(hazardRisk({released: true, maxLevel: 0}), false),
    {type: 'skip'},
  );
  assert.deepEqual(
    t.applyHazardRisk(oita({released: true, maxLevel: 0}), false),
    {type: 'all-released'},
  );
  assert.equal(t.activeCounts.hazardRisk, 0);
});

test('危険度分布トラッカー: 再生分は状態だけを構築し通知しない', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyHazardRisk(hazardRisk(), true), {type: 'skip'});
  assert.deepEqual(t.applyHazardRisk(hazardRisk({maxLevel: 3}), true), {
    type: 'skip',
  });
  // 再生で構築した状態が基準になり、実況の同程度は送らない。
  // 4への上昇は節目として送る
  assert.deepEqual(t.applyHazardRisk(hazardRisk({maxLevel: 3}), false), {
    type: 'skip',
  });
  assert.deepEqual(t.applyHazardRisk(hazardRisk({maxLevel: 4}), false), {
    type: 'notify',
    change: 'change',
  });
  // 再生中の解除で全解除も送らない
  assert.deepEqual(
    t.applyHazardRisk(hazardRisk({released: true, maxLevel: 0}), true),
    {type: 'skip'},
  );
  assert.equal(t.activeCounts.hazardRisk, 0);
});

// ------------------------------------------
// 🌧️ 購読の既定 OFF
// ------------------------------------------
test('危険度分布: 未設定の購読では無効、明示的に有効化すれば有効になる', () => {
  const sub: Subscription = {
    guildId: 'g',
    channelId: 'c',
    minScale: 30,
    notifyKinds: {},
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
  assert.equal(kindEnabled(sub, 'hazard-risk'), false);
  assert.equal(
    kindEnabled({...sub, notifyKinds: {'hazard-risk': true}}, 'hazard-risk'),
    true,
  );
  assert.equal(
    kindEnabled({...sub, notifyKinds: {'hazard-risk': false}}, 'hazard-risk'),
    false,
  );
});

// ------------------------------------------
// 🌧️ Notifier 経由の配送（既定 OFF の効き方）
// ------------------------------------------
function makeNotifier(): {
  notifier: Notifier;
  sent: {channelId: string}[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-hazard-risk-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  // c1: 未設定（危険度分布は既定 OFF） / c2: 明示的に有効化
  store.upsert({guildId: 'g', channelId: 'c1'});
  store.upsert({
    guildId: 'g',
    channelId: 'c2',
    notifyKinds: {'hazard-risk': true},
  });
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

test('Notifier: 危険度分布は既定 OFF のチャンネルに届かず、有効化したチャンネルにだけ節目が届く', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const to = (ch: string) => sent.filter(s => s.channelId === ch).length;
    // 新規発生: c2 にだけ届く
    await notifier.handleEvent(hazardRisk(), {replay: false});
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 1);
    // 2→3 の上昇はどちらにも増えない
    await notifier.handleEvent(
      hazardRisk({maxLevel: 3, updatedAt: '2026-12-09T00:10:00.000Z'}),
      {replay: false},
    );
    assert.equal(to('c2'), 1);
    // 危険度4への上昇
    await notifier.handleEvent(
      hazardRisk({maxLevel: 4, updatedAt: '2026-12-09T00:20:00.000Z'}),
      {replay: false},
    );
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 2);
    // 全解除も c2 にだけ1件
    await notifier.handleEvent(
      hazardRisk({
        released: true,
        maxLevel: 0,
        updatedAt: '2026-12-09T00:30:00.000Z',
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
// 🌧️ Embed
// ------------------------------------------
test('危険度分布 Embed: 県・最大危険度・災害種別ごとの内訳と出典が出る', () => {
  const json = buildHazardRiskEmbed(
    hazardRisk({
      maxLevel: 4,
      hazards: [
        {
          hazard: 'land',
          hazardName: '土砂災害',
          maxLevel: 4,
          maxLevelName: '危険',
          meshCount: 110,
          levelCounts: {'2': 40, '3': 45, '4': 25},
          municipalities: [
            {code: '43208', name: '山鹿市', maxLevel: 4, meshCount: 25},
            {code: '43203', name: '人吉市', maxLevel: 3, meshCount: 45},
          ],
        },
        {
          hazard: 'flood',
          hazardName: '洪水害',
          maxLevel: 3,
          maxLevelName: '警戒',
          meshCount: 85,
          levelCounts: {'2': 50, '3': 35},
          municipalities: [
            {code: '43101', name: '熊本市中央区', maxLevel: 2, meshCount: 50},
          ],
        },
      ],
    }),
  ).toJSON();
  assert.equal(json.title, '危険度分布 熊本県');
  assert.equal(json.color, 0xaa00aa);
  assert.ok(json.footer?.text.includes('気象庁 キキクル（危険度分布）'));
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['最大危険度'], '危険（危険度4）');
  assert.ok(
    fields['土砂災害（2市区町村）']?.includes(
      '最大危険度 危険（危険度4）・危険メッシュ 110件',
    ),
  );
  assert.ok(fields['土砂災害（2市区町村）']?.includes('山鹿市（危険度4）'));
  assert.ok(fields['洪水害（1市区町村）']?.includes('熊本市中央区（危険度2）'));
});

test('危険度分布 Embed: 危険度の色は気象庁の凡例色に対応する', () => {
  assert.equal(hazardRiskColor(2), 0xf2e700);
  assert.equal(hazardRiskColor(3), 0xff2800);
  assert.equal(hazardRiskColor(4), 0xaa00aa);
  assert.equal(hazardRiskColor(5), 0x0c000c);
  assert.equal(hazardRiskColor(0), 0x757575);
});

test('危険度分布 Embed: 全解除は緑のまとめ通知になる', () => {
  const json = buildHazardRiskAllReleasedEmbed().toJSON();
  assert.equal(json.title, '危険度分布（全解除）');
  assert.equal(json.color, 0x43a047);
});

// ------------------------------------------
// 🌧️ 地図
// ------------------------------------------
const MUNICIPALITIES: MunicipalitiesMaster['municipalities'] = {
  '43208': {
    code: '43208',
    name: '山鹿市',
    prefCode: '43',
    prefName: '熊本県',
    lat: 33.02,
    lon: 130.69,
  },
  '43203': {
    code: '43203',
    name: '人吉市',
    prefCode: '43',
    prefName: '熊本県',
    lat: 32.21,
    lon: 130.76,
  },
  '43101': {
    code: '43101',
    name: '熊本市中央区',
    prefCode: '43',
    prefName: '熊本県',
    lat: 32.8,
    lon: 130.71,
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
  '43208': {
    name: '山鹿市',
    pref: '熊本県',
    polygons: square(130.6, 32.95, 0.25),
  },
  '43203': {
    name: '人吉市',
    pref: '熊本県',
    polygons: square(130.65, 32.15, 0.25),
  },
  '43101': {
    name: '熊本市中央区',
    pref: '熊本県',
    polygons: square(130.65, 32.75, 0.15),
  },
};

function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

test('危険度分布地図: 市区町村の寄せは全災害種別を通じた最大危険度になる', () => {
  const e = hazardRisk({
    maxLevel: 4,
    hazards: [
      {
        hazard: 'land',
        hazardName: '土砂災害',
        maxLevel: 4,
        maxLevelName: '危険',
        meshCount: 25,
        levelCounts: {'4': 25},
        municipalities: [
          {code: '43208', name: '山鹿市', maxLevel: 4, meshCount: 25},
        ],
      },
      {
        hazard: 'flood',
        hazardName: '洪水害',
        maxLevel: 3,
        maxLevelName: '警戒',
        meshCount: 35,
        levelCounts: {'3': 35},
        municipalities: [
          {code: '43208', name: '山鹿市', maxLevel: 3, meshCount: 35},
          {code: '43101', name: '熊本市中央区', maxLevel: 2, meshCount: 50},
        ],
      },
    ],
  });
  const merged = mergeHazardRiskMunicipalities(e);
  assert.deepEqual(
    merged.map(m => [m.code, m.maxLevel]),
    [
      ['43208', 4],
      ['43101', 2],
    ],
  );
  const resolved = resolveHazardRiskMunicipalities(e, MUNICIPALITIES);
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].color, '#aa00aa');
});

test('危険度分布地図: 市区町村が解決できれば 1280x720 で描ける', async () => {
  const e = hazardRisk({
    maxLevel: 4,
    hazards: [
      {
        hazard: 'land',
        hazardName: '土砂災害',
        maxLevel: 4,
        maxLevelName: '危険',
        meshCount: 70,
        levelCounts: {'3': 45, '4': 25},
        municipalities: [
          {code: '43208', name: '山鹿市', maxLevel: 4, meshCount: 25},
          {code: '43203', name: '人吉市', maxLevel: 3, meshCount: 45},
        ],
      },
    ],
  });
  const png = await buildHazardRiskMapPng(e, MUNICIPALITIES, MUNI_POLYGONS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

test('危険度分布地図: 市区町村が1件も解決できなければ null（推測で描かない）', async () => {
  const e = hazardRisk({
    hazards: [
      {
        hazard: 'land',
        hazardName: '土砂災害',
        maxLevel: 2,
        maxLevelName: '注意',
        meshCount: 1,
        levelCounts: {'2': 1},
        municipalities: [
          {code: '99999', name: '存在しない市', maxLevel: 2, meshCount: 1},
        ],
      },
    ],
  });
  assert.equal(
    await buildHazardRiskMapPng(e, MUNICIPALITIES, MUNI_POLYGONS),
    null,
  );
  assert.equal(await buildHazardRiskMapPng(e, null, null), null);
});
