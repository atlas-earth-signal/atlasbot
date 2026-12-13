// ==========================================
// ⚡ 雷活動度の Embed
// ==========================================
// ⚡ 雷活動度の Embed。heat と同じ「現在有効な集合」型で、通知は
// 県の新規発生・活動度3以上への上昇・全解除の節目だけ（判定は
// state.ts のトラッカー）。個別県の解除は通知せず、全解除だけを
// buildLightningAllReleasedEmbed で1件にまとめる。
// 📌 出典は気象庁の雷ナウキャスト（タイル実況）。電文ではないが、
// ATLAS が復号・集約した編集データであるため ATLAS 編集電文と
// 明示する（LIGHTNING_FOOTER）。

import {EmbedBuilder} from 'discord.js';
import type {LightningEvent} from '../../domain/types.js';
import {setEventTimestamp, truncateText} from './common.js';
import {
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';
import {LIGHTNING_FOOTER} from '../../domain/presentation/lightning.js';

// 🎨 活動度の色。気象庁の凡例色（タイルの符号化色）に対応させる:
// 1=黄 (250,245,0) / 2=橙 (255,170,0) / 3=赤 (255,40,0) /
// 4=紫 (200,0,255)。0（解除）は灰
export function lightningColor(level: number): number {
  if (level >= 4) return 0xc800ff;
  if (level === 3) return 0xff2800;
  if (level === 2) return 0xffaa00;
  if (level === 1) return 0xfaf500;
  return 0x757575;
}

// 📋 活動のある市区町村の要約行。最大活動度の降順（イベントの
// 保持順）で先頭だけを出し、残りは件数で示す（黙って落とさない）
export function lightningMunicipalityLine(e: LightningEvent, max = 10): string {
  const names = e.municipalities
    .slice(0, max)
    .map(m => `${m.name}（活動度${m.maxLevel}）`);
  const rest = e.municipalities.length - names.length;
  return rest > 0
    ? `${names.join('、')}、ほか${rest}市区町村`
    : names.join('、');
}

// ------------------------------------------
// ⚡ 雷活動度 Embed の構築
// ------------------------------------------
export function buildLightningEmbed(e: LightningEvent): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(`雷活動度${knownDisplayName(e.prefName) ? ` ${e.prefName}` : ''}`)
    .setColor(lightningColor(e.maxLevel))
    .setFooter({text: LIGHTNING_FOOTER})
    .addFields(
      {
        name: '最大活動度',
        value: `${knownDisplayName(e.maxLevelName) ?? '活動あり'}（活動度${e.maxLevel}）`,
        inline: true,
      },
      {
        name: e.forecast ? '予報対象時刻' : '解析時刻',
        value: isoToJstLabel(e.validTime),
        inline: true,
      },
    );
  if (e.municipalities.length > 0) {
    embed.addFields({
      name: `活動のある市区町村（${e.municipalities.length}件）`,
      value: truncateText(lightningMunicipalityLine(e), 1024),
    });
  }
  setEventTimestamp(embed, e.validTime);
  return embed;
}

// 📌 全解除（活動中だった県が全て解除された）ときのまとめ通知
export function buildLightningAllReleasedEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle('雷活動度（全解除）')
    .setColor(0x43a047)
    .setFooter({text: LIGHTNING_FOOTER})
    .setDescription('雷活動度は全ての都道府県で活動なしになりました。');
}
