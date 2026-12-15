// ==========================================
// 📌 有効集合・遷移の状態トラッカー
// ==========================================
import {classifyRegion} from './regions.js';
import {isMarineWindWarning, marineWarningRank} from './marine.js';
import {eventIdentity} from './types.js';
import type {
  AtlasEventBase,
  DamEvent,
  FdmaReportEvent,
  FloodEvent,
  HazardRiskEvent,
  HeatEvent,
  LightningEvent,
  MarineWarningEvent,
  OutlookEvent,
  PowerOutageEvent,
  QuakeEvent,
  RiverEvent,
  RoadClosureEvent,
  SedimentEvent,
  TelecomOutageEvent,
  TelecomOutageStatus,
  TideEvent,
  TideStandardState,
  TrafficAnomalyEvent,
  WarningEvent,
  WeatherInfoEvent,
} from './types.js';

// 🔄 有効集合型・遷移型の種別について、Bot 側で前回状態を保持して
// 「通知すべき変化か」を判定するトラッカー。
//
// ATLAS の意味論（API.md §3）:
// - warning / sediment / heat は「現在有効な集合」で、解除は SSE
//   でのみ released=true のイベントとして1回だけ届く（保持されない）
// - river は levelState の遷移時だけ SSE に push される
//
// 通知方針:
// - warning: 発表（区域の新規出現）と切替（最大重要度の変化、または
//   警報級（severity 3 以上）の構成変化）を通知する。個別地域の解除は
//   通知せず、発表中の区域が全て解除された時点で全解除を1件だけ
//   通知する
// - sediment: 発表（市町村の新規追加）のみ通知し、全解除は1件に
//   まとめる。続報（見出しの更新）は通知しない。危険度分布
//   タイルの県単位集約（key が sediment-tile: で始まるもの）は
//   スナップショット型で、レベル上昇と対象（都道府県・市町村名）
//   の変化だけを続報として通知し、レベル・対象が変わらない
//   更新とレベル低下は抑える
// - heat: 発表とレベルの変化を通知し、全解除は1件にまとめる
// - lightning: 県単位の有効集合。5分間隔で点滅するため、新規発生・
//   活動度3以上への上昇・全解除だけを通知し、1〜2の変動と同程度の
//   続報・低下は抑える。個別県の解除は通知しない
// - hazard-risk: 県単位の有効集合。10分間隔の実況で、危険度2〜3
//   の変動は警報系と同時に出て重なるため、新規発生・危険度4以上
//   への上昇・全解除だけを通知し、2〜3の変動と同程度の続報・
//   低下は抑える。個別県の解除は通知しない
// - fdma-report: 災害単位の最新値型。新規災害（初回検知）と、
//   被害数値（合計行）が前回から変わった報だけを通知し、数値の
//   変わらない報数の更新は抑える。最終報（確定報）の印は
//   ペイロードに無いため、到着時点での最終報の検知はせず、
//   数値が変わった報を通すことで実質的な最終値も届ける
//
// - marine-warning: 官署（系列）単位のスナップショット型。
//   電文ごとに発表中の警報一式が届くため、前回スナップショット
//   と比べて、海域の新規発表・警報種別の新規追加（格上げを
//   含む）・全解除だけを通知し、個別の解除・格下げ・同内容の
//   続報は抑える
// - outlook: 発表単位のテキスト型。系列（系統＋官署＋標題＋
//   対象周期）の初回だけを通知し、同じ周期の再発表・訂正は
//   抑える。早期注意情報（possibility）は定時電文として全官署
//   から1日3回出る常設型で節目にならないため通知しない
//
// - tide: 観測点ごとの最新値型（参照データ）。発生・終了の
//   概念が無いため、観測点ごとの standardState（基準潮位との
//   位置づけ）の遷移だけを節目とする: 警報級以上への上昇
//   （初回の超過と、警報級→特別警報級への格上げ）と、超過を
//   見ていた観測点が基準未満へ戻った回復だけを通知し、同程度
//   の更新・格下げ・通常の満干潮は抑える
// - traffic-anomaly: 観測点・方向ごとの有効集合型。ハブ側の
//   発火条件（平常比0.4以下が2スロット継続）そのものが節目
//   であるため、発火と、発火を見ていた観測点・方向の解消
//   だけを通知し、継続中の更新は抑える
// - river: 氾濫注意水位超過以上（stateSeverity 2 以上）への「悪化」
//   だけを通知する。低下・回復は通知しない。観測所ごとに3時間の
//   クールダウンを持ち、氾濫危険以上（4 以上）への到達だけは
//   クールダウン中でも即時に通知する（
//   通知の集約は notify.ts 側のバッチが担う）。雨量観測所は
//   levelState の概念が無く（平常/欠測のみ）、結果として通知されない
// - dam: 放流の開始（非放流→放流）だけを通知する。放流の継続中の
//   更新と放流の停止は通知しない。ダムごとに3時間のクールダウンを
//   持ち、停止→開始の繰り返しでもクールダウン中は再通知しない
//
// - flood: 指定河川洪水予報は予報（官署・河川・区域）ごとの同一性
//   を持ち、深刻度の遷移で届く。初回発表と悪化だけを通知し、同程度
//   の続報と低下は抑える。解除は系列の締めとして1件だけ通知する。
//   予報ごとに3時間のクールダウンを持ち、氾濫危険以上（4 以上）
//   への到達と解除はクールダウン中でも即時に通知する
//   （河川ポリシーの洪水予報版）
// - weather-info: 気象情報は発表ごとに別イベント（キーは発表日時
//   を含む）として届くため、同一性では系列を追えない。系列
//   （発表官署＋標題。標題は同じ現象の続報で安定する）ごとに最終
//   通知時刻を持ち、クールダウン（既定3時間）内の続報は抑える。
//   系列の初回は即時に通知する
// - telecom-outage: 発生（初回検知）・悪化（degraded → down）・
//   復旧（recovered）だけを通知し、状態不変の更新（エリアだけの
//   変動を含む）と復旧に届かない改善（down → degraded）は抑える。
//   ハブは停電情報のような transition 注釈を通信障害には付けない
//   ため、前回状態は Bot 側で保持して比較する
// - road-closure: 通行止めの開始（初回検知）と解除（status:
//   "lifted"）だけを通知し、内容の更新（解除予定の変更など）は
//   通知しない。ハブはスナップショット型で SSE 再生からこの種別を
//   除外するため、再起動後に継続中の規制の更新が「初回」として
//   届くことがある。その誤認を防ぐため、規制開始から60分以上
//   経った規制の初回検知は通知しない（地震の古さガードと同じ
//   作法。その規制の解除も通知されない）。開始を見ていない規制の
//   解除は通知しない（洪水予報と同じ）。投稿の集約（都道府県
//   単位のバッチ）は notify.ts 側が担う
// - quake: 発生から60分以上経ったイベントは、初回検知では通知せず
//   記録だけし、更新は記録済みの最大震度を上回った場合だけ通知する
//   （古い電文の再配信が updatedAt を進めて届いても、新規通知として
//   再投稿しないための Bot 側ガード。）
// - quake（国外）: 千島・カムチャツカと台湾以外の国外地震は、
//   M7.0 以上か、津波の可能性が示されている場合だけ通知する
//   （日本語プロファイルの投稿ゲート。ハブの取り込み・保存、
//   日次まとめ、/quake 検索は対象外で、抑制したイベントも
//   集計・検索には残る）

export type TrackDecision =
  | {type: 'notify'; change: 'publish' | 'change'}
  | {type: 'skip'}
  | {type: 'all-released'};

const SKIP: TrackDecision = {type: 'skip'};

// 🚒 被害報の節目判定に使う署名の項目（合計行の被害数値13項目。
// 固定順で並べ、null は未報告として 0 と区別する）
const FDMA_DAMAGE_FIELDS = [
  'deaths',
  'deathsRelated',
  'missing',
  'injuredSerious',
  'injuredMinor',
  'injuredTotal',
  'humanTotal',
  'housesDestroyed',
  'housesHalfDestroyed',
  'housesFloodAbove',
  'housesFloodBelow',
  'housesPartial',
  'housesTotal',
] as const;

// 🚒 被害報の被害署名。合計行の13項目が1つでも変われば別署名に
// なる。都道府県行だけの変化は合計行へ反映されるため、判定は
// 合計行だけで足りる（同値の付け替えは数値の変化として現れない）
export function fdmaDamageSignature(e: FdmaReportEvent): string {
  const t = e.damage.total;
  return FDMA_DAMAGE_FIELDS.map(f => String(t[f])).join('/');
}

// 🚒 被害報トラッカーの保持上限（災害数）。ハブの保持上限
// （100件）を上回る余裕を持たせ、上限超過時は公表日時の古い
// 災害から間引く（間引かれた災害が再び現れた場合は新規災害と
// して通知される。消防庁の一覧に載る災害は常時30件程度で、
// 上限に届くのは異常時のみ）
const FDMA_REPORT_MAX_ENTRIES = 200;

// 🚢 海上警報の系列キー。電文は発表ごとに別イベント（キーは
// 発表日時を含む）として届くため、同一性では系列を追えない。
// 系列は「系統＋編集官署」で取る: 全般海上警報は気象庁本庁の
// 1系列、地方海上警報は官署ごとの系列になる。標題は官署と
// 対応するため系列キーには含めない（気象情報が官署＋標題で
// 取るのは、同じ官署が別地域の情報を同時に出すため。海上系は
// 官署ごとに担当海域が分かれており、官署で足りる）
export function marineWarningSeriesKey(
  e: Pick<MarineWarningEvent, 'category' | 'office'>,
): string {
  return `${e.category}\n${e.office}`;
}

// 🚢 海上警報スナップショット（海域 → 発表中の警報種別名の集合）。
// 電文の warnings から作る比較基準で、種別名の集合だけを持ち、
// 海域の和集合（areas）は warnings 側から導出できるため持たない
export function marineWarningSnapshot(
  e: Pick<MarineWarningEvent, 'warnings'>,
): Map<string, Set<string>> {
  const snapshot = new Map<string, Set<string>>();
  for (const w of e.warnings ?? []) {
    if (!w?.name) continue;
    for (const area of w.areas ?? []) {
      if (!area) continue;
      let names = snapshot.get(area);
      if (!names) {
        names = new Set();
        snapshot.set(area, names);
      }
      names.add(w.name);
    }
  }
  return snapshot;
}

// 🔭 長期見通しの系列キー。電文は発表ごとに別イベント（キー
// は発表日時を含む）として届くため、同一性では系列を追えない。
// 系列は「系統＋編集官署＋標題＋対象周期」で取る:
// - 系統と標題で製品を分ける。早期注意情報は標題が対象期間
//   （明日まで / 明後日まで / 明々後日以降）を含むため、並行
//   する対象期間の電文が別系列になる
// - 対象周期は targetDateTime（対象期間の開始・基準日）を正
//   とし、無ければ validUntil、それも無ければ発表日時で
//   代用する。季節予報は対象期間の開始、2週間気温予報は
//   基準日、早期天候情報は対象日が周期の同一性になる。同じ
//   周期の再発表・訂正は対象周期が同じため同一系列に寄る
export function outlookSeriesKey(
  e: Pick<
    OutlookEvent,
    | 'category'
    | 'office'
    | 'title'
    | 'targetDateTime'
    | 'validUntil'
    | 'reportDatetime'
  >,
): string {
  const cycle = e.targetDateTime ?? e.validUntil ?? e.reportDatetime;
  return `${e.category}\n${e.office}\n${e.title}\n${cycle}`;
}

// 🔭 長期見通しトラッカーの保持上限（系列数）。2週間気温予報
// が1日2系列、季節予報が週次で数十系列を積むため、ハブの
// 保持（72時間）から再構築できる範囲を大きく上回る余裕を
// 持たせる。上限超過時は古い系列から間引く（間引かれた系列
// の同じ周期の再発表は初回として再通知されうるが、周期の
// 残り時間内に上限へ達する運用は想定しない）
const OUTLOOK_MAX_SERIES = 1000;

// 🌊 潮位の基準との位置づけの段階（遷移判定用）。基準潮位は
// ハブが区域ごとに持つ公式値（standardLevel4Cm /
// standardLevel5Cm）で、位置づけ（standardState）もハブが
// 判定済みのため、Bot 側は閾値を独自に作らず状態の順序だけ
// を使う。"below"（基準未満）と "unknown"（区域に基準が無い）は
// ともに「超過していない」として同じ段階に置く（回復の通知は
// "below" への遷移でだけ出し、"unknown" への遷移は基準の
// 有無の変化として静かに記録だけする。applyTide 参照）
export function tideStandardRank(state: TideStandardState): number {
  switch (state) {
    case 'above-level5':
      return 2;
    case 'above-level4':
      return 1;
    default:
      return 0;
  }
}

// 📶 通信障害の深刻度（状態比較用。recovered は配信専用の終端で
// 深刻度比較の対象にしない）
const TELECOM_SEVERITY: Record<'degraded' | 'down', number> = {
  degraded: 1,
  down: 2,
};

// 📶 通信障害情報の通知要否。前回状態
// （previousStatus、初回検知では undefined / null）との比較で決める:
// - 復旧（recovered）は常に通知する
// - 初回検知（発生）と、復旧後に同じキーで再び現れた場合は通知する
// - 悪化（degraded → down）は通知する
// - 状態不変の更新（エリアだけの変動を含む）と、復旧に届かない
//   改善（down → degraded）は通知しない
export function telecomOutageShouldNotify(
  event: Pick<TelecomOutageEvent, 'status'>,
  previousStatus?: TelecomOutageStatus | null,
): boolean {
  if (event.status === 'recovered') return true;
  if (
    previousStatus === undefined ||
    previousStatus === null ||
    previousStatus === 'recovered'
  )
    return true;
  return TELECOM_SEVERITY[event.status] > TELECOM_SEVERITY[previousStatus];
}

// 🕐 地震の古さガードの境界（発生からこの時間以上経ったイベントは
// 「古いイベント」として扱う。ちょうど60分は古い側に倒す）
export const STALE_QUAKE_MS = 60 * 60 * 1000;

// ------------------------------------------
// 🌊 河川・ダムの通知量抑制ポリシー
// ------------------------------------------
// 🌊 河川は観測所数が1万を超え、雨のたびに観測所ごとの遷移投稿が
// チャンネルを埋めるため、「悪化だけ・下限つき・クールダウンつき・
// 水系単位の集約」で量を絞る。ダムも放流の開始だけに絞る。値は
// 既定を正とし、環境変数で上書きできる（運用調整用）。
export interface RiverDamPolicy {
  // ⚠️ 河川: この深刻度未満への悪化は通知しない（2 = 氾濫注意）
  riverMinSeverity: number;
  // ⚠️ 河川: この深刻度以上への到達はクールダウン中でも即時に
  // 通知する（4 = 氾濫危険。5 = 氾濫発生も含む）
  riverTopSeverity: number;
  // 🕐 河川: 観測所ごとの通知クールダウン（ミリ秒）
  riverCooldownMs: number;
  // 🕐 河川: 同一水系の悪化を1件へ集約する窓（ミリ秒。notify.ts
  // のバッチが使う）
  riverBatchWindowMs: number;
  // 🕐 ダム: ダムごとの放流開始通知のクールダウン（ミリ秒）
  damCooldownMs: number;
}

export const DEFAULT_RIVER_DAM_POLICY: RiverDamPolicy = {
  riverMinSeverity: 2,
  riverTopSeverity: 4,
  riverCooldownMs: 3 * 60 * 60 * 1000,
  riverBatchWindowMs: 60 * 1000,
  damCooldownMs: 3 * 60 * 60 * 1000,
};

// 📌 環境変数からポリシーを読む。不正値（数値でない・負数）は
// 既定へ倒す（設定ミスで通知が止まる／氾濫する事態を避ける）
export function riverDamPolicyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RiverDamPolicy {
  const num = (name: string, fallback: number): number => {
    /*
     * ------------------
     * 空文字は0ではなく未設定として既定へ倒す
     * ------------------
     */
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  return {
    riverMinSeverity: num(
      'RIVER_MIN_SEVERITY',
      DEFAULT_RIVER_DAM_POLICY.riverMinSeverity,
    ),
    riverTopSeverity: num(
      'RIVER_TOP_SEVERITY',
      DEFAULT_RIVER_DAM_POLICY.riverTopSeverity,
    ),
    riverCooldownMs: num(
      'RIVER_COOLDOWN_MS',
      DEFAULT_RIVER_DAM_POLICY.riverCooldownMs,
    ),
    riverBatchWindowMs: num(
      'RIVER_BATCH_WINDOW_MS',
      DEFAULT_RIVER_DAM_POLICY.riverBatchWindowMs,
    ),
    damCooldownMs: num(
      'DAM_COOLDOWN_MS',
      DEFAULT_RIVER_DAM_POLICY.damCooldownMs,
    ),
  };
}

// ------------------------------------------
// 🌦️ 洪水予報・気象情報の通知量抑制ポリシー
// ------------------------------------------
// 🌦️ 洪水予報と気象情報は、河川・ダムの抑制が入る前はトラッカーを
// 通らず、続報のたびに全件投稿されていた。方針は河川・ダムと同じ
// 「節目だけ・下限つき・クールダウンつき・最上位は即時」に揃える。
// 値は既定を正とし、環境変数で上書きできる（運用調整用）。
export interface InfoPolicy {
  // ⚠️ 洪水予報: この深刻度未満への悪化（と初回発表）は通知しない
  // （2 = 氾濫注意情報。1 は種別名から推定できなかった場合の値）
  floodMinSeverity: number;
  // ⚠️ 洪水予報: この深刻度以上への到達はクールダウン中でも即時に
  // 通知する（4 = 氾濫危険情報。5 = 氾濫発生情報も含む）
  floodTopSeverity: number;
  // 🕐 洪水予報: 予報ごとの通知クールダウン（ミリ秒）
  floodCooldownMs: number;
  // 🕐 気象情報: 系列（発表官署＋標題）ごとの通知クールダウン
  // （ミリ秒）。系列の初回はクールダウンの対象外（即時に通知する）
  weatherInfoCooldownMs: number;
}

export const DEFAULT_INFO_POLICY: InfoPolicy = {
  floodMinSeverity: 2,
  floodTopSeverity: 4,
  floodCooldownMs: 3 * 60 * 60 * 1000,
  weatherInfoCooldownMs: 3 * 60 * 60 * 1000,
};

// 📌 環境変数からポリシーを読む。不正値の扱いは RiverDamPolicy と
// 同じ（数値でない・負数は既定へ倒す）
export function infoPolicyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): InfoPolicy {
  const num = (name: string, fallback: number): number => {
    /*
     * ------------------
     * 空文字は0ではなく未設定として既定へ倒す
     * ------------------
     */
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  return {
    floodMinSeverity: num(
      'FLOOD_MIN_SEVERITY',
      DEFAULT_INFO_POLICY.floodMinSeverity,
    ),
    floodTopSeverity: num(
      'FLOOD_TOP_SEVERITY',
      DEFAULT_INFO_POLICY.floodTopSeverity,
    ),
    floodCooldownMs: num(
      'FLOOD_COOLDOWN_MS',
      DEFAULT_INFO_POLICY.floodCooldownMs,
    ),
    weatherInfoCooldownMs: num(
      'WEATHER_INFO_COOLDOWN_MS',
      DEFAULT_INFO_POLICY.weatherInfoCooldownMs,
    ),
  };
}

// 🌦️ 気象情報の系列キー。イベントのキーは発表日時を含むため
// 同じ現象の続報でも別イベントになり、同一性では系列を追えない。
// 系列は「発表官署＋標題」で取る: 標題（例「大雨に関する福岡県
// 気象情報」）は同じ現象の続報では安定し、号数は見出し・本文側に
// あるため標題には混ざらない。分類より細かく取るのは、同じ官署が
// 別地域の同分類の情報を同時に出した場合に、片方の初回を別系列の
// 続報として抑えてしまわないため（落とさない側に倒す）
export function weatherInfoSeriesKey(
  e: Pick<WeatherInfoEvent, 'office' | 'title'>,
): string {
  return `${e.office}\n${e.title}`;
}

// ------------------------------------------
// 🌍 国外地震の投稿ゲート
// ------------------------------------------
// 🌍 影響の無い遠方の地震まで投稿されていたため、日本語プロファイル
// の投稿だけを地域と規模で絞る。千島・カムチャツカと台湾は日本への
// 影響が近いため全件投稿し、それ以外の地域は規模の下限
// （既定 M7.0）以上か、津波の可能性が示されている場合だけ投稿する。
// 下限は気象庁「遠地地震に関する情報」の発表基準（M7.0 以上）に
// 合わせた。
// 値は既定を正とし、環境変数で上書きできる（運用調整用）。
export interface ForeignQuakePolicy {
  // 🌍 免除地域以外の国外地震を投稿するマグニチュードの下限
  minMagnitude: number;
}

export const DEFAULT_FOREIGN_QUAKE_POLICY: ForeignQuakePolicy = {
  minMagnitude: 7.0,
};

// 📌 環境変数からポリシーを読む。不正値の扱いは他のポリシーと同じ
// （数値でない・負数は既定へ倒す）
export function foreignQuakePolicyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ForeignQuakePolicy {
  const raw = env['FOREIGN_QUAKE_MIN_MAGNITUDE']?.trim();
  const v = raw ? Number(raw) : Number.NaN;
  return {
    minMagnitude:
      Number.isFinite(v) && v >= 0
        ? v
        : DEFAULT_FOREIGN_QUAKE_POLICY.minMagnitude,
  };
}

// 🌊 津波の可能性が「示されている」と言える tsunamiKind の値。
// 語彙は閉じた集合で、国外経路（USGS / EMSC / BMKG /
// CWA）が出すのは {None, Warning, Unknown} のみであり、可能性を
// 明確に示すのは Warning だけ。国内経路の Forecast / Advisory も
// 可能性の明示なので含める。None（可能性なし）・NonEffective・
// Checking（調査中）・Unknown（不明）は「示されている」とは
// 言えないため満たさない
const TSUNAMI_POTENTIAL_KINDS: ReadonlySet<string> = new Set([
  'Warning',
  'Advisory',
  'Forecast',
]);

// 🌍 国外地震を投稿するか（日本語プロファイルの投稿ゲート）。
// 国内地震は常に対象外（true）。地域分類は regions.ts の
// classifyRegion（震源座標）で取る
export function foreignQuakeShouldNotify(
  e: Pick<QuakeEvent, 'foreign' | 'lat' | 'lon' | 'magnitude' | 'tsunamiKind'>,
  policy: ForeignQuakePolicy = DEFAULT_FOREIGN_QUAKE_POLICY,
): boolean {
  if (!e.foreign) return true;
  const region = classifyRegion(e.lat, e.lon);
  // 📌 千島・カムチャツカと台湾は全件投稿する
  if (region === 'kamchatka-kuril' || region === 'taiwan') return true;
  if (e.magnitude !== null && e.magnitude >= policy.minMagnitude) return true;
  return TSUNAMI_POTENTIAL_KINDS.has(e.tsunamiKind);
}

// ------------------------------------------
// 🛣️ 道路規制情報の通知量抑制ポリシー
// ------------------------------------------
// 🛣️ 道路規制情報は全国で常時1,200件規模のスナップショットであり、
// 降雪や冬期通行止めの一覧切替では同じポーリングで数十〜数百件の
// 開始が同時に届く。節目の判定（開始・解除だけ）と古さガードは
// トラッカーが担い、同時開始の束は河川と同じ「窓内の集約」で
// 1件にまとめる（集約自体は notify.ts のバッチが担い、ここは窓の
// 長さだけを持つ）。値は既定を正とし、環境変数で上書きできる
// （運用調整用）
export interface RoadClosurePolicy {
  // 🕐 道路規制: 同じ都道府県（グループ）・同じ状態の開始／解除を
  // 1件へ集約する窓（ミリ秒。notify.ts のバッチが使う）
  batchWindowMs: number;
}

export const DEFAULT_ROAD_CLOSURE_POLICY: RoadClosurePolicy = {
  batchWindowMs: 60 * 1000,
};

// ------------------------------------------
// 🚗 交通量異常の通知量抑制ポリシー
// ------------------------------------------
// 🚗 交通量異常は観測点・方向ごとの有効集合型で、発火そのもの
// が節目（平常比0.4以下が2スロット継続）であるため、節目の
// 判定はトラッカーの有効集合だけで足りる。ただし降雪・大規模
// 規制の発生時は多数の観測点が同時に発火しうるため、道路規制
// と同じ「窓内の集約」を notify.ts のバッチで担い、ここは窓の
// 長さだけを持つ。値は既定を正とし、環境変数で上書きできる
// （運用調整用）
export interface TrafficAnomalyPolicy {
  // 🕐 交通量異常: 同じ状態（発生／解消）の異常を1件へ集約
  // する窓（ミリ秒。notify.ts のバッチが使う）
  batchWindowMs: number;
}

export const DEFAULT_TRAFFIC_ANOMALY_POLICY: TrafficAnomalyPolicy = {
  batchWindowMs: 60 * 1000,
};

// 📌 環境変数からポリシーを読む。不正値の扱いは他のポリシーと同じ
// （数値でない・負数は既定へ倒す）
export function trafficAnomalyPolicyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): TrafficAnomalyPolicy {
  const raw = env['TRAFFIC_ANOMALY_BATCH_WINDOW_MS']?.trim();
  const v = raw ? Number(raw) : Number.NaN;
  return {
    batchWindowMs:
      Number.isFinite(v) && v >= 0
        ? v
        : DEFAULT_TRAFFIC_ANOMALY_POLICY.batchWindowMs,
  };
}

// 📌 環境変数からポリシーを読む。不正値の扱いは他のポリシーと同じ
// （数値でない・負数は既定へ倒す）
export function roadClosurePolicyFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RoadClosurePolicy {
  const raw = env['ROAD_CLOSURE_BATCH_WINDOW_MS']?.trim();
  const v = raw ? Number(raw) : Number.NaN;
  return {
    batchWindowMs:
      Number.isFinite(v) && v >= 0
        ? v
        : DEFAULT_ROAD_CLOSURE_POLICY.batchWindowMs,
  };
}

// 🕐 道路規制の古さガードの境界（規制開始からこの時間以上経った
// 規制は「継続中」として扱う。地震の古さガードと同じ60分）
export const STALE_ROAD_CLOSURE_MS = 60 * 60 * 1000;

// 🕐 規制の開始時刻（epoch ミリ秒）。MLIT 由来は startedAt、RSS
// 由来は announcedAt（発表時刻）で代表し、どちらも無ければ代表
// 時刻 time を使う（いずれも ISO 8601）。解釈できない場合は null
export function roadClosureStartedAtMs(
  e: Pick<RoadClosureEvent, 'startedAt' | 'announcedAt' | 'time'>,
): number | null {
  const text = e.startedAt ?? e.announcedAt ?? e.time;
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

// 🕐 地震の発生時刻（epoch ミリ秒）。表示（embeds/quake.ts）と同じく、
// 国外地震は originTime、国内地震は time を使う（どちらも JST 表記
// "YYYY/MM/DD HH:mm:ss"）。解釈できない場合は null を返す
export function quakeOccurredAtMs(
  e: Pick<QuakeEvent, 'time' | 'originTime' | 'foreign'>,
): number | null {
  const text = e.foreign && e.originTime ? e.originTime : e.time;
  const m = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(
    text ?? '',
  );
  if (!m) return null;
  return (
    Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6]),
    ) -
    9 * 60 * 60 * 1000
  );
}

interface WarningState {
  maxSeverity: number;
  // 🔄 警報級（severity 3 以上）の code+severity の集合（切替判定用）
  alertSet: string;
}

function alertSetOf(e: WarningEvent): string {
  return e.warnings
    .filter(w => w.severity >= 3)
    .map(w => `${w.code}:${w.severity}`)
    .sort()
    .join(',');
}

// ------------------------------------------
// 🧩 集約タイルイベントの同一性
// ------------------------------------------
// 🧩 危険度分布・雷ナウキャストのタイルはメッシュ単位で取り込まれ、
// 互換 API が県単位の集約 DTO 1件へ畳んで配信する。集約 DTO の
// key は集約単位（都道府県等）を表して安定する一方、id は集約
// メンバーのうち最新更新のものの id を引き継ぐため、スナップ
// ショットのたびに付け替わりうる。id で同一視すると、レベルも
// 対象も変わらない更新が毎回「新規」になって再投稿されるため、
// 集約 key を持つイベントだけは key で同一視する。対象は集約
// key の形が定まっている3種（土砂タイル sediment-tile:、洪水
// タイル flood-tile:、雷活動度 lightning:）に限る。電文由来の
// 同種別イベントは従来どおり安定 ID を正とする
function aggregateTileIdentity(
  e: AtlasEventBase,
  aggregatePrefix: string,
): string {
  return e.key.startsWith(aggregatePrefix) ? e.key : eventIdentity(e);
}

// 🏔️ 土砂災害の前回状態（対象の署名と、取り込み済みの最大レベル）。
// レベルは最大値で保持する: 低下した後に元のレベルへ戻る更新を
// 「上昇」として再通知しないため（地震の最大震度と同じ作法）
interface SedimentState {
  // 📍 対象の署名（都道府県名＋市町村名）
  target: string;
  // 🌧️ 取り込み済みの最大レベル（レベル不明の電文では null）
  maxLevel: number | null;
}

/* ------------------
   状態表の保持上限。系列キーは外部データ由来で際限なく増え
   うるため、上限を超えたら挿入順の古いものから間引く。
   間引かれた系列が再び現れた場合は初回として扱われるが、
   メモリを無制限に使うより安全側に倒す。
   ------------------ */
const STATE_MAX_ENTRIES = 5000;
const RIVER_MAX_ENTRIES = 20000;

function trimMap<K, V>(map: Map<K, V>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
}

function trimSet<T>(set: Set<T>, max: number): void {
  while (set.size > max) {
    const oldest = set.values().next();
    if (oldest.done) break;
    set.delete(oldest.value);
  }
}

// ------------------------------------------
// 📌 状態トラッカー本体
// ------------------------------------------
export class EventStateTracker {
  private warnings = new Map<string, WarningState>();
  private sediments = new Map<string, SedimentState>();
  private heats = new Map<string, number>();
  private lightnings = new Map<string, number>();
  private hazardRisks = new Map<string, number>();
  // 🚒 被害報の災害ごとの前回状態（被害署名と公表日時）。
  // メモリ上のみで、再起動すると再生分から再構築される
  private fdmaReports = new Map<
    string,
    {signature: string; publishedMs: number}
  >();
  // 🚢 海上警報の系列（系統＋官署）ごとの前回スナップショット
  // （海域 → 警報種別名の集合）。メモリ上のみで、再起動すると
  // 再生分から再構築される。全解除を取り込んだ系列は消す
  private marineWarnings = new Map<string, Map<string, Set<string>>>();
  // 🔭 長期見通しの通知済み系列（系列キー）。メモリ上のみで、
  // 再起動すると再生分から再構築される。早期注意情報の系列は
  // 保持しない（通知しないため）
  private outlooks = new Set<string>();
  // 🌊 潮位の観測点ごとの前回の基準段階（tideStandardRank）。
  // メモリ上のみで、再起動すると再生分から再構築される。
  // 観測点はハブの保持上限（200点）に収まる有限集合のため
  // 間引きは持たない
  private tides = new Map<string, number>();
  private rivers = new Map<string, number>();
  // 🌊 河川の観測所ごとの最終通知時刻（クールダウン判定用。通知が
  // 決まった時点で記録し、集約バッチの実送信は最大で窓の分だけ
  // 遅れる。メモリ上のみの保持で、再起動するとクールダウンは
  // 解け、再生分から前回深刻度だけが再構築される）
  private riverPosts = new Map<string, number>();
  // 🏞️ ダムごとの前回の放流状態と最終通知時刻（放流開始の判定と
  // クールダウン用。保持の作法は河川と同じ）
  private dams = new Map<string, boolean>();
  private damPosts = new Map<string, number>();
  // 🌊 洪水予報ごとの前回深刻度と最終通知時刻（河川と同じ保持の作法:
  // メモリ上のみ。解除を取り込んだら両方消し、同じ予報が再び現れた
  // ら新規の系列として扱えるようにする）
  private floods = new Map<string, number>();
  private floodPosts = new Map<string, number>();
  // 🌦️ 気象情報の系列（発表官署＋標題）ごとの最終通知時刻。気象情報
  // は発表ごとに別イベントで届くため、前回状態ではなく通知時刻だけ
  // を系列で持つ（メモリ上のみ。再起動するとクールダウンは解ける）
  private weatherInfoPosts = new Map<string, number>();
  // 📶 通信障害キーごとの前回状態（通知要否の比較基準。復旧を
  // 取り込んだら消し、同じキーの再発生を初回として扱えるようにする）
  private telecoms = new Map<string, TelecomOutageStatus>();
  // 🛣️ 道路規制の同一性ごとの「通行止め中」記録（開始・解除の節目
  // 判定用。メモリ上のみ。ハブはこの種別を SSE 再生から除外する
  // ため再起動では再構築できず、継続中の規制の初回誤認は古さ
  // ガードで防ぐ）
  private roadClosures = new Set<string>();
  // 🚗 交通量異常の「発火中」記録（観測点コード＋方向が単位。
  // イベントのキーは継続開始スロットを含むため、同一性は
  // 観測点・方向で持つ）。メモ上のみで、再起動すると再生分
  // から再構築される（有効集合型と同じ作法）
  private trafficAnomalies = new Set<string>();
  // 🌍 地震の同一性ごとの「取り込み済みの最大震度」（古さガードの比較
  // 基準。通知したものも、古くて記録だけにしたものも同じ基準で数える。
  // 同一性は安定 ID を正とする。types.ts の eventIdentity 参照）
  private quakes = new Map<string, number>();
  /*
   * ------------------
   * 停電の集約単位ごとの前回状態（transition欠落時の判定用）
   * ------------------
   */
  private powerOutages = new Map<
    string,
    {households: number | null; recovered: boolean}
  >();

  // 🕐 現在時刻の供給元（テストで時計を固定するために差し替え可能にする）
  constructor(
    private readonly now: () => number = () => Date.now(),
    // 🌊 河川・ダムの通知量抑制ポリシー
    readonly policy: RiverDamPolicy = DEFAULT_RIVER_DAM_POLICY,
    // 🌦️ 洪水予報・気象情報の通知量抑制ポリシー
    readonly infoPolicy: InfoPolicy = DEFAULT_INFO_POLICY,
    // 🛣️ 道路規制情報の通知量抑制ポリシー
    readonly roadPolicy: RoadClosurePolicy = DEFAULT_ROAD_CLOSURE_POLICY,
    // 🚗 交通量異常の通知量抑制ポリシー
    readonly trafficPolicy: TrafficAnomalyPolicy = DEFAULT_TRAFFIC_ANOMALY_POLICY,
  ) {}

  // 🔢 現在把握している有効件数（/status 等の診断用）
  get activeCounts(): {
    warning: number;
    sediment: number;
    heat: number;
    lightning: number;
    hazardRisk: number;
    fdmaReport: number;
    marineWarning: number;
    outlook: number;
    tide: number;
    trafficAnomaly: number;
  } {
    // 🌊 潮位は「現在、警報級以上の基準を超過している観測点数」
    // を数える（保持している観測点の総数ではない）
    let tide = 0;
    for (const rank of this.tides.values()) if (rank >= 1) tide++;
    return {
      warning: this.warnings.size,
      sediment: this.sediments.size,
      heat: this.heats.size,
      lightning: this.lightnings.size,
      hazardRisk: this.hazardRisks.size,
      fdmaReport: this.fdmaReports.size,
      marineWarning: this.marineWarnings.size,
      outlook: this.outlooks.size,
      tide,
      trafficAnomaly: this.trafficAnomalies.size,
    };
  }

  applyWarning(e: WarningEvent, replay: boolean): TrackDecision {
    if (e.released) {
      const had = this.warnings.delete(eventIdentity(e));
      if (!replay && had && this.warnings.size === 0)
        return {type: 'all-released'};
      return SKIP;
    }
    const prev = this.warnings.get(eventIdentity(e));
    const next: WarningState = {
      maxSeverity: e.maxSeverity,
      alertSet: alertSetOf(e),
    };
    this.warnings.set(eventIdentity(e), next);
    trimMap(this.warnings, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (!prev) return {type: 'notify', change: 'publish'};
    if (
      prev.maxSeverity !== next.maxSeverity ||
      prev.alertSet !== next.alertSet
    ) {
      return {type: 'notify', change: 'change'};
    }
    return SKIP;
  }

  // 🏔️ 土砂災害警戒情報の通知判定。電文
  // 由来は市町村単位の有効集合で、新規追加だけを通知する。
  // 危険度分布タイルの県単位集約（sediment-tile:）は10分間隔の
  // スナップショットで updatedAt が進み続けるため、同じ key で
  // レベル・対象が変わらない更新は続報として通知しない:
  // - 新規発生（その集約単位の初回検知）はレベルによらず通知する
  // - 取り込み済みの最大レベルを上回る上昇は通知する。同レベル
  //   の繰り返しと低下は抑える（低下後に元のレベルへ戻っても
  //   再通知しないよう、比較基準は最大レベルで保持する）
  // - 対象（都道府県名・市町村名）が変わった更新は通知する
  // - 個別の解除は通知せず、有効な対象が全て無くなった時点で
  //   全解除を1件だけ通知する（電文由来と同じ作法）。解除を
  //   取り込んだら比較基準を消し、再び現れたら新規として扱う
  applySediment(e: SedimentEvent, replay: boolean): TrackDecision {
    const id = aggregateTileIdentity(e, 'sediment-tile:');
    if (e.released) {
      const had = this.sediments.delete(id);
      if (!replay && had && this.sediments.size === 0)
        return {type: 'all-released'};
      return SKIP;
    }
    const prev = this.sediments.get(id);
    const target = `${e.prefName}\n${e.cityName}`;
    const level = typeof e.level === 'number' ? e.level : null;
    const maxLevel =
      prev?.maxLevel == null
        ? level
        : level === null
          ? prev.maxLevel
          : Math.max(prev.maxLevel, level);
    this.sediments.set(id, {target, maxLevel});
    trimMap(this.sediments, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (prev === undefined) return {type: 'notify', change: 'publish'};
    if (prev.target !== target) return {type: 'notify', change: 'change'};
    if (level !== null && (prev.maxLevel === null || level > prev.maxLevel)) {
      return {type: 'notify', change: 'change'};
    }
    return SKIP;
  }

  applyHeat(e: HeatEvent, replay: boolean): TrackDecision {
    if (e.released || e.level <= 0) {
      const had = this.heats.delete(eventIdentity(e));
      if (!replay && had && this.heats.size === 0)
        return {type: 'all-released'};
      return SKIP;
    }
    const prev = this.heats.get(eventIdentity(e));
    this.heats.set(eventIdentity(e), e.level);
    trimMap(this.heats, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (prev === undefined) return {type: 'notify', change: 'publish'};
    return prev !== e.level ? {type: 'notify', change: 'change'} : SKIP;
  }

  // ⚡ 雷活動度の通知判定。都道府県単位の
  // 有効集合で、ハブは5分間隔に実況フレームを配信するため、そのまま
  // 流すと県単位で点滅して量が膨らむ。通すのは節目だけ:
  // - 新規発生（その県の初回検知）は活動度によらず通知する
  // - 活動度3以上への上昇（着地点が3以上で前回より高い）だけ通知
  //   する。1〜2の範囲の変動・同程度の続報・低下は抑える
  // - 個別県の解除は通知せず、有効な県が全て無くなった時点で
  //   全解除を1件だけ通知する（heat と同じ作法）
  // 📌 比較基準（県ごとの最大活動度）はメモリ上のみ。再起動すると
  // 記録は消えるが、再生分から再構築されるため、継続中の活動が
  // 初回として再通知されることはない（heat と同じ）
  applyLightning(e: LightningEvent, replay: boolean): TrackDecision {
    // ⚡ 県単位集約（lightning:）は集約 key で同一視する
    // （aggregateTileIdentity 参照）
    const id = aggregateTileIdentity(e, 'lightning:');
    if (e.released || e.maxLevel <= 0) {
      const had = this.lightnings.delete(id);
      if (!replay && had && this.lightnings.size === 0)
        return {type: 'all-released'};
      return SKIP;
    }
    const prev = this.lightnings.get(id);
    this.lightnings.set(id, e.maxLevel);
    trimMap(this.lightnings, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (prev === undefined) return {type: 'notify', change: 'publish'};
    if (e.maxLevel >= 3 && e.maxLevel > prev)
      return {type: 'notify', change: 'change'};
    return SKIP;
  }

  // 🌧️ 危険度分布の通知判定。都道府県
  // 単位の有効集合で、ハブは10分間隔に実況フレームを配信する。
  // 危険度2〜3の変動は警報・土砂災害警戒情報・洪水予報と同時に
  // 出るため、そのまま流すと投稿が重なる。通すのは節目だけ:
  // - 新規発生（その県の初回検知）は危険度によらず通知する
  // - 危険度4以上への上昇（着地点が4以上で前回より高い）だけ
  //   通知する。2〜3の範囲の変動・同程度の続報・低下は抑える
  // - 個別県の解除は通知せず、有効な県が全て無くなった時点で
  //   全解除を1件だけ通知する（lightning と同じ作法）
  // 📌 比較基準（県ごとの最大危険度）はメモリ上のみ。再起動すると
  // 記録は消えるが、再生分から再構築されるため、継続中の危険度が
  // 初回として再通知されることはない（lightning と同じ）
  applyHazardRisk(e: HazardRiskEvent, replay: boolean): TrackDecision {
    if (e.released || e.maxLevel <= 0) {
      const had = this.hazardRisks.delete(eventIdentity(e));
      if (!replay && had && this.hazardRisks.size === 0)
        return {type: 'all-released'};
      return SKIP;
    }
    const prev = this.hazardRisks.get(eventIdentity(e));
    this.hazardRisks.set(eventIdentity(e), e.maxLevel);
    trimMap(this.hazardRisks, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (prev === undefined) return {type: 'notify', change: 'publish'};
    if (e.maxLevel >= 4 && e.maxLevel > prev)
      return {type: 'notify', change: 'change'};
    return SKIP;
  }

  // 🚒 被害報の通知判定。災害単位の
  // 最新値型で、新しい報が出るたびに同じキーの内容が最新報へ
  // 置き換わって届く。報数の更新のたびに流すと大災害時に嵩む
  // ため、通すのは節目だけ:
  // - 新規災害（その災害の初回検知。最初に見た報が第1報とは
  //   限らない）は通知する
  // - 被害数値（合計行の13項目）が前回通知時点から変わった報は
  //   通知する。数値の変わらない報数の更新・避難指示や本部設置
  //   だけの変化は抑える（表示は通知した報の Embed が担う）
  // 📌 最終報（確定報）の印はペイロードに無く、系列の終了は
  // ハブからも届かないため、最終報そのものの検知はしない。
  // 数値が変わった報を通す作法により、実質的な最終値（最後に
  // 数値が動いた報）は届く。数値の動かない最終報は「新しい
  // 情報が無い報」として抑える
  // 📌 比較基準はメモリ上のみ。再起動すると記録は消えるが、
  // 再生分から再構築されるため、継続中の災害が初回として
  // 再通知されることはない（有効集合型と同じ作法）
  applyFdmaReport(e: FdmaReportEvent, replay: boolean): TrackDecision {
    const key = eventIdentity(e);
    const prev = this.fdmaReports.get(key);
    const signature = fdmaDamageSignature(e);
    this.fdmaReports.set(key, {
      signature,
      publishedMs: Date.parse(e.publishedAt),
    });
    if (this.fdmaReports.size > FDMA_REPORT_MAX_ENTRIES) {
      // 📌 公表日時の古い災害から間引く（解釈できない日時は
      // 最も古いものとして扱う）
      const entries = [...this.fdmaReports.entries()].sort(
        (a, b) =>
          (Number.isNaN(a[1].publishedMs) ? -Infinity : a[1].publishedMs) -
          (Number.isNaN(b[1].publishedMs) ? -Infinity : b[1].publishedMs),
      );
      for (const [k] of entries.slice(
        0,
        this.fdmaReports.size - FDMA_REPORT_MAX_ENTRIES,
      )) {
        this.fdmaReports.delete(k);
      }
    }
    if (replay) return SKIP;
    if (prev === undefined) return {type: 'notify', change: 'publish'};
    if (prev.signature !== signature) return {type: 'notify', change: 'change'};
    return SKIP;
  }

  // 🔭 長期見通しの通知判定。長期
  // 見通しは発表ごとに別イベントとして届くテキスト型で、節目
  // は「系列の初回」だけに置く:
  // - 系列（系統＋官署＋標題＋対象周期）の初回だけを通知し、
  //   同じ周期の再発表・訂正は抑える。対象周期が進めば新しい
  //   系列として再び初回になる（季節予報は周期ごと、2週間
  //   気温予報は基準日ごと、早期天候情報は対象日ごと）
  // - 早期注意情報（possibility）は通知しない。気象庁の長期
  //   フィード実測で VPFD60・VPFD61 が
  //   各約180件/日、VPFW60 が約112件/日と、全官署から1日
  //   3回の定時電文であり、「可能性なし」の内容が大半を占める
  //   常設型で、節目として扱えないため。可能性の有無は確率表
  //   にしかなく、ハブは確率表をイベントへ展開しない（本文が
  //   空の電文もある）ため、Bot 側で内容による選別もできない。
  //   警報級の可能性の先行信号としての位置づけは、警報種別
  //   そのものが担う
  // 📌 比較基準はメモリ上のみ。再起動すると記録は消えるが、
  // 再生分から再構築されるため、継続中の周期が初回として
  // 再通知されることはない（有効集合型と同じ作法）
  applyOutlook(e: OutlookEvent, replay: boolean): TrackDecision {
    if (e.category === 'possibility') return SKIP;
    const key = outlookSeriesKey(e);
    const seen = this.outlooks.has(key);
    if (!seen) {
      this.outlooks.add(key);
      if (this.outlooks.size > OUTLOOK_MAX_SERIES) {
        // 📌 挿入順の古い系列から間引く（Set は挿入順を保つ）
        for (const k of this.outlooks) {
          if (this.outlooks.size <= OUTLOOK_MAX_SERIES) break;
          this.outlooks.delete(k);
        }
      }
    }
    if (replay) return SKIP;
    return seen ? SKIP : {type: 'notify', change: 'publish'};
  }

  // 🌊 潮位観測情報の通知判定。潮位は
  // 観測点ごとの最新値型（参照データ）で、イベントの発生・終了
  // の概念が無く、10分間隔で全観測点の値が更新され続ける。
  // そのまま流すと常時データで埋まるため、観測点ごとの
  // standardState（基準潮位との位置づけ）の遷移だけを節目と
  // して通す:
  // - 警報級以上への上昇（基準未満・基準なしから警報級以上に
  //   入った初回の超過と、警報級→特別警報級への格上げ）だけを
  //   通知する。基準はハブが持つ区域の公式値で判定済みの
  //   standardState をそのまま使う（Bot 側で閾値は作らない）
  // - 超過を見ていた観測点が基準未満（below）へ戻った回復は、
  //   その観測点について1回だけ通知する（系列の締めの節目と
  //   して。超過を見ていない観測点の
  //   below は日常の満干潮であり通知しない）
  // - 同段階の更新（潮位の値だけが動く通常の満干潮を含む）、
  //   特別警報級→警報級への格下げ、"unknown"（基準なし）への
  //   遷移は抑える
  // - warning 種別（高潮警報・注意報）とは独立のオプトイン
  //   （既定 OFF）であり、購読は重ねて選べる（二重通知の
  //   許容は購読側の選択に委ねる）
  // 📌 比較基準（観測点ごとの前回段階）はメモリ上のみ。再起動
  // すると記録は消えるが、再生分から再構築されるため、継続中
  // の超過が初回として再通知されることはない（有効集合型と
  // 同じ作法）
  applyTide(e: TideEvent, replay: boolean): TrackDecision {
    const key = e.stationCode || eventIdentity(e);
    const prev = this.tides.get(key);
    const rank = tideStandardRank(e.standardState);
    this.tides.set(key, rank);
    trimMap(this.tides, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (rank >= 1) {
      if (prev === undefined || prev === 0)
        return {type: 'notify', change: 'publish'};
      if (rank > prev) return {type: 'notify', change: 'change'};
      return SKIP;
    }
    // 📌 回復は、超過を見ていた観測点が "below" へ戻った場合
    // だけ通す。"unknown" への遷移は基準の有無の変化であり、
    // 実測の回復ではないため静かに記録だけする
    if (prev !== undefined && prev >= 1 && e.standardState === 'below') {
      return {type: 'notify', change: 'change'};
    }
    return SKIP;
  }

  // 🚗 交通量異常の通知判定。観測点・
  // 方向ごとの有効集合型で、ハブ側の発火条件（平常比0.4以下が
  // 2スロット継続）そのものが節目であるため、Bot 側で追加の
  // 閾値は作らない:
  // - 発火（有効集合に無い観測点・方向の released: false）は
  //   通知する。継続中の更新（同じ観測点・方向の続報。キーは
  //   継続開始スロットを含むため同一キーで届く）は通知しない
  // - 解消（released: true）は、発火を見ていた観測点・方向に
  //   ついてだけ1回通知する（系列の締め。洪水予報・道路規制
  //   の解除と同じ作法）。発火を見ていない解消は通知しない
  // 📌 同一性は観測点コード＋方向で持つ（イベントのキーは
  // 継続開始スロットを含むため、万一スロットがずれても同じ
  // 観測点・方向の二重発火として扱わない）。状態はメモリ
  // 上のみ。再起動すると記録は消えるが、再生分から再構築
  // されるため、継続中の発火が初回として再通知されることは
  // ない（有効集合型と同じ作法）
  applyTrafficAnomaly(e: TrafficAnomalyEvent, replay: boolean): TrackDecision {
    const id = `${e.pointId}:${e.direction}`;
    if (e.released) {
      const had = this.trafficAnomalies.delete(id);
      if (replay) return SKIP;
      return had ? {type: 'notify', change: 'change'} : SKIP;
    }
    const had = this.trafficAnomalies.has(id);
    this.trafficAnomalies.add(id);
    trimSet(this.trafficAnomalies, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    return had ? SKIP : {type: 'notify', change: 'publish'};
  }

  // 🚢 海上警報の通知判定。海上警報は
  // 電文ごとに、その時点で発表中の警報一式（スナップショット）
  // が届く。続報のたびに流すと定時の電文で埋まるため、系列
  // （系統＋官署）ごとに前回スナップショットと比較し、節目
  // だけを通す:
  // - 系列の初回検知（警報が1件以上ある場合）は通知する
  // - 海域の新規発表（前回無かった海域に警報が出た）と、既存
  //   海域への警報種別の新規追加は通知する。風の警報の格上げ
  //   （風→強風→暴風）は新しい種別名の追加として現れるため、
  //   この規則に含まれる
  // - 個別海域・個別種別の解除と、格下げ（上位の種別が消えて
  //   下位だけが残る変化）は通知しない
  // - 全解除（前回は警報があった系列で、警報が0件の電文が
  //   届いた）は系列の締めとして1件だけ通知する（洪水予報の
  //   解除と同じ作法。Embed 側が解除の形で出す）。全解除を
  //   取り込んだら比較基準を消し、同じ系列の再発表を新規の
  //   系列として扱えるようにする
  // 📌 比較基準はメモリ上のみ。再起動すると記録は消えるが、
  // 再生分から再構築されるため、継続中の警報が初回として
  // 再通知されることはない（有効集合型と同じ作法）
  applyMarineWarning(e: MarineWarningEvent, replay: boolean): TrackDecision {
    const key = marineWarningSeriesKey(e);
    const prev = this.marineWarnings.get(key);
    const next = marineWarningSnapshot(e);
    if (next.size === 0) this.marineWarnings.delete(key);
    else this.marineWarnings.set(key, next);
    trimMap(this.marineWarnings, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (next.size === 0) {
      // 📌 全解除は、発表を見ていた系列についてだけ締めとして通す
      return prev !== undefined && prev.size > 0
        ? {type: 'notify', change: 'change'}
        : SKIP;
    }
    if (prev === undefined) return {type: 'notify', change: 'publish'};
    for (const [area, names] of next) {
      const prevNames = prev.get(area);
      if (prevNames === undefined) return {type: 'notify', change: 'change'}; // 📌 海域の新規発表
      // 🌬️ 風の警報は海域ごとに1つの枠を占めるため、枠内の
      // 差し替えは段階の比較で判定する（格上げだけを通し、
      // 格下げは通さない）。枠の新規出現（前回は風の警報が
      // 無かった海域への風の警報）も格上げとして通る
      let prevWindMax = 0;
      for (const name of prevNames) {
        if (isMarineWindWarning(name)) {
          prevWindMax = Math.max(prevWindMax, marineWarningRank(name));
        }
      }
      for (const name of names) {
        if (prevNames.has(name)) continue;
        if (isMarineWindWarning(name)) {
          if (marineWarningRank(name) > prevWindMax)
            return {type: 'notify', change: 'change'};
        } else {
          // 📌 風以外の現象の新規追加は独立した発表として通す
          return {type: 'notify', change: 'change'};
        }
      }
    }
    return SKIP;
  }

  applyTelecomOutage(e: TelecomOutageEvent, replay: boolean): TrackDecision {
    const prev = this.telecoms.get(eventIdentity(e));
    // 📌 比較基準は取り込むたびに更新する。復旧は終端なので記録を
    // 消す（保持集合からも外れたイベントであり、同じキーが再び
    // 現れたら新規の発生として扱う）
    if (e.status === 'recovered') this.telecoms.delete(eventIdentity(e));
    else this.telecoms.set(eventIdentity(e), e.status);
    trimMap(this.telecoms, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    return telecomOutageShouldNotify(e, prev)
      ? {type: 'notify', change: 'publish'}
      : SKIP;
  }

  // 🛣️ 道路規制情報の通知判定。ハブは
  // スナップショット型で、新規・内容変更・解除（リストからの消失）
  // を配信する。Bot 側は節目だけを通す:
  // - 開始（初回検知）は通知する。内容の更新（解除予定・備考の
  //   変更など、状態が active のままの再配信）は通知しない
  // - 解除（status: "lifted"）は、開始を通知した規制についてだけ
  //   1回通知する。開始を見ていない規制の解除は通知しない
  //   （洪水予報の解除と同じ）
  // - 古さガード: ハブはこの種別を SSE 再生から除外するため、
  //   再起動後に継続中の規制が内容変更で届くと初回検知に見える。
  //   規制開始から60分以上経った規制の初回検知は通知しない
  //   （地震の古さガードと同じ作法）。この場合その規制は「開始を
  //   通知した規制」として記録もしないため、後から届く解除も
  //   通知されない（開始を見ていない解除と同じ扱い）。開始時刻を
  //   解釈できない場合はガードを掛けない（古さが証明できない
  //   ものを落とさない）
  // 📌 状態はメモリ上のみ。再起動すると記録は消えるが、上の古さ
  // ガードにより、継続中の規制が開始として再通知されることはない
  // （開始から60分以内の規制だけは、再起動を跨ぐと再通知されうる。
  // 地震の古さガードと同じ割り切り）
  applyRoadClosure(e: RoadClosureEvent, replay: boolean): TrackDecision {
    const id = eventIdentity(e);
    if (e.status === 'lifted') {
      const had = this.roadClosures.delete(id);
      if (replay) return SKIP;
      return had ? {type: 'notify', change: 'change'} : SKIP;
    }
    if (replay) {
      // 📌 再生分は通知しないが、既知として記録する（後から届く
      // 解除を「開始を見た規制の解除」として扱えるようにする）
      this.roadClosures.add(id);
      trimSet(this.roadClosures, STATE_MAX_ENTRIES);
      return SKIP;
    }
    if (this.roadClosures.has(id)) return SKIP; // 📌 内容の更新は節目ではない
    const startedMs = roadClosureStartedAtMs(e);
    if (startedMs !== null && this.now() - startedMs >= STALE_ROAD_CLOSURE_MS) {
      return SKIP; // 📌 継続中の規制の初回誤認（記録もしない）
    }
    this.roadClosures.add(id);
    trimSet(this.roadClosures, STATE_MAX_ENTRIES);
    return {type: 'notify', change: 'publish'};
  }

  // 🌊 河川の通知判定。「氾濫注意以上での変化（低下・横ばい
  // 含む）と回復」を全て通知すると、観測所が1万件規模のため
  // 雨のたびに投稿が氾濫する。規則は次のとおり:
  // - 通知するのは「悪化」（前回より深刻度が上がる）だけ。低下・
  //   横ばい・回復は通知しない
  // - 悪化の着地点が下限（氾濫注意 = 2）未満なら通知しない
  //   （水防団待機への上昇は対象外）
  // - 観測所ごとにクールダウン（既定3時間）を持ち、その間の悪化は
  //   通知しない。ただし氾濫危険以上（4 以上）への到達は即時に
  //   通知する（安全側の例外）
  // - 欠測（-1）は通知せず、比較基準としては保持する
  //   （欠測を挟むと基準が下がるため、復帰後の再悪化は改めて
  //   悪化として数える。クールダウンはその場合も効く）
  applyRiver(e: RiverEvent, replay: boolean): TrackDecision {
    const id = eventIdentity(e);
    const prev = this.rivers.get(id) ?? 0;
    this.rivers.set(id, e.stateSeverity);
    trimMap(this.rivers, RIVER_MAX_ENTRIES);
    if (replay) return SKIP;
    const sev = e.stateSeverity;
    if (sev < 0) return SKIP; // 📌 欠測
    if (sev <= prev) return SKIP; // 📌 悪化でない（横ばい・低下・回復）
    if (sev < this.policy.riverMinSeverity) return SKIP; // 📌 下限未満への悪化
    const top = sev >= this.policy.riverTopSeverity;
    const lastPost = this.riverPosts.get(id);
    if (
      !top &&
      lastPost !== undefined &&
      this.now() - lastPost < this.policy.riverCooldownMs
    ) {
      return SKIP; // 📌 クールダウン中（最上位への到達だけは通す）
    }
    this.riverPosts.set(id, this.now());
    trimMap(this.riverPosts, RIVER_MAX_ENTRIES);
    return {type: 'notify', change: 'publish'};
  }

  // 🏞️ ダムの通知判定。ハブは放流状態の遷移時だけ SSE へ
  // push するが、開始・停止の両方をそのまま投稿すると量が多い。
  // 規則は次のとおり:
  // - 通知するのは放流の開始（非放流→放流）だけ。停止と、放流
  //   継続中の更新は通知しない
  // - ダムごとにクールダウン（既定3時間）を持ち、停止→開始を
  //   繰り返してもクールダウン中は再通知しない
  // ⚠️ 「洪水関連の状態悪化と同時なら例外」とする案は採用しない:
  // DamEvent は放流状態・貯水位・貯水率・流入/放流量しか持たず、
  // 洪水関連の状態フィールドが無い（そのダムの河川の悪化は別
  // イベントの河川観測値として河川の規則で届く）。無いデータでの
  // 例外は作らない
  applyDam(e: DamEvent, replay: boolean): TrackDecision {
    const id = eventIdentity(e);
    const prev = this.dams.get(id);
    this.dams.set(id, e.discharging);
    trimMap(this.dams, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (!e.discharging) return SKIP; // 📌 停止・非放流の継続
    if (prev === true) return SKIP; // 📌 放流継続中の更新
    const lastPost = this.damPosts.get(id);
    if (
      lastPost !== undefined &&
      this.now() - lastPost < this.policy.damCooldownMs
    ) {
      return SKIP; // 📌 クールダウン中の再開
    }
    this.damPosts.set(id, this.now());
    trimMap(this.damPosts, STATE_MAX_ENTRIES);
    return {type: 'notify', change: 'publish'};
  }

  // 🌊 洪水予報の通知判定。予報は官署・
  // 河川・区域ごとの同一性を持ち、続報は同じイベントの更新として
  // 届くため、河川と同じ「前回深刻度との比較」で節目だけを通せる:
  // - 通知するのは初回発表と「悪化」（前回より深刻度が上がる）だけ。
  //   同程度の続報（本文・水位の差し替え）と低下は通知しない
  // - 悪化の着地点が下限（氾濫注意 = 2）未満なら通知しない
  // - 予報ごとにクールダウン（既定3時間）を持ち、その間の悪化は
  //   通知しない。ただし氾濫危険以上（4 以上）への到達は即時に
  //   通知する（河川と同じ安全側の例外）
  // - 解除（cancelled / 深刻度 0）は系列の締めとして1件だけ通知
  //   する（クールダウンの対象外）。河川が回復を通知しないのは
  //   観測所が1万件規模で個別に回復するためで、洪水予報の解除は
  //   予報単位の公式な終了であり件数が違る。解除を取り込んだら
  //   比較基準を消し、同じ予報の再発表を新規の系列として扱う。
  //   発表を見ていない系列の解除（初見が解除）は通知しない
  // - クールダウンで抑えた悪化も比較基準は進める（河川と同じ）
  applyFlood(e: FloodEvent, replay: boolean): TrackDecision {
    // 🌊 危険度分布タイルの県単位集約（flood-tile:）は集約 key で
    // 同一視する（aggregateTileIdentity 参照）。深刻度はタイルの
    // 最大レベルであり、横ばい・低下の抑制とクールダウンは
    // 電文由来の洪水予報と同じ判定がそのまま効く
    const id = aggregateTileIdentity(e, 'flood-tile:');
    const prev = this.floods.get(id);
    const terminal = e.cancelled || e.severity <= 0;
    if (terminal) {
      this.floods.delete(id);
      this.floodPosts.delete(id);
    } else {
      this.floods.set(id, e.severity);
      trimMap(this.floods, STATE_MAX_ENTRIES);
    }
    if (replay) return SKIP;
    if (terminal) {
      // 📌 解除は締めとして1件だけ。初見の解除は通知しない
      return prev !== undefined ? {type: 'notify', change: 'change'} : SKIP;
    }
    if (prev === undefined) {
      // 📌 初回発表。下限未満（深刻度1 = 種別名から推定できなかった
      // 場合）だけの予報は通知しない
      if (e.severity < this.infoPolicy.floodMinSeverity) return SKIP;
      this.floodPosts.set(id, this.now());
      trimMap(this.floodPosts, STATE_MAX_ENTRIES);
      return {type: 'notify', change: 'publish'};
    }
    if (e.severity <= prev) return SKIP; // 📌 横ばい（同程度の続報）・低下
    if (e.severity < this.infoPolicy.floodMinSeverity) return SKIP; // 📌 下限未満への悪化
    const top = e.severity >= this.infoPolicy.floodTopSeverity;
    const lastPost = this.floodPosts.get(id);
    if (
      !top &&
      lastPost !== undefined &&
      this.now() - lastPost < this.infoPolicy.floodCooldownMs
    ) {
      return SKIP; // 📌 クールダウン中（最上位への到達だけは通す）
    }
    this.floodPosts.set(id, this.now());
    trimMap(this.floodPosts, STATE_MAX_ENTRIES);
    return {type: 'notify', change: 'change'};
  }

  // 🌦️ 気象情報の通知判定。気象情報は
  // 発表ごとに別イベント（キーは発表日時を含む）として届き、重複
  // 排除では続報を落とせない。同じ現象の続報は数時間おきに何号も
  // 出るため、系列（発表官署＋標題）単位でクールダウンを持つ:
  // - 系列の初回は即時に通知する（別の現象・別の地域は別系列
  //   として初回になるため、クールダウンの例外は要らない）
  // - クールダウン（既定3時間）内の続報は抑える。経過後は再び
  //   通知し、長い現象でも数時間おきには更新が流れる（河川の
  //   クールダウン経過後の再通知と同じ）
  // - 分類による例外は作らない: 気象情報のイベントには深刻度の
  //   段階が無く、同一系列内の「格上げ」を表すフィールドが無い。
  //   本当に切迫した格上げは別種別（線状降水帯・土砂災害警戒情報・
  //   警報）として届き、そちらは即時に流れる
  // 📌 再生分では記録しない: 保持されるのは通知時刻だけであり、
  // 再起動でクールダウンが解けるのは河川・ダムと同じ作法
  applyWeatherInfo(e: WeatherInfoEvent, replay: boolean): TrackDecision {
    if (replay) return SKIP;
    const key = weatherInfoSeriesKey(e);
    const lastPost = this.weatherInfoPosts.get(key);
    if (
      lastPost !== undefined &&
      this.now() - lastPost < this.infoPolicy.weatherInfoCooldownMs
    ) {
      return SKIP; // 📌 系列のクールダウン中の続報
    }
    this.weatherInfoPosts.set(key, this.now());
    trimMap(this.weatherInfoPosts, STATE_MAX_ENTRIES);
    return {type: 'notify', change: 'publish'};
  }

  /* ------------------
     停電情報の通知判定。transition注釈がある場合はそれを正と
     し、無い場合だけ前回の戸数・状態と比較する。集約DTOは
     idが最新メンバーへ付け替わり更新時刻も進むため、注釈が
     無いまま毎回通知すると同じ停電が繰り返し投稿される。
     復旧の記録は墓標として残し、同じ集約の復旧再送を抑える。
     ------------------ */
  applyPowerOutage(e: PowerOutageEvent, replay: boolean): TrackDecision {
    const id = eventIdentity(e);
    const prev = this.powerOutages.get(id);
    const recovered = e.status === 'recovered';
    this.powerOutages.delete(id);
    this.powerOutages.set(id, {
      households: e.totalHouseholds,
      recovered,
    });
    trimMap(this.powerOutages, STATE_MAX_ENTRIES);
    if (replay) return SKIP;
    if (e.transition !== undefined && e.transition !== null) {
      return e.transition === 'shrank' || e.transition === 'changed'
        ? SKIP
        : {type: 'notify', change: 'publish'};
    }
    if (recovered) {
      return prev?.recovered ? SKIP : {type: 'notify', change: 'change'};
    }
    if (prev === undefined || prev.recovered) {
      return {type: 'notify', change: 'publish'};
    }
    if (
      e.totalHouseholds !== null &&
      prev.households !== null &&
      e.totalHouseholds > prev.households
    ) {
      return {type: 'notify', change: 'change'};
    }
    return SKIP;
  }

  // 🌍 地震の古さガード。ATLAS 側で古い電文が再配信されると updatedAt が
  // 進んで届くため、(key, updatedAt) の重複排除だけでは「続報」と
  // 区別できず、過去の地震が新規通知として再投稿されてしまう
  // （2026-11-28 に 11/26 発生の地震で実際に発生）。発生時刻を基準に
  // Bot 側でも二重にガードする。
  applyQuake(e: QuakeEvent, replay: boolean): TrackDecision {
    const prev = this.quakes.get(eventIdentity(e));
    // 📌 比較基準は「これまでに取り込んだ最大震度」に保つ。最後の値で
    // 保つと、下げ訂正の後に元の震度へ戻る更新が「上回った」ことに
    // なって再通知してしまうため、最大値で保持する
    if (prev === undefined || e.maxScale > prev) {
      this.quakes.set(eventIdentity(e), e.maxScale);
      trimMap(this.quakes, STATE_MAX_ENTRIES);
    }
    // 📡 再生分は通知しないが、比較基準の構築には使う（再起動後に
    // 届く再配信を初回検知と誤認しないため）
    if (replay) return SKIP;
    const occurredMs = quakeOccurredAtMs(e);
    // 🕐 発生時刻を解釈できない場合はガードを掛けず通知する
    // （古さが証明できないものを落とすと実通知の欠落になり得るため）。
    // 発生から60分未満のイベントも（段階マージの続報を含む）
    if (occurredMs === null || this.now() - occurredMs < STALE_QUAKE_MS) {
      return {type: 'notify', change: 'publish'};
    }
    // ⚠️ 発生から60分以上経ったイベント。初回検知は記録だけして
    // 通知しない（上の基準記録により既通知として扱われる）。更新は
    // 記録済みの最大震度を上回った場合だけ通知する（気象庁の訂正で
    // 震度が上がる正規ケースを通すため）。同じ・下がる訂正は通知しない
    if (prev === undefined) return SKIP;
    return e.maxScale > prev ? {type: 'notify', change: 'change'} : SKIP;
  }
}
