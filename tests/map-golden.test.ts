// ==========================================
// 🖼️ レポート地図のゴールデンイメージ回帰テスト
// ==========================================
// 📌 地図の欠陥（野付湾の陸地残片・警報パネルのリスト切り捨て・
// 広い画角での市区町村境界の下敷き欠落）は、単体テストを
// 通過したまま目視で初めて見つかりうる。「描画結果の見た目」
// そのものを固定するため、固定イベント＋固定マスターで実ビルダー
// を描画し、コミット済みの参照 PNG（tests/golden/）とピクセル
// 比較するゴールデン回帰を置く。
//
// 📌 進め方・許容差の根拠・フィクスチャの出典は
// tests/golden/README.md に集約してある。ゴールデンの再生成は
// UPDATE_GOLDENS=1 を付けたときにだけ行い、失敗時の自動更新は
// しない（意図した描画変更かどうかを人が判断するため）。
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {skipWithoutMapAssets} from './helpers/assets.js';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {buildEewMapPng} from '../src/render/maps/eew-map.js';
import {buildPrefStationIndex} from '../src/render/maps/eew-area-coords.js';
import {buildWarningMapPng} from '../src/render/maps/warning-map.js';
import {buildQuakeMapPng} from '../src/render/maps/quake-map.js';
import {buildStationCoordIndex} from '../src/domain/master.js';
import {buildTsunamiMapPng} from '../src/render/maps/tsunami-map.js';
import {buildTyphoonMapPng} from '../src/render/maps/typhoon-map.js';
import {buildRiverMapPng} from '../src/render/maps/river-map.js';
import {buildForecastTablePng} from '../src/render/maps/forecast-table.js';
import {buildVolcanoMapPng} from '../src/render/maps/volcano-map.js';
import {
  buildHeatMapPng,
  type AmedasMaster,
} from '../src/render/maps/heat-map.js';
import {buildHazardRiskMapPng} from '../src/render/maps/hazard-risk-map.js';
import {
  buildMarineForecastMapPng,
  buildMarineWarningMapPng,
} from '../src/render/maps/marine-map.js';
import {buildTrafficAnomalyMapPng} from '../src/render/maps/traffic-anomaly-map.js';
import {
  marineAreaRegions,
  type MarineAreasMaster,
} from '../src/render/maps/marine-areas.js';
import type {MunicipalitiesMaster} from '../src/render/maps/municipalities.js';
import {
  findCapital,
  parseJmaForecast,
  parseModelResponse,
  type CapitalForecast,
} from '../src/domain/forecast.js';
import type {RegionPolygons} from '../src/render/maps/region-fill.js';
import type {MunicipalityPolygonsMaster} from '../src/render/maps/municipality-polygons.js';
import type {
  CoastlineMaster,
  TsunamiZonesMaster,
} from '../src/render/maps/tsunami-zones.js';
import type {RiversMaster} from '../src/render/maps/flood-map.js';
import type {VolcanoesMaster} from '../src/render/maps/volcano-map.js';
import type {
  EewEvent,
  HazardRiskEvent,
  HeatEvent,
  MarineForecastEvent,
  MarineWarningEvent,
  QuakeEvent,
  RiverEvent,
  TsunamiEvent,
  TyphoonEvent,
  VolcanoEvent,
  WarningEvent,
  TrafficAnomalyEvent,
} from '../src/domain/types.js';

// ------------------------------------------
// ⚙️ 比較の許容差
// ------------------------------------------
// 📐 1画素の「相違」は RGBA 各チャンネルの絶対差の最大値が
// この値を超えた場合に数える。文字・線のアンチエイリアスは
// 描画環境（Skia のビルドや CPU の SIMD 経路）で端の画素が
// 僅かに揺れうるため、平坦な塗りの差（陸と海では R で約77）
// と分離できる 32 を置く。
const CHANNEL_TOLERANCE = 32;
// 📐 相違画素の上限比率。同一環境での再描画は実測 0 画素で、
// 過去の欠陥はいずれもこの上限を大きく超える（野付湾の残片
// 約9,100画素・下敷き欠落 約16,700画素・パネルの1行分の
// 文字 約2,700画素。いずれも 1280×720 = 921,600 画素中）。
// 0.1%（= 922 画素）は最小の欠陥（切り捨て）より小さく、
// 環境差の揺れより十分大きい値として置く。
const MAX_DIFF_RATIO = 0.001;

const UPDATE_GOLDENS = process.env.UPDATE_GOLDENS === '1';
const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = join(HERE, '..', '..', 'tests', 'golden');
const FIXTURE_DIR = join(GOLDEN_DIR, 'fixtures');
const FORECAST_FIXTURE_DIR = join(
  HERE,
  '..',
  '..',
  'tests',
  'fixtures',
  'forecast',
);
const jload = (dir: string, name: string): unknown =>
  JSON.parse(readFileSync(join(dir, name), 'utf8'));

// ------------------------------------------
// 🗃️ 固定マスター（実データの抜粋）
// ------------------------------------------
// 📌 ハブが配布するマスターの実物からの抜粋。抽出方法は
// tests/golden/extract-fixtures.mjs、出典は README.md。
const hokkaido = jload(FIXTURE_DIR, 'hokkaido-stations.json') as {
  stations: {addr: string; lat: number; lon: number}[];
  stationPrefs: Record<string, string>;
};
const hkIndex = buildPrefStationIndex(hokkaido.stations, hokkaido.stationPrefs);
const kumamotoStations = jload(FIXTURE_DIR, 'kumamoto-stations.json') as {
  stations: {addr: string; lat: number; lon: number}[];
  stationPrefs: Record<string, string>;
};
const regions = jload(FIXTURE_DIR, 'regions-excerpt.json') as RegionPolygons;
const munis = (
  jload(
    FIXTURE_DIR,
    'municipalities-excerpt.json',
  ) as MunicipalityPolygonsMaster
).municipalities;
const tsunamiZones = (
  jload(FIXTURE_DIR, 'tsunami-zones-excerpt.json') as TsunamiZonesMaster
).zones;
const tsunamiCoast = (
  jload(FIXTURE_DIR, 'tsunami-coastline-excerpt.json') as CoastlineMaster
).zones;
const rivers = jload(FIXTURE_DIR, 'rivers-tamagawa.json') as RiversMaster;
const hazardMunicipalities = (
  jload(FIXTURE_DIR, 'municipalities-kumamoto.json') as MunicipalitiesMaster
).municipalities;
const hazardPolygons = (
  jload(
    FIXTURE_DIR,
    'municipality-polygons-kumamoto-excerpt.json',
  ) as MunicipalityPolygonsMaster
).municipalities;
// 🚗 交通量異常の観測点（板橋区内）の所在地逆引き用の市区町村
// ポリゴン抜粋（実マスター municipality-polygons から板橋区と
// 隣接区を切り出したもの）
const trafficPolygons = (
  jload(
    FIXTURE_DIR,
    'municipality-polygons-itabashi-excerpt.json',
  ) as MunicipalityPolygonsMaster
).municipalities;
// 🌊 海上警報・海上予報の実電文（2026-12-03 気象庁 XML、
// VPZU51 長崎海上予報・VPZU53 長崎海上警報。変換器の
// フィクスチャから生成）と、海上マスタの長崎周辺抜粋
const marineWarningNagasaki = {
  source: 'jma-xml',
  sources: ['jma-xml'],
  receivedAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
  ...(jload(FIXTURE_DIR, 'marine-warning-nagasaki-20261203.json') as object),
} as MarineWarningEvent;
const marineForecastNagasaki = {
  source: 'jma-xml',
  sources: ['jma-xml'],
  receivedAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
  ...(jload(FIXTURE_DIR, 'marine-forecast-nagasaki-20261203.json') as object),
} as MarineForecastEvent;
const marineRegions = marineAreaRegions(
  jload(FIXTURE_DIR, 'marine-areas-nagasaki.json') as MarineAreasMaster,
);
assert.ok(marineRegions);
// 🚗 交通量異常の実測シナリオ（2026-12-03、観測点 3310920。
// ハブ側で実測した観測点の素性と、ハブの変換テスト
// が固定する発火シナリオの第3スロットの値）
const trafficAnomalyPoint = {
  source: 'xroad',
  sources: ['xroad'],
  receivedAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
  ...(jload(
    FIXTURE_DIR,
    'traffic-anomaly-point3310920-20261203.json',
  ) as object),
} as TrafficAnomalyEvent;

// ------------------------------------------
// 🎯 固定イベント群
// ------------------------------------------
// 📌 いずれも実イベント（実イベントまたは既存スイートが実
// イベントの再現として固定しているもの）だけを使う。各ケース
// の出典と守る欠陥は README.md のケース表に書いてある。

// 🗾 2026-12-07 14:57 根室地方中部 M4.3 の EEW（予報）第7報
// （最終報）。ハブ保持イベント eew-id:20261207145721 の震源・
// 最大震度・報番号は実イベントどおり。細分区域の
// マーカー点は実運用でも導出できない（地域名のキーワードが
// 観測点名に一致しない）ため、実運用と同じく震源＋区域塗りの
// 描画になる。画角も実運用と一致する（ズーム11）。
const eewNotsuke = {
  source: 'p2p',
  sources: ['p2p'],
  receivedAt: '2026-12-07T05:58:04.000Z',
  updatedAt: '2026-12-07T05:58:04.000Z',
  kind: 'eew',
  key: 'eew-id:20261207145721',
  baseKey: 'eew-id:20261207145721',
  time: '2026/12/07 14:58:04',
  originTime: '2026/12/07 14:57:21',
  cancel: false,
  isWarn: false,
  isFinal: true,
  serial: 7,
  eventId: '20261207145721',
  isAssumption: false,
  hypocenter: '根室地方中部',
  estScale: 30,
  estMagnitude: 4.3,
  prefs: ['北海道'],
  lat: 43.4,
  lon: 145.2,
  depthKm: 100,
  areaArrivals: [],
  areaScales: [
    {pref: '北海道', name: '根室地方中部', scale: 30, scaleTo: null},
  ],
} as unknown as EewEvent;

// ⚠️ 警報・注意報（tests/warning-map.test.ts の実イベント固定と
// 同じ値）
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

// ⚠️ 2026-12-07 15:43 日高地方の警報・注意報（実イベント
// warning:015000:015020。パネル切り捨てと下敷き欠落の当該図）
const warningHidaka = warningEvent({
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

// 📍 群馬県の実在観測点（tests/state-tracker-maps.test.ts と同じ実地点列）
const GUNMA_STATIONS = [
  {addr: '前橋市大手町', lat: 36.39, lon: 139.06},
  {addr: '前橋市堀越町', lat: 36.42, lon: 139.1},
  {addr: '高崎市高松町', lat: 36.32, lon: 139.0},
  {addr: '桐生市元宿町', lat: 36.41, lon: 139.33},
  {addr: '沼田市下久屋町', lat: 36.63, lon: 139.18},
  {addr: '藤岡市中栗須', lat: 36.26, lon: 139.07},
  {addr: '渋川市北橘町', lat: 36.55, lon: 139.03},
  {addr: '富岡市七日市', lat: 36.26, lon: 138.89},
];

// 🌋 群馬県南部の地震（tests/state-tracker-maps.test.ts の描画固定と同じ
// イベント形。区域塗りは実マスターの群馬県南部・北部で描く）
const quakeGunma = {
  source: 'sample',
  sources: ['sample'],
  receivedAt: '2026-11-27T01:00:00.000Z',
  updatedAt: '2026-11-27T01:00:00.000Z',
  kind: 'quake',
  key: 'q',
  telegramId: 't',
  time: '2026/11/27 10:00:00',
  announcedTime: '2026/11/27 10:02:00',
  originTime: null,
  hypocenter: '群馬県南部',
  magnitude: 4.0,
  depthKm: 40,
  // 📌 最大震度は全観測点（震度5強=50）と一致させる。
  // maxScale=40 のような食い違う組合せ（実電文では最大震度が
  // 観測点の最大を下回ることはない）は、パネルだけが震度4に
  // 見える不整合になる
  maxScale: 50,
  tsunamiKind: 'None',
  tsunamiText: null,
  foreign: false,
  issueType: 'ScalePromptReport',
  issueCorrect: '',
  lat: 36.3,
  lon: 139.0,
  topPoint: null,
  topPointIsArea: false,
  prefScales: [{pref: '群馬県', scale: 50}],
  points: GUNMA_STATIONS.map(s => ({name: s.addr, pref: '群馬県', scale: 50})),
} as unknown as QuakeEvent;

// 🌏 2026-11-30 09:09 台湾・宜蘭の地震（tests/foreign-quake
// .test.ts の実イベントと同形。観測点は実座標つき）
const quakeTaiwan = {
  source: 'cwa',
  sources: ['cwa'],
  receivedAt: '2026-11-30T00:12:00.000Z',
  updatedAt: '2026-11-30T00:12:00.000Z',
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
  points: [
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
  ],
} as unknown as QuakeEvent;

// 🗾 2026-12-09 18:10 熊本県天草・芦北地方 M2.6（ハブの保持
// イベント quake:mxfwv8ex-1u547a990d そのもの。震度1の観測点2
// （芦北町芦北・芦北町田浦町）と区域1（熊本県天草・芦北）の
// 混在で、震度別ストリップは単一階級・混在単位になる。区域点
// は座標を持たないため実運用と同じく未解決1件の注記が出る）
const quakeKumamoto = {
  source: 'p2p',
  sources: ['dmdss', 'p2p'],
  receivedAt: '2026-12-09T09:13:44.757Z',
  updatedAt: '2026-12-09T09:14:14.485Z',
  kind: 'quake',
  key: '551:2026/12/09 18:10:00|@32.4,130.5',
  telegramId: '20261209181054',
  time: '2026/12/09 18:10:00',
  announcedTime: '2026/12/09 18:13:44',
  originTime: '2026/12/09 18:10:00',
  hypocenter: '熊本県天草・芦北地方',
  magnitude: 2.6,
  depthKm: 10,
  maxScale: 10,
  tsunamiKind: 'None',
  tsunamiText: null,
  foreign: false,
  issueType: 'DetailScale',
  issueCorrect: 'None',
  lat: 32.4,
  lon: 130.5,
  topPoint: '芦北町芦北',
  topPointIsArea: false,
  prefScales: [{pref: '熊本県', scale: 10}],
  points: [
    {pref: '熊本県', name: '芦北町芦北', scale: 10, isArea: false},
    {pref: '熊本県', name: '芦北町田浦町', scale: 10, isArea: false},
    {pref: '熊本県', name: '熊本県天草・芦北', scale: 10, isArea: true},
  ],
} as unknown as QuakeEvent;

// 🗾 熊本＋宮古島の EEW（tests/state-tracker-maps.test.ts の差し込み図
// シナリオ。地域点は観測点群の重心に最も近い実在観測点で導出
// する。天草・芦北の重心は八代海に出るため、重心そのままだと
// マーカーが海上になる）
const KUMAMOTO_STATIONS = [
  {addr: '天草市本渡町', lat: 32.46, lon: 130.19},
  {addr: '天草市牛深町', lat: 32.19, lon: 130.03},
  {addr: '上天草市大矢野町', lat: 32.59, lon: 130.43},
  {addr: '芦北町芦北', lat: 32.3, lon: 130.49},
  {addr: '水俣市初野', lat: 32.21, lon: 130.41},
  {addr: '熊本市中央区', lat: 32.8, lon: 130.71},
  {addr: '宮古島市平良', lat: 24.8, lon: 125.3},
];
const KUMAMOTO_PREFS: Record<string, string> = {
  ...Object.fromEntries(
    KUMAMOTO_STATIONS.slice(0, 6).map(s => [s.addr, '熊本県']),
  ),
  宮古島市平良: '沖縄県',
};
const eewKumamoto = {
  source: 'sample',
  sources: ['sample'],
  receivedAt: '2026-11-29T08:51:14.000Z',
  updatedAt: '2026-11-29T08:51:14.000Z',
  kind: 'eew',
  key: 'eew-1',
  baseKey: 'eew-1',
  time: '2026/11/29 17:51:14',
  originTime: '2026/11/29 17:51:00',
  cancel: false,
  isWarn: false,
  isFinal: false,
  serial: 1,
  eventId: null,
  isAssumption: false,
  hypocenter: '熊本県天草・芦北地方',
  estScale: 30,
  estMagnitude: 3.0,
  prefs: [],
  lat: 32.3,
  lon: 130.5,
  depthKm: 10,
  areaArrivals: [],
  areaScales: [
    {pref: '熊本県', name: '熊本県天草・芦北', scale: 30, scaleTo: 99},
    {pref: '沖縄県', name: '宮古島・八重山地方', scale: 20, scaleTo: null},
  ],
} as unknown as EewEvent;

// 🌊 2026-11-28 三陸沖の津波（tests/gauges-maps.test.ts の
// イベント形＋大船渡の観測。予報区と海岸線は実マスター抜粋）
const tsunamiSanriku = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
  kind: 'tsunami',
  key: 'ts',
  time: '2026/11/28 07:35:00',
  cancelled: false,
  grade: 'Warning',
  areas: [
    {
      name: '岩手県沿岸',
      grade: 'Warning',
      maxHeightLabel: '3m',
      maxHeightValue: 3,
      arrivalLabel: null,
      firstHeightCondition: null,
    },
    {
      name: '宮城県沿岸',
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
      observedAt: '2026/11/28 08:10:00',
      height: 0.5,
      heightLabel: '0.5m',
      offshore: false,
    },
  ],
} as unknown as TsunamiEvent;

// 🌀 台風第10号の進路予報つきイベント（tests/water-typhoon-maps
// .test.ts の typhoonForecastEvent と同じ値）
function typhoonEvent(patch: Partial<TyphoonEvent> = {}): TyphoonEvent {
  return {
    source: 'jma-xml',
    sources: ['jma-xml'],
    receivedAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    kind: 'typhoon',
    key: 'typhoon:10',
    number: '10',
    name: '台風第10号',
    englishName: 'SANBA',
    lat: 20.5,
    lon: 130.0,
    pressureHpa: 985,
    maxWindMs: 35,
    lines: ['・台風第10号'],
    fields: {
      englishName: 'SANBA',
      maxWindSpeed: 35,
      name: '台風第10号',
      position: '北緯20.5度 東経130.0度付近',
      pressure: 985,
      typhoonNumber: '10',
    },
    time: '',
    ...patch,
  } as unknown as TyphoonEvent;
}
const typhoonTrack = typhoonEvent({
  lat: 23.2,
  lon: 126.9,
  forecast: [
    {
      validTime: '2026-09-26T18:00:00+09:00',
      advancedHours: 0,
      lat: 23.2,
      lon: 126.9,
      circleRadiusKm: null,
      pressureHpa: 990,
      maxWindMs: 30,
      stormWarning: [{area: '全域', rangeKm: 55}],
      galeWarning: [
        {area: '南西', rangeKm: 280},
        {area: '北東', rangeKm: 220},
      ],
    },
    {
      validTime: '2026-09-27T06:00:00+09:00',
      advancedHours: 12,
      lat: 24.0,
      lon: 127.3,
      circleRadiusKm: 65,
      pressureHpa: 985,
      maxWindMs: 30,
      stormWarning: [{area: '全域', rangeKm: 120}],
      galeWarning: [],
    },
    {
      validTime: '2026-09-27T18:00:00+09:00',
      advancedHours: 24,
      lat: 25.1,
      lon: 128.2,
      circleRadiusKm: 95,
      pressureHpa: 975,
      maxWindMs: 35,
      stormWarning: [{area: '全域', rangeKm: 165}],
      galeWarning: [],
    },
  ],
});

// 🏞️ 多摩川・調布橋の河川観測（tests/water-typhoon-maps
// .test.ts の実フィクスチャ形。河川線は実マスター抜粋）
const riverTamagawa = {
  source: 'kawabou',
  sources: ['kawabou'],
  receivedAt: '2026-11-30T00:00:00.000Z',
  updatedAt: '2026-11-30T00:00:00.000Z',
  kind: 'river',
  key: 'river:level:2132000400004',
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
  thresholds: {standby: 1, caution: 2, refuge: 3, danger: 4, flood: 5},
} as unknown as RiverEvent;

// 🌤️ 天気予報くらべ表（東京）。2026-12-07 の実取得フィクスチャ
// （tests/fixtures/forecast/）から tests/forecast.test.ts と
// 同じ組み立てをする。取得時刻もフィクスチャ側の固定値。
function fixtureForecast(): CapitalForecast {
  const tokyo = findCapital('東京');
  assert.ok(tokyo);
  const jma = parseJmaForecast(
    jload(FORECAST_FIXTURE_DIR, 'jma-130000.json'),
    '東京',
  );
  assert.ok(jma);
  return {
    capital: tokyo,
    dates: [jma.dates[0], jma.dates[1]],
    fetchedAt: Date.UTC(2026, 11, 7, 4, 52, 0), // JST 2026/12/07 13:52
    jmaReportDatetime: jma.reportDatetime,
    jma: jma.days,
    models: {
      ecmwf_ifs025:
        parseModelResponse(
          jload(FORECAST_FIXTURE_DIR, 'openmeteo-ecmwf_ifs025.json'),
          'ecmwf_ifs025',
        )?.days ?? null,
      gfs_seamless:
        parseModelResponse(
          jload(FORECAST_FIXTURE_DIR, 'openmeteo-gfs_seamless.json'),
          'gfs_seamless',
        )?.days ?? null,
      jma_seamless:
        parseModelResponse(
          jload(FORECAST_FIXTURE_DIR, 'openmeteo-jma_seamless.json'),
          'jma_seamless',
        )?.days ?? null,
    },
  };
}

// 🌋 霧島山（新燃岳）の降灰予報（tests/volcano-map.test.ts の
// 実イベント相当と同じ値。火山マスターは同テストの実在3火山）
const VOLCANOES: VolcanoesMaster['volcanoes'] = [
  {name: '霧島山（新燃岳）', lat: 31.934, lon: 130.763},
  {name: '桜島', lat: 31.593, lon: 130.657},
  {name: '浅間山', lat: 36.406, lon: 138.523},
];
const volcanoKirishima = {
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
} as unknown as VolcanoEvent;

// 🌡️ 熱中症警戒アラート（和歌山県）。tests/weather-maps.test.ts
// の heatEvent と同じイベント・アメダス表を使う。区域ポリゴンは
// 実マスター（eew-polygons）の抜粋を使う（合成の正方形
// ポリゴンでは、画の矩形の塗りはフィクスチャそのものになる）
const HEAT_REGIONS = jload(
  FIXTURE_DIR,
  'heat-regions-excerpt.json',
) as RegionPolygons;
const HEAT_AMEDAS: AmedasMaster = {
  '65036': {kjName: '友ケ島', lat: [34, 16.8], lon: [134, 59.9]},
  '99999': {kjName: '友ケ島', lat: [40, 0], lon: [140, 0]},
  '62046': {kjName: '和歌山', lat: [34, 13.7], lon: [135, 9.9]},
};
const heatWakayama = {
  source: 'jma-xml',
  sources: ['jma-xml'],
  receivedAt: '2026-11-29T00:00:00.000Z',
  updatedAt: '2026-11-29T00:00:00.000Z',
  kind: 'heat',
  key: 'heat:300000:2026-08-15',
  areaCode: '300000',
  areaName: '和歌山県',
  prefName: '和歌山県',
  level: 1,
  levelName: '熱中症警戒アラート',
  target1: {date: '2026/08/15', flag: 0},
  target2: {date: '2026/08/16', flag: 1},
  maxWbgt: 33,
  maxWbgtStation: '友ケ島',
  reportDatetime: '2026-08-15T17:00:00+09:00',
  time: '2026-08-15T17:00:00+09:00',
  released: false,
} as unknown as HeatEvent;

// 🌧️ 2026-12-08 03:20 JST の危険度分布・熊本県（土砂災害で
// 危険度「注意」が17市区町村）。イベントはハブの実フィクスチャ
// （2026-12-07 18:20 UTC の実況フレームの実タイル群）をハブの
// 変換器そのもので集約した下書きそのまま（fixtures/
// hazard-risk-kumamoto-20261208.json。集約値はハブのテストで
// 独立実装と一致確認済み）。封筒フィールドだけをここで付ける
const hazardRiskKumamoto = {
  source: 'jma-risk',
  sources: ['jma-risk'],
  receivedAt: '2026-12-07T18:31:00.000Z',
  updatedAt: '2026-12-07T18:31:00.000Z',
  ...(jload(FIXTURE_DIR, 'hazard-risk-kumamoto-20261208.json') as object),
} as unknown as HazardRiskEvent;

// ------------------------------------------
// 📋 ケース一覧
// ------------------------------------------
interface GoldenCase {
  // 🗂️ ゴールデン PNG のファイル名（拡張子なし）
  id: string;
  // 🛡️ このフレームが守るもの（テスト名に出す）
  guards: string;
  render: () => Promise<Buffer | null>;
}

const CASES: GoldenCase[] = [
  {
    id: 'eew-notsuke-20261207',
    guards: '野付湾の陸地残片（2026-12-07 EEW）と EEW 図の全面',
    render: () => buildEewMapPng(eewNotsuke, hkIndex, {}, regions, munis),
  },
  {
    id: 'warning-hidaka-20261207',
    guards:
      '警報パネルのリスト切り捨てと広角の市区町村境界の下敷き（2026-12-07）',
    render: () => buildWarningMapPng(warningHidaka, regions, null, {}, munis),
  },
  {
    id: 'warning-kamikawa-20260528',
    guards: '警報図の狭い画角（下敷き不要域）の全面',
    render: () => buildWarningMapPng(warningEvent(), regions, null, {}, munis),
  },
  {
    id: 'quake-gunma-20261127',
    guards:
      '国内地震図（観測点＋区域塗り＋概観図）と震度別ストリップ（単一階級・間は0件）の全面',
    render: () =>
      buildQuakeMapPng(
        quakeGunma,
        buildStationCoordIndex(GUNMA_STATIONS),
        {},
        regions,
      ),
  },
  {
    id: 'quake-taiwan-20261130',
    guards:
      '国外地震図（地域下地＋繁体字ラベル）と震度別ストリップ（実フィクスチャで最多の2階級）の全面',
    render: () => buildQuakeMapPng(quakeTaiwan, new Map()),
  },
  {
    // 🗾 2026-12-09 18:10 熊本県天草・芦北地方 M2.6（ハブの
    // 72時間ストアに残っていた実イベントそのもの）。観測点2＋
    // 区域1の混在で、震度別ストリップは単一階級・混在単位に
    // なる。実例の図で標題がセルに重なった欠陥と、区域塗りの
    // 海岸線が粗かった欠陥の両方の回帰を守る
    id: 'quake-kumamoto-20261209',
    guards:
      '震度別ストリップの標題とセルの重なり（単一階級・混在単位）と、区域塗りの形状（市区町村ポリゴン）の全面',
    render: () =>
      buildQuakeMapPng(
        quakeKumamoto,
        buildStationCoordIndex(kumamotoStations.stations),
        {},
        regions,
      ),
  },
  {
    id: 'eew-kumamoto-inset',
    guards: 'EEW の差し込み図（沖縄・奄美）と凡例の同時表示',
    render: () =>
      buildEewMapPng(
        eewKumamoto,
        buildPrefStationIndex(KUMAMOTO_STATIONS, KUMAMOTO_PREFS),
      ),
  },
  {
    id: 'tsunami-sanriku-20261128',
    guards: '津波図（海岸線・ゲージ・観測つき）の全面',
    render: () =>
      buildTsunamiMapPng(tsunamiSanriku, tsunamiZones, tsunamiCoast),
  },
  {
    id: 'typhoon-track-20260926',
    guards: '台風図（進路予報・予報円・風域）の全面',
    render: () => buildTyphoonMapPng(typhoonTrack),
  },
  {
    id: 'river-tamagawa-20261126',
    guards: '河川図（実河川線＋基準水位ゲージ）の全面',
    render: () => buildRiverMapPng(riverTamagawa, rivers),
  },
  {
    id: 'forecast-table-tokyo-20261207',
    guards: '天気予報くらべ表画像（縦積みレイアウト）の全面',
    render: async () => buildForecastTablePng(fixtureForecast()),
  },
  {
    id: 'volcano-kirishima-20261130',
    guards: '火山図（噴火警戒レベルの階段つき）の全面',
    render: () => buildVolcanoMapPng(volcanoKirishima, VOLCANOES),
  },
  {
    id: 'heat-wakayama-20260815',
    guards: '熱中症図（都道府県塗り＋地点マーカー）の全面',
    render: () => buildHeatMapPng(heatWakayama, HEAT_REGIONS, HEAT_AMEDAS),
  },
  {
    id: 'hazard-risk-kumamoto-20261208',
    guards: '危険度分布図（市区町村塗り＋キキクル凡例色）の全面',
    render: () =>
      buildHazardRiskMapPng(
        hazardRiskKumamoto,
        hazardMunicipalities,
        hazardPolygons,
      ),
  },
  {
    // 🌊 2026-12-03 の長崎海上警報（VPZU53）: 強風・濃霧の
    // 海域塗り（段階色）と、未収録名の件数注記
    id: 'marine-warning-nagasaki-20261203',
    guards: '海上警報図（海域塗り＋段階色＋凡例）の全面',
    render: () =>
      buildMarineWarningMapPng(marineWarningNagasaki, marineRegions),
  },
  {
    // 🌊 2026-12-03 の長崎海上予報（VPZU51）: 予報海域の
    // 塗りと、有効な海上警報の段階色の重ね
    id: 'marine-forecast-nagasaki-20261203',
    guards: '海上予報図（予報海域塗り＋警報の段階色の重ね）の全面',
    render: () =>
      buildMarineForecastMapPng(marineForecastNagasaki, marineRegions),
  },
  {
    // 🚗 2026-12-03 の交通量異常（観測点 3310920）: 観測点
    // マーカーと平常値ゲージ（観測 16台 / 平常 77.5台）
    id: 'traffic-anomaly-point3310920-20261203',
    guards: '交通量異常図（観測点マーカー＋平常比ゲージ）の全面',
    render: () =>
      buildTrafficAnomalyMapPng(trafficAnomalyPoint, {}, trafficPolygons),
  },
];

// ------------------------------------------
// 🔍 ピクセル比較
// ------------------------------------------
interface Decoded {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

async function decodePng(png: Buffer): Promise<Decoded> {
  const img = await loadImage(png);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return {
    w: img.width,
    h: img.height,
    data: ctx.getImageData(0, 0, img.width, img.height).data,
  };
}

// 📊 相違画素数（チャンネル差が CHANNEL_TOLERANCE を超えた画素）
function countDiffPixels(a: Decoded, b: Decoded): number {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(
      Math.abs(a.data[i] - b.data[i]),
      Math.abs(a.data[i + 1] - b.data[i + 1]),
      Math.abs(a.data[i + 2] - b.data[i + 2]),
      Math.abs(a.data[i + 3] - b.data[i + 3]),
    );
    if (d > CHANNEL_TOLERANCE) n++;
  }
  return n;
}

// 🎨 差分画像（相違画素を赤、一致画素は実描画を暗くして表示）
function buildDiffPng(actual: Decoded, golden: Decoded): Buffer {
  const canvas = createCanvas(actual.w, actual.h);
  const ctx = canvas.getContext('2d');
  const out = ctx.createImageData(actual.w, actual.h);
  for (let i = 0; i < actual.data.length; i += 4) {
    const d = Math.max(
      Math.abs(actual.data[i] - golden.data[i]),
      Math.abs(actual.data[i + 1] - golden.data[i + 1]),
      Math.abs(actual.data[i + 2] - golden.data[i + 2]),
      Math.abs(actual.data[i + 3] - golden.data[i + 3]),
    );
    if (d > CHANNEL_TOLERANCE) {
      out.data[i] = 255;
      out.data[i + 1] = 0;
      out.data[i + 2] = 0;
      out.data[i + 3] = 255;
    } else {
      out.data[i] = Math.round(actual.data[i] * 0.35);
      out.data[i + 1] = Math.round(actual.data[i + 1] * 0.35);
      out.data[i + 2] = Math.round(actual.data[i + 2] * 0.35);
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas.toBuffer('image/png');
}

// ------------------------------------------
// 🧪 ケースごとの照合
// ------------------------------------------
for (const c of CASES) {
  test(
    `ゴールデン: ${c.id} — ${c.guards}`,
    {skip: skipWithoutMapAssets},
    async () => {
      const png = await c.render();
      assert.ok(
        png,
        `${c.id}: ビルダーが null を返した（ゴールデンの前提が崩れた）`,
      );
      const goldenPath = join(GOLDEN_DIR, `${c.id}.png`);

      if (UPDATE_GOLDENS) {
        mkdirSync(GOLDEN_DIR, {recursive: true});
        writeFileSync(goldenPath, png);
        console.log(
          `[golden] ${c.id}: ゴールデンを再生成した (${png.length} bytes)`,
        );
        return;
      }

      assert.ok(
        existsSync(goldenPath),
        `${c.id}: ゴールデンが無い。意図した描画であれば UPDATE_GOLDENS=1 npm test で再生成し、差分を確認してからコミットすること`,
      );
      const goldenPng = readFileSync(goldenPath);
      const [actual, golden] = await Promise.all([
        decodePng(png),
        decodePng(goldenPng),
      ]);
      assert.equal(
        `${actual.w}x${actual.h}`,
        `${golden.w}x${golden.h}`,
        `${c.id}: 寸法がゴールデンと異なる`,
      );
      const total = actual.w * actual.h;
      const diff = countDiffPixels(actual, golden);
      const budget = Math.floor(total * MAX_DIFF_RATIO);
      if (diff > budget) {
        // 🧰 失敗時は実描画と差分画像を一時ディレクトリへ残す。
        // 保存に失敗しても（容量不足など）件数つきの失敗報告は
        // 必ず出すため、保存は握りつぶして注記に倒す
        let artifactNote =
          '（実描画・差分画像の一時保存に失敗したため画像は残っていない）';
        try {
          const outDir = mkdtempSync(join(tmpdir(), 'atlasbot-golden-'));
          writeFileSync(join(outDir, `${c.id}.actual.png`), png);
          writeFileSync(
            join(outDir, `${c.id}.diff.png`),
            buildDiffPng(actual, golden),
          );
          artifactNote = `実描画と差分画像: ${outDir}。`;
        } catch {
          // 📌 保存失敗は注記のみ。件数の報告を優先する
        }
        assert.fail(
          `${c.id}: 相違 ${diff} 画素 / 全 ${total} 画素（上限 ${budget}）。` +
            `${artifactNote}意図した描画変更であれば UPDATE_GOLDENS=1 で再生成し、差分を確認してからコミットすること`,
        );
      }
    },
  );
}
