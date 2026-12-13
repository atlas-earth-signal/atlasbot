// ==========================================
// 🌀 台風情報の Embed
// ==========================================
// 🌀 台風情報の Embed。表示行（lines）は ATLAS 側で組み立て
// 済みのため、そのまま本文に並べる。

import { EmbedBuilder } from "discord.js";
import type { TyphoonEvent } from "../../domain/types.js";
import { JMA_FOOTER, truncateText, setEventTimestamp } from "./common.js";

export function typhoonTitle(e: TyphoonEvent): string {
  let title = "台風情報";
  if (e.number) title += ` 第${e.number}号`;
  const name = e.englishName ?? e.name;
  // 📌 名称が「第12号」のように番号そのものの場合は重ねない
  if (name && name !== `第${e.number}号`) title += `（${name}）`;
  return title;
}

// ------------------------------------------
// 🌀 台風 Embed の構築
// ------------------------------------------
export function buildTyphoonEmbed(e: TyphoonEvent): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(typhoonTitle(e))
    .setColor(0x00838f)
    .setFooter({ text: JMA_FOOTER });
  const lines = (e.lines ?? []).filter((l) => typeof l === "string" && l !== "");
  if (lines.length > 0) embed.setDescription(truncateText(lines.join("\n"), 1500));
  // 📌 time は代表時刻（実況時刻）であり発表時刻とは限らないため、その旨の名前で出す
  if (e.time) embed.addFields({ name: "代表時刻", value: e.time, inline: true });
  setEventTimestamp(embed, e.time);
  return embed;
}
