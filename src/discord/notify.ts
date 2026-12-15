// ==========================================
// 📡 通知の調停（イベントから Embed・送信へ）
// ==========================================
import {EmbedBuilder} from 'discord.js';
import type {
  AtlasEventBase,
  EewEvent,
  NotifiableEvent,
  QuakeEvent,
  PowerOutageMunicipality,
  RiverEvent,
  RoadClosureEvent,
  TrafficAnomalyEvent,
  WarningEvent,
} from '../domain/types.js';
import type {
  AlertVideoProvider,
  MapProvider,
  OutgoingAttachment,
} from '../domain/ports.js';
import {mentionContent, mentionRoleFor} from '../domain/mention.js';
import {
  alertVideoSeriesKey,
  isAlertVideoTarget,
} from '../domain/alert-video.js';
import {diffPowerOutageMunicipalities} from '../domain/power-outage-diff.js';
import {eventIdentity, isNotifiableEvent} from '../domain/types.js';
import {DedupeTracker} from '../domain/atlas/dedupe.js';
import {
  SubscriptionStore,
  alertVideoEnabled,
  type Subscription,
} from '../domain/store.js';
import {describeError} from '../platform/log.js';
import {formatPostLog} from '../domain/post-log.js';
import {
  EventStateTracker,
  foreignQuakePolicyFromEnv,
  foreignQuakeShouldNotify,
  infoPolicyFromEnv,
  riverDamPolicyFromEnv,
  roadClosurePolicyFromEnv,
  telecomOutageShouldNotify,
  trafficAnomalyPolicyFromEnv,
  type ForeignQuakePolicy,
  type InfoPolicy,
  type RiverDamPolicy,
  type RoadClosurePolicy,
  type TrafficAnomalyPolicy,
  type TrackDecision,
} from '../domain/state.js';

export {telecomOutageShouldNotify};
import {buildQuakeEmbed, isQuakeDetailStage} from './embeds/quake.js';
import {buildEewEmbed} from './embeds/eew.js';
import {buildTsunamiEmbed} from './embeds/tsunami.js';
import {
  buildWarningEmbed,
  buildWarningAllReleasedEmbed,
} from './embeds/warning.js';
import {buildTyphoonEmbed} from './embeds/typhoon.js';
import {buildFloodEmbed} from './embeds/flood.js';
import {
  buildSedimentEmbed,
  buildSedimentAllReleasedEmbed,
} from './embeds/sediment.js';
import {buildTornadoEmbed} from './embeds/tornado.js';
import {buildRecordRainEmbed} from './embeds/record-rain.js';
import {buildLinearRainEmbed} from './embeds/linear-rain.js';
import {buildVolcanoEmbed} from './embeds/volcano.js';
import {buildRiverEmbed, buildRiverBatchEmbed} from './embeds/river.js';
import {buildDamEmbed} from './embeds/dam.js';
import {buildHeatEmbed, buildHeatAllReleasedEmbed} from './embeds/heat.js';
import {buildEvacuationEmbed} from './embeds/evacuation.js';
import {buildQuakeAdvisoryEmbed} from './embeds/quake-advisory.js';
import {buildWeatherInfoEmbed} from './embeds/weather-info.js';
import {buildPowerOutageEmbed} from './embeds/power-outage.js';
import {buildTelecomOutageEmbed} from './embeds/telecom-outage.js';
import {
  buildRoadClosureEmbed,
  buildRoadClosureBatchEmbed,
  roadClosureGroupLabel,
} from './embeds/road-closure.js';
import {
  buildLightningEmbed,
  buildLightningAllReleasedEmbed,
} from './embeds/lightning.js';
import {
  buildHazardRiskEmbed,
  buildHazardRiskAllReleasedEmbed,
} from './embeds/hazard-risk.js';
import {buildFdmaReportEmbed} from './embeds/fdma-report.js';
import {buildMarineWarningEmbed} from './embeds/marine-warning.js';
import {buildMarineForecastEmbed} from './embeds/marine-forecast.js';
import {buildOutlookEmbed} from './embeds/outlook.js';
import {buildTideEmbed} from './embeds/tide.js';
import {
  buildTrafficAnomalyEmbed,
  buildTrafficAnomalyBatchEmbed,
} from './embeds/traffic-anomaly.js';
import type {PowerOutageEvent} from '../domain/types.js';
import {
  buildWarningPrefectureEmbed,
  buildWarningPrefectureReleasedEmbed,
  warningPrefectureKey,
} from './embeds/warning-prefecture.js';

// 🔄 イベントを Embed に変換する（全28種別）。
// warning は発表/切替の区別をタイトルに反映するため change を受ける
export function buildNotificationEmbed(
  event: NotifiableEvent,
  change: 'publish' | 'change' = 'publish',
): EmbedBuilder {
  switch (event.kind) {
    case 'quake':
      return buildQuakeEmbed(event);
    case 'eew':
      return buildEewEmbed(event);
    case 'tsunami':
      return buildTsunamiEmbed(event);
    case 'warning':
      return buildWarningEmbed(event, change);
    case 'typhoon':
      return buildTyphoonEmbed(event);
    case 'flood':
      return buildFloodEmbed(event);
    case 'sediment':
      return buildSedimentEmbed(event);
    case 'tornado':
      return buildTornadoEmbed(event);
    case 'record-rain':
      return buildRecordRainEmbed(event);
    case 'linear-rain':
      return buildLinearRainEmbed(event);
    case 'volcano':
      return buildVolcanoEmbed(event);
    case 'river':
      return buildRiverEmbed(event);
    case 'dam':
      return buildDamEmbed(event);
    case 'heat':
      return buildHeatEmbed(event);
    case 'evacuation':
      return buildEvacuationEmbed(event);
    case 'quake-advisory':
      return buildQuakeAdvisoryEmbed(event);
    case 'weather-info':
      return buildWeatherInfoEmbed(event);
    case 'power-outage':
      return buildPowerOutageEmbed(event);
    case 'telecom-outage':
      return buildTelecomOutageEmbed(event);
    case 'road-closure':
      return buildRoadClosureEmbed(event);
    case 'lightning':
      return buildLightningEmbed(event);
    case 'hazard-risk':
      return buildHazardRiskEmbed(event);
    case 'fdma-report':
      return buildFdmaReportEmbed(event);
    case 'marine-warning':
      return buildMarineWarningEmbed(event);
    case 'marine-forecast':
      return buildMarineForecastEmbed(event);
    case 'outlook':
      return buildOutlookEmbed(event);
    case 'tide':
      return buildTideEmbed(event, change);
    case 'traffic-anomaly':
      return buildTrafficAnomalyEmbed(event);
  }
}

// 🔌 停電情報の通知要否。ハブが配信時に
// 付ける transition で決める: 発生・拡大・全復旧は通知し、縮小
// （部分復旧）と同戸数の内訳変化は日常のポーリング変動として
// 抑える。transition が無いイベント（ハブ等）は通知する
// 📶 通信障害情報の通知要否は
// telecomOutageShouldNotify（state.ts で定義し、本モジュールから
// 再公開する）。ハブは通信障害に transition 注釈を付けないため、
// 判定は前回状態との比較になり、状態保持と一体のトラッカー側に置く

export function powerOutageShouldNotify(event: PowerOutageEvent): boolean {
  switch (event.transition) {
    case 'shrank':
    case 'changed':
      return false;
    default:
      return true;
  }
}

// ------------------------------------------
// 📦 送信メッセージの形
// ------------------------------------------
// 📡 送信メッセージ（Embed＋任意の添付）
export interface OutgoingMessage {
  // 📝 送信する Embed
  embed: EmbedBuilder;
  // 📦 添付ファイル（任意）
  attachment?: OutgoingAttachment;
  // ------------------
  // 本文（任意）。ロールメンション時にだけ使う。
  // ------------------
  content?: string;
  // ------------------
  // メンションするロール ID（任意）。
  // ------------------
  // 送信境界は allowedMentions をこのロールだけに限定する。
  // 編集では付けない（再メンション防止）
  mentionRoleId?: string;
  // ------------------
  // 追加の添付ファイル（任意）。
  // ------------------
  attachments?: OutgoingAttachment[];
}

// ------------------
// メンションを外したメッセージ（編集用）。
// ------------------
// 編集で再メンションしないよう、本文とロール指定を取り除く
function withoutMention(message: OutgoingMessage): OutgoingMessage {
  if (message.mentionRoleId === undefined && message.content === undefined) {
    return message;
  }
  return {...message, content: undefined, mentionRoleId: undefined};
}

// 📡 Discord への送信境界。テストではフェイクに差し替える
export interface ChannelSender {
  // 📬 送信し、投稿されたメッセージの ID を返す（ID を得られない
  // 送信境界では null。呼び出し側の多くは戻り値を無視する）
  send(channelId: string, message: OutgoingMessage): Promise<string | null>;
  // ✏️ 投稿済みメッセージを差し替える（Embed と添付を丸ごと置き換え、
  // 古い地図ファイルが残らないことまでが送信境界の責務）
  edit(
    channelId: string,
    messageId: string,
    message: OutgoingMessage,
  ): Promise<void>;
}

// 📌 全解除のまとめ通知の Embed（種別ごと）
function allReleasedEmbed(
  kind: 'warning' | 'sediment' | 'heat' | 'lightning' | 'hazard-risk',
): EmbedBuilder {
  switch (kind) {
    case 'warning':
      return buildWarningAllReleasedEmbed();
    case 'sediment':
      return buildSedimentAllReleasedEmbed();
    case 'heat':
      return buildHeatAllReleasedEmbed();
    case 'lightning':
      return buildLightningAllReleasedEmbed();
    case 'hazard-risk':
      return buildHazardRiskAllReleasedEmbed();
  }
}

// ------------------------------------------
// 📡 通知の調停役
// ------------------------------------------
// ⚠️ イベント受信 → 状態判定 → 重複排除 → 購読フィルタ → 送信、の調停役。
// 初回接続時の再生分（replay）は通知せず、既見として取り込むだけに
// する（起動直後に過去72時間分が一斉通知されるのを防ぐ）。ただし
// 有効集合型の状態（warning 等）は再生分からも構築する（起動時点で
// 発表中かどうかを正しく把握するため）。
export class Notifier {
  readonly dedupe: DedupeTracker;
  readonly state: EventStateTracker;
  private log: (message: string) => void;
  private readonly now: () => number;
  // ✏️ EEW の報系列ごとに「現在表示しているメッセージ」を覚える表。
  // キーは `${channelId}\n${系列キー}`（系列キーは JMA EventID を
  // 正とし、無ければ安定 ID、baseKey の順。経路ごとに id が
  // 変わっても EventID は共通のため）、値は投稿済みメッセージ ID、
  // 適用済みの最大報番号、最終報・取消報を適用済みかと最終更新
  // 時刻。第1報は通常投稿し、第2報以降は同じメッセージを編集して
  // 差し替える。最終報・取消報を適用しても記録は破棄せず残す:
  // 別経路から遅れて届く同内容の最終報（wolfx-http のポーリング
  // 等）を新規投稿にしないためである（2026-12-14 岩手県沿岸北部で
  // 最終報が編集と新規投稿の2回出た実例）。記録は3時間で間引く。
  // メモリ上のみの保持で、Bot 再起動を跨ぐとその系列の次の報は
  // 新規投稿になる
  private readonly eewMessages = new Map<
    string,
    {
      messageId: string;
      serial: number | null;
      done: boolean;
      at: number;
      key: string;
      // ------------------
      // この系列で既にメンション済みか。
      // ------------------
      mentioned: boolean;
    }
  >();
  // ✏️ 地震の系列ごとに「そのチャンネルで表示中の投稿」を覚える表。
  // 震度速報の段階で投稿したメッセージは震源・規模・深さが無く情報が
  // 薄いため、詳細報が届いたら新規投稿ではなくその投稿を編集して
  // 内容を差し替える。キーは `${channelId}\n${系列キー}`、
  // 値は投稿済みメッセージ ID と、その投稿が表示している最大震度
  // （詳細報が「震度上昇」かどうかをチャンネル単位で判定するため）、
  // 詳細報の内容がその投稿に適用済みかどうかと最終更新時刻。系列
  // キーは安定 ID (id) を正とし、ID の無いハブのイベントだけ
  // イベントキーの「|」より前（例 `551:<発生時刻>`）で取る: ハブ側
  // では詳細報で座標が判明するとキーの接尾辞が震源名（未判明時は
  // 「不明」）から座標へ変わり、さらにイベント統合では発生時刻を
  // 含むキー全体が付け替わることがあるため、キーでは同一系列を
  // 追い切れない（quakeSeriesKey のコメント参照）。詳細が適用済み
  // の系列では、最大震度が上がらない後続更新を段階を問わず抑える。
  // メモリ上のみの保持で、EEW と同じく再起動を跨ぐと次の更新は
  // 新規投稿になる
  private readonly quakeMessages = new Map<
    string,
    {
      messageId: string;
      maxScale: number;
      detailApplied: boolean;
      at: number;
      // ------------------
      // この系列で既にメンション済みか。
      // ------------------
      mentioned: boolean;
    }
  >();
  // 🌊 河川の集約バッチ。水系名をキーに、窓（既定60秒）内に届いた
  // 悪化イベントを観測所コード単位で保持する（同じ観測所は最も
  // 深刻な版だけを残す）。窓の満了で1件にまとめて送る。メモリ
  // 上のみの保持で、Bot の終了・再起動を跨ぐと未送信のバッチは
  // 破棄される（窓は最大60秒のため喪失範囲は
  // その分に限られる）
  private readonly riverBatches = new Map<
    string,
    {
      events: Map<string, RiverEvent>;
      timer: ReturnType<typeof setTimeout> | null;
    }
  >();
  // 🛣️ 道路規制の集約バッチ。「状態＋都道府県グループ」をキーに、
  // 窓（既定60秒）内に届いた開始／解除を同一性単位で保持する。
  // 降雪や冬期通行止めの一覧切替で同じポーリングから数十〜数百件が
  // 同時に届いても、グループごとに1件へまとまる。保持の作法は
  // 河川バッチと同じ（メモリ上のみ、再起動で未送信分は破棄）
  private readonly roadClosureBatches = new Map<
    string,
    {
      events: Map<string, RoadClosureEvent>;
      timer: ReturnType<typeof setTimeout> | null;
    }
  >();
  // 🚗 交通量異常の集約バッチ。状態（発生／解消）をキーに、窓
  // （既定60秒）内に届いた異常を観測点・方向単位で保持する。
  // 降雪・大規模規制の発生時は多数の観測点が同時に発火しうる
  // ため、道路規制と同じく窓で1件にまとめる。保持の作法は
  // 道路規制バッチと同じ（メモリ上のみ、再起動で未送信分は
  // 破棄）。キーを都道府県で分けないのは、ペイロードに
  // 都道府県が無く（roadName / municipality は常に null）、
  // 座標から都道府県を引く解決器を通知経路が持たないため
  //
  private readonly trafficAnomalyBatches = new Map<
    string,
    {
      events: Map<string, TrafficAnomalyEvent>;
      timer: ReturnType<typeof setTimeout> | null;
    }
  >();
  // ------------------
  // 気象警報の都道府県単位の集約状態。
  // ------------------
  // 都道府県名 -> 区域の同一性 -> 現在発表中の区域イベント。
  // 再生分からも構築し、更新はチャンネルごとの既存メッセージを
  // 編集して反映する（新規投稿の抑制）
  private readonly warningAreas = new Map<string, Map<string, WarningEvent>>();
  // ------------------
  // 都道府県単位の警報メッセージの記録。
  // ------------------
  // キーは `${channelId}\n${都道府県名}`
  private readonly warningMessages = new Map<
    string,
    {messageId: string; at: number}
  >();
  // ------------------
  // 停電の前回投稿分の市区町村（バッジ判定用）。
  // ------------------
  // キーはイベントの同一性。抑制された縮小・同戸数変化では更新せず、
  // 読者から見た「前回投稿との差分」を保つ。再生分では最後の状態を
  // 基準として取り込む
  private readonly powerOutagePrev = new Map<
    string,
    PowerOutageMunicipality[]
  >();
  // ------------------
  // 津波でメンション済みのグレード（チャンネル＋同一性）。
  // ------------------
  // 同じグレードの続報では再メンションせず、格上げ時だけ改めて
  // メンションする
  private readonly tsunamiMentioned = new Map<
    string,
    {rank: number; at: number}
  >();
  // ------------------
  // 警報音つき動画を投稿済みの系列（チャンネル＋系列キー）。
  // ------------------
  private readonly alertVideoSent = new Map<string, number>();
  // ------------------
  // 警報音つき動画の生成器（未注入・無効時は undefined）。
  // ------------------
  private readonly alertVideo?: AlertVideoProvider;
  // 🌊 河川・ダムの通知量抑制ポリシー（state.ts。環境変数で上書き可）
  private readonly policy: RiverDamPolicy;
  // 🌦️ 洪水予報・気象情報の通知量抑制ポリシー（state.ts。同上）
  private readonly infoPolicy: InfoPolicy;
  // 🌍 国外地震の投稿ゲートのポリシー（state.ts。同上）
  private readonly foreignPolicy: ForeignQuakePolicy;
  // 🛣️ 道路規制情報の通知量抑制ポリシー（state.ts。同上）
  private readonly roadPolicy: RoadClosurePolicy;
  // 🚗 交通量異常の通知量抑制ポリシー（state.ts。同上）
  private readonly trafficPolicy: TrafficAnomalyPolicy;

  constructor(
    private readonly store: SubscriptionStore,
    private readonly sender: ChannelSender,
    log?: (message: string) => void,
    private readonly maps?: MapProvider,
    // 🕐 現在時刻の供給元（地震の古さガード用。テストで固定できる）
    now: () => number = () => Date.now(),
    // 🌊 河川・ダムのポリシー（既定は環境変数から解決する）
    policy: RiverDamPolicy = riverDamPolicyFromEnv(),
    // 🌦️ 洪水予報・気象情報のポリシー（既定は環境変数から解決する）
    infoPolicy: InfoPolicy = infoPolicyFromEnv(),
    // 🌍 国外地震の投稿ゲートのポリシー（既定は環境変数から解決する）
    foreignPolicy: ForeignQuakePolicy = foreignQuakePolicyFromEnv(),
    // 🛣️ 道路規制情報のポリシー（既定は環境変数から解決する）
    roadPolicy: RoadClosurePolicy = roadClosurePolicyFromEnv(),
    // 🚗 交通量異常のポリシー（既定は環境変数から解決する）
    trafficPolicy: TrafficAnomalyPolicy = trafficAnomalyPolicyFromEnv(),
    // 💾 重複排除の状態ファイル（未指定ならメモリのみ。ハブ側の仕様）
    dedupeFile?: string,
    // ------------------
    // 追加オプション（警報音つき動画の生成器）。
    // ------------------
    options: {alertVideo?: AlertVideoProvider} = {},
  ) {
    this.alertVideo = options.alertVideo;
    this.dedupe = new DedupeTracker(
      5000,
      dedupeFile ? {filePath: dedupeFile, log: log ?? (() => {})} : undefined,
    );
    this.policy = policy;
    this.infoPolicy = infoPolicy;
    this.foreignPolicy = foreignPolicy;
    this.roadPolicy = roadPolicy;
    this.trafficPolicy = trafficPolicy;
    this.state = new EventStateTracker(
      now,
      policy,
      infoPolicy,
      roadPolicy,
      trafficPolicy,
    );
    this.log = log ?? (() => {});
    this.now = now;
  }

  // 📌 有効集合型・遷移型の種別はトラッカーで通知可否を決める。
  // 地震も古さガードのためトラッカーで判定する。それ以外の種別は
  // 常に通知対象（重複排除は別途かかる）
  private track(event: NotifiableEvent, replay: boolean): TrackDecision {
    switch (event.kind) {
      case 'quake': {
        const decision = this.state.applyQuake(event, replay);
        // 🌍 国外地震の投稿ゲート（日本語プロファイルのみ。英語
        // プロファイルは別の調停役で対象外）。抑制してもトラッカー
        // の基準記録（最大震度）は残るため、後続の更新が条件を
        // 満たせばその時点で投稿される。シリーズ追跡は配信側
        // （deliverQuake）で行うため、抑制されたイベントは
        // シリーズも始めない
        if (
          decision.type === 'notify' &&
          !foreignQuakeShouldNotify(event, this.foreignPolicy)
        ) {
          return {type: 'skip'};
        }
        return decision;
      }
      case 'warning':
        return this.state.applyWarning(event, replay);
      case 'sediment':
        return this.state.applySediment(event, replay);
      case 'heat':
        return this.state.applyHeat(event, replay);
      case 'lightning':
        // ⚡ 雷活動度は県単位の有効集合で、新規発生・活動度3以上へ
        // の上昇・全解除だけをトラッカーで通す
        return this.state.applyLightning(event, replay);
      case 'hazard-risk':
        // 🌧️ 危険度分布は県単位の有効集合で、新規発生・危険度4以上
        // への上昇・全解除だけをトラッカーで通す
        return this.state.applyHazardRisk(event, replay);
      case 'fdma-report':
        // 🚒 被害報は災害単位の最新値型で、新規災害と被害数値が
        // 変わった報だけをトラッカーで通す
        return this.state.applyFdmaReport(event, replay);
      case 'marine-warning':
        // 🚢 海上警報は官署（系列）単位のスナップショット型で、
        // 新規発表・種別の新規追加（格上げを含む）・全解除だけ
        // をトラッカーで通す。海上予報は定時の発表ごとに通知
        // するためトラッカーを通さない（既定の通知判定）
        return this.state.applyMarineWarning(event, replay);
      case 'outlook':
        // 🔭 長期見通しは系列（系統＋官署＋標題＋対象周期）の
        // 初回だけをトラッカーで通す。早期注意情報は定時電文の
        // 常設型のためトラッカーで常に抑える
        return this.state.applyOutlook(event, replay);
      case 'tide':
        // 🌊 潮位観測情報は観測点ごとの最新値型で、基準潮位との
        // 位置づけ（standardState）が警報級以上へ上がった遷移と
        // 超過からの回復だけをトラッカーで通す
        return this.state.applyTide(event, replay);
      case 'river':
        return this.state.applyRiver(event, replay);
      case 'dam':
        return this.state.applyDam(event, replay);
      case 'flood':
        // 🌊 洪水予報は予報ごとの深刻度遷移をトラッカーで節目だけ通す
        return this.state.applyFlood(event, replay);
      case 'weather-info':
        // 🌦️ 気象情報は系列（官署＋標題）のクールダウンで続報を寄せる
        return this.state.applyWeatherInfo(event, replay);
      case 'power-outage':
        /*
         * ------------------
         * 集約DTOの再送を抑えるため状態トラッカーで判定する
         * ------------------
         */
        return this.state.applyPowerOutage(event, replay);
      case 'telecom-outage':
        // 📶 通信障害はハブが transition を付けないため、前回状態を
        // 保持するトラッカーで発生・悪化・復旧だけを通す
        return this.state.applyTelecomOutage(event, replay);
      case 'road-closure':
        // 🛣️ 道路規制は開始と解除の節目だけをトラッカーで通す
        // （内容の更新は抑え、初回誤認は古さガードで防ぐ）
        return this.state.applyRoadClosure(event, replay);
      case 'traffic-anomaly':
        // 🚗 交通量異常は観測点・方向ごとの有効集合で、発火と
        // 解消だけをトラッカーで通す（発火条件そのものが節目
        // であり、継続中の更新は抑える）
        return this.state.applyTrafficAnomaly(event, replay);
      default:
        return {type: 'notify', change: 'publish'};
    }
  }

  async handleEvent(
    event: AtlasEventBase,
    opts: {replay: boolean},
  ): Promise<void> {
    if (!isNotifiableEvent(event)) {
      this.dedupe.mark(event);
      return;
    }
    /* ------------------
       実イベントの重複は状態判定より前に落とす。判定を先に
       通すと、解除済みの警報の古い版の再送で有効集合へ
       戻ったり、クールダウンが延びたりして状態が壊れる。
       再生分は状態構築のため常に判定へ通す。
       ------------------ */
    if (!opts.replay && !this.dedupe.shouldNotify(event)) return;
    const decision = this.track(event, opts.replay);
    if (opts.replay) {
      this.dedupe.mark(event);
      this.observeReplay(event);
      return;
    }
    // ------------------
    // 気象警報は都道府県単位で既存メッセージを編集する。
    // ------------------
    // 解除・抑制の判定も含めてここで捌き、集約できない場合だけ
    // 従来経路へ倒す。既見化は集約処理の成功後にする
    if (event.kind === 'warning') {
      if (await this.deliverWarningPrefecture(event, decision)) {
        this.dedupe.mark(event);
        return;
      }
    }
    if (decision.type === 'skip') {
      this.dedupe.mark(event);
      return;
    }
    if (decision.type === 'all-released') {
      const kind = event.kind as
        'warning' | 'sediment' | 'heat' | 'lightning' | 'hazard-risk';
      const targets = this.store.targetsForKind(kind);
      this.dedupe.mark(event);
      if (targets.length === 0) return;
      const embed = allReleasedEmbed(kind);
      let postedChannels = 0;
      for (const sub of targets) {
        if (await this.trySend(sub.channelId, {embed})) postedChannels++;
      }
      if (postedChannels > 0) {
        this.log(formatPostLog(event, postedChannels, this.now()));
      }
      return;
    }
    // 🌊 河川は即時に送らず、水系単位の集約バッチへ回す（同一水系
    // の悪化を窓の分だけ待って1件にまとめる）
    if (event.kind === 'river') {
      this.dedupe.mark(event);
      this.enqueueRiver(event);
      return;
    }
    // 🛣️ 道路規制も即時に送らず、都道府県単位の集約バッチへ回す
    // （同じポーリングで同時に始まる規制の束を1件にまとめる）
    if (event.kind === 'road-closure') {
      this.dedupe.mark(event);
      this.enqueueRoadClosure(event);
      return;
    }
    // 🚗 交通量異常も即時に送らず、状態単位の集約バッチへ回す
    // （降雪・大規模規制の発生時に同時に発火する観測点の束を
    // 1件にまとめる）
    if (event.kind === 'traffic-anomaly') {
      this.dedupe.mark(event);
      this.enqueueTrafficAnomaly(event);
      return;
    }
    const targets = this.store.targetsFor(event);
    if (targets.length === 0) {
      this.dedupe.mark(event);
      return;
    }
    // ------------------
    // 停電は前回投稿との差分バッジつきで組み立てる。
    // ------------------
    const embed =
      event.kind === 'power-outage'
        ? buildPowerOutageEmbed(
            event,
            diffPowerOutageMunicipalities(
              this.powerOutagePrev.get(eventIdentity(event)) ?? null,
              event.municipalities ?? [],
            ),
          )
        : buildNotificationEmbed(event, decision.change);
    let attachment: OutgoingAttachment | undefined;
    if (this.maps) {
      try {
        attachment = (await this.maps.generate(event)) ?? undefined;
      } catch (err) {
        this.log(
          `地図の生成に失敗しました (kind=${event.kind}): ${describeError(err)}`,
        );
      }
      if (attachment) {
        attachment = sanitizeAttachment(attachment);
        embed.setImage(`attachment://${attachment.name}`);
      }
    }
    /* ------------------
       Embed構築まで成功してから既見にする。構築失敗で既見に
       すると、再送されても二度と投稿されないためである。
       送信失敗は一部チャンネルだけ成功しうるため、ここで
       既見にして重複投稿を避ける。
       ------------------ */
    this.dedupe.mark(event);
    // 📬 新規投稿が成功したチャンネル数を数え、イベントごとに
    // 1行だけ投稿記録を残す（編集は数えない。配信時間の実測用）
    let postedChannels = 0;
    // ------------------
    // 本体が届いたチャンネル（動画の追随先の判定用）。
    // ------------------
    const deliveredChannelIds = new Set<string>();
    for (const sub of targets) {
      const message = this.withMention({embed, attachment}, sub, event);
      if (event.kind === 'eew') {
        const result = await this.deliverEew(sub.channelId, event, message);
        if (result === 'posted') postedChannels++;
        if (result === 'posted' || result === 'edited') {
          deliveredChannelIds.add(sub.channelId);
        }
      } else if (event.kind === 'quake') {
        const result = await this.deliverQuake(sub.channelId, event, message);
        if (result === 'posted') postedChannels++;
        if (result === 'posted' || result === 'edited') {
          deliveredChannelIds.add(sub.channelId);
        }
      } else if (await this.trySend(sub.channelId, message)) {
        postedChannels++;
        deliveredChannelIds.add(sub.channelId);
        this.recordTsunamiMention(sub.channelId, event, message);
      }
    }
    if (postedChannels > 0) {
      this.log(formatPostLog(event, postedChannels, this.now()));
    }
    // ------------------
    // 停電の差分基準は投稿できた場合だけ進める。
    // ------------------
    if (event.kind === 'power-outage' && postedChannels > 0) {
      if (event.status === 'recovered') {
        this.powerOutagePrev.delete(eventIdentity(event));
      } else {
        this.powerOutagePrev.set(
          eventIdentity(event),
          (event.municipalities ?? []).map(m => ({...m})),
        );
      }
    }
    // ------------------
    // 警報音つき動画は本体の後に追随投稿する。
    // ------------------
    // 文章とカードの配信を動画生成で遅らせないため、生成はここで
    // 初めて行い、失敗しても本体には影響しない
    await this.deliverAlertVideo(
      event,
      targets,
      deliveredChannelIds,
      attachment,
    );
  }

  // ------------------
  // 再生分から集約状態だけを構築する。
  // ------------------
  // 警報の区域集合・停電の差分基準・津波のメンション済み・動画の
  // 投稿済みを取り込み、再起動直後の更新で再メンションや動画の
  // 再投稿をしないようにする
  private observeReplay(event: NotifiableEvent): void {
    if (event.kind === 'warning') {
      const pref = warningPrefectureKey(event);
      if (pref === null) return;
      let areas = this.warningAreas.get(pref);
      if (!areas) {
        areas = new Map();
        this.warningAreas.set(pref, areas);
      }
      if (event.released) areas.delete(eventIdentity(event));
      else areas.set(eventIdentity(event), event);
      return;
    }
    if (event.kind === 'power-outage') {
      if (event.status === 'recovered') {
        this.powerOutagePrev.delete(eventIdentity(event));
      } else {
        this.powerOutagePrev.set(
          eventIdentity(event),
          (event.municipalities ?? []).map(m => ({...m})),
        );
      }
      return;
    }
    if (event.kind === 'tsunami' && isAlertVideoTarget(event)) {
      for (const sub of this.store.targetsFor(event)) {
        this.tsunamiMentioned.set(`${sub.channelId}\n${eventIdentity(event)}`, {
          rank: tsunamiGradeRank(event.grade),
          at: this.now(),
        });
      }
    }
    if (isAlertVideoTarget(event)) {
      const series = alertVideoSeriesKey(event);
      for (const sub of this.store.targetsFor(event)) {
        this.alertVideoSent.set(`${sub.channelId}\n${series}`, this.now());
      }
    }
  }

  // ------------------
  // 購読設定に応じたメンションを付ける。
  // ------------------
  // 条件に当たらない・設定が無い場合はそのまま返す。津波は同じ
  // グレードでメンション済みなら付けない（格上げ時だけ付ける）
  private withMention(
    message: OutgoingMessage,
    sub: Subscription,
    event: NotifiableEvent,
  ): OutgoingMessage {
    const roleId = mentionRoleFor(sub.mention, event);
    if (roleId === null) return message;
    if (event.kind === 'tsunami') {
      const recorded = this.tsunamiMentioned.get(
        `${sub.channelId}\n${eventIdentity(event)}`,
      );
      if (recorded && recorded.rank >= tsunamiGradeRank(event.grade)) {
        return message;
      }
    }
    return {...message, content: mentionContent(roleId), mentionRoleId: roleId};
  }

  // ------------------
  // 津波のメンション済みを記録する（投稿成功後）。
  // ------------------
  private recordTsunamiMention(
    channelId: string,
    event: NotifiableEvent,
    message: OutgoingMessage,
  ): void {
    if (event.kind !== 'tsunami' || message.mentionRoleId === undefined) {
      return;
    }
    this.sweepMentionRecords();
    this.tsunamiMentioned.set(`${channelId}\n${eventIdentity(event)}`, {
      rank: tsunamiGradeRank(event.grade),
      at: this.now(),
    });
  }

  // ------------------
  // メンション・動画の記録の間引き（72時間）。
  // ------------------
  private sweepMentionRecords(): void {
    const cutoff = this.now() - 72 * 60 * 60 * 1000;
    for (const [key, entry] of this.tsunamiMentioned) {
      if (entry.at < cutoff) this.tsunamiMentioned.delete(key);
    }
    for (const [key, at] of this.alertVideoSent) {
      if (at < cutoff) this.alertVideoSent.delete(key);
    }
  }

  // ------------------
  // 警報音つき動画の追随投稿。
  // ------------------
  // 重大情報の系列ごとにチャンネル単位で1回だけ投稿する。生成は
  // 全チャンネル分を1回で済ませ、失敗時は通常投稿だけになる
  private async deliverAlertVideo(
    event: NotifiableEvent,
    targets: Subscription[],
    deliveredChannelIds: ReadonlySet<string>,
    card: OutgoingAttachment | undefined,
  ): Promise<void> {
    if (!this.alertVideo || !isAlertVideoTarget(event)) return;
    this.sweepMentionRecords();
    const series = alertVideoSeriesKey(event);
    const channels = targets.filter(
      sub =>
        deliveredChannelIds.has(sub.channelId) &&
        alertVideoEnabled(sub) &&
        !this.alertVideoSent.has(`${sub.channelId}\n${series}`),
    );
    if (channels.length === 0) return;
    let video: OutgoingAttachment | null = null;
    try {
      video = await this.alertVideo.generate(event, card);
    } catch (err) {
      this.log(
        `警報音つき動画の生成に失敗しました (kind=${event.kind}): ${describeError(err)}`,
      );
    }
    if (!video) return;
    const embed = new EmbedBuilder()
      .setTitle('警報音つき動画')
      .setColor(0xd32f2f)
      .setDescription(
        '重大情報のため、警報音つきの動画を添付します。音量に注意してください。',
      );
    for (const sub of channels) {
      // ------------------
      // 動画では再メンションしない。
      // ------------------
      if (await this.trySend(sub.channelId, {embed, attachment: video})) {
        this.alertVideoSent.set(`${sub.channelId}\n${series}`, this.now());
      }
    }
  }

  // ------------------
  // 気象警報を都道府県単位で届ける。
  // ------------------
  // 同一都道府県の更新は既存メッセージを編集し、新規投稿を抑制する。
  // 解除時は残りの区域、または全解除の旨を編集反映する。集約
  // できない（都道府県不明）場合と、編集対象が無く全解除のまとめ
  // 通知へ倒すべき場合だけ false を返す
  private async deliverWarningPrefecture(
    event: WarningEvent,
    decision: TrackDecision,
  ): Promise<boolean> {
    const pref = warningPrefectureKey(event);
    if (pref === null) return false;
    let areas = this.warningAreas.get(pref);
    if (!areas) {
      areas = new Map();
      this.warningAreas.set(pref, areas);
    }
    if (event.released) areas.delete(eventIdentity(event));
    else areas.set(eventIdentity(event), event);
    // ------------------
    // 解除は判定が skip でも編集反映する。
    // ------------------
    if (decision.type === 'skip' && !event.released) return true;
    const targets = this.store.targetsFor(event);
    if (event.released) {
      let editedAny = false;
      for (const sub of targets) {
        const key = `${sub.channelId}\n${pref}`;
        const record = this.warningMessages.get(key);
        if (!record) continue;
        const embed =
          areas.size > 0
            ? buildWarningPrefectureEmbed(pref, [...areas.values()], 'change')
            : buildWarningPrefectureReleasedEmbed(pref);
        try {
          await this.sender.edit(sub.channelId, record.messageId, {embed});
          editedAny = true;
          record.at = this.now();
          if (areas.size === 0) this.warningMessages.delete(key);
        } catch (err) {
          this.log(
            `気象警報のメッセージ編集に失敗しました (channel=${sub.channelId}): ${describeError(err)}`,
          );
          this.warningMessages.delete(key);
        }
      }
      if (areas.size === 0) this.warningAreas.delete(pref);
      // ------------------
      // 編集対象が無い全解除だけまとめ通知へ倒す。
      // ------------------
      return editedAny || decision.type !== 'all-released';
    }
    if (decision.type !== 'notify' || targets.length === 0) return true;
    const embed = buildWarningPrefectureEmbed(
      pref,
      [...areas.values()],
      decision.change,
    );
    let attachment: OutgoingAttachment | undefined;
    if (this.maps) {
      try {
        attachment = (await this.maps.generate(event)) ?? undefined;
      } catch (err) {
        this.log(
          `地図の生成に失敗しました (kind=warning): ${describeError(err)}`,
        );
      }
      if (attachment) embed.setImage(`attachment://${attachment.name}`);
    }
    let postedChannels = 0;
    for (const sub of targets) {
      const key = `${sub.channelId}\n${pref}`;
      const record = this.warningMessages.get(key);
      if (record) {
        try {
          await this.sender.edit(sub.channelId, record.messageId, {
            embed,
            attachment,
          });
          record.at = this.now();
          continue;
        } catch (err) {
          this.log(
            `気象警報のメッセージ編集に失敗しました (channel=${sub.channelId}): ${describeError(err)} — 新規投稿に切り替えます`,
          );
          this.warningMessages.delete(key);
        }
      }
      try {
        const messageId = await this.sender.send(sub.channelId, {
          embed,
          attachment,
        });
        postedChannels++;
        if (messageId !== null) {
          this.warningMessages.set(key, {messageId, at: this.now()});
        }
      } catch (err) {
        this.log(
          `通知の送信に失敗しました (channel=${sub.channelId}): ${describeError(err)}`,
        );
      }
    }
    if (postedChannels > 0) {
      this.log(formatPostLog(event, postedChannels, this.now()));
    }
    return true;
  }

  private async trySend(
    channelId: string,
    message: OutgoingMessage,
  ): Promise<boolean> {
    try {
      await this.sender.send(channelId, message);
      return true;
    } catch (err) {
      this.log(
        `通知の送信に失敗しました (channel=${channelId}): ${describeError(err)}`,
      );
      return false;
    }
  }

  // 🌊 河川の悪化を水系単位のバッチへ積む。窓はバッチの最初の
  // イベントから数え、窓内の後続はタイマーを延長しない（雨の
  // ピークで無期限に先送りされないため）。同じ観測所が窓内で
  // さらに悪化した場合は、最も深刻な版だけを残す
  private enqueueRiver(event: RiverEvent): void {
    const key = event.systemName || event.riverName || '(水系不明)';
    let batch = this.riverBatches.get(key);
    if (!batch) {
      batch = {events: new Map(), timer: null};
      this.riverBatches.set(key, batch);
    }
    const prev = batch.events.get(event.stationCode);
    if (!prev || event.stateSeverity >= prev.stateSeverity) {
      batch.events.set(event.stationCode, event);
    }
    if (batch.timer === null) {
      batch.timer = setTimeout(() => {
        void this.flushRiverBatch(key).catch(err =>
          this.log(`河川バッチの送信に失敗しました: ${describeError(err)}`),
        );
      }, this.policy.riverBatchWindowMs);
      // 📌 バッチのタイマーだけでプロセスを生かし続けない
      batch.timer.unref?.();
    }
  }

  // 🌊 溜まっている河川バッチを全て即時に送る（テスト・検証用）
  async flushRiverBatches(): Promise<void> {
    for (const key of [...this.riverBatches.keys()]) {
      await this.flushRiverBatch(key);
    }
  }

  // 🌊 1水系分のバッチを1件の通知として送る。宛先はバッチ内の
  // 各イベントの購読判定の和集合（河川の購読判定は種別の ON/OFF
  // だけなので通常は全イベントで一致するが、判定は
  // イベント単位で通す）。Embed は1観測所なら単独 Embed、
  // 複数なら集約 Embed。地図は最も深刻な観測所のものを付ける
  // （集約 Embed の一覧には全観測所が載る）
  private async flushRiverBatch(key: string): Promise<void> {
    const batch = this.riverBatches.get(key);
    if (!batch) return;
    this.riverBatches.delete(key);
    if (batch.timer !== null) clearTimeout(batch.timer);
    const events = [...batch.events.values()].sort(
      (a, b) => b.stateSeverity - a.stateSeverity,
    );
    if (events.length === 0) return;
    const representative = events[0];
    const byChannel = new Map<string, Subscription>();
    for (const e of events) {
      for (const sub of this.store.targetsFor(e))
        byChannel.set(sub.channelId, sub);
    }
    const targets = [...byChannel.values()];
    if (targets.length === 0) return;
    const embed =
      events.length === 1
        ? buildRiverEmbed(events[0])
        : buildRiverBatchEmbed(events);
    let attachment: OutgoingAttachment | undefined;
    if (this.maps) {
      try {
        attachment = (await this.maps.generate(representative)) ?? undefined;
      } catch (err) {
        this.log(
          `地図の生成に失敗しました (kind=river): ${describeError(err)}`,
        );
      }
      if (attachment) {
        attachment = sanitizeAttachment(attachment);
        embed.setImage(`attachment://${attachment.name}`);
      }
    }
    let postedChannels = 0;
    for (const sub of targets) {
      if (await this.trySend(sub.channelId, {embed, attachment}))
        postedChannels++;
    }
    if (postedChannels > 0) {
      this.log(formatPostLog(representative, postedChannels, this.now()));
    }
  }

  // 🛣️ 道路規制の開始／解除を都道府県単位のバッチへ積む。キーは
  // 「状態＋グループ」で、開始と解除は別バッチにする（Embed の
  // 形が違うため）。窓は河川と同じくバッチの最初のイベントから
  // 数え、窓内の後続はタイマーを延長しない。同じ規制が窓内で
  // 再び届いた場合は新しい版で置き換える
  private enqueueRoadClosure(event: RoadClosureEvent): void {
    const key = `${event.status}\n${roadClosureGroupLabel(event)}`;
    let batch = this.roadClosureBatches.get(key);
    if (!batch) {
      batch = {events: new Map(), timer: null};
      this.roadClosureBatches.set(key, batch);
    }
    batch.events.set(eventIdentity(event), event);
    if (batch.timer === null) {
      batch.timer = setTimeout(() => {
        void this.flushRoadClosureBatch(key).catch(err =>
          this.log(`道路規制バッチの送信に失敗しました: ${describeError(err)}`),
        );
      }, this.roadPolicy.batchWindowMs);
      // 📌 バッチのタイマーだけでプロセスを生かし続けない
      batch.timer.unref?.();
    }
  }

  // 🛣️ 溜まっている道路規制バッチを全て即時に送る（テスト・検証用）
  async flushRoadClosureBatches(): Promise<void> {
    for (const key of [...this.roadClosureBatches.keys()]) {
      await this.flushRoadClosureBatch(key);
    }
  }

  // 🛣️ 1グループ分のバッチを1件の通知として送る。宛先はバッチ内の
  // 各イベントの購読判定の和集合（河川バッチと同じ）。Embed は
  // 1件なら通常の単独 Embed、複数なら集約 Embed。道路規制情報は
  // 座標を持たないため地図は付けない（MapService もこの種別には
  // 添付を返さない）
  private async flushRoadClosureBatch(key: string): Promise<void> {
    const batch = this.roadClosureBatches.get(key);
    if (!batch) return;
    this.roadClosureBatches.delete(key);
    if (batch.timer !== null) clearTimeout(batch.timer);
    const events = [...batch.events.values()];
    if (events.length === 0) return;
    const representative = events[0];
    const byChannel = new Map<string, Subscription>();
    for (const e of events) {
      for (const sub of this.store.targetsFor(e))
        byChannel.set(sub.channelId, sub);
    }
    const targets = [...byChannel.values()];
    if (targets.length === 0) return;
    const embed =
      events.length === 1
        ? buildRoadClosureEmbed(events[0])
        : buildRoadClosureBatchEmbed(events);
    let postedChannels = 0;
    for (const sub of targets) {
      if (await this.trySend(sub.channelId, {embed})) postedChannels++;
    }
    if (postedChannels > 0) {
      this.log(formatPostLog(representative, postedChannels, this.now()));
    }
  }

  // 🚗 交通量異常の発生／解消を状態単位のバッチへ積む。キーは
  // 状態だけ（発生と解消は Embed の形が違うため別バッチ）。
  // 窓は道路規制と同じくバッチの最初のイベントから数え、窓内
  // の後続はタイマーを延長しない。同じ観測点・方向が窓内で
  // 再び届いた場合は新しい版で置き換える
  private enqueueTrafficAnomaly(event: TrafficAnomalyEvent): void {
    const key = event.released ? 'released' : 'started';
    let batch = this.trafficAnomalyBatches.get(key);
    if (!batch) {
      batch = {events: new Map(), timer: null};
      this.trafficAnomalyBatches.set(key, batch);
    }
    batch.events.set(`${event.pointId}:${event.direction}`, event);
    if (batch.timer === null) {
      batch.timer = setTimeout(() => {
        void this.flushTrafficAnomalyBatch(key).catch(err =>
          this.log(
            `交通量異常バッチの送信に失敗しました: ${describeError(err)}`,
          ),
        );
      }, this.trafficPolicy.batchWindowMs);
      // 📌 バッチのタイマーだけでプロセスを生かし続けない
      batch.timer.unref?.();
    }
  }

  // 🚗 溜まっている交通量異常バッチを全て即時に送る（テスト・検証用）
  async flushTrafficAnomalyBatches(): Promise<void> {
    for (const key of [...this.trafficAnomalyBatches.keys()]) {
      await this.flushTrafficAnomalyBatch(key);
    }
  }

  // 🚗 1状態分のバッチを1件の通知として送る。宛先はバッチ内の
  // 各イベントの購読判定の和集合（道路規制バッチと同じ）。
  // Embed は1件なら通常の単独 Embed、複数なら集約 Embed。
  // 地図は最も平常比の低い（落ち込みの大きい）観測点のものを
  // 付ける（集約 Embed の一覧には全観測点が載る）
  private async flushTrafficAnomalyBatch(key: string): Promise<void> {
    const batch = this.trafficAnomalyBatches.get(key);
    if (!batch) return;
    this.trafficAnomalyBatches.delete(key);
    if (batch.timer !== null) clearTimeout(batch.timer);
    const events = [...batch.events.values()].sort((a, b) => a.ratio - b.ratio);
    if (events.length === 0) return;
    const representative = events[0];
    const byChannel = new Map<string, Subscription>();
    for (const e of events) {
      for (const sub of this.store.targetsFor(e))
        byChannel.set(sub.channelId, sub);
    }
    const targets = [...byChannel.values()];
    if (targets.length === 0) return;
    const embed =
      events.length === 1
        ? buildTrafficAnomalyEmbed(events[0])
        : buildTrafficAnomalyBatchEmbed(events);
    let attachment: OutgoingAttachment | undefined;
    if (this.maps) {
      try {
        attachment = (await this.maps.generate(representative)) ?? undefined;
      } catch (err) {
        this.log(
          `地図の生成に失敗しました (kind=traffic-anomaly): ${describeError(err)}`,
        );
      }
      if (attachment) {
        attachment = sanitizeAttachment(attachment);
        embed.setImage(`attachment://${attachment.name}`);
      }
    }
    let postedChannels = 0;
    for (const sub of targets) {
      if (await this.trySend(sub.channelId, {embed, attachment}))
        postedChannels++;
    }
    if (postedChannels > 0) {
      this.log(formatPostLog(representative, postedChannels, this.now()));
    }
  }

  // ✏️ EEW の1報分を届ける。第2報以降は第1報のメッセージを編集し、
  // 編集に失敗したら新規投稿にフォールバックする（報を取りこぼさない）。
  // 適用済みより古い報、同一報番号の重複（別経路の同報）、最終報・
  // 取消報の適用後に遅れて届く同内容の報は、投稿も編集もしない。
  // 戻り値は投稿記録用: 新規投稿="posted" / 編集="edited" /
  // 抑制="suppressed" / 失敗="failed"
  private async deliverEew(
    channelId: string,
    event: EewEvent,
    message: OutgoingMessage,
  ): Promise<'posted' | 'edited' | 'suppressed' | 'failed'> {
    this.sweepEewMessages();
    // 📌 系列の同一性は JMA EventID を正とする（dmdss / wolfx-ws /
    // wolfx-http で共通）。無い場合だけ安定 ID (id)、baseKey の順で
    // 取る (id の経緯は quakeSeriesKey のコメント参照)
    const seriesKey =
      typeof event.eventId === 'string' && event.eventId !== ''
        ? `eew:${event.eventId}`
        : typeof event.id === 'string' && event.id !== ''
          ? event.id
          : event.baseKey;
    const key = `${channelId}\n${seriesKey}`;
    const done = event.isFinal || event.cancel;
    const serial =
      typeof event.serial === 'number' && Number.isFinite(event.serial)
        ? event.serial
        : null;
    const existing = this.eewMessages.get(key);
    if (existing) {
      // 📌 古い報への逆行と、同報の重複適用を防ぐ。同一報番号でも
      // 未適用の最終報・取消報だけは編集を通す（最終化は新情報）。
      // 報番号が取れない報は、終了適用後の終了報だけを重複とみなす。
      // 同じ系列行（key一致）の同報更新は、VXSE45側だけが持つ
      // 長周期階級等の追補がありうるため編集を通し、別経路の同報
      // 重複だけを抑える
      const sameRow = event.key === existing.key;
      const stale =
        serial !== null &&
        existing.serial !== null &&
        (serial < existing.serial ||
          (serial === existing.serial && !sameRow && (existing.done || !done)));
      const duplicateDone =
        serial === null && existing.done && done && !sameRow;
      /* ------------------
         最終報・取消報の適用後に、同じ報番号（または報番号
         不明）の非終了報で表示を戻さない。同一系列行の追補
         でも、終了表示を消す編集は逆行になるためである。
         ------------------ */
      const regressFromDone =
        existing.done &&
        !done &&
        (serial === null ||
          existing.serial === null ||
          serial <= existing.serial);
      if (stale || duplicateDone || regressFromDone) return 'suppressed';
      // ------------------
      // 警報への格上げで初めてメンション対象になった場合は、
      // ------------------
      // 編集では通知が飛ばないため新規投稿に切り替える。メンション
      // 済みの系列の続報は編集で再メンションしない
      if (message.mentionRoleId !== undefined && !existing.mentioned) {
        // このまま下の新規投稿へ進む
      } else {
        try {
          await this.sender.edit(
            channelId,
            existing.messageId,
            withoutMention(message),
          );
          existing.serial =
            serial === null
              ? existing.serial
              : Math.max(existing.serial ?? serial, serial);
          existing.done = existing.done || done;
          existing.key = event.key;
          existing.at = this.now();
          return 'edited';
        } catch (err) {
          this.log(
            `EEW のメッセージ編集に失敗しました (channel=${channelId}): ${describeError(err)} — 新規投稿に切り替えます`,
          );
          // 📌 このまま新規投稿にフォールバックする
        }
      }
    }
    let messageId: string | null = null;
    let delivered = false;
    try {
      messageId = await this.sender.send(channelId, message);
      delivered = true;
    } catch (err) {
      this.log(
        `通知の送信に失敗しました (channel=${channelId}): ${describeError(err)}`,
      );
    }
    if (!delivered) return 'failed'; // 📌 既存の記録はそのまま残し、次の報で編集を再試行する
    if (messageId === null) {
      // 📌 メッセージ ID を得られず追跡できない場合は記録を残さない
      // （次報は新規投稿になる）
      this.eewMessages.delete(key);
    } else {
      // 📌 最終報・取消報でも記録を残し、遅れて届く別経路の同内容を
      // 抑える（間引きは sweepEewMessages の3時間）
      this.eewMessages.set(key, {
        messageId,
        serial,
        done,
        at: this.now(),
        key: event.key,
        mentioned:
          (existing?.mentioned ?? false) || message.mentionRoleId !== undefined,
      });
    }
    return 'posted';
  }

  // 🧹 終わらなかった系列の記録が溜まり続けないよう、最終更新から
  // 3時間を超えたものを EEW 配信のついでに間引く（EEW の系列は
  // 通常数分で終わるため、3時間は十分に余裕を持った上限）
  private sweepEewMessages(): void {
    const cutoff = this.now() - 3 * 60 * 60 * 1000;
    for (const [key, entry] of this.eewMessages) {
      if (entry.at < cutoff) this.eewMessages.delete(key);
    }
  }

  // ✏️ 地震の1件分を届ける。震度速報の段階で投稿したメッセージが
  // ある系列に詳細報が届いたら、そのメッセージを編集して内容を
  // 差し替える。ただし最大震度が上がった場合は新規投稿する
  // （編集では新しい投稿として目立たないため）。
  // 編集に失敗したら新規投稿にフォールバックする。
  // 詳細が適用済みの系列では、最大震度が上がらない後続更新は段階を
  // 問わず投稿も編集もしない。詳細到着前の更新は投稿する。
  // 戻り値は投稿記録用: 新規投稿="posted" / 編集="edited" /
  // 抑制="suppressed" / 失敗="failed"
  private async deliverQuake(
    channelId: string,
    event: QuakeEvent,
    message: OutgoingMessage,
  ): Promise<'posted' | 'edited' | 'suppressed' | 'failed'> {
    this.sweepQuakeMessages();
    // 🌍 国外地震も系列の追跡対象にする。国外は複数機関の統合で
    // 更新される: 先に届いた機関の版を投稿した直後、ハブが別機関を
    // 統合して同じ系列を再配信するため、無条件の新規投稿では同じ
    // 地震が二重に並ぶ（実例: 台湾 M4.5 で CWA 版の投稿直後に
    // CWA+EMSC 統合版が届く形）。国外には速報→詳細の段階が
    // 無く初版が完成形のため、初版を「詳細適用済み」として記録し、
    // 以後の同程度以下の更新は国内の詳細適用済み系列と同じく抑える
    const key = `${channelId}\n${quakeSeriesKey(event)}`;
    const existing = this.quakeMessages.get(key);
    // 📌 詳細適用済みの系列で、表示中の最大震度を超えない更新は
    // 丸ごと抑える。詳細の再送・同程度の続報でチャンネルに同じ地震
    // が積み上がるのを防ぐための抑制で、日常の配信をログに残さない
    // 既存の作法に合わせ、抑制自体はログに出さない
    if (
      existing?.detailApplied &&
      event.maxScale <= existing.maxScale &&
      // ------------------
      // 未メンションで条件に当たった更新は抑制しない。
      // ------------------
      !(message.mentionRoleId !== undefined && !existing.mentioned)
    ) {
      return 'suppressed';
    }
    // 📌 続報（震源情報 Destination と詳細報）が「そのチャンネルで
    // 表示中の最大震度」を上回らない場合だけ編集する。上回る場合は
    // 下の新規投稿に進み、その投稿が系列の新しい基準になる。
    // 震源情報は震度速報の続報であり、新規投稿にすると同じ地震が
    // 段階ごとに並ぶ（2026-12-14実測: 震度速報・震源情報で2投稿）。
    // 震源情報自体は最大震度を持たないことがあるため、基準の
    // 最大震度は後退させず、詳細適用済みにもしない（後続の詳細報で
    // 再び差し替える）
    const isDestinationStage =
      !event.foreign && event.issueType === 'Destination';
    if (
      existing &&
      (isQuakeDetailStage(event) || isDestinationStage) &&
      (existing.maxScale <= 0 || event.maxScale <= existing.maxScale) &&
      // ------------------
      // 初めてメンション対象になった場合は新規投稿にする。
      // ------------------
      !(message.mentionRoleId !== undefined && !existing.mentioned)
    ) {
      try {
        await this.sender.edit(
          channelId,
          existing.messageId,
          withoutMention(message),
        );
        // 📌 詳細を適用したら記録は破棄せず「詳細適用済み」として
        // 残す。基準の最大震度は、編集後の投稿が表示している最大
        // 震度に置き換える（震源情報で不明な場合は従来値を保つ）。
        // 以後の同程度更新は上の判定で抑える
        this.quakeMessages.set(key, {
          messageId: existing.messageId,
          maxScale: Math.max(existing.maxScale, event.maxScale),
          detailApplied: existing.detailApplied || isQuakeDetailStage(event),
          at: this.now(),
          mentioned: existing.mentioned,
        });
        return 'edited';
      } catch (err) {
        this.log(
          `地震のメッセージ編集に失敗しました (channel=${channelId}): ${describeError(err)} — 新規投稿に切り替えます`,
        );
        // 📌 このまま新規投稿にフォールバックする
      }
    }
    let messageId: string | null = null;
    let delivered = false;
    try {
      messageId = await this.sender.send(channelId, message);
      delivered = true;
    } catch (err) {
      this.log(
        `通知の送信に失敗しました (channel=${channelId}): ${describeError(err)}`,
      );
    }
    if (!delivered) return 'failed'; // 📌 既存の記録はそのまま残し、次の更新で再試行する
    if (messageId === null) {
      // 📌 メッセージ ID を得られず追跡できない場合は記録を残さない
      // （次は新規投稿になる）
      this.quakeMessages.delete(key);
    } else {
      // 📌 新規投稿が系列の新しい表示になるため、記録はその投稿へ
      // 移す。詳細の適用済みかどうかは「その投稿自体が詳細段階か」
      // で決まる: 初見が詳細報の場合や、上昇と同時に詳細が届いた
      // 場合は適用済みになり、逆に詳細適用済みの系列へ速報段階の
      // 上昇が届いた場合は、その投稿は詳細を含まないため未適用に
      // 戻し、後続の詳細報で再び差し替えられるようにする
      // （ / #22）。国外地震は段階が無く初版が完成形の
      // ため、常に適用済みとして記録する（統合更新の二重投稿防止）
      this.quakeMessages.set(key, {
        messageId,
        maxScale: event.maxScale,
        detailApplied: isQuakeDetailStage(event) || event.foreign,
        at: this.now(),
        mentioned:
          (existing?.mentioned ?? false) || message.mentionRoleId !== undefined,
      });
    }
    return 'posted';
  }

  // 🧹 系列の記録（詳細適用済みのものを含む）が溜まり続けないよう、
  // 最終更新から3時間を超えたものを地震配信のついでに間引く
  // （EEW と同じ）
  private sweepQuakeMessages(): void {
    const cutoff = this.now() - 3 * 60 * 60 * 1000;
    for (const [key, entry] of this.quakeMessages) {
      if (entry.at < cutoff) this.quakeMessages.delete(key);
    }
  }
}

// 📌 地震イベントの系列キー。安定 ID (id) を持つイベントは ID を
// 系列キーとする: ハブの key は接尾辞だけでなく、発生時刻を含む
// 前半部分もイベント統合で付け替わることがあるため（実例:
// 2026-12-03 伊勢湾 M2.6 で、発生 00:00 の key で投稿した直後に
// 発生 00:01 の key で統合版が届いた）、前半部分で取る作法では
// 同一系列を追い切れない。
// ID の無いイベントは、ハブのキー `551:<発生時刻>|<接尾辞>` の
// 前半部分で取る。接尾辞は詳細報で座標が判明すると震源名
// （未判明時は「不明」）から `@<緯度,経度>` へ変わるが、
// 前半部分は変わらない（「|」が無いキーはキー全体を系列キーと
// する）
export function quakeSeriesKey(event: Pick<QuakeEvent, 'key' | 'id'>): string {
  if (typeof event.id === 'string' && event.id !== '') return event.id;
  const i = event.key.lastIndexOf('|');
  return i > 0 ? event.key.slice(0, i) : event.key;
}

// ------------------
// 津波グレードの順位（メンションの格上げ判定用）。
// ------------------
function tsunamiGradeRank(grade: string): number {
  if (grade === 'MajorWarning') return 2;
  if (grade === 'Warning') return 1;
  return 0;
}

/* ------------------
   添付ファイル名を安全な形へ寄せる。種別名など外部由来の
   文字列が混ざると、空白や区切り文字でattachment参照が
   壊れて画像だけ表示されなくなるためである。
   ------------------ */
function sanitizeAttachment(
  attachment: OutgoingAttachment,
): OutgoingAttachment {
  if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(attachment.name)) {
    return attachment;
  }
  return {...attachment, name: 'atlas-map.png'};
}
