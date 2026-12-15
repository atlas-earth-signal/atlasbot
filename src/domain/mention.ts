// ==========================================
// ロールメンションの条件判定
// ==========================================
// ------------------
// 重大情報のときだけ購読チャンネルのロールへ通知する。
// ------------------
// 誤メンション防止のため、条件は厳格に閉じる:
// - 緊急地震速報は「警報」基準を満たした報だけ（予報・取消は対象外）
// - 地震は国内で最大震度5弱（コード45）以上だけ
// - 津波は津波警報・大津波警報だけ（注意報・予報・解除は対象外）
// 既定は無効で、購読設定にロールと条件が明示された場合だけ働く。
import type {NotifiableEvent} from './types.js';

// ------------------
// メンション条件の識別子
// ------------------
// eew = 緊急地震速報（警報）/ strongQuake = 最大震度5弱以上 /
// tsunamiWarning = 大津波警報・津波警報
export type MentionCondition = 'eew' | 'strongQuake' | 'tsunamiWarning';

export const MENTION_CONDITIONS: readonly MentionCondition[] = [
  'eew',
  'strongQuake',
  'tsunamiWarning',
];

// ------------------
// 購読ごとのメンション設定
// ------------------
// roleId は Discord のロール ID（数字列）。conditions は有効化した
// 条件だけを true で持つ。設定自体が無い購読では一切メンションしない
export interface MentionSettings {
  roleId: string;
  conditions: Partial<Record<MentionCondition, boolean>>;
}

// ------------------
// ロール ID の検証
// ------------------
// Discord の snowflake（数字列）だけを通す。@everyone / @here の
// 文字列やロールメンション記法そのものは受け付けず、設定経路で
// 誤って全体メンションへ化けることを防ぐ
export function validRoleId(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  return /^\d{5,25}$/.test(trimmed) ? trimmed : undefined;
}

// ------------------
// 保存済みメンション設定の検証
// ------------------
// ロール ID が不正、または有効な条件が1つも無い設定は丸ごと落として
// 未設定（＝メンションしない）として扱う。条件の未知キーは無視する
export function validMentionSettings(v: unknown): MentionSettings | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as {roleId?: unknown; conditions?: unknown};
  const roleId = validRoleId(o.roleId);
  if (!roleId) return undefined;
  const conditions: Partial<Record<MentionCondition, boolean>> = {};
  if (o.conditions && typeof o.conditions === 'object') {
    for (const key of MENTION_CONDITIONS) {
      const val = (o.conditions as Record<string, unknown>)[key];
      if (typeof val === 'boolean') conditions[key] = val;
    }
  }
  if (!MENTION_CONDITIONS.some(key => conditions[key] === true)) {
    return undefined;
  }
  return {roleId, conditions};
}

// ------------------
// イベントがメンション条件のどれに当たるか
// ------------------
// 条件に当たらないイベントは null。ここは購読設定を見ない純粋な
// イベント側の判定で、購読側でその条件が有効かどうかは
// mentionRoleFor が併せて見る
export function mentionConditionFor(
  event: NotifiableEvent,
): MentionCondition | null {
  switch (event.kind) {
    case 'eew':
      // ------------------
      // 予報だけの報と取消報ではメンションしない。
      // ------------------
      return event.isWarn && !event.cancel ? 'eew' : null;
    case 'quake':
      // ------------------
      // 国外地震の震度は国内の震度階級と同列に扱わない。
      // ------------------
      return !event.foreign && event.maxScale >= 45 ? 'strongQuake' : null;
    case 'tsunami':
      return !event.cancelled &&
        (event.grade === 'MajorWarning' || event.grade === 'Warning')
        ? 'tsunamiWarning'
        : null;
    default:
      return null;
  }
}

// ------------------
// この購読でメンションすべきロール ID
// ------------------
// 設定が無い、条件に当たらない、その条件が購読側で無効、のいずれか
// なら null（メンションしない）
export function mentionRoleFor(
  settings: MentionSettings | undefined,
  event: NotifiableEvent,
): string | null {
  if (!settings) return null;
  const condition = mentionConditionFor(event);
  if (condition === null) return null;
  if (settings.conditions[condition] !== true) return null;
  return validRoleId(settings.roleId) ?? null;
}

// ------------------
// メンション本文の組み立て
// ------------------
// ロールメンション記法だけを本文に置く。送信側は allowedMentions を
// このロールだけに限定し、本文中の他の記法が通知に化けないようにする
export function mentionContent(roleId: string): string {
  return `<@&${roleId}>`;
}
