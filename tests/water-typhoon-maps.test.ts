// ==========================================
// 🧪 台風・河川・ダム・土砂災害・避難情報レポートマップのテスト
// ==========================================
// 📌 台風 / 河川観測値 / ダム諸量 / 土砂災害警戒情報 / 避難情報
// の、純粋部品（市区町村解決・階段表記・パネル項目）と生成の
// 成否を固定する。フィクスチャは ATLAS の実フィクスチャ
// （targetTc / 川の防災情報 / VXWW50）と保持イベントの形に
// 合わせた。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDamMapPng,
  DAM_GAUGE_TRACK_COLOR,
  damGaugeSpec,
  damPanelItems,
  damStateColor,
} from '../src/render/maps/dam-map.js';
import {
  buildEvacuationMapPng,
  evacuationLadderSpec,
  evacuationMapCredit,
  evacuationPanelItems,
} from '../src/render/maps/evacuation-map.js';
import type {RiversMaster} from '../src/render/maps/flood-map.js';
import {
  normalizeMunicipalityCode,
  prefectureAnchors,
  resolveMunicipality,
  type MunicipalitiesMaster,
} from '../src/render/maps/municipalities.js';
import {
  buildRiverMapPng,
  riverGaugeSpec,
  riverPanelItems,
  riverThresholdLadder,
  riverValueLabel,
} from '../src/render/maps/river-map.js';
import {
  buildSedimentMapPng,
  sedimentPanelItems,
} from '../src/render/maps/sediment-map.js';
import {
  buildTyphoonMapPng,
  circlePolygon,
  haversineKm,
  maxWindRangeKm,
  typhoonCoord,
  typhoonFrameAnchors,
  typhoonFrameFor,
  typhoonHeroLabel,
  typhoonOverviewLines,
  typhoonPanelItems,
  typhoonPositionText,
  typhoonTrackAnchors,
  typhoonTrackPoints,
} from '../src/render/maps/typhoon-map.js';
import {destinationPoint} from '../src/render/maps/geo.js';
import {
  computeMapView,
  GAUGE_BODY_H,
  fittedPanelBottom,
  gaugeMarkerY,
  MAP_H,
  MAP_W,
  OVERVIEW_Y,
  planGaugeLabelYs,
  projectInView,
  TILE_SIZE,
  VIEW_MARGIN,
} from '../src/render/maps/core.js';
import type {
  DamEvent,
  EvacuationEvent,
  RiverEvent,
  SedimentEvent,
  TyphoonEvent,
} from '../src/domain/types.js';

// 📐 PNG の IHDR から寸法を読む
function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

const BASE = {
  source: 'jma-xml',
  sources: ['jma-xml'],
  receivedAt: '2026-11-30T00:00:00.000Z',
  updatedAt: '2026-11-30T00:00:00.000Z',
};

// 🏙️ テスト用の市区町村マスター（実マスターと同じ形）。
// 府中市は東京都と広島県に同名がある曖昧ケース用
const MUNICIPALITIES: MunicipalitiesMaster['municipalities'] = {
  '15504': {
    code: '15504',
    name: '刈羽村',
    prefCode: '15',
    prefName: '新潟県',
    lat: 37.4242,
    lon: 138.6268,
  },
  '15205': {
    code: '15205',
    name: '柏崎市',
    prefCode: '15',
    prefName: '新潟県',
    lat: 37.3282,
    lon: 138.6005,
  },
  '11219': {
    code: '11219',
    name: '上尾市',
    prefCode: '11',
    prefName: '埼玉県',
    lat: 35.9705,
    lon: 139.5816,
  },
  '12228': {
    code: '12228',
    name: '四街道市',
    prefCode: '12',
    prefName: '千葉県',
    lat: 35.6717,
    lon: 140.1791,
  },
  '13206': {
    code: '13206',
    name: '府中市',
    prefCode: '13',
    prefName: '東京都',
    lat: 35.6689,
    lon: 139.4777,
  },
  '34208': {
    code: '34208',
    name: '府中市',
    prefCode: '34',
    prefName: '広島県',
    lat: 34.5694,
    lon: 133.2364,
  },
};

// 🏞️ テスト用の河川マスター（多摩川下流の形を模した線）
const RIVERS: RiversMaster = {
  rivers: {
    多摩川: {
      lines: [
        [
          [139.4, 35.6],
          [139.55, 35.62],
          [139.68, 35.58],
          [139.78, 35.53],
        ],
      ],
    },
  },
};

// ------------------------------------------
// 🏙️ 市区町村マスターの解決
// ------------------------------------------
test('normalizeMunicipalityCode: 気象庁の7桁コードは先頭5桁の JIS コードになる', () => {
  assert.equal(normalizeMunicipalityCode('1550400'), '15504');
  assert.equal(normalizeMunicipalityCode('11219'), '11219');
  assert.equal(normalizeMunicipalityCode(''), null);
  assert.equal(normalizeMunicipalityCode(null), null);
  assert.equal(normalizeMunicipalityCode('1520'), null);
  assert.equal(normalizeMunicipalityCode('abcdef'), null);
});

test('resolveMunicipality: コード優先、次に都道府県つき名前一致', () => {
  // 📌 土砂災害の形（7桁コード）
  const byCode = resolveMunicipality(MUNICIPALITIES, {
    cityCode: '1550400',
    prefName: '新潟県',
    cityName: '刈羽村',
  });
  assert.equal(byCode?.code, '15504');
  // 📌 避難情報の形（コードなし県は名前で引く）
  const byName = resolveMunicipality(MUNICIPALITIES, {
    cityCode: '',
    prefCode: '12',
    prefName: '千葉県',
    cityName: '四街道市',
  });
  assert.equal(byName?.code, '12228');
  // 📌 コードがマスターに無ければ名前へ落ちる
  const fallback = resolveMunicipality(MUNICIPALITIES, {
    cityCode: '9999999',
    prefName: '新潟県',
    cityName: '柏崎市',
  });
  assert.equal(fallback?.code, '15205');
});

test('resolveMunicipality: 同名市区町村は都道府県の手がかりが無ければ採用しない', () => {
  assert.equal(resolveMunicipality(MUNICIPALITIES, {cityName: '府中市'}), null);
  const tokyo = resolveMunicipality(MUNICIPALITIES, {
    prefName: '東京都',
    cityName: '府中市',
  });
  assert.equal(tokyo?.code, '13206');
  const hiroshima = resolveMunicipality(MUNICIPALITIES, {
    prefCode: '34',
    cityName: '府中市',
  });
  assert.equal(hiroshima?.code, '34208');
  // 📌 都道府県が食い違う名前一致は採用しない
  assert.equal(
    resolveMunicipality(MUNICIPALITIES, {
      prefName: '新潟県',
      cityName: '四街道市',
    }),
    null,
  );
  assert.equal(
    resolveMunicipality(MUNICIPALITIES, {
      prefName: '新潟県',
      cityName: '存在しない市',
    }),
    null,
  );
  assert.equal(
    resolveMunicipality(null, {prefName: '新潟県', cityName: '刈羽村'}),
    null,
  );
});

test('prefectureAnchors: 都道府県の全市区町村の外接矩形の四隅を返す', () => {
  const anchors = prefectureAnchors(MUNICIPALITIES, '15');
  assert.equal(anchors.length, 4);
  const lats = anchors.map(a => a.lat);
  const lons = anchors.map(a => a.lon);
  assert.equal(Math.min(...lats), 37.3282);
  assert.equal(Math.max(...lats), 37.4242);
  assert.equal(Math.min(...lons), 138.6005);
  assert.equal(Math.max(...lons), 138.6268);
  assert.deepEqual(prefectureAnchors(MUNICIPALITIES, '99'), []);
  assert.deepEqual(prefectureAnchors(null, '15'), []);
});

// ------------------------------------------
// 🌀 台風
// ------------------------------------------
// 📌 ATLAS の実フィクスチャ（targetTc の台風第10号 SANBA）を
// ハブが変換した後の形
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
    fields: {
      englishName: 'SANBA',
      maxWindSpeed: 35,
      name: '台風第10号',
      position: '北緯20.5度 東経130.0度付近',
      pressure: 985,
      typhoonNumber: '10',
    },
    time: '',
    ...patch,
  };
}

test('typhoonCoord: 有効な座標だけを通し、(0, 0) は欠測として扱う', () => {
  assert.deepEqual(typhoonCoord(typhoonEvent()), {lat: 20.5, lon: 130.0});
  assert.equal(typhoonCoord(typhoonEvent({lat: null, lon: null})), null);
  assert.equal(typhoonCoord(typhoonEvent({lat: 0, lon: 0})), null);
  assert.equal(
    typhoonCoord(typhoonEvent({lat: undefined, lon: undefined})),
    null,
  );
});

test('typhoonHeroLabel: 番号優先、無ければ名称', () => {
  assert.equal(typhoonHeroLabel(typhoonEvent()), '台風第10号');
  assert.equal(
    typhoonHeroLabel(
      typhoonEvent({number: null, name: '熱帯低気圧a', englishName: null}),
    ),
    '熱帯低気圧a',
  );
});

test('typhoonPositionText: fields の position 原文を優先する', () => {
  const coord = {lat: 20.5, lon: 130.0};
  assert.equal(
    typhoonPositionText(typhoonEvent(), coord),
    '北緯20.5度 東経130.0度付近',
  );
  const fromLines = typhoonEvent({
    fields: {},
    lines: ['・台風第10号 北緯21.0度 東経131.0度付近'],
  });
  assert.match(typhoonPositionText(fromLines, coord), /北緯21\.0度/);
  const bare = typhoonEvent({fields: {}, lines: ['・台風第10号']});
  assert.match(typhoonPositionText(bare, coord), /北緯20\.5度/);
});

test('typhoonPanelItems: ヒーロー・中心気圧・最大風速・中心位置が並ぶ', () => {
  const items = typhoonPanelItems(typhoonEvent(), {lat: 20.5, lon: 130.0});
  assert.equal(items[0].values[0], '台風第10号');
  const labels = items.map(i => i.label);
  assert.ok(labels.includes('中心気圧'));
  assert.ok(labels.includes('最大風速'));
  assert.ok(labels.includes('中心位置'));
  const pressure = items.find(i => i.label === '中心気圧');
  // 📏 気圧はスケール項目になり、数値はゲージの現在値ラベルに残る
  assert.equal(pressure?.kind, 'gauge');
  assert.equal(pressure?.gauge?.currentLabel, '985 hPa');
});

test('typhoonFrameFor: 枠は台風位置が中心で、台風はビューのほぼ中央に出る', () => {
  // 📌 深い南（北緯12度）から日本近傍（北緯30度）まで、枠の
  // 中心は台風位置そのもので、四隅と台風が余白内に収まり、
  // 台風の投影位置はビューの中央付近になる（日本寄せ適応枠では
  // 南の台風ほど下端へ寄る）
  for (const coord of [
    {lat: 12.0, lon: 140.0},
    {lat: 20.5, lon: 130.0},
    {lat: 30.0, lon: 135.0},
  ]) {
    const frame = typhoonFrameFor(coord);
    assert.ok(
      Math.abs((frame.latMin + frame.latMax) / 2 - coord.lat) < 1e-9,
      `frame lat centre: ${JSON.stringify(coord)}`,
    );
    assert.ok(
      Math.abs((frame.lonMin + frame.lonMax) / 2 - coord.lon) < 1e-9,
      `frame lon centre: ${JSON.stringify(coord)}`,
    );
    const coords = [coord, ...typhoonFrameAnchors(frame)];
    const view = computeMapView(coords, MAP_W, MAP_H, TILE_SIZE, true);
    for (const c of coords) {
      const p = projectInView(view, c.lat, c.lon);
      assert.ok(
        p.x >= VIEW_MARGIN && p.x <= MAP_W - VIEW_MARGIN,
        `x out of frame: ${JSON.stringify(coord)}`,
      );
      assert.ok(
        p.y >= VIEW_MARGIN && p.y <= MAP_H - VIEW_MARGIN,
        `y out of frame: ${JSON.stringify(coord)}`,
      );
    }
    const centre = projectInView(view, coord.lat, coord.lon);
    assert.ok(
      Math.abs(centre.x - MAP_W / 2) <= 16,
      `marker x off centre: ${centre.x}`,
    );
    assert.ok(
      Math.abs(centre.y - MAP_H / 2) <= 16,
      `marker y off centre: ${centre.y}`,
    );
  }
});

test('buildTyphoonMapPng: 座標があれば PNG、無ければ null', async () => {
  const png = await buildTyphoonMapPng(typhoonEvent());
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  assert.equal(
    await buildTyphoonMapPng(typhoonEvent({lat: null, lon: null})),
    null,
  );
});

// 📌 ハブが台風ごとの詳細 JSON（TC2632 / 台風第26号 Surigae、
// 2026-09-26 実況+予報）から変換した予報点列の形
function typhoonForecastEvent(patch: Partial<TyphoonEvent> = {}): TyphoonEvent {
  return typhoonEvent({
    lat: 23.2,
    lon: 126.9,
    forecast: [
      {
        validTime: '2026-09-26T18:00:00+09:00',
        advancedHours: 0,
        lat: 23.2,
        lon: 126.9,
        circleRadiusKm: null,
        pressureHpa: 990,
        maxWindMs: 30,
        stormWarning: [{area: '全域', rangeKm: 55}],
        galeWarning: [
          {area: '南西', rangeKm: 280},
          {area: '北東', rangeKm: 220},
        ],
      },
      {
        validTime: '2026-09-27T06:00:00+09:00',
        advancedHours: 12,
        lat: 24.0,
        lon: 127.3,
        circleRadiusKm: 65,
        pressureHpa: 985,
        maxWindMs: 30,
        stormWarning: [{area: '全域', rangeKm: 120}],
        galeWarning: [],
      },
      {
        validTime: '2026-09-27T18:00:00+09:00',
        advancedHours: 24,
        lat: 25.1,
        lon: 128.2,
        circleRadiusKm: 95,
        pressureHpa: 975,
        maxWindMs: 35,
        stormWarning: [{area: '全域', rangeKm: 165}],
        galeWarning: [],
      },
    ],
    ...patch,
  });
}

test('typhoonTrackPoints: 予報点列を時刻順に整え、風域は最大半径へ畳む', () => {
  const points = typhoonTrackPoints(typhoonForecastEvent());
  assert.equal(points.length, 3);
  // 📍 実況: 予報円なし、暴風 55km、強風は方位別の最大 280km
  assert.equal(points[0].advancedHours, 0);
  assert.equal(points[0].circleRadiusKm, null);
  assert.equal(points[0].stormRadiusKm, 55);
  assert.equal(points[0].galeRadiusKm, 280);
  // ⭕ 予報: 予報円と暴風警戒域。強風域の発表は無いため null
  assert.equal(points[1].circleRadiusKm, 65);
  assert.equal(points[1].stormRadiusKm, 120);
  assert.equal(points[1].galeRadiusKm, null);
  assert.equal(points[2].stormRadiusKm, 165);
  // 📌 詳細が無いイベント・壊れた点は対象外
  assert.deepEqual(typhoonTrackPoints(typhoonEvent()), []);
  const shuffled = typhoonForecastEvent();
  shuffled.forecast = [
    shuffled.forecast![2],
    shuffled.forecast![0],
    shuffled.forecast![1],
  ];
  assert.deepEqual(
    typhoonTrackPoints(shuffled).map(p => p.advancedHours),
    [0, 12, 24],
  );
});

test('maxWindRangeKm: 最大半径を取り、無効な要素は無視する', () => {
  assert.equal(maxWindRangeKm(null), null);
  assert.equal(maxWindRangeKm([]), null);
  assert.equal(maxWindRangeKm([{area: '全域', rangeKm: 0}]), null);
  assert.equal(
    maxWindRangeKm([
      {area: '南西', rangeKm: 280},
      {area: '北東', rangeKm: 220},
    ]),
    280,
  );
});

test('destinationPoint / circlePolygon: 半径 km が測地距離と一致する', () => {
  const centre = {lat: 23.2, lon: 126.9};
  // 📍 真北へ 65km: 緯度は (65 / 6371) rad 分だけ増え、経度は不変
  const north = destinationPoint(centre, 0, 65);
  assert.ok(
    Math.abs(north.lat - (23.2 + (65 / 6371) * (180 / Math.PI))) < 0.001,
  );
  assert.ok(Math.abs(north.lon - 126.9) < 0.001);
  assert.ok(Math.abs(haversineKm(centre, north) - 65) < 0.05);
  // ⭕ 円の全頂点が中心から半径ちょうどの測地距離にある
  const ring = circlePolygon(centre, 65);
  assert.equal(ring.length, 72);
  for (const p of ring) {
    assert.ok(
      Math.abs(haversineKm(centre, p) - 65) < 0.65,
      `vertex off radius: ${JSON.stringify(p)}`,
    );
  }
  // 📐 半径 460km の円の北端は、球面モデルでは緯度 +(460 / 6371) rad
  const big = circlePolygon({lat: 31.9, lon: 138.5}, 460);
  const maxLat = Math.max(...big.map(p => p.lat));
  assert.ok(
    Math.abs(maxLat - (31.9 + (460 / 6371) * (180 / Math.PI))) < 0.001,
    `north extent: ${maxLat}`,
  );
});

test('typhoonTrackAnchors: 画角が進路と円の範囲を覆う', () => {
  const points = typhoonTrackPoints(typhoonForecastEvent());
  const anchors = typhoonTrackAnchors(points);
  const maxLat = Math.max(...anchors.map(a => a.lat));
  const maxLon = Math.max(...anchors.map(a => a.lon));
  // 📐 24時間後点 (25.1, 128.2) の暴風警戒域 165km 分が北と東に広がる
  assert.ok(maxLat >= 25.1 + 165 / 110.574 - 0.01, `maxLat: ${maxLat}`);
  assert.ok(maxLon >= 128.2 + 1.5, `maxLon: ${maxLon}`);
  // 📐 実況点の強風域 280km が南西へも広がる
  const minLat = Math.min(...anchors.map(a => a.lat));
  assert.ok(minLat <= 23.2 - 280 / 110.574 + 0.01, `minLat: ${minLat}`);
  // 🗺️ 選ばれたビューでは全アンカーが余白内に収まり、円の頂点も画面内に出る
  const coord = {lat: 23.2, lon: 126.9};
  const coords = [...anchors, coord];
  const view = computeMapView(coords, MAP_W, MAP_H, TILE_SIZE, true);
  for (const c of coords) {
    const p = projectInView(view, c.lat, c.lon);
    assert.ok(
      p.x >= VIEW_MARGIN && p.x <= MAP_W - VIEW_MARGIN,
      `anchor x out: ${p.x}`,
    );
    assert.ok(
      p.y >= VIEW_MARGIN && p.y <= MAP_H - VIEW_MARGIN,
      `anchor y out: ${p.y}`,
    );
  }
  for (const tp of points) {
    const r = Math.max(
      tp.circleRadiusKm ?? 0,
      tp.stormRadiusKm ?? 0,
      tp.galeRadiusKm ?? 0,
    );
    if (r <= 0) continue;
    for (const v of circlePolygon(tp, r)) {
      const p = projectInView(view, v.lat, v.lon);
      assert.ok(
        p.x >= 0 && p.x <= MAP_W && p.y >= 0 && p.y <= MAP_H,
        `circle vertex off canvas: ${p.x},${p.y}`,
      );
    }
  }
});

test('typhoonOverviewLines: 進路線だけを概観図へ渡す', () => {
  const points = typhoonTrackPoints(typhoonForecastEvent());
  const spec = typhoonOverviewLines(points);
  assert.ok(spec);
  assert.equal(spec.lines.length, 1);
  assert.equal(spec.lines[0].length, 3);
  assert.equal(typhoonOverviewLines(points.slice(0, 1)), null);
  assert.equal(typhoonOverviewLines([]), null);
});

test('buildTyphoonMapPng: 予報点列があれば進路付き PNG、中心は実況点でも代替できる', async () => {
  const png = await buildTyphoonMapPng(typhoonForecastEvent());
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  // 📍 イベント座標が無くても実況点があれば描ける
  const fallback = await buildTyphoonMapPng(
    typhoonForecastEvent({lat: null, lon: null}),
  );
  assert.ok(fallback);
  assert.deepEqual(pngSize(fallback), {w: 1280, h: 720});
});

// ------------------------------------------
// 🏞️ 河川観測値
// ------------------------------------------
// 📌 川の防災情報の実フィクスチャ（多摩川・調布橋）の形を、
// 状態が進んだケースに寄せたもの
function riverEvent(patch: Partial<RiverEvent> = {}): RiverEvent {
  return {
    ...BASE,
    kind: 'river',
    key: 'river:level:2132000400004',
    source: 'kawabou',
    sources: ['kawabou'],
    metric: 'level',
    stationCode: '2132000400004',
    stationName: '調布橋',
    riverName: '多摩川',
    systemName: '多摩川水系',
    lat: null,
    lon: null,
    value: 3.42,
    rain10m: null,
    observedAt: '2026/11/26 11:20',
    time: '2026/11/26 11:20',
    levelState: '氾濫危険水位超過',
    stateSeverity: 4,
    thresholds: {standby: 1, caution: 2, refuge: 3, danger: 4, flood: 5},
    ...patch,
  };
}

test('riverValueLabel: 水位は m、雨量は mm、欠測はその旨', () => {
  assert.equal(riverValueLabel(riverEvent()), '3.42m');
  assert.equal(
    riverValueLabel(riverEvent({metric: 'rain', value: 12})),
    '12mm',
  );
  assert.equal(riverValueLabel(riverEvent({value: null})), '欠測');
});

test('riverThresholdLadder: 基準水位の昇順に現在値を差し込む', () => {
  assert.equal(
    riverThresholdLadder(riverEvent()),
    '待機 1m / 注意 2m / 避難判断 3m / 現在 3.42m / 危険 4m / 発生 5m',
  );
  // 📌 現在値が全ての基準水位を超える場合は末尾
  assert.match(riverThresholdLadder(riverEvent({value: 6.1})), /現在 6\.1m$/);
  // 📌 欠測なら階段だけ
  assert.equal(
    riverThresholdLadder(riverEvent({value: null})),
    '待機 1m / 注意 2m / 避難判断 3m / 危険 4m / 発生 5m',
  );
  // 📌 基準水位が無ければ空
  assert.equal(
    riverThresholdLadder(
      riverEvent({
        thresholds: {
          standby: null,
          caution: null,
          refuge: null,
          danger: null,
          flood: null,
        },
      }),
    ),
    '',
  );
});

test('riverPanelItems: ヒーローは現在値で、基準水位はゲージが付く', () => {
  const items = riverPanelItems(riverEvent());
  assert.equal(items[0].kind, 'big');
  assert.equal(items[0].values[0], '3.42m');
  const gauge = items.find(i => i.label === '基準水位');
  assert.ok(gauge);
  assert.equal(gauge.kind, 'gauge');
  assert.equal(gauge.gauge?.currentLabel, '現在 3.42m');
  // 📌 雨量観測所には基準水位のゲージも階段も付かず、10分雨量が付く
  const rain = riverPanelItems(
    riverEvent({
      metric: 'rain',
      value: 12,
      rain10m: 3,
      levelState: '平常',
      stateSeverity: 0,
    }),
  );
  assert.equal(
    rain.find(i => i.label === '基準水位'),
    undefined,
  );
  assert.equal(rain.find(i => i.label === '10分雨量')?.values[0], '3mm');
});

test('riverPanelItems: 雨量観測所は絶対スケールの雨量ゲージが付く', () => {
  const items = riverPanelItems(
    riverEvent({
      metric: 'rain',
      value: 55,
      rain10m: 9,
      levelState: '平常',
      stateSeverity: 0,
    }),
  );
  const gauge = items.find(i => i.label === '雨量');
  assert.ok(gauge);
  assert.equal(gauge.kind, 'gauge');
  assert.equal(gauge.gauge?.current, 55);
  assert.equal(gauge.gauge?.currentLabel, '現在 55mm');
  assert.deepEqual(
    gauge.gauge?.boundaries.map(b => b.value),
    [50, 80, 100],
  );
  // 📌 数値項目（現在値・10分雨量）は残る
  assert.equal(items[0].values[0], '55mm');
  assert.equal(items.find(i => i.label === '10分雨量')?.values[0], '9mm');
  assert.ok(fittedPanelBottom(items) <= OVERVIEW_Y);
  // 📌 欠測（現在値なし）ではゲージを出さない
  const missing = riverPanelItems(
    riverEvent({
      metric: 'rain',
      value: null,
      rain10m: null,
      levelState: '欠測',
      stateSeverity: -1,
    }),
  );
  assert.equal(
    missing.find(i => i.label === '雨量'),
    undefined,
  );
});

test('buildRiverMapPng: 河川が引ければ PNG、引けなければ null', async () => {
  const png = await buildRiverMapPng(riverEvent(), RIVERS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  assert.equal(
    await buildRiverMapPng(riverEvent({riverName: '存在しない川'}), RIVERS),
    null,
  );
  assert.equal(await buildRiverMapPng(riverEvent(), null), null);
  // 📌 座標つき（将来のマスタ）の場合も PNG になる
  const withCoord = await buildRiverMapPng(
    riverEvent({lat: 35.62, lon: 139.55}),
    RIVERS,
  );
  assert.ok(withCoord);
});

test('riverGaugeSpec: 全基準水位があれば帯と境界が状態色で並ぶ', () => {
  const spec = riverGaugeSpec(riverEvent());
  assert.ok(spec);
  // 📐 スケールは幅 4m の両端に 25%（1m）ずつの余白
  assert.equal(spec.min, 0);
  assert.equal(spec.max, 6);
  assert.equal(spec.baseColor, '#42a5f5');
  assert.deepEqual(
    spec.boundaries.map(b => [b.label, b.color]),
    [
      ['待機 1m', '#f9a825'],
      ['注意 2m', '#ef6c00'],
      ['避難判断 3m', '#e64a19'],
      ['危険 4m', '#d32f2f'],
      ['発生 5m', '#8e24aa'],
    ],
  );
  assert.equal(spec.current, 3.42);
  assert.equal(spec.currentLabel, '現在 3.42m');
});

test('riverGaugeSpec: 一部の基準水位だけでも出せるものだけで作る', () => {
  const spec = riverGaugeSpec(
    riverEvent({
      thresholds: {
        standby: null,
        caution: 2,
        refuge: null,
        danger: 4,
        flood: null,
      },
    }),
  );
  assert.ok(spec);
  assert.deepEqual(
    spec.boundaries.map(b => b.label),
    ['注意 2m', '危険 4m'],
  );
  // 📐 スケールは設定のある基準水位（2〜4m）の両端に 25% ずつ
  assert.equal(spec.min, 1.5);
  assert.equal(spec.max, 4.5);
});

test('riverGaugeSpec: 同じ値の基準水位は1境界へ寄せ、色は深刻度の高い側', () => {
  const spec = riverGaugeSpec(
    riverEvent({
      value: 2.5,
      thresholds: {
        standby: 2,
        caution: 2,
        refuge: null,
        danger: null,
        flood: null,
      },
    }),
  );
  assert.ok(spec);
  assert.equal(spec.boundaries.length, 1);
  assert.equal(spec.boundaries[0].label, '待機・注意 2m');
  assert.equal(spec.boundaries[0].color, '#ef6c00');
  // 📐 基準水位が1つだけ（幅 0）でもスケールが潰れない
  assert.ok(spec.min < 2 && spec.max > 2);
});

test('riverGaugeSpec: 雨量・欠測・基準水位なしでは null（文字の階段へ倒す）', () => {
  assert.equal(
    riverGaugeSpec(
      riverEvent({
        metric: 'rain',
        value: 12,
        levelState: '平常',
        stateSeverity: 0,
      }),
    ),
    null,
  );
  assert.equal(
    riverGaugeSpec(
      riverEvent({value: null, levelState: '欠測', stateSeverity: -1}),
    ),
    null,
  );
  assert.equal(
    riverGaugeSpec(
      riverEvent({
        thresholds: {
          standby: null,
          caution: null,
          refuge: null,
          danger: null,
          flood: null,
        },
      }),
    ),
    null,
  );
});

test('riverPanelItems: ゲージが出せる場合は階段の代わりにゲージ項目になる', () => {
  const items = riverPanelItems(riverEvent());
  const gauge = items.find(i => i.label === '基準水位');
  assert.ok(gauge);
  assert.equal(gauge.kind, 'gauge');
  assert.equal(gauge.gauge?.boundaries.length, 5);
  // 📌 数値情報（現在値・状態・観測所・観測時刻）は残る
  assert.deepEqual(
    items.map(i => i.label),
    ['現在水位', '状態', '観測所', '基準水位', '観測時刻'],
  );
  assert.ok(fittedPanelBottom(items) <= OVERVIEW_Y);
  // 📌 一部の基準水位でもゲージになる
  const partial = riverPanelItems(
    riverEvent({
      thresholds: {
        standby: null,
        caution: 2,
        refuge: null,
        danger: 4,
        flood: null,
      },
    }),
  );
  assert.equal(partial.find(i => i.label === '基準水位')?.kind, 'gauge');
});

test('riverPanelItems: 欠測では文字の階段へ戻る', () => {
  const items = riverPanelItems(
    riverEvent({value: null, levelState: '欠測', stateSeverity: -1}),
  );
  const ladder = items.find(i => i.label === '基準水位');
  assert.ok(ladder);
  assert.equal(ladder.kind, 'epicenter');
  assert.match(ladder.values[0], /待機 1m/);
});

test('gaugeMarkerY: スケール外の現在値は端へクランプして方向を返す', () => {
  const spec = riverGaugeSpec(riverEvent());
  assert.ok(spec);
  const top = 100;
  const mid = gaugeMarkerY(spec, 3.42, top);
  assert.equal(mid.clamped, null);
  assert.ok(mid.y > top && mid.y < top + GAUGE_BODY_H);
  // 📌 最高の基準水位を超えた現在値（6.1m）は上端へクランプ
  const above = gaugeMarkerY(spec, 6.1, top);
  assert.equal(above.clamped, 'above');
  assert.equal(above.y, top);
  const below = gaugeMarkerY(spec, -1, top);
  assert.equal(below.clamped, 'below');
  assert.equal(below.y, top + GAUGE_BODY_H);
});

test('planGaugeLabelYs: 密集した境界ラベルは間隔を保って本体の内側に収まる', () => {
  // 📌 境界が下端近くに密集したケース（y がほぼ同じ）
  const ys = planGaugeLabelYs([170, 171, 172, 173], 100, 174);
  for (let i = 1; i < ys.length; i++) {
    assert.ok(ys[i] - ys[i - 1] >= 13, `label ${i} keeps the gap`);
  }
  assert.ok(ys[0] >= 100 && ys[ys.length - 1] <= 174);
  // 📌 間隔が十分なら元の位置のまま
  assert.deepEqual(
    planGaugeLabelYs([110, 140, 165], 100, 174),
    [110, 140, 165],
  );
});

test('buildRiverMapPng: ゲージ・フォールバックの各形で PNG になる', async () => {
  // 📌 一部の基準水位（ゲージ）
  const partial = await buildRiverMapPng(
    riverEvent({
      thresholds: {
        standby: null,
        caution: 2,
        refuge: null,
        danger: 4,
        flood: null,
      },
    }),
    RIVERS,
  );
  assert.ok(partial);
  assert.deepEqual(pngSize(partial), {w: 1280, h: 720});
  // 📌 現在値が最高の基準水位を超える（マーカーはクランプ描画）
  const above = await buildRiverMapPng(
    riverEvent({value: 6.1, levelState: '氾濫発生水位超過', stateSeverity: 5}),
    RIVERS,
  );
  assert.ok(above);
  // 📌 欠測（文字の階段へフォールバック）
  const missing = await buildRiverMapPng(
    riverEvent({value: null, levelState: '欠測', stateSeverity: -1}),
    RIVERS,
  );
  assert.ok(missing);
  // 📌 雨量観測所（雨量ゲージ・10分雨量）
  const rain = await buildRiverMapPng(
    riverEvent({
      metric: 'rain',
      value: 12,
      rain10m: 3,
      levelState: '平常',
      stateSeverity: 0,
    }),
    RIVERS,
  );
  assert.ok(rain);
});

// ------------------------------------------
// 🏞️ ダム諸量
// ------------------------------------------
// 📌 川の防災情報の実フィクスチャ（多摩川管内ダム）の形
function damEvent(patch: Partial<DamEvent> = {}): DamEvent {
  return {
    ...BASE,
    kind: 'dam',
    key: 'dam:2137700700001',
    source: 'kawabou',
    sources: ['kawabou'],
    damCode: '2137700700001',
    name: '小河内ダム',
    riverName: '多摩川',
    systemName: '多摩川水系',
    lat: null,
    lon: null,
    storageLevel: 511.39,
    storageRate: 68.7,
    inflow: 4.01,
    outflow: 4.01,
    discharging: true,
    observedAt: '2026/11/26 11:10',
    time: '2026/11/26 11:10',
    ...patch,
  };
}

test('damPanelItems: ヒーローは放流状態で、貯水率はゲージが付く', () => {
  const items = damPanelItems(damEvent());
  assert.equal(items[0].values[0], '放流中');
  assert.equal(items[0].color, '#ef6c00');
  const gauge = items.find(i => i.label === '貯水率');
  assert.ok(gauge);
  assert.equal(gauge.kind, 'gauge');
  assert.equal(gauge.gauge?.currentLabel, '貯水率 68.7%');
  // 📌 数値項目（全放流量・観測時刻）は文字で残る
  assert.equal(items.find(i => i.label === '全放流量')?.values[0], '4.01m³/s');
  assert.ok(fittedPanelBottom(items) <= OVERVIEW_Y);
  const stopped = damPanelItems(damEvent({discharging: false}));
  assert.equal(stopped[0].values[0], '放流なし');
  assert.equal(damStateColor(damEvent({discharging: false})), '#42a5f5');
});

test('damGaugeSpec: 現在値まで放流状態の色で塗り、上は空きの色になる', () => {
  const spec = damGaugeSpec(damEvent());
  assert.ok(spec);
  // 📐 スケールは 0〜100% 固定
  assert.equal(spec.min, 0);
  assert.equal(spec.max, 100);
  // 🎨 塗りは放流状態の色（放流中=橙）。境界は目盛りのみ
  assert.equal(spec.baseColor, '#ef6c00');
  assert.deepEqual(
    spec.boundaries.map(b => [b.value, b.label, b.color]),
    [
      [0, '0%', '#ef6c00'],
      [68.7, '現在', DAM_GAUGE_TRACK_COLOR],
      [100, '100%', DAM_GAUGE_TRACK_COLOR],
    ],
  );
  assert.equal(spec.current, 68.7);
  assert.equal(spec.currentLabel, '貯水率 68.7%');
  // 📌 放流なしでは塗りが青になる（ダムの状態色に一致）
  const stopped = damGaugeSpec(damEvent({discharging: false}));
  assert.ok(stopped);
  assert.equal(stopped.baseColor, '#42a5f5');
  assert.equal(stopped.boundaries[0].color, '#42a5f5');
});

test('damGaugeSpec: 0% と 100% では端の目盛りと現在位置が1境界へ寄る', () => {
  const empty = damGaugeSpec(damEvent({storageRate: 0}));
  assert.ok(empty);
  assert.deepEqual(
    empty.boundaries.map(b => [b.value, b.label, b.color]),
    [
      [0, '0%・現在', DAM_GAUGE_TRACK_COLOR],
      [100, '100%', DAM_GAUGE_TRACK_COLOR],
    ],
  );
  assert.equal(empty.currentLabel, '貯水率 0%');
  const full = damGaugeSpec(damEvent({storageRate: 100}));
  assert.ok(full);
  assert.deepEqual(
    full.boundaries.map(b => [b.value, b.label, b.color]),
    [
      [0, '0%', '#ef6c00'],
      [100, '現在・100%', DAM_GAUGE_TRACK_COLOR],
    ],
  );
  assert.equal(full.currentLabel, '貯水率 100%');
});

test('damGaugeSpec: 範囲外の貯水率でも境界は丸め、現在値とラベルは実値のまま', () => {
  const over = damGaugeSpec(damEvent({storageRate: 105}));
  assert.ok(over);
  assert.equal(over.current, 105);
  assert.equal(over.currentLabel, '貯水率 105%');
  assert.ok(over.boundaries.every(b => b.value >= 0 && b.value <= 100));
  // 📌 マーカーは描画側で上端へクランプされる
  assert.equal(gaugeMarkerY(over, over.current, 100).clamped, 'above');
});

test('damGaugeSpec: 貯水率が欠測なら null（文字のパネルへ倒す）', () => {
  assert.equal(damGaugeSpec(damEvent({storageRate: null})), null);
  const items = damPanelItems(damEvent({storageRate: null}));
  const rate = items.find(i => i.label === '貯水率');
  assert.ok(rate);
  assert.equal(rate.kind, 'value');
  assert.equal(rate.values[0], '欠測');
  assert.equal(
    items.some(i => i.kind === 'gauge'),
    false,
  );
});

test('buildDamMapPng: 河川が引ければ PNG、引けなければ null', async () => {
  const png = await buildDamMapPng(damEvent(), RIVERS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  assert.equal(
    await buildDamMapPng(damEvent({riverName: '存在しない川'}), RIVERS),
    null,
  );
  assert.equal(await buildDamMapPng(damEvent(), null), null);
});

test('buildDamMapPng: ゲージの各形とフォールバックで PNG になる', async () => {
  // 📌 貯水率 0%（空のゲージ）
  const empty = await buildDamMapPng(damEvent({storageRate: 0}), RIVERS);
  assert.ok(empty);
  assert.deepEqual(pngSize(empty), {w: 1280, h: 720});
  // 📌 貯水率 100%（満杯のゲージ）
  const full = await buildDamMapPng(damEvent({storageRate: 100}), RIVERS);
  assert.ok(full);
  // 📌 放流なし（塗りが青）
  const stopped = await buildDamMapPng(damEvent({discharging: false}), RIVERS);
  assert.ok(stopped);
  // 📌 貯水率が欠測（文字だけのパネルへフォールバック）
  const missing = await buildDamMapPng(damEvent({storageRate: null}), RIVERS);
  assert.ok(missing);
  assert.deepEqual(pngSize(missing), {w: 1280, h: 720});
});

// ------------------------------------------
// 🏔️ 土砂災害警戒情報
// ------------------------------------------
// 📌 ATLAS の実フィクスチャ（VXWW50、新潟県刈羽村）の形
function sedimentEvent(patch: Partial<SedimentEvent> = {}): SedimentEvent {
  return {
    ...BASE,
    kind: 'sediment',
    key: 'sediment:新潟県:刈羽村',
    prefName: '新潟県',
    cityName: '刈羽村',
    cityCode: '1550400',
    reportDatetime: '2026-11-21T19:42:00+09:00',
    time: '2026/11/21 19:42',
    headline:
      '＜レベル４土砂災害危険警報の補足情報＞土砂災害警戒区域等にお住まいの方は、避難指示などの情報に留意してください。',
    released: false,
    ...patch,
  };
}

test('sedimentPanelItems: ヒーローは種別名、解除は淡色の解除表示', () => {
  const items = sedimentPanelItems(sedimentEvent());
  assert.equal(items[0].values[0], '土砂災害警戒情報');
  assert.equal(items[0].color, '#d32f2f');
  // 📌 都道府県＋市区町村は避難情報と同じ連結形（スペースなし）
  const city = items.find(i => i.label === '対象市町村');
  assert.equal(city?.values[0], '新潟県刈羽村');
  const released = sedimentPanelItems(sedimentEvent({released: true}));
  assert.equal(released[0].values[0], '解除');
  assert.equal(released[0].color, '#90a4ae');
});

test('buildSedimentMapPng: コード解決・名前解決で PNG、特定できなければ null', async () => {
  const png = await buildSedimentMapPng(sedimentEvent(), MUNICIPALITIES);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  // 📌 コードが無い場合でも名前で解決する
  const byName = await buildSedimentMapPng(
    sedimentEvent({cityCode: undefined}),
    MUNICIPALITIES,
  );
  assert.ok(byName);
  assert.equal(
    await buildSedimentMapPng(
      sedimentEvent({cityName: '存在しない村', cityCode: '9999999'}),
      MUNICIPALITIES,
    ),
    null,
  );
  assert.equal(await buildSedimentMapPng(sedimentEvent(), null), null);
});

// ------------------------------------------
// 🏠 避難情報
// ------------------------------------------
// 📌 保持中の実イベント（千葉県四街道市、レベル4）の形
function evacuationEvent(
  patch: Partial<EvacuationEvent> = {},
): EvacuationEvent {
  return {
    ...BASE,
    kind: 'evacuation',
    key: 'evacuation:12:四街道市',
    source: 'evac-portal',
    sources: ['evac-portal'],
    prefCode: '12',
    prefName: '千葉県',
    cityCode: '',
    cityName: '四街道市',
    status: 'issued',
    maxLevel: 4,
    headline: '令和8年台風第25号',
    announcedAt: '2026/09/21 14:18',
    time: '2026/09/21 14:18',
    districts: [
      {
        name: '土砂災害警戒区域、土砂災害特別警戒区域',
        category: '避難指示',
        level: 4,
        status: 'issued',
        issuedAt: '2026/09/21 13:57',
        households: 464,
        people: 996,
      },
    ],
    totalHouseholds: 464,
    totalPeople: 996,
    official: true,
    sourceUrl: 'https://www.bousai.pref.chiba.lg.jp/',
    ...patch,
  };
}

test('evacuationPanelItems: ヒーローは警戒レベルで、地区と世帯数が付く', () => {
  const items = evacuationPanelItems(evacuationEvent());
  assert.equal(items[0].values[0], 'レベル4 避難指示');
  assert.equal(items[0].color, '#8e24aa');
  assert.equal(items.find(i => i.label === '対象地区')?.values[0], '1地区');
  // 📌 ラダーが付く場合も対象世帯数・人数は残る。組み立て側の
  // 収まり保証（fitPanelYs）で収まるため（落とすのは調整しても
  // 収まらない場合だけ）
  assert.equal(
    items.find(i => i.label === '対象世帯数・人数')?.values[0],
    '464世帯 / 996人',
  );
  // 📌 解除は灰色の解除表示、レベル不明の発令はオレンジの発令中
  const lifted = evacuationPanelItems(
    evacuationEvent({status: 'lifted', maxLevel: null}),
  );
  assert.equal(lifted[0].values[0], '解除');
  assert.equal(lifted[0].color, '#78909c');
  const noLevel = evacuationPanelItems(evacuationEvent({maxLevel: null}));
  assert.equal(noLevel[0].values[0], '発令中');
  assert.equal(noLevel[0].color, '#ef6c00');
  // 📌 ラダーが無い場合は対象世帯数・人数も付く
  assert.equal(
    noLevel.find(i => i.label === '対象世帯数・人数')?.values[0],
    '464世帯 / 996人',
  );
});

test('evacuationLadderSpec: 最大レベルの段を示し、解除・不明では出さない', () => {
  const spec = evacuationLadderSpec(evacuationEvent());
  assert.ok(spec);
  assert.equal(spec.steps.length, 5);
  assert.equal(spec.currentIndex, 3);
  assert.equal(spec.steps[3].label, 'レベル4 避難指示');
  assert.equal(spec.steps[4].label, 'レベル5 緊急安全確保');
  // 📌 公式スキームの強調段（レベル4・5）
  assert.equal(spec.steps[3].emphasized, true);
  assert.equal(spec.steps[4].emphasized, true);
  assert.equal(spec.steps[2].emphasized, false);
  // 📌 色は Embed 正典と一致（3=赤／4=紫／5=黒）
  assert.equal(spec.steps[2].color, '#d32f2f');
  assert.equal(spec.steps[3].color, '#8e24aa');
  assert.equal(spec.steps[4].color, '#212121');
  // 📌 レベル5の段色（黒）は暗地で読めないため強調ラベルは明色
  assert.equal(spec.steps[4].labelColor, '#e0e0e0');
  const l5 = evacuationLadderSpec(evacuationEvent({maxLevel: 5}));
  assert.equal(l5?.currentIndex, 4);
  assert.equal(
    evacuationLadderSpec(evacuationEvent({status: 'lifted', maxLevel: null})),
    null,
  );
  assert.equal(evacuationLadderSpec(evacuationEvent({maxLevel: null})), null);
});

test('evacuationPanelItems: 発令中はラダーが付き、解除・不明では付かない', () => {
  const items = evacuationPanelItems(evacuationEvent());
  const ladder = items.find(i => i.kind === 'ladder');
  assert.ok(ladder);
  assert.equal(ladder.ladder?.currentIndex, 3);
  assert.ok(fittedPanelBottom(items) <= OVERVIEW_Y);
  const lifted = evacuationPanelItems(
    evacuationEvent({status: 'lifted', maxLevel: null}),
  );
  assert.equal(
    lifted.find(i => i.kind === 'ladder'),
    undefined,
  );
  const noLevel = evacuationPanelItems(evacuationEvent({maxLevel: null}));
  assert.equal(
    noLevel.find(i => i.kind === 'ladder'),
    undefined,
  );
});

test('evacuationMapCredit: 出典は由来で出し分ける', () => {
  assert.match(evacuationMapCredit(evacuationEvent()), /都道府県防災ポータル/);
  assert.match(
    evacuationMapCredit(evacuationEvent({official: false})),
    /Yahoo!天気・災害/,
  );
});

test('buildEvacuationMapPng: 名前解決・コード解決で PNG、特定できなければ null', async () => {
  const png = await buildEvacuationMapPng(evacuationEvent(), MUNICIPALITIES);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  // 📌 埼玉県の形（JIS 5桁コードあり）
  const saitama = await buildEvacuationMapPng(
    evacuationEvent({
      key: 'evacuation:11:11219',
      prefCode: '11',
      prefName: '埼玉県',
      cityCode: '11219',
      cityName: '上尾市',
      districts: [],
      maxLevel: null,
    }),
    MUNICIPALITIES,
  );
  assert.ok(saitama);
  assert.equal(
    await buildEvacuationMapPng(
      evacuationEvent({cityName: '存在しない市', cityCode: ''}),
      MUNICIPALITIES,
    ),
    null,
  );
  assert.equal(await buildEvacuationMapPng(evacuationEvent(), null), null);
});
