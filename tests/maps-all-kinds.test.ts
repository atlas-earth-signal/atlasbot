// ==========================================
// 🧪 全種別マップ追加（停電・通信障害・気象情報）のテスト
// ==========================================
// 📌 地図が無かった3種別へ種別特化の地図を足したことの固定:
// - 停電: 市区町村×戸数の濃淡（帯色・解決・生成）
// - 通信障害: 対象エリアの都道府県単位の状態表示（表記の解決・
//   県ごとの状態・生成）
// - 気象情報: 対象地域の範囲塗り（生成・解決できない場合は
//   地図を付けない）
// 📌 あわせて MapService が3種別へ添付を返すことも固定する。
import assert from 'node:assert/strict';
import test from 'node:test';
import {MapService} from '../src/render/maps/service.js';
import type {MasterCache, MasterData} from '../src/domain/master.js';
import {
  buildPowerOutageMapPng,
  powerOutageBandColor,
  powerOutagePanelItems,
  resolvePowerOutageMunicipalities,
  stripCountyPrefix,
  POWER_OUTAGE_RECOVERED_FILL,
} from '../src/render/maps/power-outage-map.js';
import {
  computeMapView,
  drawMunicipalityBoundaryUnderlay,
  mapCreditForSources,
} from '../src/render/maps/core.js';
import {createCanvas} from '@napi-rs/canvas';
import {MUNICIPALITY_POLYGON_CREDIT_SUFFIX} from '../src/render/maps/municipality-polygons.js';
import {
  buildTelecomOutageMapPng,
  resolvePrefectureName,
  resolveTelecomPrefs,
  telecomOutagePanelItems,
  telecomViewAnchors,
  type TelecomResolvedPref,
} from '../src/render/maps/telecom-outage-map.js';
import {buildWeatherInfoMapPng} from '../src/render/maps/weather-info-map.js';
import type {MunicipalitiesMaster} from '../src/render/maps/municipalities.js';
import type {MunicipalityPolygonsMaster} from '../src/render/maps/municipality-polygons.js';
import type {RegionPolygons} from '../src/render/maps/region-fill.js';
import type {
  PowerOutageEvent,
  TelecomOutageEvent,
  WeatherInfoEvent,
} from '../src/domain/types.js';

// 📐 PNG の IHDR から寸法を読む
function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

// 🗺️ テスト用の正方形ポリゴン（[経度, 緯度]）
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

const REGIONS: RegionPolygons = {
  群馬県南部: {code: 1, pref: '群馬県', polygons: square(138.8, 36.2)},
  群馬県北部: {code: 2, pref: '群馬県', polygons: square(138.8, 36.7)},
  東京地方: {code: 3, pref: '東京都', polygons: square(139.3, 35.6)},
  神奈川県東部: {code: 4, pref: '神奈川県', polygons: square(139.5, 35.4)},
  神奈川県西部: {code: 5, pref: '神奈川県', polygons: square(139.0, 35.3)},
};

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

const BASE = {
  source: 'sample',
  sources: ['sample'],
  receivedAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
};

function powerEvent(patch: Partial<PowerOutageEvent> = {}): PowerOutageEvent {
  return {
    ...BASE,
    kind: 'power-outage',
    key: 'power-outage:tepco-pg:10',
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
        households: 30,
        householdsLabel: '約30軒',
        lessThan: false,
      },
    ],
    totalHouseholds: 1230,
    totalHouseholdsLabel: '約1,230軒',
    reportedAt: '2026-12-03T01:00:00+09:00',
    time: '2026-12-03T01:00:00+09:00',
    sourceUrl: 'https://example.com/',
    ...patch,
  };
}

function telecomEvent(
  patch: Partial<TelecomOutageEvent> = {},
): TelecomOutageEvent {
  return {
    ...BASE,
    kind: 'telecom-outage',
    key: 'telecom-outage:rakuten',
    carrier: 'rakuten',
    carrierName: '楽天モバイル',
    status: 'degraded',
    areas: [
      {name: '東京都の一部'},
      {name: '神奈川県の一部'},
      {name: '群馬県の一部'},
    ],
    startedAt: '2026-12-03T00:30:00+09:00',
    endedAt: null,
    detail: '',
    reportedAt: '2026-12-03T01:05:00+09:00',
    time: '2026-12-03T00:30:00+09:00',
    sourceUrl: 'https://example.com/',
    ...patch,
  };
}

function weatherEvent(patch: Partial<WeatherInfoEvent> = {}): WeatherInfoEvent {
  return {
    ...BASE,
    kind: 'weather-info',
    key: 'weather-info:1',
    office: '前橋地方気象台',
    title: '大雨に関する気象情報',
    category: '大雨',
    areas: ['群馬県'],
    reportDatetime: '2026-12-03T01:00:00+09:00',
    time: '2026-12-03T01:00:00+09:00',
    headline: '',
    text: '',
    ...patch,
  };
}

// ------------------------------------------
// 🔌 停電
// ------------------------------------------
test('power-outage band colors follow the household ladder', () => {
  assert.equal(
    powerOutageBandColor({households: 5000, lessThan: false}),
    '#d32f2f',
  );
  assert.equal(
    powerOutageBandColor({households: 500, lessThan: false}),
    '#ef6c00',
  );
  assert.equal(
    powerOutageBandColor({households: 150, lessThan: false}),
    '#f9a825',
  );
  assert.equal(
    powerOutageBandColor({households: 30, lessThan: false}),
    '#fdd835',
  );
  // 📌 数値が無い・未満表記は最も淡い帯（数値があるふりをしない）
  assert.equal(
    powerOutageBandColor({households: null, lessThan: true}),
    '#fff59d',
  );
  assert.equal(
    powerOutageBandColor({households: null, lessThan: false}),
    '#fff59d',
  );
});

test('power-outage resolves municipalities within the event prefecture only', () => {
  const resolved = resolvePowerOutageMunicipalities(
    powerEvent(),
    MUNICIPALITIES,
  );
  assert.deepEqual(
    resolved.map(r => r.entry.name),
    ['高崎市', '前橋市'],
  );
  // 📌 他県の同名市区町村は引かない（都道府県の手がかりが必須）
  const other = resolvePowerOutageMunicipalities(
    powerEvent({prefCode: '11', prefName: '埼玉県'}),
    MUNICIPALITIES,
  );
  assert.equal(other.length, 0);
});

test('power-outage map renders 1280x720 and returns null when nothing resolves', async () => {
  const png = await buildPowerOutageMapPng(
    powerEvent(),
    MUNICIPALITIES,
    MUNI_POLYGONS,
  );
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  const none = await buildPowerOutageMapPng(
    powerEvent({
      municipalities: [
        {
          name: '存在しない市',
          households: 10,
          householdsLabel: '約10軒',
          lessThan: false,
        },
      ],
    }),
    MUNICIPALITIES,
    MUNI_POLYGONS,
  );
  assert.equal(none, null);
});

// 🗺️ 山口県のマスター（2026-12-03 中国電力イベントの再現用）
const YAMAGUCHI_MUNICIPALITIES: MunicipalitiesMaster['municipalities'] = {
  '35215': {
    code: '35215',
    name: '周南市',
    prefCode: '35',
    prefName: '山口県',
    lat: 34.05,
    lon: 131.81,
  },
  '35343': {
    code: '35343',
    name: '田布施町',
    prefCode: '35',
    prefName: '山口県',
    lat: 33.95,
    lon: 132.04,
  },
};

const YAMAGUCHI_POLYGONS: MunicipalityPolygonsMaster['municipalities'] = {
  '35215': {
    name: '周南市',
    pref: '山口県',
    polygons: square(131.7, 34.0, 0.25),
  },
  '35343': {
    name: '田布施町',
    pref: '山口県',
    polygons: square(131.95, 33.9, 0.2),
  },
};

// 📌 2026-12-03 09:20 の実イベントそのまま: 中国電力ネット
// ワークは「熊毛郡 田布施町」（郡名＋空白つき）で発表し、パネル
// が田布施町を特定できず 160 軒分が地図に出なかった
function chugokuEvent(patch: Partial<PowerOutageEvent> = {}): PowerOutageEvent {
  return powerEvent({
    key: 'power-outage:chugoku-nw:35',
    utilityId: 'chugoku-nw',
    utilityName: '中国電力ネットワーク',
    prefCode: '35',
    prefName: '山口県',
    municipalities: [
      {
        name: '熊毛郡 田布施町',
        households: 160,
        householdsLabel: '約160軒',
        lessThan: false,
      },
      {
        name: '周南市',
        households: 30,
        householdsLabel: '約30軒',
        lessThan: false,
      },
    ],
    totalHouseholds: 190,
    totalHouseholdsLabel: '約190軒',
    ...patch,
  });
}

test('stripCountyPrefix removes only a leading county prefix', () => {
  assert.equal(stripCountyPrefix('熊毛郡 田布施町'), '田布施町');
  assert.equal(stripCountyPrefix('熊毛郡田布施町'), '田布施町');
  assert.equal(stripCountyPrefix('熊毛郡　田布施町'), '田布施町');
  assert.equal(stripCountyPrefix('西多摩郡 瑞穂町'), '瑞穂町');
  // 📌 郡の字を名前に含む市・郡名だけの名前・通常の名前は変えない
  assert.equal(stripCountyPrefix('郡山市'), '郡山市');
  assert.equal(stripCountyPrefix('大和郡山市'), '大和郡山市');
  assert.equal(stripCountyPrefix('熊毛郡'), '熊毛郡');
  assert.equal(stripCountyPrefix('田布施町'), '田布施町');
  assert.equal(stripCountyPrefix('周南市'), '周南市');
});

test('power-outage resolves a county-prefixed municipality name (real case)', () => {
  const resolved = resolvePowerOutageMunicipalities(
    chugokuEvent(),
    YAMAGUCHI_MUNICIPALITIES,
  );
  assert.equal(resolved.length, 2);
  // 📌 田布施町はマスターのコードで解決し、戸数はイベント側の値を保つ
  assert.equal(resolved[0].entry.code, '35343');
  assert.equal(resolved[0].entry.name, '田布施町');
  assert.equal(resolved[0].muni.households, 160);
  // 📌 表示用の元の名前には手を入れない
  assert.equal(resolved[0].muni.name, '熊毛郡 田布施町');
  // 📌 周南市は完全一致の回帰（解決する）
  assert.equal(resolved[1].entry.code, '35215');
  assert.equal(resolved[1].entry.name, '周南市');
});

test('power-outage panel shows the source name as-is and no unresolved note when all resolve', () => {
  const e = chugokuEvent();
  const resolved = resolvePowerOutageMunicipalities(
    e,
    YAMAGUCHI_MUNICIPALITIES,
  );
  const unresolvedCount = (e.municipalities?.length ?? 0) - resolved.length;
  assert.equal(unresolvedCount, 0);
  const items = powerOutagePanelItems(e, resolved, unresolvedCount);
  const pref = items.find(i => i.label === '都道府県');
  assert.equal(pref?.note, undefined);
  const munis = items.find(i => i.label === '停電中の市区町村');
  assert.equal(munis?.values[0], '2市区町村');
  // 📌 内訳の表示名は発表側の元の名前（郡名つき）のまま
  assert.equal(munis?.note, '熊毛郡 田布施町 約160軒、周南市 約30軒');
});

test('power-outage still counts a non-matching county-prefixed name as unidentified', () => {
  const e = chugokuEvent({
    municipalities: [
      {
        name: '熊毛郡 存在しない町',
        households: 10,
        householdsLabel: '約10軒',
        lessThan: false,
      },
      {
        name: '周南市',
        households: 30,
        householdsLabel: '約30軒',
        lessThan: false,
      },
    ],
  });
  const resolved = resolvePowerOutageMunicipalities(
    e,
    YAMAGUCHI_MUNICIPALITIES,
  );
  assert.deepEqual(
    resolved.map(r => r.entry.name),
    ['周南市'],
  );
  const items = powerOutagePanelItems(
    e,
    resolved,
    (e.municipalities?.length ?? 0) - resolved.length,
  );
  const pref = items.find(i => i.label === '都道府県');
  assert.equal(pref?.note, '市区町村1件は特定できず表示していません');
});

test('power-outage map renders for the county-prefixed real case', async () => {
  const png = await buildPowerOutageMapPng(
    chugokuEvent(),
    YAMAGUCHI_MUNICIPALITIES,
    YAMAGUCHI_POLYGONS,
  );
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

test('power-outage footer is a single short-name credit line (no long-form attribution)', () => {
  // 📌 buildPowerOutageMapPng が assembleReportMap へ渡すクレジッ
  // ト＋ポリゴンを塗った場合の追記を、実例（山口県・中国電力）
  // の形で組み立て、下地の出典で書き換えた最終形を固定する
  const base =
    '地図: 国土地理院 / 出典: 中国電力ネットワーク 停電情報｜ATLAS 編集電文';
  const credit = mapCreditForSources(
    base + MUNICIPALITY_POLYGON_CREDIT_SUFFIX,
    ['国土数値情報', 'geoBoundaries'],
  );
  assert.equal(
    credit,
    '地図: 国土数値情報・geoBoundaries / 出典: 中国電力ネットワーク 停電情報｜ATLAS 編集電文／境界：国土数値情報',
  );
  // 📌 長文の帰属文はフッターに出さない（正式帰属は CREDITS.md）
  assert.ok(!credit.includes('N03'));
  assert.ok(!credit.includes('を加工'));
  assert.ok(!credit.includes('（国土交通省）'));
});

test('power-outage recovered map uses the recovered fill', () => {
  const resolved = resolvePowerOutageMunicipalities(
    powerEvent({status: 'recovered'}),
    MUNICIPALITIES,
  );
  assert.ok(resolved.length > 0);
  assert.ok(resolved.every(r => r.color === POWER_OUTAGE_RECOVERED_FILL));
});

// 🏙️ 市区町村境界の下敷き: 広い範囲（都道府県規模）では表示範囲
// 内の全市区町村を引き、狭い範囲では下地が高精度の単位境界線を
// 既に引いているため二重描きしない
test('municipality boundary underlay draws in-view municipalities only at wide spans', () => {
  const ctx = createCanvas(960, 720).getContext('2d');
  // 📐 広い画角（経度幅 4 度超）: 範囲と重なる2市区町村を引く
  const wide = computeMapView(
    [
      {lat: 35.0, lon: 137.5},
      {lat: 37.5, lon: 140.5},
    ],
    960,
    720,
  );
  assert.equal(
    drawMunicipalityBoundaryUnderlay(ctx, wide, 0, 0, 960, 720, MUNI_POLYGONS),
    2,
  );
  // 📐 狭い画角（経度幅 4 度以下）: 下地と二重になるため引かない
  const narrow = computeMapView(
    [
      {lat: 36.3, lon: 138.95},
      {lat: 36.45, lon: 139.1},
    ],
    960,
    720,
  );
  assert.equal(
    drawMunicipalityBoundaryUnderlay(
      ctx,
      narrow,
      0,
      0,
      960,
      720,
      MUNI_POLYGONS,
    ),
    0,
  );
  // 📐 マスターが無ければ何も引かない
  assert.equal(
    drawMunicipalityBoundaryUnderlay(ctx, wide, 0, 0, 960, 720, null),
    0,
  );
});

// ------------------------------------------
// 📶 通信障害
// ------------------------------------------
test('telecom area names resolve to prefectures only when unambiguous', () => {
  assert.equal(resolvePrefectureName('東京都の一部'), '東京都');
  assert.equal(resolvePrefectureName('群馬県全域'), '群馬県');
  assert.equal(resolvePrefectureName('京都府'), '京都府');
  assert.equal(resolvePrefectureName('京都'), '京都府');
  // 📌 地方名・複合表記は都道府県を1つに決められないため引かない
  assert.equal(resolvePrefectureName('関東地方'), null);
  assert.equal(resolvePrefectureName('東京都、神奈川県'), null);
});

test('telecom per-prefecture status wins over the event status (docomo form)', () => {
  const e = telecomEvent({
    carrier: 'docomo',
    status: 'degraded',
    areas: [
      {name: '東京都', status: 'down'},
      {name: '群馬県', status: 'degraded'},
      {name: '関東地方'},
    ],
  });
  const {resolved, unresolved} = resolveTelecomPrefs(e, REGIONS);
  const byPref = new Map(resolved.map(r => [r.prefName, r.status]));
  assert.equal(byPref.get('東京都'), 'down');
  assert.equal(byPref.get('群馬県'), 'degraded');
  assert.deepEqual(unresolved, ['関東地方']);
});

test('telecom panel lists first 3 prefectures plus a remaining count when many (audit C8)', () => {
  const resolved: TelecomResolvedPref[] = [
    '東京都',
    '神奈川県',
    '群馬県',
    '埼玉県',
    '千葉県',
  ].map(prefName => ({prefName, status: 'degraded', regionNames: ['x']}));
  const areas = telecomOutagePanelItems(telecomEvent(), resolved, []).find(
    i => i.label === '影響エリア',
  );
  assert.equal(areas?.values[0], '東京都、神奈川県、群馬県 ほか2件');
  // 📌 3件までは全件をそのまま並べる
  const few = telecomOutagePanelItems(
    telecomEvent(),
    resolved.slice(0, 2),
    [],
  ).find(i => i.label === '影響エリア');
  assert.equal(few?.values[0], '東京都、神奈川県');
});

test('telecom view anchors exclude far island regions for local events only', () => {
  const withIslands: RegionPolygons = {
    ...REGIONS,
    小笠原: {code: 9, pref: '東京都', polygons: square(142, 27, 0.5)},
  };
  const names = [
    '群馬県南部',
    '群馬県北部',
    '東京地方',
    '神奈川県東部',
    '神奈川県西部',
    '小笠原',
  ];
  // 📌 少数県では島嶼区域を画角から外し、緯度幅が 5.5 度以内に収まる
  const local = telecomViewAnchors(withIslands, names, 3);
  const lats = local.map(a => a.lat);
  assert.ok(Math.max(...lats) - Math.min(...lats) <= 5.5 + 1);
  // 📌 全国規模（7県超）では絞り込みを働かせない
  const wide = telecomViewAnchors(withIslands, names, 10);
  const wideLats = wide.map(a => a.lat);
  assert.ok(Math.max(...wideLats) - Math.min(...wideLats) > 5.5);
});

test('telecom map renders 1280x720 and returns null when no area resolves', async () => {
  const png = await buildTelecomOutageMapPng(telecomEvent(), REGIONS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  const none = await buildTelecomOutageMapPng(
    telecomEvent({areas: [{name: '関東地方の一部'}]}),
    REGIONS,
  );
  assert.equal(none, null);
});

// ------------------------------------------
// 🌦️ 気象情報
// ------------------------------------------
test('weather-info map renders 1280x720 for a prefecture area', async () => {
  const png = await buildWeatherInfoMapPng(weatherEvent(), REGIONS, null);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

test('weather-info map is not fabricated for unresolvable areas', async () => {
  const png = await buildWeatherInfoMapPng(
    weatherEvent({areas: ['全国']}),
    REGIONS,
    null,
  );
  assert.equal(png, null);
});

// ------------------------------------------
// 📡 MapService の配線
// ------------------------------------------
test('MapService attaches maps for the three newly covered kinds', async () => {
  const fixtures: Record<string, unknown> = {
    'eew-polygons': {regions: REGIONS},
    municipalities: {municipalities: MUNICIPALITIES},
    'municipality-polygons': {municipalities: MUNI_POLYGONS},
    'primary-areas': null,
  };
  const cache = {
    get: async (name: string) => fixtures[name] ?? null,
  } as unknown as MasterCache;
  const startup: MasterData = {
    index: [],
    stations: [],
    stationPrefs: {},
    loadedAt: null,
  };
  const service = new MapService(cache, () => startup);
  const power = await service.generate(powerEvent());
  assert.equal(power?.name, 'power-outage-map.png');
  const telecom = await service.generate(telecomEvent());
  assert.equal(telecom?.name, 'telecom-outage-map.png');
  const weather = await service.generate(weatherEvent());
  assert.equal(weather?.name, 'weather-info-map.png');
});
