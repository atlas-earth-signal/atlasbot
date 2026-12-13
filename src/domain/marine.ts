// ==========================================
// 🚢 海上警報の共有ヘルパー
// ==========================================
// 🚢 海上警報の種別名・海域の扱いを、トラッカー（state.ts）・
// Embed（embeds/marine-*.ts）・地図（maps/marine-map.ts）で
// 共有するための純粋関数群。
//
// 📌 深刻度の段階について: 気象庁の海上警報に数値の深刻度は
// 無い。Bot 側の表示・節目判定のために、風の警報だけに名前
// からの段階（暴風系 > 強風 > 風）を置き、それ以外の現象
// （濃霧・着氷・うねり等）は「発表中」の段階 1 として扱う。
// これは気象庁の公式な段階ではなく、Bot の調停専用の物差し
// である。
import type { MarineWarningEntry } from "./types.js";

// ⚠️ 海上警報種別名の段階（Bot の調停・表示専用）。
// 「暴風」を含む種別（海上暴風警報・海上暴風雪警報）が最上位、
// 次いで海上強風警報、海上風警報とその他の現象は 1
export function marineWarningRank(name: string): number {
  if (name.includes("暴風")) return 3;
  if (name.includes("強風")) return 2;
  return 1;
}

// 🌬️ 風の警報かどうか（海上風警報・海上強風警報・海上暴風
// 警報・海上暴風雪警報）。風の警報は同じ海域で1つの枠を
// 占め、枠の中での名前の差し替えは格上げ・格下げとして
// 扱う（トラッカーの節目判定で使う）。それ以外の現象
// （濃霧・着氷・うねり等）は独立した発表として扱う
export function isMarineWindWarning(name: string): boolean {
  return name.includes("風");
}

// ⚠️ 警報エントリ列の最大段階（空なら 0）
export function marineWarningsMaxRank(warnings: MarineWarningEntry[]): number {
  let max = 0;
  for (const w of warnings ?? []) {
    const r = marineWarningRank(w.name);
    if (r > max) max = r;
  }
  return max;
}

// 📍 海域ごとの最大段階（地図の塗り分け用）。対象海域は
// warnings の areas の和集合で、同じ海域に複数の警報が
// かかる場合は最も高い段階を取る
export function marineAreaRanks(
  warnings: MarineWarningEntry[],
): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const w of warnings ?? []) {
    const r = marineWarningRank(w.name);
    for (const area of w.areas ?? []) {
      if (!area) continue;
      const prev = ranks.get(area);
      if (prev === undefined || r > prev) ranks.set(area, r);
    }
  }
  return ranks;
}

// 📋 警報を種別名ごとにまとめる（文書順を保ち、海域は文書順に
// 統合して重複を除く）。ハブの見出し生成と同じ並びになる
export function groupMarineWarnings(
  warnings: MarineWarningEntry[],
): { name: string; areas: string[] }[] {
  const order: string[] = [];
  const byName = new Map<string, string[]>();
  for (const w of warnings ?? []) {
    if (!w?.name) continue;
    let areas = byName.get(w.name);
    if (!areas) {
      areas = [];
      byName.set(w.name, areas);
      order.push(w.name);
    }
    for (const area of w.areas ?? []) {
      if (area && !areas.includes(area)) areas.push(area);
    }
  }
  return order.map((name) => ({ name, areas: byName.get(name) ?? [] }));
}

// 🎨 段階の塗り色（地図用）。気象庁に海上警報の公式の凡例色は
// 無いため、警報系の段階色の読み替え（3=赤・2=橙・1=黄）に
// 寄せる。Embed 側の色は embeds/marine-warning.ts の
// marineWarningColor が数値で持つ（同じ段階対応）
export function marineRankColor(rank: number): string {
  switch (rank) {
    case 3:
      return "#d32f2f";
    case 2:
      return "#f57c00";
    default:
      return "#fdd835";
  }
}
