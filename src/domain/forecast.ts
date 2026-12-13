// ==========================================
// 天気予報くらべのデータ層
// ==========================================
// 気象庁の公式予報（府県天気予報）と、Open-Meteo 経由の数値予報
// モデル3つ（ECMWF IFS / GFS / 気象庁 MSM・GSM）を突き合わせる
// ための取得・解釈を担う。「天気予報くらべ」
// （lib/forecast-compare.ts）と地点表・官署コード・解釈規則を
// 共有し、系の中で予報の読み方が割れないようにする。
// 情報源は独立に取得し、1つ失敗しても他は返す（失敗した源は
// null のままにし、他源の値で埋めない）。
//
// 取得経路はハブ優先: ATLAS がマスターデータ
// forecast-compare として配信するスナップショットを先に引き、
// その地点の形へ写して使う。ハブに届かない・壊れている・
// どの源も未用意のときは、 Bot が情報源から直接
// 引く。ハブ経由のときの取得時刻はハブ側の取得時刻であり、
// Bot が引き直した時刻ではない（表示の正直さのため）。
//
// データ契約（実データで検証済み）:
// - 気象庁: https://www.jma.go.jp/bosai/forecast/data/forecast/<官署>.json
//   最上位は配列で [0] が短期予報。timeSeries[0] の areas[0] が
//   主区域の天気、[1] の降水確率は6時間スロット（日単位の値は
//   その日の最大）、[2] の気温は地点別で、時刻 00:00 がその日の
//   最低・09:00 が最高に対応する。気温は県庁所在地名に一致する
//   地点から取り、一致する地点が無ければ気温だけ null にする。
// - Open-Meteo: キー不要。モデルは ecmwf_ifs025（ecmwf_ifs04 は
//   null を返す）/ gfs_seamless / jma_seamless。単一モデル指定の
//   応答は接尾辞なしキー、多モデル指定では接尾辞付きキーで返る
//   ため、解釈は接尾辞付きを優先し接尾辞なしへフォールバック
//   する。気象庁モデルは降水確率を返さない（null のまま）。

// ------------------------------------------
// 地点表（47県庁所在地と気象庁の官署コード）
// ------------------------------------------
export interface CapitalPoint {
  region: string;
  city: string;
  lat: number;
  lon: number;
  office: string;
}

export const FORECAST_CAPITALS: CapitalPoint[] = [
  {region: '北海道', city: '札幌', lat: 43.06, lon: 141.35, office: '016000'},
  {region: '東北', city: '青森', lat: 40.82, lon: 140.75, office: '020000'},
  {region: '東北', city: '盛岡', lat: 39.7, lon: 141.15, office: '030000'},
  {region: '東北', city: '仙台', lat: 38.27, lon: 140.87, office: '040000'},
  {region: '東北', city: '秋田', lat: 39.72, lon: 140.1, office: '050000'},
  {region: '東北', city: '山形', lat: 38.24, lon: 140.36, office: '060000'},
  {region: '東北', city: '福島', lat: 37.75, lon: 140.47, office: '070000'},
  {region: '関東甲信', city: '水戸', lat: 36.34, lon: 140.45, office: '080000'},
  {
    region: '関東甲信',
    city: '宇都宮',
    lat: 36.57,
    lon: 139.88,
    office: '090000',
  },
  {region: '関東甲信', city: '前橋', lat: 36.39, lon: 139.06, office: '100000'},
  {
    region: '関東甲信',
    city: 'さいたま',
    lat: 35.86,
    lon: 139.65,
    office: '110000',
  },
  {region: '関東甲信', city: '千葉', lat: 35.61, lon: 140.12, office: '120000'},
  {region: '関東甲信', city: '東京', lat: 35.69, lon: 139.69, office: '130000'},
  {region: '関東甲信', city: '横浜', lat: 35.45, lon: 139.64, office: '140000'},
  {region: '関東甲信', city: '甲府', lat: 35.66, lon: 138.57, office: '190000'},
  {region: '関東甲信', city: '長野', lat: 36.65, lon: 138.18, office: '200000'},
  {region: '北陸', city: '新潟', lat: 37.92, lon: 139.06, office: '150000'},
  {region: '北陸', city: '富山', lat: 36.7, lon: 137.21, office: '160000'},
  {region: '北陸', city: '金沢', lat: 36.59, lon: 136.63, office: '170000'},
  {region: '北陸', city: '福井', lat: 36.07, lon: 136.22, office: '180000'},
  {region: '東海', city: '岐阜', lat: 35.42, lon: 136.76, office: '210000'},
  {region: '東海', city: '静岡', lat: 34.98, lon: 138.38, office: '220000'},
  {region: '東海', city: '名古屋', lat: 35.18, lon: 136.91, office: '230000'},
  {region: '東海', city: '津', lat: 34.72, lon: 136.51, office: '240000'},
  {region: '近畿', city: '大津', lat: 35.02, lon: 135.85, office: '250000'},
  {region: '近畿', city: '京都', lat: 35.02, lon: 135.76, office: '260000'},
  {region: '近畿', city: '大阪', lat: 34.69, lon: 135.5, office: '270000'},
  {region: '近畿', city: '神戸', lat: 34.69, lon: 135.2, office: '280000'},
  {region: '近畿', city: '奈良', lat: 34.69, lon: 135.83, office: '290000'},
  {region: '近畿', city: '和歌山', lat: 34.23, lon: 135.17, office: '300000'},
  {region: '中国', city: '鳥取', lat: 35.5, lon: 134.24, office: '310000'},
  {region: '中国', city: '松江', lat: 35.47, lon: 133.05, office: '320000'},
  {region: '中国', city: '岡山', lat: 34.66, lon: 133.92, office: '330000'},
  {region: '中国', city: '広島', lat: 34.4, lon: 132.46, office: '340000'},
  {region: '中国', city: '山口', lat: 34.19, lon: 131.47, office: '350000'},
  {region: '四国', city: '徳島', lat: 34.07, lon: 134.56, office: '360000'},
  {region: '四国', city: '高松', lat: 34.34, lon: 134.05, office: '370000'},
  {region: '四国', city: '松山', lat: 33.84, lon: 132.77, office: '380000'},
  {region: '四国', city: '高知', lat: 33.55, lon: 133.53, office: '390000'},
  {region: '九州', city: '福岡', lat: 33.61, lon: 130.42, office: '400000'},
  {region: '九州', city: '佐賀', lat: 33.25, lon: 130.3, office: '410000'},
  {region: '九州', city: '長崎', lat: 32.79, lon: 129.87, office: '420000'},
  {region: '九州', city: '熊本', lat: 32.79, lon: 130.74, office: '430000'},
  {region: '九州', city: '大分', lat: 33.24, lon: 131.61, office: '440000'},
  {region: '九州', city: '宮崎', lat: 31.91, lon: 131.42, office: '450000'},
  {region: '九州', city: '鹿児島', lat: 31.59, lon: 130.56, office: '460100'},
  {region: '沖縄', city: '那覇', lat: 26.21, lon: 127.68, office: '471000'},
];

// 地点名（県庁所在地名）から地点を引く。無ければ null
export function findCapital(city: string): CapitalPoint | null {
  return FORECAST_CAPITALS.find(c => c.city === city) ?? null;
}

// オートコンプリート用: 入力文字列を都市名か地方名に含む地点を
// 先頭から最大 limit 件返す（空入力では先頭から返す）
export function searchCapitals(query: string, limit = 25): CapitalPoint[] {
  const q = query.trim();
  const hits = q
    ? FORECAST_CAPITALS.filter(c => c.city.includes(q) || c.region.includes(q))
    : FORECAST_CAPITALS;
  return hits.slice(0, limit);
}

// ------------------------------------------
// 情報源と結果の形（添字 0 = 今日、1 = 明日）
// ------------------------------------------
export const FORECAST_MODEL_IDS = [
  'ecmwf_ifs025',
  'gfs_seamless',
  'jma_seamless',
] as const;
export type ForecastModelId = (typeof FORECAST_MODEL_IDS)[number];
export const FORECAST_MODEL_LABELS: Record<ForecastModelId, string> = {
  ecmwf_ifs025: 'ECMWF',
  gfs_seamless: 'GFS',
  jma_seamless: '気象庁モデル',
};

export interface JmaForecastDay {
  weather: string | null;
  popMax: number | null;
  tMin: number | null;
  tMax: number | null;
}
export interface ModelForecastDay {
  code: number | null;
  tMin: number | null;
  tMax: number | null;
  popMax: number | null;
}
export type DayPair<T> = [T, T];

export interface CapitalForecast {
  capital: CapitalPoint;
  // 対象日（"YYYY-MM-DD"）。気象庁を優先し、無ければモデル側の日付
  dates: [string | null, string | null];
  // 取得完了時刻（epoch ミリ秒）
  fetchedAt: number;
  // 気象庁の発表時刻（ISO）。取得できなければ null
  jmaReportDatetime: string | null;
  jma: DayPair<JmaForecastDay> | null;
  models: Record<ForecastModelId, DayPair<ModelForecastDay> | null>;
}

// ------------------------------------------
// ハブ（ATLAS）配信スナップショットの形と解釈
// ------------------------------------------
// GET /v1/master/forecast-compare（version 1）。ハブが地点表の
// 順に47地点を持ち、地点ごとに CapitalForecast と同じ形の値を
// 運ぶ。消費側は形を厳密に検証し、少しでも契約から外れたら
// 全体を「使えない」として直接取得へ倒す（中途半端に正しい
// 値を描かないため）。
export type ForecastHubSourceId = 'jma' | ForecastModelId;
export const FORECAST_HUB_SOURCE_IDS: readonly ForecastHubSourceId[] = [
  'jma',
  ...FORECAST_MODEL_IDS,
];

export interface ForecastHubSourceStatus {
  label: string;
  ready: boolean;
  fetchedAt: number | null;
  fetchedAtIso: string | null;
}

export interface ForecastHubCapitalEntry {
  region: string;
  city: string;
  lat: number;
  lon: number;
  office: string;
  dates: [string | null, string | null];
  fetchedAt: number | null;
  jmaReportDatetime: string | null;
  jma: DayPair<JmaForecastDay> | null;
  models: Record<ForecastModelId, DayPair<ModelForecastDay> | null>;
}

export interface ForecastCompareSnapshot {
  version: 1;
  fetchedAt: number | null;
  fetchedAtIso: string | null;
  jmaReportDatetime: string | null;
  sources: Record<ForecastHubSourceId, ForecastHubSourceStatus>;
  sourceOk: Record<ForecastHubSourceId, boolean>;
  capitals: ForecastHubCapitalEntry[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isNumOrNull(v: unknown): v is number | null {
  return v === null || (typeof v === 'number' && Number.isFinite(v));
}
function isStrOrNull(v: unknown): v is string | null {
  return v === null || typeof v === 'string';
}

// 日の値の検証。契約どおりなら複製を返し、外れたら undefined
function validJmaDay(v: unknown): JmaForecastDay | undefined {
  if (!isRecord(v)) return undefined;
  if (
    !isStrOrNull(v.weather) ||
    !isNumOrNull(v.popMax) ||
    !isNumOrNull(v.tMin) ||
    !isNumOrNull(v.tMax)
  ) {
    return undefined;
  }
  return {weather: v.weather, popMax: v.popMax, tMin: v.tMin, tMax: v.tMax};
}
function validModelDay(v: unknown): ModelForecastDay | undefined {
  if (!isRecord(v)) return undefined;
  if (
    !isNumOrNull(v.code) ||
    !isNumOrNull(v.tMin) ||
    !isNumOrNull(v.tMax) ||
    !isNumOrNull(v.popMax)
  ) {
    return undefined;
  }
  return {code: v.code, tMin: v.tMin, tMax: v.tMax, popMax: v.popMax};
}

// DayPair の検証。null（源が未取得）はそのまま受け、形が
// 崩れたら undefined を返す
function validDayPair<T>(
  v: unknown,
  validDay: (d: unknown) => T | undefined,
): DayPair<T> | null | undefined {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length !== 2) return undefined;
  const a = validDay(v[0]);
  const b = validDay(v[1]);
  if (a === undefined || b === undefined) return undefined;
  return [a, b];
}

// ハブのスナップショットを検証して取り込む。契約から外れた
// 入力は null（呼び出し側は直接取得へフォールバックする）
export function parseForecastCompareSnapshot(
  json: unknown,
): ForecastCompareSnapshot | null {
  if (!isRecord(json) || json.version !== 1) return null;
  if (!isNumOrNull(json.fetchedAt) || !isStrOrNull(json.fetchedAtIso))
    return null;
  if (!isStrOrNull(json.jmaReportDatetime)) return null;
  if (!isRecord(json.sources) || !isRecord(json.sourceOk)) return null;
  const sources = {} as Record<ForecastHubSourceId, ForecastHubSourceStatus>;
  const sourceOk = {} as Record<ForecastHubSourceId, boolean>;
  for (const id of FORECAST_HUB_SOURCE_IDS) {
    const s = json.sources[id];
    if (
      !isRecord(s) ||
      typeof s.label !== 'string' ||
      typeof s.ready !== 'boolean'
    )
      return null;
    if (!isNumOrNull(s.fetchedAt) || !isStrOrNull(s.fetchedAtIso)) return null;
    if (typeof json.sourceOk[id] !== 'boolean') return null;
    sources[id] = {
      label: s.label,
      ready: s.ready,
      fetchedAt: s.fetchedAt,
      fetchedAtIso: s.fetchedAtIso,
    };
    sourceOk[id] = json.sourceOk[id] as boolean;
  }
  if (
    !Array.isArray(json.capitals) ||
    json.capitals.length !== FORECAST_CAPITALS.length
  )
    return null;
  const capitals: ForecastHubCapitalEntry[] = [];
  for (const raw of json.capitals) {
    if (!isRecord(raw)) return null;
    if (
      typeof raw.region !== 'string' ||
      typeof raw.city !== 'string' ||
      typeof raw.lat !== 'number' ||
      !Number.isFinite(raw.lat) ||
      typeof raw.lon !== 'number' ||
      !Number.isFinite(raw.lon) ||
      typeof raw.office !== 'string'
    ) {
      return null;
    }
    if (
      !Array.isArray(raw.dates) ||
      raw.dates.length !== 2 ||
      !isStrOrNull(raw.dates[0]) ||
      !isStrOrNull(raw.dates[1])
    ) {
      return null;
    }
    if (!isNumOrNull(raw.fetchedAt) || !isStrOrNull(raw.jmaReportDatetime))
      return null;
    if (!isRecord(raw.models)) return null;
    const jma = validDayPair(raw.jma, validJmaDay);
    if (jma === undefined) return null;
    const models = {} as Record<
      ForecastModelId,
      DayPair<ModelForecastDay> | null
    >;
    for (const model of FORECAST_MODEL_IDS) {
      const pair = validDayPair(raw.models[model], validModelDay);
      if (pair === undefined) return null;
      models[model] = pair;
    }
    capitals.push({
      region: raw.region,
      city: raw.city,
      lat: raw.lat,
      lon: raw.lon,
      office: raw.office,
      dates: [raw.dates[0], raw.dates[1]],
      fetchedAt: raw.fetchedAt,
      jmaReportDatetime: raw.jmaReportDatetime,
      jma,
      models,
    });
  }
  return {
    version: 1,
    fetchedAt: json.fetchedAt,
    fetchedAtIso: json.fetchedAtIso,
    jmaReportDatetime: json.jmaReportDatetime,
    sources,
    sourceOk,
    capitals,
  };
}

// どれか1源でもハブ側で取得済みか。全源が未用意のスナップ
// ショットは使わず、直接取得へ倒す判定に使う
export function forecastSnapshotAnyReady(
  snapshot: ForecastCompareSnapshot,
): boolean {
  return FORECAST_HUB_SOURCE_IDS.some(id => snapshot.sources[id].ready);
}

// スナップショットの1地点を CapitalForecast へ写す。地点表の
// 項目（地域・座標・官署）が Bot 側の地点と一致しない場合は
// null（契約ずれとして直接取得へ倒す）。取得時刻は地点の値の
// うち最新のハブ取得時刻を使い、地点に無ければスナップ
// ショット全体の取得時刻を使う。Bot の現在時刻では埋めない
export function capitalForecastFromHubSnapshot(
  snapshot: ForecastCompareSnapshot,
  capital: CapitalPoint,
): CapitalForecast | null {
  const entry = snapshot.capitals.find(c => c.city === capital.city);
  if (!entry) return null;
  if (
    entry.region !== capital.region ||
    entry.office !== capital.office ||
    entry.lat !== capital.lat ||
    entry.lon !== capital.lon
  ) {
    return null;
  }
  const fetchedAt = entry.fetchedAt ?? snapshot.fetchedAt;
  if (fetchedAt === null) return null;
  const cloneJma = (
    pair: DayPair<JmaForecastDay> | null,
  ): DayPair<JmaForecastDay> | null =>
    pair ? [{...pair[0]}, {...pair[1]}] : null;
  const cloneModel = (
    pair: DayPair<ModelForecastDay> | null,
  ): DayPair<ModelForecastDay> | null =>
    pair ? [{...pair[0]}, {...pair[1]}] : null;
  return {
    capital,
    dates: [entry.dates[0], entry.dates[1]],
    fetchedAt,
    jmaReportDatetime: entry.jmaReportDatetime,
    jma: cloneJma(entry.jma),
    models: {
      ecmwf_ifs025: cloneModel(entry.models.ecmwf_ifs025),
      gfs_seamless: cloneModel(entry.models.gfs_seamless),
      jma_seamless: cloneModel(entry.models.jma_seamless),
    },
  };
}

// WMO 天気コードから日本語の短い天気名への対応（
// WMO_WEATHER と同一）。表に無いコードは呼び出し側で「―」にする
export const WMO_WEATHER: Record<number, string> = {
  0: '快晴',
  1: '晴れ',
  2: '一部曇り',
  3: '曇り',
  45: '霧',
  48: '霧',
  51: '霧雨',
  53: '霧雨',
  55: '霧雨',
  56: '着氷性の霧雨',
  57: '着氷性の霧雨',
  61: '雨',
  63: '雨',
  65: '大雨',
  66: '着氷性の雨',
  67: '着氷性の雨',
  71: '雪',
  73: '雪',
  75: '大雪',
  77: '雪あられ',
  80: 'にわか雨',
  81: 'にわか雨',
  82: '激しい雨',
  85: '雪',
  86: '雪',
  95: '雷雨',
  96: '雷雨（雹）',
  99: '雷雨（雹）',
};

export const JMA_FORECAST_URL = (office: string): string =>
  `https://www.jma.go.jp/bosai/forecast/data/forecast/${office}.json`;

export const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';

// ------------------------------------------
// 気象庁公式予報の解釈
// ------------------------------------------
function numOrNull(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.map(x => (typeof x === 'string' ? x : '')) : [];
}

interface JmaArea {
  area?: {name?: unknown};
  weathers?: unknown;
  pops?: unknown;
  temps?: unknown;
}
interface JmaSeries {
  timeDefines?: unknown;
  areas?: JmaArea[];
}

export interface ParsedJma {
  days: DayPair<JmaForecastDay>;
  dates: [string, string];
  reportDatetime: string | null;
}

// 官署ファイル1件を県庁所在地の2日分へ解釈する。最上位は配列で
// [0] が短期予報（[1] は週間予報）。素のオブジェクトも受ける。
// 使える時系列が無ければ null
export function parseJmaForecast(
  json: unknown,
  city: string,
): ParsedJma | null {
  const report = Array.isArray(json) ? json[0] : json;
  if (!report || typeof report !== 'object') return null;
  const root = (report as {timeSeries?: unknown; reportDatetime?: unknown})
    .timeSeries;
  if (!Array.isArray(root) || root.length < 2) return null;
  const series = root as JmaSeries[];
  const weatherSeries = series[0];
  const weatherDefines = strArray(weatherSeries.timeDefines);
  const weathers = strArray(weatherSeries.areas?.[0]?.weathers);
  if (weatherDefines.length === 0 || weathers.length === 0) return null;
  const dates: [string, string] = [
    weatherDefines[0]?.slice(0, 10) ?? '',
    weatherDefines[1]?.slice(0, 10) ?? '',
  ];

  // 降水確率は6時間スロット: 日単位の値はその日の最大
  const popByDate = new Map<string, number>();
  const popSeries = series[1];
  const popDefines = strArray(popSeries?.timeDefines);
  const pops = popSeries?.areas?.[0]?.pops;
  if (Array.isArray(pops)) {
    pops.forEach((v, i) => {
      const date = (popDefines[i] ?? '').slice(0, 10);
      const n = numOrNull(v);
      if (!date || n === null) return;
      const cur = popByDate.get(date);
      if (cur === undefined || n > cur) popByDate.set(date, n);
    });
  }

  // 気温は時刻と対になる: 00:00 = その日の最低、09:00 = 最高。
  // 県庁所在地名に一致する地点だけから取る
  const tempByDate = new Map<
    string,
    {tMin: number | null; tMax: number | null}
  >();
  const tempSeries = series[2];
  if (tempSeries) {
    const point = tempSeries.areas?.find(a => a.area?.name === city);
    const defines = strArray(tempSeries.timeDefines);
    const temps = point?.temps;
    if (point && Array.isArray(temps)) {
      temps.forEach((v, i) => {
        const define = defines[i] ?? '';
        const date = define.slice(0, 10);
        const hour = define.slice(11, 13);
        if (!date) return;
        const entry = tempByDate.get(date) ?? {tMin: null, tMax: null};
        if (hour === '00') entry.tMin = numOrNull(v);
        else if (hour === '09') entry.tMax = numOrNull(v);
        tempByDate.set(date, entry);
      });
    }
  }

  const day = (i: number): JmaForecastDay => {
    const t = tempByDate.get(dates[i]);
    return {
      weather: weathers[i] ? weathers[i].replaceAll('　', ' ') : null,
      popMax: popByDate.get(dates[i]) ?? null,
      tMin: t?.tMin ?? null,
      tMax: t?.tMax ?? null,
    };
  };
  const reportDatetime = (report as {reportDatetime?: unknown}).reportDatetime;
  return {
    days: [day(0), day(1)],
    dates,
    reportDatetime: typeof reportDatetime === 'string' ? reportDatetime : null,
  };
}

// ------------------------------------------
// Open-Meteo の解釈
// ------------------------------------------
export function buildModelUrl(
  point: CapitalPoint,
  model: ForecastModelId,
): string {
  const params = new URLSearchParams({
    latitude: String(point.lat),
    longitude: String(point.lon),
    models: model,
    daily:
      'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'Asia/Tokyo',
    forecast_days: '2',
  });
  return `${OPEN_METEO_URL}?${params.toString()}`;
}

export interface ParsedModel {
  days: DayPair<ModelForecastDay>;
  dates: [string, string];
}

// 1モデル・1地点の応答を解釈する。応答は素のオブジェクト（単一
// 地点）か1要素の配列。キーは接尾辞付きを優先し、無ければ接尾辞
// なしを読む（単一モデル指定では接尾辞なしで返る）
export function parseModelResponse(
  json: unknown,
  model: ForecastModelId,
): ParsedModel | null {
  const item = Array.isArray(json) ? json[0] : json;
  if (!item || typeof item !== 'object') return null;
  const daily = (item as {daily?: unknown}).daily;
  if (!daily || typeof daily !== 'object') return null;
  const rec = daily as Record<string, unknown>;
  const arr = (base: string): unknown[] => {
    const suffixed = rec[`${base}_${model}`];
    if (Array.isArray(suffixed)) return suffixed;
    const plain = rec[base];
    return Array.isArray(plain) ? plain : [];
  };
  const codes = arr('weather_code');
  const maxs = arr('temperature_2m_max');
  const mins = arr('temperature_2m_min');
  const pops = arr('precipitation_probability_max');
  const times = arr('time');
  if (codes.length === 0 && maxs.length === 0 && mins.length === 0) return null;
  const day = (k: number): ModelForecastDay => ({
    code: numOrNull(codes[k]),
    tMin: numOrNull(mins[k]),
    tMax: numOrNull(maxs[k]),
    popMax: numOrNull(pops[k]),
  });
  return {
    days: [day(0), day(1)],
    dates: [
      typeof times[0] === 'string' ? times[0].slice(0, 10) : '',
      typeof times[1] === 'string' ? times[1].slice(0, 10) : '',
    ],
  };
}

// ------------------------------------------
// 取得（情報源ごとに独立、失敗しても投げない）とキャッシュ
// ------------------------------------------
export const FORECAST_CACHE_TTL_MS = 30 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;

export type ForecastFetchFn = (url: string) => Promise<unknown>;

// ハブのスナップショット取得（注入点）。実体は ATLAS クライ
// アントの getMaster("forecast-compare") で、ベース URL・
// トークン・HTTP エラーの扱いは既存のマスター取得と同じ
export type ForecastHubFetchFn = () => Promise<unknown>;

// 既定の取得: HTTP 200 以外は失敗として扱い、タイムアウトを付ける
export const defaultForecastFetch: ForecastFetchFn = async url => {
  const res = await fetch(url, {signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)});
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return (await res.json()) as unknown;
};

export class ForecastService {
  private readonly fetchFn: ForecastFetchFn;
  private hubFetchFn: ForecastHubFetchFn | null;
  private readonly ttlMs: number;
  private readonly nowFn: () => number;
  private readonly cache = new Map<string, CapitalForecast>();
  private readonly inflight = new Map<string, Promise<CapitalForecast>>();
  // ハブのスナップショットは全地点分を1回で運ぶため、地点
  // ごとの取得とは別に、受け取った時刻基準で TTL を持つ
  private hubCache: {
    receivedAt: number;
    snapshot: ForecastCompareSnapshot;
  } | null = null;
  private hubInflight: Promise<ForecastCompareSnapshot | null> | null = null;

  constructor(
    fetchFn: ForecastFetchFn = defaultForecastFetch,
    opts: {
      ttlMs?: number;
      now?: () => number;
      hubFetchFn?: ForecastHubFetchFn | null;
    } = {},
  ) {
    this.fetchFn = fetchFn;
    this.hubFetchFn = opts.hubFetchFn ?? null;
    this.ttlMs = opts.ttlMs ?? FORECAST_CACHE_TTL_MS;
    this.nowFn = opts.now ?? (() => Date.now());
  }

  // ハブ取得の注入（プロセス共有サービスへ起動時に配線する）
  setHubFetchFn(fn: ForecastHubFetchFn | null): void {
    this.hubFetchFn = fn;
    this.hubCache = null;
    this.hubInflight = null;
  }

  // 地点の比較予報を返す。TTL 内はキャッシュを返し、同時実行は
  // 1回の取得へまとめる。個々の情報源の失敗は null として表し、
  // この関数自体は失敗しない
  async getForecast(capital: CapitalPoint): Promise<CapitalForecast> {
    const cached = this.cache.get(capital.city);
    if (cached && this.nowFn() - cached.fetchedAt < this.ttlMs) return cached;
    const pending = this.inflight.get(capital.city);
    if (pending) return pending;
    const job = this.fetchAll(capital)
      .then(result => {
        /* ------------------
           全情報源が失敗した結果はキャッシュしない。一時的な
           障害で30分間「取得できません」へ固定されるためである。
           ------------------ */
        const anySource =
          result.jma !== null ||
          Object.values(result.models).some(m => m !== null);
        if (anySource) this.cache.set(capital.city, result);
        return result;
      })
      .finally(() => {
        this.inflight.delete(capital.city);
      });
    this.inflight.set(capital.city, job);
    return job;
  }

  // ハブ優先の取得。ハブのスナップショットが使えればそれを
  // 写して返し、届かない・壊れている・全源未用意・地点が
  // 契約と合わない場合は直接取得へそのまま倒す。
  // 一部の源だけ用意できたスナップショットは、欠けた源を
  // null のまま使ってよい（表示側が取得失敗として出す）
  private async fetchAll(capital: CapitalPoint): Promise<CapitalForecast> {
    const hub = await this.fetchFromHub(capital);
    if (hub) return hub;
    return this.fetchDirect(capital);
  }

  private async fetchFromHub(
    capital: CapitalPoint,
  ): Promise<CapitalForecast | null> {
    const snapshot = await this.getHubSnapshot();
    if (!snapshot) return null;
    return capitalForecastFromHubSnapshot(snapshot, capital);
  }

  // ハブのスナップショット取得。失敗・不正な形・全源未用意
  // は null とし、失敗はキャッシュしない（次回に再試行する）
  private async getHubSnapshot(): Promise<ForecastCompareSnapshot | null> {
    if (!this.hubFetchFn) return null;
    if (this.hubCache && this.nowFn() - this.hubCache.receivedAt < this.ttlMs) {
      return this.hubCache.snapshot;
    }
    if (this.hubInflight) return this.hubInflight;
    const hubFetchFn = this.hubFetchFn;
    const job = (async (): Promise<ForecastCompareSnapshot | null> => {
      try {
        const parsed = parseForecastCompareSnapshot(await hubFetchFn());
        if (!parsed || !forecastSnapshotAnyReady(parsed)) return null;
        this.hubCache = {receivedAt: this.nowFn(), snapshot: parsed};
        return parsed;
      } catch {
        return null;
      }
    })().finally(() => {
      this.hubInflight = null;
    });
    this.hubInflight = job;
    return job;
  }

  private async fetchDirect(capital: CapitalPoint): Promise<CapitalForecast> {
    const result: CapitalForecast = {
      capital,
      dates: [null, null],
      fetchedAt: this.nowFn(),
      jmaReportDatetime: null,
      jma: null,
      models: {ecmwf_ifs025: null, gfs_seamless: null, jma_seamless: null},
    };
    const jobs: Promise<void>[] = [
      (async () => {
        try {
          const parsed = parseJmaForecast(
            await this.fetchFn(JMA_FORECAST_URL(capital.office)),
            capital.city,
          );
          if (parsed) {
            result.jma = parsed.days;
            result.jmaReportDatetime = parsed.reportDatetime;
            result.dates = [parsed.dates[0] || null, parsed.dates[1] || null];
          }
        } catch {
          // この源は null のまま（呼び出し側が利用不可として表示する）
        }
      })(),
      ...FORECAST_MODEL_IDS.map(model => async () => {
        try {
          const parsed = parseModelResponse(
            await this.fetchFn(buildModelUrl(capital, model)),
            model,
          );
          if (parsed) {
            result.models[model] = parsed.days;
            if (!result.dates[0] && parsed.dates[0]) {
              result.dates = [parsed.dates[0] || null, parsed.dates[1] || null];
            }
          }
        } catch {
          // この源は null のまま
        }
      }).map(fn => fn()),
    ];
    await Promise.all(jobs);
    result.fetchedAt = this.nowFn();
    return result;
  }
}

// プロセス共有の既定サービス（コマンドハンドラが使う）
export const forecastService = new ForecastService();

// プロセス共有サービスへハブ取得を配線する（起動時に ATLAS
// クライアントの getMaster を渡す。index.ts が担当）
export function setForecastHubFetchFn(fn: ForecastHubFetchFn | null): void {
  forecastService.setHubFetchFn(fn);
}

export function getCapitalForecast(
  capital: CapitalPoint,
): Promise<CapitalForecast> {
  return forecastService.getForecast(capital);
}
