// ==========================================
// 🧪 海上警報・海上予報のテスト
// ==========================================
// 📌 海上警報: 系列（系統＋官署）単位のスナップショット比較で
// 節目（新規発表・種別の新規追加（格上げを含む）・全解除）
// だけを通すトラッカーと、種別名でまとめる Embed、海域
// ポリゴンの地図を検証する。
// 📌 海上予報: 定時の発表ごとに通知する（トラッカーを通さ
// ない）。予報海域と有効な海上警報を出す Embed と地図を
// 検証する。
// 📌 両種別とも既定 OFF（KIND_DEFAULTS）で、明示的に有効化
// したチャンネルだけに届く。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {loadImage} from '@napi-rs/canvas';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {
  EventStateTracker,
  marineWarningSeriesKey,
  marineWarningSnapshot,
} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {
  MarineForecastEvent,
  MarineWarningEvent,
} from '../src/domain/types.js';
import {
  groupMarineWarnings,
  marineAreaRanks,
  marineWarningRank,
} from '../src/domain/marine.js';
import {
  buildMarineWarningEmbed,
  marineWarningLines,
} from '../src/discord/embeds/marine-warning.js';
import {buildMarineForecastEmbed} from '../src/discord/embeds/marine-forecast.js';
import {
  marineAreaRegions,
  type MarineAreasMaster,
} from '../src/render/maps/marine-areas.js';
import {
  buildMarineForecastMapPng,
  buildMarineWarningMapPng,
} from '../src/render/maps/marine-map.js';

const BASE = {
  source: 'jma-xml',
  sources: ['jma-xml'],
  receivedAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
};

// 🚢 地方海上警報（長崎）の形。実フィクスチャ
// VPCU51 実電文をハブの変換器で変換した形）と同形
function marineWarning(
  over: Partial<MarineWarningEvent> = {},
): MarineWarningEvent {
  return {
    ...BASE,
    kind: 'marine-warning',
    key: 'marine-warning:VPCU51:長崎地方気象台:2026-12-03T05:35:00+09:00',
    category: 'local',
    office: '長崎地方気象台',
    title: '長崎海上気象',
    areas: ['長崎西海上', '済州島西海上'],
    warnings: [
      {name: '海上風警報', code: '20', areas: ['長崎西海上']},
      {name: '海上濃霧警報', code: '11', areas: ['済州島西海上', '長崎西海上']},
    ],
    reportDatetime: '2026-12-03T05:35:00+09:00',
    time: '2026-12-03T05:35:00+09:00',
    validUntil: '2026-12-04T03:00:00+09:00',
    headline:
      '海上風警報（長崎西海上）、海上濃霧警報（済州島西海上、長崎西海上）',
    text: '',
    ...over,
  };
}

function marineForecast(
  over: Partial<MarineForecastEvent> = {},
): MarineForecastEvent {
  return {
    ...BASE,
    kind: 'marine-forecast',
    key: 'marine-forecast:VPCY51:長崎地方気象台:2026-12-03T07:00:00+09:00',
    office: '長崎地方気象台',
    title: '長崎海上気象',
    areas: ['済州島西海上', '長崎西海上', '女島南西海上', '九州西方海上'],
    warnings: [
      {name: '海上濃霧警報', code: '11', areas: ['済州島西海上']},
      {name: '海上風警報', code: '20', areas: ['長崎西海上']},
    ],
    reportDatetime: '2026-12-03T07:00:00+09:00',
    time: '2026-12-03T07:00:00+09:00',
    targetDateTime: '2026-12-03T07:00:00+09:00',
    validUntil: null,
    headline: '長崎海上気象',
    text: '',
    ...over,
  };
}

// ------------------------------------------
// 🚢 共有ヘルパー
// ------------------------------------------
test('海上警報の段階: 暴風系 > 強風 > 風・その他の現象', () => {
  assert.equal(marineWarningRank('海上暴風警報'), 3);
  assert.equal(marineWarningRank('海上暴風雪警報'), 3);
  assert.equal(marineWarningRank('海上強風警報'), 2);
  assert.equal(marineWarningRank('海上風警報'), 1);
  assert.equal(marineWarningRank('海上濃霧警報'), 1);
  assert.equal(marineWarningRank('海上着氷警報'), 1);
});

test('海上警報のグルーピング: 種別名ごとに文書順で海域を統合する', () => {
  const groups = groupMarineWarnings([
    {name: '海上濃霧警報', code: '11', areas: ['A']},
    {name: '海上風警報', code: '20', areas: ['B']},
    {name: '海上濃霧警報', code: '11', areas: ['B', 'A']},
  ]);
  assert.deepEqual(groups, [
    {name: '海上濃霧警報', areas: ['A', 'B']},
    {name: '海上風警報', areas: ['B']},
  ]);
  // 📍 海域ごとの最大段階
  const ranks = marineAreaRanks([
    {name: '海上風警報', code: '20', areas: ['A']},
    {name: '海上強風警報', code: '21', areas: ['A', 'B']},
  ]);
  assert.equal(ranks.get('A'), 2);
  assert.equal(ranks.get('B'), 2);
});

test('海上警報の系列キーとスナップショット', () => {
  const e = marineWarning();
  assert.equal(marineWarningSeriesKey(e), 'local\n長崎地方気象台');
  const snap = marineWarningSnapshot(e);
  assert.deepEqual([...(snap.get('長崎西海上') ?? [])].sort(), [
    '海上濃霧警報',
    '海上風警報',
  ]);
  assert.deepEqual([...(snap.get('済州島西海上') ?? [])], ['海上濃霧警報']);
});

// ------------------------------------------
// 🚢 海上警報トラッカー（節目判定）
// ------------------------------------------
test('海上警報トラッカー: 初回は通知し、同内容の続報は抑える', () => {
  const t = new EventStateTracker();
  assert.equal(t.applyMarineWarning(marineWarning(), false).type, 'notify');
  assert.equal(t.applyMarineWarning(marineWarning(), false).type, 'skip');
  assert.equal(t.activeCounts.marineWarning, 1);
});

test('海上警報トラッカー: 再生分は状態だけ構築し、継続中の警報は再通知しない', () => {
  const t = new EventStateTracker();
  assert.equal(t.applyMarineWarning(marineWarning(), true).type, 'skip');
  assert.equal(t.applyMarineWarning(marineWarning(), false).type, 'skip');
});

test('海上警報トラッカー: 海域の新規発表と種別の新規追加（格上げを含む）は通す', () => {
  const t = new EventStateTracker();
  t.applyMarineWarning(marineWarning(), false);
  // 📌 新しい海域（九州西方海上）に警報が出た
  const newArea = marineWarning({
    areas: ['長崎西海上', '済州島西海上', '九州西方海上'],
    warnings: [
      {name: '海上風警報', code: '20', areas: ['長崎西海上', '九州西方海上']},
      {name: '海上濃霧警報', code: '11', areas: ['済州島西海上', '長崎西海上']},
    ],
  });
  assert.equal(t.applyMarineWarning(newArea, false).type, 'notify');
  // 📌 格上げ: 長崎西海上の海上風警報が海上強風警報へ（新しい
  // 種別名の追加として現れる）
  const upgraded = marineWarning({
    areas: ['長崎西海上', '済州島西海上', '九州西方海上'],
    warnings: [
      {name: '海上強風警報', code: '21', areas: ['長崎西海上']},
      {name: '海上風警報', code: '20', areas: ['九州西方海上']},
      {name: '海上濃霧警報', code: '11', areas: ['済州島西海上', '長崎西海上']},
    ],
  });
  const d = t.applyMarineWarning(upgraded, false);
  assert.equal(d.type, 'notify');
  assert.equal(d.type === 'notify' && d.change, 'change');
});

test('海上警報トラッカー: 個別の解除と格下げは抑える', () => {
  const t = new EventStateTracker();
  t.applyMarineWarning(
    marineWarning({
      warnings: [
        {name: '海上強風警報', code: '21', areas: ['長崎西海上']},
        {name: '海上濃霧警報', code: '11', areas: ['済州島西海上']},
      ],
    }),
    false,
  );
  // 📌 格下げ（強風が消えて風だけが残る）と個別海域の解除
  const shrunk = marineWarning({
    areas: ['長崎西海上'],
    warnings: [{name: '海上風警報', code: '20', areas: ['長崎西海上']}],
  });
  assert.equal(t.applyMarineWarning(shrunk, false).type, 'skip');
});

test('海上警報トラッカー: 風の枠の差し替えは格上げだけを通す', () => {
  const t = new EventStateTracker();
  // 📌 海上風警報だけの状態から、海上強風警報への差し替え
  // （風が消えて強風が入る）も格上げとして通す
  t.applyMarineWarning(
    marineWarning({
      warnings: [{name: '海上風警報', code: '20', areas: ['長崎西海上']}],
    }),
    false,
  );
  const upgraded = marineWarning({
    warnings: [{name: '海上強風警報', code: '21', areas: ['長崎西海上']}],
  });
  assert.equal(t.applyMarineWarning(upgraded, false).type, 'notify');
  // 📌 風以外の現象（着氷）の新規追加は、暴風の発表中でも
  // 独立した発表として通す
  const withIcing = marineWarning({
    warnings: [
      {name: '海上強風警報', code: '21', areas: ['長崎西海上']},
      {name: '海上着氷警報', code: '10', areas: ['長崎西海上']},
    ],
  });
  assert.equal(t.applyMarineWarning(withIcing, false).type, 'notify');
});

test('海上警報トラッカー: 全解除は締めとして1件だけ通し、再発表は新規になる', () => {
  const t = new EventStateTracker();
  t.applyMarineWarning(marineWarning(), false);
  const cleared = marineWarning({
    areas: [],
    warnings: [],
    headline: '長崎海上気象',
  });
  const d = t.applyMarineWarning(cleared, false);
  assert.equal(d.type, 'notify');
  assert.equal(d.type === 'notify' && d.change, 'change');
  assert.equal(t.activeCounts.marineWarning, 0);
  // 📌 続けて届く全解除は通さない
  assert.equal(t.applyMarineWarning(cleared, false).type, 'skip');
  // 📌 再発表は新規の系列として通す
  const again = t.applyMarineWarning(marineWarning(), false);
  assert.equal(again.type, 'notify');
  assert.equal(again.type === 'notify' && again.change, 'publish');
});

test('海上警報トラッカー: 発表を見ていない系列の全解除と、系列の独立性', () => {
  const t = new EventStateTracker();
  // 📌 初見が全解除（警報0件）なら通さない
  assert.equal(
    t.applyMarineWarning(marineWarning({areas: [], warnings: []}), false).type,
    'skip',
  );
  // 📌 全般（気象庁本庁）と地方（長崎）は別系列
  t.applyMarineWarning(marineWarning(), false);
  const general = marineWarning({
    category: 'general',
    office: '気象庁本庁',
    title: '全般海上警報',
    areas: ['日本海'],
    warnings: [{name: '海上強風警報', code: '21', areas: ['日本海']}],
  });
  assert.equal(t.applyMarineWarning(general, false).type, 'notify');
  assert.equal(t.activeCounts.marineWarning, 2);
});

// ------------------------------------------
// 🚢 Embed
// ------------------------------------------
test('海上警報 Embed: 種別名ごとに海域をまとめ、有効期限を出す', () => {
  const embed = buildMarineWarningEmbed(marineWarning()).toJSON();
  assert.equal(embed.title, '海上警報 長崎海上気象');
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['発表官署'], '長崎地方気象台');
  assert.equal(
    fields['発表中の海上警報'],
    '海上風警報: 長崎西海上\n海上濃霧警報: 済州島西海上、長崎西海上',
  );
  assert.ok(fields['有効期限']);
  assert.deepEqual(marineWarningLines(marineWarning()), [
    '海上風警報: 長崎西海上',
    '海上濃霧警報: 済州島西海上、長崎西海上',
  ]);
});

test('海上警報 Embed: 警報0件は全解除の形になる', () => {
  const embed = buildMarineWarningEmbed(
    marineWarning({areas: [], warnings: []}),
  ).toJSON();
  assert.equal(
    embed.description,
    '発表されていた海上警報は全て解除されました。',
  );
});

test('海上予報 Embed: 予報海域と有効な海上警報を出し、警報が無ければその旨を出す', () => {
  const embed = buildMarineForecastEmbed(marineForecast()).toJSON();
  assert.equal(embed.title, '海上予報 長崎海上気象');
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(
    fields['予報海域'],
    '済州島西海上、長崎西海上、女島南西海上、九州西方海上',
  );
  assert.equal(
    fields['有効な海上警報'],
    '海上濃霧警報: 済州島西海上\n海上風警報: 長崎西海上',
  );
  const none = buildMarineForecastEmbed(
    marineForecast({warnings: []}),
  ).toJSON();
  const noneFields = Object.fromEntries(
    (none.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(noneFields['有効な海上警報'], '海上警報なし');
});

// ------------------------------------------
// 🚢 地図
// ------------------------------------------
// 📌 合成マスター（描画部品の検証用。ゴールデンの固定には
// 実マスター抜粋を使う）
function square(lon: number, lat: number, d: number): [number, number][][][] {
  return [
    [
      [
        [lon, lat],
        [lon + d, lat],
        [lon + d, lat + d],
        [lon, lat + d],
        [lon, lat],
      ],
    ],
  ];
}

const SYNTH_MASTER: MarineAreasMaster = {
  areas: {
    '7410': {name: '長崎西海上', polygons: square(128.5, 32.0, 1.5)},
    '7400': {name: '済州島西海上', polygons: square(125.0, 32.5, 1.5)},
    '7420': {name: '女島南西海上', polygons: square(128.0, 30.5, 1.0)},
    '7430': {name: '九州西方海上', polygons: square(129.0, 30.0, 1.5)},
    '9999': {name: '壊れた海域', polygons: []},
  },
};

test('海上マスターの変換: 海域名キーへ写し、形の不正な海域は落とす', () => {
  const regions = marineAreaRegions(SYNTH_MASTER);
  assert.ok(regions);
  assert.deepEqual(Object.keys(regions).sort(), [
    '九州西方海上',
    '女島南西海上',
    '済州島西海上',
    '長崎西海上',
  ]);
  assert.equal(marineAreaRegions(null), null);
  assert.equal(marineAreaRegions({areas: {}}), null);
});

test('海上警報の地図: 解決できた海域を塗って 1280×720 で描く', async () => {
  const regions = marineAreaRegions(SYNTH_MASTER);
  const png = await buildMarineWarningMapPng(marineWarning(), regions);
  assert.ok(png);
  const img = await loadImage(png);
  assert.equal(img.width, 1280);
  assert.equal(img.height, 720);
});

test('海上警報の地図: 海域を1件も解決できなければ null', async () => {
  const regions = marineAreaRegions(SYNTH_MASTER);
  const general = marineWarning({
    category: 'general',
    office: '気象庁本庁',
    title: '全般海上警報',
    areas: ['日本海', '黄海'],
    warnings: [{name: '海上強風警報', code: '21', areas: ['日本海', '黄海']}],
  });
  assert.equal(await buildMarineWarningMapPng(general, regions), null);
  assert.equal(await buildMarineWarningMapPng(marineWarning(), null), null);
});

test('海上予報の地図: 予報海域を塗って描く', async () => {
  const regions = marineAreaRegions(SYNTH_MASTER);
  const png = await buildMarineForecastMapPng(marineForecast(), regions);
  assert.ok(png);
  const img = await loadImage(png);
  assert.equal(img.width, 1280);
  assert.equal(img.height, 720);
});

// ------------------------------------------
// 🚢 Notifier 経由の配送（既定 OFF）
// ------------------------------------------
function makeNotifier(): {
  notifier: Notifier;
  sent: {channelId: string}[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-marine-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  // c1: 未設定（海上系は既定 OFF） / c2: 海上警報だけ有効化 /
  // c3: 海上予報だけ有効化
  store.upsert({guildId: 'g', channelId: 'c1'});
  store.upsert({
    guildId: 'g',
    channelId: 'c2',
    notifyKinds: {'marine-warning': true},
  });
  store.upsert({
    guildId: 'g',
    channelId: 'c3',
    notifyKinds: {'marine-forecast': true},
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

test('Notifier: 海上警報は既定 OFF に届かず、有効化したチャンネルにだけ節目が届く', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const to = (ch: string) => sent.filter(s => s.channelId === ch).length;
    // 初回: c2 にだけ届く（c3 は海上予報だけ有効）
    await notifier.handleEvent(marineWarning(), {replay: false});
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 1);
    assert.equal(to('c3'), 0);
    // 同内容の続報は増えない
    await notifier.handleEvent(
      marineWarning({
        key: 'marine-warning:VPCU51:長崎地方気象台:2026-12-03T08:35:00+09:00',
        updatedAt: '2026-12-03T01:00:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(to('c2'), 1);
    // 全解除は締めとして届く
    await notifier.handleEvent(
      marineWarning({
        key: 'marine-warning:VPCU51:長崎地方気象台:2026-12-03T11:35:00+09:00',
        areas: [],
        warnings: [],
        updatedAt: '2026-12-03T03:00:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(to('c2'), 2);
  } finally {
    cleanup();
  }
});

test('Notifier: 海上予報は発表ごとに届き、既定 OFF には届かない', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const to = (ch: string) => sent.filter(s => s.channelId === ch).length;
    await notifier.handleEvent(marineForecast(), {replay: false});
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 0);
    assert.equal(to('c3'), 1);
    // 次の定時発表（別イベント）も届く（トラッカーで寄せない）
    await notifier.handleEvent(
      marineForecast({
        key: 'marine-forecast:VPCY51:長崎地方気象台:2026-12-03T17:00:00+09:00',
        reportDatetime: '2026-12-03T17:00:00+09:00',
        updatedAt: '2026-12-03T09:00:00.000Z',
      }),
      {replay: false},
    );
    assert.equal(to('c3'), 2);
    // 再生分は届かない
    await notifier.handleEvent(
      marineForecast({
        key: 'marine-forecast:VPCY51:長崎地方気象台:2026-12-04T07:00:00+09:00',
      }),
      {replay: true},
    );
    assert.equal(to('c3'), 2);
  } finally {
    cleanup();
  }
});
