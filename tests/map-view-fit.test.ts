// ==========================================
// 🧪 地図ビューの収容保証の回帰テスト
// ==========================================
// 📌 2026-11-28 22:15 カムチャツカ M6.8 で、国内の震度1の2点
// （函館市新浜町・階上町道仏）がメイン図の画面外（y=744/764、
// 画面高 720）へ落ちて描かれなかった問題への回帰:
// - computeMapView は最小ズームでスナップ候補（floor/ceil）を
//   試し、収まる原点があれば必ず収める
// - それでも収まらない点は planMainView / planReportRegions が
//   差し込み図へ振り分け、黙って落とさない。震源はメイン図に残る
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeMapView,
  INSET_LABEL_OVERFLOW,
  MAP_H,
  MAP_W,
  planMainView,
  planReportRegions,
  projectInView,
  type MapPoint,
} from '../src/render/maps/core.js';
import {
  quakeMapPoints,
  type StationCoordIndex,
} from '../src/render/maps/quake-map.js';
import type {QuakeEvent} from '../src/domain/types.js';

// 📍 カムチャツカ M6.8（2026-11-28 22:15）の実座標
const KAMCHATKA_HYPO = {lat: 53.6, lon: 158.2};
const HAKODATE = {lat: 41.83333, lon: 141.13333}; // 函館市新浜町
const HASHIKAMI = {lat: 40.45, lon: 141.61667}; // 階上町道仏

function mapPoint(name: string, lat: number, lon: number): MapPoint {
  return {
    name,
    lat,
    lon,
    rank: 10,
    radius: 11,
    color: '#9e9e9e',
    markerLabel: '1',
    darkLabel: false,
  };
}

// 📌 点が地域のビュー内に（中心が）収まっているか
function insideRegion(
  region: {
    view: {zoom: number; left: number; top: number};
    w: number;
    h: number;
  },
  lat: number,
  lon: number,
): boolean {
  const {x, y} = projectInView(region.view, lat, lon);
  return x >= 0 && y >= 0 && x <= region.w && y <= region.h;
}

test('computeMapView: カムチャツカ形状（遠方震源＋国内2点）が最小ズームで全点収まる', () => {
  const coords = [HAKODATE, HASHIKAMI, KAMCHATKA_HYPO];
  const view = computeMapView(coords, MAP_W, MAP_H);
  assert.equal(view.zoom, 5);
  for (const c of coords) {
    const {x, y} = projectInView(view, c.lat, c.lon);
    assert.ok(x >= 64 && x <= MAP_W - 64, `x=${x} (${c.lat},${c.lon})`);
    assert.ok(y >= 64 && y <= MAP_H - 64, `y=${y} (${c.lat},${c.lon})`);
  }
});

test('computeMapView: 規則で収まる国内ビューは通常規則のビューを返す', () => {
  // 📌 紀伊水道の実イベント形状（state-tracker-maps.test.ts と同じ座標）
  const coords = [
    {lat: 33.9, lon: 135.0},
    {lat: 34.21667, lon: 135.18333},
    {lat: 34.65, lon: 135.88333},
  ];
  const view = computeMapView(coords, MAP_W, MAP_H);
  // 📌 中心寄せ＋floor スナップで収まるケースでは候補の先頭
  // （通常ビュー）がそのまま返る
  const cx = (coords[0].lon + coords[2].lon) / 2;
  assert.ok(view.zoom >= 7, `zoom=${view.zoom}`);
  const centre = projectInView(view, coords[0].lat, cx);
  assert.ok(Number.isFinite(centre.x));
});

test('planMainView: 全点が収まる場合は overflow が空で全点がメインに残る', () => {
  const points = [
    mapPoint('北海道', HAKODATE.lat, HAKODATE.lon),
    mapPoint('青森県', HASHIKAMI.lat, HASHIKAMI.lon),
  ];
  const plan = planMainView(points, KAMCHATKA_HYPO, MAP_W, MAP_H);
  assert.equal(plan.overflow.length, 0);
  assert.equal(plan.kept.length, 2);
});

test('planMainView: 収まらない点は overflow へ移り、震源と残りの点はメインに収まる', () => {
  // 📌 震源はインドネシア（-5.2, 102.3）、国内点は北海道。
  // 最小ズームでも全点はメイン図に収まらない形状
  const hypo = {lat: -5.2, lon: 102.3};
  const points = [
    mapPoint('北海道', HAKODATE.lat, HAKODATE.lon),
    mapPoint('青森県', HASHIKAMI.lat, HASHIKAMI.lon),
  ];
  const plan = planMainView(points, hypo, MAP_W, MAP_H);
  assert.ok(plan.overflow.length > 0, 'overflow が発生する');
  assert.equal(plan.kept.length + plan.overflow.length, points.length);
  // 📌 kept と震源は返されたビューのマージン内に収まる
  for (const p of [...plan.kept, hypo]) {
    const {x, y} = projectInView(plan.view, p.lat, p.lon);
    assert.ok(
      x >= 64 && x <= MAP_W - 64 && y >= 64 && y <= MAP_H - 64,
      `(${p.lat},${p.lon}) -> ${x},${y}`,
    );
  }
});

test('planReportRegions: カムチャツカ形状で全点がどこかの地域内に収まり、震源はメイン図', () => {
  const index: StationCoordIndex = new Map([
    ['函館市新浜町', HAKODATE],
    ['階上町道仏', HASHIKAMI],
  ]);
  const e = {
    kind: 'quake',
    key: '551:2026/11/28 22:15:00|@53.6,158.2',
    telegramId: '6b0ad86c71973906912546b6',
    time: '2026/11/28 22:15:00',
    announcedTime: '2026/11/28 22:34:35',
    originTime: '2026/11/28 22:15:06',
    hypocenter: 'カムチャツカ半島付近',
    magnitude: 6.8,
    depthKm: 180,
    maxScale: 10,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'DetailScale',
    issueCorrect: 'None',
    lat: KAMCHATKA_HYPO.lat,
    lon: KAMCHATKA_HYPO.lon,
    topPoint: '函館市新浜町',
    topPointIsArea: false,
    prefScales: [
      {pref: '北海道', scale: 10},
      {pref: '青森県', scale: 10},
    ],
    points: [
      {pref: '北海道', name: '函館市新浜町', scale: 10, isArea: false},
      {pref: '青森県', name: '階上町道仏', scale: 10, isArea: false},
    ],
    source: 'usgs',
    sources: ['p2p', 'usgs', 'emsc'],
    receivedAt: '2026-11-28T13:35:06.432Z',
    updatedAt: '2026-11-28T14:00:17.623Z',
  } as QuakeEvent;
  const {points, hypo} = quakeMapPoints(e, index);
  assert.equal(points.length, 2);
  const regions = planReportRegions(points, hypo);
  // 📌 全ての描画点が、いずれかの地域のビュー内に収まる
  for (const p of points) {
    const home = regions.find(r => r.points.includes(p));
    assert.ok(home, `${p.name} がどの地域にも割り当てられていない`);
    assert.ok(
      insideRegion(home, p.lat, p.lon),
      `${p.name} が割り当て先の地域の外にある`,
    );
  }
  // 📌 震源はメイン図（先頭の地域）にあり、ビュー内に収まる
  assert.deepEqual(regions[0].hypo, KAMCHATKA_HYPO);
  assert.ok(insideRegion(regions[0], KAMCHATKA_HYPO.lat, KAMCHATKA_HYPO.lon));
});

test('planReportRegions: 収まらない点は「離れた地域」の差し込み図へ分離される', () => {
  // 📌 ヨーロッパの震源＋国内点。遠方地域（南西諸島・小笠原）の
  // 振り分けには入らない形状で、overflow の分離だけを見る
  const hypo = {lat: 48.0, lon: 15.0};
  const points = [
    mapPoint('北海道', HAKODATE.lat, HAKODATE.lon),
    mapPoint('青森県', HASHIKAMI.lat, HASHIKAMI.lon),
  ];
  const regions = planReportRegions(points, hypo);
  assert.equal(regions.length, 2);
  const inset = regions[1];
  assert.equal(inset.label, INSET_LABEL_OVERFLOW);
  // 📌 差し込み図側の点は差し込み図のビュー内に収まる
  for (const p of inset.points) {
    assert.ok(
      insideRegion(inset, p.lat, p.lon),
      `${p.name} が差し込み図の外にある`,
    );
  }
  // 📌 震源はメイン図に残る
  assert.deepEqual(regions[0].hypo, hypo);
  // 📌 点の総数は変わらない（落とされていない）
  const total = regions.reduce((n, r) => n + r.points.length, 0);
  assert.equal(total, points.length);
});

test('planReportRegions: 通常の国内地震は単一地域のまま（通常動作）', () => {
  const points = [
    mapPoint('和歌山県', 33.9, 135.0),
    mapPoint('香川県', 34.3, 134.0),
  ];
  const regions = planReportRegions(points, {lat: 33.9, lon: 135.0});
  assert.equal(regions.length, 1);
  assert.equal(regions[0].points.length, 2);
});
