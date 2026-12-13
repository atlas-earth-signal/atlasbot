// ==========================================
// 🧪 交通量異常のテスト
// ==========================================
// 📌 交通量異常: 観測点・方向ごとの有効集合型で、ハブ側の
// 発火条件（平常比0.4以下が2スロット継続）そのものが節目
// であるため、トラッカーは発火と解消だけを通す。表示は
// 「交通量の異常な落ち込み」の事実に留め、原因を断定しない
// 文言の規律と、交通量API（参考値）の帰属表示を検証する。
// 📌 既定 OFF（KIND_DEFAULTS）で、明示的に有効化した
// チャンネルだけに届く。同時発火は状態単位の集約バッチで
// 1件にまとまる。
// 📌 観測点の素性（3310920: 座標・平常交通量 77.5台・
// ベースライン母数）と発火シナリオの値（第2スロット 観測
// 30台・平常比 0.387 / 第3スロット 観測 16台・平常比
// 0.206）は、ハブ側で実測した観測点とハブの変換
// テスト（atlas tests/traffic-anomaly-hub.
// test.ts）が固定する実シナリオと同値。ゴールデン画像も
// この実シナリオから作る（tests/golden/README.md）。
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {Notifier, type ChannelSender} from '../src/discord/notify.js';
import {EventStateTracker} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import type {MasterCache, MasterData} from '../src/domain/master.js';
import {municipalityNameAt} from '../src/render/maps/municipality-polygons.js';
import {MapService} from '../src/render/maps/service.js';
import type {TrafficAnomalyEvent} from '../src/domain/types.js';
import {
  buildTrafficAnomalyBatchEmbed,
  buildTrafficAnomalyEmbed,
  trafficAnomalyBatchLine,
  trafficAnomalyLayerLabel,
  trafficPointLabel,
  trafficAnomalyRoadTypeLabel,
  trafficRatioLabel,
  trafficStreakLabel,
  trafficVolumeLabel,
} from '../src/discord/embeds/traffic-anomaly.js';
import {
  trafficAnomalyColor,
  trafficAnomalyDirectionLabel,
} from '../src/domain/presentation/traffic-anomaly.js';
import {
  buildTrafficAnomalyMapPng,
  trafficAnomalyGaugeSpec,
  trafficAnomalyPanelItems,
} from '../src/render/maps/traffic-anomaly-map.js';
import {sampleTrafficAnomalyEvent} from '../src/discord/samples.js';

const BASE = {
  source: 'xroad',
  sources: ['xroad'],
  receivedAt: '2026-12-03T04:35:00.000Z',
  updatedAt: '2026-12-03T04:35:00.000Z',
};

const SOURCE_URL =
  'https://api.jartic-open-traffic.org/geoserver?service=WFS&version=2.0.0&request=GetFeature&typeNames=t_travospublic_measure_5m&srsName=EPSG%3A4326&outputFormat=application%2Fjson&exceptions=application%2Fjson&cql_filter=%E9%81%93%E8%B7%AF%E7%A8%AE%E5%88%A5%3D%273%27+AND+%E6%99%82%E9%96%93%E3%82%B3%E3%83%BC%E3%83%89%3D202612031335+AND+%E5%B8%B8%E6%99%82%E8%A6%B3%E6%B8%AC%E7%82%B9%E3%82%B3%E3%83%BC%E3%83%89%3D3310920';

// 🚗 観測点 3310920（上り）。素性と値は実シナリオと同値。
// 既定は発火の第3スロット（観測 16台・平常比 0.206）
function anomaly(over: Partial<TrafficAnomalyEvent> = {}): TrafficAnomalyEvent {
  return {
    ...BASE,
    kind: 'traffic-anomaly',
    key: 'traffic-anomaly:3310920:up:202612031325',
    pointId: '3310920',
    direction: 'up',
    roadName: null,
    municipality: null,
    lat: 35.74888073,
    lon: 139.6969986,
    layer: 'counter',
    roadType: '3',
    observedVolume: 16,
    typicalVolume: 77.5,
    ratio: 0.206,
    baselineSamples: 25,
    baselineDays: 3,
    streakStartAt: '2026-12-03T13:25:00+09:00',
    streakSlots: 3,
    observedAt: '2026-12-03T13:35:00+09:00',
    released: false,
    time: '2026-12-03T13:35:00+09:00',
    sourceUrl: SOURCE_URL,
    ...over,
  };
}

// 🚗 発火の第2スロット（発火した瞬間。観測 30台・平常比 0.387）
const firing = (over: Partial<TrafficAnomalyEvent> = {}): TrafficAnomalyEvent =>
  anomaly({
    observedVolume: 30,
    ratio: 0.387,
    streakSlots: 2,
    observedAt: '2026-12-03T13:30:00+09:00',
    time: '2026-12-03T13:30:00+09:00',
    ...over,
  });

// 🚗 解消（発火していた観測点・方向が発火しなくなった）
const released = (
  over: Partial<TrafficAnomalyEvent> = {},
): TrafficAnomalyEvent => anomaly({released: true, ...over});

const NOTIFY_PUBLISH = {type: 'notify', change: 'publish'} as const;
const NOTIFY_CHANGE = {type: 'notify', change: 'change'} as const;
const SKIP = {type: 'skip'} as const;

// ------------------------------------------
// 🚗 トラッカー（発火と解消だけが節目）
// ------------------------------------------
test('トラッカー traffic-anomaly: 初回の発火だけを通し、継続中の更新は抑える', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTrafficAnomaly(firing(), false), NOTIFY_PUBLISH);
  assert.deepEqual(s.applyTrafficAnomaly(anomaly(), false), SKIP);
  assert.equal(s.activeCounts.trafficAnomaly, 1);
});

test('トラッカー traffic-anomaly: 解消は発火を見ていた観測点・方向についてだけ1回通す', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTrafficAnomaly(released(), false), SKIP);
  assert.deepEqual(s.applyTrafficAnomaly(firing(), false), NOTIFY_PUBLISH);
  assert.deepEqual(s.applyTrafficAnomaly(released(), false), NOTIFY_CHANGE);
  assert.deepEqual(s.applyTrafficAnomaly(released(), false), SKIP);
  assert.equal(s.activeCounts.trafficAnomaly, 0);
  // 📌 解消の後は新しい発火として再び通る
  assert.deepEqual(s.applyTrafficAnomaly(firing(), false), NOTIFY_PUBLISH);
});

test('トラッカー traffic-anomaly: 観測点と方向ごとに独立して判定する', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTrafficAnomaly(firing(), false), NOTIFY_PUBLISH);
  assert.deepEqual(
    s.applyTrafficAnomaly(
      firing({
        direction: 'down',
        key: 'traffic-anomaly:3310920:down:202612031325',
      }),
      false,
    ),
    NOTIFY_PUBLISH,
  );
  assert.deepEqual(
    s.applyTrafficAnomaly(
      firing({
        pointId: '3310921',
        key: 'traffic-anomaly:3310921:up:202612031325',
      }),
      false,
    ),
    NOTIFY_PUBLISH,
  );
  assert.equal(s.activeCounts.trafficAnomaly, 3);
  assert.deepEqual(
    s.applyTrafficAnomaly(
      released({
        direction: 'down',
        key: 'traffic-anomaly:3310920:down:202612031325',
      }),
      false,
    ),
    NOTIFY_CHANGE,
  );
  assert.equal(s.activeCounts.trafficAnomaly, 2);
});

test('トラッカー traffic-anomaly: 再生分は状態だけを構築し、継続中の発火を再通知しない', () => {
  const s = new EventStateTracker();
  assert.deepEqual(s.applyTrafficAnomaly(firing(), true), SKIP);
  assert.deepEqual(s.applyTrafficAnomaly(anomaly(), false), SKIP);
  assert.equal(s.activeCounts.trafficAnomaly, 1);
  // 📌 再生で発火を見ているため、実時間の解消は締めとして通る
  assert.deepEqual(s.applyTrafficAnomaly(released(), false), NOTIFY_CHANGE);
});

// ------------------------------------------
// 🚗 Embed
// ------------------------------------------
test('交通量異常 Embed: 発火は観測点・方向・平常比・観測/平常交通量・継続・座標を出す', () => {
  const embed = buildTrafficAnomalyEmbed(anomaly()).toJSON();
  assert.equal(embed.title, '交通量の異常な落ち込み 観測点 3310920 上り');
  assert.equal(embed.color, 0xef6c00);
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['観測点'], '3310920（常設トラカン）');
  assert.equal(fields['方向'], '上り');
  assert.equal(fields['道路種別'], '一般国道');
  assert.equal(fields['平常比'], '平常の21%');
  assert.equal(fields['観測交通量'], '16台/5分');
  assert.equal(fields['平常交通量'], '77.5台/5分');
  assert.equal(fields['継続'], '2026/12/03 13:25から15分継続（5分単位で3回）');
  assert.equal(fields['観測時刻'], '2026/12/03 13:35');
  assert.equal(fields['観測点座標'], '35.74888, 139.69700');
  assert.equal(fields['平常値の母数'], '3日分・25件');
  assert.ok(fields['出典'].includes('api.jartic-open-traffic.org'));
  // 📌 路線名・市町村は null の間は項目を出さない
  assert.ok(!('路線名' in fields));
  assert.ok(!('所在地' in fields));
  assert.equal(
    embed.footer?.text,
    '出典: 交通量API（国土交通省）機能による交通量（参考値）｜ATLAS 編集電文',
  );
});

test('交通量異常 Embed: 文言の規律（原因を断定せず、参考値であることを示す）', () => {
  for (const e of [anomaly(), released(), firing()]) {
    const json = JSON.stringify(buildTrafficAnomalyEmbed(e).toJSON());
    // 📌 原因の断定にあたる語を Embed のどこにも置かない
    assert.ok(!json.includes('事故'), json);
    assert.ok(!json.includes('通行止め'), json);
    // 📌 帰属表示（参考値）は常に出る
    assert.ok(json.includes('交通量（参考値）'), json);
  }
  const firingJson = buildTrafficAnomalyEmbed(anomaly()).toJSON();
  assert.ok(firingJson.description?.includes('特定できません'));
});

test('交通量異常 Embed: 解消は解消形のタイトルと緑になる', () => {
  const embed = buildTrafficAnomalyEmbed(released()).toJSON();
  assert.equal(embed.title, '交通量異常 解消 観測点 3310920 上り');
  assert.equal(embed.color, 0x43a047);
  assert.equal(embed.description, '交通量の異常な落ち込みは解消しました。');
});

test('交通量異常 Embed: 路線名・市町村があれば観測点の表示と項目に併記する', () => {
  const e = anomaly({roadName: '国道17号', municipality: 'さいたま市'});
  const embed = buildTrafficAnomalyEmbed(e).toJSON();
  assert.equal(
    embed.title,
    '交通量の異常な落ち込み 国道17号 観測点 3310920（さいたま市） 上り',
  );
  const fields = Object.fromEntries(
    (embed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['路線名'], '国道17号');
  assert.equal(fields['所在地'], 'さいたま市');
});

test('交通量異常 Embed の部品: 方向・レイヤ・道路種別・平常比・交通量・継続・観測点', () => {
  assert.equal(trafficAnomalyDirectionLabel('up'), '上り');
  assert.equal(trafficAnomalyDirectionLabel('down'), '下り');
  assert.equal(trafficAnomalyLayerLabel('counter'), '常設トラカン');
  assert.equal(trafficAnomalyLayerLabel('cctv'), 'カメラ観測');
  assert.equal(trafficAnomalyRoadTypeLabel('3'), '一般国道');
  // 📌 未知コードは内部文字列のため出さない
  assert.equal(trafficAnomalyRoadTypeLabel('9'), '');
  assert.equal(trafficRatioLabel(0.387), '平常の39%');
  assert.equal(trafficRatioLabel(0.206), '平常の21%');
  assert.equal(trafficVolumeLabel(16), '16台/5分');
  assert.equal(trafficVolumeLabel(77.5), '77.5台/5分');
  assert.equal(
    trafficStreakLabel(anomaly()),
    '2026/12/03 13:25から15分継続（5分単位で3回）',
  );
  assert.equal(trafficPointLabel(anomaly()), '観測点 3310920');
  assert.equal(trafficAnomalyColor(anomaly()), 0xef6c00);
  assert.equal(trafficAnomalyColor(released()), 0x43a047);
});

test('交通量異常の集約 Embed: 複数観測点を1件にまとめ、上限を超えた分は「ほかN件」にする', () => {
  const two = buildTrafficAnomalyBatchEmbed([
    anomaly(),
    anomaly({
      pointId: '3310921',
      key: 'traffic-anomaly:3310921:up:202612031325',
      direction: 'down',
    }),
  ]).toJSON();
  assert.equal(two.title, '交通量の異常な落ち込み（2件）');
  assert.equal(two.color, 0xef6c00);
  const field = (two.fields ?? [])[0];
  assert.equal(field.name, '落ち込み中の観測点');
  assert.ok(field.value.includes('観測点 3310920 上り 平常の21%'));
  assert.ok(field.value.includes('観測点 3310921 下り 平常の21%'));
  assert.equal(
    two.footer?.text,
    '出典: 交通量API（国土交通省）機能による交通量（参考値）｜ATLAS 編集電文',
  );

  const many = Array.from({length: 17}, (_, i) =>
    anomaly({
      pointId: `3311${String(i).padStart(3, '0')}`,
      key: `traffic-anomaly:x${i}`,
    }),
  );
  const batch = buildTrafficAnomalyBatchEmbed(many).toJSON();
  const lines = (batch.fields ?? [])[0].value.split('\n');
  assert.equal(lines.length, 16);
  assert.equal(lines[15], 'ほか2件');

  const rel = buildTrafficAnomalyBatchEmbed([
    released(),
    released({
      pointId: '3310921',
      key: 'traffic-anomaly:3310921:up:202612031325',
    }),
  ]).toJSON();
  assert.equal(rel.title, '交通量異常 解消（2件）');
  assert.equal(rel.color, 0x43a047);
  assert.equal((rel.fields ?? [])[0].name, '解消した観測点');
  assert.equal(
    trafficAnomalyBatchLine(anomaly()),
    '観測点 3310920 上り 平常の21%（観測 16台/5分 / 平常 77.5台/5分）',
  );
});

// ------------------------------------------
// 🚗 地図（観測点マーカー＋平常比ゲージ）
// ------------------------------------------
test('交通量ゲージ: 平常値が境界になり、観測値が現在値になる', () => {
  const spec = trafficAnomalyGaugeSpec(anomaly());
  assert.ok(spec);
  assert.equal(spec.min, 0);
  assert.equal(spec.max, 77.5 * 1.25);
  assert.equal(spec.baseColor, '#ef6c00');
  assert.deepEqual(
    spec.boundaries.map(b => b.value),
    [77.5],
  );
  assert.equal(spec.boundaries[0].label, '平常 77.5台');
  assert.equal(spec.boundaries[0].color, '#43a047');
  assert.equal(spec.current, 16);
  assert.equal(spec.currentLabel, '現在 16台');
});

test('交通量ゲージ: 平常値が引けない・観測値が非有限ならゲージを出さない', () => {
  assert.equal(trafficAnomalyGaugeSpec(anomaly({typicalVolume: 0})), null);
  assert.equal(
    trafficAnomalyGaugeSpec(anomaly({typicalVolume: Number.NaN})),
    null,
  );
  assert.equal(
    trafficAnomalyGaugeSpec(anomaly({observedVolume: Number.NaN})),
    null,
  );
});

function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

test('交通量異常マップ: 座標のある観測点は 1280×720 の PNG を返し、パネルにゲージが入る', async () => {
  const items = trafficAnomalyPanelItems(anomaly());
  assert.equal(items[0].values[0], '異常な落ち込み');
  assert.ok(items.some(i => i.kind === 'gauge'));
  const png = await buildTrafficAnomalyMapPng(anomaly());
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

test('交通量異常マップ: 座標が引けない観測点は地図を付けず、平常値が無い場合は文字のパネルに倒す', async () => {
  assert.equal(
    await buildTrafficAnomalyMapPng(
      anomaly({lat: Number.NaN, lon: Number.NaN}),
    ),
    null,
  );
  assert.equal(
    await buildTrafficAnomalyMapPng(anomaly({lat: 0, lon: 0})),
    null,
  );
  const items = trafficAnomalyPanelItems(anomaly({typicalVolume: 0}));
  assert.ok(!items.some(i => i.kind === 'gauge'));
  assert.ok(items.some(i => i.label === '観測交通量'));
});

test('交通量異常マップ: 所在地は市区町村ポリゴンから逆引きして併記する', async () => {
  // 📌 実マスター（municipality-polygons）の板橋区ポリゴンの
  // 形だけを使った最小フィクスチャではなく、実ポリゴンの抜粋は
  // ゴールデン側（tests/golden）で固定する。ここでは逆引きの
  // 規則（内外判定・引けない場合は通常表示）だけを固定する
  const square = (lon0: number, lat0: number): [number, number][][][] => [
    [
      [
        [lon0, lat0],
        [lon0 + 0.1, lat0],
        [lon0 + 0.1, lat0 + 0.1],
        [lon0, lat0 + 0.1],
        [lon0, lat0],
      ],
    ],
  ];
  const polygons = {
    '13119': {name: '板橋区', pref: '東京都', polygons: square(139.65, 35.7)},
    '13117': {name: '北区', pref: '東京都', polygons: square(139.7, 35.75)},
  };
  // 📌 観測点 3310920 の実座標は板橋区のポリゴン内（実マスター
  // でも確認済み）
  assert.equal(
    municipalityNameAt(polygons, 35.74888073, 139.6969986),
    '板橋区',
  );
  assert.equal(municipalityNameAt(polygons, 35.0, 139.0), null);
  assert.equal(municipalityNameAt(null, 35.74888073, 139.6969986), null);
  // 📌 パネル: ペイロードに所在地が無くても逆引き結果が注記に
  // 出る。ペイロードの値がある場合はそちらが正
  const items = trafficAnomalyPanelItems(anomaly(), '板橋区');
  assert.equal(items.find(i => i.label === '観測点')?.note, '板橋区');
  const payloadFirst = trafficAnomalyPanelItems(
    anomaly({municipality: 'さいたま市'}),
    '板橋区',
  );
  assert.equal(
    payloadFirst.find(i => i.label === '観測点')?.note,
    'さいたま市',
  );
  // 📌 ビルダーにポリゴンを渡せば PNG が返り、渡さなければ
  // （方向の注記）になる
  const png = await buildTrafficAnomalyMapPng(anomaly(), {}, polygons);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

test('MapService: 交通量異常イベントに traffic-anomaly-map.png を付ける', async () => {
  const cache = {get: async () => null} as unknown as MasterCache;
  const startup: MasterData = {
    index: [],
    stations: [],
    stationPrefs: {},
    loadedAt: null,
  };
  const service = new MapService(cache, () => startup);
  const att = await service.generate(anomaly());
  assert.equal(att?.name, 'traffic-anomaly-map.png');
  assert.ok(att && att.data.length > 0);
});

test('サンプル: /test 用サンプルは実観測点の素性で Embed が組める', () => {
  const e = sampleTrafficAnomalyEvent();
  assert.equal(e.pointId, '3310920');
  assert.equal(e.lat, 35.74888073);
  assert.equal(e.lon, 139.6969986);
  assert.equal(e.typicalVolume, 77.5);
  const embed = buildTrafficAnomalyEmbed(e).toJSON();
  assert.equal(embed.title, '交通量の異常な落ち込み 観測点 3310920 上り');
});

// ------------------------------------------
// 🚗 Notifier 経由の配送（既定 OFF＋集約バッチ）
// ------------------------------------------
function makeNotifier(): {
  notifier: Notifier;
  sent: {channelId: string; title: string | undefined}[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-traffic-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  // c1: 未設定（交通量異常は既定 OFF） / c2: 交通量異常を有効化
  store.upsert({guildId: 'g', channelId: 'c1'});
  store.upsert({
    guildId: 'g',
    channelId: 'c2',
    notifyKinds: {'traffic-anomaly': true},
  });
  const sent: {channelId: string; title: string | undefined}[] = [];
  const sender: ChannelSender = {
    send: async (channelId, message) => {
      sent.push({channelId, title: message.embed.toJSON().title});
      return 'm1';
    },
    edit: async channelId => {
      sent.push({channelId, title: undefined});
    },
  };
  return {
    notifier: new Notifier(store, sender),
    sent,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('Notifier: 交通量異常は既定 OFF に届かず、有効化したチャンネルにだけ発火・解消が届く', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    const to = (ch: string) => sent.filter(s => s.channelId === ch).length;
    let seq = 0;
    const next = (e: TrafficAnomalyEvent) => {
      seq += 1;
      return {...e, updatedAt: `2026-12-03T04:4${seq}:00.000Z`};
    };
    // 発火はバッチの窓が閉じるまで送られず、フラッシュで届く
    await notifier.handleEvent(next(firing()), {replay: false});
    assert.equal(to('c2'), 0);
    await notifier.flushTrafficAnomalyBatches();
    assert.equal(to('c1'), 0);
    assert.equal(to('c2'), 1);
    // 継続中の更新は増えない
    await notifier.handleEvent(next(anomaly()), {replay: false});
    await notifier.flushTrafficAnomalyBatches();
    assert.equal(to('c2'), 1);
    // 解消が届く
    await notifier.handleEvent(next(released()), {replay: false});
    await notifier.flushTrafficAnomalyBatches();
    assert.equal(to('c2'), 2);
    // 発火を見ていない解消は届かない
    await notifier.handleEvent(next(released()), {replay: false});
    await notifier.flushTrafficAnomalyBatches();
    assert.equal(to('c2'), 2);
    // 再生分は届かない（状態だけが構築される）
    await notifier.handleEvent(next(firing()), {replay: true});
    await notifier.flushTrafficAnomalyBatches();
    assert.equal(to('c2'), 2);
  } finally {
    cleanup();
  }
});

test('Notifier: 同じ窓の複数観測点の発火は集約 Embed 1件にまとまる', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(firing(), {replay: false});
    await notifier.handleEvent(
      firing({
        pointId: '3310921',
        key: 'traffic-anomaly:3310921:up:202612031325',
        updatedAt: '2026-12-03T04:36:00.000Z',
      }),
      {replay: false},
    );
    await notifier.flushTrafficAnomalyBatches();
    const c2 = sent.filter(s => s.channelId === 'c2');
    assert.equal(c2.length, 1);
    assert.equal(c2[0].title, '交通量の異常な落ち込み（2件）');
  } finally {
    cleanup();
  }
});
