// ==========================================
// 🧪 自治体震度計の末尾「＊」と観測点座標解決の回帰テスト
// ==========================================
// 📌 2026-12-13 16:46 京都府南部 M3.4 最大震度2（dmdss 経由）で、
// 観測点名の末尾に自治体震度計を示す「＊」が付いた11地点が
// マスター（＊無し表記）と完全一致せず未解決になり、震度分布図に
// 「11地点は位置を特定できず表示していません」と出て、都道府県
// 代表マーカーも京都府=震度1の1点だけになった。＊の有無を
// 正規化して引けることへの回帰。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStationCoordIndex,
  normalizeStationName,
} from '../src/domain/master.js';
import type {QuakeEvent} from '../src/domain/types.js';
import {
  quakeMapPoints,
  quakePanelItems,
  quakeRegionScales,
} from '../src/render/maps/quake-map.js';
import type {RegionPolygons} from '../src/render/maps/region-fill.js';

const BASE = {
  source: 'dmdss',
  sources: ['dmdss'],
  receivedAt: '2026-12-13T07:46:00.000Z',
  updatedAt: '2026-12-13T07:46:00.000Z',
};

// 📍 2026-12-13 京都府南部 M3.4 の実イベント（13地点。＊付き11地点＋
// ＊無し2地点）。地点名・都道府県・震度は実データどおり。座標は
// ローカルにマスターが無いためフィクスチャ値で、京丹波町本庄だけ
// 実測値（35.26667, 135.4）、他は所在地付近の近似値
const KYOTO_STATIONS = [
  {addr: '京丹波町本庄', lat: 35.26667, lon: 135.4},
  {addr: '京丹波町橋爪', lat: 35.17, lon: 135.42},
  {addr: '亀岡市安町', lat: 35.01, lon: 135.57},
  {addr: '南丹市美山町島', lat: 35.31, lon: 135.59},
  {addr: '南丹市日吉町保野田', lat: 35.16, lon: 135.52},
  {addr: '福知山市内記', lat: 35.3, lon: 135.13},
  {addr: '福知山市三和町千束', lat: 35.33, lon: 135.3},
  {addr: '綾部市若竹町', lat: 35.3, lon: 135.26},
  {addr: '能勢町森上', lat: 34.97, lon: 135.4},
  {addr: '三田市下里', lat: 34.89, lon: 135.23},
  {addr: '丹波篠山市杉', lat: 35.07, lon: 135.22},
  {addr: '丹波市青垣町', lat: 35.22, lon: 135.02},
  {addr: '丹波市市島町', lat: 35.2, lon: 135.14},
];

function kyotoQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: 'kyoto-20261213-1646',
    telegramId: 'dmdss:test',
    time: '2026/12/13 16:46:00',
    announcedTime: '2026/12/13 16:48:00',
    originTime: null,
    hypocenter: '京都府南部',
    magnitude: 3.4,
    depthKm: 10,
    maxScale: 20,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'DetailScale',
    issueCorrect: '',
    lat: 35.2,
    lon: 135.4,
    topPoint: '京丹波町本庄＊',
    topPointIsArea: false,
    prefScales: [
      {pref: '京都府', scale: 20},
      {pref: '大阪府', scale: 10},
      {pref: '兵庫県', scale: 10},
    ],
    points: [
      {pref: '京都府', name: '京丹波町本庄＊', scale: 20, isArea: false},
      {pref: '京都府', name: '京丹波町橋爪＊', scale: 10, isArea: false},
      {pref: '京都府', name: '亀岡市安町', scale: 10, isArea: false},
      {pref: '京都府', name: '南丹市美山町島＊', scale: 10, isArea: false},
      {pref: '京都府', name: '南丹市日吉町保野田＊', scale: 10, isArea: false},
      {pref: '京都府', name: '福知山市内記', scale: 10, isArea: false},
      {pref: '京都府', name: '福知山市三和町千束＊', scale: 10, isArea: false},
      {pref: '京都府', name: '綾部市若竹町＊', scale: 10, isArea: false},
      {pref: '大阪府', name: '能勢町森上＊', scale: 10, isArea: false},
      {pref: '兵庫県', name: '三田市下里＊', scale: 10, isArea: false},
      {pref: '兵庫県', name: '丹波篠山市杉＊', scale: 10, isArea: false},
      {pref: '兵庫県', name: '丹波市青垣町＊', scale: 10, isArea: false},
      {pref: '兵庫県', name: '丹波市市島町＊', scale: 10, isArea: false},
    ],
    ...over,
  } as QuakeEvent;
}

test('震度図の点解決: ＊付き13地点が全て解決し3府県の代表マーカーになる', () => {
  const index = buildStationCoordIndex(KYOTO_STATIONS);
  const e = kyotoQuake();
  const {points, unresolved} = quakeMapPoints(e, index);
  assert.equal(unresolved, 0);
  assert.equal(points.length, 3);
  const byPref = new Map(points.map(p => [p.name, p]));
  // 📌 京都府は最大震度2の京丹波町本庄＊が代表点になる
  assert.equal(byPref.get('京都府')?.rank, 20);
  assert.equal(byPref.get('京都府')?.markerLabel, '2');
  assert.equal(byPref.get('京都府')?.lat, 35.26667);
  assert.equal(byPref.get('京都府')?.lon, 135.4);
  assert.equal(byPref.get('大阪府')?.rank, 10);
  assert.equal(byPref.get('大阪府')?.markerLabel, '1');
  assert.equal(byPref.get('兵庫県')?.rank, 10);
  assert.equal(byPref.get('兵庫県')?.markerLabel, '1');
  // 📌 未解決0なら震源地の注記に未表示の断り書きは付かない
  const hypo = quakePanelItems(e, unresolved).find(i => i.label === '震源地');
  assert.ok(!(hypo?.note ?? '').includes('特定できず'));
  // 📌 表示名（points の name）は正規化で書き換えない
  assert.equal(e.points[0].name, '京丹波町本庄＊');
});

/* ------------------
   2026-12-13 17:14 紀伊水道 M2.7 最大震度1の実イベント。
   観測点は和歌山県湯浅町青木＊の1地点だけで、修正前は
   その1地点も未特定になりマーカーが1つも出なかった。
   座標は観測点マスタの実測値（34.03333, 135.18333）。
   ------------------ */
test('震度図の点解決: 紀伊水道の＊付き1地点が解決しマーカーになる', () => {
  const index = buildStationCoordIndex([
    {addr: '湯浅町青木', lat: 34.03333, lon: 135.18333},
  ]);
  const e = kyotoQuake({
    key: 'kii-20261213-1714',
    time: '2026/12/13 17:14:00',
    announcedTime: '2026/12/13 17:16:00',
    hypocenter: '紀伊水道',
    magnitude: 2.7,
    depthKm: 50,
    maxScale: 10,
    lat: 33.8,
    lon: 135,
    topPoint: '湯浅町青木＊',
    prefScales: [{pref: '和歌山県', scale: 10}],
    points: [
      {pref: '和歌山県', name: '湯浅町青木＊', scale: 10, isArea: false},
    ],
  });
  const {points, unresolved} = quakeMapPoints(e, index);
  assert.equal(unresolved, 0);
  assert.equal(points.length, 1);
  assert.equal(points[0]?.name, '和歌山県');
  assert.equal(points[0]?.rank, 10);
  assert.equal(points[0]?.markerLabel, '1');
  assert.equal(points[0]?.lat, 34.03333);
  assert.equal(points[0]?.lon, 135.18333);
  const hypo = quakePanelItems(e, unresolved).find(i => i.label === '震源地');
  assert.ok(!(hypo?.note ?? '').includes('特定できず'));
});

test('震度図の点解決: 半角 * 付き・区域塗りでも＊を正規化して引く', () => {
  const index = buildStationCoordIndex(KYOTO_STATIONS);
  const e = kyotoQuake({
    points: [
      {pref: '京都府', name: '京丹波町本庄*', scale: 20, isArea: false},
      {pref: '大阪府', name: '能勢町森上*', scale: 10, isArea: false},
    ],
  });
  const {points, unresolved} = quakeMapPoints(e, index);
  assert.equal(unresolved, 0);
  assert.equal(points.length, 2);
  // 🗺️ 区域塗り（quakeRegionScales）も同じ解決を使う。京都府の
  // 観測点を覆う矩形区域には最大震度2が入る
  const regions: RegionPolygons = {
    テスト地域: {
      code: 1,
      pref: '京都府',
      polygons: [
        [
          [
            [135.0, 35.0],
            [135.7, 35.0],
            [135.7, 35.4],
            [135.0, 35.4],
            [135.0, 35.0],
          ],
        ],
      ],
    },
  };
  const scales = quakeRegionScales(kyotoQuake(), index, regions);
  assert.equal(scales.get('テスト地域'), 20);
});

test('観測点索引: マスター側が＊付きでも＊無しの名前で引ける', () => {
  const index = buildStationCoordIndex([
    {addr: '京丹波町本庄＊', lat: 35.26667, lon: 135.4},
    {addr: '能勢町森上*', lat: 34.97, lon: 135.4},
  ]);
  assert.deepEqual(index.get('京丹波町本庄'), {lat: 35.26667, lon: 135.4});
  assert.deepEqual(index.get('能勢町森上'), {lat: 34.97, lon: 135.4});
  const e = kyotoQuake({
    points: [
      {pref: '京都府', name: '京丹波町本庄', scale: 20, isArea: false},
      {pref: '大阪府', name: '能勢町森上', scale: 10, isArea: false},
    ],
  });
  const {points, unresolved} = quakeMapPoints(e, index);
  assert.equal(unresolved, 0);
  assert.equal(points.length, 2);
});

test('観測点索引: ＊無しの実在エントリを別名で上書きしない', () => {
  const index = buildStationCoordIndex([
    {addr: '京丹波町本庄＊', lat: 35.0, lon: 135.0},
    {addr: '京丹波町本庄', lat: 35.26667, lon: 135.4},
  ]);
  // 📌 完全一致が常に優先される（＊付きは＊付きの、＊無しは
  // ＊無しの座標を引く）
  assert.deepEqual(index.get('京丹波町本庄'), {lat: 35.26667, lon: 135.4});
  assert.deepEqual(index.get('京丹波町本庄＊'), {lat: 35.0, lon: 135.0});
});

test('normalizeStationName: 末尾の＊だけを落とす', () => {
  assert.equal(normalizeStationName('京丹波町本庄＊'), '京丹波町本庄');
  assert.equal(normalizeStationName('京丹波町本庄*'), '京丹波町本庄');
  assert.equal(normalizeStationName('亀岡市安町'), '亀岡市安町');
  // 📌 名前の途中にある＊は落とさない
  assert.equal(normalizeStationName('京＊丹波町'), '京＊丹波町');
});
