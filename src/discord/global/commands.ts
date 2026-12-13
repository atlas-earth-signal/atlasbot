// ==========================================
// ⌨️ 英語プロファイルのスラッシュコマンド定義
// ==========================================
// グローバルコマンド・英語。/subscribe・/unsubscribe・/test は
// サーバーの状態を変える（またはチャンネルへ投稿する）ため、
// Manage Channels の既定メンバー権限を持ち、ハンドラ側でも
// 再確認する二重ゲートにする（定義側のゲートだけでは古い登録や
// 別の入口をカバーできないため。仕様）。読み取り専用
// コマンドは全員に開く。

import {
  PermissionFlagsBits,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
} from 'discord.js';
import {REGION_IDS, REGION_NAMES_EN} from '../../domain/regions.js';

// 🔐 二重ゲートの実行時側: このメンバーが Manage Channels を
// 持っているか
export function canManageChannels(
  memberPermissions:
    Readonly<{has: (permission: bigint) => boolean}> | null | undefined,
): boolean {
  return memberPermissions?.has(PermissionFlagsBits.ManageChannels) ?? false;
}

export function buildCommands(): (
  SlashCommandBuilder | SlashCommandOptionsOnlyBuilder
)[] {
  const regionChoices = [
    {name: 'All regions', value: 'all'},
    ...REGION_IDS.filter(id => id !== 'other').map(id => ({
      name: REGION_NAMES_EN[id],
      value: id,
    })),
    {name: 'Other', value: 'other'},
  ];

  const subscribe = new SlashCommandBuilder()
    .setName('subscribe')
    .setDescription('Subscribe this channel to worldwide earthquake alerts')
    .addNumberOption(opt =>
      opt
        .setName('min_magnitude')
        .setDescription('Minimum magnitude to notify (default 5.0)')
        .setMinValue(0)
        .setMaxValue(10)
        .setRequired(false),
    )
    .addStringOption(opt =>
      opt
        .setName('region')
        .setDescription(
          'Only notify quakes in this region (default: all regions)',
        )
        .addChoices(...regionChoices)
        .setRequired(false),
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels);

  const unsubscribe = new SlashCommandBuilder()
    .setName('unsubscribe')
    .setDescription("Remove this channel's earthquake alert subscription")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels);

  const subscriptions = new SlashCommandBuilder()
    .setName('subscriptions')
    .setDescription("List this server's earthquake alert subscriptions");

  const latest = new SlashCommandBuilder()
    .setName('latest')
    .setDescription(
      'Show the most recent worldwide earthquakes seen by ATLAS Global',
    );

  const status = new SlashCommandBuilder()
    .setName('status')
    .setDescription('Show the ATLAS connection state and bot counters');

  const test = new SlashCommandBuilder()
    .setName('test')
    .setDescription('Post a labelled test alert to this channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels);

  const help = new SlashCommandBuilder()
    .setName('help')
    .setDescription('Show how to use ATLAS Global');

  return [subscribe, unsubscribe, subscriptions, latest, status, test, help];
}

export function buildCommandsJson(): unknown[] {
  return buildCommands().map(c => c.toJSON());
}
