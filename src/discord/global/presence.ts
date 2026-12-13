// ==========================================
// 📌 英語プロファイルのプレゼンス表示
// ==========================================
// 📌 プレゼンス自体が ATLAS 接続状態の表示で、書式は
// 「ATLAS Global | {ping}ms | Connected」（提供名を名乗る）。
// 接続状態を表示に担わせている。

import {ActivityType, type Client} from 'discord.js';

export function presenceText(pingMs: number, atlasConnected: boolean): string {
  return `ATLAS Global | ${pingMs}ms | ${atlasConnected ? 'Connected' : 'Reconnecting'}`;
}

export function startPresence(
  client: Client,
  isConnected: () => boolean,
  intervalMs = 60000,
): NodeJS.Timeout {
  const update = () => {
    if (!client.user) return;
    client.user.setActivity(
      presenceText(Math.max(0, Math.round(client.ws.ping)), isConnected()),
      {
        type: ActivityType.Watching,
      },
    );
  };
  update();
  const timer = setInterval(update, intervalMs);
  timer.unref();
  return timer;
}
