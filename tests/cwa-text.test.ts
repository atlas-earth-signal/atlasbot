// ==========================================
// 台湾（CWA）地名の日本語表記のテスト
// ==========================================
// 2026-12-07 11:45 の実際の投稿で、CWA 由来の震源地名・県市名が
// 繁体字の原文のまま表示されたことへの回帰。
// フィクスチャの文字列はすべて実在の CWA データ（実際の投稿・
// ハブ側の国外地震フィクスチャ・既存テストの実イベント形）
// から取り、作り話の文字列は使わない。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  displayHypocenter,
  displayPrefName,
  isCwaEvent,
  localizeCwaChars,
  localizeCwaHypocenter,
} from '../src/domain/cwa-text.js';
import {buildQuakeEmbed} from '../src/discord/embeds/quake.js';
import {quakePanelItems} from '../src/render/maps/quake-map.js';
import {buildAlertEmbed} from '../src/discord/global/embeds.js';
import type {QuakeEvent} from '../src/domain/types.js';

const BASE = {
  receivedAt: '2026-12-07T02:50:00.000Z',
  updatedAt: '2026-12-07T02:50:00.000Z',
};

// 2026-12-07 11:45 台湾・花蓮 M3.8（実際の投稿そのものの形）
function screenshotQuake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: '551:2026/12/07 11:45:34|@23.7,121.2',
    telegramId: 'cwa:115000',
    time: '2026/12/07 11:45:34',
    announcedTime: '2026/12/07 11:48:00',
    originTime: '2026/12/07 11:45:34',
    hypocenter: '花蓮縣政府南南西方 88.7 公里（位於花蓮縣卓溪鄉）',
    magnitude: 3.8,
    depthKm: 16.4,
    maxScale: 20,
    tsunamiKind: 'Unknown',
    tsunamiText: null,
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: '',
    lat: 23.7,
    lon: 121.2,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [
      {pref: '花蓮縣', scale: 20},
      {pref: '臺東縣', scale: 20},
      {pref: '南投縣', scale: 20},
      {pref: '嘉義縣', scale: 10},
    ],
    points: [],
    source: 'cwa',
    sources: ['cwa'],
    ...over,
  } as QuakeEvent;
}

// ------------------------------------------
// 対象イベントの判定
// ------------------------------------------
test('isCwaEvent: cwa を含む国外イベントだけが対象', () => {
  assert.equal(isCwaEvent(screenshotQuake()), true);
  // 統合イベント（気象庁経路と混ざる形）も対象
  assert.equal(isCwaEvent(screenshotQuake({sources: ['p2p', 'cwa']})), true);
  // sources が空なら source を見る
  assert.equal(isCwaEvent(screenshotQuake({sources: []})), true);
  // 他機関だけの国外イベントは対象外
  assert.equal(
    isCwaEvent(screenshotQuake({source: 'usgs', sources: ['usgs']})),
    false,
  );
  assert.equal(
    isCwaEvent(screenshotQuake({source: 'emsc', sources: ['cwa', 'emsc']})),
    true,
  );
  // 国内イベントは常に対象外
  assert.equal(isCwaEvent(screenshotQuake({foreign: false})), false);
});

// ------------------------------------------
// 漢字の置換
// ------------------------------------------
test('localizeCwaChars: 実データに現れる字だけを置換する', () => {
  assert.equal(localizeCwaChars('花蓮縣'), '花蓮県');
  assert.equal(localizeCwaChars('臺東縣'), '台東県');
  assert.equal(localizeCwaChars('臺北市'), '台北市');
  assert.equal(localizeCwaChars('臺灣'), '台湾');
  assert.equal(localizeCwaChars('秀林鄉'), '秀林郷');
  assert.equal(localizeCwaChars('安南區'), '安南区');
  assert.equal(localizeCwaChars('萬那杜群島'), '万那杜群島');
  // 置換対象の無い文字列はそのまま
  assert.equal(localizeCwaChars('南投縣'), '南投県');
  assert.equal(localizeCwaChars('新北市'), '新北市');
  assert.equal(localizeCwaChars('熊本県'), '熊本県');
});

// ------------------------------------------
// 震源地書式の整形（実データの形）
// ------------------------------------------
test('localizeCwaHypocenter: 実際の投稿（全角括弧・単一空白）の形', () => {
  assert.equal(
    localizeCwaHypocenter('花蓮縣政府南南西方 88.7 公里（位於花蓮縣卓溪鄉）'),
    '花蓮県政府の南南西方 88.7km（花蓮県卓溪郷）',
  );
  // 2026-12-02 台湾東部海域 M4.5 の実形
  assert.equal(
    localizeCwaHypocenter('宜蘭縣政府南南東方 38.8 公里（位於臺灣東部海域）'),
    '宜蘭県政府の南南東方 38.8km（台湾東部海域）',
  );
});

test('localizeCwaHypocenter: CWA 原文（半角括弧・二重空白）の形', () => {
  assert.equal(
    localizeCwaHypocenter('宜蘭縣政府東南方  3.7  公里 (位於宜蘭縣五結鄉)'),
    '宜蘭県政府の東南方 3.7km（宜蘭県五結郷）',
  );
  assert.equal(
    localizeCwaHypocenter('花蓮縣政府北北東方  29.4  公里 (位於花蓮縣秀林鄉)'),
    '花蓮県政府の北北東方 29.4km（花蓮県秀林郷）',
  );
  assert.equal(
    localizeCwaHypocenter(
      '臺東縣政府南南東方  101.9  公里 (位於臺灣東南部海域)',
    ),
    '台東県政府の南南東方 101.9km（台湾東南部海域）',
  );
  assert.equal(
    localizeCwaHypocenter('臺南市政府西北西方  5.6  公里 (位於臺南市安南區)'),
    '台南市政府の西北西方 5.6km（台南市安南区）',
  );
  assert.equal(
    localizeCwaHypocenter('雲林縣政府東南東方  23.2  公里 (位於雲林縣古坑鄉)'),
    '雲林県政府の東南東方 23.2km（雲林県古坑郷）',
  );
});

test('localizeCwaHypocenter: 距離を持たない形は漢字の置換だけ', () => {
  assert.equal(
    localizeCwaHypocenter('花蓮縣政府東方海域'),
    '花蓮県政府東方海域',
  );
  assert.equal(localizeCwaHypocenter('大洋洲 萬那杜群島'), '大洋洲 万那杜群島');
});

// ------------------------------------------
// 描画への適用（Embed・パネル）と非対象の不変
// ------------------------------------------
test('Embed: 実際の投稿の見出しと各地の最大震度が日本語表記になる', () => {
  const embed = buildQuakeEmbed(screenshotQuake());
  const json = embed.toJSON();
  assert.equal(
    json.title,
    '国外地震情報（台湾） 花蓮県政府の南南西方 88.7km（花蓮県卓溪郷）',
  );
  const prefs = json.fields?.find(f => f.name === '各地の最大震度')?.value;
  assert.equal(prefs, '花蓮県 2 / 台東県 2 / 南投県 2 / 嘉義県 1');
});

test('レポート地図パネル: 震源地が日本語表記になる', () => {
  const items = quakePanelItems(screenshotQuake());
  assert.equal(
    items.find(i => i.label === '震源地')?.values[0],
    '花蓮県政府の南南西方 88.7km（花蓮県卓溪郷）',
  );
});

test('非 CWA の国外イベントは同じ文字列でも原文のまま', () => {
  const e = screenshotQuake({source: 'usgs', sources: ['usgs']});
  assert.equal(
    displayHypocenter(e),
    '花蓮縣政府南南西方 88.7 公里（位於花蓮縣卓溪鄉）',
  );
  assert.equal(displayPrefName(e, '花蓮縣'), '花蓮縣');
  assert.equal(
    buildQuakeEmbed(e).toJSON().title,
    '国外地震情報（台湾） 花蓮縣政府南南西方 88.7 公里（位於花蓮縣卓溪鄉）',
  );
});

test('ATLAS Global の Embed は CWA イベントでも原文のまま', () => {
  const data = buildAlertEmbed(screenshotQuake()).data;
  assert.equal(
    data.title,
    'M3.8 Earthquake — 花蓮縣政府南南西方 88.7 公里（位於花蓮縣卓溪鄉）',
  );
});
