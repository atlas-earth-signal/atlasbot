// ==========================================
// 海底地形グリッド（ETOPO1 由来）のテスト
// ==========================================
// 水深グリッドの読み込みと参照値、および海底陰影の描画が海の画素
// だけを変え、陸の画素を変えないことを固定する。グリッドの生成は
// scripts/build-bathymetry.mjs（出典: NOAA NCEI ETOPO1）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {skipWithoutOsmstyle} from './helpers/assets.js';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {
  bathymetryAt,
  buildStreetMapPng,
  loadBathymetryGrid,
} from '../src/render/maps/street-map.js';

test(
  'bathymetry grid: 標高グリッドと同じ幾何で読み込める',
  {skip: skipWithoutOsmstyle},
  () => {
    const g = loadBathymetryGrid();
    assert.ok(g, '水深グリッドが読み込めない');
    assert.equal(g.cols, 7200);
    assert.equal(g.rows, 2880);
    assert.equal(g.step, 0.05);
    assert.equal(g.latMax, 84);
  },
);

test(
  'bathymetryAt: 海溝・深海は深く、陸は 0',
  {skip: skipWithoutOsmstyle},
  () => {
    // 日本海溝（39.0, 143.8）。0.05° セル平均のため軸上の最深部
    // （約 -8,000m）より浅く出る。桁の確認に留める
    const trench = bathymetryAt(39.0, 143.8);
    assert.ok(trench < -4000, `trench=${trench}`);
    // マリアナ海溝付近（15.0, 147.5）
    const mariana = bathymetryAt(15.0, 147.5);
    assert.ok(mariana < -6000, `mariana=${mariana}`);
    // 太平洋の深海平原（30.0, 160.0）
    const abyss = bathymetryAt(30.0, 160.0);
    assert.ok(abyss < -4000 && abyss > -7000, `abyss=${abyss}`);
    // 陸（東京・富士山）は 0
    assert.equal(bathymetryAt(35.68, 139.69), 0);
    assert.equal(bathymetryAt(35.36, 138.73), 0);
    // グリッド範囲外（lat -70）は 0
    assert.equal(bathymetryAt(-70, 140), 0);
  },
);

test(
  'seafloor relief: 海の画素だけが変わり、陸の画素は不変',
  {skip: skipWithoutOsmstyle},
  async () => {
    const opts = {centerLat: 36, centerLon: 142, spanLonDeg: 12, labels: false};
    const off = await buildStreetMapPng({...opts, seafloor: false});
    const on = await buildStreetMapPng({...opts, seafloor: true});
    const px = async (buf: Buffer): Promise<Uint8ClampedArray> => {
      const img = await loadImage(buf);
      const canvas = createCanvas(img.width, img.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(0, 0, img.width, img.height).data;
    };
    const [a, b] = [await px(off), await px(on)];
    const W = 2560;
    let diff = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])
        diff++;
    }
    // 日本海溝を含む画角のため、海の陰影で相応の画素が変わる
    assert.ok(diff > 50000, `diff=${diff}`);
    // 内陸（長野付近: x 466..526, y 567..627）のブロックは完全一致
    for (let y = 567; y < 627; y++) {
      for (let x = 466; x < 526; x++) {
        const o = (y * W + x) * 4;
        assert.equal(b[o], a[o], `land pixel changed at ${x},${y}`);
        assert.equal(b[o + 1], a[o + 1]);
        assert.equal(b[o + 2], a[o + 2]);
      }
    }
  },
);
