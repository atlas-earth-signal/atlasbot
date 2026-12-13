// ==========================================
// 📝 地震情報の出典（データ提供機関）の表示
// ==========================================
// 📌 Embed のフッターも地図のクレジットも、実際の提供機関
// （CWA / USGS / EMSC / BMKG）を名乗る。一律に「気象庁・
// P2P地震情報」と表示すると利用者が情報の出所を判断できず、
// EMSC（CC BY 4.0、出典明示が条件）や BMKG のように帰属表示が
// 求められるデータでは条件も満たせない。
// 📌 規則:
// - 国内イベントは「気象庁・P2P地震情報」
// - 国外イベントは、統合された全経路（sources）から国外機関を
//   順に拾って「・」でつなぐ。気象庁経路（p2p / dmdss）が
//   混ざる場合は「気象庁」も併記する
// - 国外機関が1つも無い国外イベント（P2P の遠地地震情報のみ等）
//   は、発表主体である気象庁の表記にする

import type { QuakeEvent } from "./types.js";

// 🌍 国外の提供機関の表示名。EMSC は CC BY 4.0 のクレジット形式
// （EMSC-CSEM）で表示する
export const QUAKE_AGENCY_LABELS: Record<string, string> = {
  cwa: "台湾中央気象署（CWA）",
  usgs: "アメリカ地質調査所（USGS）",
  emsc: "EMSC-CSEM",
  bmkg: "インドネシア気象気候地球物理庁（BMKG）",
};

// 📝 国内の既定表記（確立済み）
export const DOMESTIC_AGENCY_TEXT = "気象庁・P2P地震情報";

/**
 * 📝 イベントの出典表記（機関名の列挙）を返す。
 * Embed フッター（「出典: …｜ATLAS 編集電文」）と地図クレジット
 * （「震度: …」）の両方がここから取る。
 */
export function quakeAgencyText(e: QuakeEvent): string {
  if (!e.foreign) return DOMESTIC_AGENCY_TEXT;
  const ids = e.sources && e.sources.length > 0 ? e.sources : [e.source];
  // 📌 国外機関が1つも無ければ、発表主体は気象庁（既定表記）
  if (!ids.some((id) => QUAKE_AGENCY_LABELS[id])) return DOMESTIC_AGENCY_TEXT;
  const parts: string[] = [];
  for (const id of ids) {
    const agency = QUAKE_AGENCY_LABELS[id];
    if (agency) {
      if (!parts.includes(agency)) parts.push(agency);
    } else if (id === "p2p" || id === "dmdss") {
      if (!parts.includes("気象庁")) parts.push("気象庁");
    }
  }
  return parts.join("・");
}

// 📝 Embed フッターの出典表記
export function quakeFooterText(e: QuakeEvent): string {
  return `出典: ${quakeAgencyText(e)}｜ATLAS 編集電文`;
}

// 🗾 地図クレジットのデータ出典部分。国外機関が無い場合は国内の
// 確立表記（括弧つき）にする
export function quakeDataCredit(e: QuakeEvent): string {
  const ids = e.sources && e.sources.length > 0 ? e.sources : [e.source];
  const hasForeignAgency = e.foreign && ids.some((id) => QUAKE_AGENCY_LABELS[id]);
  return hasForeignAgency ? quakeAgencyText(e) : "気象庁（P2P地震情報）";
}

// 🗾 地震レポート図のクレジット全体（「地図: 国土地理院」の部分は
// プレースホルダで、assembleReportMap が実際に描いた境界データの
// 出典へ書き換える。実際に描いた出典だけを出すクレジット方式）
export function quakeMapCredit(e: QuakeEvent): string {
  return `地図: 国土地理院 / 震度: ${quakeDataCredit(e)}｜ATLAS 編集電文`;
}
