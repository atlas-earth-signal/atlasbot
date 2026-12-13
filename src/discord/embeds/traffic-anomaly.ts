// ==========================================
// 🚗 交通量異常の Embed
// ==========================================
// 🚗 国土交通省「交通量API」（xROAD）の常時観測交通量（参考値）
// が、観測点・方向ごとの平常値と比べて大きく落ち込んだ状態。
// 通知要否は調停側（notify.ts の状態トラッカー）が決め、ここは
// 表示だけを担う。
// 📌 文言の規律（必須）: このデータは「交通量の異常な落ち込み」
// そのものであり、上流の通行止め・重大事故・深刻な渋滞を
// 示唆する代理指標にすぎない。Embed では原因を断定せず、
// 落ち込みの事実（観測値と平常値の比較）だけを出す。
// 📌 交通量API は観測点の道路名・所在地名を返さないため、
// 観測点の同定は観測点コードと座標が主になる。roadName /
// municipality が入っている場合（観測点マスター整備後）に
// だけ、その項目を追加で出す。

import {EmbedBuilder} from 'discord.js';
import type {TrafficAnomalyEvent} from '../../domain/types.js';
import {
  TRAFFIC_FOOTER,
  safeMarkdownLink,
  truncateText,
  setEventTimestamp,
} from './common.js';
import {isoToJstLabel} from '../../domain/presentation/common.js';
import {
  trafficAnomalyDirectionLabel,
  trafficAnomalyColor,
} from '../../domain/presentation/traffic-anomaly.js';

// 📌 観測レイヤの表示名
export function trafficAnomalyLayerLabel(layer: 'counter' | 'cctv'): string {
  return layer === 'counter' ? '常設トラカン' : 'カメラ観測';
}

// 📌 道路種別の表示名（ハブの取得フィルタが一般国道だけを
// 対象にするため、届くのは当面 "3" のみ。未知のコードは
// 作らずにコードのまま出す）
export function trafficAnomalyRoadTypeLabel(roadType: string): string {
  // 📌 未知のコードは内部文字列のため出さない（呼び出し側で項目を伏せる）
  return roadType === '3' ? '一般国道' : '';
}

// 🔢 交通量の表記（台/5分）。平常値は日別中央値の中央値で
// 小数になりうるため、整数でない場合は小数第1位まで出す
export function trafficVolumeLabel(v: number): string {
  return `${Number.isInteger(v) ? v : v.toFixed(1)}台/5分`;
}

// 🔢 平常比の表記（例: 平常の39%）
export function trafficRatioLabel(ratio: number): string {
  return `平常の${Math.round(ratio * 100)}%`;
}

// 🕐 継続の表記（開始時刻とスロット数。1スロット = 5分）
export function trafficStreakLabel(
  e: Pick<TrafficAnomalyEvent, 'streakStartAt' | 'streakSlots'>,
): string {
  return `${isoToJstLabel(e.streakStartAt)}から${e.streakSlots * 5}分継続（5分単位で${e.streakSlots}回）`;
}

// 🏷️ 観測点の表示名（路線名・市町村があれば併記する）
export function trafficPointLabel(
  e: Pick<TrafficAnomalyEvent, 'pointId' | 'roadName' | 'municipality'>,
): string {
  const road = e.roadName ? `${e.roadName} ` : '';
  const city = e.municipality ? `（${e.municipality}）` : '';
  return `${road}観測点 ${e.pointId}${city}`;
}

// ------------------------------------------
// 🚗 交通量異常 Embed の構築
// ------------------------------------------
export function buildTrafficAnomalyEmbed(e: TrafficAnomalyEvent): EmbedBuilder {
  const direction = trafficAnomalyDirectionLabel(e.direction);
  const embed = new EmbedBuilder()
    .setTitle(
      e.released
        ? `交通量異常 解消 ${trafficPointLabel(e)} ${direction}`
        : `交通量の異常な落ち込み ${trafficPointLabel(e)} ${direction}`,
    )
    .setColor(trafficAnomalyColor(e))
    .setFooter({text: TRAFFIC_FOOTER})
    .setDescription(
      e.released
        ? '交通量の異常な落ち込みは解消しました。'
        : '平常時と比べて交通量が大きく落ち込んでいます。交通量（参考値）だけでは現場の状況は特定できません。通行の可否は道路管理者等の情報を確認してください。',
    )
    .addFields(
      {
        name: '観測点',
        value: `${e.pointId}（${trafficAnomalyLayerLabel(e.layer)}）`,
        inline: true,
      },
      {name: '方向', value: direction, inline: true},
      {name: '平常比', value: trafficRatioLabel(e.ratio), inline: true},
      {
        name: '観測交通量',
        value: trafficVolumeLabel(e.observedVolume),
        inline: true,
      },
      {
        name: '平常交通量',
        value: trafficVolumeLabel(e.typicalVolume),
        inline: true,
      },
      {name: '継続', value: trafficStreakLabel(e), inline: true},
      {name: '観測時刻', value: isoToJstLabel(e.observedAt), inline: true},
      {
        name: '観測点座標',
        value: `${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}`,
        inline: true,
      },
      {
        name: '平常値の母数',
        value: `${e.baselineDays}日分・${e.baselineSamples}件`,
        inline: true,
      },
    );
  const roadType = trafficAnomalyRoadTypeLabel(e.roadType);
  if (roadType)
    embed.addFields({name: '道路種別', value: roadType, inline: true});
  if (e.roadName) {
    embed.addFields({name: '路線名', value: e.roadName, inline: true});
  }
  if (e.municipality) {
    embed.addFields({name: '所在地', value: e.municipality, inline: true});
  }
  if (e.sourceUrl) {
    const link = safeMarkdownLink(
      '交通量API（この観測点・時刻の取得リクエスト）',
      e.sourceUrl,
    );
    if (link) embed.addFields({name: '出典', value: link});
  }
  setEventTimestamp(embed, e.observedAt);
  return embed;
}

// ------------------------------------------
// 🚗 状態単位の集約 Embed（道路規制の集約と同じ作法）
// ------------------------------------------
// 🚗 降雪・大規模規制の発生時は多数の観測点が同時に発火し
// うるため、notify.ts のバッチが窓（既定60秒）内に届いた
// 同じ状態（発生／解消）の異常を1件にまとめてから呼ぶ。
// 一覧には全観測点を載せ（上限を超えたら「ほかN件」）、
// 情報は落とさない

// 📌 一覧に載せる観測点の上限（Embed の項目値の上限に収める）
export const TRAFFIC_ANOMALY_BATCH_MAX_LINES = 15;

// 🚗 集約 Embed の観測点1行分
export function trafficAnomalyBatchLine(e: TrafficAnomalyEvent): string {
  return `${trafficPointLabel(e)} ${trafficAnomalyDirectionLabel(e.direction)} ${trafficRatioLabel(e.ratio)}（観測 ${trafficVolumeLabel(e.observedVolume)} / 平常 ${trafficVolumeLabel(e.typicalVolume)}）`;
}

export function buildTrafficAnomalyBatchEmbed(
  events: TrafficAnomalyEvent[],
): EmbedBuilder {
  const first = events[0];
  const released = first.released;
  const lines = events
    .slice(0, TRAFFIC_ANOMALY_BATCH_MAX_LINES)
    .map(trafficAnomalyBatchLine);
  if (events.length > TRAFFIC_ANOMALY_BATCH_MAX_LINES) {
    lines.push(`ほか${events.length - TRAFFIC_ANOMALY_BATCH_MAX_LINES}件`);
  }
  const embed = new EmbedBuilder()
    .setTitle(
      released
        ? `交通量異常 解消（${events.length}件）`
        : `交通量の異常な落ち込み（${events.length}件）`,
    )
    .setColor(trafficAnomalyColor(first))
    .setFooter({text: TRAFFIC_FOOTER})
    .setDescription(
      released
        ? '短時間に複数の観測点で交通量の異常な落ち込みが解消しました。まとめて通知しています。'
        : '短時間に複数の観測点で交通量の異常な落ち込みが始まりました。まとめて通知しています。交通量（参考値）だけでは現場の状況は特定できません。通行の可否は道路管理者等の情報を確認してください。',
    )
    .addFields({
      name: released ? '解消した観測点' : '落ち込み中の観測点',
      value: truncateText(lines.join('\n'), 1024),
    });
  const latest = events
    .map(ev => ev.observedAt)
    .filter(Boolean)
    .sort()
    .at(-1);
  setEventTimestamp(embed, latest ?? first.observedAt);
  return embed;
}
