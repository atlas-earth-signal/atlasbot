// ==========================================
// 🧪 全種別の画像生成: 描画方針の回帰テスト
// ==========================================
// 📌 次の描画方針を固定する:
// 1. 河川・ダム・洪水予報の全国概観図にも対象（河川線）を描く
// 2. 土砂災害・避難情報のメイン図は市区町村へ寄せる
// 3. 見出し項目は地図パネルに載せない（全文は Embed 側）
// 4. 津波パネルの高さ注記を「対象区域の中で最も高い予想高さ」へ
// 5. EEW の海域名フォールバックは海域名のまま表示する
// 6. 台風のメイン図は台風位置を中心にする（typhoonFrameFor の
//    ピンは tests/water-typhoon-maps.test.ts 側）
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {
  OVERVIEW_H,
  OVERVIEW_W,
  OVERVIEW_X,
  OVERVIEW_Y,
} from '../src/render/maps/core.js';
import {buildDamMapPng} from '../src/render/maps/dam-map.js';
import {
  buildEvacuationMapPng,
  evacuationPanelItems,
} from '../src/render/maps/evacuation-map.js';
import {
  buildFloodMapPng,
  resolveRiverLinesByNames,
  resolveRiverLinesForSystem,
  riverOverviewLines,
  type RiversMaster,
} from '../src/render/maps/flood-map.js';
import {linearRainPanelItems} from '../src/render/maps/linear-rain-map.js';
import type {MunicipalitiesMaster} from '../src/render/maps/municipalities.js';
import {buildRiverMapPng} from '../src/render/maps/river-map.js';
import {
  buildSedimentMapPng,
  sedimentPanelItems,
} from '../src/render/maps/sediment-map.js';
import {tornadoPanelItems} from '../src/render/maps/tornado-map.js';
import {tsunamiPanelItems} from '../src/render/maps/tsunami-map.js';
import {volcanoPanelItems} from '../src/render/maps/volcano-map.js';
import {
  warningPanelItems,
  type WarningFillPlan,
} from '../src/render/maps/warning-map.js';
import type {
  DamEvent,
  EvacuationEvent,
  FloodEvent,
  LinearRainEvent,
  RiverEvent,
  SedimentEvent,
  TornadoEvent,
  TsunamiEvent,
  VolcanoEvent,
  WarningEvent,
} from '../src/domain/types.js';

const BASE = {
  source: 'jma-xml',
  sources: ['jma-xml'],
  receivedAt: '2026-11-30T00:00:00.000Z',
  updatedAt: '2026-11-30T00:00:00.000Z',
};

// 🏞️ 概観図（ズーム4）でも見える長さの河川線を持つマスター
const RIVERS: RiversMaster['rivers'] = {
  利根川: {
    lines: [
      [
        [139.0, 36.3],
        [139.6, 36.1],
        [140.2, 35.9],
        [141.0, 35.8],
      ],
    ],
  },
  // 📌 同名河川の混入ケース（本流域と遠く離れた線分）
  小貝川: {
    lines: [
      [
        [139.9, 36.0],
        [140.0, 35.9],
      ],
      [
        [132.86, 33.24],
        [132.9, 33.3],
      ],
    ],
  },
};

// ------------------------------------------
// 1. 概観図の河川線
// ------------------------------------------
test('riverOverviewLines: [経度, 緯度] を緯度経度へ読み替え、色をそのまま運ぶ', () => {
  const resolved = resolveRiverLinesByNames(['利根川'], RIVERS);
  const spec = riverOverviewLines(resolved, '#d32f2f');
  assert.equal(spec.color, '#d32f2f');
  assert.equal(spec.lines.length, 1);
  assert.deepEqual(spec.lines[0][0], {lat: 36.3, lon: 139.0});
  assert.deepEqual(spec.lines[0][3], {lat: 35.8, lon: 141.0});
});

test('riverOverviewLines: 主クラスタ防御済みの線だけが概観図へ出る', () => {
  // 📌 小貝川は本流域（茨城）の線が点数で勝ち、愛媛付近の混入線は
  // resolveRiverLinesByNames の主クラスタで落ちている。概観図の
  // 線もその解決結果をそのまま使うため、混入線は出ない
  const resolved = resolveRiverLinesByNames(['小貝川'], RIVERS);
  const spec = riverOverviewLines(resolved, '#43a047');
  assert.equal(spec.lines.length, 1);
  assert.ok(spec.lines[0].every(p => p.lon > 139));
});

// ------------------------------------------
// 🏞️ 河川マスター v2 の (水系名, 河川名) 解決（ハブ側の仕様）
// ------------------------------------------
// 📌 小貝川は利根川水系（茨城）の河川だが、W05 には愛媛にも
// 同名の川があり、v1 マスターでは名前キーで混線していた。v2
// マスターは水系ごとに線を持つため、水系を指定すれば同名でも
// 対象水系の線だけを引ける（フィクスチャの愛媛側の水系名は
// 機構の検証用に置いた仮の帰属）
const RIVERS_V2: RiversMaster = {
  version: '2.0.0',
  systems: {
    利根川: {
      小貝川: {
        lines: [
          [
            [139.9, 36.0],
            [140.0, 35.9],
          ],
        ],
      },
    },
    重信川: {
      小貝川: {
        lines: [
          [
            [132.86, 33.24],
            [132.9, 33.3],
          ],
        ],
      },
    },
  },
  rivers: RIVERS,
};

test('resolveRiverLinesForSystem: 水系を指定すれば同名河川を正しく引ける', () => {
  const kanto = resolveRiverLinesForSystem('利根川', '小貝川', RIVERS_V2);
  assert.equal(kanto.length, 1);
  assert.ok(kanto[0].lines.flat().every(([lon]) => lon > 139));
  // 📌 名前解決では主クラスタ（関東側）に落ちる愛媛側も、水系で引ける
  const ehime = resolveRiverLinesForSystem('重信川', '小貝川', RIVERS_V2);
  assert.equal(ehime.length, 1);
  assert.ok(ehime[0].lines.flat().every(([lon]) => lon < 133));
});

test('resolveRiverLinesForSystem: systems に無い場合は河川名解決へ倒す', () => {
  // 📌 水系名が引けない（表記ゆれ等）場合は v1 と同じ名前解決
  const byName = resolveRiverLinesForSystem('利根川水系', '小貝川', RIVERS_V2);
  assert.equal(byName.length, 1);
  assert.ok(byName[0].lines.flat().every(([lon]) => lon > 139));
  // 📌 v1 マスター（systems 無し）でも名前解決で引ける
  const v1 = resolveRiverLinesForSystem('利根川', '小貝川', {rivers: RIVERS});
  assert.equal(v1.length, 1);
  // 📌 どちらにも無い河川・マスター自体が無い場合は空
  assert.deepEqual(
    resolveRiverLinesForSystem('利根川', '存在しない川', RIVERS_V2),
    [],
  );
  assert.deepEqual(resolveRiverLinesForSystem('利根川', '小貝川', null), []);
});

test('buildRiverMapPng: v2 マスターでは水系で引いた線で描ける', async () => {
  const png = await buildRiverMapPng(
    riverEvent({riverName: '小貝川', systemName: '重信川'}),
    RIVERS_V2,
  );
  assert.ok(png);
});

// 🖼️ PNG の全国概観図の範囲だけを切り出してピクセルを読む
async function overviewImageData(png: Buffer): Promise<Uint8ClampedArray> {
  const img = await loadImage(png);
  const canvas = createCanvas(OVERVIEW_W, OVERVIEW_H);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(
    img,
    OVERVIEW_X,
    OVERVIEW_Y,
    OVERVIEW_W,
    OVERVIEW_H,
    0,
    0,
    OVERVIEW_W,
    OVERVIEW_H,
  );
  return ctx.getImageData(0, 0, OVERVIEW_W, OVERVIEW_H).data;
}

// 🎨 指定色が優位なピクセル数を数える（線は不透明度 0.9 で
// 下地と混ざるため、完全一致ではなく色の優位で判定する）
function countColorDominant(
  data: Uint8ClampedArray,
  pred: (r: number, g: number, b: number) => boolean,
): number {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (pred(data[i], data[i + 1], data[i + 2])) n++;
  }
  return n;
}

// 📌 赤（#d32f2f 系）が優位なピクセル
const isRedDominant = (r: number, g: number, b: number): boolean =>
  r >= 170 && r - g >= 80 && r - b >= 80;
// 📌 橙（#ef6c00 系）が優位なピクセル
const isOrangeDominant = (r: number, g: number, b: number): boolean =>
  r >= 170 && g >= 60 && g <= 150 && b <= 70 && r - g >= 70;

function floodEvent(patch: Partial<FloodEvent> = {}): FloodEvent {
  return {
    ...BASE,
    kind: 'flood',
    key: 'flood:利根川',
    office: '関東地方整備局・前橋地方気象台',
    river: '利根川',
    rivers: [],
    area: '群馬県',
    category: '氾濫警戒情報',
    categoryCode: '30',
    severity: 4,
    cancelled: false,
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    title: '',
    headline: '',
    text: '',
    stations: [],
    ...patch,
  } as FloodEvent;
}

function riverEvent(patch: Partial<RiverEvent> = {}): RiverEvent {
  return {
    ...BASE,
    kind: 'river',
    key: 'river:level:x',
    source: 'kawabou',
    sources: ['kawabou'],
    metric: 'level',
    stationCode: 'x',
    stationName: '栗橋',
    riverName: '利根川',
    systemName: '利根川水系',
    lat: null,
    lon: null,
    value: 5.1,
    rain10m: null,
    observedAt: '2026/11/26 11:20',
    time: '2026/11/26 11:20',
    levelState: '氾濫危険水位超過',
    stateSeverity: 4,
    thresholds: {
      standby: null,
      caution: null,
      refuge: null,
      danger: null,
      flood: null,
    },
    ...patch,
  } as RiverEvent;
}

function damEvent(patch: Partial<DamEvent> = {}): DamEvent {
  return {
    ...BASE,
    kind: 'dam',
    key: 'dam:x',
    source: 'kawabou',
    sources: ['kawabou'],
    damCode: 'x',
    name: '矢木沢ダム',
    riverName: '利根川',
    systemName: '利根川水系',
    lat: null,
    lon: null,
    storageLevel: 511.39,
    storageRate: 68.7,
    inflow: 4.01,
    outflow: 4.01,
    discharging: true,
    observedAt: '2026/11/26 11:10',
    time: '2026/11/26 11:10',
    ...patch,
  } as DamEvent;
}

test('buildFloodMapPng: 全国概観図に対象河川の線が重要度色で描かれる', async () => {
  const png = await buildFloodMapPng(floodEvent(), RIVERS);
  assert.ok(png);
  const data = await overviewImageData(png);
  assert.ok(
    countColorDominant(data, isRedDominant) >= 5,
    'overview should contain the river line',
  );
});

test('buildRiverMapPng: 全国概観図に対象河川の線が状態色で描かれる', async () => {
  const png = await buildRiverMapPng(riverEvent(), {rivers: RIVERS});
  assert.ok(png);
  const data = await overviewImageData(png);
  assert.ok(
    countColorDominant(data, isRedDominant) >= 5,
    'overview should contain the river line',
  );
});

test('buildDamMapPng: 全国概観図に対象河川の線が放流状態色で描かれる', async () => {
  const png = await buildDamMapPng(damEvent(), {rivers: RIVERS});
  assert.ok(png);
  const data = await overviewImageData(png);
  assert.ok(
    countColorDominant(data, isOrangeDominant) >= 5,
    'overview should contain the river line',
  );
});

// ------------------------------------------
// 2. 土砂災害・避難情報の画角は市区町村へ寄せる
// ------------------------------------------
// 📌 同じ都道府県に遠くの市区町村が増えても、対象市区町村の
// 描画は1ピクセルも変わらない（都道府県全体の外接矩形で画角を
// 決めると、増えた分だけ画角が広がってしまう）
const SEDIMENT_BASE_MASTER: MunicipalitiesMaster['municipalities'] = {
  '15504': {
    code: '15504',
    name: '刈羽村',
    prefCode: '15',
    prefName: '新潟県',
    lat: 37.4242,
    lon: 138.6268,
  },
  '15205': {
    code: '15205',
    name: '柏崎市',
    prefCode: '15',
    prefName: '新潟県',
    lat: 37.3282,
    lon: 138.6005,
  },
};
const SEDIMENT_WIDE_MASTER: MunicipalitiesMaster['municipalities'] = {
  ...SEDIMENT_BASE_MASTER,
  '15222': {
    code: '15222',
    name: '佐渡市',
    prefCode: '15',
    prefName: '新潟県',
    lat: 38.02,
    lon: 138.37,
  },
};

function sedimentEvent(patch: Partial<SedimentEvent> = {}): SedimentEvent {
  return {
    ...BASE,
    kind: 'sediment',
    key: 'sediment:新潟県:刈羽村',
    prefName: '新潟県',
    cityName: '刈羽村',
    cityCode: '1550400',
    reportDatetime: '2026-11-21T19:42:00+09:00',
    time: '2026/11/21 19:42',
    headline: '＜レベル４土砂災害危険警報の補足情報＞',
    released: false,
    ...patch,
  } as SedimentEvent;
}

test('buildSedimentMapPng: 画角は都道府県の広さに依存しない（市区町村へ寄せる）', async () => {
  const a = await buildSedimentMapPng(sedimentEvent(), SEDIMENT_BASE_MASTER);
  const b = await buildSedimentMapPng(sedimentEvent(), SEDIMENT_WIDE_MASTER);
  assert.ok(a && b);
  assert.ok(
    a.equals(b),
    'framing must not depend on other municipalities in the prefecture',
  );
});

const EVAC_BASE_MASTER: MunicipalitiesMaster['municipalities'] = {
  '12228': {
    code: '12228',
    name: '四街道市',
    prefCode: '12',
    prefName: '千葉県',
    lat: 35.6717,
    lon: 140.1791,
  },
};
const EVAC_WIDE_MASTER: MunicipalitiesMaster['municipalities'] = {
  ...EVAC_BASE_MASTER,
  '12223': {
    code: '12223',
    name: '館山市',
    prefCode: '12',
    prefName: '千葉県',
    lat: 34.9967,
    lon: 139.8617,
  },
};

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
    headline: '令和8年台風第25号',
    announcedAt: '2026/09/21 14:18',
    time: '2026/09/21 14:18',
    districts: [],
    totalHouseholds: 464,
    totalPeople: 996,
    official: true,
    sourceUrl: 'https://www.bousai.pref.chiba.lg.jp/',
    ...patch,
  } as EvacuationEvent;
}

test('buildEvacuationMapPng: 画角は都道府県の広さに依存しない（市区町村へ寄せる）', async () => {
  const a = await buildEvacuationMapPng(evacuationEvent(), EVAC_BASE_MASTER);
  const b = await buildEvacuationMapPng(evacuationEvent(), EVAC_WIDE_MASTER);
  assert.ok(a && b);
  assert.ok(
    a.equals(b),
    'framing must not depend on other municipalities in the prefecture',
  );
});

// ------------------------------------------
// 3. 見出し項目は地図パネルに載せない
// ------------------------------------------
// 📌 見出しを持つ全6種別（警報・線状降水帯・土砂災害・竜巻・
// 火山・避難情報）で、パネル項目に「見出し」が無いこと。全文は
// 各 Embed 側に残る（Embed のピンは既存テスト側）
test('headline items are absent from all map panels', () => {
  const warning = {
    ...BASE,
    kind: 'warning',
    key: 'warning:15:x',
    officeCode: '15',
    prefName: '新潟県',
    areaCode: 'x',
    areaName: '下越',
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    headline: '下越では、強風や濃霧による視程障害に注意してください。',
    warnings: [{code: '15', name: '強風注意報', status: '発表', severity: 2}],
    maxSeverity: 2,
    released: false,
  } as unknown as WarningEvent;
  const plan: WarningFillPlan = {
    matched: [],
    color: '#f9a825',
    anchors: [],
    prefFallback: false,
    fillRegions: {},
    usedPrimary: false,
  };
  assert.deepEqual(
    warningPanelItems(warning, plan).map(i => i.label),
    ['最大重要度', '発表日時', '対象地域', '発表中の警報・注意報'],
  );

  const linearRain = {
    ...BASE,
    kind: 'linear-rain',
    key: 'linear-rain:x',
    office: '気象庁',
    title: '線状降水帯に関する情報',
    areas: ['福岡県'],
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    headline:
      '福岡県では、線状降水帯による非常に激しい雨が同じ場所で降り続いています。',
    text: '',
  } as unknown as LinearRainEvent;
  assert.deepEqual(
    linearRainPanelItems(linearRain).map(i => i.label),
    ['顕著な大雨に関する情報', '発表日時', '対象地域', '発表官署'],
  );

  assert.deepEqual(
    sedimentPanelItems(sedimentEvent()).map(i => i.label),
    ['種別', '対象市町村', '発表日時'],
  );

  const tornado = {
    ...BASE,
    kind: 'tornado',
    key: 'tornado:x',
    office: '京都地方気象台',
    areas: ['京都府'],
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    validUntil: '2026/11/28 08:00:00',
    headline:
      '京都府北部は、竜巻などの激しい突風が発生しやすい気象状況になっています。',
    text: '',
    witnessed: true,
  } as unknown as TornadoEvent;
  assert.deepEqual(
    tornadoPanelItems(tornado).map(i => i.label),
    [
      '竜巻注意情報',
      '目撃情報',
      '発表日時',
      '有効期限',
      '対象地域',
      '発表官署',
    ],
  );

  const volcano = {
    ...BASE,
    kind: 'volcano',
    key: 'volcano:x',
    volcanoName: '霧島山（新燃岳）',
    category: '噴火警報',
    level: 2,
    levelName: '火口周辺規制',
    areas: ['霧島市'],
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    title: '火口周辺警報',
    headline: '現在、霧島山（新燃岳）は噴火警戒レベル２（火口周辺規制）です。',
    text: '',
  } as unknown as VolcanoEvent;
  assert.deepEqual(
    volcanoPanelItems(volcano).map(i => i.label),
    ['噴火警戒レベル', '警戒レベルの段階', '火山名', '発表日時', '対象市町村'],
  );

  assert.deepEqual(
    evacuationPanelItems(evacuationEvent()).map(i => i.label),
    [
      '警戒レベル',
      '警戒レベルの段階',
      '対象市区町村',
      '発表',
      '対象世帯数・人数',
    ],
  );
});

// ------------------------------------------
// 4. 警報パネルの対象地域は都道府県名と区域名が同じなら1回だけ
// ------------------------------------------
// 📌 一次細分区域が1つだけの大阪府では区域名＝都道府県名で、
// パネルに「大阪府 大阪府」と重複して出てしまう
test('warning panel area label: same pref/area name shown once, different names shown both', () => {
  const plan: WarningFillPlan = {
    matched: [],
    color: '#f9a825',
    anchors: [],
    prefFallback: false,
    fillRegions: {},
    usedPrimary: false,
  };
  const areaOf = (prefName: string, areaName: string): string[] | undefined =>
    warningPanelItems(
      {
        ...BASE,
        kind: 'warning',
        key: 'warning:label',
        officeCode: '270000',
        prefName,
        areaCode: '270000',
        areaName,
        reportDatetime: '2026-12-03T09:52:00+09:00',
        time: '2026/12/03 09:52:00',
        warnings: [{code: '15', name: '雷注意報', status: '発表', severity: 2}],
        maxSeverity: 2,
        released: false,
      } as unknown as WarningEvent,
      plan,
    ).find(i => i.label === '対象地域')?.values;
  assert.deepEqual(areaOf('大阪府', '大阪府'), ['大阪府']);
  assert.deepEqual(areaOf('和歌山県', '北部'), ['和歌山県 北部']);
});

// ------------------------------------------
// 4. 津波パネルの高さ注記
// ------------------------------------------
test('tsunami panel height note states plainly what the value means', () => {
  const t = {
    ...BASE,
    kind: 'tsunami',
    key: '552:x',
    time: '2026/11/30 13:00:00',
    grade: 'Warning',
    cancelled: false,
    areas: [
      {
        name: '北海道太平洋沿岸東部',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        cancelled: false,
      },
      {
        name: '青森県太平洋沿岸',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        cancelled: false,
      },
    ],
    source: 'p2p',
    sources: ['p2p'],
  } as unknown as TsunamiEvent;
  const items = tsunamiPanelItems(t, {plottedCount: 2});
  const height = items.find(i => i.label === '予想される高さ');
  assert.ok(height);
  assert.equal(height.values[0], '3m');
  assert.equal(height.note, '対象区域の中で最も高い予想高さ');
});
