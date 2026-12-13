// ==========================================
// 📬 配信ゲート（opt-in / dry-run）
// ==========================================
// 📌 外部送信（通知配信・定期投稿・/test の投稿）は安全側の
// 既定として無効で、ATLASBOT_DELIVERY_ENABLED=1 の明示 opt-in で
// 有効になる（src/config/config.ts）。無効時は送信境界を
// ログ出力だけの dry-run 実装に差し替え、パイプライン自体
// （受信・判定・地図生成）はそのまま動かす。
import type {LogFn} from '../platform/log.js';
import type {ChannelSender, OutgoingMessage} from './notify.js';

// 📬 日本語プロファイルの送信境界に配信ゲートを被せる。
// 無効時は投稿・編集とも行わず、宛先と要旨だけをログに残す
export function gateChannelSender(
  sender: ChannelSender,
  deliveryEnabled: boolean,
  log: LogFn,
): ChannelSender {
  if (deliveryEnabled) return sender;
  const describe = (message: OutgoingMessage): string => {
    const title = message.embed?.data?.title ?? '(no title)';
    const attachment = message.attachment ? ` +${message.attachment.name}` : '';
    return `${title}${attachment}`;
  };
  /* ------------------
     dry-runでも仮のメッセージIDを返し、EEW・地震の編集追従が
     実配信と同じ経路を通るようにする（IDが無いと毎報が新規
     投稿として扱われ、編集の確認ができないため）。
     ------------------ */
  let dryRunSeq = 0;
  return {
    async send(
      channelId: string,
      message: OutgoingMessage,
    ): Promise<string | null> {
      log(
        `[dry-run] 投稿を抑制しました: channel=${channelId} ${describe(message)}`,
      );
      dryRunSeq++;
      return `dry-run-${dryRunSeq}`;
    },
    async edit(
      channelId: string,
      messageId: string,
      message: OutgoingMessage,
    ): Promise<void> {
      log(
        `[dry-run] 編集を抑制しました: channel=${channelId} message=${messageId} ${describe(message)}`,
      );
    },
  };
}

// 📬 汎用の送信関数（global プロファイル用）に配信ゲートを被せる
export function gateSendFn<Args extends unknown[]>(
  send: (...args: Args) => Promise<void>,
  deliveryEnabled: boolean,
  log: LogFn,
  describeArgs: (...args: Args) => string,
): (...args: Args) => Promise<void> {
  if (deliveryEnabled) return send;
  return async (...args: Args): Promise<void> => {
    log(`[dry-run] delivery suppressed: ${describeArgs(...args)}`);
  };
}
