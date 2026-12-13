// ==========================================
// 📝 表示ラベル・色の純粋ヘルパー（warning）
// ==========================================
// 📌 Embed（src/discord/embeds/warning.ts）と地図描画
// （src/render/maps/）の双方が使う表示用ラベル・色・整形を、
// discord.js に依存しない domain 層に置く。
import type { WarningEvent } from "../types.js";

// 📝 対象地域の表示名（都道府県名＋区域名）。一次細分区域が
// 1つだけの都道府県では区域名＝都道府県名になり「大阪府
// 大阪府」と重複するため、同名なら都道府県名だけにする
export function warningAreaLabel(prefName: string, areaName: string): string {
  const pref = (prefName ?? "").trim();
  const area = (areaName ?? "").trim();
  if (!area || area === "不明") return pref === "不明" ? "" : pref;
  if (!pref || pref === "不明" || area === pref) return area;
  // 📌 区域名が都道府県名で始まる形（「島根県、隠岐」「島根県本土」
  // 等）では都道府県名を重ねない（2026-12-13 実例）
  if (area.startsWith(pref)) return area;
  return `${pref} ${area}`;
}

export function warningSeverityLabel(severity: number): string {
  switch (severity) {
    case 4:
      return "特別警報";
    case 3:
      return "警報";
    case 2:
      return "注意報";
    default:
      return "警報・注意報";
  }
}

// 📝 警報・注意報1件の表示名（発表・切替などの状態を括弧で
// 付ける。継続は付けない）
export function warningEntryLabel(w: WarningEvent["warnings"][number]): string {
  return w.status && w.status !== "継続" ? `${w.name}（${w.status}）` : w.name;
}

// ⚠️ 発表中の警報・注意報を重要度の高い順に1件ずつ返す
// （地図パネルのリスト整形用。並びと表示名は warningLines と
// 同じ作法で、その他の重要度の項目は状態を付けない）
export function warningEntries(e: WarningEvent): string[] {
  const entries: string[] = [];
  for (const sev of [4, 3, 2]) {
    for (const w of e.warnings.filter((w) => w.severity === sev)) {
      entries.push(warningEntryLabel(w));
    }
  }
  for (const w of e.warnings.filter(
    (w) => w.severity !== 4 && w.severity !== 3 && w.severity !== 2,
  )) {
    entries.push(w.name);
  }
  return entries;
}
