// ==========================================
// 🧪 竜巻・大雨・熱中症・洪水レポートマップのテスト
// ==========================================
// 📌 竜巻注意情報 / 記録的短時間大雨情報 / 線状降水帯 /
// 熱中症警戒アラート / 指定河川洪水予報の、純粋部品（地点解決・
// 河川解決・パネル項目）と生成の成否を固定する。フィクスチャ
// は ATLAS の実フィクスチャ（VPOA50 / VPFJ50 / VXKO / WBGT）
// と保持イベントの形に合わせた。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFloodMapPng,
  floodPanelItems,
  floodSeverityColor,
  mainLineCluster,
  resolveRiverLines,
  riverAnchors,
  type RiversMaster,
} from '../src/render/maps/flood-map.js';
import {
  amedasDecimal,
  buildHeatMapPng,
  heatPanelItems,
  heatStationPoints,
  resolveAmedasStation,
  resolveHeatStations,
  wbgtBandColor,
  wbgtMarkerLabel,
  type AmedasMaster,
} from '../src/render/maps/heat-map.js';
import {
  buildLinearRainMapPng,
  linearRainPanelItems,
} from '../src/render/maps/linear-rain-map.js';
import {
  buildRecordRainMapPng,
  recordRainHeroLabel,
  recordRainPanelItems,
} from '../src/render/maps/record-rain-map.js';
import {rainfallGaugeSpec} from '../src/render/maps/rainfall-gauge.js';
import {
  buildTornadoMapPng,
  tornadoPanelItems,
} from '../src/render/maps/tornado-map.js';
import type {RegionPolygons} from '../src/render/maps/region-fill.js';
import type {
  FloodEvent,
  HeatEvent,
  LinearRainEvent,
  RecordRainEvent,
  TornadoEvent,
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
  石川県能登: {code: 1, pref: '石川県', polygons: square(136, 37)},
  石川県加賀: {code: 2, pref: '石川県', polygons: square(136, 36)},
  京都府南部: {code: 3, pref: '京都', polygons: square(135.5, 34.8)},
  京都府北部: {code: 4, pref: '京都', polygons: square(135.3, 35.4)},
  福岡県福岡: {code: 5, pref: '福岡県', polygons: square(130.3, 33.5)},
  福岡県北九州: {code: 6, pref: '福岡県', polygons: square(130.8, 33.8)},
  和歌山県北部: {code: 7, pref: '和歌山県', polygons: square(135, 34)},
  // 📌 南部は友ケ島（134.998, 34.28）を含む範囲にする
  和歌山県南部: {code: 8, pref: '和歌山県', polygons: square(134.5, 33.8, 1.2)},
};

const BASE = {
  source: 'jma-xml',
  sources: ['jma-xml'],
  receivedAt: '2026-11-29T00:00:00.000Z',
  updatedAt: '2026-11-29T00:00:00.000Z',
};

// ------------------------------------------
// 🌪️ 竜巻注意情報
// ------------------------------------------
function tornadoEvent(patch: Partial<TornadoEvent> = {}): TornadoEvent {
  return {
    ...BASE,
    kind: 'tornado',
    key: 'tornado:京都地方気象台:2026-11-29T04:02:00+09:00',
    office: '京都地方気象台',
    areas: ['京都府'],
    reportDatetime: '2026-11-29T04:02:00+09:00',
    time: '2026-11-29T04:02:00+09:00',
    validUntil: '2026-11-29T05:10:00+09:00',
    headline:
      '京都府北部は、竜巻などの激しい突風が発生しやすい気象状況になっています。',
    text: '',
    witnessed: true,
    ...patch,
  } as TornadoEvent;
}

test('tornadoPanelItems: 目撃情報がある場合だけ目撃の項目が付く', () => {
  const withWitness = tornadoPanelItems(tornadoEvent());
  assert.ok(
    withWitness.some(i => i.label === '目撃情報' && i.values[0] === 'あり'),
  );
  const without = tornadoPanelItems(tornadoEvent({witnessed: false}));
  assert.ok(!without.some(i => i.label === '目撃情報'));
});

test('tornadoPanelItems: 未解決の対象地域があると注記が付く', () => {
  const areas = tornadoPanelItems(tornadoEvent(), 1).find(
    i => i.label === '対象地域',
  );
  assert.equal(areas?.note, '対象地域1件は区域を特定できず表示していません');
  const clean = tornadoPanelItems(tornadoEvent(), 0).find(
    i => i.label === '対象地域',
  );
  assert.equal(clean?.note, undefined);
});

test('buildTornadoMapPng: 都道府県名の対象地域でも PNG を返し、解決不能なら null', async () => {
  const png = await buildTornadoMapPng(tornadoEvent(), REGIONS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  assert.equal(
    await buildTornadoMapPng(
      tornadoEvent({areas: ['存在しない地域']}),
      REGIONS,
    ),
    null,
  );
  assert.equal(await buildTornadoMapPng(tornadoEvent(), null), null);
});

// ------------------------------------------
// 🌧️ 記録的短時間大雨情報
// ------------------------------------------
function recordRainEvent(
  patch: Partial<RecordRainEvent> = {},
): RecordRainEvent {
  return {
    ...BASE,
    kind: 'record-rain',
    key: 'record-rain:金沢地方気象台:2018-10-19T10:00:00+09:00',
    office: '金沢地方気象台',
    areas: ['能登'],
    station: '珠洲市付近',
    rainfallMm: 100,
    rainfallLabel: '約１００ミリ',
    rainfallType: 'analysis',
    reportDatetime: '2018-10-19T10:00:00+09:00',
    time: '2018-10-19T10:00:00+09:00',
    headline: '石川県能登では、記録的な大雨となっています。',
    text: '',
    ...patch,
  } as RecordRainEvent;
}

test('recordRainHeroLabel: 原文ラベル優先、無ければ数値から作る', () => {
  assert.equal(recordRainHeroLabel(recordRainEvent()), '約１００ミリ');
  assert.equal(
    recordRainHeroLabel(recordRainEvent({rainfallLabel: null})),
    '約100ミリ',
  );
  assert.equal(
    recordRainHeroLabel(
      recordRainEvent({rainfallLabel: null, rainfallMm: null}),
    ),
    '記録的短時間大雨',
  );
});

test('buildRecordRainMapPng: 細分区域名（能登）で PNG、対象地域なしは null', async () => {
  const png = await buildRecordRainMapPng(recordRainEvent(), REGIONS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  assert.equal(
    await buildRecordRainMapPng(recordRainEvent({areas: []}), REGIONS),
    null,
  );
});

test('recordRainPanelItems: 未解決の対象地域があると注記が付く', () => {
  const areas = recordRainPanelItems(recordRainEvent(), 2).find(
    i => i.label === '対象地域',
  );
  assert.equal(areas?.note, '対象地域2件は区域を特定できず表示していません');
  const clean = recordRainPanelItems(recordRainEvent(), 0).find(
    i => i.label === '対象地域',
  );
  assert.equal(clean?.note, undefined);
});

test('rainfallGaugeSpec: 絶対スケールと目安線（50/80/100mm）', () => {
  const spec = rainfallGaugeSpec(100);
  assert.ok(spec);
  assert.equal(spec.min, 0);
  assert.equal(spec.max, 120);
  assert.deepEqual(
    spec.boundaries.map(b => [b.value, b.label]),
    [
      [50, '50mm'],
      [80, '80mm'],
      [100, '100mm'],
    ],
  );
  assert.equal(spec.currentLabel, '現在 100mm');
  // 📌 100mm 超は現在値がスケール内に入るよう上限を広げる
  const big = rainfallGaugeSpec(150);
  assert.equal(big?.max, 180);
  assert.ok(big && big.current < big.max);
  // 📌 数値でなければ null（通常表示へ倒す）
  assert.equal(rainfallGaugeSpec(null), null);
  assert.equal(rainfallGaugeSpec(undefined), null);
});

test('recordRainPanelItems: 雨量が数値ならゲージ、無ければ通常表示', () => {
  const items = recordRainPanelItems(recordRainEvent());
  const gauge = items.find(i => i.label === '雨量');
  assert.ok(gauge);
  assert.equal(gauge.kind, 'gauge');
  assert.equal(gauge.gauge?.current, 100);
  // 📌 ヒーローの原文表記は
  assert.equal(items[0].values[0], '約１００ミリ');
  const noValue = recordRainPanelItems(
    recordRainEvent({rainfallMm: null, rainfallLabel: '約１００ミリ'}),
  );
  assert.equal(
    noValue.find(i => i.label === '雨量'),
    undefined,
  );
});

test('buildRecordRainMapPng: 雨量なし（原文のみ）でも PNG になる', async () => {
  const png = await buildRecordRainMapPng(
    recordRainEvent({rainfallMm: null}),
    REGIONS,
  );
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

// ------------------------------------------
// 🌧️ 線状降水帯
// ------------------------------------------
function linearRainEvent(
  patch: Partial<LinearRainEvent> = {},
): LinearRainEvent {
  return {
    ...BASE,
    kind: 'linear-rain',
    key: 'linear-rain:福岡管区気象台:2026-07-10T11:35:00+09:00',
    office: '福岡管区気象台',
    title: '顕著な大雨に関する福岡県気象情報',
    areas: ['福岡県'],
    reportDatetime: '2026-07-10T11:35:00+09:00',
    time: '2026-07-10T11:35:00+09:00',
    headline: '福岡県では、線状降水帯が発生しています。',
    text: '',
    ...patch,
  } as LinearRainEvent;
}

test('buildLinearRainMapPng: 対象地域があれば PNG、空なら null（推測しない）', async () => {
  const png = await buildLinearRainMapPng(linearRainEvent(), REGIONS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  assert.equal(
    await buildLinearRainMapPng(linearRainEvent({areas: []}), REGIONS),
    null,
  );
});

test('linearRainPanelItems: 長い対象地域リストは項目の境界で「ほかN件」になる', () => {
  // 📌 実在の細分区域名だけを使った長いリスト。2行制限で
  // 単語の途中で「…」にしないこと（警報パネルと同じ規則）
  const areas = [
    '石狩地方',
    '空知地方',
    '後志地方',
    '胆振地方',
    '日高地方',
    '渡島地方',
    '檜山地方',
    '上川地方',
    '留萌地方',
    '宗谷地方',
    'オホーツク地方',
    '十勝地方',
    '釧路地方',
    '根室地方',
  ];
  const item = linearRainPanelItems(linearRainEvent({areas}), 0).find(
    i => i.label === '対象地域',
  );
  assert.ok(item);
  const value = item.values[0];
  assert.ok(!value.includes('…'));
  const tail = value.match(/、ほか(\d+)件$/);
  assert.ok(tail, `末尾が「ほかN件」になっていない: ${value}`);
  const kept = value.slice(0, -tail[0].length).split('、');
  assert.ok(kept.length + Number(tail[1]) === areas.length);
  for (const k of kept) assert.ok(areas.includes(k), `途中で切れた項目: ${k}`);
});

test('linearRainPanelItems: 未解決の対象地域があると注記が付く', () => {
  const areas = linearRainPanelItems(linearRainEvent(), 1).find(
    i => i.label === '対象地域',
  );
  assert.equal(areas?.note, '対象地域1件は区域を特定できず表示していません');
  const clean = linearRainPanelItems(linearRainEvent(), 0).find(
    i => i.label === '対象地域',
  );
  assert.equal(clean?.note, undefined);
});

// ------------------------------------------
// 🌡️ 熱中症警戒アラート
// ------------------------------------------
const AMEDAS: AmedasMaster = {
  '65036': {kjName: '友ケ島', lat: [34, 16.8], lon: [134, 59.9]},
  // 📌 同名の遠方観測所（区域内優先の確認用）
  '99999': {kjName: '友ケ島', lat: [40, 0], lon: [140, 0]},
  '62046': {kjName: '和歌山', lat: [34, 13.7], lon: [135, 9.9]},
};

function heatEvent(patch: Partial<HeatEvent> = {}): HeatEvent {
  return {
    ...BASE,
    kind: 'heat',
    key: 'heat:300000:2026-08-15',
    areaCode: '300000',
    areaName: '和歌山県',
    prefName: '和歌山県',
    level: 1,
    levelName: '熱中症警戒アラート',
    target1: {date: '2026/08/15', flag: 0},
    target2: {date: '2026/08/16', flag: 1},
    maxWbgt: 33,
    maxWbgtStation: '友ケ島',
    reportDatetime: '2026-08-15T17:00:00+09:00',
    time: '2026-08-15T17:00:00+09:00',
    released: false,
    ...patch,
  } as HeatEvent;
}

test('amedasDecimal: [度, 分] を十進度へ変換する', () => {
  assert.ok(Math.abs((amedasDecimal([34, 16.8]) ?? 0) - 34.28) < 1e-9);
  assert.equal(amedasDecimal(undefined), null);
  assert.equal(amedasDecimal([34] as unknown as [number, number]), null);
});

test('resolveAmedasStation: 同名は対象区域内を優先する', () => {
  const matched = ['和歌山県北部', '和歌山県南部'];
  const station = resolveAmedasStation(AMEDAS, '友ケ島', REGIONS, matched);
  assert.ok(station);
  assert.ok(Math.abs(station.lat - 34.28) < 1e-9);
  assert.ok(Math.abs(station.lon - (134 + 59.9 / 60)) < 1e-9);
  assert.equal(
    resolveAmedasStation(AMEDAS, '存在しない地点', REGIONS, matched),
    null,
  );
  assert.equal(resolveAmedasStation(null, '友ケ島', REGIONS, matched), null);
});

test('heatPanelItems: 日最高 WBGT がヒーローになる', () => {
  const items = heatPanelItems(heatEvent());
  assert.equal(items[0].kind, 'big');
  assert.equal(items[0].values[0], '33');
  const noWbgt = heatPanelItems(
    heatEvent({maxWbgt: null, maxWbgtStation: null}),
  );
  assert.equal(noWbgt[0].kind, 'grade');
  assert.equal(noWbgt[0].values[0], '熱中症警戒アラート');
});

test('heatPanelItems: 未解決地点と未描画の最高地点が注記される', () => {
  const withUnresolved = heatPanelItems(heatEvent(), {
    unresolvedStationCount: 2,
  });
  assert.ok(
    withUnresolved
      .find(i => i.label === '最高地点')
      ?.note?.includes('2地点は位置を特定できず表示していません'),
  );
  const undrawn = heatPanelItems(heatEvent(), {maxStationUndrawn: true});
  assert.ok(
    undrawn
      .find(i => i.label === '最高地点')
      ?.note?.includes('最高地点は位置を特定できず表示していません'),
  );
  const clean = heatPanelItems(heatEvent());
  assert.equal(clean.find(i => i.label === '最高地点')?.note, undefined);
});

test('buildHeatMapPng: 都道府県塗り＋地点マーカーで PNG、どちらも無ければ null', async () => {
  const png = await buildHeatMapPng(heatEvent(), REGIONS, AMEDAS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  const none = await buildHeatMapPng(
    heatEvent({
      prefName: '存在しない県',
      areaName: '存在しない県',
      maxWbgtStation: null,
    }),
    REGIONS,
    AMEDAS,
  );
  assert.equal(none, null);
});

test('wbgtBandColor: WBGT の帯で色が変わる', () => {
  assert.equal(wbgtBandColor(33), '#d32f2f');
  assert.equal(wbgtBandColor(31), '#d32f2f');
  assert.equal(wbgtBandColor(30), '#ef6c00');
  assert.equal(wbgtBandColor(28), '#ef6c00');
  assert.equal(wbgtBandColor(27), '#fdd835');
  assert.equal(wbgtBandColor(25), '#fdd835');
  assert.equal(wbgtBandColor(24), '#42a5f5');
  assert.equal(wbgtBandColor(21), '#42a5f5');
  assert.equal(wbgtBandColor(20), '#90a4ae');
});

test('wbgtMarkerLabel: ドットに収まる表記だけを返す', () => {
  assert.equal(wbgtMarkerLabel(33), '33');
  assert.equal(wbgtMarkerLabel(9), '9');
  // 📌 小数1桁は4文字になりドット径を超えるため出さない
  assert.equal(wbgtMarkerLabel(27.5), '');
});

test('resolveHeatStations: 解決できた地点だけをイベント順で返す', () => {
  const matched = ['和歌山県北部', '和歌山県南部'];
  const resolved = resolveHeatStations(
    AMEDAS,
    heatEvent({
      stations: [
        {name: '友ケ島', wbgt: 33},
        {name: '和歌山', wbgt: 27},
        {name: '存在しない地点', wbgt: 30},
      ],
    }),
    REGIONS,
    matched,
  );
  assert.equal(resolved.length, 2);
  // 📌 友ケ島は同名の遠方観測所ではなく対象区域内の観測所に解決する
  assert.equal(resolved[0].name, '友ケ島');
  assert.ok(Math.abs(resolved[0].lat - 34.28) < 1e-9);
  assert.equal(resolved[0].wbgt, 33);
  assert.equal(resolved[1].name, '和歌山');
  assert.equal(resolved[1].wbgt, 27);
  // 📌 地点別値が無いイベントでは空 (1点表示へ倒れる)
  assert.deepEqual(
    resolveHeatStations(AMEDAS, heatEvent(), REGIONS, matched),
    [],
  );
  assert.deepEqual(
    resolveHeatStations(null, heatEvent(), REGIONS, matched),
    [],
  );
});

test('heatStationPoints: 帯色と値ラベルを持ち、最高地点が大きい', () => {
  const points = heatStationPoints([
    {name: '友ケ島', lat: 34.28, lon: 134.998, wbgt: 33},
    {name: '和歌山', lat: 34.228, lon: 135.165, wbgt: 27},
  ]);
  assert.equal(points.length, 2);
  assert.equal(points[0].radius, 12);
  assert.equal(points[0].color, '#d32f2f');
  assert.equal(points[0].markerLabel, '33');
  assert.ok(points[0].rank > points[1].rank);
  assert.equal(points[1].radius, 10);
  assert.equal(points[1].color, '#fdd835');
  assert.equal(points[1].darkLabel, true);
  assert.equal(points[1].markerLabel, '27');
});

test('buildHeatMapPng: 地点別 WBGT があれば全地点ドットで PNG', async () => {
  const png = await buildHeatMapPng(
    heatEvent({
      stations: [
        {name: '友ケ島', wbgt: 33},
        {name: '和歌山', wbgt: 27},
      ],
    }),
    REGIONS,
    AMEDAS,
  );
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

// ------------------------------------------
// 🏞️ 指定河川洪水予報
// ------------------------------------------
const RIVERS: RiversMaster['rivers'] = {
  小貝川: {
    lines: [
      [
        [139.95, 36.3],
        [139.98, 36.1],
        [140.02, 35.95],
      ],
      [
        [140.0, 36.05],
        [140.05, 35.9],
      ],
    ],
  },
};

function floodEvent(patch: Partial<FloodEvent> = {}): FloodEvent {
  return {
    ...BASE,
    kind: 'flood',
    key: 'flood:下館河川事務所 水戸地方気象台:小貝川:小貝川',
    office: '下館河川事務所 水戸地方気象台',
    river: '小貝川',
    rivers: ['小貝川'],
    area: '小貝川',
    category: '氾濫警戒情報',
    categoryCode: '30',
    severity: 3,
    cancelled: false,
    reportDatetime: '2026-08-29T09:10:00+09:00',
    time: '2026-08-29T09:10:00+09:00',
    title: '小貝川氾濫警戒情報',
    headline: '小貝川の三谷水位観測所では、氾濫危険水位に到達する見込みです。',
    text: '',
    stations: [{name: '三谷', waterLevel: '4.20', condition: '上昇'}],
    ...patch,
  } as FloodEvent;
}

test('floodPanelItems: 未描画の河川があると対象河川に注記が付く', () => {
  const rivers = floodPanelItems(floodEvent(), 1).find(
    i => i.label === '対象河川',
  );
  assert.equal(rivers?.note, '対象河川1件は特定できず表示していません');
  const clean = floodPanelItems(floodEvent(), 0).find(
    i => i.label === '対象河川',
  );
  assert.equal(clean?.note, undefined);
});

test('resolveRiverLines: マスターにある河川だけを返す', () => {
  const hit = resolveRiverLines(floodEvent(), RIVERS);
  assert.equal(hit.length, 1);
  assert.equal(hit[0].name, '小貝川');
  assert.deepEqual(
    resolveRiverLines(floodEvent({river: '存在しない川', rivers: []}), RIVERS),
    [],
  );
  assert.deepEqual(resolveRiverLines(floodEvent(), null), []);
});

test('mainLineCluster: 同名の別河川（遠方の線）を除き、主クラスタだけを残す', () => {
  const lines: [number, number][][] = [
    [
      [139.95, 36.3],
      [139.98, 36.1],
    ],
    [
      [140.0, 36.05],
      [140.05, 35.9],
    ],
    // 📌 同名の別河川（愛媛県付近。実マスターの小貝川に混入がある）
    [
      [132.87, 33.24],
      [132.86, 33.23],
    ],
  ];
  const main = mainLineCluster(lines);
  assert.equal(main.length, 2);
  assert.ok(main.every(l => l[0][0] > 139));
  // 📌 クラスタが1つだけなら全線そのまま
  assert.equal(mainLineCluster(lines.slice(0, 2)).length, 2);
});

test('riverAnchors: 線群の外接矩形の四隅を返す', () => {
  const anchors = riverAnchors(resolveRiverLines(floodEvent(), RIVERS));
  assert.equal(anchors.length, 4);
  const lats = anchors.map(a => a.lat);
  const lons = anchors.map(a => a.lon);
  assert.equal(Math.min(...lats), 35.9);
  assert.equal(Math.max(...lats), 36.3);
  assert.equal(Math.min(...lons), 139.95);
  assert.equal(Math.max(...lons), 140.05);
});

test('floodSeverityColor: 段階と解除の色', () => {
  assert.equal(floodSeverityColor(floodEvent({severity: 5})), '#8e24aa');
  assert.equal(floodSeverityColor(floodEvent({severity: 4})), '#d32f2f');
  assert.equal(floodSeverityColor(floodEvent({severity: 3})), '#ef6c00');
  assert.equal(floodSeverityColor(floodEvent({severity: 2})), '#f9a825');
  assert.equal(
    floodSeverityColor(floodEvent({severity: 0, cancelled: true})),
    '#43a047',
  );
});

test('buildFloodMapPng: 河川が引ければ PNG、引けなければ null', async () => {
  const png = await buildFloodMapPng(floodEvent(), RIVERS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  assert.equal(
    await buildFloodMapPng(
      floodEvent({river: '存在しない川', rivers: []}),
      RIVERS,
    ),
    null,
  );
  assert.equal(await buildFloodMapPng(floodEvent(), null), null);
});
