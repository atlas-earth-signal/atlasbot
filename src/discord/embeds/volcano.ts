// ==========================================
// 🌋 火山系の Embed
// ==========================================
// 🌋 火山系（噴火速報 / 噴火警報・予報 / 降灰予報 / 解説情報 / 観測報）
// の Embed。payload に位置情報は無いため地図は付けない（DESIGN.md）。

import {EmbedBuilder} from 'discord.js';
import type {VolcanoEvent} from '../../domain/types.js';
import {
  JMA_FOOTER,
  joinHeadlineAndText,
  truncateText,
  setEventTimestamp,
} from './common.js';
import {
  formatNameList,
  isoToJstLabel,
  knownDisplayName,
} from '../../domain/presentation/common.js';
import {
  volcanoColor,
  volcanoTargetAreas,
} from '../../domain/presentation/volcano.js';

export function volcanoLevelLabel(
  e: Pick<VolcanoEvent, 'level' | 'levelName'>,
): string {
  if (e.level === null) return '';
  return e.levelName
    ? `レベル${e.level}（${e.levelName}）`
    : `レベル${e.level}`;
}

// 📝 降灰予報の表は、電文では全角スペースで桁揃えされた固定幅の表だが、
// Discord のプロポーショナルフォントでは桁が揃わず、狭い画面では
// 数値の途中で折り返して読めなくなる。表の行を「時刻・方向・距離」の
// 1行形式に整形し直す（表が見つからない・行が解釈できない場合は原文のまま）。
function normalizeTableLine(line: string): string {
  return line
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/ｋｍ/g, 'km')
    .replace(/　/g, ' ');
}

const ASHFALL_ROW =
  /^(\d{1,2})日(\d{1,2})時から(\d{1,2})時まで\s+(\S+)\s+(\d+)km\s+(\d+)km$/;

export function reformatVolcanoText(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let replaced = false;
  let i = 0;
  while (i < lines.length) {
    const norm = normalizeTableLine(lines[i]);
    const isHeader =
      norm.includes('火口からの方向') && norm.includes('降灰の距離');
    if (!isHeader) {
      out.push(lines[i]);
      i++;
      continue;
    }
    // 📌 ヘッダー行（「小さな噴石の距離」が次行に分かれている場合も一緒に読み飛ばす）
    const headerLines = [lines[i]];
    i++;
    if (
      i < lines.length &&
      normalizeTableLine(lines[i]).includes('噴石の距離') &&
      !ASHFALL_ROW.test(normalizeTableLine(lines[i]).trim())
    ) {
      headerLines.push(lines[i]);
      i++;
    }
    const rows: string[] = [];
    while (i < lines.length) {
      const m = ASHFALL_ROW.exec(normalizeTableLine(lines[i]).trim());
      if (!m) break;
      const [, day, from, to, dir, ash, rock] = m;
      const p = (s: string) => s.padStart(2, '0');
      rows.push(
        `・${Number(day)}日${p(from)}時〜${p(to)}時 ${dir}：降灰 ${ash}km／小さな噴石 ${rock}km`,
      );
      i++;
    }
    if (rows.length > 0) {
      out.push(...rows);
      replaced = true;
    } else {
      // ⚠️ 行が解釈できなければ原文（ヘッダー）をそのまま残す
      out.push(...headerLines);
    }
  }
  return replaced ? out.join('\n') : text;
}

// ------------------------------------------
// 🌋 火山 Embed の構築
// ------------------------------------------
export function buildVolcanoEmbed(e: VolcanoEvent): EmbedBuilder {
  const volcano = knownDisplayName(e.volcanoName);
  const category = knownDisplayName(e.category) ?? '火山情報';
  const embed = new EmbedBuilder()
    .setTitle(volcano ? `${volcano} ${category}` : category)
    .setColor(volcanoColor(e))
    .setFooter({text: JMA_FOOTER})
    .addFields({
      name: '発表日時',
      value: isoToJstLabel(e.reportDatetime),
      inline: true,
    });
  const level = volcanoLevelLabel(e);
  if (level)
    embed.addFields({name: '噴火警戒レベル', value: level, inline: true});
  // 📌 火山名の混入（旧ATLASの detailAreas）は対象市町村に数えない
  const areas = formatNameList(volcanoTargetAreas(e), {
    maxItems: 15,
    restUnit: '市町村',
  });
  if (areas) {
    embed.addFields({name: '対象市町村', value: areas});
  }
  const desc = joinHeadlineAndText(e.headline, reformatVolcanoText(e.text));
  // 📌 降灰予報の時間帯表を途中で落とさないよう、本文上限は
  // 他種別より広く取る（省略時は末尾の「…」で分かる）
  if (desc) embed.setDescription(truncateText(desc, 2500));
  setEventTimestamp(embed, e.reportDatetime);
  return embed;
}
