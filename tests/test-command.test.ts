// ==========================================
// 🧪 /test サンプルとマスター件数表示のテスト
// ==========================================
import assert from 'node:assert/strict';
import test from 'node:test';
import {PermissionFlagsBits, type AutocompleteInteraction} from 'discord.js';
import {
  commandDefinitions,
  handleAutocomplete,
  testKindAutocompleteChoices,
} from '../src/discord/commands.js';
import {
  buildStationCoordIndex,
  masterCountLines,
} from '../src/domain/master.js';
import {buildNotificationEmbed} from '../src/discord/notify.js';
import {
  TEST_FOOTER_SUFFIX,
  TEST_NOTICE,
  TEST_SAMPLE_KINDS,
  buildTestEmbed,
  markAsTest,
  sampleEewEvent,
  sampleEventForKind,
  sampleEvents,
  samplePowerOutageEvent,
  sampleQuakeAdvisoryEvent,
  sampleQuakeEvent,
  sampleTelecomOutageEvent,
  sampleTelecomOutageRecoveredEvent,
  sampleTsunamiEvent,
  sampleWeatherInfoEvent,
} from '../src/discord/samples.js';
import {buildEewMapPng} from '../src/render/maps/eew-map.js';
import {
  buildPrefStationIndex,
  resolveEewAreaPoints,
} from '../src/render/maps/eew-area-coords.js';
import {
  buildQuakeMapPng,
  quakeMapPoints,
} from '../src/render/maps/quake-map.js';
import {buildTsunamiMapPng} from '../src/render/maps/tsunami-map.js';
import {resolveTsunamiAreaPoints} from '../src/render/maps/tsunami-zones.js';
import {EVENT_KINDS, isNotifiableEvent} from '../src/domain/types.js';
import type {AtlasEventBase, MasterDatasetInfo} from '../src/domain/types.js';

test('masterCountLines: 全12データセットを表示名つきで並べ、件数は桁区切り', () => {
  const index: MasterDatasetInfo[] = [
    {name: 'stations', count: 4321, generatedAt: null, available: true},
    {name: 'station-prefs', count: 4321, generatedAt: null, available: true},
    {name: 'tsunami-stations', count: 101, generatedAt: null, available: true},
    {name: 'tsunami-zones', count: 66, generatedAt: null, available: true},
    {name: 'coastline', count: 66, generatedAt: null, available: true},
    {name: 'eew-polygons', count: 186, generatedAt: null, available: true},
    {name: 'volcanoes', count: 111, generatedAt: null, available: true},
    {name: 'rivers', count: 10000, generatedAt: null, available: true},
    {name: 'amedas', count: 1287, generatedAt: null, available: true},
    {name: 'municipalities', count: 1898, generatedAt: null, available: true},
    {name: 'primary-areas', count: 142, generatedAt: null, available: true},
    {
      name: 'municipality-polygons',
      count: 1898,
      generatedAt: null,
      available: true,
    },
  ];
  const lines = masterCountLines(index);
  assert.equal(lines.length, 12);
  assert.equal(lines[0], '震度観測点: 4,321 件');
  assert.equal(lines[7], '河川: 10,000 件');
  assert.equal(lines[9], '市区町村: 1,898 件');
  assert.equal(lines[10], '市区町村境界: 1,898 件');
  assert.equal(lines[11], '一次細分区域: 142 件');
});

test('masterCountLines: count が null のものと索引に無いものは「未取得」', () => {
  const lines = masterCountLines([
    {name: 'stations', count: null, generatedAt: null, available: false},
  ]);
  assert.equal(lines[0], '震度観測点: 未取得');
  assert.equal(lines[1], '観測点→都道府県: 未取得');
  assert.equal(lines[8], 'アメダス: 未取得');
});

test('sampleEvents: 既定は全28種別（種別順）、kind 指定でその種別だけになる', () => {
  const all = sampleEvents(null);
  // 📌 28種別＋通信障害の復旧側＋道路規制の解除側で30件。並びは
  // EVENT_KINDS の定義順で、通信障害は発生側（degraded）・復旧側
  // （recovered）、道路規制は開始側（active）・解除側（lifted）が続く
  assert.equal(all.length, 30);
  assert.deepEqual(
    all.map(e => e.kind),
    EVENT_KINDS.flatMap(k =>
      k === 'telecom-outage' || k === 'road-closure' ? [k, k] : [k],
    ),
  );
  assert.deepEqual(
    sampleEvents(undefined).map(e => e.kind),
    all.map(e => e.kind),
  );
  assert.deepEqual(
    sampleEvents('unknown-kind').map(e => e.kind),
    all.map(e => e.kind),
  );
  for (const kind of EVENT_KINDS) {
    const events = sampleEvents(kind);
    assert.ok(events.length >= 1, kind);
    assert.ok(
      events.every(e => e.kind === kind),
      kind,
    );
  }
  assert.equal(sampleEvents('quake').length, 1);
  assert.equal(sampleEvents('telecom-outage').length, 2);
  assert.deepEqual(
    sampleEvents('telecom-outage').map(e =>
      e.kind === 'telecom-outage' ? e.status : '',
    ),
    ['degraded', 'recovered'],
  );
  assert.equal(sampleEvents('road-closure').length, 2);
  assert.deepEqual(
    sampleEvents('road-closure').map(e =>
      e.kind === 'road-closure' ? e.status : '',
    ),
    ['active', 'lifted'],
  );
});

test('サンプル: 全21種別が実経路の検証（JSON 往復＋通知対象判定）を通る', () => {
  assert.deepEqual([...TEST_SAMPLE_KINDS], [...EVENT_KINDS]);
  for (const kind of EVENT_KINDS) {
    const fixture = sampleEventForKind(kind);
    // 📌 日時は全種別とも架空（2099年）で、実在の日時を含まない
    assert.ok(JSON.stringify(fixture).includes('2099'), kind);
    assert.ok(!JSON.stringify(fixture).includes('2026'), kind);
    // 📌 SSE の実経路と同じく JSON として届く前提で往復させる
    const roundTripped = JSON.parse(JSON.stringify(fixture)) as AtlasEventBase;
    assert.equal(roundTripped.kind, kind);
    assert.equal(typeof roundTripped.key, 'string');
    assert.ok(isNotifiableEvent(roundTripped), kind);
    // 📌 実ビルダーで Embed 化でき、タイトルが付く
    const embed = buildNotificationEmbed(fixture).toJSON();
    assert.ok(embed.title, kind);
  }
});

test('サンプル: 種別ごとの目玉フィールドを持つ', () => {
  // 📳 EEW は予想長周期地震動（イベント最大＋区域別）
  const eew = sampleEewEvent();
  assert.deepEqual(eew.lgForecast, {from: 2, to: 3});
  assert.ok(eew.areaScales.some(a => a.lgFrom != null));
  // 📳 地震は観測長周期地震動（最大＋区域別）
  const quake = sampleQuakeEvent();
  assert.equal(quake.lg?.maxLgInt, 3);
  assert.ok((quake.lg?.areas.length ?? 0) >= 2);
  // 🌊 津波は予報区と観測値（沿岸・沖合の両方）
  const tsunami = sampleTsunamiEvent();
  assert.ok(tsunami.areas.length >= 2);
  assert.ok(tsunami.observations?.some(o => !o.offshore));
  assert.ok(tsunami.observations?.some(o => o.offshore));
  // 🔌 停電は発生（occurred）で、市区町村と戸数を持つ
  const outage = samplePowerOutageEvent();
  assert.equal(outage.transition, 'occurred');
  assert.equal(outage.status, 'ongoing');
  assert.ok(outage.municipalities.length >= 2);
  assert.ok(outage.totalHouseholds !== null && outage.totalHouseholds > 0);
  // 📶 通信障害は楽天モバイルの degraded、復旧側は recovered で対になる
  const telecom = sampleTelecomOutageEvent();
  assert.equal(telecom.carrier, 'rakuten');
  assert.equal(telecom.status, 'degraded');
  const recovered = sampleTelecomOutageRecoveredEvent();
  assert.equal(recovered.status, 'recovered');
  assert.ok(recovered.endedAt);
  // 📢 南海トラフ臨時情報はキーワード付き、気象情報は大雨の分類
  assert.equal(sampleQuakeAdvisoryEvent().keyword, '巨大地震警戒');
  assert.equal(sampleWeatherInfoEvent().category, '大雨');
});

test('サンプル: 日時は架空（2099年）で、地震の観測点は複数県にまたがる', () => {
  const q = sampleQuakeEvent();
  assert.ok(q.time.startsWith('2099/01/01'));
  const prefs = new Set(q.points.map(p => p.pref));
  assert.ok(prefs.size >= 5);
  assert.equal(q.points.length, 25);
});

test('buildTestEmbed: 全種別ともテスト表記が付き、出典は残る', () => {
  for (const event of sampleEvents(null)) {
    const embed = buildTestEmbed(event).toJSON();
    assert.ok(
      embed.footer?.text.endsWith(TEST_FOOTER_SUFFIX),
      `${event.kind} のフッター`,
    );
    assert.ok(
      embed.footer?.text.includes('出典:'),
      `${event.kind} の出典が残る`,
    );
    assert.ok(
      embed.description?.includes(TEST_NOTICE),
      `${event.kind} の注意書き`,
    );
  }
});

test('markAsTest: 二重に適用しても表記は重ならない', () => {
  const embed = buildTestEmbed(sampleQuakeEvent());
  markAsTest(embed);
  markAsTest(embed);
  const json = embed.toJSON();
  assert.equal(
    (json.footer?.text ?? '').split('テスト用サンプル').length - 1,
    1,
  );
  assert.equal(
    (json.description ?? '').split('これはテスト通知です').length - 1,
    1,
  );
});

test('通常の通知 Embed にはテスト表記が付かない', () => {
  const embed = buildNotificationEmbed(sampleQuakeEvent()).toJSON();
  assert.ok(!embed.footer?.text.includes('テスト用サンプル'));
  assert.ok(!embed.description?.includes('これはテスト通知です'));
});

// 📍 サンプルの観測点（実名）に座標を与えるフィクスチャ。
// 方角分割・23区の特例が成立するよう、各県に十分な点数を用意する
const STATIONS: {addr: string; lat: number; lon: number; pref: string}[] = [
  {addr: '前橋市大手町', lat: 36.39, lon: 139.06, pref: '群馬県'},
  {addr: '前橋市堀越町', lat: 36.42, lon: 139.1, pref: '群馬県'},
  {addr: '藤岡市中栗須', lat: 36.26, lon: 139.07, pref: '群馬県'},
  {addr: '渋川市北橘町', lat: 36.55, lon: 139.03, pref: '群馬県'},
  {addr: '桐生市元宿町', lat: 36.41, lon: 139.33, pref: '群馬県'},
  {addr: '富岡市七日市', lat: 36.26, lon: 138.89, pref: '群馬県'},
  {addr: '安中市安中', lat: 36.33, lon: 138.89, pref: '群馬県'},
  {addr: '沼田市下久屋町', lat: 36.63, lon: 139.18, pref: '群馬県'},
  {addr: '深谷市仲町', lat: 36.2, lon: 139.28, pref: '埼玉県'},
  {addr: '熊谷市妻沼', lat: 36.23, lon: 139.37, pref: '埼玉県'},
  {addr: '川越市新宿町', lat: 35.92, lon: 139.48, pref: '埼玉県'},
  {addr: 'さいたま大宮区大門', lat: 35.91, lon: 139.63, pref: '埼玉県'},
  {addr: '春日部市粕壁', lat: 35.98, lon: 139.75, pref: '埼玉県'},
  {addr: '川口市本町', lat: 35.81, lon: 139.72, pref: '埼玉県'},
  {addr: '越谷市越ヶ谷', lat: 35.89, lon: 139.79, pref: '埼玉県'},
  {addr: '足利市大正町', lat: 36.34, lon: 139.45, pref: '栃木県'},
  {addr: '佐野市中町', lat: 36.31, lon: 139.58, pref: '栃木県'},
  {addr: '栃木市万町', lat: 36.38, lon: 139.73, pref: '栃木県'},
  {addr: '小山市中央町', lat: 36.31, lon: 139.8, pref: '栃木県'},
  {addr: '宇都宮市中岡本町', lat: 36.65, lon: 139.93, pref: '栃木県'},
  {addr: '日光市今市', lat: 36.72, lon: 139.69, pref: '栃木県'},
  {addr: '那須塩原市本町', lat: 36.96, lon: 140.05, pref: '栃木県'},
  {addr: '軽井沢町長倉', lat: 36.35, lon: 138.6, pref: '長野県'},
  {addr: '佐久市中込', lat: 36.25, lon: 138.47, pref: '長野県'},
  {addr: '上田市上丸子', lat: 36.32, lon: 138.27, pref: '長野県'},
  {addr: '長野市箱清水', lat: 36.66, lon: 138.19, pref: '長野県'},
  {addr: '松本市中央', lat: 36.24, lon: 137.97, pref: '長野県'},
  {addr: '飯田市本町', lat: 35.52, lon: 137.82, pref: '長野県'},
  {addr: '諏訪市湖岸通り', lat: 36.04, lon: 138.11, pref: '長野県'},
  {addr: '三条市新堀', lat: 37.64, lon: 138.96, pref: '新潟県'},
  {addr: '東京新宿区上落合', lat: 35.71, lon: 139.68, pref: '東京都'},
  {addr: '八王子市大横町', lat: 35.66, lon: 139.34, pref: '東京都'},
  {addr: '東京渋谷区本町', lat: 35.68, lon: 139.67, pref: '東京都'},
  {addr: '東京世田谷区成城', lat: 35.64, lon: 139.6, pref: '東京都'},
  {addr: '甲府市下曽根町', lat: 35.6, lon: 138.57, pref: '山梨県'},
  {addr: '南アルプス市小笠原', lat: 35.62, lon: 138.47, pref: '山梨県'},
  {addr: '身延町角打', lat: 35.42, lon: 138.44, pref: '山梨県'},
  {addr: '富士吉田市下吉田', lat: 35.49, lon: 138.81, pref: '山梨県'},
  {addr: '大月市大月', lat: 35.61, lon: 138.94, pref: '山梨県'},
  {addr: '甲斐市竜王', lat: 35.66, lon: 138.52, pref: '山梨県'},
  {addr: '中央市豊富', lat: 35.6, lon: 138.52, pref: '山梨県'},
];
const STATION_PREFS: Record<string, string> = Object.fromEntries(
  STATIONS.map(s => [s.addr, s.pref]),
);

test('サンプル地震: 全観測点がマスターの実名で解決でき、レポート図が生成できる', async () => {
  const index = buildStationCoordIndex(STATIONS);
  const {unresolved} = quakeMapPoints(sampleQuakeEvent(), index);
  assert.equal(unresolved, 0);
  const png = await buildQuakeMapPng(sampleQuakeEvent(), index);
  assert.ok(png);
  assert.equal(png?.[0], 0x89);
});

test('サンプルEEW: 主要な細分区域が解決でき、レポート図が生成できる', async () => {
  const index = buildPrefStationIndex(STATIONS, STATION_PREFS);
  const {points} = resolveEewAreaPoints(index, sampleEewEvent());
  const names = points.map(p => p.name);
  for (const expected of [
    '群馬県南部',
    '群馬県北部',
    '埼玉県北部',
    '埼玉県南部',
    '栃木県南部',
    '栃木県北部',
    '長野県北部',
    '東京都２３区',
    '山梨県中・西部',
  ]) {
    assert.ok(names.includes(expected), `${expected} が解決できる`);
  }
  const png = await buildEewMapPng(sampleEewEvent(), index);
  assert.ok(png);
  assert.equal(png?.[0], 0x89);
});

test('サンプル津波: 全予報区が解決でき、レポート図が生成できる', async () => {
  const zones = {
    岩手県沿岸: {code: 1, lat: 39.0, lon: 141.9, stations: 5},
    宮城県沿岸: {code: 2, lat: 38.3, lon: 141.0, stations: 6},
    福島県沿岸: {code: 3, lat: 37.5, lon: 141.0, stations: 4},
    茨城県沿岸: {code: 4, lat: 36.5, lon: 140.7, stations: 3},
    '千葉県九十九里・外房': {code: 5, lat: 35.3, lon: 140.4, stations: 3},
    '相模湾・三浦半島': {code: 6, lat: 35.2, lon: 139.6, stations: 2},
    静岡県沿岸: {code: 7, lat: 34.9, lon: 138.9, stations: 4},
  };
  const {points, unresolved} = resolveTsunamiAreaPoints(
    zones,
    sampleTsunamiEvent(),
  );
  assert.equal(unresolved.length, 0);
  assert.equal(points.length, 7);
  const png = await buildTsunamiMapPng(sampleTsunamiEvent(), zones, null);
  assert.ok(png);
  assert.equal(png?.[0], 0x89);
});

test('コマンド定義: 購読変更とテスト投稿は定義側でも ManageChannels で守る', () => {
  const json = commandDefinitions.map(c => c.toJSON());
  const byName = new Map(json.map(c => [c.name, c]));
  const manage = String(PermissionFlagsBits.ManageChannels);
  assert.equal(byName.get('subscribe')?.default_member_permissions, manage);
  assert.equal(byName.get('unsubscribe')?.default_member_permissions, manage);
  assert.equal(byName.get('test')?.default_member_permissions, manage);
  assert.equal(byName.get('status')?.default_member_permissions, undefined);
  assert.equal(byName.get('help')?.default_member_permissions, undefined);
});

test('コマンド定義: /test の kind はオートコンプリート（選択肢の静的列挙は上限25件を超えるため）', () => {
  const json = commandDefinitions.map(c => c.toJSON());
  const testCmd = json.find(c => c.name === 'test');
  assert.ok(testCmd);
  const kindOption = (testCmd.options ?? []).find(
    o => 'name' in o && o.name === 'kind',
  ) as
    | {choices?: {value: string}[]; autocomplete?: boolean; required?: boolean}
    | undefined;
  assert.ok(kindOption);
  assert.equal(kindOption.choices, undefined);
  assert.equal(kindOption.autocomplete, true);
  assert.equal(kindOption.required, false);
});

test('オートコンプリート: /test の種別候補は入力で絞られ、空入力では全種別が返る', async () => {
  // 📌 空入力: 種別28件（「すべて」は省略と同じため出さない）
  assert.deepEqual(
    testKindAutocompleteChoices('').map(c => c.value),
    [...EVENT_KINDS],
  );
  // 📌 表示名での絞り込み
  assert.deepEqual(
    testKindAutocompleteChoices('海上').map(c => c.value),
    ['marine-warning', 'marine-forecast'],
  );
  // 📌 「すべて」も入力で出る
  assert.deepEqual(testKindAutocompleteChoices('すべ'), [
    {name: 'すべて', value: 'all'},
  ]);
  // 📌 ハンドラ経由でも同じ候補が返る
  let responded: {name: string; value: string}[] | null = null;
  const interaction = {
    commandName: 'test',
    options: {getFocused: () => '海上'},
    respond: async (choices: {name: string; value: string}[]) => {
      responded = choices;
    },
  } as unknown as AutocompleteInteraction;
  await handleAutocomplete(interaction);
  assert.deepEqual(responded, [
    {name: '海上警報', value: 'marine-warning'},
    {name: '海上予報', value: 'marine-forecast'},
  ]);
});
