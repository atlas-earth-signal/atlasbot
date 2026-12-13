// ==========================================
// 🧪 全種別の画像生成の回帰テスト
// ==========================================
// 📌 実イベントのサンプル描画で確認した不具合の形:
// - 値（value 種別）が長いとパネル右端を突き抜けてはみ出す
//   （国外地震の津波「若干の海面変動（心配なし）」）
// - 折り返し項目（epicenter 種別）が行数上限で無言に切れる
//   （警報・線状降水帯・土砂災害の見出し、河川の基準水位）
// - 河川の基準水位の階段が途中で切れ、危険・発生が見えない
// - 津波の見出しが「津波情報（津波情報）」と重なる
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas} from '@napi-rs/canvas';
import {FONT_STACK} from '../src/render/fonts.js';
import {
  NOTE_LINE_H,
  OVERVIEW_Y,
  PANEL_W,
  PANEL_MIN_TOP,
  fitPanelYs,
  fittedPanelBottom,
  fitValueFontSize,
  panelItemContentBottom,
  panelItemHeight,
  panelLayout,
  panelNoteLines,
  wrapText,
  type ReportPanelItem,
} from '../src/render/maps/core.js';
import {quakePanelItems} from '../src/render/maps/quake-map.js';
import {
  riverPanelItems,
  riverThresholdLadder,
} from '../src/render/maps/river-map.js';
import {tsunamiMapTitle} from '../src/render/maps/tsunami-map.js';
import {tsunamiZoneCode} from '../src/render/maps/tsunami-zones.js';
import type {QuakeEvent, RiverEvent} from '../src/domain/types.js';

const ctx = createCanvas(8, 8).getContext('2d');
const PANEL_TEXT_W = PANEL_W - 40;

// 📝 折り返し: 収まらない文章は最終行が「…」で終わり、省略が分かる
test('wrapText truncates with an ellipsis instead of silently dropping text', () => {
  ctx.font = `bold 23px ${FONT_STACK}`;
  const headline =
    '宗谷地方では、強風や急な強い雨、落雷、濃霧による視程障害に注意してください。';
  const lines = wrapText(ctx, headline, PANEL_TEXT_W, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('…'), `expected ellipsis, got: ${lines[1]}`);
  for (const line of lines) {
    assert.ok(
      ctx.measureText(line).width <= PANEL_TEXT_W,
      `line too wide: ${line}`,
    );
  }
});

// 📝 折り返し: 英数字の単位（3.7km 等）は途中で割らない
test('wrapText does not split an ASCII number-unit token', () => {
  ctx.font = `bold 23px ${FONT_STACK}`;
  // 📌 台湾の地震の震源地名（CWA 原文を表示用に変換した形）。
  // 文字単位の折り返しでは「3.7k / m」に割れてしまう
  const lines = wrapText(
    ctx,
    '宜蘭縣政府の東南方 3.7km（宜蘭縣五結鄉）',
    PANEL_TEXT_W,
    2,
  );
  assert.ok(lines.length >= 1 && lines.length <= 2);
  assert.ok(
    lines.some(l => l.includes('3.7km')),
    `3.7km must stay on one line, got: ${JSON.stringify(lines)}`,
  );
  for (const line of lines) {
    assert.ok(
      ctx.measureText(line).width <= PANEL_TEXT_W,
      `line too wide: ${line}`,
    );
  }
});

// 📐 パネルの収まり保証: 収まる項目は通常の配置のまま
test('fitPanelYs leaves a fitting panel untouched', () => {
  const items: ReportPanelItem[] = [
    {label: '最大震度', sub: 'Max', values: ['5強'], kind: 'big'},
    {
      label: '発生時刻',
      sub: 'Date',
      values: ['2026/11/27', '10:00'],
      kind: 'date',
    },
  ];
  assert.deepEqual(fitPanelYs(items), panelLayout(items).ys);
});

// 📐 パネルの収まり保証: 軽いあふれは全体を上へずらして吸収する
test('fitPanelYs shifts a slightly overflowing panel up', () => {
  const items: ReportPanelItem[] = [
    {label: 'a', sub: 'A', values: ['1'], kind: 'big'},
    {label: 'b', sub: 'B', values: ['2'], kind: 'big'},
    {
      label: 'c',
      sub: 'C',
      values: [],
      kind: 'gauge',
      gauge: {
        min: 0,
        max: 5,
        baseColor: '#000000',
        boundaries: [],
        current: 3,
        currentLabel: '3',
      },
    },
    {
      label: 'd',
      sub: 'D',
      values: ['3'],
      kind: 'value',
      note: 'あ'.repeat(30),
    },
  ];
  const layout = panelLayout(items);
  assert.ok(
    layout.bottom > OVERVIEW_Y,
    `precondition: bottom=${layout.bottom}`,
  );
  assert.ok(
    layout.bottom - OVERVIEW_Y <= 24 - PANEL_MIN_TOP,
    'overflow within shift range',
  );
  const fitted = fitPanelYs(items);
  const diffs = fitted.map((y, i) => (i === 0 ? y : y - fitted[i - 1]));
  const origDiffs = layout.ys.map((y, i) =>
    i === 0 ? y : y - layout.ys[i - 1],
  );
  // 📌 ずらしだけの場合は項目間の間隔が保たれる
  assert.deepEqual(diffs.slice(1), origDiffs.slice(1));
  const bottom =
    fitted[fitted.length - 1] + panelItemContentBottom(items[items.length - 1]);
  assert.ok(bottom <= OVERVIEW_Y, `fitted bottom=${bottom}`);
});

// 📐 パネルの収まり保証: 大きなあふれは余白の圧縮で収める
// （項目は落とさない）
test('fitPanelYs compresses gaps for a large overflow without dropping items', () => {
  const items: ReportPanelItem[] = Array.from({length: 5}, (_, i) => ({
    label: `h${i}`,
    sub: 'H',
    values: ['1'],
    kind: 'big' as const,
  }));
  const layout = panelLayout(items);
  assert.ok(layout.bottom > OVERVIEW_Y);
  const fitted = fitPanelYs(items);
  assert.equal(fitted.length, items.length);
  assert.equal(fitted[0], PANEL_MIN_TOP);
  for (let i = 1; i < fitted.length; i++) {
    assert.ok(fitted[i] > fitted[i - 1], 'ys stay increasing');
  }
  const bottom =
    fitted[fitted.length - 1] + panelItemContentBottom(items[items.length - 1]);
  assert.ok(bottom <= OVERVIEW_Y, `fitted bottom=${bottom}`);
});

// 📝 折り返し: 収まる文章には省略記号を付けない
test('wrapText leaves fitting text untouched', () => {
  ctx.font = `bold 23px ${FONT_STACK}`;
  assert.deepEqual(wrapText(ctx, '天草灘', PANEL_TEXT_W, 2), ['天草灘']);
  const twoLines = wrapText(
    ctx,
    '宜蘭縣政府東南方 3.7 公里 （位於宜蘭縣五結鄉）',
    PANEL_TEXT_W,
    2,
  );
  assert.ok(!twoLines.join('').includes('…'));
});

// 📐 値のフォント縮小: 津波の長い文言がパネル幅に収まるサイズになる
test('fitValueFontSize shrinks long values to fit the panel', () => {
  const term = '若干の海面変動（心配なし）';
  const size = fitValueFontSize(ctx, term, PANEL_TEXT_W);
  assert.ok(size < 29, `expected shrink, got ${size}`);
  ctx.font = `bold ${size}px ${FONT_STACK}`;
  assert.ok(ctx.measureText(term).width <= PANEL_TEXT_W);
  // 📌 短い値は 29px
  assert.equal(fitValueFontSize(ctx, 'M7.5', PANEL_TEXT_W), 29);
});

// 🌋 国外・震度観測なし地震のパネル: 津波項目の値が幅に収まる
test('foreign no-intensity quake panel tsunami value fits after shrink', () => {
  const e = {
    kind: 'quake',
    key: '551:2026/11/30 12:08:00|@51.6,177.0',
    telegramId: 'x',
    time: '2026/11/30 12:08:00',
    announcedTime: '2026/11/30 12:54:35',
    originTime: '2026/11/30 12:08:00',
    hypocenter: 'アリューシャン列島ラット諸島',
    magnitude: 7.5,
    depthKm: null,
    maxScale: -1,
    tsunamiKind: 'NonEffective',
    tsunamiText: null,
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: 'None',
    lat: 51.6,
    lon: 177.0,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    source: 'p2p',
    sources: ['dmdss', 'p2p'],
    receivedAt: '2026-11-30T03:33:58.138Z',
    updatedAt: '2026-11-30T03:54:50.402Z',
  } as unknown as QuakeEvent;
  const items = quakePanelItems(e);
  const tsunami = items.find(i => i.label === '津波');
  assert.ok(tsunami, 'tsunami item exists');
  assert.equal(tsunami.values[0], '若干の海面変動（心配なし）');
  const size = fitValueFontSize(ctx, tsunami.values[0], PANEL_TEXT_W);
  ctx.font = `bold ${size}px ${FONT_STACK}`;
  assert.ok(ctx.measureText(tsunami.values[0]).width <= PANEL_TEXT_W);
});

const RIVER = {
  kind: 'river',
  key: 'river:level:2132000400004',
  source: 'kawabou',
  sources: ['kawabou'],
  metric: 'level',
  stationCode: '2132000400004',
  stationName: '調布橋',
  riverName: '多摩川',
  systemName: '多摩川水系',
  lat: null,
  lon: null,
  value: 3.42,
  rain10m: null,
  observedAt: '2026/11/26 11:20',
  time: '2026/11/26 11:20',
  levelState: '氾濫危険水位超過',
  stateSeverity: 4,
  thresholds: {
    standby: 1.0,
    caution: 2.0,
    refuge: 3.0,
    danger: 4.0,
    flood: 5.0,
  },
  receivedAt: '2026-11-30T00:00:00.000Z',
  updatedAt: '2026-11-30T00:00:00.000Z',
} as unknown as RiverEvent;

// 📏 基準水位: 現在値があればゲージで出し、全ての基準水位が
// 境界ラベルとして欠けずに残り、パネルに収まる
test('river panel shows the water-level gauge with all thresholds', () => {
  const items = riverPanelItems(RIVER);
  const item = items.find(i => i.label === '基準水位');
  assert.ok(item, 'gauge item survives the fit check');
  assert.equal(item.kind, 'gauge');
  assert.deepEqual(
    item.gauge?.boundaries.map(b => b.label),
    ['待機 1m', '注意 2m', '避難判断 3m', '危険 4m', '発生 5m'],
  );
  // 📐 パネル全体が概観図の上端までに収まる（組み立て側の
  // 調整＝fitPanelYs を通した後の下端で見る）
  assert.ok(fittedPanelBottom(items) <= OVERVIEW_Y);
});

// 📏 欠測では文字の階段へ戻り、3行まで許して危険・発生まで
// 欠かさず収まる（固定配置）
test('river threshold ladder is fully visible within the panel when the value is missing', () => {
  const missing = {...RIVER, value: null} as RiverEvent;
  const ladder = riverThresholdLadder(missing);
  assert.ok(ladder.includes('危険 4m') && ladder.includes('発生 5m'));
  const items = riverPanelItems(missing);
  const item = items.find(i => i.label === '基準水位');
  assert.ok(item, 'ladder item survives the fit check');
  assert.equal(item.maxLines, 3);
  ctx.font = `bold 23px ${FONT_STACK}`;
  const lines = wrapText(ctx, ladder, PANEL_TEXT_W, item.maxLines ?? 2);
  assert.equal(
    lines.join(''),
    ladder,
    'ladder renders in full without truncation',
  );
  // 📐 パネル全体が概観図の上端までに収まる
  assert.ok(panelLayout(items).bottom <= OVERVIEW_Y);
});

// 🌊 津波の見出し: 区分名が「津波情報」のときは重ねない
test('tsunami map title does not duplicate the grade label', () => {
  assert.equal(tsunamiMapTitle('Unknown'), '津波情報');
  assert.equal(tsunamiMapTitle('MajorWarning'), '津波情報（大津波警報）');
  assert.equal(tsunamiMapTitle('Warning'), '津波情報（津波警報）');
  assert.equal(tsunamiMapTitle('Watch'), '津波情報（津波注意報）');
});

// 🌊 海岸線マスターは予報区コードがキーのため、名称からコード
// へ変換できないと強調線が引けない（キー不一致の再発防止）。
// 表記ゆれは座標解決と同じ規則で吸収
test('tsunamiZoneCode resolves area names to master codes', () => {
  const zones = {
    岩手県: {code: 210, lat: 39.676, lon: 141.7856, stations: 0},
    宮城県: {code: 220, lat: 38.4609, lon: 141.2485, stations: 0},
  };
  assert.equal(tsunamiZoneCode(zones, '岩手県'), 210);
  assert.equal(tsunamiZoneCode(zones, '岩手県沿岸'), 210);
  assert.equal(tsunamiZoneCode(zones, '宮城県沿岸'), 220);
  assert.equal(tsunamiZoneCode(zones, '福島県沿岸'), null);
  assert.equal(tsunamiZoneCode(zones, ''), null);
});

// 📝 パネル注記の折り返し: 停電マップの実例では、市区町村
// リストが1行で描かれると右端で切れる（「留寿都村 約1」まで）。
// 注記は値と同じくパネル幅で折り返し、配置モデルも行数分だけ伸びる
test('panel notes wrap within the panel width and grow the layout', () => {
  const note = '蘭越町 約90戸、弟子屈町 約30戸、留寿都村 約10戸';
  const item: ReportPanelItem = {
    label: '停電中の市区町村',
    sub: 'Municipalities',
    values: ['3市区町村'],
    kind: 'value',
    note,
  };
  const lines = panelNoteLines(item, ctx);
  assert.ok(
    lines.length >= 2,
    `note wraps to multiple lines, got: ${lines.join('/')}`,
  );
  assert.equal(
    lines.join(''),
    note,
    'short note wraps without loss or ellipsis',
  );
  ctx.font = `14px ${FONT_STACK}`;
  for (const line of lines) {
    assert.ok(
      ctx.measureText(line).width <= PANEL_TEXT_W,
      `line too wide: ${line}`,
    );
  }
  // 📐 配置モデル: 注記の行数分だけ下端とスロット高さが伸びる
  const plain: ReportPanelItem = {...item, note: undefined};
  assert.equal(
    panelItemContentBottom(item),
    73 + NOTE_LINE_H * (lines.length - 1),
  );
  assert.equal(panelItemHeight(item), 82 + NOTE_LINE_H * (lines.length - 1));
  assert.ok(panelItemContentBottom(item) > panelItemContentBottom(plain));
  // 📐 注記が無い項目は通常寸法のまま
  assert.equal(panelItemContentBottom(plain), 53);
  assert.equal(panelItemHeight(plain), 60);
});

// 📝 震源地の注記（地震の「N地点は位置を特定できず」等）も同じく
// 折り返し、下端は値の行数と注記の行数の両方で伸びる
test('epicenter notes wrap and extend the content bottom', () => {
  const item: ReportPanelItem = {
    label: '震源地',
    sub: 'Epicenter',
    values: ['熊本県天草・芦北地方'],
    kind: 'epicenter',
    note: '水俣市牧ノ内など3地点は位置を特定できず表示していません',
  };
  const lines = panelNoteLines(item, ctx);
  assert.ok(lines.length >= 2, `note wraps, got: ${lines.join('/')}`);
  assert.equal(
    panelItemContentBottom(item),
    53 + 29 + NOTE_LINE_H * (lines.length - 1),
  );
  // 📐 行数上限を超える注記は「…」で省略を明示する（無言で切らない）
  const long: ReportPanelItem = {...item, note: 'あ'.repeat(200)};
  const capped = panelNoteLines(long, ctx);
  assert.equal(capped.length, 3);
  assert.ok(capped[capped.length - 1].endsWith('…'));
});
