// ==========================================
// 🧪 英語プロファイル Embed 構築のテスト
// ==========================================
// 📌 Subscription の形に合わせた status 用ファクトリを使う。
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  alertFooterText,
  buildAlertEmbed,
  buildHelpEmbed,
  buildLatestEmbed,
  buildStatusEmbed,
  buildTestEvent,
  formatUptime,
  magnitudeColor,
  magnitudeLabel,
  sourceNames,
} from '../src/discord/global/embeds.js';
import {presenceText} from '../src/discord/global/presence.js';
import type {Subscription} from '../src/domain/store.js';
import type {QuakeEvent} from '../src/domain/types.js';

let counter = 0;
function makeQuake(overrides: Partial<QuakeEvent> = {}): QuakeEvent {
  counter++;
  return {
    kind: 'quake',
    key: `usgs:test-${counter}`,
    source: 'usgs',
    sources: ['usgs'],
    receivedAt: '2026-11-29T00:05:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
    telegramId: `test-${counter}`,
    time: '2026/11/29 09:00:00',
    announcedTime: '2026/11/29 09:05:00',
    originTime: '2026/11/29 09:00:00',
    hypocenter: 'Test Hypocenter',
    magnitude: 6.0,
    depthKm: 40,
    maxScale: -1,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: true,
    issueType: 'Foreign',
    issueCorrect: '',
    lat: 23.5,
    lon: 120.8,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    ...overrides,
  };
}

test('colour thresholds by magnitude', () => {
  assert.equal(magnitudeColor(4.9), 0x2ecc71);
  assert.equal(magnitudeColor(5.4), 0x2ecc71);
  assert.equal(magnitudeColor(5.5), 0xf1c40f);
  assert.equal(magnitudeColor(6.4), 0xf1c40f);
  assert.equal(magnitudeColor(6.5), 0xe67e22);
  assert.equal(magnitudeColor(7.4), 0xe67e22);
  assert.equal(magnitudeColor(7.5), 0xe74c3c);
  assert.equal(magnitudeColor(9.1), 0xe74c3c);
  assert.equal(magnitudeColor(null), 0x95a5a6);
});

test('magnitude label formatting', () => {
  assert.equal(magnitudeLabel(6), 'M6.0');
  assert.equal(magnitudeLabel(6.25), 'M6.3');
  assert.equal(magnitudeLabel(null), 'M?');
});

test('source display names', () => {
  assert.equal(sourceNames(['usgs']), 'USGS');
  assert.equal(
    sourceNames(['usgs', 'emsc', 'bmkg', 'cwa', 'p2p']),
    'USGS, EMSC, BMKG, Taiwan CWA, JMA',
  );
  assert.equal(sourceNames([]), 'Unknown');
  // 📌 The DMDSS route carries JMA telegrams and names the same agency
  assert.equal(sourceNames(['dmdss']), 'JMA');
  assert.equal(sourceNames(['usgs', 'dmdss']), 'USGS, JMA');
  // 📌 An unlisted source id is an internal route identifier and must
  // never render raw; it falls back to a neutral label
  assert.equal(sourceNames(['some-new-route']), 'Unknown source');
  assert.equal(sourceNames(['emsc', 'some-new-route']), 'EMSC, Unknown source');
});

test('alert embed carries title, fields, maps link and footer', () => {
  const event = makeQuake({
    hypocenter: 'Off the east coast of Taiwan',
    magnitude: 6.2,
    depthKm: 28,
    lat: 23.9,
    lon: 122.1,
    sources: ['cwa', 'usgs'],
    originTime: '2026/11/29 09:00:00',
  });
  const data = buildAlertEmbed(event).data;
  assert.equal(data.title, 'M6.2 Earthquake — Off the east coast of Taiwan');
  assert.equal(data.color, 0xf1c40f);
  assert.equal(
    data.footer?.text,
    'ATLAS Global | Data: Taiwan CWA, USGS via ATLAS',
  );
  const fields = Object.fromEntries(
    (data.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.match(fields['Origin Time'], /2026-11-29 00:00:00 UTC/); // 09:00 JST = 00:00 UTC
  assert.match(fields['Origin Time'], /<t:\d+:R>/);
  assert.equal(fields['Depth'], '28 km');
  assert.match(fields['Location'], /23\.90, 122\.10/);
  assert.match(
    fields['Location'],
    /https:\/\/www\.google\.com\/maps\?q=23\.9,122\.1/,
  );
  assert.equal(fields['Region'], 'Taiwan');
  assert.equal(fields['Sources'], 'Taiwan CWA, USGS');
  assert.equal(fields['Tsunami'], undefined);
});

test('tsunami text adds a Tsunami field; unknown depth renders as Unknown', () => {
  const event = makeQuake({
    depthKm: null,
    tsunamiText: 'Tsunami forecast in effect for coastal areas.',
  });
  const data = buildAlertEmbed(event).data;
  const fields = Object.fromEntries(
    (data.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(fields['Depth'], 'Unknown');
  assert.equal(
    fields['Tsunami'],
    'Tsunami forecast in effect for coastal areas.',
  );
  assert.equal(fields['Felt report'], undefined);
});

test('felt text renders as Felt report, never under Tsunami (BMKG felt sentence)', () => {
  // 📌 The BMKG felt sentence for the Indonesia M5.5 must not be
  // posted in the Tsunami field. The felt text is the actual
  // sentence from the event.
  const felt = 'Gempa ini dirasakan untuk diteruskan pada masyarakat';
  const only = buildAlertEmbed(makeQuake({feltText: felt})).data;
  const onlyFields = Object.fromEntries(
    (only.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(onlyFields['Felt report'], felt);
  assert.equal(onlyFields['Tsunami'], undefined);
  // 📌 Both texts present: each stays under its own label
  const both = buildAlertEmbed(
    makeQuake({tsunamiText: 'Tidak berpotensi tsunami', feltText: felt}),
  ).data;
  const bothFields = Object.fromEntries(
    (both.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(bothFields['Tsunami'], 'Tidak berpotensi tsunami');
  assert.equal(bothFields['Felt report'], felt);
});

test('alert footer names the actual source agencies', () => {
  assert.equal(
    alertFooterText(makeQuake({sources: ['usgs', 'emsc']})),
    'ATLAS Global | Data: USGS, EMSC via ATLAS',
  );
  assert.equal(
    alertFooterText(makeQuake({sources: []})),
    'ATLAS Global | Data: Unknown via ATLAS',
  );
});

test('help embed lists the commands and keeps the plain brand footer', () => {
  const data = buildHelpEmbed().data;
  assert.equal(data.title, 'ATLAS Global — Help');
  assert.match(
    data.description ?? '',
    /^ATLAS Global posts worldwide earthquake alerts/,
  );
  assert.equal(data.footer?.text, 'ATLAS Global | Data via ATLAS');
  const names = (data.fields ?? []).map(f => f.name);
  assert.deepEqual(names, [
    '/subscribe [min_magnitude] [region]',
    '/unsubscribe',
    '/subscriptions',
    '/latest',
    '/status',
    '/test',
  ]);
});

test('formatUptime renders compact durations', () => {
  assert.equal(formatUptime(0), '0s');
  assert.equal(formatUptime(42_000), '42s');
  assert.equal(formatUptime(5 * 60_000 + 7_000), '5m 7s');
  assert.equal(formatUptime(5 * 3_600_000 + 12 * 60_000), '5h 12m');
  assert.equal(formatUptime(3 * 86_400_000 + 4 * 3_600_000), '3d 4h');
});

function statusSub(partial: Partial<Subscription>): Subscription {
  return {
    guildId: 'g1',
    channelId: 'c1',
    minScale: 30,
    notifyKinds: {},
    minMagnitude: 5.0,
    region: 'all',
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z',
    ...partial,
  };
}

test("status embed shows connection, uptime and this channel's subscription state", () => {
  const base = {
    connected: true,
    uptimeMs: 3_600_000,
    eventsReceived: 12,
    foreignSeen: 4,
    totalSubscriptions: 2,
  };
  const subscribed = buildStatusEmbed({
    ...base,
    channelSubscription: statusSub({minMagnitude: 6.0, region: 'taiwan'}),
  }).data;
  assert.equal(subscribed.title, 'ATLAS Global status');
  const subFields = Object.fromEntries(
    (subscribed.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(subFields['ATLAS connection'], 'Connected');
  assert.equal(subFields['Uptime'], '1h 0m');
  assert.equal(subFields['This channel'], 'Subscribed — M6.0+, Taiwan');

  const anonymous = buildStatusEmbed({
    ...base,
    connected: false,
    channelSubscription: undefined,
  }).data;
  const anonFields = Object.fromEntries(
    (anonymous.fields ?? []).map(f => [f.name, f.value]),
  );
  assert.equal(anonFields['ATLAS connection'], 'Reconnecting');
  assert.match(anonFields['This channel'], /^Not subscribed/);
});

test('latest embed lists quakes newest-first as given, with region and relative time', () => {
  const data = buildLatestEmbed([
    makeQuake({
      hypocenter: 'Near Taiwan',
      magnitude: 5.8,
      lat: 23.5,
      lon: 120.8,
    }),
  ]).data;
  assert.equal(data.title, 'Latest worldwide earthquakes');
  assert.match(
    data.description ?? '',
    /\*\*M5\.8\*\* — Near Taiwan \(Taiwan, <t:\d+:R>\)/,
  );
  assert.equal(data.footer?.text, 'ATLAS Global | Data via ATLAS');
});

test('null magnitude title has no M-number prefix', () => {
  const event = makeQuake({magnitude: null, hypocenter: 'Somewhere offshore'});
  const data = buildAlertEmbed(event).data;
  assert.equal(data.title, 'Earthquake — Somewhere offshore');
});

test('test event is a labelled foreign quake south of Samoa', () => {
  const event = buildTestEvent();
  assert.equal(event.key, 'test:global-atlas');
  assert.equal(event.foreign, true);
  assert.match(event.hypocenter, /^TEST ALERT/);
  assert.equal(event.magnitude, 6.2);
});

test('presence text shows ping and ATLAS connection state', () => {
  assert.equal(presenceText(42, true), 'ATLAS Global | 42ms | Connected');
  assert.equal(presenceText(42, false), 'ATLAS Global | 42ms | Reconnecting');
});
