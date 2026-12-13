// ==========================================
// 天気予報くらべ（/forecast）のテスト
// ==========================================
// フィクスチャは 2026-12-07 に実際に取得した応答そのもの
// （tests/fixtures/forecast/。気象庁は東京 130000 の 11:00 発表、
// Open-Meteo は東京の単一地点応答で、ECMWF はローカル IP が
// レート制限（429）に当たったため別経路で取得した）。
// 作り話の値は使わない。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createCanvas} from '@napi-rs/canvas';
import type {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
} from 'discord.js';
import {
  ForecastService,
  buildModelUrl,
  findCapital,
  parseJmaForecast,
  parseModelResponse,
  searchCapitals,
  FORECAST_CAPITALS,
  type CapitalForecast,
  type CapitalPoint,
  type ForecastFetchFn,
} from '../src/domain/forecast.js';
import {
  FORECAST_EMBED_DESCRIPTION,
  buildForecastEmbed,
} from '../src/discord/embeds/forecast.js';
import {
  dayFieldName,
  popLabel,
  tempRangeLabel,
} from '../src/domain/presentation/forecast.js';
import {
  FORECAST_TOKYO_FALLBACK_NOTE,
  commandDefinitions,
  handleAutocomplete,
  handleInteraction,
  type CommandContext,
} from '../src/discord/commands.js';
import {
  FORECAST_TABLE_FILENAME,
  FORECAST_TABLE_W,
  buildForecastTablePng,
  forecastTableLayout,
} from '../src/render/maps/forecast-table.js';
import {buildCommandsJson} from '../src/discord/global/commands.js';

const FIXTURE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'tests',
  'fixtures',
  'forecast',
);
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), 'utf8')) as unknown;
}

const TOKYO = findCapital('東京') as CapitalPoint;
const JMA_TOKYO = fixture('jma-130000.json');
const OM_ECMWF = fixture('openmeteo-ecmwf_ifs025.json');
const OM_GFS = fixture('openmeteo-gfs_seamless.json');
const OM_JMA = fixture('openmeteo-jma_seamless.json');
const OM_MULTI = fixture('openmeteo-multi.json');

// ------------------------------------------
// 気象庁パーサー（実フィクスチャ）
// ------------------------------------------
test('気象庁パーサー: 東京の今日・明日（天気/降水確率の日最大/気温）を取り出す', () => {
  const parsed = parseJmaForecast(JMA_TOKYO, '東京');
  assert.ok(parsed);
  assert.equal(parsed.reportDatetime, '2026-12-07T11:00:00+09:00');
  assert.deepEqual(parsed.dates, ['2026-12-07', '2026-12-08']);
  assert.deepEqual(parsed.days[0], {
    weather: 'くもり 時々 雨',
    popMax: 60,
    tMin: 14,
    tMax: 14,
  });
  assert.deepEqual(parsed.days[1], {
    weather: 'くもり 明け方 まで 雨',
    popMax: 80,
    tMin: 11,
    tMax: 20,
  });
});

test('気象庁パーサー: 素のオブジェクト（配列でない形）も受ける', () => {
  const bare = (JMA_TOKYO as unknown[])[0];
  const parsed = parseJmaForecast(bare, '東京');
  assert.ok(parsed);
  assert.equal(parsed.days[0].weather, 'くもり 時々 雨');
});

test('気象庁パーサー: 気温地点が無い都市では気温だけ null になる', () => {
  const parsed = parseJmaForecast(JMA_TOKYO, '存在しない地点');
  assert.ok(parsed);
  assert.equal(parsed.days[0].weather, 'くもり 時々 雨');
  assert.equal(parsed.days[0].popMax, 60);
  assert.equal(parsed.days[0].tMin, null);
  assert.equal(parsed.days[0].tMax, null);
});

test('気象庁パーサー: 使えない入力は null', () => {
  assert.equal(parseJmaForecast(null, '東京'), null);
  assert.equal(parseJmaForecast({}, '東京'), null);
  assert.equal(parseJmaForecast([], '東京'), null);
  assert.equal(parseJmaForecast('x', '東京'), null);
});

// ------------------------------------------
// Open-Meteo パーサー（実フィクスチャ）
// ------------------------------------------
test('Open-Meteo パーサー: ECMWF（単一モデル・接尾辞なしキー）', () => {
  const parsed = parseModelResponse(OM_ECMWF, 'ecmwf_ifs025');
  assert.ok(parsed);
  assert.deepEqual(parsed.dates, ['2026-12-07', '2026-12-08']);
  assert.deepEqual(parsed.days[0], {
    code: 61,
    tMin: 11.6,
    tMax: 13.7,
    popMax: 100,
  });
  assert.deepEqual(parsed.days[1], {
    code: 53,
    tMin: 11.1,
    tMax: 20.9,
    popMax: 100,
  });
});

test('Open-Meteo パーサー: GFS（単一モデル）', () => {
  const parsed = parseModelResponse(OM_GFS, 'gfs_seamless');
  assert.ok(parsed);
  assert.deepEqual(parsed.days[0], {
    code: 80,
    tMin: 12.5,
    tMax: 13.9,
    popMax: 100,
  });
  assert.deepEqual(parsed.days[1], {
    code: 82,
    tMin: 11.4,
    tMax: 19.5,
    popMax: 100,
  });
});

test('Open-Meteo パーサー: 気象庁モデルは降水確率が null のまま（他源で埋めない）', () => {
  const parsed = parseModelResponse(OM_JMA, 'jma_seamless');
  assert.ok(parsed);
  assert.deepEqual(parsed.days[0], {
    code: 61,
    tMin: 11.1,
    tMax: 12.0,
    popMax: null,
  });
  assert.deepEqual(parsed.days[1], {
    code: 63,
    tMin: 10.6,
    tMax: 20.2,
    popMax: null,
  });
});

test('Open-Meteo パーサー: 多モデル応答（接尾辞付きキー）は単一モデル応答と一致する', () => {
  for (const [model, single] of [
    ['ecmwf_ifs025', OM_ECMWF],
    ['gfs_seamless', OM_GFS],
    ['jma_seamless', OM_JMA],
  ] as const) {
    const fromMulti = parseModelResponse(OM_MULTI, model);
    const fromSingle = parseModelResponse(single, model);
    assert.ok(fromMulti);
    assert.ok(fromSingle);
    assert.deepEqual(fromMulti.days, fromSingle.days);
    assert.deepEqual(fromMulti.dates, fromSingle.dates);
  }
});

test('Open-Meteo パーサー: 使えない入力は null', () => {
  assert.equal(parseModelResponse(null, 'gfs_seamless'), null);
  assert.equal(parseModelResponse({}, 'gfs_seamless'), null);
  assert.equal(parseModelResponse({daily: {}}, 'gfs_seamless'), null);
});

test('モデル URL: 単一モデル・2日分・JST を指定する', () => {
  const url = buildModelUrl(TOKYO, 'ecmwf_ifs025');
  assert.ok(url.includes('models=ecmwf_ifs025'));
  assert.ok(url.includes('latitude=35.69'));
  assert.ok(url.includes('longitude=139.69'));
  assert.ok(url.includes('forecast_days=2'));
  assert.ok(url.includes('timezone=Asia%2FTokyo'));
});

// ------------------------------------------
// 地点表と検索
// ------------------------------------------
test('地点表: 47件で、札幌の官署は石狩 016000', () => {
  assert.equal(FORECAST_CAPITALS.length, 47);
  assert.equal(findCapital('札幌')?.office, '016000');
  assert.equal(findCapital('東京')?.office, '130000');
  assert.equal(findCapital('鹿児島')?.office, '460100');
  assert.equal(findCapital('那覇')?.office, '471000');
  assert.equal(findCapital('アトランティス'), null);
});

test('地点検索: 空入力は先頭25件、部分一致は都市名と地方名の両方に当たる', () => {
  assert.equal(searchCapitals('').length, 25);
  assert.deepEqual(
    searchCapitals('京').map(c => c.city),
    ['東京', '京都'],
  );
  assert.deepEqual(
    searchCapitals('札').map(c => c.city),
    ['札幌'],
  );
  assert.ok(searchCapitals('九州').every(c => c.region === '九州'));
});

// ------------------------------------------
// 取得サービス（フェイク fetch で境界を差し替える）
// ------------------------------------------
function routerFetch(fail: (url: string) => boolean = () => false): {
  fetchFn: ForecastFetchFn;
  calls: string[];
} {
  const calls: string[] = [];
  const fetchFn: ForecastFetchFn = async url => {
    calls.push(url);
    if (fail(url)) throw new Error('boom');
    if (url.includes('jma.go.jp')) return JMA_TOKYO;
    if (url.includes('models=ecmwf_ifs025')) return OM_ECMWF;
    if (url.includes('models=gfs_seamless')) return OM_GFS;
    if (url.includes('models=jma_seamless')) return OM_JMA;
    throw new Error(`unexpected url: ${url}`);
  };
  return {fetchFn, calls};
}

test('取得サービス: 全源が揃い、日付は気象庁を優先する', async () => {
  const {fetchFn, calls} = routerFetch();
  const svc = new ForecastService(fetchFn, {now: () => 1_000_000});
  const fc = await svc.getForecast(TOKYO);
  assert.equal(calls.length, 4);
  assert.ok(fc.jma);
  assert.ok(fc.models.ecmwf_ifs025);
  assert.ok(fc.models.gfs_seamless);
  assert.ok(fc.models.jma_seamless);
  assert.deepEqual(fc.dates, ['2026-12-07', '2026-12-08']);
  assert.equal(fc.jmaReportDatetime, '2026-12-07T11:00:00+09:00');
  assert.equal(fc.fetchedAt, 1_000_000);
});

test('取得サービス: TTL 内はキャッシュを返し、過ぎたら取り直す', async () => {
  const {fetchFn, calls} = routerFetch();
  let now = 1_000_000;
  const svc = new ForecastService(fetchFn, {now: () => now, ttlMs: 60_000});
  await svc.getForecast(TOKYO);
  await svc.getForecast(TOKYO);
  assert.equal(calls.length, 4);
  now += 60_001;
  await svc.getForecast(TOKYO);
  assert.equal(calls.length, 8);
});

test('取得サービス: 1源の失敗はその源だけ null になり、全体は失敗しない', async () => {
  const {fetchFn} = routerFetch(url => url.includes('models=gfs_seamless'));
  const svc = new ForecastService(fetchFn, {now: () => 1_000_000});
  const fc = await svc.getForecast(TOKYO);
  assert.equal(fc.models.gfs_seamless, null);
  assert.ok(fc.jma);
  assert.ok(fc.models.ecmwf_ifs025);
  assert.ok(fc.models.jma_seamless);
});

test('取得サービス: 全源失敗でも例外にならず全て null で返る', async () => {
  const {fetchFn} = routerFetch(() => true);
  const svc = new ForecastService(fetchFn, {now: () => 1_000_000});
  const fc = await svc.getForecast(TOKYO);
  assert.equal(fc.jma, null);
  assert.equal(fc.models.ecmwf_ifs025, null);
  assert.equal(fc.models.gfs_seamless, null);
  assert.equal(fc.models.jma_seamless, null);
  assert.deepEqual(fc.dates, [null, null]);
});

// ------------------------------------------
// Embed 構築
// ------------------------------------------
const FETCHED_AT = Date.UTC(2026, 11, 7, 4, 52, 0); // JST 2026/12/07 13:52

function fixtureForecast(over: Partial<CapitalForecast> = {}): CapitalForecast {
  const jma = parseJmaForecast(JMA_TOKYO, '東京');
  assert.ok(jma);
  return {
    capital: TOKYO,
    dates: [jma.dates[0], jma.dates[1]],
    fetchedAt: FETCHED_AT,
    jmaReportDatetime: jma.reportDatetime,
    jma: jma.days,
    models: {
      ecmwf_ifs025: parseModelResponse(OM_ECMWF, 'ecmwf_ifs025')?.days ?? null,
      gfs_seamless: parseModelResponse(OM_GFS, 'gfs_seamless')?.days ?? null,
      jma_seamless: parseModelResponse(OM_JMA, 'jma_seamless')?.days ?? null,
    },
    ...over,
  };
}

test('Embed: 今日と明日に4源が並び、気象庁モデルは降水確率 ―', () => {
  const json = buildForecastEmbed(fixtureForecast()).toJSON();
  assert.equal(json.title, '天気予報くらべ（東京）');
  assert.equal(json.fields?.length, 2);
  assert.equal(json.fields?.[0].name, '今日 12/7（月）');
  assert.equal(json.fields?.[1].name, '明日 12/8（火）');
  assert.equal(
    json.fields?.[0].value,
    [
      '気象庁（公式）: くもり 時々 雨 / 14°/14° / 降水確率 60%',
      'ECMWF: 雨 / 12°/14° / 降水確率 100%',
      'GFS: にわか雨 / 13°/14° / 降水確率 100%',
      '気象庁モデル: 雨 / 11°/12° / 降水確率 ―',
    ].join('\n'),
  );
  assert.equal(
    json.fields?.[1].value,
    [
      '気象庁（公式）: くもり 明け方 まで 雨 / 11°/20° / 降水確率 80%',
      'ECMWF: 霧雨 / 11°/21° / 降水確率 100%',
      'GFS: 激しい雨 / 11°/20° / 降水確率 100%',
      '気象庁モデル: 雨 / 11°/20° / 降水確率 ―',
    ].join('\n'),
  );
  assert.ok(
    json.footer?.text.includes('出典: 気象庁（府県天気予報・12/07 11:00発表）'),
  );
  assert.ok(
    json.footer?.text.includes('Open-Meteo（ECMWF IFS・GFS・気象庁 MSM/GSM）'),
  );
  assert.ok(json.footer?.text.includes('取得: 2026/12/07 13:52'));
});

test('Embed: 取得できなかった源は「取得できませんでした」と明示する', () => {
  const fc = fixtureForecast({
    models: {
      ecmwf_ifs025: null,
      gfs_seamless: parseModelResponse(OM_GFS, 'gfs_seamless')?.days ?? null,
      jma_seamless: null,
    },
  });
  const json = buildForecastEmbed(fc).toJSON();
  const lines = (json.fields?.[0].value ?? '').split('\n');
  assert.equal(lines[1], 'ECMWF: 取得できませんでした');
  assert.equal(lines[3], '気象庁モデル: 取得できませんでした');
  assert.ok(lines[0].startsWith('気象庁（公式）: くもり'));
  assert.ok(lines[2].startsWith('GFS: にわか雨'));
});

test('Embed 部品: 気温と降水確率のラベル', () => {
  assert.equal(tempRangeLabel(11.6, 13.7), '12°/14°');
  assert.equal(tempRangeLabel(null, 20), '―/20°');
  assert.equal(tempRangeLabel(null, null), '―');
  assert.equal(popLabel(60), '降水確率 60%');
  assert.equal(popLabel(null), '降水確率 ―');
  assert.equal(dayFieldName(0, '2026-12-07'), '今日 12/7（月）');
  assert.equal(dayFieldName(1, null), '明日');
});

// ------------------------------------------
// コマンド定義とハンドラ
// ------------------------------------------
test('定義: /forecast は location（任意・オートコンプリート）を持ち、権限指定は無い', () => {
  const json = commandDefinitions.map(c => c.toJSON());
  const cmd = json.find(c => c.name === 'forecast') as
    | {
        default_member_permissions?: string;
        options?: {name: string; required?: boolean; autocomplete?: boolean}[];
      }
    | undefined;
  assert.ok(cmd);
  assert.equal(cmd.default_member_permissions, undefined);
  assert.equal(cmd.options?.length, 1);
  assert.equal(cmd.options?.[0].name, 'location');
  assert.equal(cmd.options?.[0].required, false);
  assert.equal(cmd.options?.[0].autocomplete, true);
});

test('定義: ATLAS Global のコマンドに /forecast は無い（日本語プロファイル専用）', () => {
  const names = (buildCommandsJson() as {name: string}[]).map(c => c.name);
  assert.ok(!names.includes('forecast'));
});

test('オートコンプリート: 入力に合う県庁所在地を候補として返す', async () => {
  let responded: {name: string; value: string}[] | null = null;
  const interaction = {
    commandName: 'forecast',
    options: {getFocused: () => '札'},
    respond: async (choices: {name: string; value: string}[]) => {
      responded = choices;
    },
  } as unknown as AutocompleteInteraction;
  await handleAutocomplete(interaction);
  assert.deepEqual(responded, [{name: '札幌（北海道）', value: '札幌'}]);
});

interface ForecastReply {
  content?: string;
  ephemeral?: boolean;
  embeds?: {
    toJSON: () => {
      title?: string;
      description?: string;
      image?: {url?: string};
    };
  }[];
  files?: {name?: string; attachment?: unknown}[];
}

function fakeForecastInteraction(location: string | null): {
  interaction: ChatInputCommandInteraction;
  replies: ForecastReply[];
  edits: ForecastReply[];
} {
  const replies: ForecastReply[] = [];
  const edits: ForecastReply[] = [];
  const interaction = {
    commandName: 'forecast',
    channelId: 'c1',
    options: {
      getString: (name: string) => (name === 'location' ? location : null),
    },
    reply: async (payload: ForecastReply) => {
      replies.push(payload);
    },
    deferReply: async () => {},
    editReply: async (payload: ForecastReply | string) => {
      edits.push(typeof payload === 'string' ? {content: payload} : payload);
    },
  };
  return {
    interaction: interaction as unknown as ChatInputCommandInteraction,
    replies,
    edits,
  };
}

function forecastCtx(
  getForecast: CommandContext['getForecast'],
  store?: CommandContext['store'],
): CommandContext {
  return {
    store: store ?? ({} as CommandContext['store']),
    atlas: {} as CommandContext['atlas'],
    getMaster: () =>
      ({index: []}) as unknown as ReturnType<CommandContext['getMaster']>,
    startedAt: Date.now(),
    getActiveCounts: () => ({
      warning: 0,
      sediment: 0,
      heat: 0,
      lightning: 0,
      hazardRisk: 0,
      fdmaReport: 0,
      marineWarning: 0,
      outlook: 0,
      tide: 0,
      trafficAnomaly: 0,
    }),
    sender: {send: async () => null} as unknown as CommandContext['sender'],
    getForecast,
  };
}

// 購読ストアの最小スタブ（get だけを持つ）。天気日報の設定地点を
// 返したいテストで使う
function storeStub(sub: {forecastDaily?: {location: string}} | undefined) {
  return {get: () => sub} as unknown as CommandContext['store'];
}

test('ハンドラ: /forecast は Embed を返し、取得は選んだ地点で呼ばれる', async () => {
  const {interaction, edits} = fakeForecastInteraction('東京');
  const seen: {capital: CapitalPoint | null} = {capital: null};
  const ctx = forecastCtx(async capital => {
    seen.capital = capital;
    return fixtureForecast();
  });
  await handleInteraction(interaction, ctx);
  assert.equal(seen.capital?.city, '東京');
  assert.equal(edits.length, 1);
  assert.equal(edits[0].embeds?.[0].toJSON().title, '天気予報くらべ（東京）');
});

test('ハンドラ: 地点省略時は天気日報の設定地点を日報形式で出す', async () => {
  const osaka = findCapital('大阪') as CapitalPoint;
  const {interaction, edits} = fakeForecastInteraction(null);
  const seen: {capital: CapitalPoint | null} = {capital: null};
  const ctx = forecastCtx(
    async capital => {
      seen.capital = capital;
      return fixtureForecast({capital});
    },
    storeStub({forecastDaily: {location: '大阪'}}),
  );
  await handleInteraction(interaction, ctx);
  assert.equal(seen.capital?.city, '大阪');
  assert.equal(edits.length, 1);
  const json = edits[0].embeds?.[0].toJSON();
  assert.equal(json?.title, '天気日報（大阪）');
  // 注記は付けない（説明文は1行のまま）
  assert.equal(json?.description, FORECAST_EMBED_DESCRIPTION);
  assert.ok(osaka);
});

test('ハンドラ: 地点省略＋日報未設定なら東京を日報形式＋注記で出す', async () => {
  const {interaction, edits} = fakeForecastInteraction(null);
  const seen: {capital: CapitalPoint | null} = {capital: null};
  const ctx = forecastCtx(async capital => {
    seen.capital = capital;
    return fixtureForecast();
  }, storeStub(undefined));
  await handleInteraction(interaction, ctx);
  assert.equal(seen.capital?.city, '東京');
  assert.equal(edits.length, 1);
  const json = edits[0].embeds?.[0].toJSON();
  assert.equal(json?.title, '天気日報（東京）');
  assert.equal(
    json?.description,
    `${FORECAST_EMBED_DESCRIPTION}\n${FORECAST_TOKYO_FALLBACK_NOTE}`,
  );
});

test('ハンドラ: 地点明示時は「天気予報くらべ」形式（注記なし）', async () => {
  const {interaction, edits} = fakeForecastInteraction('東京');
  const ctx = forecastCtx(
    async () => fixtureForecast(),
    storeStub({forecastDaily: {location: '大阪'}}),
  );
  await handleInteraction(interaction, ctx);
  const json = edits[0].embeds?.[0].toJSON();
  assert.equal(json?.title, '天気予報くらべ（東京）');
  assert.equal(json?.description, FORECAST_EMBED_DESCRIPTION);
});

test('Embed: 説明文は1行だけ（注記なしの場合）', () => {
  const json = buildForecastEmbed(fixtureForecast()).toJSON();
  assert.equal(json.description, FORECAST_EMBED_DESCRIPTION);
  assert.ok(!json.description?.includes('\n'));
});

test('ハンドラ: 一覧に無い地点は ephemeral で案内し、取得しない', async () => {
  const {interaction, replies, edits} =
    fakeForecastInteraction('アトランティス');
  let called = false;
  const ctx = forecastCtx(async () => {
    called = true;
    return fixtureForecast();
  });
  await handleInteraction(interaction, ctx);
  assert.equal(called, false);
  assert.equal(edits.length, 0);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].ephemeral, true);
  assert.ok(replies[0].content?.includes('県庁所在地の一覧にありません'));
});

test('ハンドラ: 全源が取れなければ Embed でなく失敗文を返す', async () => {
  const {interaction, edits} = fakeForecastInteraction('東京');
  const empty: CapitalForecast = {
    capital: TOKYO,
    dates: [null, null],
    fetchedAt: FETCHED_AT,
    jmaReportDatetime: null,
    jma: null,
    models: {ecmwf_ifs025: null, gfs_seamless: null, jma_seamless: null},
  };
  await handleInteraction(
    interaction,
    forecastCtx(async () => empty),
  );
  assert.equal(edits.length, 1);
  assert.ok(edits[0].content?.includes('予報を取得できませんでした'));
});

// ------------------------------------------
// 表画像（レイアウトと PNG）
// ------------------------------------------
function layoutCtx() {
  return createCanvas(FORECAST_TABLE_W, 8).getContext('2d');
}

test('表画像レイアウト: 今日・明日の節に4源が縦積みされ、セル文字列が Embed と一致する', () => {
  const layout = forecastTableLayout(layoutCtx(), fixtureForecast());
  assert.equal(layout.width, 1280);
  assert.equal(layout.title, '天気予報くらべ（東京）');
  assert.equal(layout.sections.length, 2);
  assert.deepEqual(
    layout.sections.map(s => s.dayLabel),
    ['今日 12/7（月）', '明日 12/8（火）'],
  );
  for (const section of layout.sections) {
    assert.deepEqual(
      section.rows.map(r => r.label),
      ['気象庁（公式）', 'ECMWF', 'GFS', '気象庁モデル'],
    );
  }
  const cells = layout.sections.map(s =>
    s.rows.map(r => ({
      weather: r.cell.weatherLines,
      stats: r.cell.stats,
      failed: r.cell.failed,
    })),
  );
  assert.deepEqual(cells, [
    [
      {
        weather: ['くもり 時々 雨'],
        stats: '14°/14° / 降水確率 60%',
        failed: false,
      },
      {weather: ['雨'], stats: '12°/14° / 降水確率 100%', failed: false},
      {weather: ['にわか雨'], stats: '13°/14° / 降水確率 100%', failed: false},
      {weather: ['雨'], stats: '11°/12° / 降水確率 ―', failed: false},
    ],
    [
      {
        weather: ['くもり 明け方 まで 雨'],
        stats: '11°/20° / 降水確率 80%',
        failed: false,
      },
      {weather: ['霧雨'], stats: '11°/21° / 降水確率 100%', failed: false},
      {weather: ['激しい雨'], stats: '11°/20° / 降水確率 100%', failed: false},
      {weather: ['雨'], stats: '11°/20° / 降水確率 ―', failed: false},
    ],
  ]);
  // 節は見出し帯の下から行が重ならずに積まれ、節同士も重ならず、
  // 全体の高さ（単一地点の上限 1000px）に収まる
  for (const section of layout.sections) {
    assert.equal(section.rows[0].y, section.y + section.headerH);
    for (let i = 1; i < section.rows.length; i++) {
      assert.equal(
        section.rows[i].y,
        section.rows[i - 1].y + section.rows[i - 1].h,
      );
    }
    const lastRow = section.rows[section.rows.length - 1];
    assert.equal(section.bottom, lastRow.y + lastRow.h);
  }
  assert.ok(layout.sections[1].y > layout.sections[0].bottom);
  assert.ok(layout.sections[1].bottom < layout.height);
  assert.ok(layout.height <= 1000);
  assert.ok(
    layout.footer.includes('出典: 気象庁（府県天気予報・12/07 11:00発表）'),
  );
  assert.ok(
    layout.footer.includes('Open-Meteo（ECMWF IFS・GFS・気象庁 MSM/GSM）'),
  );
  assert.ok(layout.footer.includes('取得: 2026/12/07 13:52'));
});

test('表画像レイアウト: 取得できなかった源の行は両日とも「取得できませんでした」になる', () => {
  const fc = fixtureForecast({
    models: {
      ecmwf_ifs025: parseModelResponse(OM_ECMWF, 'ecmwf_ifs025')?.days ?? null,
      gfs_seamless: null,
      jma_seamless: parseModelResponse(OM_JMA, 'jma_seamless')?.days ?? null,
    },
  });
  const layout = forecastTableLayout(layoutCtx(), fc);
  for (const section of layout.sections) {
    const gfs = section.rows[2];
    assert.equal(gfs.label, 'GFS');
    assert.equal(gfs.cell.failed, true);
    assert.deepEqual(gfs.cell.weatherLines, ['取得できませんでした']);
    assert.equal(gfs.cell.stats, null);
    assert.equal(section.rows[0].cell.failed, false);
  }
});

test('表画像 PNG: 署名と寸法がレイアウトと一致し、中身のあるバッファになる', () => {
  const fc = fixtureForecast();
  const layout = forecastTableLayout(layoutCtx(), fc);
  const png = buildForecastTablePng(fc);
  assert.ok(png.length > 10_000);
  assert.equal(png[0], 0x89);
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), layout.width);
  assert.equal(png.readUInt32BE(20), layout.height);
  assert.equal(layout.width, 1280);
  assert.equal(layout.height, 946);
});

// ------------------------------------------
// ハンドラと表画像の接続（添付とフェイルソフト）
// ------------------------------------------
test('ハンドラ: /forecast は表画像を添付し、Embed がそれを参照する', async () => {
  const {interaction, edits} = fakeForecastInteraction('東京');
  await handleInteraction(
    interaction,
    forecastCtx(async () => fixtureForecast()),
  );
  assert.equal(edits.length, 1);
  assert.equal(edits[0].files?.length, 1);
  assert.equal(edits[0].files?.[0].name, FORECAST_TABLE_FILENAME);
  const data = edits[0].files?.[0].attachment as Buffer;
  assert.ok(Buffer.isBuffer(data));
  assert.equal(data[0], 0x89);
  assert.equal(
    edits[0].embeds?.[0].toJSON().image?.url,
    `attachment://${FORECAST_TABLE_FILENAME}`,
  );
});

test('ハンドラ: 表画像の生成が失敗しても Embed のみで応答する（フェイルソフト）', async () => {
  const {interaction, edits} = fakeForecastInteraction('東京');
  const logs: string[] = [];
  const ctx: CommandContext = {
    ...forecastCtx(async () => fixtureForecast()),
    buildForecastImage: () => {
      throw new Error('canvas boom');
    },
    log: m => logs.push(m),
  };
  await handleInteraction(interaction, ctx);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].embeds?.[0].toJSON().title, '天気予報くらべ（東京）');
  assert.equal(edits[0].embeds?.[0].toJSON().image?.url, undefined);
  assert.deepEqual(edits[0].files, []);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes('表画像の生成に失敗しました'));
});

// ------------------------------------------
// ハブ（ATLAS forecast-compare）優先取得とフォールバック
// ------------------------------------------
// スナップショットのフィクスチャは、ハブの配信形（version 1）
// を 2026-12-07 の実取得フィクスチャから組み立てる。東京の値は
// 気象庁・Open-Meteo の実応答を既存パーサーで解釈したものだけ
// を使い、他の46地点は「未取得（null）」とする（値を invent
// しない）。取得時刻は既存の FETCHED_AT にそろえ、直接取得と
// ハブ取得で描画が一致することを同じ土俵で比べられるように
// する。
import {
  capitalForecastFromHubSnapshot,
  forecastSnapshotAnyReady,
  parseForecastCompareSnapshot,
  FORECAST_MODEL_LABELS,
  type ForecastCompareSnapshot,
} from '../src/domain/forecast.js';

function hubSnapshotJson(
  mutate?: (snap: Record<string, unknown>) => void,
): Record<string, unknown> {
  const jma = parseJmaForecast(JMA_TOKYO, '東京');
  assert.ok(jma);
  const models = {
    ecmwf_ifs025: parseModelResponse(OM_ECMWF, 'ecmwf_ifs025')?.days ?? null,
    gfs_seamless: parseModelResponse(OM_GFS, 'gfs_seamless')?.days ?? null,
    jma_seamless: parseModelResponse(OM_JMA, 'jma_seamless')?.days ?? null,
  };
  const fetchedAtIso = new Date(FETCHED_AT).toISOString();
  const source = (label: string) => ({
    label,
    ready: true,
    fetchedAt: FETCHED_AT,
    fetchedAtIso,
  });
  const snap: Record<string, unknown> = {
    version: 1,
    fetchedAt: FETCHED_AT,
    fetchedAtIso,
    jmaReportDatetime: jma.reportDatetime,
    sources: {
      jma: source('気象庁（公式）'),
      ecmwf_ifs025: source(FORECAST_MODEL_LABELS.ecmwf_ifs025),
      gfs_seamless: source(FORECAST_MODEL_LABELS.gfs_seamless),
      jma_seamless: source(FORECAST_MODEL_LABELS.jma_seamless),
    },
    sourceOk: {
      jma: true,
      ecmwf_ifs025: true,
      gfs_seamless: true,
      jma_seamless: true,
    },
    capitals: FORECAST_CAPITALS.map(cap =>
      cap.city === '東京'
        ? {
            region: cap.region,
            city: cap.city,
            lat: cap.lat,
            lon: cap.lon,
            office: cap.office,
            dates: [jma.dates[0], jma.dates[1]],
            fetchedAt: FETCHED_AT,
            jmaReportDatetime: jma.reportDatetime,
            jma: jma.days,
            models,
          }
        : {
            region: cap.region,
            city: cap.city,
            lat: cap.lat,
            lon: cap.lon,
            office: cap.office,
            dates: [null, null],
            fetchedAt: null,
            jmaReportDatetime: null,
            jma: null,
            models: {
              ecmwf_ifs025: null,
              gfs_seamless: null,
              jma_seamless: null,
            },
          },
    ),
  };
  mutate?.(snap);
  return snap;
}

function parsedHubSnapshot(
  mutate?: (snap: Record<string, unknown>) => void,
): ForecastCompareSnapshot {
  const parsed = parseForecastCompareSnapshot(hubSnapshotJson(mutate));
  assert.ok(parsed);
  return parsed;
}

test('ハブ解釈: 実形スナップショットを取り込み、東京が直接取得と同じ形になる', () => {
  const snap = parsedHubSnapshot();
  assert.equal(snap.version, 1);
  assert.equal(snap.capitals.length, 47);
  assert.equal(forecastSnapshotAnyReady(snap), true);
  const fc = capitalForecastFromHubSnapshot(snap, TOKYO);
  assert.ok(fc);
  // 直接取得の形（fixtureForecast）と完全に一致する。取得時刻も
  // ハブの fetchedAt（= FETCHED_AT）である
  assert.deepEqual(fc, fixtureForecast());
});

test('ハブ解釈: 契約から外れた入力は null（version / 地点数 / 日の値の型）', () => {
  assert.equal(parseForecastCompareSnapshot(null), null);
  assert.equal(parseForecastCompareSnapshot('x'), null);
  assert.equal(
    parseForecastCompareSnapshot(
      hubSnapshotJson(s => {
        s.version = 2;
      }),
    ),
    null,
  );
  assert.equal(
    parseForecastCompareSnapshot(
      hubSnapshotJson(s => {
        (s.capitals as unknown[]).pop();
      }),
    ),
    null,
  );
  assert.equal(
    parseForecastCompareSnapshot(
      hubSnapshotJson(s => {
        const tokyo = (s.capitals as Record<string, unknown>[]).find(
          c => c.city === '東京',
        );
        assert.ok(tokyo);
        const jma = tokyo.jma as {weather: unknown}[];
        jma[0].weather = 123;
      }),
    ),
    null,
  );
  assert.equal(
    parseForecastCompareSnapshot(
      hubSnapshotJson(s => {
        delete (s.sources as Record<string, unknown>).gfs_seamless;
      }),
    ),
    null,
  );
});

test('ハブ解釈: 地点表と一致しない地点（官署違い）は使わない', () => {
  const snap = parsedHubSnapshot(s => {
    const tokyo = (s.capitals as Record<string, unknown>[]).find(
      c => c.city === '東京',
    );
    assert.ok(tokyo);
    tokyo.office = '999999';
  });
  assert.equal(capitalForecastFromHubSnapshot(snap, TOKYO), null);
});

test('取得サービス（ハブ優先）: ハブの値を使い、取得時刻は Bot の時刻でなくハブの時刻になる', async () => {
  const {fetchFn, calls} = routerFetch();
  let hubCalls = 0;
  const svc = new ForecastService(fetchFn, {
    now: () => FETCHED_AT + 999_000,
    hubFetchFn: async () => {
      hubCalls++;
      return hubSnapshotJson();
    },
  });
  const fc = await svc.getForecast(TOKYO);
  assert.equal(hubCalls, 1);
  assert.equal(calls.length, 0);
  assert.deepEqual(fc, fixtureForecast());
  assert.equal(fc.fetchedAt, FETCHED_AT);
  // 別地点も同じスナップショットから引く（再取得しない）。
  // 未取得の地点は全源 null のまま返り、直接取得へは倒れない
  const osaka = findCapital('大阪') as CapitalPoint;
  const fcOsaka = await svc.getForecast(osaka);
  assert.equal(hubCalls, 1);
  assert.equal(calls.length, 0);
  assert.equal(fcOsaka.jma, null);
  assert.equal(fcOsaka.fetchedAt, FETCHED_AT);
});

test('描画同一性: ハブ取得と直接取得で Embed・表レイアウト・表 PNG が一致する', async () => {
  const {fetchFn} = routerFetch();
  const svc = new ForecastService(fetchFn, {
    now: () => FETCHED_AT,
    hubFetchFn: async () => hubSnapshotJson(),
  });
  const hubFc = await svc.getForecast(TOKYO);
  const directFc = fixtureForecast();
  assert.deepEqual(
    buildForecastEmbed(hubFc).toJSON(),
    buildForecastEmbed(directFc).toJSON(),
  );
  assert.deepEqual(
    forecastTableLayout(layoutCtx(), hubFc),
    forecastTableLayout(layoutCtx(), directFc),
  );
  assert.ok(
    buildForecastTablePng(hubFc).equals(buildForecastTablePng(directFc)),
  );
});

test('取得サービス（ハブ優先）: 一部の源だけ用意できたスナップショットはそのまま使う', async () => {
  const {fetchFn, calls} = routerFetch();
  const svc = new ForecastService(fetchFn, {
    now: () => FETCHED_AT,
    hubFetchFn: async () =>
      hubSnapshotJson(s => {
        const sources = s.sources as Record<
          string,
          {
            label: string;
            ready: boolean;
            fetchedAt: unknown;
            fetchedAtIso: unknown;
          }
        >;
        sources.gfs_seamless = {
          label: FORECAST_MODEL_LABELS.gfs_seamless,
          ready: false,
          fetchedAt: null,
          fetchedAtIso: null,
        };
        (s.sourceOk as Record<string, boolean>).gfs_seamless = false;
        const tokyo = (s.capitals as Record<string, unknown>[]).find(
          c => c.city === '東京',
        );
        assert.ok(tokyo);
        (tokyo.models as Record<string, unknown>).gfs_seamless = null;
      }),
  });
  const fc = await svc.getForecast(TOKYO);
  assert.equal(calls.length, 0);
  assert.equal(fc.models.gfs_seamless, null);
  assert.ok(fc.jma);
  assert.ok(fc.models.ecmwf_ifs025);
  const json = buildForecastEmbed(fc).toJSON();
  assert.ok(
    (json.fields?.[0].value ?? '').includes('GFS: 取得できませんでした'),
  );
});

// フォールバック先（直接取得）が動くことの共通確認。
// now はハブの取得時刻とずらしてあり、直接取得の fetchedAt
// （Bot の取得時刻）になることをあわせて固定する
async function assertDirectFallback(
  hubFetchFn: () => Promise<unknown>,
): Promise<void> {
  const {fetchFn, calls} = routerFetch();
  const svc = new ForecastService(fetchFn, {now: () => 2_000_000, hubFetchFn});
  const fc = await svc.getForecast(TOKYO);
  assert.equal(calls.length, 4);
  assert.equal(fc.fetchedAt, 2_000_000);
  assert.ok(fc.jma);
  assert.ok(fc.models.ecmwf_ifs025);
  assert.deepEqual(fc.jma, fixtureForecast().jma);
  assert.deepEqual(fc.models, fixtureForecast().models);
}

test('フォールバック: ハブへ届かない場合は直接取得する', async () => {
  await assertDirectFallback(async () => {
    throw new Error('connect failed');
  });
});

test('フォールバック: ハブが 503（master_unavailable）を返した場合は直接取得する', async () => {
  // AtlasClient.getMaster は HTTP エラーを例外にする。その形を再現する
  await assertDirectFallback(async () => {
    throw new Error('ATLAS /v1/master/forecast-compare が 503 を返しました');
  });
});

test('フォールバック: ハブの応答が壊れている場合は直接取得する', async () => {
  await assertDirectFallback(async () => ({version: 1, capitals: 'broken'}));
  await assertDirectFallback(async () =>
    hubSnapshotJson(s => {
      s.version = 99;
    }),
  );
});

test('フォールバック: 全源が未用意のスナップショットは使わず直接取得する', async () => {
  await assertDirectFallback(async () =>
    hubSnapshotJson(s => {
      const sources = s.sources as Record<
        string,
        {
          label: string;
          ready: boolean;
          fetchedAt: unknown;
          fetchedAtIso: unknown;
        }
      >;
      for (const id of Object.keys(sources)) {
        sources[id] = {
          label: sources[id].label,
          ready: false,
          fetchedAt: null,
          fetchedAtIso: null,
        };
      }
      s.sourceOk = {
        jma: false,
        ecmwf_ifs025: false,
        gfs_seamless: false,
        jma_seamless: false,
      };
      s.fetchedAt = null;
      s.fetchedAtIso = null;
    }),
  );
});
