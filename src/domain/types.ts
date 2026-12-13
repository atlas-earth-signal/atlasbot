// ==========================================
// 📦 ATLAS イベントの型定義
// ==========================================
// 📌 ATLASから受け取るイベントの型定義。
// ATLAS API.md §3 のイベント共通フォーマットに準拠し、基盤フェーズで
// 扱う地震・EEW・津波の3種別について必要なフィールドを持つ。
// 種別そのものは ATLAS の種別のうち Bot が扱う28種別を定義し、
// ハブ専用種別の扱いを広げられるようにしておく。

// ------------------------------------------
// 📦 イベント種別（ATLAS の kind と同一）
// ------------------------------------------
export type EventKind =
  | 'quake'
  | 'eew'
  | 'tsunami'
  | 'warning'
  | 'typhoon'
  | 'flood'
  | 'sediment'
  | 'tornado'
  | 'record-rain'
  | 'linear-rain'
  | 'volcano'
  | 'river'
  | 'dam'
  | 'heat'
  | 'evacuation'
  | 'quake-advisory'
  | 'weather-info'
  | 'power-outage'
  | 'telecom-outage'
  | 'road-closure'
  | 'lightning'
  | 'hazard-risk'
  | 'fdma-report'
  | 'marine-warning'
  | 'marine-forecast'
  | 'outlook'
  | 'tide'
  | 'traffic-anomaly';

export const EVENT_KINDS: readonly EventKind[] = [
  'quake',
  'eew',
  'tsunami',
  'warning',
  'typhoon',
  'flood',
  'sediment',
  'tornado',
  'record-rain',
  'linear-rain',
  'volcano',
  'river',
  'dam',
  'heat',
  'evacuation',
  'quake-advisory',
  'weather-info',
  'power-outage',
  'telecom-outage',
  'road-closure',
  'lightning',
  'hazard-risk',
  'fdma-report',
  'marine-warning',
  'marine-forecast',
  'outlook',
  'tide',
  'traffic-anomaly',
];

// ------------------------------------------
// 📦 全イベント共通の封筒フィールド
// ------------------------------------------
export interface AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: EventKind;
  // 🆔 安定イベント ID。ハブが初回作成時に
  // 割り当て、統合・キーの付け替え・改訂では変えない。通知の同一性
  // 判定はこの ID を正とし、ID を持たないハブのイベントだけ key
  // へフォールバックする（eventIdentity 参照）。任意フィールドなのは
  // ハブ互換のため
  id?: string;
  // 🔄 イベントの同一視キー。同じ key は同じイベント（続報で更新される）
  key: string;
  // 📡 最後にこのイベントを取り込んだ経路
  source: string;
  // 📡 取り込みが確認できた全経路（status では経路ごとの状態）
  sources: string[];
  // 🕐 初回取り込み時刻（ISO 8601）
  receivedAt: string;
  // 🔄 最終更新時刻（ISO 8601）。内容が変わらない再取り込みでは更新されない
  updatedAt: string;
}

// ------------------------------------------
// 🌍 地震情報
// ------------------------------------------
export interface QuakeEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'quake';
  // 📌 主電文の電文 ID
  telegramId: string;
  // 🕐 代表時刻（JST 表記 "YYYY/MM/DD HH:mm:ss"）。国内では発生時刻
  time: string;
  // 🕐 発表時刻（JST 表記）
  announcedTime: string;
  // 🕐 発生時刻の原表記。国外地震のみが持ち、国内では null
  originTime: string | null;
  // 📌 震源地名
  hypocenter: string;
  // 📌 マグニチュード。null は不明
  magnitude: number | null;
  // 📌 深さ（km）。null は不明、0 は「ごく浅い」
  depthKm: number | null;
  // 📌 最大震度コード（10=1、45=5-、55=6-、70=7）。-1 は不明
  maxScale: number;
  // 🌊 津波の見通し（None / Forecast / Advisory / Warning / Unknown 等）
  tsunamiKind: string;
  // 🌊 電文コメントの原文。無ければ null
  tsunamiText: string | null;
  // 📳 有感報告の原文 (BMKG の Dirasakan)。津波の見通しではないため
  // tsunamiText とは別フィールドで届く。
  // ハブのイベントには無いため任意
  feltText?: string | null;
  // 🌍 国外地震情報かどうか
  foreign: boolean;
  // 📌 issue の種別（DetailScale / ScalePrompt / Foreign 等）
  issueType: string;
  // 📌 訂正区分
  issueCorrect: string;
  // 📍 緯度。無ければ null
  lat: number | null;
  // 📍 経度。無ければ null
  lon: number | null;
  // 📌 最大震度を観測した地点名。無ければ null
  topPoint: string | null;
  // 📌 topPoint が地域代表値かどうか
  topPointIsArea: boolean;
  // 📌 都道府県別の最大震度
  prefScales: {pref: string; scale: number}[];
  // 📌 観測点・地域の全点。isArea=true は地域代表値。lat/lon は
  // ハブが座標を持っている場合だけ付く（国外の観測点など、日本の
  // 観測点マスターに無い点の描画に使う。）
  points: {
    pref: string;
    name: string;
    scale: number;
    isArea: boolean;
    lat?: number;
    lon?: number;
  }[];
  // 📳 長周期地震動の観測情報（VXSE62 由来、DMDSS 経路のみ）。
  // 欠落は未知、ストア読込では null へ治癒される（ハブの作法）
  lg?: QuakeLgInfo | null;
}

// 📳 長周期地震動の観測情報（ハブの QuakeLgInfo と同形）。
// 階級は震度階級とは別の長周期地震動階級（1〜4 の素の整数）
export interface QuakeLgInfo {
  // 📳 イベント全体の最大長周期地震動階級
  maxLgInt: number;
  // 📌 長周期地震動のカテゴリ。読めなければ null
  category: number | null;
  // 📳 都道府県・区域ごとの最大長周期地震動階級
  areas: {pref: string; name: string; maxLgInt: number}[];
  // 📳 観測点ごとの長周期地震動階級
  stations: {name: string; lgInt: number}[];
}

// ------------------------------------------
// 🚨 緊急地震速報
// ------------------------------------------
export interface EewEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'eew';
  // 📌 イベント同一性キー（取消でも変わらない）
  baseKey: string;
  // 🕐 発表時刻（JST 表記）
  time: string;
  // 🕐 発生時刻（JST 表記）
  originTime: string;
  // 🚨 取消かどうか
  cancel: boolean;
  // ⚠️ 警報かどうか。全ての電文は予報で、警報基準を満たすものが警報でもある
  isWarn: boolean;
  // 📌 最終報かどうか
  isFinal: boolean;
  // 🔢 報番号。取れない場合は null
  serial: number | null;
  // 📌 イベント ID。取れない場合は null
  eventId: string | null;
  // 🌍 仮定震源要素かどうか
  isAssumption: boolean;
  // 📌 震源地名
  hypocenter: string;
  // 📌 推定最大震度コード。-1 は不明
  estScale: number;
  // 📌 推定マグニチュード。null は不明
  estMagnitude: number | null;
  // 📍 対象の都道府県
  prefs: string[];
  // 📍 緯度。無ければ null
  lat: number | null;
  // 📍 経度。無ければ null
  lon: number | null;
  // 📌 深さ（km）。null は不明、0 は「ごく浅い」
  depthKm: number | null;
  // 🕐 都道府県ごとの主要動到達予想時刻
  areaArrivals: {pref: string; arrivalTime: string}[];
  // 📍 細分区域ごとの予想震度。scaleTo が 99 は「〜程度以上」、null は上限なし。
  // lgFrom / lgTo は区域ごとの予想長周期地震動階級（1〜4 の素の整数、
  // DMDSS 由来の区域だけが持つ。概念が無い経路・区域では欠落または null）
  areaScales: {
    pref: string;
    name: string;
    scale: number;
    scaleTo: number | null;
    lgFrom?: number | null;
    lgTo?: number | null;
  }[];
  // 📳 予想長周期地震動階級のイベント最大（1〜4 の素の整数）。
  // DMDSS 経路だけが持ち、他経路では欠落（undefined = 未知）
  lgForecast?: {from: number; to: number | null} | null;
}

// ------------------------------------------
// 🌊 津波情報
// ------------------------------------------
// 🌊 津波の観測値1件（ハブの TsunamiObservation と同形）
export interface TsunamiObservation {
  // 📍 観測地点名
  station: string;
  // 🕐 観測時刻（JST 表記）
  observedAt: string;
  // 📏 観測された津波の高さ（m）。数値が読めなければ null
  height: number | null;
  // 📏 高さの原文ラベル（例 "0.5m"、"微弱" 等）
  heightLabel: string;
  // 🌊 沖合観測かどうか（false は沿岸観測）
  offshore: boolean;
}

// ------------------------------------------
// PTWC CAP 文書の保持形（ハブ側の保持形と同形）
// ------------------------------------------
// CAP <area> の保持形
export interface PtwcCapArea {
  // 区域の説明文（原文）
  desc: string;
  // geocode の組（UGC 等。無ければ空）
  geocodes: {name: string; value: string}[];
  // polygon 要素の原文（無ければ null）
  polygon: string | null;
  // circle 要素の原文（無ければ null）
  circle: string | null;
}

// CAP <info> の保持形（1速報に通常1件）
export interface PtwcCapInfo {
  // 製品種別の原文（例 "Tsunami Warning"）
  eventType: string;
  // eventType を閉じた grade 語彙へ対応づけた値
  grade: string;
  responseType: string | null;
  urgency: string | null;
  severity: string | null;
  certainty: string | null;
  // 見出し（無ければ null）
  headline: string | null;
  // 本文（無ければ null）
  description: string | null;
  // 指示文（原文のまま。"N/A" のような定型文もそのまま持つ）
  instruction: string | null;
  // 発効・発現・失効（CAP 原表記の ISO 8601。無ければ null）
  effective: string | null;
  onset: string | null;
  expires: string | null;
  // 発表センター名（原文）
  senderName: string | null;
  // 速報文への URL（無ければ null）
  web: string | null;
  // 区域（原文の並び）
  areas: PtwcCapArea[];
  // parameter の全組（震源パラメータ・VTEC 等）
  parameters: {name: string; value: string}[];
}

// CAP 文書全体の保持形。PTWC 経路の津波イベントだけが持つ
export interface PtwcCapMessage {
  // CAP <identifier>（例 "PHEB-1-25210002"）
  identifier: string;
  // 速報番号（読めなければ null）
  bulletinNr: number | null;
  // 発表センターの識別（例 "PTWC"）
  center: string;
  // 製品 WMO ID（例 "WEHW40"）
  product: string;
  // CAP <msgType>（Alert / Update / Cancel 等の原文）
  msgType: string;
  // CAP <sent>（ISO 8601 原表記）
  sent: string;
  // CAP <references>（続報のみ。無ければ null）
  references: string | null;
  // CAP <incidents>（地震ごとの ID）
  incident: string;
  // 震源パラメータ（数値化できない項目は null）
  quake: {
    locationName: string | null;
    magnitude: number | null;
    magnitudeType: string | null;
    // 発生時刻（ISO 8601 原表記）
    originTime: string | null;
    depthKm: number | null;
    lat: number | null;
    lon: number | null;
  } | null;
  // <info> の全件（原文の並び）
  infos: PtwcCapInfo[];
}

export interface TsunamiEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'tsunami';
  // 🕐 発表時刻（JST 表記）
  time: string;
  // 📌 解除・取消かどうか
  cancelled: boolean;
  // 📌 最も高いグレード（MajorWarning / Warning / Watch / Unknown）
  grade: string;
  // 🌊 津波の観測値（観測情報由来）。予報だけのイベントでは欠落または空配列
  observations?: TsunamiObservation[];
  // PTWC 経路のみが持つ CAP 文書の原文保持。
  // 他経路では欠落（undefined）する
  cap?: PtwcCapMessage;
  // 📍 対象地域
  areas: {
    // 📌 名称
    name: string;
    // 🌊 最も高いグレード（MajorWarning / Warning / Watch / Unknown）
    grade: string;
    // 🌊 予想される津波の高さの説明。無ければ null
    maxHeightLabel: string | null;
    // 🌊 予想される津波の高さの数値（m）。無ければ null
    maxHeightValue: number | null;
    // 🕐 第1波到達予想時刻の表記。無ければ null
    arrivalLabel: string | null;
    // 🌊 第1波の condition。無ければ null
    firstHeightCondition: string | null;
  }[];
}

// ------------------------------------------
// ⚠️ 気象警報・注意報
// ------------------------------------------
export interface WarningEntry {
  // 📌 コード
  code: string;
  // 📌 名称
  name: string;
  // 📌 原文の status
  status: string;
  // ⚠️ 重要度: 特別警報=4 / 警報=3 / 注意報=2
  severity: number;
}

export interface WarningEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'warning';
  // 📍 発表官署コード
  officeCode: string;
  // 📍 都道府県名
  prefName: string;
  // 📍 区域コード
  areaCode: string;
  // 📍 区域名
  areaName: string;
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 📝 見出し文
  headline: string;
  // ⚠️ 発表中の警報・注意報。解除イベントでは空
  warnings: WarningEntry[];
  // 📍 区域内の最大重要度。解除イベントでは 0
  maxSeverity: number;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📡 解除イベントかどうか（保持されず SSE でのみ届く）
  released: boolean;
}

// ------------------------------------------
// 🌀 台風
// ------------------------------------------
// 💨 風域の片側 (方向) ごとの半径 (ハブが台風ごとの詳細 JSON から
// 運ぶ。area は発表表記のまま)
export interface TyphoonWindArea {
  // 🧭 対象方位の表記 (原文)
  area: string;
  // 📏 半径 (km)
  rangeKm: number;
}

// 🌀 台風の実況・予報点1件 (ハブの詳細取り込みがある場合のみ)
export interface TyphoonForecastPoint {
  // 🕐 対象時刻 (ISO 8601、JST 表記)
  validTime: string;
  // 🕐 実況からの経過時間 (時間)。実況は 0
  advancedHours: number;
  // 📍 中心位置 (10進数)
  lat: number;
  lon: number;
  // ⭕ 予報円の半径 (km)。実況には無いため null
  circleRadiusKm: number | null;
  // 🌀 中心気圧 (hPa)。取れなければ null
  pressureHpa: number | null;
  // 💨 最大風速 (m/s)。取れなければ null
  maxWindMs: number | null;
  // 💨 暴風域 (実況) / 暴風警戒域 (予報) の方位別半径
  stormWarning: TyphoonWindArea[];
  // 💨 強風域の方位別半径 (実況のみ)
  galeWarning: TyphoonWindArea[];
}

export interface TyphoonEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'typhoon';
  // 🌀 台風番号。取れなければ null
  number: string | null;
  // 📌 名称
  name: string | null;
  // 🌀 英語名。取れなければ null
  englishName: string | null;
  // 📝 表示行
  lines: string[];
  // 📦 要素に含まれる全スカラー値
  fields: Record<string, string | number>;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📍 中心位置（ハブが位置表記から数値化した場合のみ。
  // 欠ける場合がある。地図生成用）
  lat?: number | null;
  // 📍 中心位置（経度）
  lon?: number | null;
  // 🌀 中心気圧（hPa）。取れなければ null
  pressureHpa?: number | null;
  // 💨 最大風速（m/s）。取れなければ null
  maxWindMs?: number | null;
  // 🌀 実況+予報点列（台風ごとの詳細 JSON 由来）。詳細を取り込んで
  // いない場合は欠ける場合がある。地図生成用
  forecast?: TyphoonForecastPoint[] | null;
}

// ------------------------------------------
// 🏞️ 指定河川洪水予報
// ------------------------------------------
export interface FloodStation {
  // 📌 名称
  name: string;
  // 📌 現況水位の原文（m 単位の数値文字列）。無ければ null
  waterLevel: string | null;
  // 🌊 現況水位の condition。無ければ null
  condition: string | null;
}

export interface FloodEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'flood';
  // 📌 発表官署
  office: string;
  // 🏞️ 河川名
  river: string;
  // 🏞️ 対象河川の全名称
  rivers: string[];
  // 📍 予報区域名
  area: string;
  // ⚠️ 種別名（氾濫注意情報 / 氾濫警戒情報 / 氾濫危険情報 / 氾濫発生情報 等）
  category: string;
  // 📌 種別コード
  categoryCode: string;
  // ⚠️ 重要度: 解除=0 / 氾濫注意情報=2 / 氾濫警戒情報=3 / 氾濫危険情報=4 / 氾濫発生情報=5
  severity: number;
  // 📌 解除・取消かどうか
  cancelled: boolean;
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📝 標題
  title: string;
  // 📝 見出し文
  headline: string;
  // 📝 本文
  text: string;
  // 📍 対象観測所と水位状況
  stations: FloodStation[];
}

// ------------------------------------------
// 📌 土砂災害警戒情報
// ------------------------------------------
export interface SedimentEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'sediment';
  // 📍 都道府県名
  prefName: string;
  // 📍 市町村名
  cityName: string;
  // 📍 市町村コード（気象庁の7桁コード。先頭5桁が JIS 市区町村
  // コード。欠ける場合がある）
  cityCode?: string;
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📝 見出し文
  headline: string;
  // 📌 解除イベントかどうか
  released: boolean;
  // 🌧️ 危険度分布タイルを県単位へ集約したイベントの最大レベル
  // （2〜5）。電文由来の土砂災害警戒情報には無く、欠ける場合や
  // null の場合はレベル不明として扱う
  level?: number | null;
}

// ------------------------------------------
// 📌 竜巻注意情報
// ------------------------------------------
export interface TornadoEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'tornado';
  // 📌 発表官署
  office: string;
  // 📍 対象地域
  areas: string[];
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 🕐 有効期限。無ければ null
  validUntil: string | null;
  // 📝 見出し文
  headline: string;
  // 📝 本文
  text: string;
  // 📌 目撃情報付きかどうか
  witnessed: boolean;
}

// ------------------------------------------
// 📌 記録的短時間大雨情報
// ------------------------------------------
export interface RecordRainEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'record-rain';
  // 📌 発表官署
  office: string;
  // 📍 対象地域
  areas: string[];
  // 📍 雨量を観測・解析した地点。無ければ null
  station: string | null;
  // 📌 雨量（ミリ）。抽出できなければ null
  rainfallMm: number | null;
  // 📌 雨量の原文。抽出できなければ null
  rainfallLabel: string | null;
  // 📌 雨量の種別（観測 / 解析雨量 / 判別不能）
  rainfallType: 'observed' | 'analysis' | null;
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📝 見出し文
  headline: string;
  // 📝 本文
  text: string;
}

// ------------------------------------------
// 📌 顕著な大雨に関する情報（線状降水帯）
// ------------------------------------------
export interface LinearRainEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'linear-rain';
  // 📌 発表官署
  office: string;
  // 📝 標題
  title: string;
  // 📍 対象地域
  areas: string[];
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📝 見出し文
  headline: string;
  // 📝 本文
  text: string;
}

// ------------------------------------------
// 🌋 火山系
// ------------------------------------------
export interface VolcanoEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'volcano';
  // 🌋 火山名
  volcanoName: string;
  // 📌 種別名
  category: string;
  // 📌 レベル。電文・区域により意味が異なる（火山は噴火警戒レベル、熱中症はアラートのレベル）
  level: number | null;
  // 📌 レベルの名称。無ければ null の場合がある
  levelName: string | null;
  // 📍 対象地域
  areas: string[];
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📝 標題
  title: string;
  // 📝 見出し文
  headline: string;
  // 📝 本文
  text: string;
  // 📍 火口座標（ハブが付与する場合のみ。無ければ火山マスターで
  // 名前から解決する。地図生成用）
  lat?: number | null;
  // 📍 火口座標（経度）
  lon?: number | null;
  // 🌋 噴煙の構造化詳細（推定噴煙流向報のみ。ハブが付与する。
  // 地図に流向を図化するための型付きフィールド）
  plume?: VolcanoPlumeInfo | null;
  // 🌋 噴火の構造化詳細（噴火時刻・火口名）
  eruption?: VolcanoEruptionInfo | null;
  // 🌋 降灰予報の構造化詳細（時間帯別の降灰範囲ポリゴン等）
  ashfall?: VolcanoAshfallInfo | null;
}

// 🌋 噴煙の構造化詳細（ハブの VolcanoPlumeInfo と同形）
export interface VolcanoPlumeInfo {
  // 🧭 噴煙の流向（16方位の漢字表記）。無ければ null
  direction: string | null;
  // 📏 火口上の噴煙高度（m）。無ければ null
  heightAboveCraterM: number | null;
}

// 🌋 噴火の構造化詳細（ハブの VolcanoEruptionInfo と同形）
export interface VolcanoEruptionInfo {
  // 🕐 噴火時刻（ISO 8601 原表記）。無ければ null
  time: string | null;
  // 📍 火口名。無ければ null
  craterName: string | null;
}

// 🌋 降灰予報の時間帯ごとの降灰範囲（ハブの VolcanoAshfallWindow と同形）
export interface VolcanoAshfallWindow {
  // 🕐 予報の開始時刻（ISO 8601 原表記）
  startTime: string;
  // 🕐 予報の終了時刻（ISO 8601 原表記）
  endTime: string;
  // 🗾 降灰範囲ポリゴン（頂点列、10進数度）
  polygon: {lat: number; lon: number}[];
  // 🧭 降灰の方向。無ければ null
  direction: string | null;
  // 📏 降灰の到達距離（km）。無ければ null
  distanceKm: number | null;
  // 📍 その時間帯・範囲の対象市町村（都道府県名つき）
  areas: string[];
}

// 🌋 降灰予報の構造化詳細（ハブの VolcanoAshfallInfo と同形）
export interface VolcanoAshfallInfo {
  // 🗾 時間帯ごとの降灰範囲
  windows: VolcanoAshfallWindow[];
  // 📏 小さな噴石の到達距離（km、全時間帯の最大）。無ければ null
  ejectaDistanceKm: number | null;
  // 📏 小さな噴石の大きさ（cm）。無ければ null
  ejectaSizeCm: number | null;
}

// ------------------------------------------
// 🏞️ 河川観測値
// ------------------------------------------
export interface RiverEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'river';
  // 📌 観測種別（level = 水位観測所 / rain = 雨量観測所）
  metric: 'level' | 'rain';
  // 📍 観測所コード
  stationCode: string;
  // 📍 観測所名
  stationName: string;
  // 🏞️ 河川名
  riverName: string;
  // 🏞️ 水系名
  systemName: string;
  // 📍 観測所の座標（ハブの観測所マスタが座標を持つ場合のみ。
  // 現行の川の防災情報 JSON は座標を持たないため常に欠ける）
  lat?: number | null;
  // 📍 観測所の座標（経度）
  lon?: number | null;
  // 🌊 現在値。欠測時は null
  value: number | null;
  // 📌 10分雨量（mm）。雨量観測所のみが持つ
  rain10m: number | null;
  // 🕐 観測時刻
  observedAt: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📌 基準水位との比較状態
  levelState: string;
  // ⚠️ 状態の数値化: 平常=0 / 水防団待機=1 / 氾濫注意=2 / 避難判断=3 / 氾濫危険=4 / 氾濫発生=5 / 欠測=-1
  stateSeverity: number;
  // 📌 基準水位（m）。設定が無い観測所では null
  thresholds: {
    // 📌 水防団待機水位
    standby: number | null;
    // 📌 氾濫注意水位
    caution: number | null;
    // 📌 避難判断水位
    refuge: number | null;
    // 📌 氾濫危険水位
    danger: number | null;
    // 📌 氾濫発生水位
    flood: number | null;
  };
}

// ------------------------------------------
// 🏞️ ダム諸量
// ------------------------------------------
export interface DamEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'dam';
  // 📍 ダムコード
  damCode: string;
  // 📌 名称
  name: string;
  // 🏞️ 河川名
  riverName: string;
  // 🏞️ 水系名
  systemName: string;
  // 📍 ダムの座標（河川観測値と同じく、現行の上流に座標が無い
  // ため常に欠ける。地図生成用）
  lat?: number | null;
  // 📍 ダムの座標（経度）
  lon?: number | null;
  // 🌊 貯水位（m）。欠測時は null
  storageLevel: number | null;
  // 🌊 貯水率（%）。欠測時は null
  storageRate: number | null;
  // 🌊 全流入量。欠測時は null
  inflow: number | null;
  // 🌊 全放流量。欠測時は null
  outflow: number | null;
  // 📌 放流中かどうか
  discharging: boolean;
  // 🕐 観測時刻
  observedAt: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
}

// ------------------------------------------
// 🌡️ 熱中症警戒アラート
// ------------------------------------------
// 🌡️ 地点別の日最高 WBGT (ハブが環境省 CSV から全件運ぶ)
export interface HeatStation {
  // 📍 地点名 (CSV 原表記)
  name: string;
  // 🌡️ 日最高 WBGT
  wbgt: number;
}

export interface HeatEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'heat';
  // 📍 区域コード
  areaCode: string;
  // 📍 区域名
  areaName: string;
  // 📍 都道府県名
  prefName: string;
  // 🌡️ 0=発表なし / 1=熱中症警戒アラート / 2=熱中症特別警戒アラートの判定 / 3=熱中症特別警戒アラート
  level: number;
  // 📌 レベルの名称。無ければ null の場合がある
  levelName: string;
  // 📌 対象日1（当日）とそのフラグ
  target1: {date: string; flag: number};
  // 📌 対象日2（翌日）とそのフラグ
  target2: {date: string; flag: number};
  // 🌡️ 日最高 WBGT。地点別値が無ければ null
  maxWbgt: number | null;
  // 🌡️ 日最高 WBGT を記録した地点名。無ければ null
  maxWbgtStation: string | null;
  // 🌡️ 地点別の日最高 WBGT の全件。欠ける場合がある。
  // 地図生成用
  stations?: HeatStation[];
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（JST 表記）
  time: string;
  // 📌 解除イベントかどうか
  released: boolean;
}

// ------------------------------------------
// 🏠 避難情報（自治体発表）
// ------------------------------------------
// 📌 同一視キーは `evacuation:<都道府県コード>:<市区町村コード>`。
// 市区町村コードを出さない県ではコードの代わりに市区町村名が入る
export interface EvacuationDistrict {
  // 📍 地区名（ポータル表記。市区町村名の接頭辞は取り除いてある）
  name: string;
  // 📌 区分名（緊急安全確保 / 避難指示 / 高齢者等避難 など原表記）
  category: string;
  // ⚠️ 警戒レベル（3=高齢者等避難 / 4=避難指示 / 5=緊急安全確保）。
  // 決まらない場合は null
  level: number | null;
  // 📌 この地区の状態（発令中 / 解除済み）
  status: 'issued' | 'lifted';
  // 🕐 この地区の発令・解除日時（JST 表記）。ポータルに無い場合は null
  issuedAt: string | null;
  // 👥 対象世帯数。ポータルが数値を出さない場合は null
  households: number | null;
  // 👥 対象人数。ポータルが数値を出さない場合は null
  people: number | null;
}

export interface EvacuationEvent extends AtlasEventBase {
  // 📌 イベント種別（ATLAS の kind）
  kind: 'evacuation';
  // 📍 都道府県コード（JIS X 0401 の2桁）
  prefCode: string;
  // 📍 都道府県名
  prefName: string;
  // 📍 市区町村コード（JIS X 0402 の5桁）。ポータルがコードを出さ
  // ない県では ""（同一視キーは市区町村名になる）
  cityCode: string;
  // 📍 市区町村名（宮城県は区単位「仙台市宮城野区」）
  cityName: string;
  // 📌 全体状態。保持されるのは常に "issued" で、"lifted" は発令
  // 一覧から消えた市区町村について配信専用に1回だけ生成される
  status: 'issued' | 'lifted';
  // ⚠️ 発令中の地区の最大警戒レベル。読み取れない場合と解除
  // イベントでは null
  maxLevel: number | null;
  // 📰 災害名・見出し。ポータルに無い場合は ""
  headline: string;
  // 🕐 最新の発表日時（JST 表記）。代表時刻 time と同じ値
  announcedAt: string | null;
  // 🕐 代表時刻（= announcedAt）。不明な場合は ""
  time: string;
  // 📋 地区別の内訳。埼玉県（地区情報が無い）では空配列になる
  districts: EvacuationDistrict[];
  // 👥 対象世帯数の合計。読み取れない場合は null
  totalHouseholds: number | null;
  // 👥 対象人数の合計。読み取れない場合は null
  totalPeople: number | null;
  // ✅ 公式ポータル由来かどうか。将来の非公式フォールバック経路の
  // イベントでは false になり、Embed で非公式と明示する
  official: boolean;
  // 🔗 参照した詳細ページ（埼玉県は JSON ビュー）の URL
  sourceUrl: string;
}

// ------------------------------------------
// ⚡ 雷活動度
// ------------------------------------------
// 📌 気象庁の雷ナウキャスト（要素 thns）のタイルを色→活動度
// （1〜4）へ復号し、都道府県単位へ集約したもの（形の正本は
// ハブ側の変換仕様）。電文ストリーム
// ではないため作法は有効集合型: 都道府県を1件とし、健全に取得
// できた巡回で県内の活動が無くなれば解除（maxLevel 0 /
// released: true、配信専用で保持されない）として届く。予報
// フレームは取り込まれず、実況（解析）フレームだけが対象

// ⚡ 雷の活動度（気象庁雷ナウキャストの階級）。0 は活動なし
// （解除イベントでのみ使う）
export type LightningLevel = 0 | 1 | 2 | 3 | 4;

// 🏙️ 市区町村単位の内訳（活動がある市区町村だけ）
export interface LightningMunicipality {
  // 🗾 市区町村コード（JIS X 0402 の5桁）
  code: string;
  // 🗾 市区町村名
  name: string;
  // ⚡ その市区町村の最大活動度（1〜4）
  maxLevel: number;
  // 🔢 活動のある1kmメッシュの数
  meshCount: number;
}

export interface LightningEvent extends AtlasEventBase {
  kind: 'lightning';
  // 📍 都道府県コード（JIS X 0401 の2桁）
  prefCode: string;
  // 📍 都道府県名
  prefName: string;
  // ⚡ 県内の最大活動度（1〜4。解除イベントでは 0）
  maxLevel: number;
  // ⚡ 最大活動度の表示名（例「雷あり」。解除イベントでは「活動なし」）
  maxLevelName: string;
  // 🏙️ 活動のある市区町村（最大活動度の降順・コード順）
  municipalities: LightningMunicipality[];
  // 🔢 県内の活動メッシュ総数（1kmメッシュ、重複なし）
  meshCount: number;
  // 🔢 活動度ごとのメッシュ数（キー "1"〜"4"。0件の階級は持たない）
  levelCounts: Record<string, number>;
  // 🕐 解析時刻（ISO 8601。実況フレームでは baseTime と一致）
  baseTime: string;
  // 🕐 対象時刻（ISO 8601）
  validTime: string;
  // 🔮 予報フレームかどうか（取り込みは実況のみのため常に false）
  forecast: boolean;
  // ⚡ 解除イベント（配信専用で保存されない）かどうか
  released: boolean;
  // 🕐 代表時刻（= validTime。ISO 8601）
  time: string;
  // 🌐 出典（気象庁 雷活動度）の URL
  sourceUrl: string;
}

// ------------------------------------------
// 🌧️ 危険度分布（気象庁キキクル）
// ------------------------------------------
// 📌 気象庁キキクル（危険度分布）の土砂災害・浸水害・洪水害の
// 1kmメッシュ危険度（警戒レベル2〜5相当）を、雷活動度と同じ
// jmatile 基盤の risk 系タイルから復号し、都道府県単位へ集約
// したもの（形の正本はハブ内蔵の変換、ハブ側の仕様）。
// 発表型の警報・土砂災害警戒情報・洪水予報とは別レイヤーの
// 実況型（解析）情報。作法は雷活動度と同じ有効集合型:
// 都道府県を1件とし、健全に取得できた巡回で県内の危険度が
// 無くなれば解除（maxLevel 0 / released: true、配信専用で
// 保持されない）として届き、解除イベントは最後の内訳を保持
// する。取得・復号に失敗した巡回は前回状態が保持される

// 🌧️ 災害種別（land = 土砂災害、inund = 浸水害、flood = 洪水害）
export type HazardRiskHazard = 'land' | 'inund' | 'flood';

// 🌧️ 危険度（警戒レベル相当）。2 = 注意、3 = 警戒、4 = 危険、
// 5 = 災害切迫。0 は危険度なし（解除イベントでのみ使う）。
// 1（今後の情報等に留意）はタイルに描かれないため現れない
export type HazardRiskLevel = 0 | 2 | 3 | 4 | 5;

// 🏙️ 市区町村単位の内訳（その災害種別で危険度のある市区町村
// だけ）
export interface HazardRiskMunicipality {
  // 🗾 市区町村コード（JIS X 0402 の5桁）
  code: string;
  // 🗾 市区町村名
  name: string;
  // 🌧️ その市区町村の最大危険度（2〜5）
  maxLevel: number;
  // 🔢 危険度のある1kmメッシュの数
  meshCount: number;
}

// 🌧️ 災害種別ごとの県内集約（危険度のある種別だけが載る）
export interface HazardRiskHazardSummary {
  // 🌧️ 災害種別
  hazard: HazardRiskHazard;
  // 🌧️ 災害種別の表示名（土砂災害 / 浸水害 / 洪水害）
  hazardName: string;
  // 🌧️ 県内の最大危険度（2〜5）
  maxLevel: number;
  // 🌧️ 最大危険度の表示名（注意 / 警戒 / 危険 / 災害切迫）
  maxLevelName: string;
  // 🔢 県内の危険メッシュ総数（1kmメッシュ、重複なし）
  meshCount: number;
  // 🔢 危険度ごとのメッシュ数（キー "2"〜"5"。0件の階級は
  // 持たない）
  levelCounts: Record<string, number>;
  // 🏙️ 危険度のある市区町村（最大危険度の降順・コード順）
  municipalities: HazardRiskMunicipality[];
}

export interface HazardRiskEvent extends AtlasEventBase {
  kind: 'hazard-risk';
  // 📍 都道府県コード（JIS X 0401 の2桁）
  prefCode: string;
  // 📍 都道府県名
  prefName: string;
  // 🌧️ 全災害種別を通じた県内の最大危険度（2〜5。解除
  // イベントでは 0）
  maxLevel: number;
  // 🌧️ 最大危険度の表示名（解除イベントでは「危険度なし」）
  maxLevelName: string;
  // 🌧️ 災害種別ごとの内訳（危険度のある種別だけ。解除
  // イベントでは最後の内訳を保持する。雷活動度と同じ作法）
  hazards: HazardRiskHazardSummary[];
  // 🕐 解析時刻（ISO 8601。実況フレームでは baseTime と一致）
  baseTime: string;
  // 🕐 対象時刻（ISO 8601）
  validTime: string;
  // 🌧️ 解除イベント（配信専用で保存されない）かどうか
  released: boolean;
  // 🕐 代表時刻（= validTime。ISO 8601）
  time: string;
  // 🌐 出典（気象庁 キキクル（危険度分布））の URL
  sourceUrl: string;
}

// ------------------------------------------
// 🚒 災害被害報（消防庁「災害情報」）
// ------------------------------------------
// 📌 消防庁「災害情報」に掲載される被害報（災害ごとの被害状況
// 報告 PDF）を1災害1イベントとして表す（形の正本は
// ハブ側の変換仕様）。最新値の参照データ型で、
// 新しい報が出るたびに同じキーの内容が最新報へ置き換わる。
// 報の系列が終わったことを示す印はペイロードに無い（標題は
// 「（第N報）」の形のままで、最終報かどうかは到着時点では
// 分からない）。Bot 側の節目判定は state.ts のトラッカーが
// 担う（新規災害と被害数値の変化だけを通す）

// 🚒 被害数値13項目（人的・住家被害表の列）。空欄 = 未報告の
// ため null とし、出典が明示した 0 とは区別する
export interface FdmaDamageFigures {
  deaths: number | null;
  deathsRelated: number | null;
  missing: number | null;
  injuredSerious: number | null;
  injuredMinor: number | null;
  injuredTotal: number | null;
  humanTotal: number | null;
  housesDestroyed: number | null;
  housesHalfDestroyed: number | null;
  housesFloodAbove: number | null;
  housesFloodBelow: number | null;
  housesPartial: number | null;
  housesTotal: number | null;
}

// 🚒 被害表の1行（都道府県ごと。合計行は name が "合計"）
export interface FdmaDamageRow extends FdmaDamageFigures {
  name: string;
}

// 🚒 避難指示等の状況の1行（都道府県ごと）。緊急安全確保と
// 避難指示の2群 ×（市区町村数・世帯・人数）。発令の無い群は
// 全項目 null
export interface FdmaEvacuationRow {
  name: string;
  emergencyMunicipalities: number | null;
  emergencyHouseholds: number | null;
  emergencyPersons: number | null;
  instructionMunicipalities: number | null;
  instructionHouseholds: number | null;
  instructionPersons: number | null;
}

// 🕐 本部の設置・廃止の時点。text は出典表記（月日時分）のまま、
// atIso は公表年からの推定年で補った ISO 8601
export interface FdmaHqMoment {
  text: string;
  atIso: string;
}

// 🏢 都道府県における災害対策本部等の設置状況の1件
export interface FdmaHqEntry {
  prefecture: string;
  body: string | null;
  established: FdmaHqMoment | null;
  abolished: FdmaHqMoment | null;
}

export interface FdmaReportEvent extends AtlasEventBase {
  kind: 'fdma-report';
  // 🆔 災害の同一視キー素材（PDF ファイル名の stem。ハッシュ
  // 形式のファイル名では "title-<sha256（標題中核） 先頭16桁>"）。
  // 同一視キーは "fdma-report:<stem>"
  stem: string;
  // 📝 標題（PDF 標題そのもの。数字は半角化し空白は除去）
  title: string;
  // 📝 標題から「（第N報）」を取り除いた中核（見出し用）
  titleCore: string;
  // 🔢 報数（第N報の N）
  reportNo: number;
  // 🕐 公表日時（PDF 記載の公表日時、ISO 8601 JST）
  publishedAt: string;
  // 🏢 発行主体（消防庁応急対策室 など）。読み取れなかった
  // 場合は null
  issuer: string | null;
  // 🗾 対象地域（被害表の都道府県を行順に、次に本部設置状況
  // だけに現れる都道府県）
  areas: string[];
  // 🚒 人的・住家被害（都道府県行と合計行）
  damage: {
    prefectures: FdmaDamageRow[];
    total: FdmaDamageRow;
  };
  // 🏃 避難指示等の状況。表が無い報では prefectures は空で、
  // 全て解除の注記がある場合は note にその文面が入る
  evacuation: {
    note: string | null;
    prefectures: FdmaEvacuationRow[];
    total: FdmaEvacuationRow | null;
  };
  // 🏢 災害対策本部等の設置状況
  hq: FdmaHqEntry[];
  // 🕐 代表時刻（= publishedAt）
  time: string;
  // 🌐 出典（被害報 PDF）の URL
  sourceUrl: string;
}

// ------------------------------------------
// 🚢 海上警報・海上予報
// ------------------------------------------
// 📌 形の正本はハブ側の変換仕様。海上警報は電文
// （VPZU54/53 の全般・VPCU51 の地方）ごとに1イベントで、その
// 時点で発表中の警報一式を運ぶスナップショット型。海上予報は
// 地方官署ごとの定時発表（VPCY51）で、予報時点で有効な海上
// 警報も併せて運ぶ

// 📌 電文の系統: VPZU54・VPZU53（全般海上警報）= "general" /
// VPCU51（地方海上警報）= "local"
export type MarineWarningCategory = 'general' | 'local';

// ⚠️ 海上警報の1種別分（種別名・コード・対象海域）
export interface MarineWarningEntry {
  // 📝 警報種別名（例「海上強風警報」）
  name: string;
  // 🔢 警報種別コード
  code: string;
  // 📍 対象海域（全般では現象名（低気圧など）が混ざる場合がある）
  areas: string[];
}

export interface MarineWarningEvent extends AtlasEventBase {
  kind: 'marine-warning';
  // 📌 電文の系統
  category: MarineWarningCategory;
  // 🏢 編集官署（地方海上警報では実発表官署である編集官署が正）
  office: string;
  // 📢 標題（例「全般海上警報」「長崎海上気象」）
  title: string;
  // 📍 対象海域の和集合（warnings の areas を文書順に統合）
  areas: string[];
  // ⚠️ 発表中の海上警報（文書順）
  warnings: MarineWarningEntry[];
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（= reportDatetime）
  time: string;
  // 🕐 有効期限。無ければ null
  validUntil: string | null;
  // 📢 見出し文（warnings から決定的に生成される。warnings が
  // 空なら標題にフォールバック）
  headline: string;
  // 📝 本文（持たない電文では ""）
  text: string;
}

export interface MarineForecastEvent extends AtlasEventBase {
  kind: 'marine-forecast';
  // 🏢 編集官署
  office: string;
  // 📢 標題（例「長崎海上気象」）
  title: string;
  // 📍 予報海域名（文書順）
  areas: string[];
  // ⚠️ 予報時点で有効な海上警報（「海上警報なし」の海域は
  // 含まれない。Warning ブロックが無ければ空配列）
  warnings: MarineWarningEntry[];
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（= reportDatetime）
  time: string;
  // 🕐 予報の対象時刻。無ければ null
  targetDateTime: string | null;
  // 🕐 有効期限。無ければ null
  validUntil: string | null;
  // 📢 見出し文（空なら標題）
  headline: string;
  // 📝 本文（持たない電文では ""）
  text: string;
}

// ------------------------------------------
// 🔭 長期見通し
// ------------------------------------------
// 📌 気象庁防災情報 XML の長期見通し系電文（定時フィード）を
// ハブが発表単位で変換したもの。系統は4つ: 早期注意情報
// （VPFD60・VPFD61・VPFW60）/ 早期天候情報（VPAW51）/
// 季節予報（VPZK50・VPCK50）/ 2週間気温予報（VPZK70・
// VPCK70）。確率値の全表はハブが展開しないため、イベントは
// 対象区域と本文だけを運ぶ

// 📌 電文の系統
export type OutlookCategory =
  'possibility' | 'early-weather' | 'seasonal' | 'two-week';

export interface OutlookEvent extends AtlasEventBase {
  kind: 'outlook';
  // 📌 電文の系統
  category: OutlookCategory;
  // 🏢 編集官署
  office: string;
  // 📢 標題（早期注意情報では対象期間（明日まで等）を含む原文）
  title: string;
  // 📍 対象区域名（文書順の和集合）
  areas: string[];
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（= reportDatetime）
  time: string;
  // 🕐 予報の対象時刻。無ければ null
  targetDateTime: string | null;
  // 🕐 有効期限（早期天候情報が持つ）。無ければ null
  validUntil: string | null;
  // 📢 見出し文（季節予報は原文を持ち、それ以外は標題へ
  // フォールバックする）
  headline: string;
  // 📝 本文（確率表のみの電文では ""）
  text: string;
}

// ------------------------------------------
// 🌊 潮位観測情報
// ------------------------------------------
// 📌 気象庁「潮位観測情報」の観測点ごとの最新値。河川・ダムと
// 同じ「最新値の参照データ」型で、観測点の数だけ常時存在し、
// 10分間隔で値が更新される（ハブ側の仕様）。イベントの発生・
// 終了の概念はなく、基準潮位との位置づけ（standardState）の
// 遷移だけが節目になる

// 🌊 潮位の基準との位置づけ。区域に基準潮位が無い場合は
// "unknown"、基準未満は "below"、level4（警報級）以上は
// "above-level4"、level5（特別警報級）以上は "above-level5"
export type TideStandardState =
  'above-level5' | 'above-level4' | 'below' | 'unknown';

export interface TideEvent extends AtlasEventBase {
  kind: 'tide';
  // 🔢 観測点コード（例: 函館 "102331"）。同一視キーは
  // "tide:<観測点コード>"
  stationCode: string;
  // 🗾 観測点名
  stationName: string;
  // 🏢 運営主体の種別コード（jma / phb / jcg など出典の表記）
  operatorType: string;
  // 🏢 運営主体名（気象庁 / 国土交通省港湾局 / 海上保安庁 など）
  operatorName: string;
  // 📍 住所（出典の表記のまま）
  address: string;
  // 📍 緯度・経度
  lat: number;
  lon: number;
  // 🏙️ 所在市町村コード（class20）と名称
  cityCode: string;
  cityName: string;
  // ⚠️ 高潮警報区域コード（class30）
  warningAreaCode: string;
  // ⚠️ 区域の基準潮位（cm）。level4 = 警報級、level5 = 特別
  // 警報級。区域に基準が無い場合は null
  standardLevel4Cm: number | null;
  standardLevel5Cm: number | null;
  // ⚠️ 最新潮位と基準の位置づけ
  standardState: TideStandardState;
  // 🕐 最新の観測時刻（ISO 8601）
  observedAt: string;
  // 🔢 最新の観測潮位（cm、観測点の基準面。多くは TP）
  levelCm: number;
  // 🔢 最新の天文潮位（cm。観測潮位 − 偏差で復元した値）
  astroCm: number;
  // 🔢 最新の潮位偏差（cm）
  departureCm: number;
  // 🔢 その日（JST）の最大の観測潮位（cm）
  maxLevelCm: number;
  // 🔢 その日（JST）の最大の潮位偏差（cm）
  maxDepartureCm: number;
  // 🕐 代表時刻（= observedAt）
  time: string;
  // 🌐 出典（観測値 JSON）の URL
  sourceUrl: string;
}

// ------------------------------------------
// 🚗 交通量異常
// ------------------------------------------
// 📌 国土交通省「交通量API」（xROAD）の常時観測交通量（5分値、
// 参考値）を、観測点・方向ごとの平常値（日別中央値の中央値）と
// 比べて検知した「交通量の異常な落ち込み」。平常比（ratio）が
// 0.4 以下に落ちた状態が2スロット（10分）続いた時点で発火し、
// 発火しなくなった観測点・方向は released: true で1回だけ
// 届く（有効集合型。検知とベースライン保持はハブ側）。渋滞そのものではなく、上流の通行止め・
// 重大事故・深刻な渋滞を示唆する代理指標であるため、表示は
// 「交通量の異常な落ち込み」に留め、原因を断定しない。
// 📌 交通量API は観測点の道路名・所在地名を返さないため、
// roadName / municipality は現状は常に null（観測点マスターの
// 整備はハブ側の別課題）。表示できるのは観測点コードと座標
// だけであり、「どこの道路か」はマスター整備後に強くなる

export interface TrafficAnomalyEvent extends AtlasEventBase {
  kind: 'traffic-anomaly';
  // 🔢 常時観測点コード（例: "3310920"）。同一視キーは
  // "traffic-anomaly:<観測点コード>:<方向>:<継続開始スロット>"
  pointId: string;
  // 📌 異常の方向（"up" = 上り / "down" = 下り）
  direction: 'up' | 'down';
  // 🛣️ 路線名（観測点マスターがある場合のみ。現状は常に null）
  roadName: string | null;
  // 🏙️ 所在市町村（同上。現状は常に null）
  municipality: string | null;
  // 📍 緯度・経度
  lat: number;
  lon: number;
  // 📌 観測レイヤ（"counter" = 常設トラカン / "cctv" = CCTV）
  layer: 'counter' | 'cctv';
  // 📌 道路種別コード（"3" = 一般国道。ハブの取得フィルタが
  // 一般国道だけを対象にするため、届くのは当面 "3" のみ）
  roadType: string;
  // 🔢 最新スロットの観測交通量（台/5分）
  observedVolume: number;
  // 🔢 平常時交通量（日別中央値の中央値、台/5分）
  typicalVolume: number;
  // 🔢 平常比（observedVolume / typicalVolume、小数第3位まで）
  ratio: number;
  // 🔢 ベースラインの母数（5分値の総数と日数）
  baselineSamples: number;
  baselineDays: number;
  // 🕐 落ち込みの継続開始時刻（ISO 8601）
  streakStartAt: string;
  // 🔢 継続スロット数（1スロット = 5分）
  streakSlots: number;
  // 🕐 最新スロットの観測時刻（ISO 8601）
  observedAt: string;
  // 📌 解除イベント（配信専用で保存されない）かどうか
  released: boolean;
  // 🕐 代表時刻（= observedAt）
  time: string;
  // 🌐 出典（この観測点・時刻の交通量API リクエスト）の URL
  sourceUrl: string;
}

// ------------------------------------------
// 📡 自動通知の対象になるイベント（ATLAS の全28種別）
// ------------------------------------------
export type NotifiableEvent =
  | QuakeEvent
  | EewEvent
  | TsunamiEvent
  | WarningEvent
  | TyphoonEvent
  | FloodEvent
  | SedimentEvent
  | TornadoEvent
  | RecordRainEvent
  | LinearRainEvent
  | VolcanoEvent
  | RiverEvent
  | DamEvent
  | HeatEvent
  | EvacuationEvent
  | QuakeAdvisoryEvent
  | WeatherInfoEvent
  | PowerOutageEvent
  | TelecomOutageEvent
  | RoadClosureEvent
  | LightningEvent
  | HazardRiskEvent
  | FdmaReportEvent
  | MarineWarningEvent
  | MarineForecastEvent
  | OutlookEvent
  | TideEvent
  | TrafficAnomalyEvent;

// 📌 自動通知の対象種別（フェーズ2で全種別に拡大）
export const NOTIFIABLE_KINDS: readonly EventKind[] = EVENT_KINDS;

export function isNotifiableEvent(e: AtlasEventBase): e is NotifiableEvent {
  return (NOTIFIABLE_KINDS as readonly string[]).includes(e.kind);
}

// 🆔 通知の同一性キー。安定 ID（id）を持つイベントは ID で同一視し、
// 持たないハブのイベントだけ key で同一視する。ハブの key は発生
// 時刻などを埋め込むため、統合で発表の新しい側へ付け替わることが
// ある（実例: 伊勢湾 M2.6 で発生 00:00 → 00:01 へ付け替わり、
// キーで重複排除すると同じ地震を2回投稿してしまう）。ID は
// 付け替わらないため、キー変更だけでは別イベント
// にならない
/* ------------------
   集約DTOのキーの接頭辞。タイル・市区町村単位の複数イベントを
   県単位などへ畳んだ集約DTOは、idに最新メンバーのidを引き継ぐ
   ため、idが付け替わるたびに未見扱いになって再投稿される。
   集約キーを持つイベントはキーで同一視する（停電の集約も同じ）。
   ------------------ */
export const AGGREGATE_KEY_PREFIXES: readonly string[] = [
  'sediment-tile:',
  'flood-tile:',
  'lightning:',
  'power-outage:',
];

export function eventIdentity(e: AtlasEventBase): string {
  if (
    typeof e.key === 'string' &&
    AGGREGATE_KEY_PREFIXES.some(prefix => e.key.startsWith(prefix))
  ) {
    return e.key;
  }
  return typeof e.id === 'string' && e.id !== '' ? e.id : e.key;
}

// ------------------------------------------
// 🌏 地震関連の臨時・解説情報
// ------------------------------------------
// 📌 南海トラフ地震臨時情報・関連解説情報、北海道・三陸沖後発地震
// 注意情報を1種別にまとめ、系統は category で区別する（ハブの作法）
export type QuakeAdvisoryCategory =
  'nankai-temporary' | 'nankai-commentary' | 'hokkaido-sanriku';

export interface QuakeAdvisoryEvent extends AtlasEventBase {
  kind: 'quake-advisory';
  // 📌 電文の系統
  category: QuakeAdvisoryCategory;
  // 📌 臨時情報のキーワード（VYSE50 のみ。それ以外は null）
  keyword: string | null;
  // 🏢 発表官署
  office: string;
  // 📢 標題
  title: string;
  // 📢 見出し文
  headline: string;
  // 📝 本文
  text: string;
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（= reportDatetime）
  time: string;
}

// ------------------------------------------
// 🌦️ 気象情報
// ------------------------------------------
export type WeatherInfoCategory =
  | '大雨'
  | '大雪・暴風雪'
  | '台風'
  | '高温'
  | '低温'
  | '少雨'
  | '早期天候'
  | 'その他';

export interface WeatherInfoEvent extends AtlasEventBase {
  kind: 'weather-info';
  // 🏢 発表官署
  office: string;
  // 📢 標題
  title: string;
  // 📌 分類（標題のキーワードから導出）
  category: WeatherInfoCategory;
  // 📍 対象地域
  areas: string[];
  // 🕐 発表日時（ISO 8601 原表記）
  reportDatetime: string;
  // 🕐 代表時刻（= reportDatetime）
  time: string;
  // 📢 見出し文
  headline: string;
  // 📝 本文
  text: string;
}

// ------------------------------------------
// 🔌 停電情報
// ------------------------------------------
export type PowerOutageTransition =
  'occurred' | 'grew' | 'shrank' | 'changed' | 'recovered';

export interface PowerOutageDistrict {
  name: string;
  households: number | null;
  householdsLabel: string;
  lessThan: boolean;
}

export interface PowerOutageMunicipality {
  name: string;
  households: number | null;
  householdsLabel: string;
  lessThan: boolean;
  districts?: PowerOutageDistrict[];
}

// 🏢 停電情報の事業者識別子（ハブの PowerOutageUtilityId と同値集合）
export type PowerOutageUtilityId =
  | 'tepco-pg'
  | 'hepco-nw'
  | 'tohoku-nw'
  | 'hokuriku-td'
  | 'chuden-pg'
  | 'chugoku-nw'
  | 'yonden-td'
  | 'kyuden-td'
  | 'kansai-td'
  | 'okiden';

export interface PowerOutageEvent extends AtlasEventBase {
  kind: 'power-outage';
  // 🏢 事業者識別子
  utilityId: PowerOutageUtilityId;
  // 🏢 事業者名（表示用）
  utilityName: string;
  // 📍 都道府県コード（2桁）
  prefCode: string;
  // 📍 都道府県名
  prefName: string;
  // 🔌 状態（recovered は配信専用）
  status: 'ongoing' | 'recovered';
  // 🏙️ 停電中の市区町村
  municipalities: PowerOutageMunicipality[];
  // 🔢 県内の合計停電戸数。数値が1件も取れない場合は null
  totalHouseholds: number | null;
  // 🏷️ 合計の表示用文字列（合計が null の場合は ""）
  totalHouseholdsLabel: string;
  // 🕐 出典データの時点（ISO 8601）。無ければ null
  reportedAt: string | null;
  // 🕐 代表時刻（= reportedAt。無い場合は ""）
  time: string;
  // 🌐 出典ページの URL
  sourceUrl: string;
  // 🔄 遷移の注記（ハブが配信時にだけ付ける）
  transition?: PowerOutageTransition | null;
}

// ------------------------------------------
// 📶 通信障害情報
// ------------------------------------------
// 📶 通信事業者の識別子（ハブの TelecomCarrierId と同値集合。
// 楽天モバイルの識別子はハブ側の値どおり "rakuten"）
export type TelecomCarrierId = 'docomo' | 'rakuten' | 'softbank';

// 📶 通信障害の状態（ハブの TelecomOutageStatus と同値集合。
// degraded = ご利用しづらい、down = ご利用いただけない、
// recovered = 復旧で配信専用）
export type TelecomOutageStatus = 'degraded' | 'down' | 'recovered';

export interface TelecomOutageArea {
  // 📍 エリア表記（docomo は都道府県名、それ以外は詳細ページの行）
  name: string;
  // 📶 県単位の状態（docomo のみが持つ）
  status?: 'degraded' | 'down';
}

export interface TelecomOutageEvent extends AtlasEventBase {
  kind: 'telecom-outage';
  // 📶 通信事業者識別子
  carrier: TelecomCarrierId;
  // 📶 事業者名（表示用）
  carrierName: string;
  // 📶 状態（recovered は配信専用）
  status: TelecomOutageStatus;
  // 📍 影響エリア（影響があるものだけ）
  areas: TelecomOutageArea[];
  // 🕐 障害の発生時刻（ISO 8601）。出典に無い場合は null
  startedAt: string | null;
  // 🕐 復旧時刻（ISO 8601。復旧イベントでのみ）。無ければ null
  endedAt: string | null;
  // 📝 概要（事実のみの短い抜粋。ハブ側で上限300字）
  detail: string;
  // 🕐 出典の掲載・更新日（ISO 8601）。docomo では null
  reportedAt: string | null;
  // 🕐 代表時刻（= startedAt。無い場合は reportedAt、それも無ければ ""）
  time: string;
  // 🌐 出典ページの URL
  sourceUrl: string;
}

// ------------------------------------------
// 🛣️ 道路規制情報
// ------------------------------------------
// 📌 国土交通省「道路情報提供システム」の通行規制一覧と NEXCO東日本
// の発表 RSS を単一の種別にまとめたもの（形の正本はハブ側の変換仕様）。スナップショット型（現在有効な通行止めの
// 全リスト）で、ハブの保持分は status: "active" のみ。
// "lifted" はハブが解除（取得に成功した都道府県・経路のリストから
// 消えた）を検知したときに作る配信専用の形で、保持はされない。
// 座標は出典のどちらにも無いため、地図は付けない（地震関連の
// 臨時・解説情報と同じテキストのみの扱い）
// 📌 通行止めの原因分類（出典の原因表記から導出。元表記は causeText）
export type RoadClosureCategory =
  | 'accident' // 事故
  | 'debris' // 落下物
  | 'vehicle' // 故障車
  | 'emergency-work' // 緊急工事・災害復旧工事など
  | 'weather-disaster' // 気象・災害（積雪・凍結・土砂崩れ等）
  | 'planned-work' // 計画工事・作業
  | 'other'; // その他・不明

// 📌 どちらの提供元から来たか。封筒の source（経路）は両提供元とも
// "mlit-road" で単一に扱われる
export type RoadClosureProvider = 'mlit' | 'nexco-east-rss';

// 📌 道路種別（MLIT 一覧のグルーピングに対応）
export type RoadClass = 'expressway' | 'national' | 'prefectural';

export interface RoadClosureEvent extends AtlasEventBase {
  kind: 'road-closure';
  // 📌 提供元（mlit = 道路情報提供システムの一覧、
  // nexco-east-rss = ドラぷら発表 RSS）
  provider: RoadClosureProvider;
  // 🏢 管理者表記。MLIT は一覧のグルーピングからの導出（国道は
  // 「国土交通省」、高速道路（国交省分）は「国土交通省（高速道路）」、
  // 都道府県道は都道府県名）で、実際の道路管理者と異なる場合が
  // ある近似。RSS は「NEXCO東日本」
  administrator: string;
  // 🛣️ 路線名（例: 国道4号 / 道道3号 札幌夕張線 / 東北自動車道）
  roadName: string;
  // 🔢 路線番号（E5 等。RSS 由来のみ、MLIT 由来は null）
  routeCode: string | null;
  // 🧭 方向（上り / 下り / 両方向 等）。MLIT 一覧表に記載が無いため
  // MLIT 由来は null、RSS はタイトルから抽出する
  direction: string | null;
  // 📍 区間表記（"<開始地点>～<終了地点>"。地点型は地点のみ）
  section: string;
  // 📍 区間開始地点（RSS で抽出できない場合は null）
  sectionStart: string | null;
  // 📍 区間終了地点（同上）
  sectionEnd: string | null;
  // 📌 原因分類（causeText からの導出）
  category: RoadClosureCategory;
  // 📝 出典の原因表記そのまま
  causeText: string;
  // 📌 通行止めの状態。保持されるのは常に "active" で、"lifted" は
  // ハブが解除を検知したときに作る配信専用の形
  status: 'active' | 'lifted';
  // 🕐 規制開始日時（ISO 8601 JST）。RSS 由来は null
  startedAt: string | null;
  // 🕐 規制解除予定日時（ISO 8601 JST）。未定は null
  liftPlannedAt: string | null;
  // 🕐 発表時刻（RSS の pubDate。MLIT 由来は null）
  announcedAt: string | null;
  // 📍 都道府県名（JIS 順の正式名）。RSS 由来は null
  prefecture: string | null;
  // 📌 道路種別。RSS 由来は "expressway"
  roadClass: RoadClass | null;
  // ❄️ 冬期通行規制（冬期通行止め）の一覧由来かどうか（MLIT）
  winter: boolean;
  // 📏 規制延長（km）。RSS 由来は null
  lengthKm: number | null;
  // 📝 備考（MLIT 一覧の備考欄。空欄は null）
  note: string | null;
  // 📰 見出し（MLIT は組み立て、RSS は発表タイトルそのまま）
  title: string;
  // 🕐 代表時刻（= startedAt ?? announcedAt ?? 取得時刻。ISO 8601）
  time: string;
  // 🔗 出典 URL（MLIT は地域別一覧ページ、RSS は発表記事）
  sourceUrl: string;
}

// ------------------------------------------
// 📡 ATLAS の状態（GET /v1/status の応答）
// ------------------------------------------
export interface AtlasStatus {
  // 📌 正常かどうか
  ok: boolean;
  // 📌 サービス名
  service: string;
  // 📌 バージョン
  version: string;
  // 🚨 EEW 配信を行っているかどうか
  eewDelivery: boolean;
  // 🔢 接続中の SSE クライアント数
  sseClients: number;
  // 🔢 種別ごとの保持件数
  counts: Record<string, number>;
  // 📡 取り込みが確認できた全経路（status では経路ごとの状態）
  sources: Record<string, {lastSuccessAt?: string; lastEventAt?: string}>;
}

// ------------------------------------------
// 📦 マスターデータの索引エントリ
// ------------------------------------------
export interface MasterDatasetInfo {
  // 📌 名称
  name: string;
  // 🔢 件数。未取得の場合は null
  count: number | null;
  // 🕐 生成時刻。未取得の場合は null
  generatedAt: string | null;
  // 📌 取得可能かどうか
  available: boolean;
}
