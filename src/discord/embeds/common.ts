// ==========================================
// 📚 Embed 変換の共通部品
// ==========================================
// 📌 Embed 変換の共通部品（出典フッター、時刻・文字列の整形）。
// 📝 出典表記は「｜」区切り・括弧なしの確立書式で、種別ごとの実際の
// 情報源に合わせる（API.md §6 の表示義務に従う）。

// ------------------------------------------
// 📝 出典フッター
// ------------------------------------------
// 📌 気象庁が情報源の種別（警報・台風・洪水・土砂・竜巻・記録的短時間
// 大雨・線状降水帯・火山）。気象庁防災情報XML 由来は編集電文の
// 明示が必要
export const JMA_FOOTER = '出典: 気象庁｜ATLAS 編集電文';

// 🏞️ 河川・ダム（国土交通省「川の防災情報」。値は速報値（未精査）で
// ある旨は Embed 本文にも併記する）
export const RIVER_FOOTER = '出典: 国土交通省 川の防災情報｜ATLAS 編集電文';

// 🌡️ 熱中症警戒アラート（環境省熱中症予防情報サイトからの提供情報を
// 利用している旨の明記が利用条件）
export const HEAT_FOOTER =
  '出典: 環境省熱中症予防情報サイトからの提供情報を利用｜ATLAS 編集電文';

// 🏠 避難情報（自治体が発表し、都道府県の防災ポータル経由で
// ATLAS が取り込む。詳細へのリンクは Embed の出典フィールドに置く）
export const EVACUATION_FOOTER = '出典: 都道府県防災ポータル｜ATLAS 編集電文';

// 🌊 潮位観測情報（気象庁が観測点網（気象庁・国土交通省港湾局・
// 海上保安庁等）の観測値を集約して公開する「潮位観測情報」。
// 運営主体は観測点ごとに Embed の項目で示す）
export const TIDE_FOOTER = '出典: 気象庁 潮位観測情報｜ATLAS 編集電文';

// 🚗 交通量異常（国土交通省「交通量API」（xROAD）の常時観測
// 交通量。値は参考値）。帰属表示は交通量API利用規約第5条で
// 必須の文言をそのまま使う（ハブ CREDITS.md の交通量APIの節
// が利用条件の正）
export const TRAFFIC_FOOTER =
  '出典: 交通量API（国土交通省）機能による交通量（参考値）｜ATLAS 編集電文';

import type {EmbedBuilder} from 'discord.js';

// ------------------------------------------
// 🕐 イベント時刻の解釈と Embed タイムスタンプ
// ------------------------------------------
// 🕐 ATLAS のイベント時刻を Date に解釈する。JST 表記
// "YYYY/MM/DD HH:mm:ss"（秒なしもある）は Asia/Tokyo の壁時計として
// 明示的に解釈し、ISO 8601（オフセット付き）はそのまま解釈する。
// タイムゾーン指定のない ISO 風表記も JST として扱う。
// 解釈できなければ null を返す
export function parseEventTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const text = value.trim();
  const m =
    /^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
      text,
    );
  if (m && !/[Zz]|[+-]\d{2}:?\d{2}$/.test(text)) {
    // 📌 タイムゾーン指定のない表記は JST（UTC+9）として解釈する
    const utc = Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]) - 9,
      Number(m[5]),
      Number(m[6] ?? 0),
    );
    const date = new Date(utc);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// 🕐 Embed のタイムスタンプに発生時刻を設定する（ATLAS Bot 共通
// 仕様 §9）。解釈できなければ設定しない。本文の時刻項目は別途
// そのまま出す
export function setEventTimestamp(
  embed: EmbedBuilder,
  value: string | null | undefined,
): EmbedBuilder {
  const date = parseEventTime(value);
  if (date) embed.setTimestamp(date);
  return embed;
}

// 📝 Discord の上限に収まるよう文字列を切り詰める（末尾に … を付ける）
export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + '…';
}

// 📝 見出し（headline）と本文（text）を重複なくつなぐ。気象庁 XML では
// 見出しが本文の冒頭そのものになっていることが多く、そのまま連結
// すると同じ文が2回並ぶ（降灰予報の実電文で確認）。本文が見出しで
// 始まる場合は本文だけを、逆の場合も長い方だけを返す
export function joinHeadlineAndText(headline: string, text: string): string {
  const h = (headline ?? '').trim();
  const t = (text ?? '').trim();
  if (!h) return t;
  if (!t) return h;
  if (t.startsWith(h)) return t;
  if (h.startsWith(t)) return h;
  return `${h}\n${t}`;
}
