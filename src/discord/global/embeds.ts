// ==========================================
// 🧩 英語プロファイルの Embed 構築
// ==========================================
// 純粋なビルダー群で、discord.js の EmbedBuilder を返す。文言は
// 全て英語、時刻は UTC＋Discord 相対時刻で出す（読者のクライア
// ント側で「x 分前」と表示される）。

import {EmbedBuilder} from 'discord.js';
import {classifyRegion, REGION_NAMES_EN} from '../../domain/regions.js';
import {DEFAULT_MIN_MAGNITUDE, type Subscription} from '../../domain/store.js';
import type {QuakeEvent, TsunamiEvent} from '../../domain/types.js';
import {ptwcInstructionText, tsunamiColor} from '../embeds/tsunami.js';
import {quakeOriginMs} from '../../domain/global/types.js';

/*
 * ------------------
 * 座標が有限で範囲内か（表示と地図リンクの前提）
 * ------------------
 */
function validLatLon(
  lat: number | null,
  lon: number | null,
): {lat: number; lon: number} | null {
  if (
    lat === null ||
    lon === null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return null;
  }
  return {lat, lon};
}

// 📌 警報以外の Embed（status・latest・help）のフッター。
// 提供名は ATLAS Global
export const FOOTER_TEXT = 'ATLAS Global | Data via ATLAS';

// 📌 警報のフッター（仕様）: ブランドだけでなく、その
// イベントに実際に寄与した情報源機関と ATLAS 経由であることを
// 名乗る
export function alertFooterText(event: QuakeEvent): string {
  return `ATLAS Global | Data: ${sourceNames(event.sources)} via ATLAS`;
}

// 🎨 マグニチュード帯による警報の色
export function magnitudeColor(magnitude: number | null): number {
  if (magnitude === null) return 0x95a5a6;
  if (magnitude < 5.5) return 0x2ecc71;
  if (magnitude < 6.5) return 0xf1c40f;
  if (magnitude < 7.5) return 0xe67e22;
  return 0xe74c3c;
}

// 🏷️ "M6.2" 形式のラベル。不明時は "M?"
export function magnitudeLabel(magnitude: number | null): string {
  return magnitude === null ? 'M?' : `M${magnitude.toFixed(1)}`;
}

const SOURCE_NAMES: Record<string, string> = {
  usgs: 'USGS',
  emsc: 'EMSC',
  bmkg: 'BMKG',
  cwa: 'Taiwan CWA',
  p2p: 'JMA',
  // DMDSS 経路は気象庁の電文を運ぶため、P2P 経路と同じ機関名
  // にする（本体側の attribution と同じ扱い）。この項目が無いと
  // 経路 ID がそのまま表示に出てしまった
  dmdss: 'JMA',
  ptwc: 'PTWC',
};

// 📡 Sources フィールド用の機関表示名。
// 📌 情報源 ID は内部の経路識別子であり、表示名の無い ID は生で
// 出さず、中立なラベルにフォールバックする
export function sourceNames(sources: readonly string[]): string {
  if (sources.length === 0) return 'Unknown';
  return sources
    .map(s => SOURCE_NAMES[s.toLowerCase()] ?? 'Unknown source')
    .join(', ');
}

// 🌍 国外地震1件の警報 Embed
export function buildAlertEmbed(event: QuakeEvent): EmbedBuilder {
  const region = classifyRegion(event.lat, event.lon);
  const title =
    event.magnitude === null
      ? `Earthquake — ${event.hypocenter}`
      : `${magnitudeLabel(event.magnitude)} Earthquake — ${event.hypocenter}`;
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(magnitudeColor(event.magnitude))
    .setFooter({text: alertFooterText(event)});

  const originMs = quakeOriginMs(event);
  if (originMs !== null) {
    const iso =
      new Date(originMs).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    const unix = Math.floor(originMs / 1000);
    embed.addFields({
      name: 'Origin Time',
      value: `${iso} (<t:${unix}:R>)`,
      inline: false,
    });
    embed.setTimestamp(new Date(originMs));
  } else {
    embed.addFields({
      name: 'Origin Time',
      value: event.originTime ?? event.time,
      inline: false,
    });
  }

  embed.addFields({
    name: 'Depth',
    value: event.depthKm === null ? 'Unknown' : `${event.depthKm} km`,
    inline: true,
  });

  const coords = validLatLon(event.lat, event.lon);
  if (coords) {
    const mapsUrl = `https://www.google.com/maps?q=${coords.lat},${coords.lon}`;
    embed.addFields({
      name: 'Location',
      value: `${coords.lat.toFixed(2)}, ${coords.lon.toFixed(2)} — [Google Maps](${mapsUrl})`,
      inline: true,
    });
  }

  embed.addFields({
    name: 'Region',
    value: REGION_NAMES_EN[region],
    inline: true,
  });
  embed.addFields({
    name: 'Sources',
    value: sourceNames(event.sources),
    inline: true,
  });

  /* ------------------
     長周期地震動階級（1〜4。震度階級とは別の素の整数）。
     DMDSS経路のイベントだけが持つため、ある場合だけ出す。
     ------------------ */
  if (event.lg) {
    const areas = [...event.lg.areas]
      .sort((a, b) => b.maxLgInt - a.maxLgInt)
      .slice(0, 5)
      .map(a => `${a.name} Class ${a.maxLgInt}`)
      .join(' / ');
    embed.addFields({
      name: 'Long-Period Ground Motion',
      value: `Max Class ${event.lg.maxLgInt}` + (areas ? ` — ${areas}` : ''),
      inline: false,
    });
  }

  if (event.tsunamiText) {
    embed.addFields({name: 'Tsunami', value: event.tsunamiText, inline: false});
  }

  /* ------------------
     有感報告（BMKGのDirasakan）は揺れを感じたという報告で
     あり、津波の見通しではない。専用項目で届くため専用の
     見出しで出し、津波の項目へ混ぜない。
     ------------------ */
  if (event.feltText) {
    embed.addFields({
      name: 'Felt report',
      value: event.feltText,
      inline: false,
    });
  }

  return embed;
}

// ------------------------------------------
// PTWC 津波速報の Embed
// ------------------------------------------

// ハブが閉じた grade 語彙へ対応づけた英語の級名。PTWC の原文種別
// （cap.infos[].eventType）がタイトルでは優先される
export function tsunamiGradeLabelEn(grade: string): string {
  switch (grade) {
    case 'MajorWarning':
    case 'Warning':
      return 'Tsunami Warning';
    case 'Watch':
      return 'Tsunami Advisory';
    case 'Forecast':
      return 'Tsunami Information';
    default:
      return 'Tsunami Information';
  }
}

// 津波速報のフッター（警報フッターと同じ書式。情報源は PTWC）
export function tsunamiAlertFooterText(event: TsunamiEvent): string {
  return `ATLAS Global | Data: ${sourceNames(event.sources)} via ATLAS`;
}

// Discord のフィールド値上限（1024文字）に収める
function truncateFieldValueEn(text: string): string {
  return text.length > 1024 ? text.slice(0, 1021) + '…' : text;
}

// PTWC CAP 速報1件の Embed。CAP の見出し・本文・指示文は原文
// （英語）のまま載せる。区域は予報区マスターに解決できないため
// 地図は付けない（呼び出し側も地図を生成しない）
export function buildTsunamiAlertEmbed(event: TsunamiEvent): EmbedBuilder {
  const cap = event.cap ?? null;
  const info = cap?.infos?.[0] ?? null;
  const title = event.cancelled
    ? 'Tsunami Cancellation'
    : (info?.eventType ?? tsunamiGradeLabelEn(event.grade));
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(tsunamiColor(event))
    .setFooter({text: tsunamiAlertFooterText(event)});

  // 見出しと本文: 両方あれば見出しを説明文に、本文をフィールドに。
  // 片方だけなら説明文に載せる
  if (info?.headline && info?.description) {
    embed.setDescription(info.headline);
    embed.addFields({
      name: 'Details',
      value: truncateFieldValueEn(info.description),
      inline: false,
    });
  } else if (info?.description) {
    embed.setDescription(info.description);
  } else if (info?.headline) {
    embed.setDescription(info.headline);
  }

  // 発表時刻: CAP の <sent>（ISO）を UTC 表記＋相対時刻で出す
  const sentMs = cap ? Date.parse(cap.sent) : NaN;
  if (!Number.isNaN(sentMs)) {
    const iso =
      new Date(sentMs).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    embed.addFields({
      name: 'Issued',
      value: `${iso} (<t:${Math.floor(sentMs / 1000)}:R>)`,
      inline: false,
    });
    embed.setTimestamp(new Date(sentMs));
  } else {
    embed.addFields({name: 'Issued', value: event.time, inline: false});
  }

  // 震源パラメータ（CAP の parameter 由来）
  const q = cap?.quake ?? null;
  if (q) {
    const magPart =
      q.magnitude !== null
        ? `M${q.magnitude.toFixed(1)}${q.magnitudeType ? ` (${q.magnitudeType})` : ''}`
        : null;
    const quakeText = [magPart, q.locationName].filter(s => s).join(' — ');
    if (quakeText) {
      embed.addFields({
        name: 'Earthquake',
        value: truncateFieldValueEn(quakeText),
        inline: false,
      });
    }
    embed.addFields({
      name: 'Depth',
      value: q.depthKm === null ? 'Unknown' : `${q.depthKm} km`,
      inline: true,
    });
    const coords = validLatLon(q.lat, q.lon);
    if (coords) {
      const mapsUrl = `https://www.google.com/maps?q=${coords.lat},${coords.lon}`;
      embed.addFields({
        name: 'Location',
        value: `${coords.lat.toFixed(2)}, ${coords.lon.toFixed(2)} — [Google Maps](${mapsUrl})`,
        inline: true,
      });
    }
  }

  // 対象区域（区域名と級の列挙。上位15件まで）
  if (event.areas.length > 0) {
    const shown = event.areas.slice(0, 15);
    const lines = shown.map(a => `${a.name} — ${tsunamiGradeLabelEn(a.grade)}`);
    const rest = event.areas.length - shown.length;
    if (rest > 0) lines.push(`and ${rest} more area(s)`);
    embed.addFields({
      name: 'Areas',
      value: truncateFieldValueEn(lines.join('\n')),
      inline: false,
    });
  }

  // 指示文（"N/A" の定型文は載せない。本体側と共通の判定を使う）
  const instruction = ptwcInstructionText(event);
  if (instruction) {
    embed.addFields({
      name: 'Instructions',
      value: truncateFieldValueEn(instruction),
      inline: false,
    });
  }

  // 速報の同定（製品と速報番号。速報文への URL があれば併記）
  if (cap) {
    const label =
      cap.bulletinNr !== null
        ? `${cap.product} #${cap.bulletinNr}`
        : cap.product;
    const value = info?.web ? `${label} — [Full text](${info.web})` : label;
    embed.addFields({name: 'Bulletin', value, inline: false});
  }

  return embed;
}

// ------------------------------------------
// ⌨️ コマンド応答 Embed（/help・/status・/latest）
// ------------------------------------------

// 🕐 /status 用の短い稼働時間表記（"3d 4h" / "5h 12m" / "42s"）
export function formatUptime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

// ❓ /help の Embed: Bot の役割と全コマンド
export function buildHelpEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle('ATLAS Global — Help')
    .setDescription(
      'ATLAS Global posts worldwide earthquake alerts from the ATLAS hub into subscribed channels. ' +
        'Alerts cover foreign (non-Japan) earthquakes only; Japan alerts are handled by the sister bot ATLAS. ' +
        "PTWC tsunami bulletins for the Pacific are posted to the same subscriptions, filtered by the source earthquake's magnitude and region.",
    )
    .addFields(
      {
        name: '/subscribe [min_magnitude] [region]',
        value:
          'Subscribe this channel to worldwide earthquake alerts (defaults: M5.0+, all regions). Requires Manage Channels.',
      },
      {
        name: '/unsubscribe',
        value: "Remove this channel's subscription. Requires Manage Channels.",
      },
      {name: '/subscriptions', value: "List this server's subscriptions."},
      {
        name: '/latest',
        value: 'Show the most recent worldwide earthquakes seen.',
      },
      {
        name: '/status',
        value:
          "Show the ATLAS connection state, uptime and this channel's subscription.",
      },
      {
        name: '/test',
        value:
          'Post a labelled test alert to this channel. Requires Manage Channels.',
      },
    )
    .setFooter({text: FOOTER_TEXT});
}

export interface StatusInfo {
  connected: boolean;
  uptimeMs: number;
  eventsReceived: number;
  foreignSeen: number;
  totalSubscriptions: number;
  // 📌 このチャンネル自身の購読（あれば）。Bot を招待した直後に
  // 運用者が最初に確認する項目
  channelSubscription: Subscription | undefined;
}

// 📊 /status の Embed（共通の最小構成: 接続・稼働時間・この
// チャンネルの購読状態）
export function buildStatusEmbed(info: StatusInfo): EmbedBuilder {
  const sub = info.channelSubscription;
  const channel = sub
    ? `Subscribed — M${(sub.minMagnitude ?? DEFAULT_MIN_MAGNITUDE).toFixed(1)}+, ${
        (sub.region ?? 'all') === 'all'
          ? 'All regions'
          : REGION_NAMES_EN[
              (sub.region ?? 'all') as keyof typeof REGION_NAMES_EN
            ]
      }`
    : 'Not subscribed — run /subscribe here to receive alerts';
  return new EmbedBuilder()
    .setTitle('ATLAS Global status')
    .addFields(
      {
        name: 'ATLAS connection',
        value: info.connected ? 'Connected' : 'Reconnecting',
        inline: true,
      },
      {name: 'Uptime', value: formatUptime(info.uptimeMs), inline: true},
      {
        name: 'Events received',
        value: String(info.eventsReceived),
        inline: true,
      },
      {
        name: 'Foreign quakes seen',
        value: String(info.foreignSeen),
        inline: true,
      },
      {
        name: 'Subscriptions',
        value: String(info.totalSubscriptions),
        inline: true,
      },
      {name: 'This channel', value: channel, inline: false},
    )
    .setFooter({text: FOOTER_TEXT});
}

// 📰 /latest の Embed: 新しい順の直近の国外地震
export function buildLatestEmbed(events: QuakeEvent[]): EmbedBuilder {
  const lines = events.map(e => {
    const originMs = quakeOriginMs(e);
    const when =
      originMs !== null
        ? `<t:${Math.floor(originMs / 1000)}:R>`
        : (e.originTime ?? e.time);
    const region = REGION_NAMES_EN[classifyRegion(e.lat, e.lon)];
    return `**${magnitudeLabel(e.magnitude)}** — ${e.hypocenter} (${region}, ${when})`;
  });
  return new EmbedBuilder()
    .setTitle('Latest worldwide earthquakes')
    .setDescription(lines.join('\n'))
    .setFooter({text: FOOTER_TEXT});
}

// 🧪 /test 用の、テストと明示した合成イベント
export function buildTestEvent(): QuakeEvent {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getUTCFullYear()}/${pad(now.getUTCMonth() + 1)}/${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`;
  return {
    kind: 'quake',
    key: 'test:global-atlas',
    source: 'usgs',
    sources: ['usgs'],
    receivedAt: now.toISOString(),
    updatedAt: now.toISOString(),
    telegramId: 'test',
    time: stamp,
    announcedTime: stamp,
    originTime: now.toISOString(),
    hypocenter: 'TEST ALERT — Example Hypocenter (not a real earthquake)',
    magnitude: 6.2,
    depthKm: 35,
    maxScale: -1,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: '',
    lat: -15.5,
    lon: -172.8,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
  };
}
