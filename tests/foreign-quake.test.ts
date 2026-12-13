// ==========================================
// 🧪 国外地震の地図・文言の回帰テスト
// ==========================================
// 📌 2026-11-30 の台湾（CWA）地震で出た3点セットへの回帰:
// - 日本の観測点マスターに無い国外観測点が1点も描かれない
// - GSI pale に陸地が無い地域で地図が真っ白な海になる
// - 繁体字の地名が豆腐（□）になる／津波文言が Embed と地図で食い違う
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {prefScaleLine, tsunamiKindLabel} from '../src/discord/embeds/quake.js';
import {
  bundledFontsDir,
  isFallbackFontRegistered,
} from '../src/render/fonts.js';
import {mapCreditForSources} from '../src/render/maps/core.js';
import {
  buildQuakeMapPng,
  quakeMapPoints,
  quakeRegionScales,
  reportTsunamiText,
  type StationCoordIndex,
} from '../src/render/maps/quake-map.js';
import type {RegionPolygons} from '../src/render/maps/region-fill.js';
import {TSUNAMI_KIND_TEXTS} from '../src/domain/scale.js';
import type {QuakeEvent} from '../src/domain/types.js';

const BASE = {
  source: 'cwa',
  sources: ['cwa'],
  receivedAt: '2026-11-30T00:12:00.000Z',
  updatedAt: '2026-11-30T00:12:00.000Z',
};

// 🌏 2026-11-30 09:09 台湾・宜蘭の地震（実イベントと同形）
function foreignQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: '551:2026/11/30 09:09:04|@24.7,121.8',
    telegramId: 'cwa:115000',
    time: '2026/11/30 09:09:04',
    announcedTime: '2026/11/30 09:12:00',
    originTime: '2026/11/30 09:09:04',
    hypocenter: '宜蘭縣政府東南方  3.7  公里 (位於宜蘭縣五結鄉)',
    magnitude: 3.9,
    depthKm: 80.5,
    maxScale: 20,
    tsunamiKind: 'Unknown',
    tsunamiText: null,
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: '',
    lat: 24.7,
    lon: 121.79,
    topPoint: '牛鬥',
    topPointIsArea: false,
    prefScales: [
      {pref: '宜蘭縣', scale: 20},
      {pref: '新北市', scale: 10},
    ],
    points: [],
    ...over,
  } as QuakeEvent;
}

const TAIWAN_POINTS: QuakeEvent['points'] = [
  {
    pref: '宜蘭縣',
    name: '牛鬥',
    scale: 20,
    isArea: false,
    lat: 24.638,
    lon: 121.574,
  },
  {
    pref: '宜蘭縣',
    name: '蘇澳',
    scale: 10,
    isArea: false,
    lat: 24.595,
    lon: 121.851,
  },
  {
    pref: '新北市',
    name: '汐止',
    scale: 10,
    isArea: false,
    lat: 25.067,
    lon: 121.662,
  },
];

// ------------------------------------------
// 📍 点解決（自身の座標）
// ------------------------------------------
test('震度図の点解決: マスターに無い国外観測点は自身の座標で描く', () => {
  const index: StationCoordIndex = new Map();
  const {points, unresolved} = quakeMapPoints(
    foreignQuake({points: TAIWAN_POINTS}),
    index,
  );
  assert.equal(unresolved, 0);
  // 📌 県ごとに代表点が1つずつ立つ
  assert.equal(points.length, 2);
  const yilan = points.find(p => p.name === '宜蘭縣');
  // 📌 代表点は県内の最大震度の点（牛鬥、震度2）
  assert.equal(yilan?.lat, 24.638);
  assert.equal(yilan?.lon, 121.574);
  assert.equal(yilan?.rank, 20);
});

test('震度図の点解決: マスターで引ける点はマスター優先（通常動作の不変）', () => {
  const index: StationCoordIndex = new Map([['牛鬥', {lat: 35.0, lon: 138.0}]]);
  const e = foreignQuake({
    prefScales: [{pref: '宜蘭縣', scale: 20}],
    points: [
      {
        pref: '宜蘭縣',
        name: '牛鬥',
        scale: 20,
        isArea: false,
        lat: 24.638,
        lon: 121.574,
      },
    ],
  });
  const {points, unresolved} = quakeMapPoints(e, index);
  assert.equal(unresolved, 0);
  assert.equal(points[0].lat, 35.0);
  assert.equal(points[0].lon, 138.0);
});

test('震度図の点解決: 座標を持たない点は未解決として数える', () => {
  const index: StationCoordIndex = new Map();
  const e = foreignQuake({
    points: [
      // 📌 地域代表点は座標を持たないのが通常。その場合は
      {pref: '宜蘭縣', name: '宜蘭縣', scale: 20, isArea: true},
      {pref: '宜蘭縣', name: '牛鬥', scale: 20, isArea: false},
    ],
  });
  const {points, unresolved} = quakeMapPoints(e, index);
  assert.equal(points.length, 0);
  assert.equal(unresolved, 2);
});

test('区域塗りの入力: 自身の座標で解決した点も区域判定に使う', () => {
  const regions: RegionPolygons = {
    テスト区域: {
      code: 1,
      pref: '宜蘭縣',
      polygons: [
        [
          [
            [121.4, 24.5],
            [121.7, 24.5],
            [121.7, 24.8],
            [121.4, 24.8],
            [121.4, 24.5],
          ],
        ],
      ],
    },
  };
  const scales = quakeRegionScales(
    foreignQuake({points: TAIWAN_POINTS}),
    new Map(),
    regions,
  );
  // 📌 牛鬥（121.574, 24.638・震度2）だけが区域内
  assert.deepEqual([...scales.entries()], [['テスト区域', 20]]);
});

test('国外地震レポート図: 自身の座標だけでも PNG が生成できる', async () => {
  const png = await buildQuakeMapPng(
    foreignQuake({points: TAIWAN_POINTS}),
    new Map(),
  );
  assert.ok(png);
  assert.equal(png[0], 0x89); // 📌 'P'NG の先頭
  assert.equal(png[1], 0x50);
});

// ------------------------------------------
// 🗾 下地クレジット（自前描画の境界データ出典）
// ------------------------------------------
// 📌 下地は自前描画のため、実際に描いた出典への書換えを検証する
test('クレジット: 描いた境界データの出典だけが地図帰属に入り、データ出典は残る', () => {
  const credit =
    '地図: 国土地理院 / 震度: 気象庁（P2P地震情報）｜ATLAS 編集電文';
  assert.equal(
    mapCreditForSources(credit, ['国土数値情報']),
    '地図: 国土数値情報 / 震度: 気象庁（P2P地震情報）｜ATLAS 編集電文',
  );
  assert.equal(
    mapCreditForSources(credit, ['内政部国土測繪中心', 'geoBoundaries']),
    '地図: 内政部国土測繪中心・geoBoundaries / 震度: 気象庁（P2P地震情報）｜ATLAS 編集電文',
  );
  // 📌 ライセンス必須の出典が何も描かれていない場合は地図帰属
  // 自体を出さない（実際に描いた出典だけを出すクレジット方式）
  assert.equal(
    mapCreditForSources(credit, []),
    '震度: 気象庁（P2P地震情報）｜ATLAS 編集電文',
  );
});

// ------------------------------------------
// 🌊 津波文言の一本化
// ------------------------------------------
test('津波文言: Embed と地図パネルが同じ対応表の同じ行から取る', () => {
  for (const [kind, texts] of Object.entries(TSUNAMI_KIND_TEXTS)) {
    assert.equal(reportTsunamiText(kind), texts.term, `panel: ${kind}`);
    assert.equal(tsunamiKindLabel(kind), texts.embed, `embed: ${kind}`);
  }
  // 📌 食い違っていた未確定の語彙は両面とも「調査中」で一致する
  assert.equal(reportTsunamiText('Unknown'), '情報なし');
  assert.equal(reportTsunamiText('Checking'), '調査中');
  assert.equal(tsunamiKindLabel('Unknown'), '情報なし');
  assert.equal(tsunamiKindLabel('Checking'), '調査中');
  // 📌 未知の値・未設定はパネルに出さない（）
  assert.equal(reportTsunamiText(''), null);
  assert.equal(reportTsunamiText(null), null);
  assert.equal(reportTsunamiText(undefined), null);
  assert.equal(reportTsunamiText('???'), null);
});

// ------------------------------------------
// 📍 prefScaleLine の連結名ガード
// ------------------------------------------
test('prefScaleLine: 「、」で連結された都道府県名は表示しない', () => {
  const e = foreignQuake({
    prefScales: [
      {pref: '宜蘭縣', scale: 20},
      {pref: '新北市、臺北市、桃園市、新竹縣', scale: 10},
      {pref: '新北市', scale: 10},
    ],
  });
  // 📌 連結名は1件として数えず、「ほかN」にも入らない
  assert.equal(prefScaleLine(e), '宜蘭県 2 / 新北市 1');
  const onlyJoined = foreignQuake({
    prefScales: [{pref: '新北市、臺北市', scale: 10}],
  });
  assert.equal(prefScaleLine(onlyJoined), '');
});

// ------------------------------------------
// 📝 繁体字フォールバックフォントの cmap
// ------------------------------------------
// 📌 TTF の cmap からコードポイント→グリフ ID を引く最小パーサ
// （format 12 優先、無ければ format 4）
function cmapGlyphId(buf: Buffer, codePoint: number): number {
  const numTables = buf.readUInt16BE(4);
  let cmapOff = -1;
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    if (buf.toString('ascii', off, off + 4) === 'cmap')
      cmapOff = buf.readUInt32BE(off + 8);
  }
  if (cmapOff < 0) return 0;
  const nSub = buf.readUInt16BE(cmapOff + 2);
  const subs: {format: number; off: number}[] = [];
  for (let i = 0; i < nSub; i++) {
    const off = cmapOff + buf.readUInt32BE(cmapOff + 4 + i * 8 + 4);
    subs.push({format: buf.readUInt16BE(off), off});
  }
  for (const s of subs) {
    if (s.format !== 12) continue;
    const n = buf.readUInt32BE(s.off + 12);
    for (let g = 0; g < n; g++) {
      const goff = s.off + 16 + g * 12;
      const start = buf.readUInt32BE(goff);
      const end = buf.readUInt32BE(goff + 4);
      if (codePoint >= start && codePoint <= end) {
        return buf.readUInt32BE(goff + 8) + (codePoint - start);
      }
    }
    return 0;
  }
  for (const s of subs) {
    if (s.format !== 4) continue;
    const segCount = buf.readUInt16BE(s.off + 6) / 2;
    const endOff = s.off + 14;
    const startOff = endOff + 2 * segCount + 2;
    const deltaOff = startOff + 2 * segCount;
    const rangeOff = deltaOff + 2 * segCount;
    for (let i = 0; i < segCount; i++) {
      const start = buf.readUInt16BE(startOff + 2 * i);
      const end = buf.readUInt16BE(endOff + 2 * i);
      if (codePoint < start || codePoint > end) continue;
      const delta = buf.readInt16BE(deltaOff + 2 * i);
      const ro = buf.readUInt16BE(rangeOff + 2 * i);
      if (ro === 0) return (codePoint + delta) & 0xffff;
      const glyph = buf.readUInt16BE(
        rangeOff + 2 * i + ro + 2 * (codePoint - start),
      );
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  }
  return 0;
}

test('フォント: 繁体字フォールバックの cmap が郷・縣・臺を含む', t => {
  const dir = bundledFontsDir();
  const path = dir ? join(dir, 'NotoSansTC-Regular.ttf') : null;
  if (!path || !existsSync(path)) {
    // 📌 フォント実体はサイズの都合で別経路で配置される。無い環境
    // では検証自体をスキップする（登録コードはファイルが無い場合も
    // 壊れない作り）
    t.skip('NotoSansTC-Regular.ttf が同梱されていない環境');
    return;
  }
  const buf = readFileSync(path);
  // 📌 U+9109 鄉（Noto Sans JP に無い字）・U+7E23 縣・U+81FA 臺
  for (const cp of [0x9109, 0x7e23, 0x81fa]) {
    assert.ok(
      cmapGlyphId(buf, cp) > 0,
      `U+${cp.toString(16).toUpperCase()} のグリフがある`,
    );
  }
  assert.equal(isFallbackFontRegistered(), true);
});
