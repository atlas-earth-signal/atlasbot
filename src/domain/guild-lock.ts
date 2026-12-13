// ==========================================
// 🔒 専用インスタンスモード（ギルドロック）
// ==========================================
// 📌 ATLASBOT_GUILD_ID が指定されたインスタンスは、単一ギルド専用
// として振る舞う。判定だけをここに集め、実際の退出・無視・
// 購読の絞り込みは呼び出し側（index.ts / store.ts）が行う。
// 未指定（null）のときは全ギルドが対象で、既存の
// 2インスタンス（国内・Global）の挙動は変わらない。

import type {Config} from '../config/config.js';

// 📌 コマンド登録先として効くギルド ID。専用モードが最優先で、
// 次に開発用の DISCORD_GUILD_ID、どちらも無ければ null（＝
// グローバル登録）
export function effectiveGuildId(
  config: Pick<Config, 'dedicatedGuildId' | 'discordGuildId'>,
): string | null {
  return config.dedicatedGuildId ?? config.discordGuildId;
}

// 📌 そのギルドが「対象外」か。専用モードで対象ギルド以外なら
// true（退出・無視の対象）。未指定モードでは常に false
export function isForeignGuild(
  dedicatedGuildId: string | null,
  guildId: string,
): boolean {
  return dedicatedGuildId !== null && guildId !== dedicatedGuildId;
}

// 📌 インタラクションに応答してよいか。専用モードでは対象
// ギルドからのものだけを通す（DM 等のギルド外は対象外として
// 落とす）。未指定モードでは全て通す
export function isInteractionAllowed(
  dedicatedGuildId: string | null,
  guildId: string | null,
): boolean {
  if (dedicatedGuildId === null) return true;
  return guildId === dedicatedGuildId;
}
