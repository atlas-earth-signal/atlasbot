// ==========================================
// 🗄️ 購読ストア（永続化と通知判定）
// ==========================================
import {readFileSync, writeFileSync, renameSync, mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {
  EVENT_KINDS,
  type AtlasEventBase,
  type EventKind,
  type QuakeEvent,
  type TsunamiEvent,
} from './types.js';
import {classifyRegion, REGION_IDS} from './regions.js';
import {FORECAST_CAPITALS} from './forecast.js';
import {validMentionSettings, type MentionSettings} from './mention.js';

export type {MentionSettings};
import {createLogger, type LogFn} from '../platform/log.js';

// 📦 購読ストア。チャンネル単位の購読を JSON ファイルで永続化する。
// 種別ごとの通知 ON/OFF（notifyKinds）を持ち、明示されていない
// 種別は種別ごとの既定値（KIND_DEFAULTS）で解決する。多くの
// 種別の既定は有効（true）で「未設定は有効」が原則。既定が
// 無効（false）の種別は、明示的に有効化したチャンネルへだけ
// 配信する。

export type NotifyKind = EventKind;
export const NOTIFY_KINDS: readonly NotifyKind[] = EVENT_KINDS;

// 📰 天気日報の種別 ID。ハブのイベント種別ではなく、Bot ローカルの
// 定期投稿（毎朝7時の天気予報くらべ）を /subscribe で切り替える
// ための識別子。イベントとして届くものではないため NOTIFY_KINDS
// には入れず、購読の状態は Subscription.forecastDaily で保持する
export const FORECAST_DAILY_KIND = 'forecast-daily' as const;

export interface Subscription {
  // 📌 ギルド ID
  guildId: string;
  // 📌 チャンネル ID
  channelId: string;
  // 📌 通知する最小震度コード（地震のみに適用）。既定 30 = 震度3
  minScale: number;
  // 📦 種別ごとの ON/OFF。明示された種別だけを保持する
  notifyKinds: Partial<Record<NotifyKind, boolean>>;
  // 🌍 国外地震の通知下限マグニチュード（任意）。国外地震の配信
  // 判定（matchesForeignSubscription）だけが使う。未設定は
  // DEFAULT_MIN_MAGNITUDE として解決する。日本語プロファイルの
  // 既存の判定（最小震度・種別）には影響しない
  minMagnitude?: number;
  // 🌍 国外地震の地域フィルタ（任意）。"all" または RegionId。
  // 国外地震の配信判定だけが使う。未設定は "all" として解決する
  region?: string;
  // 📰 天気日報（任意）。毎朝7時に天気予報くらべを投稿する設定で、
  // 存在すれば有効（location は県庁所在地名）。未設定は無効として
  // 解決する（イベント種別の「未設定は有効」とは逆。明示的な有効化
  // なしに定期投稿を始めないため）
  forecastDaily?: {location: string};
  // ------------------
  // ロールメンション設定（任意）。
  // ------------------
  // 重大情報（EEW 警報・震度5弱以上・津波警報級）の新規投稿で
  // 指定ロールへメンションする。未設定は無効（既定 off）
  mention?: MentionSettings;
  // ------------------
  // 警報音つき動画の追随投稿（任意）。
  // ------------------
  // 未設定は有効として解決するが、全体の有効化は環境変数
  // ATLASBOT_ALERT_VIDEO_ENABLED の opt-in が前提（config.ts）。
  // false のチャンネルへは動画を投稿しない
  alertVideo?: boolean;
  // 🕐 作成時刻（ISO 8601）
  createdAt: string;
  // 🕐 更新時刻（ISO 8601）
  updatedAt: string;
}

export const DEFAULT_MIN_SCALE = 30;

// ------------------------------------------
// 📌 種別ごとの購読既定値（未設定チャンネルの解決値）
// ------------------------------------------
// 📌 チャンネルが種別を明示していない場合に kindEnabled が返す値。
// 全種別に必ず1件ずつ持つ（型で強制する）。既定 OFF の種別
// 以外は全て true（「未設定は有効」の解決）。
// ⚡ 雷活動度（lightning）と 🌧️ 危険度分布（hazard-risk）と
// 🚒 災害被害報（fdma-report）は false: 雷活動度と危険度分布は
// 短い間隔で更新される実況型の高頻度種別、災害被害報は災害時の
// 確定情報で節目だけを通すとはいえ未設定の全チャンネルへ一斉に
// 配信を始める性質のものではないため、明示的に有効化した
// チャンネルへだけ配信する（オプトイン）。
// 📌 新しい種別を Bot の通知対象へ足すときは、ここへ既定値を
// 必ず宣言する。量の多い種別・対象読者が限られる種別は false
// （既定オフ）にするのが原則
export const KIND_DEFAULTS: Record<NotifyKind, boolean> = {
  quake: true,
  eew: true,
  tsunami: true,
  warning: true,
  typhoon: true,
  flood: true,
  sediment: true,
  tornado: true,
  'record-rain': true,
  'linear-rain': true,
  volcano: true,
  river: true,
  dam: true,
  heat: true,
  evacuation: true,
  'quake-advisory': true,
  'weather-info': true,
  'power-outage': true,
  'telecom-outage': true,
  'road-closure': true,
  lightning: false,
  'hazard-risk': false,
  'fdma-report': false,
  'marine-warning': false,
  'marine-forecast': false,
  outlook: false,
  tide: false,
  // 🚗 交通量異常は false: 発火は稀とはいえ代理指標（原因を
  // 特定しない参考値の落ち込み）であり、対象読者が限られる
  // ため、明示的に有効化したチャンネルへだけ配信する
  'traffic-anomaly': false,
};

// 📌 種別の購読既定値（未設定時の解決値）を返す
export function kindDefaultEnabled(kind: NotifyKind): boolean {
  return KIND_DEFAULTS[kind];
}

// 🌍 国外地震フィルタの既定値
export const DEFAULT_MIN_MAGNITUDE = 5.0;
export const DEFAULT_REGION = 'all';

// ------------------------------------------
// 📌 種別の有効判定と通知判定
// ------------------------------------------
// 📌 種別の有効/無効を解決する。明示値があればそれを優先し、
// 無ければ種別ごとの既定値（KIND_DEFAULTS）で解決する
export function kindEnabled(sub: Subscription, kind: NotifyKind): boolean {
  const explicit = sub.notifyKinds[kind];
  return typeof explicit === 'boolean' ? explicit : KIND_DEFAULTS[kind];
}

// 📰 天気日報の有効判定。地点つきの設定が存在する場合だけ有効
// （イベント種別の kindEnabled と違い、未設定は無効）
export function forecastDailyEnabled(sub: Subscription): boolean {
  return sub.forecastDaily !== undefined;
}

// ------------------
// 警報音つき動画をこのチャンネルへ投稿してよいか。
// ------------------
// 未設定は有効。全体の有効化（環境変数の opt-in）は呼び出し側で見る
export function alertVideoEnabled(sub: Subscription): boolean {
  return sub.alertVideo !== false;
}

// 📌 この購読にこのイベントを通知すべきか（種別と最小震度の判定）
export function shouldNotify(
  sub: Subscription,
  event: AtlasEventBase,
): boolean {
  if (!kindEnabled(sub, event.kind)) return false;
  if (event.kind === 'quake') {
    const maxScale = (event as {maxScale?: unknown}).maxScale;
    // 📌 最大震度が判明している地震だけを最小震度で絞る（不明は通す）
    if (typeof maxScale === 'number' && maxScale > 0 && maxScale < sub.minScale)
      return false;
  }
  return true;
}

// ------------------------------------------
// 🌍 国外地震の配信判定
// ------------------------------------------
// 📌 英語プロファイルの国外地震配信だけが使う判定。マグニチュード
// 不明のイベントは通知しない（ジャーナルには残る）。地域 "all" は
// 全地域に一致する
export function matchesForeignSubscription(
  sub: Subscription,
  event: QuakeEvent,
): boolean {
  if (event.magnitude === null) return false;
  if (event.magnitude < (sub.minMagnitude ?? DEFAULT_MIN_MAGNITUDE))
    return false;
  const region = sub.region ?? DEFAULT_REGION;
  if (region === 'all') return true;
  return classifyRegion(event.lat, event.lon) === region;
}

// PTWC 津波速報の配信判定（英語プロファイル専用）。購読の意味は
// 国外地震と同じ（マグニチュード下限と地域）で、判定材料は CAP の
// 震源パラメータ（cap.quake）から取る。規模が読めない速報は
// 国外地震と同じく通知しない
export function matchesPtwcTsunamiSubscription(
  sub: Subscription,
  event: TsunamiEvent,
): boolean {
  const q = event.cap?.quake;
  if (!q || q.magnitude === null) return false;
  if (q.magnitude < (sub.minMagnitude ?? DEFAULT_MIN_MAGNITUDE)) return false;
  const region = sub.region ?? DEFAULT_REGION;
  if (region === 'all') return true;
  return classifyRegion(q.lat, q.lon) === region;
}

// 🌍 地域フィルタ値の検証。"all" または既知の RegionId だけを
// 通す。未知の ID は永久に何にも一致しなくなるため、値自体を
// 落として未設定として扱う（記録ごと落とす Global 側の読み込み
// と違い、統合スキーマでは購読そのものは保持する）
export function validRegion(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  return v === 'all' || (REGION_IDS as readonly string[]).includes(v)
    ? v
    : undefined;
}

// 📰 天気日報設定の検証。地点は県庁所在地表（forecast.ts）に一致
// する名前だけを通す。未知の地点は投稿先が解決できないため、値
// 自体を落として未設定（＝無効）として扱う（validRegion と同じ
// 作法。項目自体が無いファイルでは、そのまま無効になる）
export function validForecastDaily(v: unknown): {location: string} | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const location = (v as {location?: unknown}).location;
  if (typeof location !== 'string') return undefined;
  return FORECAST_CAPITALS.some(c => c.city === location)
    ? {location}
    : undefined;
}

function isNotifyKind(v: unknown): v is NotifyKind {
  return (
    typeof v === 'string' && (NOTIFY_KINDS as readonly string[]).includes(v)
  );
}

function validNotifyKinds(v: unknown): Partial<Record<NotifyKind, boolean>> {
  const out: Partial<Record<NotifyKind, boolean>> = {};
  if (v && typeof v === 'object') {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (isNotifyKind(k) && typeof val === 'boolean') out[k] = val;
    }
  }
  return out;
}

function normalizeSubscription(v: unknown): Subscription | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (
    typeof o.channelId !== 'string' ||
    o.channelId === '' ||
    typeof o.guildId !== 'string' ||
    o.guildId === ''
  )
    return null;
  const minScale =
    typeof o.minScale === 'number' &&
    Number.isFinite(o.minScale) &&
    o.minScale >= 0 &&
    o.minScale <= 70
      ? o.minScale
      : DEFAULT_MIN_SCALE;
  const now = new Date().toISOString();
  return {
    guildId: o.guildId,
    channelId: o.channelId,
    minScale,
    notifyKinds: validNotifyKinds(o.notifyKinds),
    // 🌍 国外フィルタは任意項目。項目の無いファイルもそのまま
    // 読み込め、値は undefined（＝既定として解決）になる
    minMagnitude:
      typeof o.minMagnitude === 'number' &&
      Number.isFinite(o.minMagnitude) &&
      o.minMagnitude >= 0 &&
      o.minMagnitude <= 10
        ? o.minMagnitude
        : undefined,
    region: validRegion(o.region),
    forecastDaily: validForecastDaily(o.forecastDaily),
    // ------------------
    // メンション設定は検証を通ったものだけを保持する。
    // ------------------
    mention: validMentionSettings(o.mention),
    alertVideo: typeof o.alertVideo === 'boolean' ? o.alertVideo : undefined,
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : now,
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : now,
  };
}

// ------------------------------------------
// 🗄️ 購読ストア本体
// ------------------------------------------
export class SubscriptionStore {
  private subs = new Map<string, Subscription>();
  // 🔒 専用インスタンスモードの対象ギルド。設定時は list() が
  // そのギルドの購読だけを返すため、通知先の解決（targetsFor
  // 系）とサマリーはすべて対象ギルドに閉じる。保存ファイル自体
  // は書き換えない（メモリ上の絞り込みのみ）
  private guildScope: string | null = null;

  constructor(
    private readonly filePath: string,
    // 📝 破損時の退避は必ずログに残すため、既定でもロガーを持つ
    private readonly log: LogFn = createLogger('store'),
  ) {}

  get size(): number {
    return this.subs.size;
  }

  // 🔒 専用モードの対象ギルドを設定する（未指定は null で解除）
  setGuildScope(guildId: string | null): void {
    this.guildScope = guildId;
  }

  load(): void {
    this.subs.clear();
    let raw: string;
    try {
      raw = readFileSync(this.filePath, 'utf-8');
    } catch (err) {
      /* ------------------
         ファイルが無い場合だけ空で開始する。権限不足などで
         読めないまま空扱いにすると、次回保存で既存の購読を
         上書きして消してしまうため、起動を止めて知らせる。
         ------------------ */
      if ((err as {code?: unknown}).code === 'ENOENT') return;
      throw err;
    }
    try {
      const parsed = JSON.parse(raw) as {subscriptions?: unknown[]};
      for (const item of parsed.subscriptions ?? []) {
        const sub = normalizeSubscription(item);
        if (sub) this.subs.set(sub.channelId, sub);
      }
    } catch {
      // ⚠️ 壊れたファイルは退避してから空で起動する（次回保存の
      // 上書きで証拠を消さない。ATLAS Bot 仕様）。退避自体が
      // 失敗した場合も含め、必ずログに残す
      this.subs.clear();
      const aside = `${this.filePath}.corrupt-${new Date().toISOString()}`;
      try {
        renameSync(this.filePath, aside);
        this.log(
          `購読ファイルが壊れていたため ${aside} へ退避し、空で起動しました`,
        );
      } catch {
        this.log(
          `購読ファイルが壊れていますが退避に失敗しました。空で起動します: ${this.filePath}`,
        );
      }
    }
  }

  save(): void {
    mkdirSync(dirname(this.filePath), {recursive: true});
    const body =
      JSON.stringify({subscriptions: [...this.subs.values()]}, null, 2) + '\n';
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, body, 'utf-8');
    renameSync(tmp, this.filePath);
  }

  list(): Subscription[] {
    const all = [...this.subs.values()];
    if (this.guildScope === null) return all;
    return all.filter(sub => sub.guildId === this.guildScope);
  }

  get(channelId: string): Subscription | undefined {
    return this.subs.get(channelId);
  }

  // 🔄 購読の作成・更新。notifyKinds は渡された種別だけを上書きする。
  // 国外フィルタ（minMagnitude / region）も、渡された場合だけ
  // 更新し、省略時は既存値を保つ。
  // 天気日報（forecastDaily）は、オブジェクトで設定、null で解除、
  // 省略時は既存値を保つ
  upsert(input: {
    guildId: string;
    channelId: string;
    minScale?: number;
    notifyKinds?: Partial<Record<NotifyKind, boolean>>;
    minMagnitude?: number;
    region?: string;
    forecastDaily?: {location: string} | null;
    // ------------------
    // メンション設定。オブジェクトで設定、null で解除、
    // ------------------
    // 省略時は既存値を保つ（forecastDaily と同じ作法）
    mention?: MentionSettings | null;
    // ------------------
    // 警報音つき動画の可否。省略時は既存値を保つ。
    // ------------------
    alertVideo?: boolean;
  }): Subscription {
    const now = new Date().toISOString();
    const existing = this.subs.get(input.channelId);
    const sub: Subscription = {
      guildId: input.guildId,
      channelId: input.channelId,
      minScale:
        input.minScale !== undefined &&
        Number.isFinite(input.minScale) &&
        input.minScale >= 0 &&
        input.minScale <= 70
          ? input.minScale
          : (existing?.minScale ?? DEFAULT_MIN_SCALE),
      notifyKinds: {
        ...(existing?.notifyKinds ?? {}),
        ...validNotifyKinds(input.notifyKinds ?? {}),
      },
      minMagnitude:
        typeof input.minMagnitude === 'number' &&
        Number.isFinite(input.minMagnitude) &&
        input.minMagnitude >= 0 &&
        input.minMagnitude <= 10
          ? input.minMagnitude
          : existing?.minMagnitude,
      region: validRegion(input.region) ?? existing?.region,
      forecastDaily:
        input.forecastDaily === null
          ? undefined
          : (validForecastDaily(input.forecastDaily) ??
            existing?.forecastDaily),
      mention:
        input.mention === null
          ? undefined
          : (validMentionSettings(input.mention) ?? existing?.mention),
      alertVideo:
        typeof input.alertVideo === 'boolean'
          ? input.alertVideo
          : existing?.alertVideo,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    /*
     * ------------------
     * 保存に失敗したらメモリ側も戻し、再起動で消える設定を残さない
     * ------------------
     */
    this.subs.set(sub.channelId, sub);
    try {
      this.save();
    } catch (err) {
      if (existing) this.subs.set(sub.channelId, existing);
      else this.subs.delete(sub.channelId);
      throw err;
    }
    return sub;
  }

  remove(channelId: string): boolean {
    const existing = this.subs.get(channelId);
    if (!existing) return false;
    this.subs.delete(channelId);
    try {
      this.save();
    } catch (err) {
      this.subs.set(channelId, existing);
      throw err;
    }
    return true;
  }

  // 📌 このイベントの通知先になる購読を返す
  targetsFor(event: AtlasEventBase): Subscription[] {
    return this.list().filter(sub => shouldNotify(sub, event));
  }

  // 🌍 国外地震の通知先になる購読を返す（英語プロファイル用。
  // 判定は matchesForeignSubscription のみで、種別・最小震度の
  // 日本語側フィルタは適用しない）
  targetsForForeignQuake(event: QuakeEvent): Subscription[] {
    return this.list().filter(sub => matchesForeignSubscription(sub, event));
  }

  // PTWC 津波速報の通知先（英語プロファイルの津波配信が使う）
  targetsForPtwcTsunami(event: TsunamiEvent): Subscription[] {
    return this.list().filter(sub =>
      matchesPtwcTsunamiSubscription(sub, event),
    );
  }

  // 📌 種別だけで通知先を返す（全解除のまとめ通知など、単一イベントに
  // 紐づかない通知用。最小震度フィルタは適用しない）
  targetsForKind(kind: NotifyKind): Subscription[] {
    return this.list().filter(sub => kindEnabled(sub, kind));
  }

  // 📰 天気日報の投稿先になる購読を返す（地点つきで有効なものだけ）
  targetsForForecastDaily(): Subscription[] {
    return this.list().filter(sub => forecastDailyEnabled(sub));
  }
}
