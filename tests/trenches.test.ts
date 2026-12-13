// ==========================================
// 海溝線データ（PB2002 由来）のテスト
// ==========================================
// 同梱データの読み込み・日本周辺セグメントの存在・ラベル
// アンカーが実線の上にあること、および trenches オプションが
// 既定 OFF で、海の画角でのみ画を変えることを固定する。
// データの生成は scripts/build-trenches.mjs（出典: PB2002、
// Bird 2003。ライセンス ODC-By 1.0、CREDITS.md に帰属表示）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {buildStreetMapPng} from '../src/render/maps/street-map.js';
import {
  isJapanTrenchFrame,
  loadTrenches,
  TRENCH_LABELS,
} from '../src/render/maps/trenches.js';

test('trenches: 同梱データが読み込め、日本周辺の境界が揃う', () => {
  const segments = loadTrenches();
  assert.ok(segments.length >= 60, `segments=${segments.length}`);
  const points = segments.reduce((n, s) => n + s.points.length, 0);
  assert.ok(points >= 1000, `points=${points}`);
  const names = new Set(segments.map(s => s.name));
  // 日本海溝（PA\OK）・千島海溝（OK/PA）・伊豆小笠原（PS/PA）・
  // 南海トラフ（AM/PS）・琉球海溝（ON/PS）・相模トラフ（OK-PS）
  for (const name of ['PA\\OK', 'OK/PA', 'PS/PA', 'AM/PS', 'ON/PS', 'OK-PS']) {
    assert.ok(names.has(name), `missing segment ${name}`);
  }
  // 全点が有効な緯度経度で、隣接点の跳び（日付変更線の横断線）が無い
  for (const s of segments) {
    for (let i = 0; i < s.points.length; i++) {
      const [lon, lat] = s.points[i];
      assert.ok(
        lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180,
        `${s.name}[${i}]`,
      );
      if (i > 0) {
        assert.ok(
          Math.abs(lon - s.points[i - 1][0]) <= 5,
          `${s.name} jump at ${i}`,
        );
      }
    }
  }
});

// 点と線分の距離（度単位の平面近似。この用途には十分）
function pointSegmentDistanceDeg(
  p: [number, number],
  a: [number, number],
  b: [number, number],
): number {
  const [px, py] = p;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t =
    len2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

test('trenches: ラベルアンカーが全て同梱データの線の上にある', () => {
  const segments = loadTrenches();
  assert.equal(TRENCH_LABELS.length, 6);
  for (const label of TRENCH_LABELS) {
    const p: [number, number] = [label.lon, label.lat];
    let best = Infinity;
    for (const s of segments) {
      for (let i = 0; i + 1 < s.points.length; i++) {
        best = Math.min(
          best,
          pointSegmentDistanceDeg(p, s.points[i], s.points[i + 1]),
        );
      }
    }
    // 座標の丸め（小数3桁）で生じる最大 0.001 度弱のずれだけ許す
    assert.ok(best < 0.01, `${label.name}: 線までの距離 ${best} 度`);
  }
});

test('trenches: 日本周辺フレーム判定', () => {
  // 日本全図（概観図・津波図の典型画角）
  assert.equal(
    isJapanTrenchFrame({minLon: 129, maxLon: 146, minLat: 31, maxLat: 46}),
    true,
  );
  // 世界図
  assert.equal(
    isJapanTrenchFrame({minLon: -40, maxLon: 320, minLat: -60, maxLat: 84}),
    false,
  );
  // 台湾周辺の地域図（日本周辺とはみなさない）
  assert.equal(
    isJapanTrenchFrame({minLon: 114, maxLon: 128, minLat: 18, maxLat: 29}),
    false,
  );
  // 日本周辺でも広すぎる画角は出さない
  assert.equal(
    isJapanTrenchFrame({minLon: 120, maxLon: 160, minLat: 25, maxLat: 50}),
    false,
  );
});

test('trenches: 既定 OFF では画が変わらず、ON では海の画角で線が増える', async () => {
  const opts = {centerLat: 36, centerLon: 142, spanLonDeg: 12, labels: false};
  const offDefault = await buildStreetMapPng({...opts});
  const offExplicit = await buildStreetMapPng({...opts, trenches: false});
  assert.ok(offDefault.equals(offExplicit), '既定と明示 OFF で画が違う');
  const on = await buildStreetMapPng({...opts, trenches: true});
  assert.ok(!offDefault.equals(on), 'ON でも画が変わらない');
  const countDiff = async (a: Buffer, b: Buffer): Promise<number> => {
    const pa = await pixels(a);
    const pb = await pixels(b);
    let n = 0;
    for (let i = 0; i < pa.length; i += 4) {
      if (Math.abs(pa[i] - pb[i]) > 32 || Math.abs(pa[i + 1] - pb[i + 1]) > 32)
        n++;
    }
    return n;
  };
  const diff = await countDiff(offDefault, on);
  // 日本海溝・伊豆小笠原海溝の線が入る画角。線だけの差分なので
  // 全体の 1% 未満に収まる控えめな量であることも併せて固定する
  assert.ok(diff > 100, `diff=${diff}`);
  assert.ok(diff < 9216, `diff=${diff}（線以外の変化が混ざっている疑い）`);
});

async function pixels(buf: Buffer): Promise<Uint8ClampedArray> {
  const img = await loadImage(buf);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, img.width, img.height).data;
}
