// ==========================================
// 🔒 ATLAS エントリポイント（dedicated プロファイル）
// ==========================================
// 📌 専用ギルド固定の日本語プロファイル。ja と同一コードベース
// （src/discord/ja-profile.ts）で、差分は env だけ:
// ATLASBOT_PROFILE=dedicated と ATLASBOT_GUILD_ID（対象ギルド、必須）を
// 設定し、対象ギルド以外からは退出して応答も購読も閉じる。
// 起動: node --env-file=.env.dedicated dist/src/index-dedicated.js
import { loadConfig } from "./config/config.js";
import { runJaBot } from "./discord/ja-profile.js";
import { createErrorLogger, describeError } from "./platform/log.js";
import { bootstrap } from "./platform/bootstrap.js";
import { installProcessHandlers } from "./platform/shutdown.js";

async function main(): Promise<void> {
  const config = loadConfig(process.env, { profile: "dedicated" });
  bootstrap(config);
  const shutdown = await runJaBot(config);
  installProcessHandlers(shutdown);
}

main().catch((err) => {
  createErrorLogger("main")(`起動に失敗しました: ${describeError(err)}`);
  process.exit(1);
});
