// ==========================================
// 🧪 津波・台風・熱中症のゲージのテスト
// ==========================================
import assert from 'node:assert/strict';
import test from 'node:test';
import {OVERVIEW_Y, fittedPanelBottom} from '../src/render/maps/core.js';
import {
  buildHeatMapPng,
  heatPanelItems,
  heatWbgtGaugeSpec,
  wbgtBandColor,
  type AmedasMaster,
} from '../src/render/maps/heat-map.js';
import type {RegionPolygons} from '../src/render/maps/region-fill.js';
import {
  buildTsunamiMapPng,
  tsunamiGaugeSpec,
  tsunamiMaxHeightArea,
  tsunamiPanelItems,
} from '../src/render/maps/tsunami-map.js';
import {
  buildTyphoonMapPng,
  typhoonPanelItems,
  typhoonPressureGaugeSpec,
  typhoonWindGaugeSpec,
} from '../src/render/maps/typhoon-map.js';
import type {
  HeatEvent,
  TsunamiEvent,
  TyphoonEvent,
} from '../src/domain/types.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};

// ------------------------------------------
// 🌊 津波
// ------------------------------------------
const TSUNAMI_ZONES = {
  岩手県沿岸: {code: 1, lat: 39.0, lon: 141.9, stations: 5},
  宮城県沿岸: {code: 2, lat: 38.3, lon: 141.0, stations: 6},
};

function tsunami(over: Partial<TsunamiEvent> = {}): TsunamiEvent {
  return {
    ...BASE,
    kind: 'tsunami',
    key: 'ts',
    time: '2026/11/28 07:35:00',
    cancelled: false,
    grade: 'Warning',
    areas: [
      {
        name: '岩手県沿岸',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '宮城県沿岸',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
    ],
    ...over,
  } as TsunamiEvent;
}

test('tsunamiGaugeSpec: 最大区域が主値になり、区分の境界と色が並ぶ', () => {
  const spec = tsunamiGaugeSpec(tsunami());
  assert.ok(spec);
  assert.equal(spec.current, 3);
  assert.equal(spec.currentLabel, '最大 3m');
  // 📐 現在値 3m の次の上限は 5m。境界はスケール内（1・3）のみ
  assert.equal(spec.min, 0);
  assert.equal(spec.max, 5);
  assert.equal(spec.baseColor, '#fdd835');
  assert.deepEqual(
    spec.boundaries.map(b => [b.value, b.label, b.color]),
    [
      [1, '注意報 1m', '#e53935'],
      [3, '警報 3m', '#8e24aa'],
    ],
  );
  assert.equal(spec.markers, undefined);
  assert.deepEqual(tsunamiMaxHeightArea(tsunami()), {
    name: '岩手県沿岸',
    value: 3,
  });
});

test('tsunamiGaugeSpec: 境界ちょうどの値と 10m 超のスケール', () => {
  const atOne = tsunamiGaugeSpec(
    tsunami({
      grade: 'Watch',
      areas: [
        {
          name: '宮城県沿岸',
          grade: 'Watch',
          maxHeightLabel: '1m',
          maxHeightValue: 1,
          arrivalLabel: null,
          firstHeightCondition: null,
        },
      ],
    }),
  );
  assert.ok(atOne);
  assert.equal(atOne.current, 1);
  assert.equal(atOne.max, 3);
  assert.deepEqual(
    atOne.boundaries.map(b => b.value),
    [1],
  );

  const huge = tsunamiGaugeSpec(
    tsunami({
      grade: 'MajorWarning',
      areas: [
        {
          name: '岩手県沿岸',
          grade: 'MajorWarning',
          maxHeightLabel: '10m超',
          maxHeightValue: 10,
          arrivalLabel: null,
          firstHeightCondition: null,
        },
      ],
    }),
  );
  assert.ok(huge);
  assert.equal(huge.max, 15);
  assert.deepEqual(
    huge.boundaries.map(b => b.value),
    [1, 3, 5, 10],
  );
});

test('tsunamiGaugeSpec: 観測最大値が副マーカーになる（数値が無い観測は無視）', () => {
  const spec = tsunamiGaugeSpec(
    tsunami({
      observations: [
        {
          station: '大船渡',
          observedAt: '2026/11/28 08:10:00',
          height: 0.5,
          heightLabel: '0.5m',
          offshore: false,
        },
        {
          station: '久慈',
          observedAt: '2026/11/28 08:12:00',
          height: null,
          heightLabel: '微弱',
          offshore: false,
        },
        {
          station: '宮古',
          observedAt: '2026/11/28 08:15:00',
          height: 0.8,
          heightLabel: '0.8m',
          offshore: false,
        },
      ],
    }),
  );
  assert.ok(spec);
  assert.deepEqual(spec.markers, [
    {value: 0.8, label: '観測 0.8m', color: '#4dd0e1'},
  ]);
});

test('tsunamiGaugeSpec: 予想高さの数値が無ければ null（通常表示に戻す）', () => {
  const noValues = tsunami({
    areas: [
      {
        name: '岩手県沿岸',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: null,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
    ],
  });
  assert.equal(tsunamiGaugeSpec(noValues), null);
  const items = tsunamiPanelItems(noValues, {plottedCount: 1});
  assert.ok(!items.some(i => i.kind === 'gauge'));
});

test('tsunamiPanelItems: ゲージは最大区域名を添え、数値項目も残る', () => {
  const items = tsunamiPanelItems(tsunami(), {plottedCount: 2});
  const labels = items.map(i => i.label);
  assert.ok(labels.includes('予想される高さ'));
  const gauge = items.find(i => i.kind === 'gauge');
  assert.ok(gauge);
  assert.equal(gauge.label, '予想高さ');
  assert.equal(gauge.sub, '岩手県沿岸');
  assert.ok(fittedPanelBottom(items) <= OVERVIEW_Y);
});

test('buildTsunamiMapPng: ゲージつきでも PNG が生成される', async () => {
  const png = await buildTsunamiMapPng(
    tsunami({
      observations: [
        {
          station: '大船渡',
          observedAt: '2026/11/28 08:10:00',
          height: 0.5,
          heightLabel: '0.5m',
          offshore: false,
        },
      ],
    }),
    TSUNAMI_ZONES,
    null,
  );
  assert.ok(png);
  assert.ok(png.length > 0);
});

// ------------------------------------------
// 🌀 台風
// ------------------------------------------
function typhoonEvent(patch: Partial<TyphoonEvent> = {}): TyphoonEvent {
  return {
    ...BASE,
    kind: 'typhoon',
    key: 'typhoon:10',
    source: 'jma',
    sources: ['jma'],
    number: '10',
    name: '台風第10号',
    englishName: 'SANBA',
    lat: 20.5,
    lon: 130.0,
    pressureHpa: 985,
    maxWindMs: 35,
    lines: ['・台風第10号'],
    fields: {position: '北緯20.5度 東経130.0度付近'},
    time: '2026/11/28 07:00:00',
    ...patch,
  } as TyphoonEvent;
}

test('typhoonPressureGaugeSpec: 単帯スケールに現在値。範囲外は広げる', () => {
  const spec = typhoonPressureGaugeSpec(typhoonEvent());
  assert.ok(spec);
  assert.equal(spec.min, 880);
  assert.equal(spec.max, 1020);
  assert.deepEqual(spec.boundaries, []);
  assert.equal(spec.baseColor, '#00838f');
  assert.equal(spec.current, 985);
  assert.equal(spec.currentLabel, '985 hPa');
  assert.equal(spec.compact, true);

  const deep = typhoonPressureGaugeSpec(typhoonEvent({pressureHpa: 870}));
  assert.ok(deep);
  assert.equal(deep.min, 860);
  assert.equal(
    typhoonPressureGaugeSpec(typhoonEvent({pressureHpa: null})),
    null,
  );
});

test('typhoonWindGaugeSpec: 強さ階級の境界（33/44/54）と色が並ぶ', () => {
  const spec = typhoonWindGaugeSpec(typhoonEvent());
  assert.ok(spec);
  assert.equal(spec.min, 15);
  assert.equal(spec.max, 60);
  assert.equal(spec.current, 35);
  assert.equal(spec.currentLabel, '35 m/s');
  assert.equal(spec.compact, true);
  assert.deepEqual(
    spec.boundaries.map(b => [b.value, b.label, b.color]),
    [
      [33, '強い 33m/s', '#ef6c00'],
      [44, '非常に強い 44m/s', '#d32f2f'],
      [54, '猛烈な 54m/s', '#8e24aa'],
    ],
  );
  // 📌 境界ちょうど（54 = 猛烈なの下限）でもスケール内に収まる
  const at54 = typhoonWindGaugeSpec(typhoonEvent({maxWindMs: 54}));
  assert.ok(at54);
  assert.equal(at54.current, 54);
  assert.ok(at54.max > 54);
  assert.equal(typhoonWindGaugeSpec(typhoonEvent({maxWindMs: null})), null);
});

test('typhoonPanelItems: 気圧・風速はゲージ項目になり、数値はラベルに残る', () => {
  const items = typhoonPanelItems(typhoonEvent(), {lat: 20.5, lon: 130.0});
  const pressure = items.find(i => i.label === '中心気圧');
  const wind = items.find(i => i.label === '最大風速');
  assert.equal(pressure?.kind, 'gauge');
  assert.equal(pressure?.gauge?.currentLabel, '985 hPa');
  assert.equal(wind?.kind, 'gauge');
  assert.equal(wind?.gauge?.currentLabel, '35 m/s');
  assert.ok(fittedPanelBottom(items) <= OVERVIEW_Y);
  // 📐 名称（SANBA）が無い形では中心位置まで収まる
  const noName = typhoonPanelItems(
    typhoonEvent({englishName: null, name: null}),
    {
      lat: 20.5,
      lon: 130.0,
    },
  );
  assert.ok(noName.some(i => i.label === '中心位置'));
  assert.ok(fittedPanelBottom(noName) <= OVERVIEW_Y);

  const missing = typhoonPanelItems(
    typhoonEvent({pressureHpa: null, maxWindMs: null}),
    {
      lat: 20.5,
      lon: 130.0,
    },
  );
  assert.ok(!missing.some(i => i.kind === 'gauge'));
  assert.ok(
    !missing.some(i => i.label === '中心気圧' || i.label === '最大風速'),
  );
});

test('buildTyphoonMapPng: 2本のスケールつきでも PNG が生成される', async () => {
  const png = await buildTyphoonMapPng(typhoonEvent());
  assert.ok(png);
  assert.ok(png.length > 0);
});

// ------------------------------------------
// 🌡️ 熱中症
// ------------------------------------------
function square(lon: number, lat: number, size = 0.8): [number, number][][][] {
  return [
    [
      [
        [lon, lat],
        [lon + size, lat],
        [lon + size, lat + size],
        [lon, lat + size],
        [lon, lat],
      ],
    ],
  ];
}

const REGIONS: RegionPolygons = {
  和歌山県北部: {code: 7, pref: '和歌山県', polygons: square(135, 34)},
  和歌山県南部: {code: 8, pref: '和歌山県', polygons: square(134.5, 33.8, 1.2)},
};

const AMEDAS: AmedasMaster = {
  '65036': {kjName: '友ケ島', lat: [34, 16.8], lon: [134, 59.9]},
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

test('heatWbgtGaugeSpec: WBGT の段階境界と帯色（wbgtBandColor と一致）が並ぶ', () => {
  const spec = heatWbgtGaugeSpec(heatEvent());
  assert.ok(spec);
  assert.equal(spec.min, 18.5);
  assert.equal(spec.max, 33.5);
  assert.equal(spec.baseColor, '#90a4ae');
  assert.equal(spec.current, 33);
  assert.equal(spec.currentLabel, '現在 33');
  assert.deepEqual(
    spec.boundaries.map(b => b.value),
    [21, 25, 28, 31],
  );
  // 🎨 各帯の色は、その帯に入った値のドット色と一致する
  assert.equal(spec.boundaries[0].color, wbgtBandColor(22));
  assert.equal(spec.boundaries[1].color, wbgtBandColor(26));
  assert.equal(spec.boundaries[2].color, wbgtBandColor(29));
  assert.equal(spec.boundaries[3].color, wbgtBandColor(32));
  assert.equal(spec.baseColor, wbgtBandColor(20));
});

test('heatWbgtGaugeSpec: 境界ちょうど（31）でも作れ、欠測・解除では null', () => {
  const at31 = heatWbgtGaugeSpec(heatEvent({maxWbgt: 31}));
  assert.ok(at31);
  assert.equal(at31.current, 31);
  assert.equal(heatWbgtGaugeSpec(heatEvent({maxWbgt: null})), null);
  assert.equal(heatWbgtGaugeSpec(heatEvent({released: true})), null);
});

test('heatPanelItems: ゲージはヒーローの直下に入り、数値項目も残る', () => {
  const items = heatPanelItems(heatEvent());
  assert.equal(items[0].kind, 'big');
  assert.equal(items[0].values[0], '33');
  assert.equal(items[1].kind, 'gauge');
  assert.equal(items[1].label, '暑さ指数');
  assert.ok(fittedPanelBottom(items) <= OVERVIEW_Y);

  const noWbgt = heatPanelItems(
    heatEvent({maxWbgt: null, maxWbgtStation: null}),
  );
  assert.ok(!noWbgt.some(i => i.kind === 'gauge'));
});

test('buildHeatMapPng: ゲージつきでも PNG が生成される', async () => {
  const png = await buildHeatMapPng(heatEvent(), REGIONS, AMEDAS);
  assert.ok(png);
  assert.ok(png.length > 0);
});
