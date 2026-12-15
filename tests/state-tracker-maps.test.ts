// ==========================================
// 🧪 状態トラッカー・集計・地図・キャッシュのテスト
// ==========================================
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createCanvas} from '@napi-rs/canvas';
import type {AtlasClient} from '../src/domain/atlas/client.js';
import {MasterCache, buildStationCoordIndex} from '../src/domain/master.js';
import {
  buildNotificationEmbed,
  Notifier,
  type ChannelSender,
} from '../src/discord/notify.js';
import {
  aggregateQuakes,
  jstDateString,
  scaleCountsLine,
  yesterdayJstString,
} from '../src/domain/stats.js';
import {
  buildDailySummaryEmbed,
  filterYesterdayQuakes,
} from '../src/discord/summary.js';
import {EventStateTracker} from '../src/domain/state.js';
import {SubscriptionStore} from '../src/domain/store.js';
import {uptimeLabel} from '../src/discord/commands.js';
import {
  computeMapView,
  headerPanelRect,
  INSET_H,
  INSET_MARGIN,
  legendTopFor,
  MAP_H,
  OVERVIEW_Y,
  fitPanelYs,
  fittedPanelBottom,
  panelItemContentBottom,
  panelLayout,
  panelYsFor,
  planPointLabels,
  projectInView,
  splitRemotePoints,
  type ReportPanelItem,
} from '../src/render/maps/core.js';
import {
  buildPrefStationIndex,
  resolveEewAreaCoord,
  resolveEewAreaPoints,
  resolveEewHypocenterPoint,
} from '../src/render/maps/eew-area-coords.js';
import {
  buildEewMapPng,
  eewAreaCount,
  eewMapPoints,
  eewPanelItems,
  eewRegionScales,
} from '../src/render/maps/eew-map.js';
import {
  buildQuakeMapPng,
  quakeMapPoints,
  quakePanelItems,
  quakeRegionScales,
} from '../src/render/maps/quake-map.js';
import {
  darkenColor,
  pointInPolygon,
  pointInRing,
  REGION_FILL_ALPHA,
  REGION_STROKE_DARKEN,
  type RegionPolygons,
} from '../src/render/maps/region-fill.js';
import {
  buildTsunamiMapPng,
  tsunamiPanelItems,
} from '../src/render/maps/tsunami-map.js';
import {resolveTsunamiAreaPoints} from '../src/render/maps/tsunami-zones.js';
import type {
  EewEvent,
  HeatEvent,
  QuakeEvent,
  RiverEvent,
  SedimentEvent,
  TsunamiEvent,
  WarningEvent,
} from '../src/domain/types.js';

const BASE = {
  source: 'test',
  sources: ['test'],
  receivedAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};

function warning(over: Partial<WarningEvent> = {}): WarningEvent {
  return {
    ...BASE,
    kind: 'warning',
    key: 'w-A',
    officeCode: '441000',
    prefName: '群馬県',
    areaCode: '200010',
    areaName: '南部',
    reportDatetime: '2026-11-28T07:00:00+09:00',
    headline: '大雨警報',
    warnings: [{code: '03', name: '大雨警報', status: '発表', severity: 3}],
    maxSeverity: 3,
    time: '2026/11/28 07:00:00',
    released: false,
    ...over,
  } as WarningEvent;
}

test('トラッカー warning: 発表→同内容は skip、重要度変化は切替として通知', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyWarning(warning(), false), {
    type: 'notify',
    change: 'publish',
  });
  assert.deepEqual(t.applyWarning(warning(), false), {type: 'skip'});
  assert.deepEqual(t.applyWarning(warning({maxSeverity: 4}), false), {
    type: 'notify',
    change: 'change',
  });
});

test('トラッカー warning: 個別解除は通知せず、最後の区域の解除で全解除になる', () => {
  const t = new EventStateTracker();
  t.applyWarning(warning({key: 'w-A'}), false);
  t.applyWarning(warning({key: 'w-B'}), false);
  assert.deepEqual(
    t.applyWarning(
      warning({key: 'w-A', released: true, warnings: [], maxSeverity: 0}),
      false,
    ),
    {type: 'skip'},
  );
  assert.deepEqual(
    t.applyWarning(
      warning({key: 'w-B', released: true, warnings: [], maxSeverity: 0}),
      false,
    ),
    {type: 'all-released'},
  );
});

test('トラッカー warning: 再生分は状態だけ構築し通知しない', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyWarning(warning(), true), {type: 'skip'});
  assert.equal(t.activeCounts.warning, 1);
  // 📌 再生で構築済みなので、同じ内容の実イベントは新規発表にならない
  assert.deepEqual(t.applyWarning(warning(), false), {type: 'skip'});
});

function sediment(over: Partial<SedimentEvent> = {}): SedimentEvent {
  return {
    ...BASE,
    kind: 'sediment',
    key: 's-1',
    prefName: '群馬県',
    cityName: '前橋市',
    reportDatetime: '2026-11-28T07:00:00+09:00',
    time: '2026/11/28 07:00:00',
    headline: '土砂災害警戒情報',
    released: false,
    ...over,
  } as SedimentEvent;
}

test('トラッカー sediment: 新規市町村だけ通知し、全解除を1件にまとめる', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applySediment(sediment(), false), {
    type: 'notify',
    change: 'publish',
  });
  assert.deepEqual(t.applySediment(sediment(), false), {type: 'skip'});
  assert.deepEqual(
    t.applySediment(sediment({key: 's-2', cityName: '高崎市'}), false),
    {type: 'notify', change: 'publish'},
  );
  assert.deepEqual(t.applySediment(sediment({released: true}), false), {
    type: 'skip',
  });
  assert.deepEqual(
    t.applySediment(sediment({key: 's-2', released: true}), false),
    {type: 'all-released'},
  );
});

function heat(over: Partial<HeatEvent> = {}): HeatEvent {
  return {
    ...BASE,
    kind: 'heat',
    key: 'h-1',
    areaCode: '100000',
    areaName: '群馬県',
    prefName: '群馬県',
    level: 1,
    levelName: '熱中症警戒アラート',
    maxWbgt: 31.0,
    maxWbgtStation: '前橋',
    target1: {date: '2026-11-28', flag: 1},
    target2: {date: '2026-11-29', flag: 0},
    reportDatetime: '2026-11-28T05:00:00+09:00',
    time: '2026/11/28 05:00:00',
    released: false,
    ...over,
  } as HeatEvent;
}

test('トラッカー heat: レベル変化を通知し、解除で全解除になる', () => {
  const t = new EventStateTracker();
  assert.deepEqual(t.applyHeat(heat(), false), {
    type: 'notify',
    change: 'publish',
  });
  assert.deepEqual(t.applyHeat(heat(), false), {type: 'skip'});
  assert.deepEqual(t.applyHeat(heat({level: 2}), false), {
    type: 'notify',
    change: 'change',
  });
  assert.deepEqual(t.applyHeat(heat({released: true}), false), {
    type: 'all-released',
  });
});

function river(over: Partial<RiverEvent> = {}): RiverEvent {
  return {
    ...BASE,
    kind: 'river',
    key: 'r-1',
    metric: 'water',
    stationCode: '1',
    stationName: '八斗島',
    riverName: '利根川',
    systemName: '利根川水系',
    value: 1.0,
    observedAt: '2026/11/28 07:00',
    time: '2026/11/28 07:10:00',
    levelState: '平常',
    stateSeverity: 0,
    thresholds: {standby: 2, caution: 3, refuge: 4, danger: 5, flood: null},
    ...over,
  } as RiverEvent;
}

test('トラッカー river: 氾濫注意以上への悪化だけを通知する（2026-12-03 の量抑制）', () => {
  // 🕐 クールダウン（既定3時間）を時計で制御する
  let nowMs = 1_700_000_000_000;
  const t = new EventStateTracker(() => nowMs);
  assert.deepEqual(t.applyRiver(river({stateSeverity: 1}), false), {
    type: 'skip',
  }); // 📌 下限未満
  assert.deepEqual(t.applyRiver(river({stateSeverity: 2}), false), {
    type: 'notify',
    change: 'publish',
  });
  assert.deepEqual(t.applyRiver(river({stateSeverity: 2}), false), {
    type: 'skip',
  }); // 📌 横ばい
  // 📌 2→3 の悪化はクールダウン中は抑える（最上位への到達だけが例外）。
  // 抑えた悪化も比較基準は進むため、同じ深刻度の再送は悪化にならない
  assert.deepEqual(t.applyRiver(river({stateSeverity: 3}), false), {
    type: 'skip',
  });
  assert.deepEqual(t.applyRiver(river({stateSeverity: 2}), false), {
    type: 'skip',
  }); // 📌 低下
  nowMs += 3 * 60 * 60 * 1000;
  assert.deepEqual(t.applyRiver(river({stateSeverity: 3}), false), {
    type: 'notify',
    change: 'publish',
  });
  // 📌 回復は通知しない
  assert.deepEqual(t.applyRiver(river({stateSeverity: 1}), false), {
    type: 'skip',
  });
  // 📌 欠測（-1）は回復として扱わない
  const t2 = new EventStateTracker();
  t2.applyRiver(river({stateSeverity: 3}), false);
  assert.deepEqual(t2.applyRiver(river({stateSeverity: -1}), false), {
    type: 'skip',
  });
});

function makeNotifier(notifyKinds?: Record<string, boolean>): {
  notifier: Notifier;
  sent: {channelId: string}[];
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'atlasbot-state-tracker-maps-'));
  const store = new SubscriptionStore(join(dir, 'subscriptions.json'));
  store.load();
  store.upsert({guildId: 'g', channelId: 'c1', notifyKinds});
  const sent: {channelId: string}[] = [];
  const sender: ChannelSender = {
    send: async channelId => {
      sent.push({channelId});
      return 'm1';
    },
    // ✏️ このフェイクでは編集も「届いた1件」として数える（EEW の
    // 編集方式そのものの検証は tests/eew-edit.test.ts で行う）
    edit: async channelId => {
      sent.push({channelId});
    },
  };
  return {
    notifier: new Notifier(store, sender),
    sent,
    cleanup: () => rmSync(dir, {recursive: true, force: true}),
  };
}

test('Notifier: warning は都道府県単位で集約し、更新・解除は既存メッセージの編集で反映する', async () => {
  const {notifier, sent, cleanup} = makeNotifier();
  try {
    await notifier.handleEvent(warning({key: 'w-A'}), {replay: false});
    await notifier.handleEvent(
      warning({key: 'w-B', updatedAt: '2026-11-28T00:01:00.000Z'}),
      {replay: false},
    );
    // ------------------
    // 同一都道府県の2区域目は新規投稿せず編集で集約する。
    // ------------------
    assert.equal(sent.length, 2);
    await notifier.handleEvent(
      warning({
        key: 'w-A',
        released: true,
        warnings: [],
        maxSeverity: 0,
        updatedAt: '2026-11-28T00:02:00.000Z',
      }),
      {replay: false},
    );
    // ------------------
    // 個別解除も編集で反映する（新規投稿は増えない）。
    // ------------------
    assert.equal(sent.length, 3);
    await notifier.handleEvent(
      warning({
        key: 'w-B',
        released: true,
        warnings: [],
        maxSeverity: 0,
        updatedAt: '2026-11-28T00:03:00.000Z',
      }),
      {replay: false},
    );
    // ------------------
    // 全解除も編集で反映する。
    // ------------------
    assert.equal(sent.length, 4);
  } finally {
    cleanup();
  }
});

test('Notifier: 種別 OFF の購読には新しい種別も送らない', async () => {
  const {notifier, sent, cleanup} = makeNotifier({warning: false});
  try {
    await notifier.handleEvent(warning(), {replay: false});
    assert.equal(sent.length, 0);
  } finally {
    cleanup();
  }
});

test('buildNotificationEmbed: 全種別を振り分けられる', () => {
  const kinds: [string, unknown][] = [
    [
      'quake',
      {
        ...BASE,
        kind: 'quake',
        key: 'k',
        telegramId: 't',
        time: '2026/11/28 07:00:00',
        announcedTime: '2026/11/28 07:02:00',
        originTime: null,
        hypocenter: '群馬県南部',
        magnitude: 4,
        depthKm: 40,
        maxScale: 40,
        tsunamiKind: 'None',
        tsunamiText: null,
        foreign: false,
        issueType: 'ScalePromptReport',
        issueCorrect: '',
        lat: 36.3,
        lon: 139.0,
        topPoint: null,
        topPointIsArea: false,
        prefScales: [],
        points: [],
      },
    ],
    [
      'eew',
      {
        ...BASE,
        kind: 'eew',
        key: 'k',
        baseKey: 'k',
        time: '2026/11/28 07:00:10',
        originTime: '2026/11/28 07:00:00',
        cancel: false,
        isWarn: false,
        isFinal: false,
        serial: 1,
        eventId: null,
        isAssumption: false,
        hypocenter: '群馬県南部',
        estScale: 40,
        estMagnitude: 4.5,
        prefs: [],
        lat: 36.3,
        lon: 139.0,
        depthKm: 40,
        areaArrivals: [],
        areaScales: [],
      },
    ],
    [
      'tsunami',
      {
        ...BASE,
        kind: 'tsunami',
        key: 'k',
        time: '2026/11/28 07:05:00',
        cancelled: false,
        grade: 'Watch',
        areas: [],
      },
    ],
    ['warning', warning()],
    [
      'typhoon',
      {
        ...BASE,
        kind: 'typhoon',
        key: 'k',
        number: 1,
        name: '第1号',
        englishName: 'TEST',
        lines: ['発生しました'],
        fields: [],
        time: '2026/11/28 07:00:00',
      },
    ],
    [
      'flood',
      {
        ...BASE,
        kind: 'flood',
        key: 'k',
        office: '気象庁',
        river: '利根川',
        rivers: ['利根川'],
        area: '群馬県',
        category: '洪水注意報',
        categoryCode: '10',
        severity: 2,
        cancelled: false,
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026/11/28 07:00:00',
        title: '',
        headline: '',
        text: '',
        stations: [],
      },
    ],
    ['sediment', sediment()],
    [
      'tornado',
      {
        ...BASE,
        kind: 'tornado',
        key: 'k',
        office: '前橋地方気象台',
        areas: ['群馬県'],
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026/11/28 07:00:00',
        validUntil: '2026/11/28 08:00:00',
        headline: '竜巻注意情報',
        text: '注意してください',
        witnessed: false,
      },
    ],
    [
      'record-rain',
      {
        ...BASE,
        kind: 'record-rain',
        key: 'k',
        office: '前橋地方気象台',
        areas: ['群馬県'],
        station: '前橋',
        rainfallMm: 100,
        rainfallLabel: '100ミリ',
        rainfallType: '解析雨量',
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026/11/28 07:00:00',
        headline: '',
        text: '',
      },
    ],
    [
      'linear-rain',
      {
        ...BASE,
        kind: 'linear-rain',
        key: 'k',
        office: '気象庁',
        title: '線状降水帯に関する情報',
        areas: ['群馬県'],
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026/11/28 07:00:00',
        headline: '発生',
        text: '降り続いています',
      },
    ],
    [
      'volcano',
      {
        ...BASE,
        kind: 'volcano',
        key: 'k',
        volcanoName: '浅間山',
        category: '噴火警報',
        level: 2,
        levelName: '火口周辺規制',
        areas: ['嬬恋村'],
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026/11/28 07:00:00',
        title: '火口周辺警報',
        headline: '発表',
        text: '警戒してください',
      },
    ],
    ['river', river()],
    [
      'dam',
      {
        ...BASE,
        kind: 'dam',
        key: 'k',
        damCode: '1',
        name: '下久保ダム',
        riverName: '神流川',
        systemName: '利根川水系',
        storageLevel: 100,
        storageRate: 80,
        inflow: 10,
        outflow: 20,
        discharging: false,
        observedAt: '2026/11/28 07:00',
        time: '2026/11/28 07:10:00',
      },
    ],
    ['heat', heat()],
    [
      'evacuation',
      {
        ...BASE,
        kind: 'evacuation',
        key: 'k',
        prefCode: '10',
        prefName: '群馬県',
        cityCode: '102024',
        cityName: '高崎市',
        status: 'issued',
        maxLevel: 4,
        headline: '',
        announcedAt: '2026/11/28 07:00',
        time: '2026/11/28 07:00',
        districts: [],
        totalHouseholds: null,
        totalPeople: null,
        official: true,
        sourceUrl: 'https://example.com',
      },
    ],
    [
      'quake-advisory',
      {
        ...BASE,
        kind: 'quake-advisory',
        key: 'k',
        category: 'nankai-temporary',
        keyword: '巨大地震注意',
        office: '気象庁',
        title: '南海トラフ地震臨時情報',
        headline: '見出し',
        text: '本文',
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026-11-28T07:00:00+09:00',
      },
    ],
    [
      'weather-info',
      {
        ...BASE,
        kind: 'weather-info',
        key: 'k',
        office: '気象庁',
        title: '気象情報',
        category: '大雨',
        areas: ['群馬県'],
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026-11-28T07:00:00+09:00',
        headline: '見出し',
        text: '本文',
      },
    ],
    [
      'power-outage',
      {
        ...BASE,
        kind: 'power-outage',
        key: 'k',
        utilityId: 'tepco-pg',
        utilityName: '東京電力パワーグリッド',
        prefCode: '10',
        prefName: '群馬県',
        status: 'ongoing',
        municipalities: [],
        totalHouseholds: 100,
        totalHouseholdsLabel: '約100軒',
        reportedAt: '2026-11-28T07:00:00+09:00',
        time: '2026-11-28T07:00:00+09:00',
        sourceUrl: 'https://example.com',
        transition: 'occurred',
      },
    ],
    [
      'telecom-outage',
      {
        ...BASE,
        kind: 'telecom-outage',
        key: 'k',
        carrier: 'softbank',
        carrierName: 'ソフトバンク',
        status: 'down',
        areas: [{name: '東京都'}],
        startedAt: '2026-11-28T07:00:00+09:00',
        endedAt: null,
        detail: '概要',
        reportedAt: '2026-11-28T07:05:00+09:00',
        time: '2026-11-28T07:00:00+09:00',
        sourceUrl: 'https://example.com',
      },
    ],
    [
      'road-closure',
      {
        ...BASE,
        kind: 'road-closure',
        key: 'k',
        provider: 'mlit',
        administrator: '国土交通省',
        roadName: '国道17号',
        routeCode: null,
        direction: null,
        section: '高崎市～前橋市',
        sectionStart: '高崎市',
        sectionEnd: '前橋市',
        category: 'accident',
        causeText: '交通事故',
        status: 'active',
        startedAt: '2026-11-28T07:00:00+09:00',
        liftPlannedAt: null,
        announcedAt: null,
        prefecture: '群馬県',
        roadClass: 'national',
        winter: false,
        lengthKm: 2.5,
        note: null,
        title: '国道17号 高崎市～前橋市 通行止（交通事故）',
        time: '2026-11-28T07:00:00+09:00',
        sourceUrl: 'https://example.com',
      },
    ],
    [
      'lightning',
      {
        ...BASE,
        kind: 'lightning',
        key: 'lightning:10',
        prefCode: '10',
        prefName: '群馬県',
        maxLevel: 3,
        maxLevelName: 'やや激しい雷',
        municipalities: [
          {code: '10201', name: '前橋市', maxLevel: 3, meshCount: 12},
        ],
        meshCount: 12,
        levelCounts: {'3': 12},
        baseTime: '2026-11-28T07:00:00+09:00',
        validTime: '2026-11-28T07:00:00+09:00',
        forecast: false,
        released: false,
        time: '2026-11-28T07:00:00+09:00',
        sourceUrl: 'https://www.jma.go.jp/bosai/nowc/',
      },
    ],
    [
      'hazard-risk',
      {
        ...BASE,
        kind: 'hazard-risk',
        key: 'hazard-risk:43',
        prefCode: '43',
        prefName: '熊本県',
        maxLevel: 4,
        maxLevelName: '危険',
        hazards: [
          {
            hazard: 'land',
            hazardName: '土砂災害',
            maxLevel: 4,
            maxLevelName: '危険',
            meshCount: 25,
            levelCounts: {'4': 25},
            municipalities: [
              {code: '43208', name: '山鹿市', maxLevel: 4, meshCount: 25},
            ],
          },
        ],
        baseTime: '2026-11-28T07:00:00+09:00',
        validTime: '2026-11-28T07:00:00+09:00',
        released: false,
        time: '2026-11-28T07:00:00+09:00',
        sourceUrl: 'https://www.jma.go.jp/bosai/risk/',
      },
    ],
    [
      'fdma-report',
      {
        ...BASE,
        kind: 'fdma-report',
        key: 'fdma-report:20261128ooame',
        stem: '20261128ooame',
        title:
          '令和8年11月28日からの大雨による被害及び消防機関等の対応状況（第2報）',
        titleCore:
          '令和8年11月28日からの大雨による被害及び消防機関等の対応状況',
        reportNo: 2,
        publishedAt: '2026-11-28T07:00:00+09:00',
        issuer: '消防庁応急対策室',
        areas: ['群馬県'],
        damage: {
          prefectures: [
            {
              name: '群馬県',
              deaths: 0,
              deathsRelated: null,
              missing: 0,
              injuredSerious: 0,
              injuredMinor: 1,
              injuredTotal: 1,
              humanTotal: 1,
              housesDestroyed: 0,
              housesHalfDestroyed: 0,
              housesFloodAbove: 2,
              housesFloodBelow: 5,
              housesPartial: 0,
              housesTotal: 7,
            },
          ],
          total: {
            name: '合計',
            deaths: 0,
            deathsRelated: null,
            missing: 0,
            injuredSerious: 0,
            injuredMinor: 1,
            injuredTotal: 1,
            humanTotal: 1,
            housesDestroyed: 0,
            housesHalfDestroyed: 0,
            housesFloodAbove: 2,
            housesFloodBelow: 5,
            housesPartial: 0,
            housesTotal: 7,
          },
        },
        evacuation: {note: null, prefectures: [], total: null},
        hq: [],
        time: '2026-11-28T07:00:00+09:00',
        sourceUrl:
          'https://www.fdma.go.jp/disaster/info/items/20261128ooame2.pdf',
      },
    ],
    [
      'marine-warning',
      {
        ...BASE,
        kind: 'marine-warning',
        key: 'k',
        category: 'local',
        office: '長崎地方気象台',
        title: '長崎海上気象',
        areas: ['長崎西海上'],
        warnings: [{name: '海上風警報', code: '20', areas: ['長崎西海上']}],
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026-11-28T07:00:00+09:00',
        validUntil: null,
        headline: '海上風警報（長崎西海上）',
        text: '',
      },
    ],
    [
      'marine-forecast',
      {
        ...BASE,
        kind: 'marine-forecast',
        key: 'k',
        office: '長崎地方気象台',
        title: '長崎海上気象',
        areas: ['長崎西海上'],
        warnings: [],
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026-11-28T07:00:00+09:00',
        targetDateTime: null,
        validUntil: null,
        headline: '長崎海上気象',
        text: '',
      },
    ],
    [
      'outlook',
      {
        ...BASE,
        kind: 'outlook',
        key: 'k',
        category: 'seasonal',
        office: '気象庁本庁',
        title: '全般1か月予報',
        areas: ['全国'],
        reportDatetime: '2026-11-28T07:00:00+09:00',
        time: '2026-11-28T07:00:00+09:00',
        targetDateTime: '2026-11-30T00:00:00+09:00',
        validUntil: null,
        headline: '期間の前半は、気温がかなり高くなる見込みです。',
        text: '平均気温は、高い確率70％です。',
      },
    ],
    [
      'tide',
      {
        ...BASE,
        kind: 'tide',
        key: 'tide:102331',
        stationCode: '102331',
        stationName: '函館',
        operatorType: 'jma',
        operatorName: '気象庁',
        address: '北海道 函館市 海岸町',
        lat: 41.78167,
        lon: 140.72472,
        cityCode: '0120200',
        cityName: '函館市',
        warningAreaCode: '01701200',
        standardLevel4Cm: 130,
        standardLevel5Cm: 180,
        standardState: 'above-level4',
        observedAt: '2026-11-28T07:00:00+09:00',
        levelCm: 145,
        astroCm: 83,
        departureCm: 62,
        maxLevelCm: 145,
        maxDepartureCm: 62,
        time: '2026-11-28T07:00:00+09:00',
        sourceUrl:
          'https://www.jma.go.jp/bosai/tidelevel/data/tide/tide_obs_20261128_102331.json',
      },
    ],
    [
      'traffic-anomaly',
      {
        ...BASE,
        kind: 'traffic-anomaly',
        key: 'traffic-anomaly:3310920:up:202612031325',
        pointId: '3310920',
        direction: 'up',
        roadName: null,
        municipality: null,
        lat: 35.74888073,
        lon: 139.6969986,
        layer: 'counter',
        roadType: '3',
        observedVolume: 16,
        typicalVolume: 77.5,
        ratio: 0.206,
        baselineSamples: 25,
        baselineDays: 3,
        streakStartAt: '2026-12-03T13:25:00+09:00',
        streakSlots: 3,
        observedAt: '2026-12-03T13:35:00+09:00',
        released: false,
        time: '2026-12-03T13:35:00+09:00',
        sourceUrl: 'https://api.jartic-open-traffic.org/geoserver',
      },
    ],
  ];
  assert.equal(kinds.length, 28);
  for (const [kind, event] of kinds) {
    const embed = buildNotificationEmbed(event as never).toJSON();
    assert.ok(embed.title, `${kind} の Embed にタイトルがある`);
  }
});

function quake(over: Partial<QuakeEvent> = {}): QuakeEvent {
  return {
    ...BASE,
    kind: 'quake',
    key: 'q',
    telegramId: 't',
    time: '2026/11/27 10:00:00',
    announcedTime: '2026/11/27 10:02:00',
    originTime: null,
    hypocenter: '群馬県南部',
    magnitude: 4.0,
    depthKm: 40,
    maxScale: 40,
    tsunamiKind: 'None',
    tsunamiText: null,
    foreign: false,
    issueType: 'ScalePromptReport',
    issueCorrect: '',
    lat: 36.3,
    lon: 139.0,
    topPoint: null,
    topPointIsArea: false,
    prefScales: [],
    points: [],
    ...over,
  } as QuakeEvent;
}

test('集計: 件数・最大震度・震度別件数を数える', () => {
  const stats = aggregateQuakes([
    quake({key: 'a', maxScale: 30, magnitude: 3.5}),
    quake({
      key: 'b',
      maxScale: 50,
      magnitude: 5.8,
      time: '2026/11/27 12:00:00',
    }),
    quake({
      key: 'c',
      maxScale: 50,
      magnitude: 6.2,
      time: '2026/11/27 09:00:00',
    }),
  ]);
  assert.equal(stats.count, 3);
  assert.equal(stats.maxEvent?.key, 'b');
  assert.equal(stats.strongCount, 2);
  assert.equal(stats.bigMagnitudeCount, 2);
  assert.equal(stats.latest?.key, 'b');
  assert.equal(scaleCountsLine(stats), '震度5+: 2件 / 震度3: 1件');
});

test('日付: JST の今日と前日を求める', () => {
  const d = new Date('2026-11-27T22:31:00.000Z'); // 🕐 JST では 2026/11/28 07:31
  assert.equal(jstDateString(d), '2026/11/28');
  assert.equal(yesterdayJstString(d), '2026/11/27');
});

test('サマリー: 前日分だけを抽出し、Embed に最大震度が入る', () => {
  const events = [
    quake({key: 'a', time: '2026/11/27 10:00:00', maxScale: 50}),
    quake({key: 'b', time: '2026/11/28 07:00:00', maxScale: 30}),
    quake({key: 'c', time: '2026/11/26 23:00:00', maxScale: 30}),
  ];
  const picked = filterYesterdayQuakes(events, '2026/11/27');
  assert.deepEqual(
    picked.map(e => e.key),
    ['a'],
  );
  const embed = buildDailySummaryEmbed(picked, '2026/11/27').toJSON();
  assert.equal(embed.title, '昨日の地震まとめ（11月27日）');
  const maxField = (embed.fields ?? []).find(f => f.name === '最大震度の地震');
  assert.ok(maxField?.value.includes('最大震度 5+'));
});

test('splitRemotePoints: 沖縄のみは分割せず、本土と混在すると別枠に分ける', () => {
  const onlyRemote = splitRemotePoints([
    {lat: 26.2, lon: 127.7},
    {lat: 24.8, lon: 125.3},
  ]);
  assert.equal(onlyRemote.main.length, 0);
  assert.equal(onlyRemote.southwest.length, 2);
  const mixed = splitRemotePoints([
    {lat: 36.3, lon: 139.0},
    {lat: 26.2, lon: 127.7},
    {lat: 30.4, lon: 140.3},
  ]);
  assert.equal(mixed.main.length, 1);
  assert.equal(mixed.southwest.length, 1);
  assert.equal(mixed.ogasawara.length, 1);
});

// 📐 ヘッダーバックパネル: 幅はタイトル行と発行時刻の
// 広い方に左右 12px の余白を足したもの。位置と高さは固定
test('headerPanelRect: タイトル行が広い場合はタイトル行に幅を合わせる', () => {
  assert.deepEqual(headerPanelRect(500, 120), {x: 12, y: 10, w: 524, h: 74});
});

test('headerPanelRect: 発行時刻が広い場合は発行時刻に幅を合わせる', () => {
  assert.deepEqual(headerPanelRect(300, 480), {x: 12, y: 10, w: 504, h: 74});
});

test('computeMapView: 全点がマージン内に収まるビューを返す', () => {
  const coords = [
    {lat: 36.3, lon: 139.0},
    {lat: 36.6, lon: 139.3},
    {lat: 36.0, lon: 138.8},
  ];
  const view = computeMapView(coords, 960, 720);
  assert.ok(view.zoom >= 5 && view.zoom <= 9);
  for (const c of coords) {
    const x = ((c.lon + 180) / 360) * 256 * 2 ** view.zoom - view.left;
    const rad = (c.lat * Math.PI) / 180;
    const y =
      ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
        256 *
        2 ** view.zoom -
      view.top;
    assert.ok(x >= 64 && x <= 960 - 64, `x=${x}`);
    assert.ok(y >= 64 && y <= 720 - 64, `y=${y}`);
  }
});

// 🗾 2026-11-29 18:10 紀伊水道 M3.4 の実イベント。
// 都道府県代表点 2 点＋震源で、マージン 22px では震源が下端 29px、
// 和歌山県代表点が下端 25px まで寄り、ラベルとクレジットが重なる。
test('computeMapView: 紀伊水道の実イベントで全点が端から 64px 以上内側に収まる', () => {
  const coords = [
    {lat: 33.89167, lon: 135.15667}, // 和歌山県代表点（御坊市薗）
    {lat: 34.26667, lon: 134.2}, // 香川県代表点（さぬき市寒川町）
    {lat: 33.9, lon: 135.0}, // 震源（紀伊水道）
  ];
  const view = computeMapView(coords, 1024, 720);
  for (const c of coords) {
    const p = projectInView(view, c.lat, c.lon);
    assert.ok(p.x >= 64 && p.x <= 1024 - 64, `x=${p.x}`);
    assert.ok(p.y >= 64 && p.y <= 720 - 64, `y=${p.y}`);
  }
});

// 🏷️ ラベル配置: 狭い範囲にマーカーが密集しても、空きを求めて
// 112/152px 先までラベルを逃がしたり引き出し線を引いたりせず、
// 72px 以内で重なり最小の候補に置き、全ラベルを配置する。
test('planPointLabels: 混雑しても全ラベルがマーカーから 90px 以内に配置される', () => {
  const ctx = createCanvas(8, 8).getContext('2d');
  const jobs = [];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    jobs.push({
      x: 240 + Math.cos(ang) * 24,
      y: 180 + Math.sin(ang) * 24,
      r: 13,
      text: `観測点ラベル${i}番`,
    });
  }
  const placed = planPointLabels(ctx, jobs, 480, 360, []);
  assert.equal(placed.length, jobs.length);
  for (let i = 0; i < placed.length; i++) {
    const rect = placed[i].rect;
    const d = Math.hypot(
      rect.x + rect.w / 2 - jobs[i].x,
      rect.y + rect.h / 2 - jobs[i].y,
    );
    assert.ok(d <= 90, `${placed[i].text}: ${d}px`);
    assert.equal('leader' in placed[i], false);
  }
});

// 📍 群馬県の観測点フィクスチャ（方角分割に十分な点数を用意）
const GUNMA_STATIONS = [
  {addr: '前橋市大手町', lat: 36.39, lon: 139.06},
  {addr: '前橋市堀越町', lat: 36.42, lon: 139.1},
  {addr: '高崎市高松町', lat: 36.32, lon: 139.0},
  {addr: '桐生市元宿町', lat: 36.41, lon: 139.33},
  {addr: '沼田市下久屋町', lat: 36.63, lon: 139.18},
  {addr: '藤岡市中栗須', lat: 36.26, lon: 139.07},
  {addr: '渋川市北橘町', lat: 36.55, lon: 139.03},
  {addr: '富岡市七日市', lat: 36.26, lon: 138.89},
];
const GUNMA_PREFS: Record<string, string> = Object.fromEntries(
  GUNMA_STATIONS.map(s => [s.addr, '群馬県']),
);

test('EEW 地域座標: 方角だけの地域は県内観測点の部分集合から代表点を採る', () => {
  const index = buildPrefStationIndex(GUNMA_STATIONS, GUNMA_PREFS);
  const coord = resolveEewAreaCoord(index, '群馬県', '群馬県南部');
  assert.ok(coord);
  // 📌 南部 = 緯度中央値（36.40）未満の4点が候補群。代表点は
  // 重心（36.3075, 139.005）に最も近い観測点 = 高崎市高松町
  // （重心そのものは採らない: 沿岸・島嶼では海上に落ちるため）
  assert.ok(Math.abs(coord.lat - 36.32) < 0.001, `lat=${coord.lat}`);
  assert.ok(Math.abs(coord.lon - 139.0) < 0.001, `lon=${coord.lon}`);
});

test('EEW 地域座標: resolveEewAreaPoints は同名を最大震度にまとめ、未解決を分ける', () => {
  const index = buildPrefStationIndex(GUNMA_STATIONS, GUNMA_PREFS);
  const eew = {
    areaScales: [
      {pref: '群馬県', name: '群馬県南部', scale: 45, scaleTo: null},
      {pref: '群馬県', name: '群馬県南部', scale: 50, scaleTo: null},
      {pref: '群馬県', name: '群馬県北部', scale: 40, scaleTo: 99},
      {pref: '群馬県', name: '群馬県未知の地域', scale: 30, scaleTo: null},
    ],
  } as Pick<EewEvent, 'areaScales'>;
  const {points, unresolved} = resolveEewAreaPoints(index, eew);
  assert.equal(points.length, 2);
  assert.equal(points[0].name, '群馬県南部');
  assert.equal(points[0].scale, 50);
  assert.equal(points[1].openEnded, true);
  assert.deepEqual(unresolved, ['群馬県未知の地域']);
});

// 📍 熊本県の観測点フィクスチャ（天草・芦北のキーワード照合用）
const KUMAMOTO_STATIONS = [
  {addr: '天草市本渡町', lat: 32.46, lon: 130.19},
  {addr: '天草市牛深町', lat: 32.19, lon: 130.03},
  {addr: '上天草市大矢野町', lat: 32.59, lon: 130.43},
  {addr: '芦北町芦北', lat: 32.3, lon: 130.49},
  {addr: '水俣市初野', lat: 32.21, lon: 130.41},
  {addr: '熊本市中央区', lat: 32.8, lon: 130.71},
];
const KUMAMOTO_PREFS: Record<string, string> = Object.fromEntries(
  KUMAMOTO_STATIONS.map(s => [s.addr, '熊本県']),
);

// 📍 2026-11-29 17:51 熊本県天草・芦北地方 M3.0 の再現（予報級で areaScales が空）
function eewForecast(over: Partial<EewEvent> = {}): EewEvent {
  return {
    ...BASE,
    kind: 'eew',
    key: 'eew-1',
    baseKey: 'eew-1',
    time: '2026/11/29 17:51:14',
    originTime: '2026/11/29 17:51:00',
    cancel: false,
    isWarn: false,
    isFinal: false,
    serial: 1,
    eventId: null,
    isAssumption: false,
    hypocenter: '熊本県天草・芦北地方',
    estScale: 30,
    estMagnitude: 3.0,
    prefs: [],
    lat: 32.3,
    lon: 130.5,
    depthKm: 10,
    areaArrivals: [],
    areaScales: [],
    ...over,
  } as EewEvent;
}

test('EEW 地図の点: areaScales が空なら震源地域を推定最大震度で1点だけ補う', () => {
  const index = buildPrefStationIndex(KUMAMOTO_STATIONS, KUMAMOTO_PREFS);
  const e = eewForecast();
  const points = eewMapPoints(index, e);
  assert.equal(points.length, 1);
  assert.equal(points[0].name, '熊本県天草・芦北地方');
  assert.equal(points[0].pref, '熊本県');
  assert.equal(points[0].scale, 30);
  assert.equal(points[0].scaleTo, null);
  assert.equal(points[0].openEnded, false);
  // 📌 天草・芦北にキーワード照合した4観測点の重心
  // （32.385, 130.285）は八代海の海上に出るため、代表点は重心に
  // 最も近い観測点 = 天草市本渡町（32.46, 130.19）を採る
  assert.ok(Math.abs(points[0].lat - 32.46) < 0.001, `lat=${points[0].lat}`);
  assert.ok(Math.abs(points[0].lon - 130.19) < 0.001, `lon=${points[0].lon}`);
  // 📌 件数表記は areaScales 由来のまま（補完しても地域数を主張しない）
  assert.equal(eewAreaCount(e), null);
});

test('EEW 地図の点: areaScales が解決できれば補完せず、全滅なら補完する', () => {
  const index = buildPrefStationIndex(KUMAMOTO_STATIONS, KUMAMOTO_PREFS);
  const withAreas = eewForecast({
    areaScales: [
      {pref: '熊本県', name: '熊本県天草・芦北', scale: 25, scaleTo: null},
    ],
  });
  const points = eewMapPoints(index, withAreas);
  assert.equal(points.length, 1);
  assert.equal(points[0].name, '熊本県天草・芦北');
  assert.equal(points[0].scale, 25);
  const allUnresolved = eewForecast({
    areaScales: [
      {pref: '熊本県', name: '熊本県未知の地域', scale: 30, scaleTo: null},
    ],
  });
  const fallback = eewMapPoints(index, allUnresolved);
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].name, '熊本県天草・芦北地方');
  assert.equal(fallback[0].scale, 30);
});

test('EEW 地図の点: 震源地が解決できない・取消・震度不明では補完しない', () => {
  const index = buildPrefStationIndex(KUMAMOTO_STATIONS, KUMAMOTO_PREFS);
  assert.deepEqual(
    eewMapPoints(index, eewForecast({hypocenter: '紀伊水道'})),
    [],
  );
  assert.deepEqual(eewMapPoints(index, eewForecast({cancel: true})), []);
  assert.deepEqual(eewMapPoints(index, eewForecast({estScale: -1})), []);
  assert.equal(
    resolveEewHypocenterPoint(index, {hypocenter: '', estScale: 30}),
    null,
  );
});

const TSUNAMI_ZONES = {
  岩手県沿岸: {code: 1, lat: 39.0, lon: 141.9, stations: 5},
  宮城県沿岸: {code: 2, lat: 38.3, lon: 141.0, stations: 6},
};

function tsunami(over: Partial<TsunamiEvent> = {}): TsunamiEvent {
  return {
    ...BASE,
    kind: 'tsunami',
    key: 'ts',
    time: '2026/11/28 07:35:00',
    cancelled: false,
    grade: 'Warning',
    areas: [
      {
        name: '岩手県',
        grade: 'Warning',
        maxHeightLabel: '3m',
        maxHeightValue: 3,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
      {
        name: '存在しない県沿岸',
        grade: 'Watch',
        maxHeightLabel: '1m',
        maxHeightValue: 1,
        arrivalLabel: null,
        firstHeightCondition: null,
      },
    ],
    ...over,
  } as TsunamiEvent;
}

test('津波予報区: 沿岸の表記ゆれを吸収し、未解決を分ける', () => {
  const {points, unresolved} = resolveTsunamiAreaPoints(
    TSUNAMI_ZONES,
    tsunami(),
  );
  assert.equal(points.length, 1);
  assert.equal(points[0].name, '岩手県');
  assert.equal(points[0].lat, 39.0);
  assert.deepEqual(unresolved, ['存在しない県沿岸']);
});

test('震度図の点解決: 座標を引けない点は数えて外す', () => {
  const index = buildStationCoordIndex(GUNMA_STATIONS);
  const e = quake({
    prefScales: [{pref: '群馬県', scale: 50}],
    points: [
      {name: '前橋市大手町', pref: '群馬県', scale: 50},
      {name: '未知の観測点', pref: '群馬県', scale: 40},
    ] as QuakeEvent['points'],
  });
  const {points, unresolved} = quakeMapPoints(e, index);
  assert.equal(points.length, 1);
  assert.equal(points[0].name, '群馬県');
  assert.equal(unresolved, 1);
});

test('quakePanelItems: 解決できない観測点があると震源地に未表示注記が付く', () => {
  const hypo = quakePanelItems(quake(), 2).find(i => i.label === '震源地');
  assert.ok(hypo?.note?.includes('2地点は位置を特定できず表示していません'));
  const clean = quakePanelItems(quake(), 0).find(i => i.label === '震源地');
  assert.ok(!(clean?.note ?? '').includes('特定できず'));
});

test('eewPanelItems: 未解決地域の注記と震源フォールバックの扱い', () => {
  const e = {
    ...BASE,
    kind: 'eew',
    key: 'k',
    baseKey: 'k',
    time: '2026/11/28 07:00:10',
    originTime: '2026/11/28 07:00:00',
    cancel: false,
    isWarn: true,
    isFinal: false,
    serial: 1,
    eventId: null,
    isAssumption: false,
    hypocenter: '群馬県南部',
    estScale: 50,
    estMagnitude: 5.4,
    prefs: ['群馬県'],
    lat: 36.3,
    lon: 139.0,
    depthKm: 40,
    areaArrivals: [],
    areaScales: [
      {pref: '群馬県', name: '群馬県南部', scale: 50, scaleTo: null},
    ],
  } as EewEvent;
  // 📌 件数は全地域基準のまま、描かれていない分を注記で示す
  const areas = eewPanelItems(e, '3地域', {unresolvedCount: 1}).find(
    i => i.label === '対象地域',
  );
  assert.equal(areas?.values[0], '3地域');
  assert.ok(areas?.note?.includes('第1報'));
  assert.ok(areas?.note?.includes('1件は位置を特定できず表示していません'));
  // 📌 件数がありフォールバック点も描かれる場合は件数外と明記
  const both = eewPanelItems(e, '2地域', {fallbackName: '群馬県南部'}).find(
    i => i.label === '対象地域',
  );
  assert.ok(both?.note?.includes('件数に含みません'));
  // 📌 対象地域データが無くフォールバック点だけの場合は地域名で出す
  const fb = eewPanelItems(e, null, {fallbackName: '群馬県南部'}).find(
    i => i.label === '対象地域',
  );
  assert.equal(fb?.values[0], '群馬県南部');
  assert.ok(fb?.note?.includes('震源地域の推定表示'));
});

test('パネル項目: 地震・EEW・津波の構成が仕様どおりの並びになる', () => {
  assert.deepEqual(
    quakePanelItems(quake({tsunamiKind: 'None'})).map(i => i.label),
    ['最大震度', '規模', '発生時刻', '震源地', '津波'],
  );
  const eewEvent = {
    ...BASE,
    kind: 'eew',
    key: 'k',
    baseKey: 'k',
    time: '2026/11/28 07:00:10',
    originTime: '2026/11/28 07:00:00',
    cancel: false,
    isWarn: true,
    isFinal: false,
    serial: 1,
    eventId: null,
    isAssumption: false,
    hypocenter: '群馬県南部',
    estScale: 50,
    estMagnitude: 5.4,
    prefs: ['群馬県'],
    lat: 36.3,
    lon: 139.0,
    depthKm: 40,
    areaArrivals: [],
    areaScales: [
      {pref: '群馬県', name: '群馬県南部', scale: 50, scaleTo: null},
    ],
  } as EewEvent;
  assert.deepEqual(
    eewPanelItems(eewEvent, '1地域').map(i => i.label),
    ['推定最大震度', '推定規模', '発生時刻', '震源地', '対象地域'],
  );
  // 📌 津波は予想高さのゲージも並ぶ（組み立て側の収まり保証
  // （fitPanelYs）で収まるため残る）
  assert.deepEqual(
    tsunamiPanelItems(tsunami(), {plottedCount: 1}).map(i => i.label),
    ['区分', '発表時刻', '対象予報区', '予想される高さ', '予想高さ'],
  );
});

test('パネル配置: 代表項目セットで最終項目が概観図に重ならず、項目同士も重ならない', () => {
  const check = (items: ReportPanelItem[]) => {
    const layout = panelLayout(items);
    assert.equal(layout.ys[0], 24);
    // 📌 項目同士の重なりと最終項目の下端は、組み立て側の調整
    // （fitPanelYs）を通した配置で見る。生の配置は項目の素の
    // 寸法を固定するもので、概観図までの収まりは調整側が保証
    // する
    const ys = fitPanelYs(items);
    for (let i = 0; i + 1 < items.length; i++) {
      assert.ok(
        ys[i] + panelItemContentBottom(items[i]) <= ys[i + 1],
        `${items[i].label} が次の項目に重なる`,
      );
    }
    assert.ok(
      fittedPanelBottom(items) <= OVERVIEW_Y,
      `bottom=${fittedPanelBottom(items)}`,
    );
    assert.deepEqual(panelYsFor(items), layout.ys);
    return layout;
  };
  // 📌 地震: 津波項目つきの5項目と、無しの4項目
  check(quakePanelItems(quake({tsunamiKind: 'None'})));
  check(quakePanelItems(quake({tsunamiKind: ''})));
  // 📌 EEW: 対象地域なしの4項目
  check(eewPanelItems(eewForecast(), null));
  // 📌 津波: 予報区の注記と高さ項目つきの4項目
  check(tsunamiPanelItems(tsunami(), {plottedCount: 1}));
});

test('パネル配置: EEW の項目が多い場合でも第N報の注記が概観図に隠れない（2026-11-27 能登の再現）', () => {
  // 📌 固定配置では対象地域が y=380 始まりで、第7報の注記の
  // ベースラインが概観図の上端（452）と一致し、文字の下部が
  // 後から描かれる概観図に塗り潰されてしまう
  const eewEvent = {
    ...BASE,
    kind: 'eew',
    key: 'k',
    baseKey: 'k',
    time: '2026/11/27 00:11:44',
    originTime: '2026/11/27 00:11:00',
    cancel: false,
    isWarn: false,
    isFinal: true,
    serial: 7,
    eventId: null,
    isAssumption: false,
    hypocenter: '石川県能登地方',
    estScale: 40,
    estMagnitude: 4.1,
    prefs: ['石川県'],
    lat: 37.5,
    lon: 137.3,
    depthKm: 10,
    areaArrivals: [],
    areaScales: [
      {pref: '石川県', name: '石川県能登', scale: 40, scaleTo: null},
    ],
  } as EewEvent;
  const items = eewPanelItems(eewEvent, eewAreaCount(eewEvent));
  assert.equal(items.length, 5);
  assert.equal(items[3].note, '深さ 約10km');
  assert.equal(items[4].note, '第7報');
  const layout = panelLayout(items);
  assert.deepEqual(layout.ys, [24, 132, 192, 274, 366]);
  assert.equal(layout.bottom, 439);
  assert.ok(layout.bottom <= OVERVIEW_Y - 12);
});

test('legendTopFor: 差し込み図がある場合はその上へ逃がす', () => {
  assert.equal(legendTopFor(0), MAP_H - 40);
  // 📌 凡例の下端が、差し込み図の上端から INSET_MARGIN だけ手前に来る
  const insetTop1 = MAP_H - INSET_MARGIN - INSET_H;
  assert.equal(legendTopFor(1) + 26 + INSET_MARGIN, insetTop1);
  const insetTop2 = insetTop1 - INSET_MARGIN - INSET_H;
  assert.equal(legendTopFor(2) + 26 + INSET_MARGIN, insetTop2);
});

test('EEW レポート図: 差し込み図と凡例が同時でも PNG が生成できる', async () => {
  const stations = [
    ...KUMAMOTO_STATIONS,
    {addr: '宮古島市平良', lat: 24.8, lon: 125.3},
  ];
  const prefs: Record<string, string> = {
    ...KUMAMOTO_PREFS,
    宮古島市平良: '沖縄県',
  };
  const index = buildPrefStationIndex(stations, prefs);
  const e = eewForecast({
    areaScales: [
      {pref: '熊本県', name: '熊本県天草・芦北', scale: 30, scaleTo: 99},
      {pref: '沖縄県', name: '宮古島・八重山地方', scale: 20, scaleTo: null},
    ],
  });
  // 📌 本土（熊本）と南西諸島（宮古島）の両方に点があり、かつ
  // 程度以上（凡例つき）の地域がある = 差し込み図と凡例が同時に出る
  const points = eewMapPoints(index, e);
  assert.equal(points.length, 2);
  const png = await buildEewMapPng(e, index);
  assert.ok(png);
  assert.equal(png[0], 0x89);
});

test('震度レポート図: PNG が生成できる', async () => {
  const index = buildStationCoordIndex(GUNMA_STATIONS);
  const e = quake({
    prefScales: [{pref: '群馬県', scale: 50}],
    points: GUNMA_STATIONS.map(s => ({
      name: s.addr,
      pref: '群馬県',
      scale: 50,
    })) as QuakeEvent['points'],
  });
  const png = await buildQuakeMapPng(e, index);
  assert.ok(png);
  assert.equal(png[0], 0x89);
  assert.equal(png[1], 0x50); // 📌 'P'
  assert.equal(png[2], 0x4e); // 📌 'N'
  assert.equal(png[3], 0x47); // 📌 'G'
});

// 🗺️ 区域ポリゴンの合成フィクスチャ（[経度, 緯度] の矩形リング）
function squareRegion(
  lon0: number,
  lat0: number,
  lon1: number,
  lat1: number,
): [number, number][][][] {
  return [
    [
      [
        [lon0, lat0],
        [lon1, lat0],
        [lon1, lat1],
        [lon0, lat1],
        [lon0, lat0],
      ],
    ],
  ];
}

test('区域の点内判定: 内側・外側・穴の中を区別できる', () => {
  const ring: [number, number][] = [
    [130, 30],
    [131, 30],
    [131, 31],
    [130, 31],
    [130, 30],
  ];
  assert.equal(pointInRing(130.5, 30.5, ring), true);
  assert.equal(pointInRing(132, 30.5, ring), false);
  assert.equal(pointInRing(130.5, 32, ring), false);
  // 📌 穴つきポリゴン: 穴の中は外側、穴と外周の間は内側
  const withHole: [number, number][][][] = [
    [
      [
        [130, 30],
        [132, 30],
        [132, 32],
        [130, 32],
        [130, 30],
      ],
      [
        [130.5, 30.5],
        [131.5, 30.5],
        [131.5, 31.5],
        [130.5, 31.5],
        [130.5, 30.5],
      ],
    ],
  ];
  assert.equal(pointInPolygon(131, 31, withHole), false);
  assert.equal(pointInPolygon(130.25, 31, withHole), true);
  assert.equal(pointInPolygon(133, 31, withHole), false);
  // 📌 複数ポリゴン: どちらかの内側なら内側
  const two: [number, number][][][] = [
    ...squareRegion(130, 30, 131, 31),
    ...squareRegion(135, 35, 136, 36),
  ];
  assert.equal(pointInPolygon(135.5, 35.5, two), true);
  assert.equal(pointInPolygon(133, 33, two), false);
});

test('区域塗りの色: 輪郭用の暗色化と塗りの不透明度を固定する', () => {
  // 📌 黒は暗くしても黒のまま、白は係数どおりのグレーになる
  assert.equal(darkenColor('#000000', REGION_STROKE_DARKEN), '#000000');
  assert.equal(darkenColor('#ffffff', REGION_STROKE_DARKEN), '#9e9e9e');
  // 📌 実際の震度色（震度2の青）も成分ごとに暗くなる
  assert.equal(darkenColor('#1e88e5', REGION_STROKE_DARKEN), '#13548e');
  // 📌 係数は [0, 1] にクランプされる（1超は同色、負は黒）
  assert.equal(darkenColor('#ffffff', 2), '#ffffff');
  assert.equal(darkenColor('#ffffff', -1), '#000000');
  // 📌 3桁表記も展開して扱う
  assert.equal(darkenColor('#fff', REGION_STROKE_DARKEN), '#9e9e9e');
  // 📌 塗りの不透明度は確定値 0.65（サンプル比較で濃いめを選定）
  assert.equal(REGION_FILL_ALPHA, 0.65);
});

test('地震の区域塗り: 区域ごとに全観測点の最大震度を選ぶ', () => {
  const index = buildStationCoordIndex(GUNMA_STATIONS);
  // 📌 群馬県南西部を覆う矩形（富岡・藤岡・高崎・前橋の一部が入る）
  const regions: RegionPolygons = {
    テスト地域A: {
      code: 1,
      pref: '群馬県',
      polygons: squareRegion(138.8, 36.2, 139.15, 36.45),
    },
    テスト地域B: {
      code: 2,
      pref: '群馬県',
      polygons: squareRegion(140.0, 37.0, 141.0, 38.0),
    },
  };
  const e = quake({
    points: [
      {name: '前橋市大手町', pref: '群馬県', scale: 30},
      {name: '高崎市高松町', pref: '群馬県', scale: 50},
      {name: '富岡市七日市', pref: '群馬県', scale: 40},
      {name: '桐生市元宿町', pref: '群馬県', scale: 45},
      {name: '未知の観測点', pref: '群馬県', scale: 70},
    ] as QuakeEvent['points'],
  });
  const scales = quakeRegionScales(e, index, regions);
  // 📌 A には前橋(30)・高崎(50)・富岡(40)が入り最大は 50。桐生は A の外、
  // 未知の観測点は座標を引けないため数えない。B には何も入らない
  assert.deepEqual([...scales.entries()], [['テスト地域A', 50]]);
});

test('EEW の区域塗り: areaScales の名前で引き、フォールバックは震源地名から引く', () => {
  const index = buildPrefStationIndex(KUMAMOTO_STATIONS, KUMAMOTO_PREFS);
  const regions: RegionPolygons = {
    '熊本県天草・芦北': {
      code: 1,
      pref: '熊本県',
      polygons: squareRegion(130.0, 32.0, 130.6, 32.7),
    },
  };
  // 📌 通常: areaScales の地域名がそのまま区域キーになる
  const withAreas = eewForecast({
    areaScales: [
      {pref: '熊本県', name: '熊本県天草・芦北', scale: 25, scaleTo: null},
    ],
  });
  const scales1 = eewRegionScales(
    withAreas,
    eewMapPoints(index, withAreas),
    regions,
  );
  assert.deepEqual([...scales1.entries()], [['熊本県天草・芦北', 25]]);
  // 📌 フォールバック: 点の表示名は「熊本県天草・芦北地方」で、末尾の
  // 「地方」を落とした形が区域キーに一致し、推定最大震度で塗る
  const fallbackEvent = eewForecast();
  const scales2 = eewRegionScales(
    fallbackEvent,
    eewMapPoints(index, fallbackEvent),
    regions,
  );
  assert.deepEqual([...scales2.entries()], [['熊本県天草・芦北', 30]]);
  // 📌 区域キーが無ければ何も塗らない
  const scales3 = eewRegionScales(
    fallbackEvent,
    eewMapPoints(index, fallbackEvent),
    {},
  );
  assert.equal(scales3.size, 0);
});

test('区域塗りつきレポート図: 地震・EEW とも PNG が生成できる', async () => {
  const coordIndex = buildStationCoordIndex(GUNMA_STATIONS);
  const q = quake({
    prefScales: [{pref: '群馬県', scale: 50}],
    points: GUNMA_STATIONS.map(s => ({
      name: s.addr,
      pref: '群馬県',
      scale: 50,
    })) as QuakeEvent['points'],
  });
  const qRegions: RegionPolygons = {
    テスト地域A: {
      code: 1,
      pref: '群馬県',
      polygons: squareRegion(138.8, 36.2, 139.15, 36.45),
    },
  };
  const qPng = await buildQuakeMapPng(q, coordIndex, {}, qRegions);
  assert.ok(qPng);
  assert.equal(qPng[0], 0x89);
  // 📌 区域を渡さない通常の呼び出しも変わらず生成できる
  const qPngPlain = await buildQuakeMapPng(q, coordIndex);
  assert.ok(qPngPlain);

  const prefIndex = buildPrefStationIndex(KUMAMOTO_STATIONS, KUMAMOTO_PREFS);
  const eRegions: RegionPolygons = {
    '熊本県天草・芦北': {
      code: 1,
      pref: '熊本県',
      polygons: squareRegion(130.0, 32.0, 130.6, 32.7),
    },
  };
  const ePng = await buildEewMapPng(eewForecast(), prefIndex, {}, eRegions);
  assert.ok(ePng);
  assert.equal(ePng[0], 0x89);
});

test('津波レポート図: PNG が生成でき、解除では null', async () => {
  const png = await buildTsunamiMapPng(tsunami(), TSUNAMI_ZONES, null);
  assert.ok(png);
  assert.equal(png[0], 0x89);
  assert.equal(
    await buildTsunamiMapPng(tsunami({cancelled: true}), TSUNAMI_ZONES, null),
    null,
  );
});

test('MasterCache: 取得結果をキャッシュし、失敗は次回再試行する', async () => {
  let calls = 0;
  const fakeClient = {
    getMaster: async (name: string) => {
      calls++;
      if (calls === 1) throw new Error('一時的な失敗');
      return {name, calls};
    },
  } as unknown as AtlasClient;
  const cache = new MasterCache(fakeClient);
  assert.equal(await cache.get('stations'), null);
  const first = await cache.get('stations');
  assert.deepEqual(first, {name: 'stations', calls: 2});
  const second = await cache.get('stations');
  assert.deepEqual(second, {name: 'stations', calls: 2});
  assert.equal(calls, 2);
  assert.equal(cache.has('stations'), true);
});

test('uptimeLabel: 日・時間・分を出し分ける', () => {
  assert.equal(uptimeLabel(0, 90_000), '1分');
  assert.equal(uptimeLabel(0, 3_700_000), '1時間 1分');
  assert.equal(uptimeLabel(0, 90_000_000), '1日 1時間');
});
