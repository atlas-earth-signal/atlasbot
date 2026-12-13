// ==========================================
// 🧭 地図の位置合わせ（ズレ）回帰テスト
// ==========================================
// 実測に基づく不整合の再発防止:
// - 射影そのもの（Web メルカトル / 正距円筒）に系統的なずれは無い
//   （基準点の内包・描画ピクセル照合で確認済み）
// - 一方、下地の NE 10m 行政界は公式データ（国土数値情報・
//   Geoshape 等）由来の正確な境界から、県境で中央値 0.32km /
//   p90 1.43km / 最大 6.9km ずれており、中ズーム（幅 5〜11°）
//   のレポート図では重畳する塗り（正確な地理に従う）が県境を
//   越えて見える。street-map の高精度レイヤー適用範囲を
//   12° まで広げ、下地の陸地・県境を正確な境界に一致させる。
// このファイルは (1) 基準点が正しい行政区画に入ること、
// (2) 中ズームで高精度レイヤーが効くこと、(3) 描画された県境線が
// 高精度の線データと一致すること、を固定する。
import assert from 'node:assert/strict';
import test from 'node:test';
import {skipWithoutMapAssets} from './helpers/assets.js';
import {createCanvas} from '@napi-rs/canvas';
import {
  ACCURATE_MAX_SPAN,
  drawStreetMap,
  loadAccurateAdmin,
  loadAccurateCountry,
  loadStreetData,
} from '../src/render/maps/street-map.js';
import {
  computeMapView,
  projectInView,
  MAP_H,
  MAP_W,
} from '../src/render/maps/core.js';
import {countryAt} from '../src/render/maps/region-maps.js';
import {worldMaskAt} from '../src/render/maps/world-map.js';

// 📍 リング列（[lon, lat] 列）への点の内包判定（偶奇規則）
function pointInRings(
  lon: number,
  lat: number,
  rings: [number, number][][],
): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (
        yi > lat !== yj > lat &&
        lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
      ) {
        inside = !inside;
      }
    }
  }
  return inside;
}

// 🏛️ 都道府県コード（JIS 順）→ 正式名
const PREF_NAMES = [
  '北海道',
  '青森県',
  '岩手県',
  '宮城県',
  '秋田県',
  '山形県',
  '福島県',
  '茨城県',
  '栃木県',
  '群馬県',
  '埼玉県',
  '千葉県',
  '東京都',
  '神奈川県',
  '新潟県',
  '富山県',
  '石川県',
  '福井県',
  '山梨県',
  '長野県',
  '岐阜県',
  '静岡県',
  '愛知県',
  '三重県',
  '滋賀県',
  '京都府',
  '大阪府',
  '兵庫県',
  '奈良県',
  '和歌山県',
  '鳥取県',
  '島根県',
  '岡山県',
  '広島県',
  '山口県',
  '徳島県',
  '香川県',
  '愛媛県',
  '高知県',
  '福岡県',
  '佐賀県',
  '長崎県',
  '熊本県',
  '大分県',
  '宮崎県',
  '鹿児島県',
  '沖縄県',
];

// 🏛️ 県庁所在地（市役所・都庁の所在地）
const CAPITALS: {pref: string; lat: number; lon: number}[] = [
  {pref: '北海道', lat: 43.0642, lon: 141.3469},
  {pref: '青森県', lat: 40.8246, lon: 140.74},
  {pref: '岩手県', lat: 39.7036, lon: 141.1527},
  {pref: '宮城県', lat: 38.2682, lon: 140.8694},
  {pref: '秋田県', lat: 39.7186, lon: 140.1024},
  {pref: '山形県', lat: 38.2554, lon: 140.3396},
  {pref: '福島県', lat: 37.7503, lon: 140.4676},
  {pref: '茨城県', lat: 36.3418, lon: 140.4468},
  {pref: '栃木県', lat: 36.5551, lon: 139.8828},
  {pref: '群馬県', lat: 36.3895, lon: 139.0634},
  {pref: '埼玉県', lat: 35.8617, lon: 139.6455},
  {pref: '千葉県', lat: 35.6074, lon: 140.1065},
  {pref: '東京都', lat: 35.6895, lon: 139.6917},
  {pref: '神奈川県', lat: 35.4437, lon: 139.638},
  {pref: '新潟県', lat: 37.9022, lon: 139.0236},
  {pref: '富山県', lat: 36.6959, lon: 137.2137},
  {pref: '石川県', lat: 36.5613, lon: 136.6562},
  {pref: '福井県', lat: 36.0652, lon: 136.2216},
  {pref: '山梨県', lat: 35.6642, lon: 138.5684},
  {pref: '長野県', lat: 36.6513, lon: 138.181},
  {pref: '岐阜県', lat: 35.4233, lon: 136.7607},
  {pref: '静岡県', lat: 34.9769, lon: 138.3831},
  {pref: '愛知県', lat: 35.1815, lon: 136.9066},
  {pref: '三重県', lat: 34.7303, lon: 136.5086},
  {pref: '滋賀県', lat: 35.0045, lon: 135.8686},
  {pref: '京都府', lat: 35.0116, lon: 135.7681},
  {pref: '大阪府', lat: 34.6937, lon: 135.5023},
  {pref: '兵庫県', lat: 34.6901, lon: 135.1956},
  {pref: '奈良県', lat: 34.6851, lon: 135.8049},
  {pref: '和歌山県', lat: 34.2261, lon: 135.1675},
  {pref: '鳥取県', lat: 35.5011, lon: 134.2351},
  {pref: '島根県', lat: 35.4723, lon: 133.0505},
  {pref: '岡山県', lat: 34.6551, lon: 133.9195},
  {pref: '広島県', lat: 34.3853, lon: 132.4553},
  {pref: '山口県', lat: 34.1861, lon: 131.4705},
  {pref: '徳島県', lat: 34.0703, lon: 134.5548},
  {pref: '香川県', lat: 34.3401, lon: 134.0434},
  {pref: '愛媛県', lat: 33.8392, lon: 132.7657},
  {pref: '高知県', lat: 33.5597, lon: 133.5311},
  {pref: '福岡県', lat: 33.5904, lon: 130.4017},
  {pref: '佐賀県', lat: 33.2635, lon: 130.3009},
  {pref: '長崎県', lat: 32.7503, lon: 129.8779},
  {pref: '熊本県', lat: 32.8062, lon: 130.7058},
  {pref: '大分県', lat: 33.2382, lon: 131.6126},
  {pref: '宮崎県', lat: 31.9111, lon: 131.4202},
  {pref: '鹿児島県', lat: 31.5602, lon: 130.5581},
  {pref: '沖縄県', lat: 26.2124, lon: 127.6809},
];

test(
  '位置合わせ: 県庁所在地は自県の高精度ポリゴン（市区町村の和集合）内にある',
  {skip: skipWithoutMapAssets},
  () => {
    const jp = loadAccurateCountry('JPN');
    assert.ok(jp, 'JPN の高精度データが読めない');
    const ringsByPref = new Map<string, [number, number][][]>();
    for (const u of jp.units) {
      const code = Number(u.v.pr);
      if (!Number.isFinite(code) || code < 1 || code > 47) continue;
      const name = PREF_NAMES[code - 1];
      const list = ringsByPref.get(name) ?? [];
      list.push(...u.v.p);
      ringsByPref.set(name, list);
    }
    assert.equal(ringsByPref.size, 47, '47 都道府県ぶんの和集合が作れない');
    for (const c of CAPITALS) {
      const rings = ringsByPref.get(c.pref)!;
      assert.ok(
        pointInRings(c.lon, c.lat, rings),
        `${c.pref} の県庁所在地 (${c.lat}, ${c.lon}) が自県の外にある`,
      );
    }
  },
);

test(
  '位置合わせ: 東京駅は千代田区内、大阪駅は大阪市北区内にある',
  {skip: skipWithoutMapAssets},
  () => {
    const jp = loadAccurateCountry('JPN');
    assert.ok(jp);
    const chiyoda = jp.units.find(u => u.v.n === '千代田区');
    assert.ok(chiyoda, '千代田区が見つからない');
    assert.ok(
      pointInRings(139.7671, 35.6812, chiyoda.v.p),
      '東京駅が千代田区の外',
    );
    const kita = jp.units.find(u => u.v.n === '大阪市北区');
    assert.ok(kita, '大阪市北区が見つからない');
    assert.ok(
      pointInRings(135.4959, 34.7025, kita.v.p),
      '大阪駅が大阪市北区の外',
    );
  },
);

test(
  '位置合わせ: 高精度レイヤーは中ズーム（幅 10.5°）でも効き、全国表示では効かない',
  {skip: skipWithoutMapAssets},
  () => {
    // 📐 ズーム7相当（幅 10.5°）の関東表示 → 日本の高精度データが有効
    const mid = loadAccurateAdmin(
      {minLon: 136.0, minLat: 34.0, maxLon: 146.5, maxLat: 39.5},
      10.5,
    );
    assert.ok(
      mid.usedJp && mid.countries.has('JPN'),
      '中ズームで JPN が有効にならない',
    );
    assert.ok(
      mid.units.length > 0 && mid.prefLines.length > 0,
      '中ズームで境界データが空',
    );
    // 📐 適用上限ちょうどは有効、上限超は無効（全国表示は NE のまま）
    assert.ok(
      ACCURATE_MAX_SPAN >= 10.5 && ACCURATE_MAX_SPAN < 21,
      '適用範囲が想定外',
    );
    const wide = loadAccurateAdmin(
      {minLon: 129.0, minLat: 31.0, maxLon: 150.0, maxLat: 46.0},
      21,
    );
    assert.equal(wide.units.length, 0, '全国表示で高精度レイヤーが出てしまう');
  },
);

test(
  '位置合わせ: 地域・世界図の国判定は基準点で正しい',
  {skip: skipWithoutMapAssets},
  () => {
    assert.equal(countryAt(35.6812, 139.7671)?.name, 'Japan', '東京駅');
    assert.equal(countryAt(34.7025, 135.4959)?.name, 'Japan', '大阪駅');
    assert.equal(countryAt(43.0686, 141.3508)?.name, 'Japan', '札幌駅');
    assert.equal(countryAt(33.5897, 130.4207)?.name, 'Japan', '博多駅');
    assert.equal(countryAt(26.2124, 127.6809)?.name, 'Japan', '那覇市役所');
    assert.equal(countryAt(37.5, 137.3)?.name, 'Japan', '能登半島');
    assert.equal(countryAt(25.0329, 121.5654)?.name, 'Taiwan', '台北');
    assert.equal(countryAt(37.5665, 126.978)?.name, 'South Korea', 'ソウル');
    assert.equal(countryAt(35.55, 139.85), null, '東京湾は海（国なし）');
    // 🗾 ドットマトリクス世界図の陸地マスク
    assert.equal(worldMaskAt('land', 37.5, 137.3), true, '能登半島は陸地');
    assert.equal(worldMaskAt('land', 35.55, 139.85), false, '東京湾は海');
  },
);

// 📐 線分列が経度 lon と交わる緯度のうち、帯 [latLo, latHi] 内で
// 最も北のものを返す（県境の横断線測定用）
function northernmostCrossing(
  lines: [number, number][][],
  lon: number,
  latLo: number,
  latHi: number,
): number | null {
  let best: number | null = null;
  for (const line of lines) {
    for (let i = 0; i + 1 < line.length; i++) {
      const [x1, y1] = line[i];
      const [x2, y2] = line[i + 1];
      if ((x1 - lon) * (x2 - lon) > 0 || x1 === x2) continue;
      const t = (lon - x1) / (x2 - x1);
      const lat = y1 + t * (y2 - y1);
      if (lat >= latLo && lat <= latHi && (best === null || lat > best))
        best = lat;
    }
  }
  return best;
}

test(
  '位置合わせ: 中ズームで描画した県境線は高精度の県境と一致する（群馬県北端）',
  {skip: skipWithoutMapAssets},
  () => {
    // 🎯 群馬県北端（経度 139.10°）は NE admin_1 の境界が正確な
    // 境界より約 0.02°（約 2.2km）南にずれる代表地点。修正前は
    // この緯度に線が引かれ、塗りが県境を越えて見えた
    const LON = 139.1;
    const view = computeMapView(
      [
        {lat: 37.058, lon: LON},
        {lat: 36.6, lon: 138.8},
      ],
      MAP_W,
      MAP_H,
      256,
      false,
      8, // ズーム8相当（幅 5.27°）を強制する
    );
    const spanLonDeg = (MAP_W / (256 * 2 ** view.zoom)) * 360;
    assert.ok(
      spanLonDeg > 4.0 && spanLonDeg <= ACCURATE_MAX_SPAN,
      `前提の表示幅でない: span=${spanLonDeg}`,
    );
    // 🌐 ビューの緯度経度範囲（ワールド座標から逆算）
    const worldSize = 256 * 2 ** view.zoom;
    const latOfWorldY = (y: number) =>
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / worldSize))) * 180) /
      Math.PI;
    const bbox = {
      minLon: (view.left / worldSize) * 360 - 180,
      maxLon: ((view.left + MAP_W) / worldSize) * 360 - 180,
      minLat: latOfWorldY(view.top + MAP_H),
      maxLat: latOfWorldY(view.top),
    };
    const acc = loadAccurateAdmin(bbox, spanLonDeg);
    const expected = northernmostCrossing(
      acc.prefLines.map(l => l.v),
      LON,
      37.0,
      37.15,
    );
    assert.ok(expected !== null, '高精度の県境が横断線と交わらない');
    // 📏 判別力の確認: NE 側の同地点の境界は 0.012° 以上ずれている
    const data = loadStreetData();
    const gunmaNe = data.admin1.find(
      u => u.v.n === '群馬県' && u.v.cc === 'JPN',
    );
    assert.ok(gunmaNe, 'NE の群馬県が見つからない');
    const neCross = northernmostCrossing(gunmaNe.v.p, LON, 37.0, 37.15);
    assert.ok(neCross !== null, 'NE の県境が横断線と交わらない');
    assert.ok(
      Math.abs(expected - neCross) >= 0.012,
      `横断地点の判別力が不足: 高精度=${expected} NE=${neCross}`,
    );

    // 🖌️ 実投影（core の Web メルカトル）で下地だけを描画する
    const canvas = createCanvas(MAP_W, MAP_H);
    const ctx = canvas.getContext('2d');
    drawStreetMap(
      ctx,
      {x: 0, y: 0, w: MAP_W, h: MAP_H},
      {
        centerLat: 0,
        centerLon: 0,
        spanLonDeg,
        labels: false,
        relief: false,
        credit: false,
        projector: {
          project: (lat, lon) => projectInView(view, lat, lon),
          inverse: (x, y) => {
            // 🔍 projectInView の逆算（緯度は二分探索、経度は線形）
            let lo = -85,
              hi = 85;
            for (let i = 0; i < 40; i++) {
              const midLat = (lo + hi) / 2;
              if (projectInView(view, midLat, LON).y > y) lo = midLat;
              else hi = midLat;
            }
            return {lat: (lo + hi) / 2, lon: LON};
          },
          bbox,
          lonSpanDeg: spanLonDeg,
        },
      },
    );
    // 🔍 横断線の列で、期待緯度付近の暗い境界ピクセルを探す
    const img = ctx.getImageData(0, 0, MAP_W, MAP_H).data;
    const px = Math.round(projectInView(view, 37.05, LON).x);
    const yExp = projectInView(view, expected, LON).y;
    let found = false;
    for (
      let y = Math.floor(yExp) - 2;
      y <= Math.ceil(yExp) + 2 && !found;
      y++
    ) {
      if (y < 0 || y >= MAP_H) continue;
      const o = (y * MAP_W + px) * 4;
      const r = img[o],
        g = img[o + 1],
        b = img[o + 2];
      // 🖌️ 県境線は rgba(105,95,88,0.8) を陸色に重ねた暖色グレー
      if (r < 190 && Math.abs(r - g) < 30 && Math.abs(g - b) < 30) found = true;
    }
    assert.ok(
      found,
      `描画した県境線が高精度の緯度 ${expected.toFixed(3)} 付近に無い`,
    );
    // 🔍 NE の緯度付近には線が無いこと（古い境界が残っていない）
    const yNe = projectInView(view, neCross, LON).y;
    let foundNe = false;
    for (
      let y = Math.floor(yNe) - 1;
      y <= Math.ceil(yNe) + 1 && !foundNe;
      y++
    ) {
      if (y < 0 || y >= MAP_H) continue;
      const o = (y * MAP_W + px) * 4;
      const r = img[o],
        g = img[o + 1],
        b = img[o + 2];
      if (r < 190 && Math.abs(r - g) < 30 && Math.abs(g - b) < 30)
        foundNe = true;
    }
    assert.ok(
      !foundNe,
      `NE の古い緯度 ${neCross.toFixed(3)} にも線が残っている`,
    );
  },
);

// ------------------------------------------
// 🗾 野付湾の NE 残片（2026-12-07 EEW 図）の回帰
// ------------------------------------------
// 2026-12-07 14:57 根室地方中部 M4.3 の EEW（予報）図で、野付湾の
// 海上に陸色の小片が浮いた。原因は NE 10m の陸地ポリゴン（index
// 1983）のローブが KSJ（国土数値情報）の海岸から最大約 4.6km
// 海側へはみ出し、高精度ポリゴンの描き直しに先立つ消去帯
// （境界リング ±2.2km）の外側に残ったこと。対策として、高精度
// データが寄与する国のカバー bbox 内では NE の陸地を描かず、
// 陸地は高精度ポリゴンだけで決めるようにした（street-map.ts の
// 陸地クリップ）。本テストは当該フレームを固定し、(1) ローブの
// あった場所が海になること、(2) KSJ の野付半島の砂州と別海町
// 本土が陸のままであること、をピクセルで固定する。
const NOTSUKE_FRAME = {
  minLon: 144.844,
  maxLon: 145.503,
  minLat: 43.349,
  maxLat: 43.708,
};

// 🎯 緯度経度フレームに対する Web メルカトル投影（テスト用）
function frameProjector(frame: {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}) {
  const merc = (lat: number): number =>
    Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 180 / 2));
  const yTop = merc(frame.maxLat);
  const yBot = merc(frame.minLat);
  return {
    project: (lat: number, lon: number): {x: number; y: number} => ({
      x: ((lon - frame.minLon) / (frame.maxLon - frame.minLon)) * MAP_W,
      y: ((yTop - merc(lat)) / (yTop - yBot)) * MAP_H,
    }),
    inverse: (x: number, y: number): {lat: number; lon: number} => ({
      lon: frame.minLon + (x / MAP_W) * (frame.maxLon - frame.minLon),
      lat:
        (Math.atan(Math.sinh(yTop - (y / MAP_H) * (yTop - yBot))) * 180) /
        Math.PI,
    }),
    bbox: frame,
    lonSpanDeg: frame.maxLon - frame.minLon,
  };
}

// 🖌️ フレームを下地だけ描画し、指定地点のピクセル種別を返す
function renderPixelKinds(
  frame: {minLon: number; maxLon: number; minLat: number; maxLat: number},
  probes: {lon: number; lat: number}[],
): ('LAND' | 'SEA' | string)[] {
  const canvas = createCanvas(MAP_W, MAP_H);
  const ctx = canvas.getContext('2d');
  const proj = frameProjector(frame);
  drawStreetMap(
    ctx,
    {x: 0, y: 0, w: MAP_W, h: MAP_H},
    {
      centerLat: (frame.minLat + frame.maxLat) / 2,
      centerLon: (frame.minLon + frame.maxLon) / 2,
      spanLonDeg: frame.maxLon - frame.minLon,
      labels: false,
      relief: false,
      credit: false,
      projector: proj,
    },
  );
  const img = ctx.getImageData(0, 0, MAP_W, MAP_H).data;
  return probes.map(({lon, lat}) => {
    const p = proj.project(lat, lon);
    const o = (Math.round(p.y) * MAP_W + Math.round(p.x)) * 4;
    const [r, g, b] = [img[o], img[o + 1], img[o + 2]];
    if (r === 247 && g === 244 && b === 238) return 'LAND'; // #f7f4ee
    if (r === 170 && g === 211 && b === 223) return 'SEA'; // #aad3df
    return `OTHER(${r},${g},${b})`;
  });
}

test(
  '位置合わせ: 野付湾の NE 残片が消え、KSJ の砂州・本土は陸のまま（2026-12-07 EEW フレーム）',
  {skip: skipWithoutMapAssets},
  () => {
    // 🔍 前提の固定: ローブ地点は NE の陸地ポリゴン内（修正前は
    // ここが陸色に塗られた）で、KSJ のどの市区町村にも入らない。
    // 砂州地点は別海町（KSJ）内にある
    const lobe = {lon: 145.282, lat: 43.526};
    const lobe2 = {lon: 145.292, lat: 43.538};
    const spit = {lon: 145.272, lat: 43.609};
    const data = loadStreetData();
    assert.ok(
      data.land.some(l => pointInRings(lobe.lon, lobe.lat, l.v)),
      '前提: ローブ地点が NE 陸地の外（データが変わった？）',
    );
    const jp = loadAccurateCountry('JPN');
    assert.ok(jp);
    const jpRings = jp.units.flatMap(u => u.v.p);
    assert.ok(
      !pointInRings(lobe.lon, lobe.lat, jpRings),
      '前提: ローブ地点が KSJ 内にある',
    );
    assert.ok(
      !pointInRings(lobe2.lon, lobe2.lat, jpRings),
      '前提: ローブ地点2が KSJ 内にある',
    );
    const betsukai = jp.units.find(u => u.v.n === '別海町');
    assert.ok(betsukai, '別海町が見つからない');
    assert.ok(
      pointInRings(spit.lon, spit.lat, betsukai.v.p),
      '前提: 砂州地点が別海町の外',
    );

    // 🔍 カバー範囲の固定: この表示では JPN の bbox が陸地クリップ
    // の対象になる
    const acc = loadAccurateAdmin(
      {
        minLon: NOTSUKE_FRAME.minLon - 0.1,
        maxLon: NOTSUKE_FRAME.maxLon + 0.1,
        minLat: NOTSUKE_FRAME.minLat - 0.1,
        maxLat: NOTSUKE_FRAME.maxLat + 0.1,
      },
      NOTSUKE_FRAME.maxLon - NOTSUKE_FRAME.minLon,
    );
    assert.ok(
      acc.coverBboxes.some(
        ([a, b, c, d]) =>
          a === 122.9326 && b === 20.4229 && c === 153.9861 && d === 45.5572,
      ),
      'JPN の bbox がカバー範囲に入っていない',
    );

    // 🖌️ 実描画のピクセル固定
    const kinds = renderPixelKinds(NOTSUKE_FRAME, [
      lobe,
      lobe2,
      spit,
      {lon: 145.2, lat: 43.5}, // 別海町本土（KSJ 内）
      {lon: 145.48, lat: 43.38}, // 太平洋側の海上
    ]);
    assert.equal(kinds[0], 'SEA', `ローブ地点が海でない: ${kinds[0]}`);
    assert.equal(kinds[1], 'SEA', `ローブ地点2が海でない: ${kinds[1]}`);
    assert.equal(kinds[2], 'LAND', `KSJ の砂州が陸でない: ${kinds[2]}`);
    assert.equal(kinds[3], 'LAND', `別海町本土が陸でない: ${kinds[3]}`);
    assert.equal(kinds[4], 'SEA', `太平洋側が海でない: ${kinds[4]}`);
  },
);

test(
  '位置合わせ: 台湾フレームでは高精度レイヤー併用でも陸海が描かれる（対照）',
  {skip: skipWithoutMapAssets},
  () => {
    // 🎯 日本国外の対照: 台湾本島（TWN の高精度ポリゴン内）は陸、
    // 台湾海峡は海、澎湖・馬公（離島の市も高精度データにある）は
    // 陸として描かれること。日本の修正（カバー範囲では陸地を
    // 高精度ポリゴンだけで決める）が国外の描画を壊していない
    const frame = {minLon: 118.9, maxLon: 122.1, minLat: 22.6, maxLat: 25.4};
    const twn = loadAccurateCountry('TWN');
    assert.ok(twn);
    const magong = twn.units.find(u => u.v.n.includes('馬公'));
    assert.ok(magong, '馬公市が見つからない');
    assert.ok(
      pointInRings(119.565, 23.571, magong.v.p),
      '前提: 馬公の地点が馬公市の外',
    );
    const kinds = renderPixelKinds(frame, [
      {lon: 120.85, lat: 24.15}, // 台中内陸
      {lon: 119.35, lat: 24.6}, // 台湾海峡
      {lon: 119.565, lat: 23.571}, // 澎湖・馬公
    ]);
    assert.equal(kinds[0], 'LAND', `台中内陸が陸でない: ${kinds[0]}`);
    assert.equal(kinds[1], 'SEA', `台湾海峡が海でない: ${kinds[1]}`);
    assert.equal(kinds[2], 'LAND', `馬公が陸でない: ${kinds[2]}`);
  },
);
