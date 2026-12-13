// ==========================================
// 🧪 詳細の図化（津波ラベル・EEW 到達ラベル・市区町村ポリゴン塗り）の回帰テスト
// ==========================================
// 📌 この Bot が担う図化の3件:
// 1. 津波: マーカー脇に予想高さを常時表示し、警報・注意報級の
//    区域には第1波到達予想も併記する
// 2. EEW: areaArrivals（都道府県ごとの主要動到達予想）を、塗ら
//    れた都道府県の地域点へ小ラベルで添える
// 3. 土砂災害・避難情報: 市区町村ポリゴン（municipality-
//    polygons マスター）が引ければ境界を塗り、引けなければ
//    代表点マーカーへ縮退する
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas} from '@napi-rs/canvas';
import {evacuationColor} from '../src/domain/presentation/evacuation.js';
import {
  planPointLabels,
  type LabelRect,
  type PointLabelJob,
} from '../src/render/maps/core.js';
import {
  MASTER_DATASET_LABELS,
  MASTER_DATASET_ORDER,
} from '../src/domain/master.js';
import {fillSpecForRegions} from '../src/render/maps/area-fill.js';
import {
  buildEewMapPng,
  arrivalClock,
  eewArrivalLabels,
} from '../src/render/maps/eew-map.js';
import {
  buildPrefStationIndex,
  type EewAreaPoint,
} from '../src/render/maps/eew-area-coords.js';
import {buildEvacuationMapPng} from '../src/render/maps/evacuation-map.js';
import type {MunicipalitiesMaster} from '../src/render/maps/municipalities.js';
import {
  MUNICIPALITY_POLYGON_CREDIT_SUFFIX,
  resolveMunicipalityFill,
  type MunicipalityPolygonsMaster,
} from '../src/render/maps/municipality-polygons.js';
import {colorHex} from '../src/render/maps/river-map.js';
import {
  buildSedimentMapPng,
  SEDIMENT_COLOR,
} from '../src/render/maps/sediment-map.js';
import {buildTsunamiMapPng} from '../src/render/maps/tsunami-map.js';
import {
  modalTsunamiHeight,
  resolveTsunamiAreaPoints,
  toHalfWidthLabelText,
  tsunamiAreaGradeLabel,
  tsunamiHeightLegend,
  tsunamiPointLabel,
  type TsunamiZonesMaster,
} from '../src/render/maps/tsunami-zones.js';
import type {
  EewEvent,
  EvacuationEvent,
  SedimentEvent,
  TsunamiEvent,
} from '../src/domain/types.js';

const BASE = {
  source: 'p2p',
  sources: ['p2p'],
  receivedAt: '2026-11-30T00:00:00.000Z',
  updatedAt: '2026-11-30T00:00:00.000Z',
};

// ------------------------------------------
// 1. 津波のマーカー脇ラベル
// ------------------------------------------
test('tsunamiAreaGradeLabel: ハブの区分語彙5値すべてを Embed と同じ語で読む', () => {
  // 📌 ハブの閉じた区分語彙（MajorWarning / Warning / Watch /
  // Forecast / Unknown）を全列挙する。"Unknown" は Embed 側
  // （tsunamiGradeLabel）と同じく「津波情報」であり、「津波予報」
  // へ倒れないことを固定する
  assert.equal(tsunamiAreaGradeLabel('MajorWarning'), '大津波警報');
  assert.equal(tsunamiAreaGradeLabel('Warning'), '津波警報');
  assert.equal(tsunamiAreaGradeLabel('Watch'), '津波注意報');
  assert.equal(tsunamiAreaGradeLabel('Forecast'), '津波予報');
  assert.equal(tsunamiAreaGradeLabel('Unknown'), '津波情報');
});

test('tsunamiPointLabel: 長い予想高さはマーカー脇に必ず出る（津波予報級）', () => {
  // 📌 実イベント（2026-11-30 津波予報）の区域: 高さラベルが
  // 6文字でマーカー内は区分の1文字へ縮退していた。脇ラベルの
  // 文面は半角へ寄せる（箱を狭くするため。電文表記は残る）
  assert.equal(
    tsunamiPointLabel({
      grade: 'Forecast',
      maxHeightLabel: '０．２ｍ未満',
      arrivalLabel: null,
    }),
    '0.2m未満',
  );
});

test('tsunamiPointLabel: 短い予想高さはマーカー内に出るため二重に出さない', () => {
  assert.equal(
    tsunamiPointLabel({
      grade: 'Warning',
      maxHeightLabel: '3m',
      arrivalLabel: null,
    }),
    null,
  );
});

test('tsunamiPointLabel: 警報・注意報級は第1波到達予想を併記する', () => {
  // 📌 高さがマーカー内に出ている場合は到達予想だけを添える
  assert.equal(
    tsunamiPointLabel({
      grade: 'Warning',
      maxHeightLabel: '3m',
      arrivalLabel: '07:10',
    }),
    '第1波 07:10',
  );
  // 📌 高さが長い場合は高さ＋到達予想（高さは半角へ寄せる）
  assert.equal(
    tsunamiPointLabel({
      grade: 'MajorWarning',
      maxHeightLabel: '１０ｍ以上',
      arrivalLabel: '07:05',
    }),
    '10m以上 第1波 07:05',
  );
  // 📌 注意報級で高さが無くても到達予想だけは添える
  assert.equal(
    tsunamiPointLabel({
      grade: 'Watch',
      maxHeightLabel: null,
      arrivalLabel: '07:20',
    }),
    '第1波 07:20',
  );
});

test('tsunamiPointLabel: 津波予報級には到達予想を付けない（電文に無いものを捏造しない）', () => {
  // 📌 区分が予報級なら、たとえ arrivalLabel が紛れていても
  // 到達予想は出さない（高さだけは出す）
  assert.equal(
    tsunamiPointLabel({
      grade: 'Forecast',
      maxHeightLabel: '０．２ｍ未満',
      arrivalLabel: '07:10',
    }),
    '0.2m未満',
  );
  assert.equal(
    tsunamiPointLabel({
      grade: 'Unknown',
      maxHeightLabel: null,
      arrivalLabel: '07:10',
    }),
    null,
  );
  // 📌 何も無ければラベル自体が無い
  assert.equal(
    tsunamiPointLabel({
      grade: 'Warning',
      maxHeightLabel: null,
      arrivalLabel: null,
    }),
    null,
  );
});

test('resolveTsunamiAreaPoints: arrivalLabel を点へ運ぶ', () => {
  const zones: TsunamiZonesMaster['zones'] = {
    宮崎県沿岸: {code: 1, lat: 31.7, lon: 131.4, stations: 3},
  };
  const t = {
    areas: [
      {
        name: '宮崎県沿岸',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        arrivalLabel: '07:10',
        firstHeightCondition: '',
      },
    ],
  } as unknown as Pick<TsunamiEvent, 'areas'>;
  const {points, unresolved} = resolveTsunamiAreaPoints(zones, t);
  assert.equal(unresolved.length, 0);
  assert.equal(points.length, 1);
  assert.equal(points[0].arrivalLabel, '07:10');
});

test('buildTsunamiMapPng: 到達予想つきの区域でも PNG が生成できる', async () => {
  const zones: TsunamiZonesMaster['zones'] = {
    岩手県沿岸: {code: 1, lat: 39.0, lon: 141.9, stations: 5},
    宮城県沿岸: {code: 2, lat: 38.3, lon: 141.0, stations: 6},
  };
  const t = {
    ...BASE,
    kind: 'tsunami',
    key: 'ts',
    time: '2026/11/28 07:35:00',
    cancelled: false,
    grade: 'Warning',
    areas: [
      {
        name: '岩手県',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: '07:52',
        firstHeightCondition: null,
      },
      {
        name: '宮城県',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: '08:05',
        firstHeightCondition: null,
      },
    ],
  } as unknown as TsunamiEvent;
  const png = await buildTsunamiMapPng(t, zones, null);
  assert.ok(png);
  assert.equal(png[0], 0x89);
});

// ------------------------------------------
// 2. EEW の到達予想ラベル
// ------------------------------------------
test('arrivalClock: 日時文字列から HH:MM を取り出す', () => {
  assert.equal(arrivalClock('2026/11/19 02:22:36'), '02:22');
  assert.equal(arrivalClock('2026/11/19 02:22'), '02:22');
  assert.equal(arrivalClock('02:22'), '02:22');
  assert.equal(arrivalClock('不明'), null);
  assert.equal(arrivalClock(''), null);
  assert.equal(arrivalClock(null), null);
  assert.equal(arrivalClock(undefined), null);
});

function eewPoint(patch: Partial<EewAreaPoint> = {}): EewAreaPoint {
  return {
    pref: '石川県',
    name: '石川県能登',
    scale: 40,
    scaleTo: null,
    openEnded: false,
    lat: 37.3,
    lon: 136.9,
    ...patch,
  };
}

test('eewArrivalLabels: 能登フィクスチャ＋到達予想の追加分でラベルが付く', () => {
  // 📌 ハブ保持の能登 EEW フィクスチャ（eew-with-areas）は
  // areaArrivals が空（予報級では地域データが届かない実態）。
  // ここでは P2P 556 の実形式（"2026/11/19 02:22:36"）に倣った
  // 到達予想を1件追加した形で固定する（追加分である旨は明示）
  const e = {
    areaArrivals: [{pref: '石川県', arrivalTime: '2026/11/27 00:11:21'}],
  } as Pick<EewEvent, 'areaArrivals'>;
  const labels = eewArrivalLabels(e, [eewPoint()]);
  assert.deepEqual([...labels.entries()], [['石川県能登', '到達 00:11']]);
});

test('eewArrivalLabels: 都道府県ごとに最も震度の大きい地域点へ1つだけ付く', () => {
  const e = {
    areaArrivals: [
      {pref: '熊本県', arrivalTime: '2026/11/19 02:23:10'},
      // 📌 同じ都道府県に複数の到達予想があれば最も早い方
      {pref: '熊本県', arrivalTime: '2026/11/19 02:22:36'},
    ],
  } as Pick<EewEvent, 'areaArrivals'>;
  const points = [
    eewPoint({
      pref: '熊本県',
      name: '熊本県熊本地方',
      scale: 30,
      lat: 32.8,
      lon: 130.7,
    }),
    eewPoint({
      pref: '熊本県',
      name: '熊本県天草・芦北',
      scale: 45,
      lat: 32.3,
      lon: 130.5,
    }),
    eewPoint({
      pref: '鹿児島県',
      name: '鹿児島県薩摩地方',
      scale: 20,
      lat: 31.9,
      lon: 130.7,
    }),
  ];
  const labels = eewArrivalLabels(e, points);
  // 📌 熊本県は震度最大の天草・芦北へ1つだけ。鹿児島県は到達
  // 予想が無いため付かない
  assert.deepEqual([...labels.entries()], [['熊本県天草・芦北', '到達 02:22']]);
});

test('eewArrivalLabels: 到達予想が空・点が無い場合は何も付かない', () => {
  assert.equal(eewArrivalLabels({areaArrivals: []}, [eewPoint()]).size, 0);
  const e = {
    areaArrivals: [{pref: '富山県', arrivalTime: '2026/11/27 00:11:40'}],
  } as Pick<EewEvent, 'areaArrivals'>;
  assert.equal(eewArrivalLabels(e, [eewPoint()]).size, 0);
  // 📌 時刻として読めない到達予想は使わない
  const bad = {
    areaArrivals: [{pref: '石川県', arrivalTime: '到達済み'}],
  } as Pick<EewEvent, 'areaArrivals'>;
  assert.equal(eewArrivalLabels(bad, [eewPoint()]).size, 0);
});

test('buildEewMapPng: 到達予想ラベルつきでも PNG が生成できる', async () => {
  const stations = [
    {addr: '輪島市舳倉島', lat: 37.4, lon: 136.9},
    {addr: '珠洲市大谷町', lat: 37.4, lon: 137.3},
  ];
  const index = buildPrefStationIndex(stations, {
    輪島市舳倉島: '石川県',
    珠洲市大谷町: '石川県',
  });
  const e = {
    ...BASE,
    kind: 'eew',
    key: 'eew-id:20261127001112',
    baseKey: 'eew-id:20261127001112',
    time: '2026/11/27 00:11:44',
    originTime: '2026/11/27 00:11:09',
    cancel: false,
    isWarn: true,
    isFinal: false,
    serial: 1,
    eventId: '20261127001112',
    isAssumption: false,
    hypocenter: '石川県能登地方',
    estScale: 40,
    estMagnitude: 4.1,
    prefs: ['石川県'],
    lat: 37.5,
    lon: 137.3,
    depthKm: 10,
    // 📌 P2P 556 の実形式に倣った到達予想の追加分（フィクスチャ
    // 本体はハブ保持の能登 EEW）
    areaArrivals: [{pref: '石川県', arrivalTime: '2026/11/27 00:11:21'}],
    areaScales: [
      {pref: '石川県', name: '石川県能登', scale: 40, scaleTo: null},
    ],
  } as unknown as EewEvent;
  const png = await buildEewMapPng(e, index);
  assert.ok(png);
  assert.equal(png[0], 0x89);
});

// ------------------------------------------
// 3. 市区町村ポリゴン塗り（土砂災害・避難情報）
// ------------------------------------------
// 🗺️ 四街道市のおおよその範囲を覆う矩形ポリゴン（[経度, 緯度]）
const YOTSUKAIDO_POLYGONS: [number, number][][][] = [
  [
    [
      [140.08, 35.62],
      [140.28, 35.62],
      [140.28, 35.74],
      [140.08, 35.74],
      [140.08, 35.62],
    ],
  ],
];
const POLYGON_MASTER: MunicipalityPolygonsMaster['municipalities'] = {
  '12228': {name: '四街道市', pref: '千葉県', polygons: YOTSUKAIDO_POLYGONS},
};
const MUNI_MASTER: MunicipalitiesMaster['municipalities'] = {
  '12228': {
    code: '12228',
    name: '四街道市',
    prefCode: '12',
    prefName: '千葉県',
    lat: 35.6717,
    lon: 140.1791,
  },
};

test('resolveMunicipalityFill: コードで引き、名前キーと外接矩形の四隅を返す', () => {
  const entry = MUNI_MASTER['12228'];
  const fill = resolveMunicipalityFill(POLYGON_MASTER, entry);
  assert.ok(fill);
  assert.equal(fill.key, '四街道市');
  assert.equal(fill.regions['四街道市'].polygons, YOTSUKAIDO_POLYGONS);
  assert.deepEqual(fill.anchors, [
    {lat: 35.62, lon: 140.08},
    {lat: 35.62, lon: 140.28},
    {lat: 35.74, lon: 140.08},
    {lat: 35.74, lon: 140.28},
  ]);
});

test('resolveMunicipalityFill: 引けなければ null（マーカーへ縮退する側の条件）', () => {
  const entry = MUNI_MASTER['12228'];
  assert.equal(resolveMunicipalityFill(null, entry), null);
  assert.equal(resolveMunicipalityFill({}, entry), null);
  assert.equal(
    resolveMunicipalityFill(
      {'12228': {name: '四街道市', pref: '千葉県', polygons: []}},
      entry,
    ),
    null,
  );
  assert.equal(resolveMunicipalityFill(POLYGON_MASTER, null), null);
});

test('市区町村ポリゴンの塗り: 色と出典クレジットが指定どおりに運ばれる', () => {
  const entry = MUNI_MASTER['12228'];
  const fill = resolveMunicipalityFill(POLYGON_MASTER, entry);
  assert.ok(fill);
  // 📌 土砂災害は警戒色、避難情報は Embed の evacuationColor と
  // 完全に同じ色で塗る（L4 = 紫）
  const sedimentSpec = fillSpecForRegions(
    fill.regions,
    [fill.key],
    SEDIMENT_COLOR,
    MUNICIPALITY_POLYGON_CREDIT_SUFFIX,
  );
  assert.equal(sedimentSpec?.colorByName?.get('四街道市'), '#d32f2f');
  assert.equal(sedimentSpec?.creditSuffix, MUNICIPALITY_POLYGON_CREDIT_SUFFIX);
  const evacEvent = {
    status: 'issued',
    maxLevel: 4,
  } as unknown as EvacuationEvent;
  const evacSpec = fillSpecForRegions(
    fill.regions,
    [fill.key],
    colorHex(evacuationColor(evacEvent)),
    MUNICIPALITY_POLYGON_CREDIT_SUFFIX,
  );
  assert.equal(evacSpec?.colorByName?.get('四街道市'), '#8e24aa');
  // 📌 クレジットは国土数値情報の出典を短い名前で名指しする
  // （フッター短名ルール。正式な帰属表示は CREDITS.md が正で、
  // 長文の帰属文は地図へ出さない）
  assert.equal(MUNICIPALITY_POLYGON_CREDIT_SUFFIX, '／境界：国土数値情報');
  assert.ok(!MUNICIPALITY_POLYGON_CREDIT_SUFFIX.includes('N03'));
  assert.ok(!MUNICIPALITY_POLYGON_CREDIT_SUFFIX.includes('を加工'));
});

function sedimentEvent(patch: Partial<SedimentEvent> = {}): SedimentEvent {
  return {
    ...BASE,
    kind: 'sediment',
    key: 'sediment:千葉県:四街道市',
    prefName: '千葉県',
    cityName: '四街道市',
    cityCode: '1222800',
    reportDatetime: '2026-11-21T19:42:00+09:00',
    time: '2026/11/21 19:42',
    headline: '',
    released: false,
    ...patch,
  } as SedimentEvent;
}

function evacuationEvent(
  patch: Partial<EvacuationEvent> = {},
): EvacuationEvent {
  return {
    ...BASE,
    kind: 'evacuation',
    key: 'evacuation:12:四街道市',
    source: 'evac-portal',
    sources: ['evac-portal'],
    prefCode: '12',
    prefName: '千葉県',
    cityCode: '',
    cityName: '四街道市',
    status: 'issued',
    maxLevel: 4,
    headline: '',
    announcedAt: '2026/09/21 14:18',
    time: '2026/09/21 14:18',
    districts: [],
    totalHouseholds: 464,
    totalPeople: 996,
    official: true,
    sourceUrl: 'https://www.bousai.pref.chiba.lg.jp/',
    ...patch,
  } as unknown as EvacuationEvent;
}

test('buildSedimentMapPng: ポリゴンがあれば塗り、無ければマーカー描画と一致する', async () => {
  const withFill = await buildSedimentMapPng(
    sedimentEvent(),
    MUNI_MASTER,
    POLYGON_MASTER,
  );
  const markerOnly = await buildSedimentMapPng(
    sedimentEvent(),
    MUNI_MASTER,
    null,
  );
  const missingCode = await buildSedimentMapPng(
    sedimentEvent(),
    MUNI_MASTER,
    {},
  );
  assert.ok(withFill && markerOnly && missingCode);
  // 📌 塗りがある分だけ描画が変わる
  assert.ok(
    !withFill.equals(markerOnly),
    'polygon fill must change the render',
  );
  // 📌 ポリゴンを引けない場合はマーカーのみの描画と1ピクセルも変わらない
  assert.ok(
    missingCode.equals(markerOnly),
    'missing polygon must fall back to the marker render',
  );
});

test('buildEvacuationMapPng: ポリゴンがあれば塗り、無ければマーカー描画と一致する', async () => {
  const withFill = await buildEvacuationMapPng(
    evacuationEvent(),
    MUNI_MASTER,
    POLYGON_MASTER,
  );
  const markerOnly = await buildEvacuationMapPng(
    evacuationEvent(),
    MUNI_MASTER,
    null,
  );
  const missingCode = await buildEvacuationMapPng(
    evacuationEvent(),
    MUNI_MASTER,
    {},
  );
  assert.ok(withFill && markerOnly && missingCode);
  assert.ok(
    !withFill.equals(markerOnly),
    'polygon fill must change the render',
  );
  assert.ok(
    missingCode.equals(markerOnly),
    'missing polygon must fall back to the marker render',
  );
});

// ------------------------------------------
// マスターデータセットの表示名
// ------------------------------------------
test('MASTER_DATASET_LABELS: municipality-polygons が市区町村境界として並ぶ', () => {
  assert.equal(MASTER_DATASET_LABELS['municipality-polygons'], '市区町村境界');
  assert.equal(MASTER_DATASET_ORDER.length, 12);
  // 📌 municipalities の直後（代表点と境界は対で並べる）
  assert.equal(
    MASTER_DATASET_ORDER.indexOf('municipality-polygons'),
    MASTER_DATASET_ORDER.indexOf('municipalities') + 1,
  );
});

// ------------------------------------------
// 4. 津波ラベルの可読性（最頻値の既定化・衝突時の落下・半角化）
// ------------------------------------------
// 📌 2026-11-30 13:00 の津波予報（31区域すべて「０．２ｍ未満」）
// で、同一の大きなラベルが31個並び、密集域では重なり・欠けて
// 見づらかったことへの対策を固定する。
test('toHalfWidthLabelText: 全角の英数字・記号だけを半角へ寄せる', () => {
  assert.equal(toHalfWidthLabelText('０．２ｍ未満'), '0.2m未満');
  assert.equal(toHalfWidthLabelText('１０ｍ以上'), '10m以上');
  // 📌 漢字・かなはそのまま（半角化は英数字・記号の範囲だけ）
  assert.equal(toHalfWidthLabelText('第1波到達'), '第1波到達');
});

test('modalTsunamiHeight: 全区域が同じ高さなら既定になり、脇ラベルは全て消える', () => {
  // 📌 実イベントの形状: 31区域すべて「０．２ｍ未満」
  const points = Array.from({length: 31}, () => ({
    grade: 'Forecast',
    maxHeightLabel: '０．２ｍ未満',
    arrivalLabel: null,
  }));
  const d = modalTsunamiHeight(points);
  assert.ok(d);
  assert.equal(d.label, '０．２ｍ未満');
  assert.equal(d.allZones, true);
  // 📌 凡例は全区域表記（高さは電文表記のまま）
  assert.equal(tsunamiHeightLegend(d), '予想高さ：０．２ｍ未満（全区域）');
  // 📌 既定の区域は脇ラベルを持たない（ゼロ件）
  for (const p of points) {
    assert.equal(tsunamiPointLabel(p, {defaultHeightLabel: d.label}), null);
  }
});

test('modalTsunamiHeight: 一意な最頻値がある混在では、異なる区域だけがラベルを残す', () => {
  const modal = {
    grade: 'Forecast',
    maxHeightLabel: '０．２ｍ未満',
    arrivalLabel: null,
  };
  const points = [
    ...Array.from({length: 5}, () => ({...modal})),
    {grade: 'Warning', maxHeightLabel: '１０ｍ以上', arrivalLabel: null},
    {grade: 'Warning', maxHeightLabel: '２０ｍ以上', arrivalLabel: null},
  ];
  const d = modalTsunamiHeight(points);
  assert.ok(d);
  assert.equal(d.label, '０．２ｍ未満');
  assert.equal(d.allZones, false);
  // 📌 凡例は「特記なき区域」表記
  assert.equal(tsunamiHeightLegend(d), '特記なき区域の予想高さ：０．２ｍ未満');
  // 📌 最頻値の区域はラベルなし、異なる区域だけが半角で残る
  assert.equal(
    tsunamiPointLabel(points[0], {defaultHeightLabel: d.label}),
    null,
  );
  assert.equal(
    tsunamiPointLabel(points[5], {defaultHeightLabel: d.label}),
    '10m以上',
  );
  assert.equal(
    tsunamiPointLabel(points[6], {defaultHeightLabel: d.label}),
    '20m以上',
  );
});

test('modalTsunamiHeight: 同数で並ぶ場合は既定を決めず、全区域がラベルを残す', () => {
  const points = [
    {grade: 'Warning', maxHeightLabel: '１０ｍ以上', arrivalLabel: null},
    {grade: 'Warning', maxHeightLabel: '１０ｍ以上', arrivalLabel: null},
    {grade: 'Warning', maxHeightLabel: '２０ｍ以上', arrivalLabel: null},
    {grade: 'Warning', maxHeightLabel: '２０ｍ以上', arrivalLabel: null},
  ];
  assert.equal(modalTsunamiHeight(points), null);
  // 📌 既定が無ければ全区域がラベルを持つ
  for (const p of points) {
    assert.notEqual(tsunamiPointLabel(p, {defaultHeightLabel: null}), null);
  }
  // 📌 1件だけの高さは「繰り返し」ではないため既定化しない
  assert.equal(modalTsunamiHeight([{maxHeightLabel: '０．２ｍ未満'}]), null);
  // 📌 高さが無い区域は集計に数えない
  assert.equal(
    modalTsunamiHeight([{maxHeightLabel: null}, {maxHeightLabel: null}]),
    null,
  );
});

test('tsunamiPointLabel: 既定化されても到達予想は残り、予報級には付かない', () => {
  const d = '０．２ｍ未満';
  // 📌 警報級: 高さは既定に寄せ、到達予想だけが脇に残る
  assert.equal(
    tsunamiPointLabel(
      {grade: 'Warning', maxHeightLabel: d, arrivalLabel: '07:10'},
      {defaultHeightLabel: d},
    ),
    '第1波 07:10',
  );
  // 📌 予報級: 高さが既定で消え、到達予想は区分で門前払いのまま
  assert.equal(
    tsunamiPointLabel(
      {grade: 'Forecast', maxHeightLabel: d, arrivalLabel: '07:10'},
      {defaultHeightLabel: d},
    ),
    null,
  );
  // 📌 異なる高さ＋到達予想は併記（高さは半角）
  assert.equal(
    tsunamiPointLabel(
      {grade: 'Warning', maxHeightLabel: '１０ｍ以上', arrivalLabel: '07:10'},
      {defaultHeightLabel: d},
    ),
    '10m以上 第1波 07:10',
  );
});

// 📐 矩形同士の交差面積（0 なら重なっていない）
function rectIntersectionArea(a: LabelRect, b: LabelRect): number {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

test('planPointLabels: 津波の詳細ラベルは密集域で重ねずに落とす（幾何で固定）', () => {
  const ctx = createCanvas(8, 8).getContext('2d');
  // 📌 関東〜東海の密集を模した合成クラスタ: 30px 間隔の格子状
  // マーカー群（半径は津波予報級の 11px）。脇ラベルは実イベン
  // トと同じ「高さ＋第1波」の長さにする。内側のマーカーは
  // どの候補も他のマーカーへ被るため、落下が必ず起きる形
  const jobs: PointLabelJob[] = [];
  const markers: LabelRect[] = [];
  for (const x of [180, 210, 240, 270]) {
    for (const y of [90, 120, 150, 180, 210, 240]) {
      jobs.push({
        x,
        y,
        r: 11,
        text: '0.2m未満 第1波 07:10',
        dropIfBlocked: true,
      });
      markers.push({x: x - 11, y: y - 11, w: 22, h: 22});
    }
  }
  const placed = planPointLabels(ctx, jobs, 480, 360, markers, 'plan');
  // 📌 置けるものは置き、置けないものは落ちる（全数でも0件でもない）
  assert.ok(placed.length >= 1, `placed=${placed.length}`);
  assert.ok(placed.length < jobs.length, `placed=${placed.length}`);
  // 📌 置かれたラベル同士は重ならない
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      assert.equal(
        rectIntersectionArea(placed[i].rect, placed[j].rect),
        0,
        `${placed[i].text} vs ${placed[j].text}`,
      );
    }
    // 📌 置かれたラベルはどのマーカーにも重ならない
    for (const m of markers) {
      assert.equal(rectIntersectionArea(placed[i].rect, m), 0, placed[i].text);
    }
  }
  // 📌 落下指定が無ければ全ラベルが配置される
  // （最小重なりのフォールバックは既定動作として維持する）
  const fallback = planPointLabels(
    ctx,
    jobs.map(({dropIfBlocked: _drop, ...job}) => job),
    480,
    360,
    markers,
    'plan',
  );
  assert.equal(fallback.length, jobs.length);
});

test('planPointLabels: 幅の広い詳細ラベルは縁合わせで自分のマーカーを避けて置ける', () => {
  const ctx = createCanvas(8, 8).getContext('2d');
  // 📌 警報級マーカー（半径15）の脇に付く「高さ＋第1波」の幅広
  // ラベル。上下に壁（障害物）を置き、中心合わせの候補が全て
  // 塞がった形にする: 水平方向はラベルの幅で自分のマーカーへ
  // 被り、斜め・上下は壁へ被る。縁合わせ（右）だけが空く
  const job: PointLabelJob = {
    x: 480,
    y: 360,
    r: 15,
    text: '10m以上 第1波 07:10',
    dropIfBlocked: true,
  };
  const marker: LabelRect = {x: job.x - 15, y: job.y - 15, w: 30, h: 30};
  const walls: LabelRect[] = [
    {x: 390, y: 270, w: 180, h: 70},
    {x: 390, y: 390, w: 180, h: 70},
  ];
  const placed = planPointLabels(
    ctx,
    [job],
    960,
    720,
    [marker, ...walls],
    'plan',
  );
  assert.equal(placed.length, 1);
  // 📌 マーカーとは重ならず、右の縁合わせ（マーカーの縁＋6px）
  // で置かれている
  assert.equal(rectIntersectionArea(placed[0].rect, marker), 0);
  assert.equal(placed[0].rect.x, job.x + job.r + 6);
  assert.equal(placed[0].rect.y, job.y - placed[0].rect.h / 2);
});

test('buildTsunamiMapPng: 全区域が同じ高さのイベントでも PNG が生成できる（凡例の経路）', async () => {
  const zones: TsunamiZonesMaster['zones'] = {
    岩手県沿岸: {code: 1, lat: 39.0, lon: 141.9, stations: 5},
    宮城県沿岸: {code: 2, lat: 38.3, lon: 141.0, stations: 6},
    福島県沿岸: {code: 3, lat: 37.0, lon: 140.9, stations: 4},
  };
  const t = {
    ...BASE,
    kind: 'tsunami',
    key: 'ts',
    time: '2026/11/30 13:00:00',
    cancelled: false,
    grade: 'Unknown',
    areas: [
      {
        name: '岩手県沿岸',
        grade: 'Forecast',
        maxHeightLabel: '０．２ｍ未満',
        maxHeightValue: 0.2,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '宮城県沿岸',
        grade: 'Forecast',
        maxHeightLabel: '０．２ｍ未満',
        maxHeightValue: 0.2,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '福島県沿岸',
        grade: 'Forecast',
        maxHeightLabel: '０．２ｍ未満',
        maxHeightValue: 0.2,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
    ],
  } as unknown as TsunamiEvent;
  const png = await buildTsunamiMapPng(t, zones, null);
  assert.ok(png);
  assert.equal(png[0], 0x89);
});
