// ==========================================
// 🌍 ATLAS Global エントリポイント（英語プロファイル）
// ==========================================
// 📌 薄いエントリ: 設定→共通初期化→Discord ログイン→GlobalBot
// （プロファイル本体）→終了処理、だけを担う。プロファイルの
// 実体は src/discord/global/profile.ts に自己完結している。
// 起動: node --env-file=.env.global dist/src/index-global.js
// （日本語プロファイルとは別の .env＝別の DISCORD_TOKEN /
// ATLAS_TOKEN / SUBSCRIPTIONS_FILE を使う）

import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig } from "./config/config.js";
import { GlobalBot } from "./discord/global/profile.js";
import { createErrorLogger, createLogger, describeError } from "./platform/log.js";
import { bootstrap } from "./platform/bootstrap.js";
import { installProcessHandlers } from "./platform/shutdown.js";

const log = createLogger("main");
const errorLog = createErrorLogger("main");

async function main(): Promise<void> {
  const config = loadConfig(process.env, { profile: "global" });
  bootstrap(config);
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const bot = new GlobalBot(client, config);

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    await bot.handleInteraction(interaction);
  });

  // 🛑 終了処理: 取り込みを止め、Discord から切断し、監視側の
  // 再起動が清浄な状態から始まるよう exit 0 で終える
  const shutdown = () => {
    log("shutting down");
    bot.stop();
    void client.destroy();
    process.exit(0);
  };
  installProcessHandlers(shutdown);

  await client.login(config.discordToken);
  log(`logged in as ${client.user?.tag ?? "unknown"}`);
  await bot.start();
}

main().catch((err) => {
  errorLog(`failed to start: ${describeError(err)}`);
  process.exit(1);
});
