// ==========================================
// 🧪 簡易行政地図の下地データ（assets/osmstyle）のテスト
// ==========================================
// 素材が無い環境では理由付きで skip される（docs/assets.md）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {skipWithoutOsmstyle} from './helpers/assets.js';
import {
  buildStreetMapPng,
  elevationAt,
  loadAccurateAdmin,
  loadAccurateCountry,
  loadStreetData,
  streetDataCounts,
} from '../src/render/maps/street-map.js';
import {placeNameJa} from '../src/render/maps/place-names-ja.js';

test(
  'street data: 全データセットが読み込める',
  {skip: skipWithoutOsmstyle},
  () => {
    const counts = streetDataCounts();
    assert.ok(counts.land > 100, `land=${counts.land}`);
    assert.ok(counts.lakes > 100, `lakes=${counts.lakes}`);
    assert.ok(counts.admin1 > 1000, `admin1=${counts.admin1}`);
    assert.ok(counts.admin2 > 1000, `admin2=${counts.admin2}`);
    assert.ok(counts.places > 1000, `places=${counts.places}`);
    assert.ok(counts.marineLabels > 100, `marineLabels=${counts.marineLabels}`);
    assert.ok(counts.regionLabels > 100, `regionLabels=${counts.regionLabels}`);
  },
);

test(
  'street data: 行政界は日本語名付きで、日本は都道府県・台湾は県市が最細',
  {skip: skipWithoutOsmstyle},
  () => {
    const d = loadStreetData();
    // 📌 NE 10m の admin_2 は米国の郡のみで日本・台湾には無い。
    // 日本の最細は admin_1 の都道府県、台湾は admin_1 の県・市
    const nagano = d.admin1.find(u => u.v.n === '長野県');
    assert.ok(nagano, '長野県が見つからない');
    assert.ok(nagano.v.p.length > 0, '長野県に境界リングが無い');
    const taipei = d.admin1.find(u => u.v.n === '台北市');
    assert.ok(taipei, '台北市が見つからない');
    const la = d.admin2.find(u => u.v.n === 'ロサンゼルス郡');
    assert.ok(la, 'ロサンゼルス郡が見つからない');
  },
);

test('placeNameJa: 主要都市は日本語表記、同名都市は緯度で判別', () => {
  assert.equal(placeNameJa('Taipei'), '台北');
  assert.equal(placeNameJa('New York'), 'ニューヨーク');
  assert.equal(placeNameJa('Beijing'), '北京');
  assert.equal(placeNameJa('Busan'), '釜山');
  assert.equal(placeNameJa('Kochi', 33.5), '高知');
  assert.equal(placeNameJa('Kochi', 9.97), 'コーチ');
  assert.equal(placeNameJa('Nowhere Town'), 'Nowhere Town');
});

test(
  'elevationAt: 富士山は 2500m 超、太平洋は 0',
  {skip: skipWithoutOsmstyle},
  () => {
    // 📌 0.05° (約5km) グリッドでは独立峰の山頂はセル平均で低く
    // 出る (実標高 3776m に対し約2700m)。桁が合うことの確認に留める
    const fuji = elevationAt(35.36, 138.73);
    assert.ok(fuji > 2500, `fuji=${fuji}`);
    assert.equal(elevationAt(30.0, 160.0), 0);
  },
);

test(
  'street data: 地名に首都と大都市が含まれる',
  {skip: skipWithoutOsmstyle},
  () => {
    const d = loadStreetData();
    const tokyo = d.places.find(p => p.n === 'Tokyo');
    assert.ok(tokyo, 'Tokyo が見つからない');
    assert.equal(tokyo.cap, 1);
  },
);

test(
  'street data: NE 行政界は国コード (cc) を持ち、日本は JPN',
  {skip: skipWithoutOsmstyle},
  () => {
    const d = loadStreetData();
    const nagano = d.admin1.find(u => u.v.n === '長野県');
    assert.equal(nagano?.v.cc, 'JPN');
    const taipei = d.admin1.find(u => u.v.n === '台北市');
    assert.equal(taipei?.v.cc, 'TWN');
  },
);

test(
  'accurate admin (JP): 国土数値情報の全市区町村が入っている',
  {skip: skipWithoutOsmstyle},
  () => {
    const counts = streetDataCounts();
    assert.ok(counts.adminJp > 1500, `adminJp=${counts.adminJp}`);
    assert.ok(
      counts.adminAccurateCountries >= 200,
      `countries=${counts.adminAccurateCountries}`,
    );
    const jp = loadAccurateCountry('JPN');
    assert.ok(jp, 'JPN が読み込めない');
    const matsumoto = jp.units.find(u => u.v.n === '松本市');
    assert.ok(matsumoto, '松本市が見つからない');
    assert.equal(matsumoto.v.pr, '20');
    assert.ok(matsumoto.v.p.length > 0, '松本市に境界リングが無い');
    const chiyoda = jp.units.find(u => u.v.n === '千代田区');
    assert.ok(chiyoda, '千代田区が見つからない');
    assert.equal(chiyoda.v.pr, '13');
    assert.ok(jp.prefLines.length > 1000, `prefLines=${jp.prefLines.length}`);
  },
);

test(
  'accurate admin (world): geoBoundaries の ADM2 が国別に入っている',
  {skip: skipWithoutOsmstyle},
  () => {
    const usa = loadAccurateCountry('USA');
    assert.ok(usa, 'USA が読み込めない');
    assert.ok(
      usa.units.some(u => u.v.n === 'Los Angeles'),
      'Los Angeles 郡が見つからない',
    );
  },
);

test(
  'accurate admin (TWN): 台湾公式の郷鎮市區界線が入っている',
  {skip: skipWithoutOsmstyle},
  () => {
    // 出典は内政部国土測繪中心の公式データ（dataset 7441、TWD97）。
    // geoBoundaries の 2017 年ビンテージは彰化沿岸で現行境界と
    // 最大 2.6km ずれたため置き換えた（2026-12-02 実測）
    const twn = loadAccurateCountry('TWN');
    assert.ok(twn, 'TWN が読み込めない');
    assert.equal(twn.units.length, 368, `TWN units=${twn.units.length}`);
    const tamsui = twn.units.find(u => u.v.n === '淡水區');
    assert.ok(tamsui, '淡水區が見つからない');
    // 回帰防止: 淡水區のラベル点が既知の淡水付近（121.44, 25.17）
    // から大きくずれていないこと（測地系ずれの再発検出）
    assert.ok(
      Math.abs(tamsui.v.lon - 121.44) < 0.06,
      `淡水區 lon=${tamsui.v.lon}`,
    );
    assert.ok(
      Math.abs(tamsui.v.lat - 25.17) < 0.06,
      `淡水區 lat=${tamsui.v.lat}`,
    );
    assert.ok(tamsui.v.p.length > 0, '淡水區に境界リングが無い');
  },
);

test(
  'accurate admin: 表示範囲と幅で出し分ける',
  {skip: skipWithoutOsmstyle},
  () => {
    // 松本付近・狭い範囲 → 日本の高精度データが有効
    const jp = loadAccurateAdmin(
      {minLon: 137.0, minLat: 35.8, maxLon: 138.6, maxLat: 36.6},
      1.6,
    );
    assert.ok(jp.usedJp && jp.countries.has('JPN'), 'JPN が有効にならない');
    assert.ok(jp.units.length > 0 && jp.prefLines.length > 0);
    // 台北付近 → 台湾公式データ側が有効（福建沿岸を含まない範囲で
    // 確認する。広げると CHN の gb データも正当にヒットする）
    const tw = loadAccurateAdmin(
      {minLon: 121.2, minLat: 24.8, maxLon: 122.05, maxLat: 25.35},
      1.2,
    );
    assert.ok(tw.usedTwn && tw.countries.has('TWN'), 'TWN が有効にならない');
    assert.ok(!tw.usedJp && !tw.usedGb);
    // 広域表示では高精度レイヤーは出さない
    const wide = loadAccurateAdmin(
      {minLon: 130, minLat: 30, maxLon: 145, maxLat: 45},
      15,
    );
    assert.equal(wide.units.length, 0);
    assert.ok(!wide.usedJp && !wide.usedGb && !wide.usedTwn);
  },
);

test('buildStreetMapPng: PNG が返る', async () => {
  const png = await buildStreetMapPng({
    centerLat: 25.05,
    centerLon: 121.55,
    spanLonDeg: 1.2,
    hypo: {lat: 25.0, lon: 121.9},
    title: 'テスト',
  });
  assert.ok(png.length > 10000);
  assert.equal(png.subarray(0, 4).toString('hex'), '89504e47');
});
