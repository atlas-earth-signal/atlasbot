// ==========================================
// 🚀 英語プロファイルのコマンド登録
// ==========================================
// 登録は起動のたびに行うため、新規デプロイがコマンド0件のまま
// 立ち上がることはない。アプリケーション ID はトークンから
// /applications/@me で解決する（英語プロファイルはギルド登録を
// 使わない）。

import { pathToFileURL } from "node:url";
import { REST, Routes } from "discord.js";
import { loadConfig } from "../../config/config.js";
import { buildCommandsJson } from "./commands.js";

// 📣 コマンド一式を PUT し、登録件数を返す
export async function registerGlobalCommands(token: string): Promise<number> {
  const rest = new REST({ version: "10" }).setToken(token);
  const app = (await rest.get(Routes.currentApplication())) as { id: string };
  const body = buildCommandsJson();
  await rest.put(Routes.applicationCommands(app.id), { body });
  return body.length;
}

// 🏃 単独実行のときだけ登録する（npm run deploy:global）。
// 起動時登録と同じ経路を通る
const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  const config = loadConfig(process.env, { profile: "global" });
  registerGlobalCommands(config.discordToken)
    .then((count) => console.log(`registered ${count} global commands`))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
