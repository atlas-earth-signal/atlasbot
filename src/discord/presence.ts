// ==========================================
// 📌 プレゼンス表示
// ==========================================
import {ActivityType, type Client} from 'discord.js';
import type {AtlasClient} from '../domain/atlas/client.js';

// ------------------------------------------
// 📌 プレゼンス表示
// ------------------------------------------
// 🔄 プレゼンス表示。確立書式「ATLAS | {ping}ms | 接続中」。
// ATLAS との接続が切れている間は状態語を「再接続中」にする。
// 📌 この Bot のプレゼンスは ATLAS 接続状態の表示そのものであるため、
// プレゼンスサイクルの対象外。
export function presenceText(pingMs: number, atlasConnected: boolean): string {
  return `ATLAS | ${pingMs}ms | ${atlasConnected ? '接続中' : '再接続中'}`;
}

export function startPresence(
  client: Client,
  atlas: AtlasClient,
  intervalMs = 60000,
): NodeJS.Timeout {
  const update = () => {
    if (!client.user) return;
    client.user.setActivity(
      presenceText(Math.max(0, Math.round(client.ws.ping)), atlas.connected),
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
