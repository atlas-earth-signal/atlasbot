// ==========================================
// 🧪 潮位観測情報のテスト
// ==========================================
// 📌 潮位観測情報: 観測点ごとの最新値型（参照データ）で、
// 基準潮位との位置づけ（standardState）の遷移だけを通す
// トラッカー、状態を中心にした Embed、観測点マーカー＋
// 基準潮位ゲージのレポート形式マップを検証する。
// 📌 既定 OFF（KIND_DEFAULTS）で、明示的に有効化した
// チャンネルだけに届く。
// 📌 観測点の素性（函館: コード・名称・座標・基準潮位・
// 住所）はハブの実フィクスチャ（atlas の
// tide 変換テストが使う 2026-12-02 の函館の実観測値）と
// 同値。ただし、実フィクスチャはすべて基準未満（below）で、
// 基準を超過した実イベントはまだ存在しないため、超過状態の
// 潮位は同観測点の素性に整合する値（基準潮位との大小関係が
// standardState と一致する値）で構成する。ゴールデン画像は
// 実イベントが得られるまで作らない。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {EventStateTracker, tideStandardRank} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {MasterCache, MasterData} from '../src/domain/master.js';
import {MapService} from '../src/render/maps/service.js';
import type {TideEvent} from '../src/domain/types.js';
import {
  buildTideEmbed,
  signedCm,
  tideStandardLine,
} from '../src/discord/embeds/tide.js';
import {tideColor, tideStateLabel} from '../src/domain/presentation/tide.js';
import {
  buildTideMapPng,
  tideGaugeSpec,
  tidePanelItems,
} from '../src/render/maps/tide-map.js';

const BASE = {
  source: 'jma-tide',
  sources: ['jma-tide'],
  receivedAt: '2026-12-02T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
};

// 🌊 函館（気象庁）。素性はハブの実フィクスチャと同値。
// 既定は基準未満（below）の日常状態
function tide(over: Partial<TideEvent> = {}): TideEvent {
  return {
    ...BASE,
    kind: 'tide',
    key: 'tide:102331',
    stationCode: '102331',
    stationName: '函館',
    operatorType: 'jma',
    operatorName: '気象庁',
    address: '北海道 函館市 海岸町',
    lat: 41.78167,
    lon: 140.72472,
    cityCode: '0120200',
    cityName: '函館市',
    warningAreaCode: '01701200',
    standardLevel4Cm: 130,
    standardLevel5Cm: 180,
    standardState: 'below',
    observedAt: '2026-12-02T07:00:00+09:00',
    levelCm: 100,
    astroCm: 83,
    departureCm: 17,
    maxLevelCm: 118,
    maxDepartureCm: 21,
    time: '2026-12-02T07:00:00+09:00',
    sourceUrl:
      'https://www.jma.go.jp/bosai/tidelevel/data/tide/tide_obs_20261202_102331.json',
    ...over,
  };
}

// 🌊 警報級（基準 130cm）を超過した状態
const above4 = (over: Partial<TideEvent> = {}): TideEvent =>
  tide({
    standardState: 'above-level4',
    levelCm: 145,
    departureCm: 62,
    maxLevelCm: 145,
    maxDepartureCm: 62,
    ...over,
  });

// 🌊 特別警報級（基準 180cm）を超過した状態
const above5 = (over: Partial<TideEvent> = {}): TideEvent =>
  tide({
    standardState: 'above-level5',
    levelCm: 195,
    departureCm: 112,
    maxLevelCm: 195,
    maxDepartureCm: 112,
    ...over,
  });

const NOTIFY_PUBLISH = {type: 'notify', change: 'publish'} as const;
const NOTIFY_CHANGE = {type: 'notify', change: 'change'} as const;
const SKIP = {type: 'skip'} as const;

// ------------------------------------------
// 🌊 基準段階
// ------------------------------------------
test('tideStandardRank: 位置づけの順序は特別警報級 > 警報級 > 基準未満・基準なし', () => {
  assert.equal(tideStandardRank('above-level5'), 2);
  assert.equal(tideStandardRank('above-level4'), 1);
  assert.equal(tideStandardRank('below'), 0);
  assert.equal(tideStandardRank('unknown'), 0);
});

// ------------------------------------------
// 🌊 トラッカー（standardState の遷移だけが節目）
// ------------------------------------------
test('トラッカー tide: 基準未満のままの更新（通常の満干潮）は通知しない', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTide(tide(), false), SKIP);
  assert.deepEqual(s.applyTide(tide({levelCm: 118}), false), SKIP);
  assert.equal(s.activeCounts.tide, 0);
});

test('トラッカー tide: 警報級への初回の超過だけを通し、同段階の更新は抑える', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTide(tide(), false), SKIP);
  assert.deepEqual(s.applyTide(above4(), false), NOTIFY_PUBLISH);
  assert.deepEqual(s.applyTide(above4({levelCm: 160}), false), SKIP);
  assert.equal(s.activeCounts.tide, 1);
});

test('トラッカー tide: 警報級→特別警報級への格上げを通し、格下げは抑える', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTide(above4(), false), NOTIFY_PUBLISH);
  assert.deepEqual(s.applyTide(above5(), false), NOTIFY_CHANGE);
  assert.deepEqual(s.applyTide(above4(), false), SKIP);
  assert.equal(s.activeCounts.tide, 1);
});

test('トラッカー tide: 超過からの回復は1回だけ通知し、その後の基準未満は抑える', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTide(above5(), false), NOTIFY_PUBLISH);
  assert.deepEqual(s.applyTide(tide(), false), NOTIFY_CHANGE);
  assert.deepEqual(s.applyTide(tide({levelCm: 90}), false), SKIP);
  assert.equal(s.activeCounts.tide, 0);
});

test('トラッカー tide: 基準なし（unknown）への遷移は回復として通知せず、記録だけ更新する', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTide(above4(), false), NOTIFY_PUBLISH);
  assert.deepEqual(s.applyTide(tide({standardState: 'unknown'}), false), SKIP);
  // 📌 記録が基準なし側へ戻っているため、次の超過は初回として通る
  assert.deepEqual(s.applyTide(above4(), false), NOTIFY_PUBLISH);
});

test('トラッカー tide: 初見が超過状態なら初回として通し、初見が基準未満なら通さない', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTide(above4(), false), NOTIFY_PUBLISH);
  const s2 = new EventStateTracker();
  assert.deepEqual(s2.applyTide(tide(), false), SKIP);
});

test('トラッカー tide: 観測点ごとに独立して判定する', () => {
  const s = new EventStateTracker();
  const other = (over: Partial<TideEvent> = {}): TideEvent =>
    tide({
      key: 'tide:102332',
      stationCode: '102332',
      stationName: '江差',
      ...over,
    });
  assert.deepEqual(s.applyTide(above4(), false), NOTIFY_PUBLISH);
  assert.deepEqual(s.applyTide(other(), false), SKIP);
  assert.deepEqual(
    s.applyTide(other({standardState: 'above-level4', levelCm: 150}), false),
    NOTIFY_PUBLISH,
  );
  assert.equal(s.activeCounts.tide, 2);
  assert.deepEqual(s.applyTide(tide(), false), NOTIFY_CHANGE);
  assert.equal(s.activeCounts.tide, 1);
});

test('トラッカー tide: 再生分は状態だけを構築し、継続中の超過を再通知しない', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTide(above4(), true), SKIP);
  assert.deepEqual(s.applyTide(above4({levelCm: 160}), false), SKIP);
  assert.equal(s.activeCounts.tide, 1);
});

// ------------------------------------------
// 🌊 Embed
// ------------------------------------------
test('潮位 Embed: 警報級の超過は観測点・状態・潮位・偏差・基準潮位を出す', () => {
  const embed = buildTideEmbed(above4(), 'publish').toJSON();
  assert.equal(embed.title, '潮位観測情報 函館（警報級の基準を超過）');
  assert.equal(embed.color, 0xd32f2f);
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['観測点'], '函館');
  // 📌 住所に市区町村名が含まれる場合は所在地を重ねない
  assert.equal(fields['所在地'], undefined);
  assert.equal(fields['運営主体'], '気象庁');
  assert.equal(fields['状態'], '警報級の基準潮位を超過');
  assert.equal(fields['現在潮位'], '145cm');
  assert.equal(fields['潮位偏差'], '+62cm');
  assert.equal(fields['天文潮位'], '83cm');
  assert.equal(fields['本日の最大潮位'], '145cm');
  assert.equal(fields['本日の最大偏差'], '+62cm');
  assert.equal(fields['観測時刻'], '2026/12/02 07:00');
  assert.equal(fields['基準潮位'], '警報級 130cm / 特別警報級 180cm');
  assert.equal(fields['観測点所在地'], '北海道 函館市 海岸町');
  assert.equal(embed.footer?.text, '出典: 気象庁 潮位観測情報｜ATLAS 編集電文');
  assert.equal(embed.description, undefined);
});

test('潮位 Embed: 特別警報級は紫で、回復は回復形のタイトルと説明文になる', () => {
  const l5 = buildTideEmbed(above5(), 'change').toJSON();
  assert.equal(l5.title, '潮位観測情報 函館（特別警報級の基準を超過）');
  assert.equal(l5.color, 0x8e24aa);
  const back = buildTideEmbed(tide(), 'change').toJSON();
  assert.equal(back.title, '潮位観測情報 函館（基準潮位未満に回復）');
  assert.equal(back.color, 0x78909c);
  assert.equal(back.description, '観測潮位は基準潮位未満に戻りました。');
  const fields = Object.fromEntries(
    (back.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['状態'], '基準潮位未満');
});

test('潮位 Embed: 特別警報級の基準が無い区域は警報級だけを示し、両方無い区域は基準潮位の項目を出さない', () => {
  const l4only = buildTideEmbed(above4({standardLevel5Cm: null})).toJSON();
  const f1 = Object.fromEntries(
    (l4only.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(f1['基準潮位'], '警報級 130cm');
  const none = buildTideEmbed(
    tide({
      standardLevel4Cm: null,
      standardLevel5Cm: null,
      standardState: 'unknown',
    }),
  ).toJSON();
  const names = (none.fields ?? []).map(f => f.name);
  assert.ok(!names.includes('基準潮位'));
});

test('潮位 Embed の部品: 状態名・色・符号つき偏差・基準行', () => {
  assert.equal(tideStateLabel('above-level5'), '特別警報級の基準潮位を超過');
  assert.equal(tideStateLabel('above-level4'), '警報級の基準潮位を超過');
  assert.equal(tideStateLabel('below'), '基準潮位未満');
  assert.equal(tideStateLabel('unknown'), '基準潮位なし');
  assert.equal(tideColor(tide({standardState: 'unknown'})), 0x42a5f5);
  assert.equal(signedCm(62), '+62cm');
  assert.equal(signedCm(-10), '-10cm');
  assert.equal(signedCm(0), '0cm');
  assert.equal(tideStandardLine(tide()), '警報級 130cm / 特別警報級 180cm');
  assert.equal(
    tideStandardLine(tide({standardLevel4Cm: null, standardLevel5Cm: null})),
    '',
  );
});

// ------------------------------------------
// 🌊 地図（観測点マーカー＋基準潮位ゲージ）
// ------------------------------------------
test('潮位ゲージ: 基準潮位が階段になり、現在値がスケールへ入る', () => {
  const spec = tideGaugeSpec(above4());
  assert.ok(spec);
  assert.deepEqual(
    spec.boundaries.map(b => b.value),
    [130, 180],
  );
  assert.deepEqual(
    spec.boundaries.map(b => b.label),
    ['警報級 130cm', '特別警報級 180cm'],
  );
  assert.equal(spec.current, 145);
  assert.equal(spec.currentLabel, '現在 145cm');
  assert.ok(spec.min < 130 && spec.max > 180);
});

test('潮位ゲージ: 同値の基準は1つの境界へ寄せ、基準が無い区域はゲージを出さない', () => {
  const merged = tideGaugeSpec(
    tide({standardLevel4Cm: 150, standardLevel5Cm: 150, levelCm: 160}),
  );
  assert.ok(merged);
  assert.equal(merged.boundaries.length, 1);
  assert.equal(merged.boundaries[0].label, '警報級・特別警報級 150cm');
  assert.equal(merged.boundaries[0].color, '#8e24aa');
  assert.equal(
    tideGaugeSpec(tide({standardLevel4Cm: null, standardLevel5Cm: null})),
    null,
  );
  assert.equal(tideGaugeSpec(tide({levelCm: Number.NaN})), null);
});

function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

test('潮位マップ: 座標のある観測点は 1280×720 の PNG を返し、パネルにゲージが入る', async () => {
  const items = tidePanelItems(above4());
  assert.equal(items[0].values[0], '警報級の基準潮位を超過');
  assert.ok(items.some(i => i.kind === 'gauge'));
  const png = await buildTideMapPng(above4());
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

test('潮位マップ: 座標が引けない観測点は地図を付けず、基準なしの区域は文字のパネルに倒す', async () => {
  assert.equal(
    await buildTideMapPng(tide({lat: Number.NaN, lon: Number.NaN})),
    null,
  );
  assert.equal(await buildTideMapPng(tide({lat: 0, lon: 0})), null);
  const items = tidePanelItems(
    tide({
      standardLevel4Cm: null,
      standardLevel5Cm: null,
      standardState: 'unknown',
    }),
  );
  assert.ok(!items.some(i => i.kind === 'gauge'));
  assert.ok(items.some(i => i.label === '現在潮位'));
});

test('MapService: 潮位イベントに tide-map.png を付ける', async () => {
  const cache = {get: async () => null} as unknown as MasterCache;
  const startup: MasterData = {
    index: [],
    stations: [],
    stationPrefs: {},
    loadedAt: null,
  };
  const service = new MapService(cache, () => startup);
  const att = await service.generate(above4());
  assert.equal(att?.name, 'tide-map.png');
  assert.ok(att && att.data.length > 0);
});

// ------------------------------------------
// 🌊 Notifier 経由の配送（既定 OFF）
// ------------------------------------------
function makeNotifier(): {
  notifier: Notifier;
  sent: {channelId: string}[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-tide-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  // c1: 未設定（潮位観測情報は既定 OFF） / c2: 潮位観測情報を有効化
  store.upsert({guildId: 'g', channelId: 'c1'});
  store.upsert({guildId: 'g', channelId: 'c2', notifyKinds: {tide: true}});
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

test('Notifier: 潮位は既定 OFF に届かず、有効化したチャンネルにだけ超過・格上げ・回復が届く', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const to = (ch: string) => sent.filter(s => s.channelId === ch).length;
    let seq = 0;
    const next = (e: TideEvent) => {
      seq += 1;
      return {...e, updatedAt: `2026-12-02T00:0${seq}:00.000Z`};
    };
    // 基準未満の日常更新は届かない
    await notifier.handleEvent(next(tide()), {replay: false});
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 0);
    // 警報級への超過が届く（既定 OFF の c1 には届かない）
    await notifier.handleEvent(next(above4()), {replay: false});
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 1);
    // 同段階の更新は増えない
    await notifier.handleEvent(next(above4({levelCm: 160})), {replay: false});
    assert.equal(to('c2'), 1);
    // 特別警報級への格上げが届く
    await notifier.handleEvent(next(above5()), {replay: false});
    assert.equal(to('c2'), 2);
    // 回復が届く
    await notifier.handleEvent(next(tide()), {replay: false});
    assert.equal(to('c2'), 3);
    // 再生分は届かない
    await notifier.handleEvent(next(above4()), {replay: true});
    assert.equal(to('c2'), 3);
  } finally {
    cleanup();
  }
});
