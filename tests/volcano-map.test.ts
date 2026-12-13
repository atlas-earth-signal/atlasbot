// ==========================================
// 🧪 火山レポートマップのテスト
// ==========================================
// 📌 座標解決の順序（イベント座標 → マスター完全一致 → 山名
// 一致）と、レベル有無によるヒーローの切替、生成の成否を固定
// する。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAP_H,
  MAP_W,
  VIEW_MARGIN,
  planReportRegions,
  projectInView,
} from '../src/render/maps/core.js';
import type {MunicipalitiesMaster} from '../src/render/maps/municipalities.js';
import {
  buildVolcanoMapPng,
  resolveVolcanoCoord,
  volcanoLadderSpec,
  volcanoPanelItems,
  volcanoPointFrameAnchors,
  volcanoUnresolvedAreaCount,
  volcanoViewCoords,
  type VolcanoesMaster,
} from '../src/render/maps/volcano-map.js';
import type {VolcanoEvent} from '../src/domain/types.js';

// 📐 PNG の IHDR から寸法を読む
function pngSize(png: Buffer): {w: number; h: number} {
  return {w: png.readUInt32BE(16), h: png.readUInt32BE(20)};
}

const VOLCANOES: VolcanoesMaster['volcanoes'] = [
  {name: '霧島山（新燃岳）', lat: 31.934, lon: 130.763},
  {name: '桜島', lat: 31.593, lon: 130.657},
  {name: '浅間山', lat: 36.406, lon: 138.523},
];

function volcanoEvent(patch: Partial<VolcanoEvent> = {}): VolcanoEvent {
  return {
    kind: 'volcano',
    key: 'volcano:霧島山（新燃岳）:降灰予報:2026-11-30T11:00:00+09:00',
    source: 'jma-xml',
    sources: ['jma-xml'],
    receivedAt: '2026-11-30T02:00:00.000Z',
    updatedAt: '2026-11-30T02:00:00.000Z',
    volcanoName: '霧島山（新燃岳）',
    category: '降灰予報',
    level: 2,
    levelName: '火口周辺規制',
    areas: ['宮崎県宮崎市', '宮崎県都城市', '鹿児島県霧島市'],
    reportDatetime: '2026-11-30T11:00:00+09:00',
    time: '2026-11-30T11:00:00+09:00',
    title: '火山名　霧島山（新燃岳）　降灰予報（定時）',
    headline: '現在、霧島山（新燃岳）は噴火警戒レベル２（火口周辺規制）です。',
    text: '',
    ...patch,
  } as VolcanoEvent;
}

test('resolveVolcanoCoord: イベントの座標が最優先、(0,0) は欠測として扱う', () => {
  const withCoord = volcanoEvent({lat: 31.9, lon: 130.7});
  assert.deepEqual(resolveVolcanoCoord(withCoord, VOLCANOES), {
    lat: 31.9,
    lon: 130.7,
  });
  const zero = volcanoEvent({lat: 0, lon: 0});
  assert.deepEqual(resolveVolcanoCoord(zero, VOLCANOES), {
    lat: 31.934,
    lon: 130.763,
  });
});

test('resolveVolcanoCoord: マスター完全一致と山名一致（括弧を落とす）', () => {
  assert.deepEqual(resolveVolcanoCoord(volcanoEvent(), VOLCANOES), {
    lat: 31.934,
    lon: 130.763,
  });
  // 📌 イベント側が山名だけ（火口の限定なし）でも引ける
  const baseOnly = volcanoEvent({volcanoName: '霧島山'});
  assert.deepEqual(resolveVolcanoCoord(baseOnly, VOLCANOES), {
    lat: 31.934,
    lon: 130.763,
  });
  const sakurajima = volcanoEvent({volcanoName: '桜島'});
  assert.deepEqual(resolveVolcanoCoord(sakurajima, VOLCANOES), {
    lat: 31.593,
    lon: 130.657,
  });
});

test('resolveVolcanoCoord: 未知の火山・マスターなしは null', () => {
  const unknown = volcanoEvent({volcanoName: '存在しない火山'});
  assert.equal(resolveVolcanoCoord(unknown, VOLCANOES), null);
  assert.equal(resolveVolcanoCoord(volcanoEvent(), null), null);
  assert.equal(resolveVolcanoCoord(volcanoEvent(), []), null);
});

test('volcanoPanelItems: レベルがある場合は数字がヒーロー、段階ラダーが続く', () => {
  const items = volcanoPanelItems(volcanoEvent());
  assert.equal(items[0].kind, 'big');
  assert.equal(items[0].values[0], '2');
  // 🪜 名称はラダーの現在の段に出るため「レベル名称」項目は置かない
  assert.equal(items[1].kind, 'ladder');
  assert.equal(items[1].ladder?.currentIndex, 1);
  assert.equal(items[1].ladder?.steps[1].label, 'レベル2 火口周辺規制');
  assert.equal(
    items.find(i => i.label === 'レベル名称'),
    undefined,
  );
  const areas = items.find(i => i.label === '対象市町村');
  assert.equal(areas?.values[0], '3市町村');
});

test('volcanoLadderSpec: 境界レベル（1と5）と名称の正', () => {
  const l1 = volcanoLadderSpec(volcanoEvent({level: 1, levelName: null}));
  assert.equal(l1?.currentIndex, 0);
  assert.equal(l1?.steps.length, 5);
  assert.equal(l1?.steps[0].label, 'レベル1 活火山であることに留意');
  const l5 = volcanoLadderSpec(volcanoEvent({level: 5, levelName: '避難'}));
  assert.equal(l5?.currentIndex, 4);
  assert.equal(l5?.steps[4].label, 'レベル5 避難');
  // 📌 電文の levelName があれば現在の段はそれを正とする
  const named = volcanoLadderSpec(
    volcanoEvent({level: 3, levelName: '入山規制（火口周辺）'}),
  );
  assert.equal(named?.steps[2].label, 'レベル3 入山規制（火口周辺）');
  // 📌 範囲外・レベルなしは null（通常表示へ倒す）
  assert.equal(
    volcanoLadderSpec(volcanoEvent({level: 6, levelName: null})),
    null,
  );
  assert.equal(
    volcanoLadderSpec(volcanoEvent({level: null, levelName: null})),
    null,
  );
});

test('volcanoPanelItems: レベルが無い種別（噴火速報）はラダーなし', () => {
  const items = volcanoPanelItems(
    volcanoEvent({category: '噴火速報', level: null, levelName: null}),
  );
  assert.equal(
    items.find(i => i.kind === 'ladder'),
    undefined,
  );
});

test('volcanoPanelItems: 未解決の対象市町村があると注記に件数が出る', () => {
  const areas = volcanoPanelItems(volcanoEvent(), 1).find(
    i => i.label === '対象市町村',
  );
  assert.equal(areas?.values[0], '3市町村');
  assert.ok(areas?.note?.includes('1件は位置を特定できず表示していません'));
  const clean = volcanoPanelItems(volcanoEvent(), 0).find(
    i => i.label === '対象市町村',
  );
  assert.ok(!(clean?.note ?? '').includes('特定できず'));
});

test('volcanoPanelItems: レベルが無い種別（噴火速報）は種別名がヒーロー', () => {
  const items = volcanoPanelItems(
    volcanoEvent({category: '噴火速報', level: null, levelName: null}),
  );
  assert.equal(items[0].kind, 'grade');
  assert.equal(items[0].values[0], '噴火速報');
});

test('buildVolcanoMapPng: 実イベント相当で 1280×720 の PNG を返す', async () => {
  const png = await buildVolcanoMapPng(volcanoEvent(), VOLCANOES);
  assert.ok(png);
  assert.deepEqual(pngSize(png), {w: 1280, h: 720});
  // 🪜 レベル5（ラダーの最上段が現在）でも PNG になる
  const l5 = await buildVolcanoMapPng(
    volcanoEvent({level: 5, levelName: '避難'}),
    VOLCANOES,
  );
  assert.ok(l5);
  assert.deepEqual(pngSize(l5), {w: 1280, h: 720});
});

test('buildVolcanoMapPng: 座標を解決できなければ null', async () => {
  const png = await buildVolcanoMapPng(
    volcanoEvent({volcanoName: '存在しない火山'}),
    VOLCANOES,
  );
  assert.equal(png, null);
});

// 🏙️ 市区町村マスターの抜粋（代表点は ATLAS 実マスターの値）
const MUNICIPALITIES: MunicipalitiesMaster['municipalities'] = {
  '46201': {
    code: '46201',
    name: '鹿児島市',
    prefCode: '46',
    prefName: '鹿児島県',
    lat: 31.5778,
    lon: 130.5063,
  },
  '46203': {
    code: '46203',
    name: '鹿屋市',
    prefCode: '46',
    prefName: '鹿児島県',
    lat: 31.4267,
    lon: 130.8674,
  },
  '46218': {
    code: '46218',
    name: '霧島市',
    prefCode: '46',
    prefName: '鹿児島県',
    lat: 31.8056,
    lon: 130.7818,
  },
  '45201': {
    code: '45201',
    name: '宮崎市',
    prefCode: '45',
    prefName: '宮崎県',
    lat: 31.8921,
    lon: 131.3584,
  },
  '45202': {
    code: '45202',
    name: '都城市',
    prefCode: '45',
    prefName: '宮崎県',
    lat: 31.8092,
    lon: 131.079,
  },
};

// 🌋 2026-11-30 14:39 桜島の実イベント（観測報）。火口座標つき・
// 対象市町村なし・レベルなし
function sakurajimaObservation(): VolcanoEvent {
  return volcanoEvent({
    key: 'volcano:桜島:観測報:2026-11-30T14:39:00+09:00',
    volcanoName: '桜島',
    category: '観測報',
    level: null,
    levelName: null,
    areas: [],
    lat: 31.5772,
    lon: 130.6588,
    reportDatetime: '2026-11-30T14:39:00+09:00',
    time: '2026-11-30T14:39:00+09:00',
    title: '火山名　桜島　噴火に関する火山観測報',
    headline:
      '火　　山：桜島\n日　　時：2026年11月30日14時26分(300526UTC)\n現　　象：噴火',
    text: '火口：南岳山頂火口\n噴煙量：中量',
  });
}

test('volcanoViewCoords: 対象市町村が無ければ火山中心の枠（四隅）', () => {
  const e = sakurajimaObservation();
  const coord = {lat: 31.5772, lon: 130.6588};
  assert.deepEqual(
    volcanoViewCoords(e, coord, MUNICIPALITIES),
    volcanoPointFrameAnchors(coord),
  );
  // 📌 マスターが無くても同じ（市町村を使わないため）
  assert.deepEqual(
    volcanoViewCoords(e, coord, null),
    volcanoPointFrameAnchors(coord),
  );
});

test('volcanoViewCoords: 対象市町村が引ければ火山＋全市町村を範囲にする', () => {
  const e = volcanoEvent({
    volcanoName: '桜島',
    lat: 31.5925,
    lon: 130.6567,
    areas: [
      '宮崎県宮崎市',
      '宮崎県都城市',
      '鹿児島県鹿児島市',
      '鹿児島県存在しない市',
    ],
  });
  const coord = {lat: 31.5925, lon: 130.6567};
  const coords = volcanoViewCoords(e, coord, MUNICIPALITIES);
  // 📌 先頭は火山、続いて引けた市町村だけ（存在しない市は範囲に
  // 入れない）。都道府県をまたいでも名前が引ければ含める
  assert.deepEqual(coords, [
    coord,
    {lat: 31.8921, lon: 131.3584},
    {lat: 31.8092, lon: 131.079},
    {lat: 31.5778, lon: 130.5063},
  ]);
  // 📌 マスターが無ければ市町村は引けず、火山中心の枠へ戻る
  assert.deepEqual(
    volcanoViewCoords(e, coord, null),
    volcanoPointFrameAnchors(coord),
  );
});

test('volcanoUnresolvedAreaCount: 引けない市町村だけを数え、マスターなしは 0', () => {
  const e = volcanoEvent({
    areas: ['宮崎県宮崎市', '鹿児島県存在しない市', '接頭辞のない名前'],
  });
  assert.equal(volcanoUnresolvedAreaCount(e, MUNICIPALITIES), 2);
  assert.equal(volcanoUnresolvedAreaCount(volcanoEvent(), MUNICIPALITIES), 0);
  assert.equal(volcanoUnresolvedAreaCount(e, null), 0);
});

test('火山名が areas に混入しても市町村数・未特定件数に数えない', () => {
  // 📌 旧ATLASの detailAreas は先頭に火山名が混入していた
  // （例: 阿蘇山の降灰予報で対象15市町村が「16市町村」＋
  // 「1件は位置を特定できず」になっていた）
  const contaminated = volcanoEvent({
    areas: [
      '霧島山（新燃岳）',
      '宮崎県宮崎市',
      '宮崎県都城市',
      '鹿児島県霧島市',
    ],
  });
  assert.equal(volcanoUnresolvedAreaCount(contaminated, MUNICIPALITIES), 0);
  const areas = volcanoPanelItems(
    contaminated,
    volcanoUnresolvedAreaCount(contaminated, MUNICIPALITIES),
  ).find(i => i.label === '対象市町村');
  assert.equal(areas?.values[0], '3市町村');
  assert.ok(!(areas?.note ?? '').includes('特定できず'));
  assert.ok(!(areas?.note ?? '').includes('霧島山（新燃岳）'));
  // 📌 括弧書きを落とした山名だけの混入も除く
  const baseOnly = volcanoEvent({
    areas: ['霧島山', '宮崎県宮崎市', '宮崎県都城市', '鹿児島県霧島市'],
  });
  assert.equal(volcanoUnresolvedAreaCount(baseOnly, MUNICIPALITIES), 0);
  assert.equal(
    volcanoPanelItems(baseOnly).find(i => i.label === '対象市町村')?.values[0],
    '3市町村',
  );
});

test('volcanoPanelItems: 降灰予報で対象市町村が落ちても市町村数は注記に残る', () => {
  // 📌 レベルラダー＋降灰範囲でパネルがあふれる実降灰予報の形
  const e = volcanoEvent({
    ashfall: {
      windows: [
        {
          startTime: '2026-12-14T03:00:00+09:00',
          endTime: '2026-12-14T06:00:00+09:00',
          polygon: [
            {lat: 31.9, lon: 130.8},
            {lat: 31.8, lon: 130.9},
            {lat: 31.85, lon: 131.0},
          ],
          direction: '東',
          distanceKm: 50,
          areas: ['宮崎県宮崎市'],
        },
      ],
      ejectaDistanceKm: 5,
      ejectaSizeCm: 1,
    },
  });
  const items = volcanoPanelItems(e, 0);
  const ash = items.find(i => i.label === '降灰範囲');
  assert.equal(ash?.values[0], '最大 50 km');
  if (!items.some(i => i.label === '対象市町村')) {
    assert.ok(ash?.note?.includes('3市町村'));
  }
});

test('火山の画角: 対象市町村なしでは最大ズームで火山がメイン図の中心に来る', () => {
  const e = sakurajimaObservation();
  const coord = resolveVolcanoCoord(e, VOLCANOES);
  assert.ok(coord);
  const regions = planReportRegions([], coord, {
    hypoMarker: 'triangle',
    hypoLabel: e.volcanoName,
    viewCoords: volcanoViewCoords(e, coord, MUNICIPALITIES),
    freeOrigin: true,
  });
  assert.equal(regions.length, 1);
  assert.equal(regions[0].view.zoom, 9);
  const p = projectInView(regions[0].view, coord.lat, coord.lon);
  // 📌 吸着なしの中心寄せなので、中心（480, 360）から数 px 以内
  assert.ok(Math.abs(p.x - MAP_W / 2) <= 3, `x=${p.x}`);
  assert.ok(Math.abs(p.y - MAP_H / 2) <= 3, `y=${p.y}`);
});

test('火山の画角: 対象市町村がある場合は火山と全市町村が余白の内側に収まる', () => {
  // 🌋 2026-11-30 14:00 桜島 降灰予報（定時）の実イベント形
  const e = volcanoEvent({
    key: 'volcano:桜島:降灰予報:2026-11-30T14:00:00+09:00',
    volcanoName: '桜島',
    category: '降灰予報',
    level: 3,
    levelName: '入山規制',
    lat: 31.5925,
    lon: 130.6567,
    areas: [
      '宮崎県宮崎市',
      '宮崎県都城市',
      '鹿児島県鹿児島市',
      '鹿児島県鹿屋市',
      '鹿児島県霧島市',
    ],
    reportDatetime: '2026-11-30T14:00:00+09:00',
    time: '2026-11-30T14:00:00+09:00',
  });
  const coord = resolveVolcanoCoord(e, VOLCANOES);
  assert.ok(coord);
  const anchors = volcanoViewCoords(e, coord, MUNICIPALITIES);
  const regions = planReportRegions([], coord, {
    hypoMarker: 'triangle',
    hypoLabel: e.volcanoName,
    viewCoords: anchors,
    freeOrigin: true,
  });
  const view = regions[0].view;
  for (const a of anchors) {
    const p = projectInView(view, a.lat, a.lon);
    assert.ok(
      p.x >= VIEW_MARGIN &&
        p.x <= MAP_W - VIEW_MARGIN &&
        p.y >= VIEW_MARGIN &&
        p.y <= MAP_H - VIEW_MARGIN,
      `範囲外: ${JSON.stringify(a)} -> (${p.x}, ${p.y}) zoom=${view.zoom}`,
    );
  }
});
