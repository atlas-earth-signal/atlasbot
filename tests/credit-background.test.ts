// ==========================================
// 🧪 クレジット背景の回帰テスト
// ==========================================
// 📌 クレジット（出典表記）はタイルの上に直接描かれ、市街地
// などの busy なタイル上で読みにくかった。ヘッダーと同じ
// 半透明の濃色を背後に敷く処理が全レンダラーに効くことを、
// 共有ヘルパーの形状（純粋関数）と、各ビルダーが共有の
// assembleReportMap を通ること（＝クレジット描画経路は
// 1本だけ）で固定する。
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas} from '@napi-rs/canvas';
import {
  creditBandRect,
  FONT,
  H,
  MAP_H,
  OVERVIEW_H,
  OVERVIEW_W,
  OVERVIEW_X,
  OVERVIEW_Y,
  overviewCreditPanelRect,
  overviewCreditTextPos,
  W,
} from '../src/render/maps/core.js';
import {buildEewMapPng} from '../src/render/maps/eew-map.js';
import {buildPrefStationIndex} from '../src/render/maps/eew-area-coords.js';
import {buildStationCoordIndex} from '../src/domain/master.js';
import {buildQuakeMapPng} from '../src/render/maps/quake-map.js';
import {buildTsunamiMapPng} from '../src/render/maps/tsunami-map.js';
import {
  sampleEewEvent,
  sampleQuakeEvent,
  sampleTsunamiEvent,
} from '../src/discord/samples.js';

// 📐 PNG の IHDR から寸法を読む（帯でキャンバスが伸びていない
// ことの確認用。ピクセル比較はしない）
function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

test('creditBandRect: キャンバス下端の全幅帯でクレジット行を覆う', () => {
  const band = creditBandRect(W, H);
  assert.deepEqual(band, {x: 0, y: 686, w: 1280, h: 34});
  // 📌 クレジット行（13px・ベースライン = MAP_H - 14）の
  // 上端から下端までが帯の中に入る
  const baseline = MAP_H - 14;
  assert.ok(band.y <= baseline - 13, '帯の上端が文字の上端より上');
  assert.equal(band.y + band.h, H, '帯の下端がキャンバス下端と一致');
});

test('overviewCreditPanelRect: 概観図クレジットの文字を余白つきで覆う', () => {
  // 📌 描画側の基準: 右端 = 概観図の右端 - 6、下端 = 概観図の下端
  const right = OVERVIEW_X + OVERVIEW_W - 6;
  const bottom = OVERVIEW_Y + OVERVIEW_H;
  const panel = overviewCreditPanelRect(100, right, bottom);
  assert.deepEqual(panel, {x: 1146, y: 647, w: 112, h: 21});
  // 📌 クレジット行（11px・ベースライン = 下端 - 6）を覆い、
  // パネルが概観図の枠内に収まる
  const baseline = bottom - 6;
  assert.ok(panel.y <= baseline - 11, 'パネルの上端が文字の上端より上');
  assert.ok(panel.x >= OVERVIEW_X, 'パネルが概観図の左端からはみ出さない');
  // 📌 実測幅が小数でも幅は切り上げて文字を取りこぼさない
  assert.equal(overviewCreditPanelRect(100.2, right, bottom).w, 113);
});

test('overviewCreditTextPos: 文字がパネル内に左右対称の余白で収まる', () => {
  // 📌 文字を右寄せでパネルの右端に揃えると、余白（左右 6px
  // ずつの想定）が左側へ全て寄り、右余白が実質 0 になって
  // 最後の文字がパネルの右端（角丸）へ重なる。文字はパネル
  // 左端＋余白から左寄せで描くことを固定する
  const right = OVERVIEW_X + OVERVIEW_W - 6;
  const bottom = OVERVIEW_Y + OVERVIEW_H;
  const ctx = createCanvas(8, 8).getContext('2d');
  ctx.font = `11px ${FONT}`;
  // 📌 概観図クレジットへ到達しうる文字列は2つ（タイル出典で
  // 出し分け）。OSM の方が長く、最長ケースとして併せて固定する
  for (const credit of [
    '出典：国土地理院',
    '出典：© OpenStreetMap contributors',
  ]) {
    const textW = ctx.measureText(credit).width;
    const panel = overviewCreditPanelRect(textW, right, bottom);
    const pos = overviewCreditTextPos(textW, right, bottom);
    // 📐 パネル幅 = 実測幅（切り上げ）+ 左右の余白 6px ずつ
    assert.equal(panel.w, Math.ceil(textW) + 12);
    // 📐 左余白はちょうど 6px
    assert.equal(pos.x - panel.x, 6);
    // 📐 右余白も 6px 以上（実測幅の切り上げ分だけ広がる）
    assert.ok(
      panel.x + panel.w - (pos.x + textW) >= 6,
      '右余白が 6px 以上ある',
    );
    // 📐 ベースラインは概観図の下端 - 6
    assert.equal(pos.baselineY, bottom - 6);
  }
  // 📌 実測幅が小数でも不変条件が崩れない
  const panel = overviewCreditPanelRect(100.2, right, bottom);
  const pos = overviewCreditTextPos(100.2, right, bottom);
  assert.equal(pos.x - panel.x, 6);
  assert.ok(panel.x + panel.w - (pos.x + 100.2) >= 6, '右余白が 6px 以上ある');
});

test('全ビルダー: クレジット帯を敷いてもキャンバス寸法は 1280×720 のまま', async () => {
  // 📌 地震・EEW・津波の全ビルダーは assembleReportMap を共有し、
  // クレジット描画はその1経路だけ。帯の追加で寸法が変わらない
  // ことを各ビルダーの実描画で固定する（タイル取得は失敗して
  // フォールバック背景になる環境でも描画は完走する）
  const quake = await buildQuakeMapPng(
    sampleQuakeEvent(),
    buildStationCoordIndex([]),
  );
  assert.ok(quake);
  assert.deepEqual(pngSize(quake), {w: W, h: H});

  const eew = await buildEewMapPng(
    sampleEewEvent(),
    buildPrefStationIndex([], {}),
  );
  assert.ok(eew);
  assert.deepEqual(pngSize(eew), {w: W, h: H});

  const zones = {
    岩手県沿岸: {code: 1, lat: 39.0, lon: 141.9, stations: 5},
    宮城県沿岸: {code: 2, lat: 38.3, lon: 141.0, stations: 6},
    福島県沿岸: {code: 3, lat: 37.5, lon: 141.0, stations: 4},
    茨城県沿岸: {code: 4, lat: 36.5, lon: 140.7, stations: 3},
    '千葉県九十九里・外房': {code: 5, lat: 35.3, lon: 140.4, stations: 3},
    '相模湾・三浦半島': {code: 6, lat: 35.2, lon: 139.6, stations: 2},
    静岡県沿岸: {code: 7, lat: 34.9, lon: 138.9, stations: 4},
  };
  const tsunami = await buildTsunamiMapPng(sampleTsunamiEvent(), zones, null);
  assert.ok(tsunami);
  assert.deepEqual(pngSize(tsunami), {w: W, h: H});
});
