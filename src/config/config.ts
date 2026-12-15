// ==========================================
// 📌 設定の読み込み（環境変数）
// ==========================================
// 📌 環境変数からの設定読み込みと検証。実トークンは .env
// （リポジトリ外）で管理し、ここでは読むだけにする。
// 📌 3インスタンス（ja / global / dedicated）は同一コードベースで、
// 差分はすべて env で表す:
// - ja:     日本語プロファイル（既定）。ATLASBOT_GUILD_ID 指定時は
//           専用インスタンスモードになる
// - global: 英語・国外地震プロファイル（index-global）
// - dedicated:  日本語プロファイル＋専用ギルド固定（index-dedicated。
//           ATLASBOT_GUILD_ID 必須）
// 📌 外部送信（通知配信・定期投稿・/test の投稿）は安全側の
// 既定として無効で、ATLASBOT_DELIVERY_ENABLED=1 の明示 opt-in で
// 有効になる。ATLASBOT_DRY_RUN=1 は opt-in より優先して送信を
// ログ出力だけに倒す。コマンドへの返信（利用者操作への応答）は
// 配信ではないため対象外。

export type AtlasbotProfile = 'ja' | 'global' | 'dedicated';
export type LogLevelName = 'debug' | 'info' | 'warn' | 'error';

export interface Config {
  // 📌 インスタンスプロファイル
  profile: AtlasbotProfile;
  // 📌 Discord の Bot トークン
  discordToken: string;
  // 📌 Discord のアプリケーション（クライアント）ID。
  // ギルド登録（DISCORD_GUILD_ID 指定時）にだけ必要で、それ以外は
  // トークンから解決するため任意
  discordClientId: string | null;
  // 📌 開発用にコマンドを即時登録するギルド ID（任意）
  discordGuildId: string | null;
  // 🔒 専用インスタンスモードの対象ギルド ID（任意）。指定時は
  // そのギルドだけにコマンドを登録し、他のギルドからは退出して
  // 応答も購読も対象ギルドに閉じる（src/domain/guild-lock.ts）
  dedicatedGuildId: string | null;
  // 🌐 ATLAS のベース URL
  atlasBaseUrl: string;
  // 📌 ATLAS へのアクセストークン
  atlasToken: string;
  // 📦 購読ストアの保存先ファイル
  subscriptionsFile: string;
  // 📬 通知配信が有効か（明示 opt-in かつ dry-run でない場合のみ）
  deliveryEnabled: boolean;
  // 🧪 dry-run か（送信をログだけに倒す）
  dryRun: boolean;
  // 📝 ログレベル
  logLevel: LogLevelName;
  // 🗂️ 地図素材（assets/）の配置先上書き（任意）
  assetsDir: string | null;
  // ------------------
  // 警報音つき動画の追随投稿が有効か。
  // ------------------
  // 既定は無効で、ATLASBOT_ALERT_VIDEO_ENABLED=1 の明示 opt-in で
  // 有効になる。生成には ffmpeg が必要で、無い環境では通常投稿
  // だけにフォールバックする
  alertVideoEnabled: boolean;
  // ------------------
  // ffmpeg の実行ファイルの上書き（任意）。
  // ------------------
  ffmpegPath: string | null;
}

// 📌 本 Bot が読む ATLASBOT_* 環境変数の一覧。未知の ATLASBOT_* キーは
// typo の可能性が高いため起動時にエラーにする
export const KNOWN_ATLASBOT_ENV_KEYS: readonly string[] = [
  'ATLASBOT_PROFILE',
  'ATLASBOT_GUILD_ID',
  'ATLASBOT_DELIVERY_ENABLED',
  'ATLASBOT_DRY_RUN',
  'ATLASBOT_ASSETS_DIR',
  'ATLASBOT_ALERT_VIDEO_ENABLED',
  'ATLASBOT_FFMPEG_PATH',
];

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name]?.trim();
  if (!v) throw new Error(`環境変数 ${name} が設定されていません`);
  return v;
}

function parseBool(env: NodeJS.ProcessEnv, name: string): boolean {
  const v = env[name]?.trim().toLowerCase();
  if (!v) return false;
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new Error(
    `環境変数 ${name} は真偽値（1/0, true/false）で指定してください: ${env[name]}`,
  );
}

function parseSnowflake(env: NodeJS.ProcessEnv, name: string): string | null {
  const v = env[name]?.trim() || null;
  if (v !== null && !/^\d{5,25}$/.test(v)) {
    throw new Error(
      `環境変数 ${name} は Discord の ID（数字列）で指定してください`,
    );
  }
  return v;
}

function parseProfile(
  env: NodeJS.ProcessEnv,
  override: AtlasbotProfile | undefined,
): AtlasbotProfile {
  const raw = override ?? env.ATLASBOT_PROFILE?.trim().toLowerCase() ?? '';
  if (raw === '') return 'ja';
  if (raw === 'ja' || raw === 'global' || raw === 'dedicated') return raw;
  throw new Error(
    `環境変数 ATLASBOT_PROFILE は ja / global / dedicated のいずれかです: ${raw}`,
  );
}

function parseLogLevel(env: NodeJS.ProcessEnv): LogLevelName {
  const raw = env.LOG_LEVEL?.trim().toLowerCase() ?? '';
  if (raw === '') return 'info';
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error')
    return raw;
  throw new Error(
    `環境変数 LOG_LEVEL は debug / info / warn / error のいずれかです: ${raw}`,
  );
}

// ------------------------------------------
// 📌 設定の読み込み
// ------------------------------------------
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  opts: {profile?: AtlasbotProfile} = {},
): Config {
  for (const key of Object.keys(env)) {
    if (key.startsWith('ATLASBOT_') && !KNOWN_ATLASBOT_ENV_KEYS.includes(key)) {
      throw new Error(
        `未知の環境変数 ${key} が設定されています（typo の可能性があります。` +
          `有効な ATLASBOT_* は ${KNOWN_ATLASBOT_ENV_KEYS.join(', ')}）`,
      );
    }
  }
  const profile = parseProfile(env, opts.profile);
  const dedicatedGuildId = parseSnowflake(env, 'ATLASBOT_GUILD_ID');
  if (profile === 'dedicated' && !dedicatedGuildId) {
    throw new Error(
      'dedicated プロファイルには ATLASBOT_GUILD_ID（専用ギルド ID）が必須です',
    );
  }
  if (profile === 'global' && dedicatedGuildId) {
    throw new Error(
      'global プロファイルでは ATLASBOT_GUILD_ID は使えません（専用ギルド固定は dedicated）',
    );
  }
  const atlasBaseUrl = (
    env.ATLAS_BASE_URL?.trim() || 'http://localhost:8730'
  ).replace(/\/+$/, '');
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(atlasBaseUrl);
  } catch {
    throw new Error(
      `環境変数 ATLAS_BASE_URL が URL として解釈できません: ${atlasBaseUrl}`,
    );
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(
      `環境変数 ATLAS_BASE_URL は http(s) URL で指定してください: ${atlasBaseUrl}`,
    );
  }
  /* ------------------
     認証情報・クエリ・フラグメント付きURLは受け付けない。
     パスを連結する作りのためクエリがあると接続先が壊れ、
     URL内認証情報はログやエラーへ漏れる恐れがある。
     ------------------ */
  if (parsedUrl.username || parsedUrl.password) {
    throw new Error(
      '環境変数 ATLAS_BASE_URL に認証情報を含めないでください（ATLAS_TOKEN を使ってください）',
    );
  }
  if (parsedUrl.search || parsedUrl.hash) {
    throw new Error(
      '環境変数 ATLAS_BASE_URL にクエリやフラグメントを含めないでください',
    );
  }
  const dryRun = parseBool(env, 'ATLASBOT_DRY_RUN');
  const deliveryOptIn = parseBool(env, 'ATLASBOT_DELIVERY_ENABLED');
  return {
    profile,
    discordToken: required(env, 'DISCORD_TOKEN'),
    discordClientId: parseSnowflake(env, 'DISCORD_CLIENT_ID'),
    discordGuildId: parseSnowflake(env, 'DISCORD_GUILD_ID'),
    dedicatedGuildId,
    atlasBaseUrl,
    atlasToken: required(env, 'ATLAS_TOKEN'),
    subscriptionsFile:
      env.SUBSCRIPTIONS_FILE?.trim() || 'data/subscriptions.json',
    deliveryEnabled: deliveryOptIn && !dryRun,
    dryRun,
    logLevel: parseLogLevel(env),
    assetsDir: env.ATLASBOT_ASSETS_DIR?.trim() || null,
    alertVideoEnabled:
      parseBool(env, 'ATLASBOT_ALERT_VIDEO_ENABLED') && !dryRun,
    ffmpegPath: env.ATLASBOT_FFMPEG_PATH?.trim() || null,
  };
}
