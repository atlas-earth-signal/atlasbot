// ==========================================
// 🧪 火山レポートの詳細図化とラベル配置のテスト
// ==========================================
// 📌 (1) 火山名ラベルが ▲ マーカーに被らないこと（障害物矩形を
// 入れた配置計画ではマーカー実描画範囲と交差しない。入れない
// 場合は交差する＝不具合の再現も固定する）、(2) 噴煙の流向
// （16方位→方位角、ウェッジの向き）、(3) 降灰範囲の画角・
// 市町村解決・パネル項目・凡例を固定する。
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas} from '@napi-rs/canvas';
import {
  MAP_H,
  MAP_W,
  planPointLabels,
  planReportRegions,
  polygonBlockRect,
  volcanoMarkBlockRect,
  volcanoMarkRect,
  type LabelRect,
} from '../src/render/maps/core.js';
import type {MunicipalitiesMaster} from '../src/render/maps/municipalities.js';
import {
  circlePolygon,
  plumeDirectionBearing,
  plumeWedgePolygon,
  resolveAreaPoints,
  volcanoDiagramLegend,
  volcanoDiagramViewCoords,
} from '../src/render/maps/volcano-diagram.js';
import {destinationPoint} from '../src/render/maps/geo.js';
import {
  volcanoPanelItems,
  volcanoViewCoords,
} from '../src/render/maps/volcano-map.js';
import type {VolcanoEvent} from '../src/domain/types.js';

// 📐 矩形同士の交差（面積ではなく交わりそのもの）
function intersects(a: LabelRect, b: LabelRect): boolean {
  return (
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  );
}

const SAKURAJIMA = {lat: 31.5772, lon: 130.6588};

test('volcanoMarkBlockRect: 実描画範囲に 6px 以上の間隔を持つ', () => {
  const mark = volcanoMarkRect(400, 300);
  const block = volcanoMarkBlockRect(400, 300);
  assert.ok(block.x <= mark.x - 6);
  assert.ok(block.y <= mark.y - 6);
  assert.ok(block.x + block.w >= mark.x + mark.w + 6);
  assert.ok(block.y + block.h >= mark.y + mark.h + 6);
});

test('planPointLabels: 障害物が無いと火山ラベルはマーカーに被る（不具合の再現）', () => {
  const ctx = createCanvas(8, 8).getContext('2d');
  const job = {x: 470, y: 330, r: 10, text: '桜島', isHypo: true};
  const placed = planPointLabels(ctx, [job], MAP_W, MAP_H, [], 'plan');
  assert.equal(placed.length, 1);
  // 📌 第一候補（右隣）がそのまま採用され、マーカーを覆う
  assert.ok(intersects(placed[0].rect, volcanoMarkRect(job.x, job.y)));
});

test('planPointLabels: マーカー障害物を入れるとラベルはマーカーに触れない', () => {
  const ctx = createCanvas(8, 8).getContext('2d');
  const job = {x: 470, y: 330, r: 10, text: '桜島', isHypo: true};
  const block = volcanoMarkBlockRect(job.x, job.y);
  const placed = planPointLabels(ctx, [job], MAP_W, MAP_H, [block], 'plan');
  assert.equal(placed.length, 1);
  assert.ok(!intersects(placed[0].rect, volcanoMarkRect(job.x, job.y)));
  // 📌 ラベルはマーカーの 72px 以内（引き出し線なしの原則）に収まる
  const cx = placed[0].rect.x + placed[0].rect.w / 2;
  const cy = placed[0].rect.y + placed[0].rect.h / 2;
  assert.ok(Math.hypot(cx - job.x, cy - job.y) <= 72);
});

test('planReportRegions: 火山向けの指定が地域へ伝わる（未指定は不変）', () => {
  const wedge = plumeWedgePolygon(SAKURAJIMA, 90);
  const regions = planReportRegions([], SAKURAJIMA, {
    hypoMarker: 'triangle',
    hypoLabel: '桜島',
    hypoLabelAvoidsMarker: true,
    labelAvoidPolygons: [wedge],
  });
  assert.equal(regions[0].hypoLabelAvoidsMarker, true);
  assert.deepEqual(regions[0].labelAvoidPolygons, [wedge]);
  const plain = planReportRegions([], SAKURAJIMA, {
    hypoMarker: 'triangle',
    hypoLabel: '桜島',
  });
  assert.equal(plain[0].hypoLabelAvoidsMarker, undefined);
  assert.equal(plain[0].labelAvoidPolygons, undefined);
});

test('polygonBlockRect: ウェッジの外接矩形は火口の東に広がる', () => {
  const regions = planReportRegions([], SAKURAJIMA, {
    viewCoords: [SAKURAJIMA],
    freeOrigin: true,
  });
  const view = regions[0].view;
  const wedge = plumeWedgePolygon(SAKURAJIMA, 90);
  const block = polygonBlockRect(view, wedge);
  assert.ok(block);
  // 📌 火口の投影位置より右（東）へだけ広がり、上下は対称に近い
  const origin = polygonBlockRect(view, [SAKURAJIMA]);
  assert.ok(origin);
  assert.ok(block.x >= origin.x - 1);
  assert.ok(block.w > 50);
  assert.ok(
    Math.abs(block.y + block.h / 2 - (origin.y + origin.h / 2)) < block.h / 2,
  );
});

test('plumeDirectionBearing: 16方位すべてと、東=90度を固定する', () => {
  const expected: [string, number][] = [
    ['北', 0],
    ['北北東', 22.5],
    ['北東', 45],
    ['東北東', 67.5],
    ['東', 90],
    ['東南東', 112.5],
    ['南東', 135],
    ['南南東', 157.5],
    ['南', 180],
    ['南南西', 202.5],
    ['南西', 225],
    ['西南西', 247.5],
    ['西', 270],
    ['西北西', 292.5],
    ['北西', 315],
    ['北北西', 337.5],
  ];
  for (const [name, deg] of expected)
    assert.equal(plumeDirectionBearing(name), deg, name);
  assert.equal(plumeDirectionBearing('東南'), null);
  assert.equal(plumeDirectionBearing(null), null);
  assert.equal(plumeDirectionBearing(undefined), null);
});

test('plumeWedgePolygon: 東のウェッジは東へ開き、先端は同緯度にある', () => {
  const wedge = plumeWedgePolygon(SAKURAJIMA, 90, 25, 20);
  assert.equal(wedge.length, 6);
  assert.deepEqual(wedge[0], SAKURAJIMA);
  for (const p of wedge.slice(1))
    assert.ok(p.lon > SAKURAJIMA.lon, '全頂点が東');
  // 📌 中央（方位角ちょうど90度）の頂点はほぼ同緯度
  const tip = wedge[3];
  assert.ok(Math.abs(tip.lat - SAKURAJIMA.lat) < 0.01);
  assert.ok(tip.lon - SAKURAJIMA.lon > 0.2);
  // 📌 北のウェッジは北へ開く
  const north = plumeWedgePolygon(SAKURAJIMA, 0, 25, 20);
  for (const p of north.slice(1))
    assert.ok(p.lat > SAKURAJIMA.lat, '全頂点が北');
});

test('destinationPoint / circlePolygon: 距離と円の形を固定する', () => {
  const east = destinationPoint(SAKURAJIMA, 90, 25);
  // 📌 緯度31.58度で東へ25km は経度 約0.264度
  assert.ok(Math.abs(east.lon - SAKURAJIMA.lon - 0.264) < 0.01);
  const ring = circlePolygon(SAKURAJIMA, 4, 48);
  assert.equal(ring.length, 48);
  for (const p of ring) {
    const dLat = (p.lat - SAKURAJIMA.lat) * 111.32;
    const dLon =
      (p.lon - SAKURAJIMA.lon) *
      111.32 *
      Math.cos((SAKURAJIMA.lat * Math.PI) / 180);
    assert.ok(Math.abs(Math.hypot(dLat, dLon) - 4) < 0.2);
  }
});

// 📦 市町村マスターの最小フィクスチャ（実データの代表点に近い値）
const MUNICIPALITIES: MunicipalitiesMaster['municipalities'] = {
  '46201': {
    code: '46201',
    name: '鹿児島市',
    prefCode: '46',
    prefName: '鹿児島県',
    lat: 31.5602,
    lon: 130.5581,
  },
  '46218': {
    code: '46218',
    name: '霧島市',
    prefCode: '46',
    prefName: '鹿児島県',
    lat: 31.9897,
    lon: 130.7636,
  },
  '45202': {
    code: '45202',
    name: '都城市',
    prefCode: '45',
    prefName: '宮崎県',
    lat: 31.9135,
    lon: 131.1092,
  },
};

test('resolveAreaPoints: 都道府県つき名称を代表点へ解決し、引けないものは落とす', () => {
  const points = resolveAreaPoints(
    [
      '鹿児島県鹿児島市',
      '宮崎県都城市',
      '鹿児島県鹿児島市',
      '存在しない県存在しない市',
    ],
    MUNICIPALITIES,
  );
  assert.equal(points.length, 2);
  assert.deepEqual(points[0], {
    name: '鹿児島県鹿児島市',
    lat: 31.5602,
    lon: 130.5581,
  });
  assert.equal(resolveAreaPoints(['鹿児島県鹿児島市'], null).length, 0);
});

const ASHFALL = {
  windows: [
    {
      startTime: '2026-11-26T12:00:00+09:00',
      endTime: '2026-11-26T15:00:00+09:00',
      polygon: [
        {lat: 32.3201, lon: 131.44},
        {lat: 32.0, lon: 131.0},
        {lat: 31.95, lon: 131.52},
      ],
      direction: '北東',
      distanceKm: 70,
      areas: ['宮崎県都城市'],
    },
  ],
  ejectaDistanceKm: 4,
  ejectaSizeCm: 1,
};

function volcanoEvent(patch: Partial<VolcanoEvent> = {}): VolcanoEvent {
  return {
    kind: 'volcano',
    key: 'volcano:桜島:観測報:2026-11-30T14:39:00+09:00',
    source: 'jma-xml',
    sources: ['jma-xml'],
    receivedAt: '2026-11-30T05:42:00.000Z',
    updatedAt: '2026-11-30T05:42:00.000Z',
    volcanoName: '桜島',
    category: '観測報',
    level: null,
    levelName: null,
    areas: [],
    reportDatetime: '2026-11-30T14:39:00+09:00',
    time: '2026-11-30T14:39:00+09:00',
    title: '噴火に関する火山観測報',
    headline: '',
    text: '',
    lat: SAKURAJIMA.lat,
    lon: SAKURAJIMA.lon,
    ...patch,
  } as VolcanoEvent;
}

test('volcanoDiagramViewCoords: 降灰ポリゴンと噴石圏を含む外接四隅を返す', () => {
  const corners = volcanoDiagramViewCoords(
    volcanoEvent({ashfall: ASHFALL}),
    SAKURAJIMA,
  );
  assert.equal(corners.length, 4);
  const lats = corners.map(c => c.lat);
  const lons = corners.map(c => c.lon);
  // 📌 北東側はポリゴンの外接どおり
  assert.equal(Math.max(...lats), 32.3201);
  assert.equal(Math.max(...lons), 131.52);
  // 📌 南西側は火口の噴石圏 (半径4km) がポリゴンより外へ出る
  assert.ok(
    Math.abs(Math.min(...lats) - (SAKURAJIMA.lat - 4 / 111.32)) < 0.001,
  );
  assert.ok(Math.min(...lons) < SAKURAJIMA.lon);
  assert.deepEqual(volcanoDiagramViewCoords(volcanoEvent(), SAKURAJIMA), []);
});

test('volcanoViewCoords: 降灰ポリゴンの範囲が画角のアンカーに加わる', () => {
  const coords = volcanoViewCoords(
    volcanoEvent({ashfall: ASHFALL}),
    SAKURAJIMA,
    null,
  );
  assert.ok(coords.some(c => c.lat === 32.3201 && c.lon === 131.52));
});

test('volcanoPanelItems: 構造化詳細がパネル項目になる（無い場合は）', () => {
  // 📌 噴煙だけなら項目として残る
  const plumeOnly = volcanoEvent({
    category: '推定噴煙流向報',
    plume: {direction: '東', heightAboveCraterM: 1100},
  });
  const plumeItem = volcanoPanelItems(plumeOnly).find(i => i.label === '噴煙');
  assert.deepEqual(plumeItem?.values, ['流向 東']);
  assert.equal(plumeItem?.note, '噴煙高度 火口上 1100 m');

  // 📌 詳細が全部あっても噴煙は残る。組み立て側の収まり保証
  // （fitPanelYs）で収まるため（落とすのは調整しても収まらない
  // 場合だけ）
  const plume = volcanoEvent({
    category: '推定噴煙流向報',
    plume: {direction: '東', heightAboveCraterM: 1100},
    eruption: {time: '2026-11-30T14:26:00+09:00', craterName: '南岳山頂火口'},
  });
  const labels = volcanoPanelItems(plume).map(i => i.label);
  assert.deepEqual(labels, [
    '種別',
    '火山名',
    '火口',
    '噴火日時',
    '噴煙',
    '発表日時',
  ]);

  const ash = volcanoEvent({category: '降灰予報', ashfall: ASHFALL});
  const ashItem = volcanoPanelItems(ash).find(i => i.label === '降灰範囲');
  assert.deepEqual(ashItem?.values, ['最大 70 km']);
  assert.equal(ashItem?.note, '北東 方向・1 時間帯');

  // 📌 詳細が無ければ項目は増えない
  const plain = volcanoPanelItems(volcanoEvent()).map(i => i.label);
  assert.deepEqual(plain, ['種別', '火山名', '発表日時']);
});

test('volcanoDiagramLegend: 描く要素の意味と数値が1行になる', () => {
  const plume = volcanoEvent({
    category: '推定噴煙流向報',
    plume: {direction: '東', heightAboveCraterM: 1100},
  });
  assert.equal(volcanoDiagramLegend(plume), '噴煙の流向：東（火口上 1100 m）');
  const ash = volcanoEvent({category: '降灰予報', ashfall: ASHFALL});
  assert.equal(
    volcanoDiagramLegend(ash),
    '降灰範囲：北東へ最大 70 km ／ 小さな噴石の到達範囲：最大 4 km',
  );
  assert.equal(volcanoDiagramLegend(volcanoEvent()), undefined);
});
