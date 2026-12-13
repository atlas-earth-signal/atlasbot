// ==========================================
// 📚 ATLAS エントリポイント（ja プロファイル）
// ==========================================
// 📌 薄いエントリ: 設定→共通初期化→日本語プロファイル配線→
// 終了処理、だけを担う。配線本体は src/discord/ja-profile.ts。
// 起動: node --env-file=.env dist/src/index.js
import { loadConfig } from "./config/config.js";
import { runJaBot } from "./discord/ja-profile.js";
import { createErrorLogger, describeError } from "./platform/log.js";
import { bootstrap } from "./platform/bootstrap.js";
import { installProcessHandlers } from "./platform/shutdown.js";

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.profile !== "ja") {
    throw new Error(
      `ATLASBOT_PROFILE=${config.profile} はこのエントリポイント（ja）では使えません。` +
        "global は dist/src/index-global.js、dedicated は dist/src/index-dedicated.js を起動してください",
    );
  }
  bootstrap(config);
  const shutdown = await runJaBot(config);
  installProcessHandlers(shutdown);
}

main().catch((err) => {
  createErrorLogger("main")(`起動に失敗しました: ${describeError(err)}`);
  process.exit(1);
});
