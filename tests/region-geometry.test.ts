// ==========================================
// 🧪 区域塗りの形状（市区町村ポリゴンによる組み立て）の回帰テスト
// ==========================================
// 📌 区域ポリゴン（NII Geoshape 由来）は海岸線の一般化が粗く、
// 小さな島が丸ごと欠落する（熊本県天草・芦北地方 M2.6 の
// 実例の図で境界線が粗く見える）。塗りの形状を同梱の
// 高精度行政界（国土数値情報 N03 由来）の市区町村ポリゴンで
// 組み立てる regionFillGeometry の割り当て規則を固定する。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {skipWithoutOsmstyle} from './helpers/assets.js';
import {regionFillGeometry} from '../src/render/maps/region-geometry.js';
import {
  pointInPolygon,
  pointInRing,
  type RegionPolygons,
} from '../src/render/maps/region-fill.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const regions = JSON.parse(
  readFileSync(
    join(
      HERE,
      '..',
      '..',
      'tests',
      'golden',
      'fixtures',
      'regions-excerpt.json',
    ),
    'utf8',
  ),
) as RegionPolygons;

// 📐 リング列（even-odd）への点内判定
function inRings(
  lon: number,
  lat: number,
  rings: [number, number][][],
): boolean {
  let inside = false;
  for (const ring of rings) {
    if (pointInRing(lon, lat, ring)) inside = !inside;
  }
  return inside;
}

test(
  '区域塗りの形状: 天草・芦北は市区町村ポリゴンで組み立てられ、小島も含む',
  {skip: skipWithoutOsmstyle},
  () => {
    const geometry = regionFillGeometry(regions);
    const rings = geometry.get('熊本県天草・芦北');
    assert.ok(rings, '熊本県天草・芦北の形状がある');
    // 📊 実測: 区域ポリゴンは 33 リング・694 頂点、構成市区町村
    // （天草市・上天草市・苓北町・芦北町・津奈木町・水俣市）の
    // union は 1,939 リング・6,970 頂点
    assert.ok(rings.length >= 1500, `リング数 ${rings.length}`);
    const verts = rings.reduce((sum, r) => sum + r.length, 0);
    assert.ok(verts >= 6000, `頂点数 ${verts}`);
    // 📍 天草市の小島の重心（130.28805, 32.33854）は区域ポリゴン
    // の外だが、組み立てた形状の内側
    const entry = regions['熊本県天草・芦北'];
    assert.equal(pointInPolygon(130.28805, 32.33854, entry.polygons), false);
    assert.equal(inRings(130.28805, 32.33854, rings), true);
    // 📍 区域外の市区町村（熊本市中央区付近）は含まれない
    assert.equal(inRings(130.71, 32.8, rings), false);
  },
);

test(
  '区域塗りの形状: 群馬県南部のように内陸の区域でも組み立てられる',
  {skip: skipWithoutOsmstyle},
  () => {
    const geometry = regionFillGeometry(regions);
    const rings = geometry.get('群馬県南部');
    assert.ok(rings && rings.length > 0, '群馬県南部の形状がある');
    // 📍 前橋市大手町（36.39, 139.06。群馬県南部の構成市区町村）
    // は形状の内側
    assert.equal(inRings(139.06, 36.39, rings), true);
  },
);

test('区域塗りの形状: 同じマスターではキャッシュが効く', () => {
  assert.equal(regionFillGeometry(regions), regionFillGeometry(regions));
});
