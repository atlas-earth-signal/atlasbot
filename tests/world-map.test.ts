// ==========================================
// 🌏 オリジナル世界地図のテスト
// ==========================================
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {skipWithoutWorld} from './helpers/assets.js';
import {
  buildWorldMapPng,
  loadWorldCountries,
  useWorldOverview,
  WORLD_CENTER_LON,
  worldProjection,
} from '../src/render/maps/world-map.js';

test(
  '同梱の国別ポリゴンが読め、日本が含まれる',
  {skip: skipWithoutWorld},
  () => {
    const countries = loadWorldCountries();
    assert.ok(countries.length > 150);
    const japan = countries.find(c => c.id === '392');
    assert.ok(japan);
    assert.equal(japan.name, 'Japan');
    assert.ok(japan.polys.length > 0);
  },
);

test('投影: 中心経度が矩形の中央、東京は中心付近に出る', () => {
  const rect = {x: 0, y: 0, w: 720, h: 360};
  const {project} = worldProjection(rect);
  const center = project(35.7, WORLD_CENTER_LON);
  assert.ok(Math.abs(center.x - 360) < 1);
  // 📍 日本中心の世界地図では、アメリカは右側（太平洋の向こう）、
  // ヨーロッパは左側に出る
  const ny = project(40.7, -74);
  assert.ok(ny.x > 540);
  const london = project(51.5, 0);
  assert.ok(london.x < 180);
});

test('useWorldOverview: 日本周辺は広域概観、遠方だけ世界地図', () => {
  assert.equal(useWorldOverview(null), false);
  // 千島・台湾は日本周辺の広域ビューで足りる
  assert.equal(useWorldOverview({lat: 49.154, lon: 156.201}), false);
  assert.equal(useWorldOverview({lat: 24.4, lon: 121.9}), false);
  // アリューシャン・インドネシア・南米は世界地図
  assert.equal(useWorldOverview({lat: 51.4, lon: 177.6}), true);
  assert.equal(useWorldOverview({lat: -2.5, lon: 102}), true);
  assert.equal(useWorldOverview({lat: -30, lon: -70}), true);
});

test(
  'ドット判定マスク: 東京は陸かつ日本、太平洋は海',
  {skip: skipWithoutWorld},
  async () => {
    const {worldMaskAt, worldDotSpacing} =
      await import('../src/render/maps/world-map.js');
    // 📍 内陸の確実な陸地点（長野付近）で判定する。東京は湾岸で
    // マスクのセル境界に当たることがあるため
    assert.equal(worldMaskAt('land', 36.6, 138.1), true);
    assert.equal(worldMaskAt('japan', 36.6, 138.1), true);
    assert.equal(worldMaskAt('japan', 51.5, 0), false);
    assert.equal(worldMaskAt('land', 0, -150), false);
    assert.ok(worldDotSpacing(1232) > worldDotSpacing(288));
  },
);

test('buildWorldMapPng: PNG が返る', async () => {
  const png = await buildWorldMapPng({lat: 51.4, lon: 177.6});
  assert.ok(png.length > 1000);
  assert.equal(png.subarray(0, 4).toString('hex'), '89504e47');
});
