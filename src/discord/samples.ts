// ==========================================
// 📝 テスト通知用サンプル
// ==========================================
import {EmbedBuilder} from 'discord.js';
import type {
  DamEvent,
  EewEvent,
  EvacuationEvent,
  EventKind,
  FloodEvent,
  HeatEvent,
  FdmaReportEvent,
  HazardRiskEvent,
  LightningEvent,
  LinearRainEvent,
  MarineForecastEvent,
  MarineWarningEvent,
  NotifiableEvent,
  OutlookEvent,
  PowerOutageEvent,
  QuakeAdvisoryEvent,
  QuakeEvent,
  RecordRainEvent,
  RiverEvent,
  RoadClosureEvent,
  SedimentEvent,
  TelecomOutageEvent,
  TideEvent,
  TornadoEvent,
  TrafficAnomalyEvent,
  TsunamiEvent,
  TyphoonEvent,
  VolcanoEvent,
  WarningEvent,
  WeatherInfoEvent,
} from '../domain/types.js';
import {EVENT_KINDS} from '../domain/types.js';
import {buildNotificationEmbed} from './notify.js';

// ⚠️ /test コマンド用のサンプルイベントと、テスト表記の適用。
// 目的は「購読チャンネルで通知が実際にどう届くか」の確認であり、
// 実際のパイプライン（Embed 変換＋地図生成＋送信）を通すため、
// サンプルは ATLAS イベントの実形状に合わせる。
//
// 誤認防止の決まり:
// - 日時は実在の過去地震の使い回しではなく、架空の日時
// （2099/01/01）を使う。震源地名・観測点名は実在の名称だが、
// この日時にこの地震は存在しない
// - 観測点の座標はマスターデータの実名・実座標をそのまま使い、
// 座標の改変はしない（地図は実行時に stations マスターから引く）
// - Embed には必ずテスト表記（タイトル接頭辞・本文冒頭・
// フッター末尾）を付け、実在の防災情報と誤認されないようにする

// ⚠️ テスト表記（タイトル接頭辞と本文冒頭の注意文）
export const TEST_TITLE_PREFIX = '【テスト】';
export const TEST_NOTICE =
  'これはテスト通知です。実際の防災情報ではありません（表示確認用のサンプルデータです）。';
export const TEST_FOOTER_SUFFIX = '｜テスト用サンプル';

// 📌 /test で選べる種別（ATLAS の全28種別）
export type TestSampleKind = EventKind;
export const TEST_SAMPLE_KINDS: readonly TestSampleKind[] = EVENT_KINDS;

const base = {
  source: 'sample',
  sources: ['sample'],
  receivedAt: '2099-01-01T01:00:10.000Z',
  updatedAt: '2099-01-01T01:00:10.000Z',
};

// 📍 架空の地震（群馬県南部、M5.4、最大震度5強）の観測点。
// 名称・都道府県は実在の観測点マスターに合わせ、震度は震源からの
// 距離感に沿った現実的な配分にする（座標はマスター側が持つ）
const SAMPLE_POINTS: QuakeEvent['points'] = [
  {pref: '群馬県', name: '前橋市大手町', scale: 50, isArea: false},
  {pref: '群馬県', name: '前橋市堀越町', scale: 45, isArea: false},
  {pref: '群馬県', name: '藤岡市中栗須', scale: 45, isArea: false},
  {pref: '群馬県', name: '渋川市北橘町', scale: 45, isArea: false},
  {pref: '群馬県', name: '桐生市元宿町', scale: 40, isArea: false},
  {pref: '群馬県', name: '富岡市七日市', scale: 40, isArea: false},
  {pref: '群馬県', name: '安中市安中', scale: 40, isArea: false},
  {pref: '群馬県', name: '沼田市下久屋町', scale: 40, isArea: false},
  {pref: '埼玉県', name: '深谷市仲町', scale: 45, isArea: false},
  {pref: '埼玉県', name: '熊谷市妻沼', scale: 40, isArea: false},
  {pref: '埼玉県', name: '川越市新宿町', scale: 30, isArea: false},
  {pref: '埼玉県', name: 'さいたま大宮区大門', scale: 30, isArea: false},
  {pref: '埼玉県', name: '春日部市粕壁', scale: 30, isArea: false},
  {pref: '栃木県', name: '足利市大正町', scale: 40, isArea: false},
  {pref: '栃木県', name: '佐野市中町', scale: 40, isArea: false},
  {pref: '栃木県', name: '栃木市万町', scale: 40, isArea: false},
  {pref: '栃木県', name: '小山市中央町', scale: 30, isArea: false},
  {pref: '栃木県', name: '宇都宮市中岡本町', scale: 30, isArea: false},
  {pref: '長野県', name: '軽井沢町長倉', scale: 40, isArea: false},
  {pref: '長野県', name: '佐久市中込', scale: 30, isArea: false},
  {pref: '長野県', name: '上田市上丸子', scale: 30, isArea: false},
  {pref: '新潟県', name: '三条市新堀', scale: 20, isArea: false},
  {pref: '東京都', name: '東京新宿区上落合', scale: 20, isArea: false},
  {pref: '東京都', name: '八王子市大横町', scale: 20, isArea: false},
  {pref: '山梨県', name: '甲府市下曽根町', scale: 20, isArea: false},
];

// ------------------------------------------
// 📝 サンプルイベント
// ------------------------------------------
export function sampleQuakeEvent(): QuakeEvent {
  return {
    ...base,
    kind: 'quake',
    key: 'sample:quake',
    telegramId: 'sample',
    time: '2099/01/01 10:00:00',
    announcedTime: '2099/01/01 10:03:00',
    originTime: null,
    hypocenter: '群馬県南部',
    magnitude: 5.4,
    depthKm: 40,
    maxScale: 50,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'DetailScale',
    issueCorrect: 'None',
    lat: 36.32,
    lon: 139.02,
    topPoint: '前橋市大手町',
    topPointIsArea: false,
    prefScales: [
      {pref: '群馬県', scale: 50},
      {pref: '埼玉県', scale: 45},
      {pref: '栃木県', scale: 40},
      {pref: '長野県', scale: 40},
      {pref: '東京都', scale: 20},
      {pref: '新潟県', scale: 20},
      {pref: '山梨県', scale: 20},
    ],
    points: SAMPLE_POINTS.map(p => ({...p})),
    lg: {
      maxLgInt: 3,
      category: 1,
      areas: [
        {pref: '群馬県', name: '群馬県南部', maxLgInt: 3},
        {pref: '埼玉県', name: '埼玉県北部', maxLgInt: 2},
      ],
      stations: [
        {name: '前橋市大手町', lgInt: 3},
        {name: '深谷市仲町', lgInt: 2},
      ],
    },
  };
}

export function sampleEewEvent(): EewEvent {
  return {
    ...base,
    kind: 'eew',
    key: 'sample:eew',
    baseKey: 'sample:eew',
    time: '2099/01/01 10:00:05',
    originTime: '2099/01/01 10:00:00',
    cancel: false,
    isWarn: true,
    isFinal: false,
    serial: 1,
    eventId: null,
    isAssumption: false,
    hypocenter: '群馬県南部',
    estScale: 50,
    estMagnitude: 5.4,
    prefs: ['群馬県', '埼玉県', '栃木県', '長野県', '東京都', '山梨県'],
    lat: 36.32,
    lon: 139.02,
    depthKm: 40,
    areaArrivals: [
      {pref: '群馬県', arrivalTime: '2099/01/01 10:00:12'},
      {pref: '埼玉県', arrivalTime: '2099/01/01 10:00:20'},
    ],
    areaScales: [
      {
        pref: '群馬県',
        name: '群馬県南部',
        scale: 50,
        scaleTo: null,
        lgFrom: 2,
        lgTo: 3,
      },
      {
        pref: '群馬県',
        name: '群馬県北部',
        scale: 45,
        scaleTo: null,
        lgFrom: 2,
        lgTo: null,
      },
      {pref: '埼玉県', name: '埼玉県北部', scale: 45, scaleTo: null},
      {pref: '埼玉県', name: '埼玉県南部', scale: 30, scaleTo: null},
      {pref: '栃木県', name: '栃木県南部', scale: 40, scaleTo: null},
      {pref: '栃木県', name: '栃木県北部', scale: 30, scaleTo: null},
      {pref: '長野県', name: '長野県中部', scale: 40, scaleTo: null},
      {pref: '長野県', name: '長野県北部', scale: 30, scaleTo: null},
      {pref: '東京都', name: '東京都２３区', scale: 20, scaleTo: null},
      {pref: '山梨県', name: '山梨県中・西部', scale: 20, scaleTo: null},
    ],
    lgForecast: {from: 2, to: 3},
  };
}

export function sampleTsunamiEvent(): TsunamiEvent {
  return {
    ...base,
    kind: 'tsunami',
    key: 'sample:tsunami',
    time: '2099/01/01 10:05:00',
    cancelled: false,
    grade: 'Warning',
    areas: [
      {
        name: '岩手県沿岸',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: '10:45',
        firstHeightCondition: null,
      },
      {
        name: '宮城県沿岸',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '福島県沿岸',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '茨城県沿岸',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '千葉県九十九里・外房',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '相模湾・三浦半島',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '静岡県沿岸',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
    ],
    observations: [
      {
        station: '大船渡',
        observedAt: '2099/01/01 10:31:00',
        height: 0.4,
        heightLabel: '0.4m',
        offshore: false,
      },
      {
        station: '三陸沖GPS波浪計',
        observedAt: '2099/01/01 10:17:00',
        height: 0.7,
        heightLabel: '0.7m',
        offshore: true,
      },
    ],
  };
}

export function sampleWarningEvent(): WarningEvent {
  return {
    ...base,
    kind: 'warning',
    key: 'sample:warning',
    officeCode: '441000',
    prefName: '群馬県',
    areaCode: '200010',
    areaName: '南部',
    reportDatetime: '2099-01-01T10:00:00+09:00',
    headline: '大雨警報が発表されました',
    warnings: [
      {code: '03', name: '大雨警報', status: '発表', severity: 3},
      {code: '10', name: '洪水注意報', status: '継続', severity: 2},
    ],
    maxSeverity: 3,
    time: '2099/01/01 10:00:00',
    released: false,
  };
}

export function sampleTyphoonEvent(): TyphoonEvent {
  return {
    ...base,
    kind: 'typhoon',
    key: 'sample:typhoon',
    number: '12',
    name: '第12号',
    englishName: 'KROSA',
    lines: [
      '台風第12号（KROSA）は、10時現在、沖縄の南にあって、北へ毎時15キロの速さで進んでいます。',
      '中心気圧は950ヘクトパスカル、中心付近の最大風速は40メートルです。',
    ],
    fields: {},
    time: '2099/01/01 10:00:00',
    lat: 25.5,
    lon: 128.0,
    pressureHpa: 950,
    maxWindMs: 40,
    forecast: [
      {
        validTime: '2099-01-01T10:00:00+09:00',
        advancedHours: 0,
        lat: 25.5,
        lon: 128.0,
        circleRadiusKm: null,
        pressureHpa: 950,
        maxWindMs: 40,
        stormWarning: [
          {area: '北東側', rangeKm: 220},
          {area: '南西側', rangeKm: 165},
        ],
        galeWarning: [
          {area: '北東側', rangeKm: 390},
          {area: '南西側', rangeKm: 330},
        ],
      },
      {
        validTime: '2099-01-02T10:00:00+09:00',
        advancedHours: 24,
        lat: 28.6,
        lon: 129.4,
        circleRadiusKm: 95,
        pressureHpa: 960,
        maxWindMs: 35,
        stormWarning: [
          {area: '北東側', rangeKm: 200},
          {area: '南西側', rangeKm: 150},
        ],
        galeWarning: [],
      },
      {
        validTime: '2099-01-03T10:00:00+09:00',
        advancedHours: 48,
        lat: 31.8,
        lon: 131.2,
        circleRadiusKm: 185,
        pressureHpa: 975,
        maxWindMs: 30,
        stormWarning: [
          {area: '北東側', rangeKm: 170},
          {area: '南西側', rangeKm: 130},
        ],
        galeWarning: [],
      },
    ],
  };
}

export function sampleFloodEvent(): FloodEvent {
  return {
    ...base,
    kind: 'flood',
    key: 'sample:flood',
    office: '気象庁・国土交通省',
    river: '利根川',
    rivers: ['利根川'],
    area: '利根川上流',
    category: '氾濫警戒情報',
    categoryCode: '03',
    severity: 3,
    cancelled: false,
    reportDatetime: '2099-01-01T10:00:00+09:00',
    time: '2099/01/01 10:00:00',
    title: '利根川氾濫警戒情報',
    headline: '利根川の水位が上昇しています',
    text: '利根川の八斗島水位観測所では、水位が上昇し、氾濫注意水位を超えています。河川の水位情報に注意してください。',
    stations: [
      {name: '八斗島', waterLevel: '3.42', condition: '氾濫注意水位超過'},
      {name: '川俣', waterLevel: '2.87', condition: null},
    ],
  };
}

export function sampleSedimentEvent(): SedimentEvent {
  return {
    ...base,
    kind: 'sediment',
    key: 'sample:sediment',
    prefName: '群馬県',
    cityName: '前橋市',
    cityCode: '1020100',
    reportDatetime: '2099-01-01T10:00:00+09:00',
    time: '2099/01/01 10:00:00',
    headline: '土砂災害警戒情報が発表されました',
    released: false,
  };
}

// ⚡ 雷活動度のサンプル（群馬県・前橋市で活動度3）。市区町村は
// 実在の名称・コードを使い、活動度は表示確認用の架空の値にする
export function sampleLightningEvent(): LightningEvent {
  return {
    ...base,
    kind: 'lightning',
    key: 'sample:lightning:10',
    prefCode: '10',
    prefName: '群馬県',
    maxLevel: 3,
    maxLevelName: 'やや激しい雷',
    municipalities: [
      {code: '10201', name: '前橋市', maxLevel: 3, meshCount: 12},
      {code: '10202', name: '高崎市', maxLevel: 2, meshCount: 5},
    ],
    meshCount: 17,
    levelCounts: {'2': 5, '3': 12},
    baseTime: '2099-01-01T10:00:00+09:00',
    validTime: '2099-01-01T10:00:00+09:00',
    forecast: false,
    released: false,
    time: '2099-01-01T10:00:00+09:00',
    sourceUrl: 'https://www.jma.go.jp/bosai/nowc/',
  };
}

// 🌧️ 危険度分布のサンプル（熊本県・土砂災害で危険度4、洪水害で
// 危険度3）。市区町村は実在の名称・コードを使い、危険度と
// メッシュ数は表示確認用の架空の値にする
export function sampleHazardRiskEvent(): HazardRiskEvent {
  return {
    ...base,
    kind: 'hazard-risk',
    key: 'sample:hazard-risk:43',
    prefCode: '43',
    prefName: '熊本県',
    maxLevel: 4,
    maxLevelName: '危険',
    hazards: [
      {
        hazard: 'land',
        hazardName: '土砂災害',
        maxLevel: 4,
        maxLevelName: '危険',
        meshCount: 110,
        levelCounts: {'2': 40, '3': 45, '4': 25},
        municipalities: [
          {code: '43208', name: '山鹿市', maxLevel: 4, meshCount: 25},
          {code: '43203', name: '人吉市', maxLevel: 3, meshCount: 45},
          {code: '43103', name: '熊本市西区', maxLevel: 2, meshCount: 40},
        ],
      },
      {
        hazard: 'flood',
        hazardName: '洪水害',
        maxLevel: 3,
        maxLevelName: '警戒',
        meshCount: 85,
        levelCounts: {'2': 50, '3': 35},
        municipalities: [
          {code: '43208', name: '山鹿市', maxLevel: 3, meshCount: 35},
          {code: '43101', name: '熊本市中央区', maxLevel: 2, meshCount: 50},
        ],
      },
    ],
    baseTime: '2099-01-01T10:00:00+09:00',
    validTime: '2099-01-01T10:00:00+09:00',
    released: false,
    time: '2099-01-01T10:00:00+09:00',
    sourceUrl: 'https://www.jma.go.jp/bosai/risk/',
  };
}

// 🚒 災害被害報のサンプル（架空の大雨災害の第3報）。都道府県・
// 市区町村は実在の名称を使い、被害数値は表示確認用の架空の値に
// する
export function sampleFdmaReportEvent(): FdmaReportEvent {
  return {
    ...base,
    kind: 'fdma-report',
    key: 'sample:fdma-report:ooame',
    stem: 'sample-ooame',
    title: '2099年9月1日からの大雨による被害及び消防機関等の対応状況（第3報）',
    titleCore: '2099年9月1日からの大雨による被害及び消防機関等の対応状況',
    reportNo: 3,
    publishedAt: '2099-09-03T10:00:00+09:00',
    issuer: '消防庁応急対策室',
    areas: ['群馬県', '埼玉県'],
    damage: {
      prefectures: [
        {
          name: '群馬県',
          deaths: 1,
          deathsRelated: null,
          missing: 0,
          injuredSerious: 2,
          injuredMinor: 5,
          injuredTotal: 7,
          humanTotal: 8,
          housesDestroyed: 3,
          housesHalfDestroyed: 12,
          housesFloodAbove: 40,
          housesFloodBelow: 120,
          housesPartial: 25,
          housesTotal: 200,
        },
        {
          name: '埼玉県',
          deaths: 0,
          deathsRelated: null,
          missing: 0,
          injuredSerious: 0,
          injuredMinor: 3,
          injuredTotal: 3,
          humanTotal: 3,
          housesDestroyed: 0,
          housesHalfDestroyed: 4,
          housesFloodAbove: 15,
          housesFloodBelow: 60,
          housesPartial: 9,
          housesTotal: 88,
        },
      ],
      total: {
        name: '合計',
        deaths: 1,
        deathsRelated: null,
        missing: 0,
        injuredSerious: 2,
        injuredMinor: 8,
        injuredTotal: 10,
        humanTotal: 11,
        housesDestroyed: 3,
        housesHalfDestroyed: 16,
        housesFloodAbove: 55,
        housesFloodBelow: 180,
        housesPartial: 34,
        housesTotal: 288,
      },
    },
    evacuation: {
      note: null,
      prefectures: [
        {
          name: '群馬県',
          emergencyMunicipalities: null,
          emergencyHouseholds: null,
          emergencyPersons: null,
          instructionMunicipalities: 2,
          instructionHouseholds: 150,
          instructionPersons: 320,
        },
      ],
      total: {
        name: '合計',
        emergencyMunicipalities: null,
        emergencyHouseholds: null,
        emergencyPersons: null,
        instructionMunicipalities: 2,
        instructionHouseholds: 150,
        instructionPersons: 320,
      },
    },
    hq: [
      {
        prefecture: '群馬県',
        body: '災害対策本部',
        established: {
          text: '9月1日 12時00分',
          atIso: '2099-09-01T12:00:00+09:00',
        },
        abolished: null,
      },
    ],
    time: '2099-09-03T10:00:00+09:00',
    sourceUrl: 'https://www.fdma.go.jp/disaster/info/',
  };
}

// 🚢 海上警報のサンプル（架空の地方海上警報）。海域名・官署名は
// 実在の名称を使い、日時は架空にする
export function sampleMarineWarningEvent(): MarineWarningEvent {
  return {
    ...base,
    kind: 'marine-warning',
    key: 'sample:marine-warning:nagasaki',
    category: 'local',
    office: '長崎地方気象台',
    title: '長崎海上気象',
    areas: ['長崎西海上', '済州島西海上'],
    warnings: [
      {name: '海上風警報', code: '20', areas: ['長崎西海上']},
      {name: '海上濃霧警報', code: '11', areas: ['済州島西海上', '長崎西海上']},
    ],
    reportDatetime: '2099-01-01T05:35:00+09:00',
    time: '2099-01-01T05:35:00+09:00',
    validUntil: '2099-01-02T03:00:00+09:00',
    headline:
      '海上風警報（長崎西海上）、海上濃霧警報（済州島西海上、長崎西海上）',
    text: '',
  };
}

// 🚢 海上予報のサンプル（架空の地方海上予報）。海上警報の
// サンプルと同じ海域・警報で揃える
export function sampleMarineForecastEvent(): MarineForecastEvent {
  return {
    ...base,
    kind: 'marine-forecast',
    key: 'sample:marine-forecast:nagasaki',
    office: '長崎地方気象台',
    title: '長崎海上気象',
    areas: ['済州島西海上', '長崎西海上', '女島南西海上', '九州西方海上'],
    warnings: [
      {name: '海上濃霧警報', code: '11', areas: ['済州島西海上']},
      {name: '海上風警報', code: '20', areas: ['長崎西海上']},
    ],
    reportDatetime: '2099-01-01T07:00:00+09:00',
    time: '2099-01-01T07:00:00+09:00',
    targetDateTime: '2099-01-01T07:00:00+09:00',
    validUntil: null,
    headline: '長崎海上気象',
    text: '長崎西海上では、1日夜遅くまで濃霧による視程障害に注意してください。',
  };
}

// 🔭 長期見通しのサンプル（架空の全般1か月予報）。官署名・
// 区域名は実在の名称を使い、日時は架空にする
export function sampleOutlookEvent(): OutlookEvent {
  return {
    ...base,
    kind: 'outlook',
    key: 'sample:outlook:seasonal',
    category: 'seasonal',
    office: '気象庁本庁',
    title: '全般1か月予報',
    areas: ['全国', '北日本', '東日本', '西日本', '沖縄・奄美'],
    reportDatetime: '2099-01-01T14:30:00+09:00',
    time: '2099-01-01T14:30:00+09:00',
    targetDateTime: '2099-01-03T00:00:00+09:00',
    validUntil: null,
    headline: '期間の前半は、気温がかなり高くなる見込みです。',
    text: '平均気温は、北日本で平年並または高い確率ともに40％、東・西日本で高い確率70％、沖縄・奄美で高い確率60％です。',
  };
}

// 🌊 潮位観測情報のサンプル（函館。観測点・基準潮位・座標は
// ハブの実フィクスチャ（函館の観測値）と同値で、
// 潮位と日時は架空にする。警報級の基準（130cm）を超過した形）
export function sampleTideEvent(): TideEvent {
  return {
    ...base,
    kind: 'tide',
    key: 'sample:tide:102331',
    stationCode: '102331',
    stationName: '函館',
    operatorType: 'jma',
    operatorName: '気象庁',
    address: '北海道 函館市 海岸町',
    lat: 41.78167,
    lon: 140.72472,
    cityCode: '0120200',
    cityName: '函館市',
    warningAreaCode: '01701200',
    standardLevel4Cm: 130,
    standardLevel5Cm: 180,
    standardState: 'above-level4',
    observedAt: '2099-01-01T07:00:00+09:00',
    levelCm: 145,
    astroCm: 83,
    departureCm: 62,
    maxLevelCm: 145,
    maxDepartureCm: 62,
    time: '2099-01-01T07:00:00+09:00',
    sourceUrl:
      'https://www.jma.go.jp/bosai/tidelevel/data/tide/tide_obs_20990101_102331.json',
  };
}

// 🚗 交通量異常のサンプル（観測点 3310920。観測点コード・
// 座標・平常交通量はハブの実フィクスチャ（ハブ側で実測した
// 観測点）と同値で、観測交通量と
// 日時は架空にする。平常比0.4以下が3スロット継続した形）
export function sampleTrafficAnomalyEvent(): TrafficAnomalyEvent {
  return {
    ...base,
    kind: 'traffic-anomaly',
    key: 'sample:traffic-anomaly:3310920:up',
    pointId: '3310920',
    direction: 'up',
    roadName: null,
    municipality: null,
    lat: 35.74888073,
    lon: 139.6969986,
    layer: 'counter',
    roadType: '3',
    observedVolume: 16,
    typicalVolume: 77.5,
    ratio: 0.206,
    baselineSamples: 25,
    baselineDays: 3,
    streakStartAt: '2099-01-01T07:00:00+09:00',
    streakSlots: 3,
    observedAt: '2099-01-01T07:10:00+09:00',
    released: false,
    time: '2099-01-01T07:10:00+09:00',
    sourceUrl:
      'https://api.jartic-open-traffic.org/geoserver?service=WFS&version=2.0.0&request=GetFeature&typeNames=t_travospublic_measure_5m&srsName=EPSG%3A4326&outputFormat=application%2Fjson&exceptions=application%2Fjson&cql_filter=%E9%81%93%E8%B7%AF%E7%A8%AE%E5%88%A5%3D%273%27+AND+%E6%99%82%E9%96%93%E3%82%B3%E3%83%BC%E3%83%89%3D209901010710+AND+%E5%B8%B8%E6%99%82%E8%A6%B3%E6%B8%AC%E7%82%B9%E3%82%B3%E3%83%BC%E3%83%89%3D3310920',
  };
}

export function sampleTornadoEvent(): TornadoEvent {
  return {
    ...base,
    kind: 'tornado',
    key: 'sample:tornado',
    office: '前橋地方気象台',
    areas: ['群馬県南部'],
    reportDatetime: '2099-01-01T10:00:00+09:00',
    time: '2099/01/01 10:00:00',
    validUntil: '2099/01/01 11:00:00',
    headline: '竜巻注意情報が発表されました',
    text: '群馬県南部では、竜巻などの激しい突風が発生しやすい気象状況になっています。空の様子に注意してください。',
    witnessed: true,
  };
}

export function sampleRecordRainEvent(): RecordRainEvent {
  return {
    ...base,
    kind: 'record-rain',
    key: 'sample:record-rain',
    office: '前橋地方気象台',
    areas: ['群馬県'],
    station: '前橋',
    rainfallMm: 112,
    rainfallLabel: '112ミリ',
    rainfallType: 'analysis',
    reportDatetime: '2099-01-01T10:00:00+09:00',
    time: '2099/01/01 10:00:00',
    headline: '記録的短時間大雨情報が発表されました',
    text: '群馬県では、10時までの1時間に約112ミリの猛烈な雨が降りました。土砂災害や河川の増水に警戒してください。',
  };
}

export function sampleLinearRainEvent(): LinearRainEvent {
  return {
    ...base,
    kind: 'linear-rain',
    key: 'sample:linear-rain',
    office: '気象庁',
    title: '顕著な大雨に関する情報',
    areas: ['群馬県'],
    reportDatetime: '2099-01-01T10:00:00+09:00',
    time: '2099/01/01 10:00:00',
    headline: '線状降水帯が発生しています',
    text: '群馬県では、線状降水帯による非常に激しい雨が同じ場所で降り続いています。土砂災害や河川の増水に厳重に警戒してください。',
  };
}

export function sampleVolcanoEvent(): VolcanoEvent {
  return {
    ...base,
    kind: 'volcano',
    key: 'sample:volcano',
    volcanoName: '浅間山',
    category: '噴火警報',
    level: 2,
    levelName: '火口周辺規制',
    areas: ['嬬恋村', '軽井沢町'],
    reportDatetime: '2099-01-01T10:00:00+09:00',
    time: '2099/01/01 10:00:00',
    title: '火口周辺警報',
    headline: '噴火警報が発表されました',
    text: '浅間山では、火口から概ね2kmの範囲では、噴火に伴う大きな噴石に警戒してください。',
    lat: 36.41,
    lon: 138.52,
  };
}

export function sampleRiverEvent(): RiverEvent {
  return {
    ...base,
    kind: 'river',
    key: 'sample:river',
    metric: 'level',
    stationCode: '1',
    stationName: '八斗島',
    riverName: '利根川',
    systemName: '利根川水系',
    value: 3.2,
    rain10m: null,
    observedAt: '2099/01/01 10:00',
    time: '2099/01/01 10:10:00',
    levelState: '氾濫注意水位',
    stateSeverity: 2,
    thresholds: {
      standby: 2.0,
      caution: 3.0,
      refuge: 4.2,
      danger: 5.0,
      flood: 5.8,
    },
  };
}

export function sampleDamEvent(): DamEvent {
  return {
    ...base,
    kind: 'dam',
    key: 'sample:dam',
    damCode: '1',
    name: '下久保ダム',
    riverName: '神流川',
    systemName: '利根川水系',
    storageLevel: 100.5,
    storageRate: 82.1,
    inflow: 12.3,
    outflow: 45.6,
    discharging: true,
    observedAt: '2099/01/01 10:00',
    time: '2099/01/01 10:10:00',
  };
}

export function sampleHeatEvent(): HeatEvent {
  return {
    ...base,
    kind: 'heat',
    key: 'sample:heat',
    areaCode: '100000',
    areaName: '群馬県',
    prefName: '群馬県',
    level: 1,
    levelName: '熱中症警戒アラート',
    target1: {date: '2099-01-01', flag: 1},
    target2: {date: '2099-01-02', flag: 0},
    maxWbgt: 31.2,
    maxWbgtStation: '前橋',
    stations: [
      {name: '前橋', wbgt: 31.2},
      {name: '館林', wbgt: 30.8},
      {name: '伊勢崎', wbgt: 30.1},
    ],
    reportDatetime: '2099-01-01T05:00:00+09:00',
    time: '2099/01/01 05:00:00',
    released: false,
  };
}

export function sampleEvacuationEvent(): EvacuationEvent {
  return {
    ...base,
    kind: 'evacuation',
    key: 'sample:evacuation',
    prefCode: '10',
    prefName: '群馬県',
    cityCode: '10201',
    cityName: '前橋市',
    status: 'issued',
    maxLevel: 4,
    headline: '大雨に伴う土砂災害',
    announcedAt: '2099/01/01 10:30',
    time: '2099/01/01 10:30',
    districts: [
      {
        name: '富士見地区',
        category: '避難指示',
        level: 4,
        status: 'issued',
        issuedAt: '2099/01/01 10:30',
        households: 963,
        people: 1849,
      },
      {
        name: '大胡地区',
        category: '高齢者等避難',
        level: 3,
        status: 'issued',
        issuedAt: '2099/01/01 09:45',
        households: 412,
        people: 890,
      },
    ],
    totalHouseholds: 1375,
    totalPeople: 2739,
    official: true,
    sourceUrl: 'https://example.com/evacuation',
  };
}

export function sampleQuakeAdvisoryEvent(): QuakeAdvisoryEvent {
  return {
    ...base,
    kind: 'quake-advisory',
    key: 'sample:quake-advisory',
    category: 'nankai-temporary',
    keyword: '巨大地震警戒',
    office: '気象庁',
    title: '南海トラフ地震臨時情報（巨大地震警戒）',
    headline: '南海トラフ地震臨時情報（巨大地震警戒）が発表されました',
    text: '南海トラフ沿いで大規模地震が発生しました。今後の政府や自治体などからの呼びかけに応じた行動をとってください。',
    reportDatetime: '2099-01-01T10:00:00+09:00',
    time: '2099-01-01T10:00:00+09:00',
  };
}

export function sampleWeatherInfoEvent(): WeatherInfoEvent {
  return {
    ...base,
    kind: 'weather-info',
    key: 'sample:weather-info',
    office: '前橋地方気象台',
    title: '大雨に関する気象情報',
    category: '大雨',
    areas: ['群馬県'],
    reportDatetime: '2099-01-01T10:00:00+09:00',
    time: '2099-01-01T10:00:00+09:00',
    headline: '大雨に関する気象情報が発表されました',
    text: '群馬県では、1日夜遅くにかけて、雷を伴った非常に激しい雨が降り、大雨となるおそれがあります。土砂災害、低い土地の浸水、河川の増水や氾濫に警戒してください。',
  };
}

export function samplePowerOutageEvent(): PowerOutageEvent {
  return {
    ...base,
    kind: 'power-outage',
    key: 'sample:power-outage',
    utilityId: 'tepco-pg',
    utilityName: '東京電力パワーグリッド',
    prefCode: '10',
    prefName: '群馬県',
    status: 'ongoing',
    municipalities: [
      {
        name: '高崎市',
        households: 1200,
        householdsLabel: '約1,200軒',
        lessThan: false,
        districts: [
          {
            name: '倉渕町',
            households: 300,
            householdsLabel: '約300軒',
            lessThan: false,
          },
        ],
      },
      {
        name: '前橋市',
        households: 300,
        householdsLabel: '約300軒',
        lessThan: false,
      },
    ],
    totalHouseholds: 1500,
    totalHouseholdsLabel: '約1,500軒',
    reportedAt: '2099-01-01T10:00:00+09:00',
    time: '2099-01-01T10:00:00+09:00',
    sourceUrl: 'https://teideninfo.tepco.co.jp/',
    transition: 'occurred',
  };
}

export function sampleTelecomOutageEvent(): TelecomOutageEvent {
  return {
    ...base,
    kind: 'telecom-outage',
    key: 'sample:telecom-outage',
    carrier: 'rakuten',
    carrierName: '楽天モバイル',
    status: 'degraded',
    areas: [
      {name: '東京都の一部'},
      {name: '神奈川県の一部'},
      {name: '群馬県の一部'},
    ],
    startedAt: '2099-01-01T09:30:00+09:00',
    endedAt: null,
    detail:
      '一部のエリアで通信サービスがご利用しづらい状況が発生しています。復旧に向けて対応中です。',
    reportedAt: '2099-01-01T10:05:00+09:00',
    time: '2099-01-01T09:30:00+09:00',
    sourceUrl: 'https://network.mobile.rakuten.co.jp/information/failure/',
  };
}

// 📶 通信障害の復旧側サンプル。発生側と対で出し、状態で
// 見た目（タイトル・色）が変わることを1回で確認できるようにする
export function sampleTelecomOutageRecoveredEvent(): TelecomOutageEvent {
  return {
    ...sampleTelecomOutageEvent(),
    key: 'sample:telecom-outage:recovered',
    status: 'recovered',
    endedAt: '2099-01-01T11:45:00+09:00',
    detail:
      '通信サービスは復旧しました。ご利用のお客さまにはご迷惑をおかけしました。',
    reportedAt: '2099-01-01T11:50:00+09:00',
  };
}

export function sampleRoadClosureEvent(): RoadClosureEvent {
  return {
    ...base,
    kind: 'road-closure',
    key: 'sample:road-closure',
    provider: 'mlit',
    administrator: '国土交通省',
    roadName: '国道17号',
    routeCode: null,
    direction: null,
    section: '高崎市～前橋市',
    sectionStart: '高崎市',
    sectionEnd: '前橋市',
    category: 'accident',
    causeText: '交通事故',
    status: 'active',
    startedAt: '2099-01-01T09:00:00+09:00',
    liftPlannedAt: null,
    announcedAt: null,
    prefecture: '群馬県',
    roadClass: 'national',
    winter: false,
    lengthKm: 2.5,
    note: null,
    title: '国道17号 高崎市～前橋市 通行止（交通事故）',
    time: '2099-01-01T09:00:00+09:00',
    sourceUrl: 'https://www.road-info-prvs.mlit.go.jp/roadinfo/pc/',
  };
}

// 🛣️ 道路規制の解除側サンプル。開始側と対で出し、状態で
// 見た目（タイトル・色）が変わることを1回で確認できるようにする
export function sampleRoadClosureLiftedEvent(): RoadClosureEvent {
  return {
    ...sampleRoadClosureEvent(),
    key: 'sample:road-closure:lifted',
    status: 'lifted',
  };
}

// 📌 種別ごとの代表サンプル1件
export function sampleEventForKind(kind: EventKind): NotifiableEvent {
  switch (kind) {
    case 'quake':
      return sampleQuakeEvent();
    case 'eew':
      return sampleEewEvent();
    case 'tsunami':
      return sampleTsunamiEvent();
    case 'warning':
      return sampleWarningEvent();
    case 'typhoon':
      return sampleTyphoonEvent();
    case 'flood':
      return sampleFloodEvent();
    case 'sediment':
      return sampleSedimentEvent();
    case 'tornado':
      return sampleTornadoEvent();
    case 'record-rain':
      return sampleRecordRainEvent();
    case 'linear-rain':
      return sampleLinearRainEvent();
    case 'volcano':
      return sampleVolcanoEvent();
    case 'river':
      return sampleRiverEvent();
    case 'dam':
      return sampleDamEvent();
    case 'heat':
      return sampleHeatEvent();
    case 'evacuation':
      return sampleEvacuationEvent();
    case 'quake-advisory':
      return sampleQuakeAdvisoryEvent();
    case 'weather-info':
      return sampleWeatherInfoEvent();
    case 'power-outage':
      return samplePowerOutageEvent();
    case 'telecom-outage':
      return sampleTelecomOutageEvent();
    case 'road-closure':
      return sampleRoadClosureEvent();
    case 'lightning':
      return sampleLightningEvent();
    case 'hazard-risk':
      return sampleHazardRiskEvent();
    case 'fdma-report':
      return sampleFdmaReportEvent();
    case 'marine-warning':
      return sampleMarineWarningEvent();
    case 'marine-forecast':
      return sampleMarineForecastEvent();
    case 'outlook':
      return sampleOutlookEvent();
    case 'tide':
      return sampleTideEvent();
    case 'traffic-anomaly':
      return sampleTrafficAnomalyEvent();
  }
}

// 📌 種別指定で投稿するサンプルの列。通信障害だけは発生側
// （degraded）に続けて復旧側も出す
export function sampleEventsForKind(kind: EventKind): NotifiableEvent[] {
  if (kind === 'telecom-outage') {
    return [sampleTelecomOutageEvent(), sampleTelecomOutageRecoveredEvent()];
  }
  if (kind === 'road-closure') {
    return [sampleRoadClosureEvent(), sampleRoadClosureLiftedEvent()];
  }
  return [sampleEventForKind(kind)];
}

// 📌 kind オプション（全28種別のいずれか / all）から投稿する
// サンプルイベントの列を返す。「すべて」は種別の定義順
// （EVENT_KINDS）に全種別分を並べる（通信障害は復旧側を、道路規制
// 情報は解除側を加えた2件になるため、合計は30件）
export function sampleEvents(
  kind: string | null | undefined,
): NotifiableEvent[] {
  if (kind && (EVENT_KINDS as readonly string[]).includes(kind)) {
    return sampleEventsForKind(kind as EventKind);
  }
  return EVENT_KINDS.flatMap(k => sampleEventsForKind(k));
}

// ------------------------------------------
// ⚠️ テスト表記の適用
// ------------------------------------------
// ⚠️ 通常の通知 Embed にテスト表記を適用する。
// タイトルに接頭辞、本文の先頭に注意文、フッター末尾に
// 「｜テスト用サンプル」を付ける（既存の本文・出典は残す）
export function markAsTest(embed: EmbedBuilder): EmbedBuilder {
  const title = embed.data.title ?? '';
  if (!title.startsWith(TEST_TITLE_PREFIX))
    embed.setTitle(`${TEST_TITLE_PREFIX}${title}`);
  const description = embed.data.description ?? '';
  if (!description.startsWith(TEST_NOTICE)) {
    embed.setDescription(
      description ? `${TEST_NOTICE}\n\n${description}` : TEST_NOTICE,
    );
  }
  const footer = embed.data.footer?.text ?? '';
  if (!footer.endsWith(TEST_FOOTER_SUFFIX)) {
    embed.setFooter({
      text: footer ? `${footer}${TEST_FOOTER_SUFFIX}` : 'テスト用サンプル',
    });
  }
  return embed;
}

// 📌 サンプルイベントからテスト通知用の Embed を作る
export function buildTestEmbed(event: NotifiableEvent): EmbedBuilder {
  return markAsTest(buildNotificationEmbed(event));
}
