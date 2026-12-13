// ==========================================
// 🧪 気象警報・注意報レポートマップのテスト
// ==========================================
// 📌 塗り計画（区域解決・重要度色・解除の淡色・都道府県表示へ
// の縮退）とヒーロー選定、生成の成否を固定する。
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {
  buildWarningMapPng,
  warningFillPlan,
  warningPanelItems,
  warningTopName,
  WARNING_RELEASED_COLOR,
  WARNING_SEVERITY_COLORS,
} from '../src/render/maps/warning-map.js';
import type {PrimaryAreasMaster} from '../src/render/maps/area-fill.js';
import {
  fitPanelListText,
  FONT,
  OVERVIEW_Y,
  PANEL_W,
  panelLayout,
  planReportRegions,
  projectInView,
  worldXToLon,
  wrapText,
} from '../src/render/maps/core.js';
import type {MunicipalityPolygonsMaster} from '../src/render/maps/municipality-polygons.js';
import type {RegionPolygons} from '../src/render/maps/region-fill.js';
import type {WarningEvent} from '../src/domain/types.js';

// 📐 PNG の IHDR から寸法を読む
function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

// 🗺️ テスト用の正方形ポリゴン（[経度, 緯度]）
function square(lon0: number, lat0: number, size = 1): [number, number][][][] {
  return [
    [
      [
        [lon0, lat0],
        [lon0 + size, lat0],
        [lon0 + size, lat0 + size],
        [lon0, lat0 + size],
        [lon0, lat0],
      ],
    ],
  ];
}

// 🗺️ テスト用の矩形ポリゴン（[経度, 緯度] の2隅指定）
function rect(
  lon0: number,
  lat0: number,
  lon1: number,
  lat1: number,
): [number, number][][][] {
  return [
    [
      [
        [lon0, lat0],
        [lon1, lat0],
        [lon1, lat1],
        [lon0, lat1],
        [lon0, lat0],
      ],
    ],
  ];
}

const REGIONS: RegionPolygons = {
  上川地方北部: {code: 1, pref: '北海道', polygons: square(142, 44)},
  上川地方中部: {code: 2, pref: '北海道', polygons: square(142, 43)},
  上川地方南部: {code: 3, pref: '北海道', polygons: square(142, 42)},
  宮城県北部: {code: 4, pref: '宮城県', polygons: square(141, 39)},
  宮城県中部: {code: 5, pref: '宮城県', polygons: square(141, 38.3)},
  宮城県南部: {code: 6, pref: '宮城県', polygons: square(141, 37.8)},
  鹿児島県薩摩: {code: 7, pref: '鹿児島県', polygons: square(130.5, 31.5)},
  鹿児島県大隅: {code: 8, pref: '鹿児島県', polygons: square(131, 31)},
  鹿児島県種子島: {
    code: 9,
    pref: '鹿児島県',
    polygons: square(130.9, 30.6, 0.4),
  },
  鹿児島県屋久島: {
    code: 10,
    pref: '鹿児島県',
    polygons: square(130.5, 30.3, 0.3),
  },
  奈良県: {code: 11, pref: '奈良県', polygons: square(135.8, 34.3, 0.8)},
  福岡県福岡: {code: 12, pref: '福岡県', polygons: square(130.3, 33.5)},
  福岡県北九州: {code: 13, pref: '福岡県', polygons: square(130.8, 33.8)},
  福岡県筑豊: {code: 14, pref: '福岡県', polygons: square(130.7, 33.6)},
  福岡県筑後: {code: 15, pref: '福岡県', polygons: square(130.5, 33.2)},
  熊本県熊本: {code: 16, pref: '熊本県', polygons: square(130.7, 32.8)},
  熊本県阿蘇: {code: 17, pref: '熊本県', polygons: square(131, 32.9)},
  熊本県球磨: {code: 18, pref: '熊本県', polygons: square(130.8, 32.3)},
  熊本県天草・芦北: {code: 19, pref: '熊本県', polygons: square(130.2, 32.5)},
  // 📌 日高地方の3細分区域は、実マスターの外接矩形（経度
  // 141.9669–143.3261、緯度 41.9244–43.0094）を3分して再現
  // する（実運用の画角＝ズーム8・経度幅 5.27 度を再現するため）
  日高地方西部: {
    code: 20,
    pref: '北海道',
    polygons: rect(141.9669, 41.9244, 142.4, 43.0094),
  },
  日高地方中部: {
    code: 21,
    pref: '北海道',
    polygons: rect(142.4, 41.9244, 142.9, 43.0094),
  },
  日高地方東部: {
    code: 22,
    pref: '北海道',
    polygons: rect(142.9, 41.9244, 143.3261, 43.0094),
  },
};

function warningEvent(patch: Partial<WarningEvent> = {}): WarningEvent {
  return {
    kind: 'warning',
    key: 'warning:012000:012010',
    source: 'jma',
    sources: ['jma'],
    receivedAt: '2026-11-26T02:02:13.973Z',
    updatedAt: '2026-11-26T02:02:13.973Z',
    officeCode: '012000',
    prefName: '北海道',
    areaCode: '012010',
    areaName: '上川地方',
    reportDatetime: '2026-05-28T04:01:00+09:00',
    headline: '上川、留萌地方では、濃霧による視程障害に注意してください。',
    warnings: [
      {code: '20', name: '濃霧注意報', status: '継続', severity: 2},
      {code: '14', name: '雷注意報', status: '発表', severity: 2},
    ],
    maxSeverity: 2,
    time: '2026-05-28T04:01:00+09:00',
    released: false,
    ...patch,
  } as WarningEvent;
}

test('warningFillPlan: 細分区域へ解決し、重要度の色で塗る', () => {
  const plan = warningFillPlan(warningEvent(), REGIONS);
  assert.ok(plan);
  assert.deepEqual(plan.matched.sort(), [
    '上川地方中部',
    '上川地方北部',
    '上川地方南部',
  ]);
  assert.equal(plan.color, WARNING_SEVERITY_COLORS[2]);
  assert.equal(plan.prefFallback, false);
  assert.equal(plan.anchors.length, 4);
});

test('warningFillPlan: 特別警報は紫、警報は赤', () => {
  const special = warningFillPlan(warningEvent({maxSeverity: 4}), REGIONS);
  assert.equal(special?.color, '#8e24aa');
  const warning = warningFillPlan(warningEvent({maxSeverity: 3}), REGIONS);
  assert.equal(warning?.color, '#d32f2f');
});

test('warningFillPlan: 解除は淡色で塗る', () => {
  const plan = warningFillPlan(
    warningEvent({released: true, maxSeverity: 0, warnings: []}),
    REGIONS,
  );
  assert.ok(plan);
  assert.equal(plan.color, WARNING_RELEASED_COLOR);
  assert.equal(plan.matched.length, 3);
});

test('warningFillPlan: 解決できない区域は都道府県表示へ縮退する', () => {
  // 📌 宮城県「東部」は EEW 細分区域に存在しない（実測でも同じ）
  const plan = warningFillPlan(
    warningEvent({prefName: '宮城県', areaName: '東部'}),
    REGIONS,
  );
  assert.ok(plan);
  assert.equal(plan.prefFallback, true);
  assert.deepEqual(plan.matched, []);
  assert.equal(plan.anchors.length, 4);
});

test('warningFillPlan: 都道府県自体が引けなければ null', () => {
  const plan = warningFillPlan(
    warningEvent({prefName: '存在しない県'}),
    REGIONS,
  );
  assert.equal(plan, null);
});

test('warningTopName: 最大重要度の先頭の警報名を返す', () => {
  const e = warningEvent({
    warnings: [
      {code: '14', name: '雷注意報', status: '発表', severity: 2},
      {code: '03', name: '大雨特別警報', status: '発表', severity: 4},
    ],
    maxSeverity: 4,
  });
  assert.equal(warningTopName(e), '大雨特別警報');
  assert.equal(warningTopName(warningEvent({warnings: []})), null);
});

test('warningPanelItems: ヒーローは最も強い警報名、縮退時は注記が付く', () => {
  const plan = warningFillPlan(warningEvent(), REGIONS);
  assert.ok(plan);
  const items = warningPanelItems(warningEvent(), plan);
  assert.equal(items[0].kind, 'grade');
  assert.equal(items[0].values[0], '濃霧注意報');
  const area = items.find(i => i.label === '対象地域');
  assert.equal(area?.note, undefined);

  const fbPlan = warningFillPlan(
    warningEvent({prefName: '宮城県', areaName: '東部'}),
    REGIONS,
  );
  assert.ok(fbPlan);
  const fbItems = warningPanelItems(
    warningEvent({prefName: '宮城県', areaName: '東部'}),
    fbPlan,
  );
  const fbArea = fbItems.find(i => i.label === '対象地域');
  assert.ok(fbArea?.note?.includes('都道府県範囲'));
});

test('buildWarningMapPng: 通常・縮退のどちらでも PNG を返す', async () => {
  const png = await buildWarningMapPng(warningEvent(), REGIONS);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  const fb = await buildWarningMapPng(
    warningEvent({prefName: '宮城県', areaName: '東部'}),
    REGIONS,
  );
  assert.ok(fb);
  assert.deepEqual(pngSize(fb), {w: 1280, h: 720});
});

test('warningFillPlan: 実イベント（種子島・屋久島地方の霜注意報）は2区域へ解決する', () => {
  // 📌 2026-11-30 14:05 に配信された実イベントの形（VPWW53
  // 由来、areaCode 460030）。複合名「種子島・屋久島地方」を
  // 分解して2区域へ解決する
  const e = warningEvent({
    key: 'warning:460100:460030',
    officeCode: '460100',
    prefName: '鹿児島県',
    areaCode: '460030',
    areaName: '種子島・屋久島地方',
    reportDatetime: '2026-11-30T04:58:00+09:00',
    time: '2026-11-30T04:58:00+09:00',
    headline:
      '薩摩、大隅、種子島・屋久島地方では、霜に対する農作物の管理に注意してください。',
    warnings: [{code: '24', name: '霜注意報', status: '継続', severity: 2}],
    source: 'jma-xml',
    sources: ['jma-xml'],
  });
  const plan = warningFillPlan(e, REGIONS);
  assert.ok(plan);
  assert.equal(plan.prefFallback, false);
  assert.deepEqual(plan.matched.sort(), ['鹿児島県屋久島', '鹿児島県種子島']);
  const area = warningPanelItems(e, plan).find(i => i.label === '対象地域');
  assert.equal(area?.note, undefined);
});

test('warningFillPlan: 実イベント（奈良県南部の濃霧注意報）は県の単一区域へ解決する', () => {
  // 📌 2026-11-30 14:05 の実イベントの形（areaCode 290020）。
  // 奈良県は EEW 区域が都道府県全体の1区域しか無いため、その区域
  // が区域粒度になる
  const e = warningEvent({
    key: 'warning:290000:290020',
    officeCode: '290000',
    prefName: '奈良県',
    areaCode: '290020',
    areaName: '南部',
    reportDatetime: '2026-11-30T04:58:00+09:00',
    time: '2026-11-30T04:58:00+09:00',
    headline: '奈良県では、濃霧による視程障害に注意してください。',
    warnings: [{code: '20', name: '濃霧注意報', status: '継続', severity: 2}],
    source: 'jma-xml',
    sources: ['jma-xml'],
  });
  const plan = warningFillPlan(e, REGIONS);
  assert.ok(plan);
  assert.equal(plan.prefFallback, false);
  assert.deepEqual(plan.matched, ['奈良県']);
});

test('warningFillPlan: 実イベント（福岡地方の強風注意報）は福岡県福岡だけへ解決する', () => {
  // 📌 2026-11-30 の実イベントの形（VPWW53 由来、areaCode 400010）。
  // 「地方」を落とした「福岡」が県名の接頭辞でもあるため、前方一致
  // で同県4区域すべてを塗っていた（塗りすぎ）。末尾一致で福岡県
  // 福岡だけに確定する
  const e = warningEvent({
    key: 'warning:400000:400010',
    officeCode: '400000',
    prefName: '福岡県',
    areaCode: '400010',
    areaName: '福岡地方',
    reportDatetime: '2026-11-30T07:55:00+09:00',
    time: '2026-11-30T07:55:00+09:00',
    headline: '福岡、北九州地方では、強風に注意してください。',
    warnings: [{code: '15', name: '強風注意報', status: '継続', severity: 2}],
    source: 'jma-xml',
    sources: ['jma-xml'],
  });
  const plan = warningFillPlan(e, REGIONS);
  assert.ok(plan);
  assert.equal(plan.prefFallback, false);
  assert.deepEqual(plan.matched, ['福岡県福岡']);
});

test('warningFillPlan: 実イベント（熊本地方の濃霧注意報）は熊本県熊本だけへ解決する', () => {
  // 📌 2026-11-30 の実イベントの形（VPWW53 由来、areaCode 430010）。
  // 福岡地方と同じ塗りすぎ（同県4区域すべて）が起きていた
  const e = warningEvent({
    key: 'warning:430000:430010',
    officeCode: '430000',
    prefName: '熊本県',
    areaCode: '430010',
    areaName: '熊本地方',
    reportDatetime: '2026-11-30T04:58:00+09:00',
    time: '2026-11-30T04:58:00+09:00',
    headline: '熊本県では、濃霧による視程障害に注意してください。',
    warnings: [{code: '20', name: '濃霧注意報', status: '継続', severity: 2}],
    source: 'jma-xml',
    sources: ['jma-xml'],
  });
  const plan = warningFillPlan(e, REGIONS);
  assert.ok(plan);
  assert.equal(plan.prefFallback, false);
  assert.deepEqual(plan.matched, ['熊本県熊本']);
});

test('buildWarningMapPng: 都道府県が引けなければ null', async () => {
  const png = await buildWarningMapPng(
    warningEvent({prefName: '存在しない県'}),
    REGIONS,
  );
  assert.equal(png, null);
  assert.equal(await buildWarningMapPng(warningEvent(), null), null);
});

// ------------------------------------------
// 🗾 一次細分区域ポリゴン (最終段) のテスト
// ------------------------------------------
// 📌 宮城県東部・西部は EEW 区域に名前で対応付けられないため、
// マスターがある場合に限り区域コードで塗る。マスターが無い
// 場合と、名前解決できる区域の挙動はであること
const PRIMARY: PrimaryAreasMaster = {
  areas: {
    '040010': {name: '東部', pref: '宮城県', polygons: square(140.8, 38)},
    '040020': {name: '西部', pref: '宮城県', polygons: square(140.3, 37.9)},
    '012010': {name: '上川地方', pref: '北海道', polygons: square(142, 41)},
  },
};

test('warningFillPlan: 宮城県東部はマスターがあれば区域コードで塗る', () => {
  const plan = warningFillPlan(
    warningEvent({prefName: '宮城県', areaName: '東部', areaCode: '040010'}),
    REGIONS,
    PRIMARY,
  );
  assert.ok(plan);
  assert.deepEqual(plan.matched, ['宮城県東部']);
  assert.equal(plan.prefFallback, false);
  assert.equal(plan.usedPrimary, true);
  assert.equal(plan.anchors.length, 4);
  assert.ok(plan.fillRegions['宮城県東部']);
});

test('warningFillPlan: 宮城県西部も区域コードで塗る', () => {
  const plan = warningFillPlan(
    warningEvent({prefName: '宮城県', areaName: '西部', areaCode: '040020'}),
    REGIONS,
    PRIMARY,
  );
  assert.ok(plan);
  assert.deepEqual(plan.matched, ['宮城県西部']);
  assert.equal(plan.prefFallback, false);
  assert.equal(plan.usedPrimary, true);
});

test('warningFillPlan: 名前解決できる区域はマスターがあっても最終段を使わない', () => {
  // 📌 既定フィクスチャ (上川地方, areaCode 012010) には
  // マスター側にも同コードの区域があるが、名前解決が優先する
  const plan = warningFillPlan(warningEvent(), REGIONS, PRIMARY);
  assert.ok(plan);
  assert.deepEqual(plan.matched.sort(), [
    '上川地方中部',
    '上川地方北部',
    '上川地方南部',
  ]);
  assert.equal(plan.usedPrimary, false);
  assert.equal(plan.fillRegions, REGIONS);
});

test('buildWarningMapPng: 宮城県東部はマスター併用で画像が生成される', async () => {
  const png = await buildWarningMapPng(
    warningEvent({prefName: '宮城県', areaName: '東部', areaCode: '040010'}),
    REGIONS,
    PRIMARY,
  );
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
});

// ------------------------------------------
// 📰 実イベント（2026-12-07 日高地方）: パネルの警報リスト
// 切り捨てと市町村境界の下敷き
// ------------------------------------------
// 📌 実イベント（ハブ保存イベント warning:015000:015020、
// 2026-12-07 15:43 日高地方、強風・波浪・着雪の各注意報が
// 発表）。パネルの「発表中の警報・注意報」が2行制限で
// 「着雪注…」と単語の途中で切れないことと、画角（経度幅
// 5.27 度）で市区町村境界が出ることを固定する
function hidakaEvent(): WarningEvent {
  return warningEvent({
    key: 'warning:015000:015020',
    officeCode: '015000',
    areaCode: '015020',
    areaName: '日高地方',
    reportDatetime: '2026-12-07T15:43:00+09:00',
    time: '2026-12-07T15:43:00+09:00',
    headline:
      '日高地方では、強風に注意してください。胆振・日高地方では、高波や電線等への着雪に注意してください。',
    warnings: [
      {code: '15', name: '強風注意報', status: '発表', severity: 2},
      {code: '16', name: '波浪注意報', status: '発表', severity: 2},
      {code: '26', name: '着雪注意報', status: '発表', severity: 2},
    ],
    source: 'jma-xml',
    sources: ['jma-xml'],
  });
}

test('実イベント（日高地方）: 塗りは日高地方の全3細分区域に一致する', () => {
  const plan = warningFillPlan(hidakaEvent(), REGIONS);
  assert.ok(plan);
  assert.equal(plan.prefFallback, false);
  assert.deepEqual(plan.matched.sort(), [
    '日高地方中部',
    '日高地方東部',
    '日高地方西部',
  ]);
});

test('実イベント（日高地方）: 警報リストは全件が全文で読める', () => {
  const plan = warningFillPlan(hidakaEvent(), REGIONS);
  assert.ok(plan);
  const items = warningPanelItems(hidakaEvent(), plan);
  const item = items.find(i => i.label === '発表中の警報・注意報');
  assert.ok(item);
  // 📌 全3件が全文で入り、「…」の切り捨てが無い
  assert.equal(
    item.values[0],
    '強風注意報（発表）、波浪注意報（発表）、着雪注意報（発表）',
  );
  assert.ok(!item.values[0].includes('…'));
  // 📌 描画側の折り返しでも全件が収まり、パネル全体が概観図の
  // 上端までに収まる
  const ctx = createCanvas(1, 1).getContext('2d');
  ctx.font = `bold 23px ${FONT}`;
  const lines = wrapText(ctx, item.values[0], PANEL_W - 40, item.maxLines ?? 2);
  assert.ok(lines.join('').includes('着雪注意報（発表）'));
  assert.ok(!lines.join('').includes('…'));
  assert.ok(panelLayout(items).bottom <= OVERVIEW_Y);
});

test('warningPanelItems: 長い警報リストは項目の境界で「ほかN件」になる', () => {
  // 📌 実在の注意報名だけを使った長いリスト（全て発表・重要度2）
  const names = [
    '強風注意報',
    '波浪注意報',
    '着雪注意報',
    '大雪注意報',
    '暴風雪注意報',
    '洪水注意報',
    '高潮注意報',
    '雷注意報',
    '濃霧注意報',
    '乾燥注意報',
    'なだれ注意報',
    '低温注意報',
    '霜注意報',
    '着氷注意報',
  ];
  const e = warningEvent({
    warnings: names.map((name, i) => ({
      code: `${10 + i}`,
      name,
      status: '発表',
      severity: 2,
    })),
  });
  const plan = warningFillPlan(e, REGIONS);
  assert.ok(plan);
  const item = warningPanelItems(e, plan).find(
    i => i.label === '発表中の警報・注意報',
  );
  assert.ok(item);
  const value = item.values[0];
  // 📌 単語の途中で切れず、落ちた件数が明示される
  assert.ok(!value.includes('…'));
  const tail = value.match(/、ほか(\d+)件$/);
  assert.ok(tail, `末尾が「ほかN件」になっていない: ${value}`);
  const kept = value.slice(0, -tail[0].length).split('、');
  // 📌 残った項目は全て全文（名前＋状態）で、件数の辻褄が合う
  assert.ok(kept.length + Number(tail[1]) === names.length);
  for (const k of kept)
    assert.ok(
      names.some(n => `${n}（発表）` === k),
      `途中で切れた項目: ${k}`,
    );
  // 📌 描画側の折り返しでも上限行数に収まる
  const ctx = createCanvas(1, 1).getContext('2d');
  ctx.font = `bold 23px ${FONT}`;
  const lines = wrapText(ctx, value, PANEL_W - 40, item.maxLines ?? 2);
  assert.ok(lines.length <= (item.maxLines ?? 2));
  assert.ok(!lines.join('').includes('…'));
});

test('fitPanelListText: 収まる場合は全文、溢れる場合は項目境界で落とす', () => {
  assert.equal(fitPanelListText([], 2), '');
  assert.equal(
    fitPanelListText(['強風注意報（発表）'], 2),
    '強風注意報（発表）',
  );
  const fitted = fitPanelListText(
    [
      '強風注意報（発表）',
      '波浪注意報（発表）',
      '着雪注意報（発表）',
      '大雪注意報（発表）',
    ],
    2,
  );
  assert.ok(!fitted.includes('…'));
  assert.match(fitted, /、ほか\d+件$/);
});

// 🏙️ 市区町村ポリゴンの格子（画角内の境界線プローブ用）
function muniGrid(): MunicipalityPolygonsMaster['municipalities'] {
  const out: MunicipalityPolygonsMaster['municipalities'] = {};
  let n = 0;
  for (let lon = 141.0; lon < 144.5; lon += 0.25) {
    for (let lat = 41.5; lat < 43.5; lat += 0.25) {
      n++;
      out[`test-${n}`] = {
        name: `テスト市${n}`,
        pref: '北海道',
        polygons: rect(lon, lat, lon + 0.25, lat + 0.25),
      };
    }
  }
  return out;
}

// 🔍 2枚の PNG を読み、指定した経緯度区間に沿って画素が
// 異なる箇所を数える（下敷きの有無だけが異なる2枚の差分で、
// 下地の色味に依存せず境界線の描画を検証する）
async function segmentDiffPixels(
  pngA: Buffer,
  pngB: Buffer,
  view: Parameters<typeof projectInView>[0],
  lon: number,
  lat0: number,
  lat1: number,
): Promise<number> {
  const decode = async (png: Buffer): Promise<Uint8ClampedArray> => {
    const img = await loadImage(png);
    const canvas = createCanvas(1280, 720);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, 1280, 720).data;
  };
  const a = await decode(pngA);
  const b = await decode(pngB);
  let hits = 0;
  for (let lat = lat0; lat <= lat1; lat += 0.01) {
    const p = projectInView(view, lat, lon);
    const y = Math.round(p.y);
    for (let dx = -2; dx <= 2; dx++) {
      const x = Math.round(p.x) + dx;
      if (x < 0 || x >= 960 || y < 0 || y >= 720) continue;
      const o = (y * 1280 + x) * 4;
      const diff = Math.max(
        Math.abs(a[o] - b[o]),
        Math.abs(a[o + 1] - b[o + 1]),
        Math.abs(a[o + 2] - b[o + 2]),
      );
      if (diff >= 8) hits++;
    }
  }
  return hits;
}

test('実イベント（日高地方）: 広い画角で市区町村境界の下敷きが引かれる', async () => {
  const e = hidakaEvent();
  const plan = warningFillPlan(e, REGIONS);
  assert.ok(plan);
  // 📐 前提: 実運用と同じ画角（経度幅が4度超＝下地の単位境界線が
  // 出ない範囲で、下敷きの担当範囲）
  const main = planReportRegions([], null, {viewCoords: plan.anchors})[0];
  const span =
    worldXToLon(main.view.left + main.w, main.view.zoom) -
    worldXToLon(main.view.left, main.view.zoom);
  assert.ok(span > 4, `前提の画角になっていない: ${span}`);
  const withPolygons = await buildWarningMapPng(
    e,
    REGIONS,
    null,
    {},
    muniGrid(),
  );
  assert.ok(withPolygons);
  const without = await buildWarningMapPng(e, REGIONS, null, {}, null);
  assert.ok(without);
  // 📌 塗りの西側（陸上）にある市区町村境界（経度 141.75 の
  // 格子線）に沿って差分を数える。緯度範囲は格子の横線
  // （42.50）を跨がない 42.40–42.49 に取る
  const hits = await segmentDiffPixels(
    withPolygons,
    without,
    main.view,
    141.75,
    42.4,
    42.49,
  );
  assert.ok(hits > 0, '市区町村境界の下敷きが描かれていない');
  // 📌 格子の内側（境界の無い経度 141.875）では差分が出ない
  const hitsMidCell = await segmentDiffPixels(
    withPolygons,
    without,
    main.view,
    141.875,
    42.4,
    42.49,
  );
  assert.equal(hitsMidCell, 0, '境界の無い場所にも差分が出てしまう');
});
