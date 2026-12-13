// ==========================================
// 🗺️ 地域別オリジナル詳細地図のテスト
// ==========================================
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {skipWithoutWorld} from './helpers/assets.js';
import {
  buildRegionMapPng,
  countryAt,
  countryNameJa,
  regionById,
  regionForHypo,
  WORLD_REGIONS,
} from '../src/render/maps/region-maps.js';

test('regionForHypo: 代表地点が期待の地域に入る', () => {
  assert.equal(regionForHypo(24.4, 121.9)?.id, 'east-asia'); // 台湾
  assert.equal(regionForHypo(49.154, 156.201)?.id, 'north-pacific'); // 千島
  assert.equal(regionForHypo(51.4, 177.6)?.id, 'north-pacific'); // アリューシャン
  assert.equal(regionForHypo(51.4, -176)?.id, 'north-pacific'); // アリューシャン（西経側）
  assert.equal(regionForHypo(-2.5, 102)?.id, 'southeast-asia'); // スマトラ
  assert.equal(regionForHypo(39, 35)?.id, 'middle-east'); // トルコ
  assert.equal(regionForHypo(48, 2)?.id, 'europe'); // フランス
  assert.equal(regionForHypo(40, -100)?.id, 'north-america'); // アメリカ中部
  assert.equal(regionForHypo(-30, -70)?.id, 'south-america'); // チリ
  assert.equal(regionForHypo(-25, 133)?.id, 'oceania'); // オーストラリア中部
  assert.equal(regionForHypo(0, -30), null); // 大西洋中央は地域なし
});

test('地域は12件で、IDが一意', () => {
  assert.equal(WORLD_REGIONS.length, 12);
  assert.equal(new Set(WORLD_REGIONS.map(r => r.id)).size, 12);
});

test(
  'countryAt: 陸は国を返し、海は null、日本は Japan',
  {skip: skipWithoutWorld},
  () => {
    assert.equal(countryAt(36.6, 138.1)?.name, 'Japan');
    assert.equal(countryAt(48.8, 2.3)?.name, 'France');
    assert.equal(countryAt(0, -150), null);
  },
);

test('countryNameJa: 主要国は日本語、未登録は原名', () => {
  assert.equal(countryNameJa('United States of America'), 'アメリカ');
  assert.equal(countryNameJa('Indonesia'), 'インドネシア');
  assert.equal(countryNameJa('N. Mariana Is.'), '北マリアナ諸島');
  assert.equal(countryNameJa('Macedonia'), '北マケドニア');
  assert.equal(countryNameJa('Narnia'), 'Narnia');
});

test('buildRegionMapPng: PNG が返る', async () => {
  const region = regionById('southeast-asia');
  assert.ok(region);
  const png = await buildRegionMapPng(region, {lat: -2.5, lon: 102});
  assert.ok(png.length > 1000);
  assert.equal(png.subarray(0, 4).toString('hex'), '89504e47');
});
