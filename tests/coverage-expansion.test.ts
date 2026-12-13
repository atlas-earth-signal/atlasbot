// ==========================================
// 🧪 カバレッジ拡張（21種別・長周期地震動・津波観測値）のテスト
// ==========================================
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {
  EVENT_KINDS,
  NOTIFIABLE_KINDS,
  isNotifiableEvent,
} from '../src/domain/types.js';
import type {
  PowerOutageEvent,
  QuakeAdvisoryEvent,
  RoadClosureEvent,
  TelecomOutageEvent,
  WeatherInfoEvent,
} from '../src/domain/types.js';
import {
  buildQuakeAdvisoryEmbed,
  quakeAdvisoryColor,
} from '../src/discord/embeds/quake-advisory.js';
import {buildWeatherInfoEmbed} from '../src/discord/embeds/weather-info.js';
import {
  buildPowerOutageEmbed,
  powerOutageMunicipalityLines,
} from '../src/discord/embeds/power-outage.js';
import {
  buildTelecomOutageEmbed,
  telecomOutageAreaLines,
  TELECOM_OUTAGE_AREA_LIMIT,
} from '../src/discord/embeds/telecom-outage.js';
import {
  telecomOutageColor,
  telecomOutageStatusLabel,
} from '../src/domain/presentation/telecom-outage.js';
import {
  buildRoadClosureEmbed,
  buildRoadClosureBatchEmbed,
  roadClosureBatchLine,
  roadClosureCategoryLabel,
  roadClosureColor,
  roadClosureGroupLabel,
  ROAD_CLOSURE_BATCH_MAX_LINES,
} from '../src/discord/embeds/road-closure.js';
import {buildEewEmbed, areaScaleLine} from '../src/discord/embeds/eew.js';
import {buildQuakeEmbed} from '../src/discord/embeds/quake.js';
import {
  buildTsunamiEmbed,
  tsunamiObservationLines,
} from '../src/discord/embeds/tsunami.js';
import {lgClassLabel, lgRangeLabel} from '../src/discord/embeds/lg.js';
import {
  buildNotificationEmbed,
  Notifier,
  powerOutageShouldNotify,
  telecomOutageShouldNotify,
  type ChannelSender,
} from '../src/discord/notify.js';
import {SubscriptionStore} from '../src/domain/store.js';
import {subscribableKinds, KIND_LABELS} from '../src/discord/commands.js';
import type {EewEvent, QuakeEvent, TsunamiEvent} from '../src/domain/types.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};

test('種別列挙: 28種別が EVENT_KINDS / NOTIFIABLE / 購読に揃う', () => {
  assert.equal(EVENT_KINDS.length, 28);
  assert.equal(NOTIFIABLE_KINDS.length, 28);
  assert.equal(subscribableKinds().length, 28);
  for (const kind of [
    'quake-advisory',
    'weather-info',
    'power-outage',
    'telecom-outage',
    'road-closure',
  ] as const) {
    assert.ok(EVENT_KINDS.includes(kind), kind);
    assert.ok(subscribableKinds().includes(kind), kind);
    assert.ok(KIND_LABELS[kind], kind);
    assert.ok(isNotifiableEvent({...BASE, kind, key: 'k'}), kind);
  }
});

function advisory(over: Partial<QuakeAdvisoryEvent> = {}): QuakeAdvisoryEvent {
  return {
    ...BASE,
    kind: 'quake-advisory',
    key: 'qa1',
    category: 'nankai-temporary',
    keyword: '巨大地震注意',
    office: '気象庁',
    title: '南海トラフ地震臨時情報（巨大地震注意）',
    headline: '見出し',
    text: '本文',
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026-11-28T07:00:00+09:00',
    ...over,
  } as QuakeAdvisoryEvent;
}

test('quake-advisory Embed: 系統・キーワード・色', () => {
  const json = buildQuakeAdvisoryEmbed(advisory()).toJSON();
  assert.equal(json.title, '南海トラフ地震臨時情報（巨大地震注意）');
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['種別'], '南海トラフ地震臨時情報');
  assert.equal(fields['キーワード'], '**巨大地震注意**');
  assert.equal(
    quakeAdvisoryColor(advisory({keyword: '巨大地震警戒'})),
    0xd32f2f,
  );
  assert.equal(
    quakeAdvisoryColor(
      advisory({keyword: null, category: 'nankai-commentary'}),
    ),
    0x42a5f5,
  );
});

function weatherInfo(over: Partial<WeatherInfoEvent> = {}): WeatherInfoEvent {
  return {
    ...BASE,
    kind: 'weather-info',
    key: 'wi1',
    office: '前橋地方気象台',
    title: '大雨に関する気象情報',
    category: '大雨',
    areas: ['群馬県'],
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026-11-28T07:00:00+09:00',
    headline: '見出し',
    text: '本文',
    ...over,
  } as WeatherInfoEvent;
}

test('weather-info Embed: 分類・対象地域', () => {
  const json = buildWeatherInfoEmbed(weatherInfo()).toJSON();
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['分類'], '大雨');
  assert.equal(fields['対象地域'], '群馬県');
});

function outage(over: Partial<PowerOutageEvent> = {}): PowerOutageEvent {
  return {
    ...BASE,
    kind: 'power-outage',
    key: 'po1',
    utilityId: 'tepco-pg',
    utilityName: '東京電力パワーグリッド',
    prefCode: '10',
    prefName: '群馬県',
    status: 'ongoing',
    municipalities: [
      {
        name: '高崎市',
        households: 1200,
        householdsLabel: '約1,200軒',
        lessThan: false,
      },
      {
        name: '前橋市',
        households: 300,
        householdsLabel: '約300軒',
        lessThan: false,
      },
    ],
    totalHouseholds: 1500,
    totalHouseholdsLabel: '約1,500軒',
    reportedAt: '2026-11-28T07:00:00+09:00',
    time: '2026-11-28T07:00:00+09:00',
    sourceUrl: 'https://example.com/outage',
    transition: 'occurred',
    ...over,
  } as PowerOutageEvent;
}

test('power-outage Embed: 合計・市区町村・復旧', () => {
  const json = buildPowerOutageEmbed(outage()).toJSON();
  assert.equal(json.title, '停電情報 群馬県');
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['停電戸数（合計）'], '約1,500軒');
  assert.deepEqual(powerOutageMunicipalityLines(outage()), [
    '高崎市: 約1,200軒',
    '前橋市: 約300軒',
  ]);
  const recovered = buildPowerOutageEmbed(
    outage({status: 'recovered', transition: 'recovered'}),
  ).toJSON();
  assert.equal(recovered.title, '停電復旧 群馬県');
  assert.equal(recovered.description, '県内の停電は復旧しました。');
});

test('power-outage 通知方針: occurred/grew/recovered は通知、shrank/changed は抑制', () => {
  assert.equal(powerOutageShouldNotify(outage({transition: 'occurred'})), true);
  assert.equal(powerOutageShouldNotify(outage({transition: 'grew'})), true);
  assert.equal(
    powerOutageShouldNotify(
      outage({transition: 'recovered', status: 'recovered'}),
    ),
    true,
  );
  assert.equal(powerOutageShouldNotify(outage({transition: 'shrank'})), false);
  assert.equal(powerOutageShouldNotify(outage({transition: 'changed'})), false);
  assert.equal(powerOutageShouldNotify(outage({transition: undefined})), true);
});

test('Notifier: power-outage の shrank は送らず grew は送る', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-coverage-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const sent: string[] = [];
    const sender: ChannelSender = {
      send: async channelId => {
        sent.push(channelId);
        return 'm1';
      },
      edit: async () => {},
    };
    const notifier = new Notifier(store, sender);
    await notifier.handleEvent(outage({transition: 'shrank'}), {replay: false});
    assert.equal(sent.length, 0);
    await notifier.handleEvent(
      outage({transition: 'grew', updatedAt: '2026-11-28T00:01:00.000Z'}),
      {replay: false},
    );
    assert.equal(sent.length, 1);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

function telecom(over: Partial<TelecomOutageEvent> = {}): TelecomOutageEvent {
  return {
    ...BASE,
    kind: 'telecom-outage',
    key: 'to1',
    carrier: 'docomo',
    carrierName: 'NTTドコモ',
    status: 'degraded',
    areas: [
      {name: '東京都', status: 'down'},
      {name: '神奈川県', status: 'degraded'},
    ],
    startedAt: '2026-11-28T08:30:00+09:00',
    endedAt: null,
    detail: '一部のエリアで通信サービスがご利用しづらい状況が発生しています。',
    reportedAt: null,
    time: '2026-11-28T08:30:00+09:00',
    sourceUrl: 'https://www.docomo.ne.jp/info/status/',
    ...over,
  } as TelecomOutageEvent;
}

test('telecom-outage Embed: 事業者・状態ラベル・エリア別状態・概要・出典', () => {
  const json = buildTelecomOutageEmbed(telecom()).toJSON();
  assert.equal(json.title, '通信障害情報 NTTドコモ');
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['事業者'], 'NTTドコモ');
  assert.equal(fields['状態'], '利用しづらい');
  assert.deepEqual(telecomOutageAreaLines(telecom()), [
    '東京都（利用不可）',
    '神奈川県（利用しづらい）',
  ]);
  assert.ok(fields['影響エリア（2件）'].includes('東京都（利用不可）'));
  assert.ok(fields['概要'].includes('ご利用しづらい状況'));
  assert.equal(fields['発生時刻'], '2026/11/28 08:30');
  assert.ok(
    !('出典時点' in fields),
    'reportedAt が null の docomo では出典時点を出さない',
  );
  assert.ok(fields['出典'].includes('https://www.docomo.ne.jp/info/status/'));
  assert.equal(
    json.footer?.text,
    '出典: NTTドコモ 通信障害情報｜ATLAS 編集電文',
  );
  // 📌 ハブの英語状態値をそのまま出さない
  assert.ok(!JSON.stringify(json).includes('degraded'));
});

test('telecom-outage Embed: 復旧（最終内容・復旧時刻・掲載時刻つき）', () => {
  const json = buildTelecomOutageEmbed(
    telecom({
      carrier: 'rakuten',
      carrierName: '楽天モバイル',
      status: 'recovered',
      areas: [{name: '東京都の一部'}, {name: '神奈川県の一部'}],
      endedAt: '2026-11-28T10:15:00+09:00',
      reportedAt: '2026-11-28T10:20:00+09:00',
    }),
  ).toJSON();
  assert.equal(json.title, '通信障害復旧 楽天モバイル');
  assert.equal(json.description, '通信障害は復旧しました。');
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['状態'], '復旧');
  assert.equal(fields['復旧時刻'], '2026/11/28 10:15');
  assert.equal(fields['出典時点'], '2026/11/28 10:20');
  assert.deepEqual(
    telecomOutageAreaLines(telecom({areas: [{name: '東京都の一部'}]})),
    ['東京都の一部'],
  );
});

test('telecom-outage 色の正典: down は赤、degraded は橙、recovered は緑', () => {
  assert.equal(telecomOutageColor(telecom({status: 'down'})), 0xd32f2f);
  assert.equal(telecomOutageColor(telecom({status: 'degraded'})), 0xef6c00);
  assert.equal(telecomOutageColor(telecom({status: 'recovered'})), 0x43a047);
  assert.equal(telecomOutageStatusLabel('down'), '利用不可');
  assert.equal(telecomOutageStatusLabel('degraded'), '利用しづらい');
  assert.equal(telecomOutageStatusLabel('recovered'), '復旧');
});

test('telecom-outage Embed: エリアは上限で打ち切り、ほかN件を出す', () => {
  const areas = Array.from({length: TELECOM_OUTAGE_AREA_LIMIT + 2}, (_, i) => ({
    name: `エリア${i + 1}`,
  }));
  const json = buildTelecomOutageEmbed(telecom({areas})).toJSON();
  const field = (json.fields ?? []).find(
    f => f.name === `影響エリア（${areas.length}件）`,
  );
  assert.ok(field?.value.includes('ほか2件'));
  assert.equal(
    telecomOutageAreaLines(telecom({areas})).length,
    TELECOM_OUTAGE_AREA_LIMIT,
  );
});

test('telecom-outage 通知方針: 発生・悪化・復旧は通知、状態不変と改善は抑制', () => {
  // 📌 発生（前回状態なし）
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'degraded'}), undefined),
    true,
  );
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'down'}), null),
    true,
  );
  // 📌 悪化 degraded → down
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'down'}), 'degraded'),
    true,
  );
  // 📌 復旧は常に通知
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'recovered'}), 'down'),
    true,
  );
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'recovered'}), 'degraded'),
    true,
  );
  // 📌 状態不変（エリアだけの変動を含む日常の更新）は抑制
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'degraded'}), 'degraded'),
    false,
  );
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'down'}), 'down'),
    false,
  );
  // 📌 復旧に届かない改善 down → degraded は抑制
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'degraded'}), 'down'),
    false,
  );
  // 📌 復旧後に同じキーで再び現れたら新規の発生として通知
  assert.equal(
    telecomOutageShouldNotify(telecom({status: 'degraded'}), 'recovered'),
    true,
  );
});

test('Notifier: telecom-outage は発生・悪化・復旧だけ送り、状態不変と改善は送らない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-telecom-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const sent: string[] = [];
    const sender: ChannelSender = {
      send: async channelId => {
        sent.push(channelId);
        return 'm1';
      },
      edit: async () => {},
    };
    const notifier = new Notifier(store, sender);
    let seq = 0;
    const at = () => `2026-11-28T00:0${seq++}:00.000Z`;
    // 📌 発生（degraded）は送る
    await notifier.handleEvent(telecom({updatedAt: at()}), {replay: false});
    assert.equal(sent.length, 1);
    // 📌 状態不変・エリアだけの変動は送らない
    await notifier.handleEvent(
      telecom({updatedAt: at(), areas: [{name: '千葉県', status: 'degraded'}]}),
      {replay: false},
    );
    assert.equal(sent.length, 1);
    // 📌 悪化（down）は送る
    await notifier.handleEvent(telecom({updatedAt: at(), status: 'down'}), {
      replay: false,
    });
    assert.equal(sent.length, 2);
    // 📌 改善（down → degraded）は送らない
    await notifier.handleEvent(telecom({updatedAt: at(), status: 'degraded'}), {
      replay: false,
    });
    assert.equal(sent.length, 2);
    // 📌 復旧は送る
    await notifier.handleEvent(
      telecom({
        updatedAt: at(),
        status: 'recovered',
        endedAt: '2026-11-28T10:15:00+09:00',
      }),
      {replay: false},
    );
    assert.equal(sent.length, 3);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Notifier: telecom-outage の再生分は通知せず、前回状態の構築だけに使う', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-telecom-replay-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const sent: string[] = [];
    const sender: ChannelSender = {
      send: async channelId => {
        sent.push(channelId);
        return 'm1';
      },
      edit: async () => {},
    };
    const notifier = new Notifier(store, sender);
    // 📌 再生で degraded を取り込む（送らない）
    await notifier.handleEvent(telecom(), {replay: true});
    assert.equal(sent.length, 0);
    // 📌 再起動後に届く状態不変の再配信は、再生で構築した前回状態で抑える
    await notifier.handleEvent(
      telecom({updatedAt: '2026-11-28T00:01:00.000Z'}),
      {replay: false},
    );
    assert.equal(sent.length, 0);
    // 📌 悪化は送る
    await notifier.handleEvent(
      telecom({updatedAt: '2026-11-28T00:02:00.000Z', status: 'down'}),
      {replay: false},
    );
    assert.equal(sent.length, 1);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

function closure(over: Partial<RoadClosureEvent> = {}): RoadClosureEvent {
  return {
    ...BASE,
    kind: 'road-closure',
    key: 'rc1',
    provider: 'mlit',
    administrator: '国土交通省',
    roadName: '国道17号',
    routeCode: null,
    direction: null,
    section: '高崎市～前橋市',
    sectionStart: '高崎市',
    sectionEnd: '前橋市',
    category: 'accident',
    causeText: '交通事故',
    status: 'active',
    startedAt: '2026-11-28T11:30:00+09:00',
    liftPlannedAt: null,
    announcedAt: null,
    prefecture: '群馬県',
    roadClass: 'national',
    winter: false,
    lengthKm: 2.5,
    note: null,
    title: '国道17号 高崎市～前橋市 通行止（交通事故）',
    time: '2026-11-28T11:30:00+09:00',
    sourceUrl: 'https://www.road-info-prvs.mlit.go.jp/roadinfo/pc/',
    ...over,
  } as RoadClosureEvent;
}

test('road-closure Embed: 路線・区間・原因・規制開始・出典（MLIT 由来）', () => {
  const json = buildRoadClosureEmbed(closure()).toJSON();
  assert.equal(json.title, '道路規制情報 国道17号');
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['都道府県'], '群馬県');
  assert.equal(fields['路線'], '国道17号');
  assert.equal(fields['区間'], '高崎市～前橋市');
  assert.equal(fields['原因'], '交通事故（事故）');
  assert.equal(fields['規制開始'], '2026/11/28 11:30');
  assert.ok(!('方向' in fields), '方向が null の MLIT 由来では方向を出さない');
  assert.ok(!('解除予定' in fields), '解除予定が null では出さない');
  assert.equal(fields['規制延長'], '2.5km');
  assert.ok(fields['出典'].includes('road-info-prvs.mlit.go.jp'));
  assert.equal(
    json.footer?.text,
    '出典: 国土交通省 道路情報提供システム｜ATLAS 編集電文',
  );
});

test('road-closure Embed: 解除は解除として明示し、RSS 由来は方向と路線番号を出す', () => {
  const json = buildRoadClosureEmbed(
    closure({
      provider: 'nexco-east-rss',
      administrator: 'NEXCO東日本',
      roadName: '道央自動車道',
      routeCode: 'E5',
      direction: '上り',
      section: '札幌南IC～北広島IC',
      sectionStart: null,
      sectionEnd: null,
      category: 'vehicle',
      causeText: '故障車',
      status: 'lifted',
      startedAt: null,
      announcedAt: '2026-11-28T11:00:00+09:00',
      prefecture: null,
      roadClass: 'expressway',
      lengthKm: null,
      title: '【道央道 上り】故障車のため通行止め',
      time: '2026-11-28T11:00:00+09:00',
      sourceUrl: 'https://www.driveplaza.com/',
    }),
  ).toJSON();
  assert.equal(json.title, '道路規制解除 E5 道央自動車道');
  assert.equal(json.description, 'この区間の通行止めは解除されました。');
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['方向'], '上り');
  assert.equal(fields['発表時刻'], '2026/11/28 11:00');
  assert.ok(!('都道府県' in fields), '都道府県が null の RSS 由来では出さない');
  assert.equal(json.color, 0x43a047);
  assert.equal(json.footer?.text, '出典: NEXCO東日本 発表情報｜ATLAS 編集電文');
});

test('road-closure 色と分類ラベル: 事故・気象災害・緊急工事は赤、冬期は青、その他は橙、解除は緑', () => {
  assert.equal(roadClosureColor(closure({category: 'accident'})), 0xd32f2f);
  assert.equal(
    roadClosureColor(closure({category: 'weather-disaster'})),
    0xd32f2f,
  );
  assert.equal(
    roadClosureColor(closure({category: 'emergency-work'})),
    0xd32f2f,
  );
  assert.equal(roadClosureColor(closure({category: 'planned-work'})), 0xef6c00);
  assert.equal(
    roadClosureColor(closure({category: 'planned-work', winter: true})),
    0x42a5f5,
  );
  assert.equal(roadClosureColor(closure({status: 'lifted'})), 0x43a047);
  assert.equal(roadClosureCategoryLabel('accident'), '事故');
  assert.equal(roadClosureCategoryLabel('debris'), '落下物');
  assert.equal(roadClosureCategoryLabel('vehicle'), '故障車');
  assert.equal(roadClosureCategoryLabel('emergency-work'), '緊急工事');
  assert.equal(roadClosureCategoryLabel('weather-disaster'), '気象・災害');
  assert.equal(roadClosureCategoryLabel('planned-work'), '工事・作業');
  assert.equal(roadClosureCategoryLabel('other'), 'その他');
  assert.equal(roadClosureGroupLabel(closure()), '群馬県');
  assert.equal(roadClosureGroupLabel(closure({prefecture: null})), '高速道路');
});

test('road-closure 集約 Embed: 同じ都道府県の開始を1件にまとめ、全区間を載せる', () => {
  const events = [
    closure(),
    closure({
      key: 'rc2',
      roadName: '国道50号',
      section: '前橋市～伊勢崎市',
      causeText: '倒木',
      category: 'weather-disaster',
      title: '国道50号 前橋市～伊勢崎市 通行止（倒木）',
    }),
  ];
  assert.equal(
    roadClosureBatchLine(events[0]),
    '国道17号 高崎市～前橋市 （交通事故）',
  );
  const json = buildRoadClosureBatchEmbed(events).toJSON();
  assert.equal(json.title, '道路規制情報 群馬県（2件）');
  const field = (json.fields ?? []).find(f => f.name === '通行止めの区間');
  assert.ok(field?.value.includes('国道17号'));
  assert.ok(field?.value.includes('国道50号'));
  // 📌 上限を超えたら「ほかN件」で件数を落とさない
  const many = Array.from({length: ROAD_CLOSURE_BATCH_MAX_LINES + 3}, (_, i) =>
    closure({key: `rcx${i}`, roadName: `国道${i + 1}号`}),
  );
  const manyJson = buildRoadClosureBatchEmbed(many).toJSON();
  const manyField = (manyJson.fields ?? []).find(
    f => f.name === '通行止めの区間',
  );
  assert.ok(manyField?.value.includes('ほか3件'));
});

test('Notifier: road-closure は開始と解除だけ送り、更新と初見の解除は送らない', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-road-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const sent: string[] = [];
    const sender: ChannelSender = {
      send: async channelId => {
        sent.push(channelId);
        return 'm1';
      },
      edit: async () => {},
    };
    // 📌 時計は 2026-11-28 12:00 JST に固定（開始 11:30 は新しい側）
    const notifier = new Notifier(store, sender, undefined, undefined, () =>
      Date.parse('2026-11-28T12:00:00+09:00'),
    );
    let seq = 0;
    const at = () => `2026-11-28T03:0${seq++}:00.000Z`;
    // 📌 開始は送る（バッチ経由のため flush で送信される）
    await notifier.handleEvent(closure({updatedAt: at()}), {replay: false});
    await notifier.flushRoadClosureBatches();
    assert.equal(sent.length, 1);
    // 📌 内容の更新（解除予定が入った）は送らない
    await notifier.handleEvent(
      closure({updatedAt: at(), liftPlannedAt: '2026-11-28T18:00:00+09:00'}),
      {replay: false},
    );
    await notifier.flushRoadClosureBatches();
    assert.equal(sent.length, 1);
    // 📌 解除は送る
    await notifier.handleEvent(closure({updatedAt: at(), status: 'lifted'}), {
      replay: false,
    });
    await notifier.flushRoadClosureBatches();
    assert.equal(sent.length, 2);
    // 📌 同じ解除の再配信は送らない
    await notifier.handleEvent(closure({updatedAt: at(), status: 'lifted'}), {
      replay: false,
    });
    await notifier.flushRoadClosureBatches();
    assert.equal(sent.length, 2);
    // 📌 開始を見ていない規制の解除は送らない
    await notifier.handleEvent(
      closure({key: 'rc-unknown', updatedAt: at(), status: 'lifted'}),
      {replay: false},
    );
    await notifier.flushRoadClosureBatches();
    assert.equal(sent.length, 2);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Notifier: road-closure の古さガード（開始から60分以上は初回でも送らず、その解除も送らない）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-road-stale-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const sent: string[] = [];
    const sender: ChannelSender = {
      send: async channelId => {
        sent.push(channelId);
        return 'm1';
      },
      edit: async () => {},
    };
    const notifier = new Notifier(store, sender, undefined, undefined, () =>
      Date.parse('2026-11-28T12:00:00+09:00'),
    );
    let seq = 0;
    const at = () => `2026-11-28T03:1${seq++}:00.000Z`;
    // 📌 開始が3時間前の規制（再起動後に内容変更で初めて届いた想定）
    const stale = {
      startedAt: '2026-11-28T09:00:00+09:00',
      time: '2026-11-28T09:00:00+09:00',
    };
    await notifier.handleEvent(
      closure({key: 'rc-old', updatedAt: at(), ...stale}),
      {replay: false},
    );
    await notifier.flushRoadClosureBatches();
    assert.equal(sent.length, 0);
    // 📌 その規制の解除も送らない（開始を通知していないため）
    await notifier.handleEvent(
      closure({key: 'rc-old', updatedAt: at(), status: 'lifted', ...stale}),
      {replay: false},
    );
    await notifier.flushRoadClosureBatches();
    assert.equal(sent.length, 0);
    // 📌 開始時刻を解釈できない規制はガードを掛けず送る
    await notifier.handleEvent(
      closure({
        key: 'rc-notime',
        updatedAt: at(),
        startedAt: null,
        announcedAt: null,
        time: '',
      }),
      {replay: false},
    );
    await notifier.flushRoadClosureBatches();
    assert.equal(sent.length, 1);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Notifier: road-closure の同時開始は都道府県ごとに1件へ集約される', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-road-batch-'));
  try {
    const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
    store.load();
    store.upsert({guildId: 'g', channelId: 'c1'});
    const titles: (string | undefined)[] = [];
    const sender: ChannelSender = {
      send: async (_channelId, message) => {
        titles.push(message.embed.toJSON().title);
        return 'm1';
      },
      edit: async () => {},
    };
    const notifier = new Notifier(store, sender, undefined, undefined, () =>
      Date.parse('2026-11-28T12:00:00+09:00'),
    );
    let seq = 0;
    const at = () => `2026-11-28T03:2${seq++}:00.000Z`;
    // 📌 群馬県で2件同時に開始 → 集約 Embed が1件
    await notifier.handleEvent(closure({updatedAt: at()}), {replay: false});
    await notifier.handleEvent(
      closure({
        key: 'rc2',
        updatedAt: at(),
        roadName: '国道50号',
        section: '前橋市～伊勢崎市',
      }),
      {replay: false},
    );
    // 📌 埼玉県で1件開始 → 単独 Embed が1件
    await notifier.handleEvent(
      closure({
        key: 'rc3',
        updatedAt: at(),
        prefecture: '埼玉県',
        roadName: '国道16号',
        section: '春日部市～越谷市',
      }),
      {replay: false},
    );
    await notifier.flushRoadClosureBatches();
    assert.equal(titles.length, 2);
    assert.ok(titles.includes('道路規制情報 群馬県（2件）'));
    assert.ok(titles.includes('道路規制情報 国道16号'));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('長周期地震動ラベル: 震度表を使わず素の整数、階級3以上は太字', () => {
  assert.equal(lgClassLabel(2), '階級2');
  assert.equal(lgClassLabel(3), '**階級3**');
  assert.equal(lgRangeLabel(2, 3), '階級2〜**3**');
  assert.equal(lgRangeLabel(4, null), '**階級4**');
});

function eew(over: Partial<EewEvent> = {}): EewEvent {
  return {
    ...BASE,
    kind: 'eew',
    key: 'e1',
    baseKey: 'e1',
    time: '2026/11/28 07:31:10',
    originTime: '2026/11/28 07:31:00',
    cancel: false,
    isWarn: true,
    isFinal: false,
    serial: 1,
    eventId: null,
    isAssumption: false,
    hypocenter: '群馬県南部',
    estScale: 50,
    estMagnitude: 5.4,
    prefs: ['群馬県'],
    lat: 36.32,
    lon: 139.02,
    depthKm: 40,
    areaArrivals: [],
    areaScales: [
      {
        pref: '群馬県',
        name: '群馬県南部',
        scale: 50,
        scaleTo: null,
        lgFrom: 2,
        lgTo: 3,
      },
    ],
    lgForecast: {from: 2, to: 3},
    ...over,
  } as EewEvent;
}

test('EEW Embed: 予想長周期地震動（イベント最大＋区域別）', () => {
  const json = buildEewEmbed(eew()).toJSON();
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['予想長周期地震動'], '階級2〜**3**');
  assert.ok(areaScaleLine(eew()).includes('長周期 階級2〜**3**'));
  // 📌 lgForecast が無い経路では項目を出さない
  const noLg = buildEewEmbed(
    eew({
      lgForecast: undefined,
      areaScales: [
        {pref: '群馬県', name: '群馬県南部', scale: 50, scaleTo: null},
      ],
    }),
  ).toJSON();
  assert.ok(!(noLg.fields ?? []).some(f => f.name === '予想長周期地震動'));
});

function quake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: 'q1',
    telegramId: 't1',
    time: '2026/11/28 07:31:00',
    announcedTime: '2026/11/28 07:33:00',
    originTime: null,
    hypocenter: '群馬県南部',
    magnitude: 5.4,
    depthKm: 40,
    maxScale: 50,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'DetailScale',
    issueCorrect: '',
    lat: 36.32,
    lon: 139.02,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    lg: {
      maxLgInt: 3,
      category: 1,
      areas: [
        {pref: '群馬県', name: '群馬県南部', maxLgInt: 3},
        {pref: '埼玉県', name: '埼玉県北部', maxLgInt: 2},
      ],
      stations: [],
    },
    ...over,
  } as QuakeEvent;
}

test('地震 Embed: 観測長周期地震動（最大＋区域別）、無い場合は出さない', () => {
  const json = buildQuakeEmbed(quake()).toJSON();
  const fields = Object.fromEntries(
    (json.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['最大長周期地震動'], '**階級3**');
  assert.equal(
    fields['各地の長周期地震動'],
    '群馬県南部 **階級3** / 埼玉県北部 階級2',
  );
  const noLg = buildQuakeEmbed(quake({lg: null})).toJSON();
  assert.ok(!(noLg.fields ?? []).some(f => f.name.includes('長周期')));
});

function tsunami(over: Partial<TsunamiEvent> = {}): TsunamiEvent {
  return {
    ...BASE,
    kind: 'tsunami',
    key: 'ts1',
    time: '2026/11/28 07:35:00',
    cancelled: false,
    grade: 'Warning',
    areas: [
      {
        name: '千葉県九十九里・外房',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: '08:10',
        firstHeightCondition: null,
      },
    ],
    observations: [
      {
        station: '館山',
        observedAt: '2026/11/28 08:12:00',
        height: 0.5,
        heightLabel: '0.5m',
        offshore: false,
      },
      {
        station: '千葉沖GPS波浪計',
        observedAt: '2026/11/28 07:58:00',
        height: 0.8,
        heightLabel: '0.8m',
        offshore: true,
      },
    ],
    ...over,
  } as TsunamiEvent;
}

test('津波 Embed: 観測値（沿岸/沖合・高さ・時刻）', () => {
  assert.deepEqual(tsunamiObservationLines(tsunami()), [
    '館山（沿岸）: 0.5m / 観測 2026/11/28 08:12',
    '千葉沖GPS波浪計（沖合）: 0.8m / 観測 2026/11/28 07:58',
  ]);
  const json = buildTsunamiEmbed(tsunami()).toJSON();
  const obs = (json.fields ?? []).find(f => f.name === '観測値');
  assert.ok(obs?.value.includes('館山（沿岸）'));
  const none = buildTsunamiEmbed(tsunami({observations: undefined})).toJSON();
  assert.ok(!(none.fields ?? []).some(f => f.name === '観測値'));
});

test('buildNotificationEmbed: 新種別を振り分けられる', () => {
  for (const event of [advisory(), weatherInfo(), outage(), telecom()]) {
    const json = buildNotificationEmbed(event).toJSON();
    assert.ok(json.title, event.kind);
  }
});

import {buildAlertEmbed} from '../src/discord/global/embeds.js';

test('ATLAS Global Embed: lg がある場合のみ Long-Period Ground Motion を出す', () => {
  const withLg = buildAlertEmbed(quake({foreign: true})).toJSON();
  const field = (withLg.fields ?? []).find(
    f => f.name === 'Long-Period Ground Motion',
  );
  assert.equal(
    field?.value,
    'Max Class 3 — 群馬県南部 Class 3 / 埼玉県北部 Class 2',
  );
  const without = buildAlertEmbed(quake({foreign: true, lg: null})).toJSON();
  assert.ok(
    !(without.fields ?? []).some(f => f.name === 'Long-Period Ground Motion'),
  );
});
