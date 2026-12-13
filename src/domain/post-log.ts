// ==========================================
// 📬 通知の投稿記録（配信時間の実測用）
// ==========================================
// 📌 通知の新規投稿が成功したときに、イベントごとに1行のログを
// 残すための整形ヘルパー。後日「公式発表時刻（announcedTime）→
// Discord 投稿完了時刻」の配信時間を集計できるようにするのが目的。
// 投稿完了時刻そのものはロガー（src/log.ts）のタイムスタンプが
// 担うため、ここでは本文に載せる項目（種別・キー・発表時刻・
// ハブ受信時刻・発表からの経過ミリ秒・送信先チャンネル数）を
// 組み立てる。日本語プロファイル（src/discord/notify.ts）と英語プロ
// ファイル（src/discord/global/profile.ts）の両方から使う共通ヘルパー。
// あわせて、ハブ取り込み時刻（receivedAt: 初回取り込み、
// updatedAt: 最終更新＝状態遷移の時刻）から投稿完了までの経過
// ミリ秒（receivedLagMs / updatedLagMs）も載せる。スナップ
// ショット型の種別では receivedAt が初回取り込みのまま残るため、
// 遷移から投稿までの実時間は updatedLagMs で読む。
import type {AtlasEventBase} from './types.js';

// 🕐 イベントの公式発表時刻（announcedTime フィールドを持つ種別
// のみ。現行では地震が持つ）。持たない種別では null
export function announcedTimeOf(event: AtlasEventBase): string | null {
  const value = (event as {announcedTime?: unknown}).announcedTime;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

// 🕐 時刻文字列をエポックミリ秒へ変換する。対応する表記:
// - ISO 8601（"2026-11-29T03:05:00.000Z"、オフセット付き含む）
// - JST 表記（"2026/11/29 12:05:00"、タイムゾーン無しは JST として解釈）
// 解釈できない場合は null
export function parseEventTimeMs(
  value: string | null | undefined,
): number | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const jst = trimmed.match(
    /^(\d{4})\/(\d{2})\/(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/,
  );
  if (jst) {
    // 📌 JST は UTC+9（夏時間なし）。UTC の各要素から9時間引いて作る
    return Date.UTC(
      Number(jst[1]),
      Number(jst[2]) - 1,
      Number(jst[3]),
      Number(jst[4]) - 9,
      Number(jst[5]),
      Number(jst[6]),
    );
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

// ⏱️ 発表からの経過ミリ秒（lag）。発表時刻が無い・解釈できない
// 場合は null
export function computeLagMs(
  announcedAt: string | null,
  postedAtMs: number,
): number | null {
  const announcedMs = parseEventTimeMs(announcedAt);
  return announcedMs === null ? null : postedAtMs - announcedMs;
}

// ハブ初回取り込み（receivedAt）から投稿完了までの経過ミリ秒。
// 時刻が無い・解釈できない場合は null
export function computeReceivedLagMs(
  event: AtlasEventBase,
  postedAtMs: number,
): number | null {
  return computeLagMs(event.receivedAt ?? null, postedAtMs);
}

// ハブ最終更新（updatedAt）から投稿完了までの経過ミリ秒。
// 時刻が無い・解釈できない場合は null
export function computeUpdatedLagMs(
  event: AtlasEventBase,
  postedAtMs: number,
): number | null {
  return computeLagMs(event.updatedAt ?? null, postedAtMs);
}

// 投稿記録の本文を組み立てる。値が無い項目は "-" で示す
// （後日の集計で欠損として扱えるようにする）
export function formatPostLog(
  event: AtlasEventBase,
  channels: number,
  postedAtMs: number,
): string {
  const announcedAt = announcedTimeOf(event);
  const lagMs = computeLagMs(announcedAt, postedAtMs);
  const receivedAt =
    typeof event.receivedAt === 'string' && event.receivedAt !== ''
      ? event.receivedAt
      : null;
  const updatedAt =
    typeof event.updatedAt === 'string' && event.updatedAt !== ''
      ? event.updatedAt
      : null;
  const receivedLagMs = computeReceivedLagMs(event, postedAtMs);
  const updatedLagMs = computeUpdatedLagMs(event, postedAtMs);
  return (
    `通知を投稿しました kind=${event.kind} key=${event.key} ` +
    `announcedAt=${announcedAt ?? '-'} receivedAt=${receivedAt ?? '-'} ` +
    `updatedAt=${updatedAt ?? '-'} ` +
    `lagMs=${lagMs ?? '-'} receivedLagMs=${receivedLagMs ?? '-'} ` +
    `updatedLagMs=${updatedLagMs ?? '-'} channels=${channels}`
  );
}
