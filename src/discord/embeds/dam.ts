// ==========================================
// 🏞️ ダム諸量の Embed
// ==========================================
// 🏞️ ダム諸量の Embed。SSE へは放流の開始/停止（discharging の遷移）
// のときだけ配信される。Bot 側は放流の開始だけを通知するため
// （state.ts の判断）、実際に投稿されるのは
// 「放流開始」側だけだが、タイトルは遷移の向きを示す形を保つ。
// ⚠️ 値は速報値（未精査）であり、その旨を本文に明記する。

import { EmbedBuilder } from "discord.js";
import type { DamEvent } from "../../domain/types.js";
import { RIVER_FOOTER, setEventTimestamp } from "./common.js";
import { knownDisplayName } from "../../domain/presentation/common.js";

// ------------------------------------------
// 🏞️ ダム Embed の構築
// ------------------------------------------
export function buildDamEmbed(e: DamEvent): EmbedBuilder {
  const num = (v: number | null, unit: string): string => (v !== null ? `${v}${unit}` : "欠測");
  const embed = new EmbedBuilder()
    .setTitle(`${knownDisplayName(e.name) ?? "ダム"}${knownDisplayName(e.riverName) ? `（${e.riverName}）` : ""} ${e.discharging ? "放流開始" : "放流停止"}`)
    .setColor(e.discharging ? 0xef6c00 : 0x42a5f5)
    .setFooter({ text: RIVER_FOOTER })
    .setDescription("値は速報値（未精査）です。")
    .addFields(
      { name: "観測時刻", value: e.observedAt, inline: true },
      { name: "貯水率", value: num(e.storageRate, "%"), inline: true },
      { name: "貯水位", value: num(e.storageLevel, "m"), inline: true },
      { name: "全流入量", value: num(e.inflow, "m³/s"), inline: true },
      { name: "全放流量", value: num(e.outflow, "m³/s"), inline: true },
    );
  const system = knownDisplayName(e.systemName);
  if (system) embed.addFields({ name: "水系", value: system, inline: true });
  setEventTimestamp(embed, e.observedAt);
  return embed;
}
