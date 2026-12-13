// ==========================================
// 📌 スラッシュコマンドの登録
// ==========================================
// 📌 Discord へスラッシュコマンドを登録する。
// 起動時（src/index.ts の ClientReady）からも、単独スクリプト
// （npm run deploy）からも同じ registerCommands を使う。
// DISCORD_GUILD_ID があればギルドコマンド（即時反映）、
// 無ければグローバルコマンドとして登録する。専用モード
// （ATLASBOT_GUILD_ID）は DISCORD_GUILD_ID より優先される。グローバル登録では
// アプリケーション ID をトークンから解決するため DISCORD_CLIENT_ID
// は不要で、ギルド登録のときだけ必要になる。

import { pathToFileURL } from "node:url";
import { REST, Routes } from "discord.js";
import { loadConfig, type Config } from "../config/config.js";
import { commandDefinitions } from "./commands.js";
import { effectiveGuildId } from "../domain/guild-lock.js";

// 📌 コマンド一式を登録し、登録件数を返す。登録先ギルドは
// effectiveGuildId（専用モードの ATLASBOT_GUILD_ID が最優先）が決める
export async function registerCommands(config: Config): Promise<number> {
  const rest = new REST({ version: "10" }).setToken(config.discordToken);
  const body = commandDefinitions.map((c) => c.toJSON());
  const guildId = effectiveGuildId(config);
  if (guildId) {
    if (!config.discordClientId) {
      throw new Error("ギルド登録には DISCORD_CLIENT_ID が必要です");
    }
    await rest.put(Routes.applicationGuildCommands(config.discordClientId, guildId), { body });
  } else {
    const app = (await rest.get(Routes.currentApplication())) as { id: string };
    await rest.put(Routes.applicationCommands(app.id), { body });
  }
  return body.length;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const count = await registerCommands(config);
  const guildId = effectiveGuildId(config);
  if (guildId) {
    console.log(`ギルド ${guildId} にコマンドを ${count} 件登録しました`);
  } else {
    console.log(`グローバルコマンドを ${count} 件登録しました`);
  }
}

// 🏃 単独実行のときだけ main を回す（index.ts からの import では登録しない）
const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
