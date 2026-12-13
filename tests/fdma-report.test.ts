// ==========================================
// 🧪 災害被害報（消防庁）のテスト
// ==========================================
// 📌 被害報: 災害単位の節目通知（新規災害・被害数値が変わった報）
// と、既定 OFF（KIND_DEFAULTS）の効き方、Embed の要約表示を
// 検証する。基盤の宣言そのものは lightning.test.ts が全種別分を
// 固定している（災害被害報も既定 OFF 側で含む）。
// 📌 イベントの数値は消防庁の実被害報（令和8年8月27日からの
// 大雨・台風第24号、第36報。2026-11-18 公表）の実測値に基づく
// （ハブ側の実フィクスチャと同値）。地図は無いため
// ゴールデンイメージの対象外
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {EventStateTracker, fdmaDamageSignature} from '../src/domain/state.js';
import {
  SubscriptionStore,
  kindEnabled,
  type Subscription,
} from '../src/domain/store.js';
import type {FdmaDamageRow, FdmaReportEvent} from '../src/domain/types.js';
import {
  FDMA_FOOTER,
  buildFdmaReportEmbed,
  fdmaDamageSummary,
  fdmaPrefectureLines,
} from '../src/discord/embeds/fdma-report.js';

const BASE = {
  source: 'fdma',
  sources: ['fdma'],
  receivedAt: '2026-11-18T08:00:00.000Z',
  updatedAt: '2026-11-18T08:00:00.000Z',
};

const EMPTY_FIGURES = {
  deaths: null,
  deathsRelated: null,
  missing: null,
  injuredSerious: null,
  injuredMinor: null,
  injuredTotal: null,
  humanTotal: null,
  housesDestroyed: null,
  housesHalfDestroyed: null,
  housesFloodAbove: null,
  housesFloodBelow: null,
  housesPartial: null,
  housesTotal: null,
} satisfies Omit<FdmaDamageRow, 'name'>;

// 🚒 実被害報（第36報）の合計行（実測値）
const REAL_TOTAL: FdmaDamageRow = {
  name: '合計',
  deaths: 2,
  deathsRelated: null,
  missing: null,
  injuredSerious: null,
  injuredMinor: 54,
  injuredTotal: 54,
  humanTotal: 56,
  housesDestroyed: 9,
  housesHalfDestroyed: 260,
  housesFloodAbove: 888,
  housesFloodBelow: 3378,
  housesPartial: 125,
  housesTotal: 4660,
};

// 🚒 実被害報（第36報）の青森県行（実測値）
const REAL_AOMORI: FdmaDamageRow = {
  name: '青森県',
  deaths: null,
  deathsRelated: null,
  missing: null,
  injuredSerious: null,
  injuredMinor: 1,
  injuredTotal: 1,
  humanTotal: 1,
  housesDestroyed: null,
  housesHalfDestroyed: 30,
  housesFloodAbove: 6,
  housesFloodBelow: 122,
  housesPartial: 2,
  housesTotal: 160,
};

function fdmaReport(over: Partial<FdmaReportEvent> = {}): FdmaReportEvent {
  return {
    ...BASE,
    kind: 'fdma-report',
    key: 'fdma-report:20260827ooame',
    stem: '20260827ooame',
    title:
      '令和8年8月27日からの大雨、令和8年台風第24号及び前線による大雨被害及び消防機関等の対応状況（第36報）',
    titleCore:
      '令和8年8月27日からの大雨、令和8年台風第24号及び前線による大雨被害及び消防機関等の対応状況',
    reportNo: 36,
    publishedAt: '2026-11-18T17:00:00+09:00',
    issuer: '消防庁応急対策室',
    areas: ['青森県', '秋田県', '福島県'],
    damage: {prefectures: [REAL_AOMORI], total: REAL_TOTAL},
    evacuation: {
      note: null,
      prefectures: [
        {
          name: '静岡県',
          emergencyMunicipalities: null,
          emergencyHouseholds: null,
          emergencyPersons: null,
          instructionMunicipalities: 1,
          instructionHouseholds: 3,
          instructionPersons: 7,
        },
      ],
      total: {
        name: '合計',
        emergencyMunicipalities: null,
        emergencyHouseholds: null,
        emergencyPersons: null,
        instructionMunicipalities: 2,
        instructionHouseholds: 6,
        instructionPersons: 18,
      },
    },
    hq: [
      {
        prefecture: '福島県',
        body: '災害対策本部',
        established: {
          text: '9月6日15時55分',
          atIso: '2026-09-06T15:55:00+09:00',
        },
        abolished: {text: '9月7日15時0分', atIso: '2026-09-07T15:00:00+09:00'},
      },
    ],
    time: '2026-11-18T17:00:00+09:00',
    sourceUrl: 'https://www.fdma.go.jp/disaster/info/items/20260827ooame36.pdf',
    ...over,
  };
}

// ------------------------------------------
// 🚒 トラッカーの節目判定
// ------------------------------------------
test('被害報トラッカー: 新規災害→数値の変わらない続報は抑止→数値が変わった報→訂正（同報数の数値変化）も通知', () => {
  const t = new EventStateTracker();
  // 新規災害（初回検知。最初に見た報が第36報でも通知する）
  assert.deepEqual(t.applyFdmaReport(fdmaReport(), false), {
    type: 'notify',
    change: 'publish',
  });
  // 第37報: 被害数値が同じなら抑える
  assert.deepEqual(
    t.applyFdmaReport(
      fdmaReport({
        reportNo: 37,
        publishedAt: '2026-11-19T17:00:00+09:00',
        updatedAt: '2026-11-19T08:00:00.000Z',
      }),
      false,
    ),
    {type: 'skip'},
  );
  // 第38報: 死者が増えたら通知する
  assert.deepEqual(
    t.applyFdmaReport(
      fdmaReport({
        reportNo: 38,
        publishedAt: '2026-11-20T17:00:00+09:00',
        updatedAt: '2026-11-20T08:00:00.000Z',
        damage: {
          prefectures: [REAL_AOMORI],
          total: {...REAL_TOTAL, deaths: 3, humanTotal: 57},
        },
      }),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  // 同じ第38報の訂正（住家被害の数値だけ変化）も通知する
  assert.deepEqual(
    t.applyFdmaReport(
      fdmaReport({
        reportNo: 38,
        publishedAt: '2026-11-20T18:00:00+09:00',
        updatedAt: '2026-11-20T09:00:00.000Z',
        damage: {
          prefectures: [REAL_AOMORI],
          total: {...REAL_TOTAL, deaths: 3, humanTotal: 57, housesTotal: 4700},
        },
      }),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
  assert.equal(t.activeCounts.fdmaReport, 1);
});

test('被害報トラッカー: 避難指示・本部設置だけの変化は抑止し、災害ごとに独立に判定する', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyFdmaReport(fdmaReport(), false), {
    type: 'notify',
    change: 'publish',
  });
  // 避難指示の対象が増えただけの続報は抑える（数値は不変）
  assert.deepEqual(
    t.applyFdmaReport(
      fdmaReport({
        reportNo: 37,
        evacuation: {
          note: '避難指示等は全て解除されました',
          prefectures: [],
          total: null,
        },
        updatedAt: '2026-11-19T08:00:00.000Z',
      }),
      false,
    ),
    {type: 'skip'},
  );
  // 別の災害は独立に新規として通知する
  const other = fdmaReport({
    key: 'fdma-report:20261108aichikentoubujishin',
    stem: '20261108aichikentoubujishin',
  });
  assert.deepEqual(t.applyFdmaReport(other, false), {
    type: 'notify',
    change: 'publish',
  });
  assert.equal(t.activeCounts.fdmaReport, 2);
});

test('被害報トラッカー: 再生分は状態だけを構築し通知しない', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyFdmaReport(fdmaReport(), true), {type: 'skip'});
  // 再生で構築した状態が基準になり、実況の同数値の続報は送らない。
  // 数値が変われば節目として送る
  assert.deepEqual(t.applyFdmaReport(fdmaReport({reportNo: 37}), false), {
    type: 'skip',
  });
  assert.deepEqual(
    t.applyFdmaReport(
      fdmaReport({
        reportNo: 38,
        damage: {
          prefectures: [REAL_AOMORI],
          total: {...REAL_TOTAL, missing: 1},
        },
      }),
      false,
    ),
    {type: 'notify', change: 'change'},
  );
});

test('被害報の署名: null（未報告）と 0（明示のゼロ）は区別され、都道府県行だけの変化では変わらない', () => {
  const base = fdmaDamageSignature(fdmaReport());
  const zeroed = fdmaDamageSignature(
    fdmaReport({
      damage: {prefectures: [REAL_AOMORI], total: {...REAL_TOTAL, missing: 0}},
    }),
  );
  assert.notEqual(base, zeroed);
  const prefOnly = fdmaDamageSignature(
    fdmaReport({
      damage: {
        prefectures: [{...REAL_AOMORI, housesTotal: 161}],
        total: REAL_TOTAL,
      },
    }),
  );
  assert.equal(base, prefOnly);
});

// ------------------------------------------
// 🚒 購読の既定 OFF
// ------------------------------------------
test('被害報: 未設定の購読では無効、明示的に有効化すれば有効になる', () => {
  const sub: Subscription = {
    guildId: 'g',
    channelId: 'c',
    minScale: 30,
    notifyKinds: {},
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
  assert.equal(kindEnabled(sub, 'fdma-report'), false);
  assert.equal(
    kindEnabled({...sub, notifyKinds: {'fdma-report': true}}, 'fdma-report'),
    true,
  );
  assert.equal(
    kindEnabled({...sub, notifyKinds: {'fdma-report': false}}, 'fdma-report'),
    false,
  );
});

// ------------------------------------------
// 🚒 Notifier 経由の配送（既定 OFF の効き方）
// ------------------------------------------
function makeNotifier(): {
  notifier: Notifier;
  sent: {channelId: string}[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-fdma-report-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  // c1: 未設定（被害報は既定 OFF） / c2: 明示的に有効化
  store.upsert({guildId: 'g', channelId: 'c1'});
  store.upsert({
    guildId: 'g',
    channelId: 'c2',
    notifyKinds: {'fdma-report': true},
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

test('Notifier: 被害報は既定 OFF のチャンネルに届かず、有効化したチャンネルにだけ節目が届く', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const to = (ch: string) => sent.filter(s => s.channelId === ch).length;
    // 新規災害: c2 にだけ届く
    await notifier.handleEvent(fdmaReport(), {replay: false});
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 1);
    // 数値の変わらない続報はどちらにも増えない
    await notifier.handleEvent(
      fdmaReport({reportNo: 37, updatedAt: '2026-11-19T08:00:00.000Z'}),
      {replay: false},
    );
    assert.equal(to('c2'), 1);
    // 数値が変わった報は c2 に届く
    await notifier.handleEvent(
      fdmaReport({
        reportNo: 38,
        updatedAt: '2026-11-20T08:00:00.000Z',
        damage: {
          prefectures: [REAL_AOMORI],
          total: {...REAL_TOTAL, deaths: 3, humanTotal: 57},
        },
      }),
      {replay: false},
    );
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 2);
  } finally {
    cleanup();
  }
});

// ------------------------------------------
// 🚒 Embed
// ------------------------------------------
test('被害報 Embed: 標題・報数・合計と都道府県別・避難・本部・PDF リンクが出る', () => {
  const json = buildFdmaReportEmbed(fdmaReport()).toJSON();
  assert.equal(
    json.title,
    '令和8年8月27日からの大雨、令和8年台風第24号及び前線による大雨被害及び消防機関等の対応状況（第36報）',
  );
  assert.equal(json.footer?.text, FDMA_FOOTER);
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['報数'], '第36報');
  assert.equal(fields['発行'], '消防庁応急対策室');
  // 📌 合計は記載のある項目を全て出す（null の災害関連死・行方
  // 不明者・重傷者は出さない）。桁区切りつき
  assert.ok(fields['被害の合計']?.includes('死者 2人'));
  assert.ok(fields['被害の合計']?.includes('負傷者計 54人'));
  assert.ok(fields['被害の合計']?.includes('床下浸水 3,378棟'));
  assert.ok(fields['被害の合計']?.includes('住家被害計 4,660棟'));
  assert.ok(!fields['被害の合計']?.includes('行方不明者'));
  // 📌 都道府県別は主要項目の要約
  assert.ok(fields['都道府県別の被害（1都府県）']?.includes('青森県:'));
  assert.ok(
    fields['都道府県別の被害（1都府県）']?.includes('住家被害計 160棟'),
  );
  // 📌 避難指示等の状況は合計行の2群で出す
  assert.ok(
    fields['避難指示等の状況']?.includes('避難指示: 2市区町村・6世帯・18人'),
  );
  // 📌 本部の設置・廃止は出典表記のまま
  assert.ok(
    fields['災害対策本部等の設置状況（1件）']?.includes(
      '福島県: 災害対策本部（9月6日15時55分 設置、9月7日15時0分 廃止）',
    ),
  );
  // 📌 原文 PDF へのリンク
  assert.ok(
    fields['出典']?.includes(
      'https://www.fdma.go.jp/disaster/info/items/20260827ooame36.pdf',
    ),
  );
});

test('被害報 Embed: 数値の記載が無い報では合計が未報告の明示になり、空の項目は出ない', () => {
  const json = buildFdmaReportEmbed(
    fdmaReport({
      damage: {prefectures: [], total: {name: '合計', ...EMPTY_FIGURES}},
      evacuation: {note: null, prefectures: [], total: null},
      hq: [],
      issuer: null,
    }),
  ).toJSON();
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['被害の合計'], '被害数値の記載はありません（未報告）');
  assert.equal(fields['都道府県別の被害（0都府県）'], undefined);
  assert.equal(fields['避難指示等の状況'], undefined);
  assert.equal(fields['災害対策本部等の設置状況（0件）'], undefined);
  assert.equal(fields['発行'], undefined);
});

test('被害報 Embed: 避難の全て解除の注記と、都道府県別の上限・残件数が出る', () => {
  const prefs: FdmaDamageRow[] = Array.from({length: 10}, (_, i) => ({
    name: `第${i + 1}県`,
    ...EMPTY_FIGURES,
    deaths: 10 - i,
    humanTotal: 10 - i,
  }));
  const json = buildFdmaReportEmbed(
    fdmaReport({
      damage: {prefectures: prefs, total: REAL_TOTAL},
      evacuation: {
        note: '避難指示等は全て解除されました',
        prefectures: [],
        total: null,
      },
    }),
  ).toJSON();
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['避難指示等の状況'], '避難指示等は全て解除されました');
  const lines = (fields['都道府県別の被害（10都府県）'] ?? '').split('\n');
  // 📌 人的被害計の降順で8件＋ほか2件
  assert.equal(lines.length, 9);
  assert.ok(lines[0].startsWith('第1県:'));
  assert.equal(lines[8], 'ほか 2 都府県');
});

test('被害報の要約: 記載のある項目だけが並び、0 は明示される', () => {
  assert.equal(
    fdmaDamageSummary(REAL_AOMORI),
    '軽傷者 1人・負傷者計 1人・人的被害計 1人・半壊 30棟・床上浸水 6棟・床下浸水 122棟・一部破損 2棟・住家被害計 160棟',
  );
  assert.deepEqual(fdmaPrefectureLines(fdmaReport()), [
    '青森県: 負傷者計 1人・住家被害計 160棟',
  ]);
});
