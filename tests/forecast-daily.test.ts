// ==========================================
// 🧪 天気日報（/subscribe weather forecast-daily＋毎朝7時の定期投稿）のテスト
// ==========================================
// 予報フィクスチャは tests/forecast.test.ts と同じ 2026-12-07 の
// 実取得応答（tests/fixtures/forecast/）から組み立てる。作り話の
// 値は使わない。
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  ApplicationCommandOptionType,
  ChannelType,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  findCapital,
  parseJmaForecast,
  parseModelResponse,
  type CapitalForecast,
  type CapitalPoint,
} from "../src/domain/forecast.js";
import { forecastDailyEnabled, SubscriptionStore } from "../src/domain/store.js";
import {
  commandDefinitions,
  handleInteraction,
  type CommandContext,
} from "../src/discord/commands.js";
import {
  ForecastDailyScheduler,
  forecastDailyStatePath,
} from "../src/discord/forecast-daily.js";
import type { ChannelSender, OutgoingMessage } from "../src/discord/notify.js";

// ------------------------------------------
// 📌 実フィクスチャから比較予報を組み立てる
// ------------------------------------------
const FIXTURE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "tests",
  "fixtures",
  "forecast",
);
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), "utf8")) as unknown;
}

const TOKYO = findCapital("東京") as CapitalPoint;
const OSAKA = findCapital("大阪") as CapitalPoint;

function fixtureForecast(capital: CapitalPoint = TOKYO): CapitalForecast {
  const jma = parseJmaForecast(fixture("jma-130000.json"), "東京");
  assert.ok(jma);
  return {
    capital,
    dates: [jma.dates[0], jma.dates[1]],
    fetchedAt: Date.UTC(2026, 11, 7, 22, 5, 0),
    jmaReportDatetime: jma.reportDatetime,
    jma: jma.days,
    models: {
      ecmwf_ifs025:
        parseModelResponse(
          fixture("openmeteo-ecmwf_ifs025.json"),
          "ecmwf_ifs025",
        )?.days ?? null,
      gfs_seamless:
        parseModelResponse(
          fixture("openmeteo-gfs_seamless.json"),
          "gfs_seamless",
        )?.days ?? null,
      jma_seamless:
        parseModelResponse(
          fixture("openmeteo-jma_seamless.json"),
          "jma_seamless",
        )?.days ?? null,
    },
  };
}

function emptyForecast(capital: CapitalPoint): CapitalForecast {
  return {
    capital,
    dates: [null, null],
    fetchedAt: Date.UTC(2026, 11, 7, 22, 5, 0),
    jmaReportDatetime: null,
    jma: null,
    models: { ecmwf_ifs025: null, gfs_seamless: null, jma_seamless: null },
  };
}

// ------------------------------------------
// 📌 一時ディレクトリつきストア
// ------------------------------------------
function withStore(
  fn: (store: SubscriptionStore, file: string) => Promise<void> | void,
): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "atlasbot-forecast-daily-"));
    try {
      const file = join(dir, "subscriptions.json");
      const store = new SubscriptionStore(file);
      store.load();
      await fn(store, file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

// ------------------------------------------
// 🗄️ ストア: 後方互換と往復
// ------------------------------------------
test(
  "ストア: forecastDaily 項目を持たないファイルは天気日報が無効のまま読み込める",
  withStore(async (store, file) => {
    writeFileSync(
      file,
      JSON.stringify({
        subscriptions: [
          {
            guildId: "g1",
            channelId: "c1",
            minScale: 30,
            notifyKinds: { quake: true },
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      }) + "\n",
      "utf-8",
    );
    store.load();
    const sub = store.get("c1");
    assert.ok(sub);
    assert.equal(sub.forecastDaily, undefined);
    assert.equal(forecastDailyEnabled(sub), false);
    assert.deepEqual(store.targetsForForecastDaily(), []);
  }),
);

test(
  "ストア: 天気日報の設定は保存→再読み込みで往復する",
  withStore(async (store, file) => {
    store.upsert({
      guildId: "g1",
      channelId: "c1",
      forecastDaily: { location: "東京" },
    });
    const reloaded = new SubscriptionStore(file);
    reloaded.load();
    const sub = reloaded.get("c1");
    assert.ok(sub);
    assert.deepEqual(sub.forecastDaily, { location: "東京" });
    assert.equal(forecastDailyEnabled(sub), true);
    assert.deepEqual(
      reloaded.targetsForForecastDaily().map((s) => s.channelId),
      ["c1"],
    );
  }),
);

test(
  "ストア: 天気日報は null で解除でき、省略時は既存値を保つ",
  withStore(async (store, file) => {
    store.upsert({
      guildId: "g1",
      channelId: "c1",
      forecastDaily: { location: "東京" },
    });
    // 📌 省略（他の項目だけの更新）では保持される
    store.upsert({
      guildId: "g1",
      channelId: "c1",
      notifyKinds: { warning: false },
    });
    assert.deepEqual(store.get("c1")?.forecastDaily, { location: "東京" });
    // 📌 null で解除され、再読み込み後も解除されたまま
    store.upsert({ guildId: "g1", channelId: "c1", forecastDaily: null });
    assert.equal(store.get("c1")?.forecastDaily, undefined);
    const reloaded = new SubscriptionStore(file);
    reloaded.load();
    assert.equal(reloaded.get("c1")?.forecastDaily, undefined);
  }),
);

test(
  "ストア: 未知の地点の天気日報は読み込み時に落とされる",
  withStore(async (store, file) => {
    writeFileSync(
      file,
      JSON.stringify({
        subscriptions: [
          {
            guildId: "g1",
            channelId: "c1",
            minScale: 30,
            notifyKinds: {},
            forecastDaily: { location: "存在しない市" },
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      }) + "\n",
      "utf-8",
    );
    store.load();
    assert.equal(store.get("c1")?.forecastDaily, undefined);
  }),
);

// ------------------------------------------
// 📌 /subscribe ハンドラ
// ------------------------------------------
interface FakeSpec {
  subcommand: string;
  enabled?: boolean | null;
  location?: string | null;
}

interface ReplyPayload {
  content?: string;
  ephemeral?: boolean;
}

function fakeInteraction(spec: FakeSpec): {
  interaction: ChatInputCommandInteraction;
  replies: ReplyPayload[];
} {
  const replies: ReplyPayload[] = [];
  const interaction = {
    commandName: "subscribe",
    guildId: "g1",
    channelId: "c1",
    channel: { type: ChannelType.GuildText },
    memberPermissions: {
      has: (flag: bigint) => flag === PermissionFlagsBits.ManageChannels,
    },
    options: {
      getSubcommandGroup: () => "weather",
      getSubcommand: () => spec.subcommand,
      getBoolean: (name: string) =>
        name === "enabled" ? (spec.enabled ?? null) : null,
      getInteger: () => null,
      getString: (name: string) =>
        name === "location" ? (spec.location ?? null) : null,
    },
    reply: async (payload: ReplyPayload | string) => {
      replies.push(
        typeof payload === "string" ? { content: payload } : payload,
      );
    },
  };
  return {
    interaction: interaction as unknown as ChatInputCommandInteraction,
    replies,
  };
}

function makeCtx(store: SubscriptionStore): CommandContext {
  return {
    store,
    atlas: {} as CommandContext["atlas"],
    getMaster: () =>
      ({ index: [] }) as unknown as ReturnType<CommandContext["getMaster"]>,
    startedAt: Date.now(),
    getActiveCounts: () => ({ warning: 0, sediment: 0, heat: 0, lightning: 0, hazardRisk: 0, fdmaReport: 0, marineWarning: 0, outlook: 0, tide: 0, trafficAnomaly: 0 }),
    sender: { send: async () => "m1" } as unknown as CommandContext["sender"],
  };
}

test("定義: forecast-daily サブコマンドは enabled と location（オートコンプリート）を持つ", () => {
  interface OptJson {
    name: string;
    type: number;
    autocomplete?: boolean;
    required?: boolean;
    options?: OptJson[];
  }
  const json = commandDefinitions.map((c) => c.toJSON());
  const cmd = json.find((c) => c.name === "subscribe") as unknown as {
    options?: OptJson[];
  };
  const weather = (cmd.options ?? []).find((o) => o.name === "weather");
  const daily = (weather?.options ?? []).find(
    (o) => o.name === "forecast-daily",
  );
  assert.ok(daily);
  const enabled = (daily.options ?? []).find((o) => o.name === "enabled");
  assert.equal(enabled?.type, ApplicationCommandOptionType.Boolean);
  const location = (daily.options ?? []).find((o) => o.name === "location");
  assert.ok(location);
  assert.equal(location.type, ApplicationCommandOptionType.String);
  assert.equal(location.autocomplete, true);
  assert.notEqual(location.required, true);
});

test(
  "ハンドラ: 地点なし・保存済み地点なしで ON にしようとすると、状態を変えず指定を促す",
  withStore(async (store) => {
    const { interaction, replies } = fakeInteraction({
      subcommand: "forecast-daily",
    });
    await handleInteraction(interaction, makeCtx(store));
    assert.equal(replies.length, 1);
    assert.equal(replies[0].ephemeral, true);
    assert.ok(replies[0].content?.includes("地点の指定が必要です"));
    assert.equal(store.get("c1"), undefined);
  }),
);

test(
  "ハンドラ: 地点を指定して ON にすると保存され、応答に地点が出る",
  withStore(async (store) => {
    const { interaction, replies } = fakeInteraction({
      subcommand: "forecast-daily",
      location: "東京",
    });
    await handleInteraction(interaction, makeCtx(store));
    assert.deepEqual(store.get("c1")?.forecastDaily, { location: "東京" });
    assert.ok(
      replies[0].content?.includes("天気日報を ON にしました（地点: 東京）"),
    );
    assert.ok(replies[0].content?.includes("天気日報: ON（東京）"));
  }),
);

test(
  "ハンドラ: 地点の再指定で地点を変更でき、保存済み地点があれば地点なしでも維持される",
  withStore(async (store) => {
    store.upsert({
      guildId: "g1",
      channelId: "c1",
      forecastDaily: { location: "東京" },
    });
    const change = fakeInteraction({
      subcommand: "forecast-daily",
      location: "大阪",
    });
    await handleInteraction(change.interaction, makeCtx(store));
    assert.deepEqual(store.get("c1")?.forecastDaily, { location: "大阪" });
    assert.ok(
      change.replies[0].content?.includes(
        "天気日報の地点を 大阪 に変更しました",
      ),
    );
    const keep = fakeInteraction({
      subcommand: "forecast-daily",
      enabled: true,
    });
    await handleInteraction(keep.interaction, makeCtx(store));
    assert.deepEqual(store.get("c1")?.forecastDaily, { location: "大阪" });
  }),
);

test(
  "ハンドラ: 未知の地点は拒否し、状態を変えない",
  withStore(async (store) => {
    const { interaction, replies } = fakeInteraction({
      subcommand: "forecast-daily",
      location: "存在しない市",
    });
    await handleInteraction(interaction, makeCtx(store));
    assert.ok(replies[0].content?.includes("県庁所在地の一覧にありません"));
    assert.equal(store.get("c1"), undefined);
  }),
);

test(
  "ハンドラ: OFF は地点なしで解除でき、他の種別には触れない",
  withStore(async (store) => {
    store.upsert({
      guildId: "g1",
      channelId: "c1",
      notifyKinds: { warning: false },
      forecastDaily: { location: "東京" },
    });
    const { interaction, replies } = fakeInteraction({
      subcommand: "forecast-daily",
      enabled: false,
    });
    await handleInteraction(interaction, makeCtx(store));
    const sub = store.get("c1");
    assert.ok(sub);
    assert.equal(sub.forecastDaily, undefined);
    assert.equal(sub.notifyKinds.warning, false);
    assert.ok(replies[0].content?.includes("天気日報を OFF にしました"));
    assert.ok(replies[0].content?.includes("天気日報: OFF"));
  }),
);

test(
  "ハンドラ: list は天気日報の状態（地点つき）を表示する",
  withStore(async (store) => {
    store.upsert({
      guildId: "g1",
      channelId: "c1",
      forecastDaily: { location: "東京" },
    });
    const on = fakeInteraction({ subcommand: "list" });
    await handleInteraction(on.interaction, makeCtx(store));
    assert.ok(on.replies[0].content?.includes("天気日報: ON（東京）"));
    store.upsert({ guildId: "g1", channelId: "c1", forecastDaily: null });
    const off = fakeInteraction({ subcommand: "list" });
    await handleInteraction(off.interaction, makeCtx(store));
    assert.ok(off.replies[0].content?.includes("天気日報: OFF"));
  }),
);

// ------------------------------------------
// 🕐 スケジューラ
// ------------------------------------------
// JST 2026/12/08 07:05（投稿時刻を過ぎている）
const AFTER_SEVEN = new Date("2026-12-07T22:05:00.000Z");
// JST 2026/12/08 06:59（投稿時刻前）
const BEFORE_SEVEN = new Date("2026-12-07T21:59:00.000Z");

interface SentRecord {
  channelId: string;
  title: string | undefined;
  hasAttachment: boolean;
  attachmentSize?: { width: number; height: number };
}

function makeSender(failChannels: ReadonlySet<string> = new Set()): {
  sender: ChannelSender;
  sent: SentRecord[];
} {
  const sent: SentRecord[] = [];
  const sender: ChannelSender = {
    send: async (channelId: string, message: OutgoingMessage) => {
      if (failChannels.has(channelId))
        throw new Error("送信に失敗しました（テスト）");
      const data = message.attachment?.data;
      sent.push({
        channelId,
        title: message.embed.toJSON().title,
        hasAttachment: message.attachment !== undefined,
        // 📌 PNG の IHDR（幅・高さはバイト 16〜23 のビッグエンディアン。
        // 実物でないスタブ画像では読まない）
        attachmentSize:
          data && data.length >= 24
            ? { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
            : undefined,
      });
      return "m1";
    },
    edit: async () => {},
  };
  return { sender, sent };
}

function seededStore(dir: string): SubscriptionStore {
  const store = new SubscriptionStore(join(dir, "subscriptions.json"));
  store.load();
  store.upsert({
    guildId: "g1",
    channelId: "c1",
    forecastDaily: { location: "東京" },
  });
  store.upsert({
    guildId: "g1",
    channelId: "c2",
    forecastDaily: { location: "大阪" },
  });
  store.upsert({
    guildId: "g1",
    channelId: "c3",
    notifyKinds: { quake: true },
  });
  return store;
}

function withSchedulerDir(
  fn: (dir: string) => Promise<void>,
): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "atlasbot-forecast-daily-sched-"));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test(
  "スケジューラ: 07:00 JST 前は投稿しない",
  withSchedulerDir(async (dir) => {
    const store = seededStore(dir);
    const { sender, sent } = makeSender();
    const scheduler = new ForecastDailyScheduler({
      store,
      sender,
      getForecast: async (capital) => fixtureForecast(capital),
      buildImage: async () => Buffer.from("png"),
      now: () => BEFORE_SEVEN,
    });
    await scheduler.tick();
    assert.deepEqual(sent, []);
  }),
);

test(
  "スケジューラ: 有効なチャンネルだけへ投稿し、標題は天気日報（地点）になる",
  withSchedulerDir(async (dir) => {
    const store = seededStore(dir);
    const { sender, sent } = makeSender();
    const scheduler = new ForecastDailyScheduler({
      store,
      sender,
      getForecast: async (capital) => fixtureForecast(capital),
      buildImage: async () => Buffer.from("png"),
      now: () => AFTER_SEVEN,
    });
    await scheduler.tick();
    assert.deepEqual(
      sent.map((s) => s.channelId),
      ["c1", "c2"],
    );
    assert.equal(sent[0].title, "天気日報（東京）");
    assert.equal(sent[1].title, "天気日報（大阪）");
    assert.ok(sent.every((s) => s.hasAttachment));
    // 📌 同じ日にもう一度 tick しても再送しない
    await scheduler.tick();
    assert.equal(sent.length, 2);
  }),
);

test(
  "スケジューラ: 送信に失敗したチャンネルがあっても他は投稿される",
  withSchedulerDir(async (dir) => {
    const store = seededStore(dir);
    const { sender, sent } = makeSender(new Set(["c1"]));
    const logs: string[] = [];
    const scheduler = new ForecastDailyScheduler({
      store,
      sender,
      getForecast: async (capital) => fixtureForecast(capital),
      buildImage: async () => Buffer.from("png"),
      log: (m) => logs.push(m),
      now: () => AFTER_SEVEN,
    });
    await scheduler.tick();
    assert.deepEqual(
      sent.map((s) => s.channelId),
      ["c2"],
    );
    assert.ok(
      logs.some(
        (m) => m.includes("天気日報の送信に失敗しました") && m.includes("c1"),
      ),
    );
  }),
);

test(
  "スケジューラ: 全情報源が取得できない地点はスキップする",
  withSchedulerDir(async (dir) => {
    const store = seededStore(dir);
    const { sender, sent } = makeSender();
    const logs: string[] = [];
    const scheduler = new ForecastDailyScheduler({
      store,
      sender,
      getForecast: async (capital) =>
        capital.city === "東京"
          ? emptyForecast(capital)
          : fixtureForecast(capital),
      buildImage: async () => Buffer.from("png"),
      log: (m) => logs.push(m),
      now: () => AFTER_SEVEN,
    });
    await scheduler.tick();
    assert.deepEqual(
      sent.map((s) => s.channelId),
      ["c2"],
    );
    assert.ok(
      logs.some(
        (m) => m.includes("天気日報をスキップしました") && m.includes("c1"),
      ),
    );
  }),
);

test(
  "スケジューラ: 表画像の生成に失敗しても Embed のみで投稿する",
  withSchedulerDir(async (dir) => {
    const store = seededStore(dir);
    const { sender, sent } = makeSender();
    const scheduler = new ForecastDailyScheduler({
      store,
      sender,
      getForecast: async (capital) => fixtureForecast(capital),
      buildImage: async () => {
        throw new Error("生成に失敗しました（テスト）");
      },
      now: () => AFTER_SEVEN,
    });
    await scheduler.tick();
    assert.equal(sent.length, 2);
    assert.ok(sent.every((s) => !s.hasAttachment));
  }),
);

test(
  "スケジューラ: 投稿は Embed 1件＋単一地点のコンパクトな表画像1枚だけ（長くしない）",
  withSchedulerDir(async (dir) => {
    const store = seededStore(dir);
    const { sender, sent } = makeSender();
    // 📌 buildImage は差し替えず、実物の表画像生成（/forecast と
    // 同じ 1280 幅の単一地点表）を通す
    const scheduler = new ForecastDailyScheduler({
      store,
      sender,
      getForecast: async (capital) => fixtureForecast(capital),
      now: () => AFTER_SEVEN,
    });
    await scheduler.tick();
    // 📌 有効チャンネルごとに投稿はちょうど1件（追加の要約
    // メッセージなどは送らない）
    assert.equal(sent.length, 2);
    for (const record of sent) {
      assert.ok(record.hasAttachment);
      assert.equal(record.attachmentSize?.width, 1280);
      // 📌 高さは縦積みレイアウト（今日の節→明日の節、天気
      // 27px）のため単一地点表より高くなる（東京フィクスチャで
      // 946px）。上限は 1000。投稿が Embed 1件＋画像1枚だけという
      // 分量制約自体は不変
      assert.ok((record.attachmentSize?.height ?? 9999) <= 1000);
      assert.ok((record.attachmentSize?.height ?? 0) >= 400);
    }
  }),
);

test(
  "スケジューラ: 投稿済み日付は stateFile から復元され、再起動後に再送しない",
  withSchedulerDir(async (dir) => {
    const store = seededStore(dir);
    const stateFile = forecastDailyStatePath(join(dir, "subscriptions.json"));
    const first = makeSender();
    const scheduler1 = new ForecastDailyScheduler({
      store,
      sender: first.sender,
      getForecast: async (capital) => fixtureForecast(capital),
      buildImage: async () => Buffer.from("png"),
      now: () => AFTER_SEVEN,
      stateFile,
    });
    await scheduler1.tick();
    assert.equal(first.sent.length, 2);
    const second = makeSender();
    const scheduler2 = new ForecastDailyScheduler({
      store,
      sender: second.sender,
      getForecast: async (capital) => fixtureForecast(capital),
      buildImage: async () => Buffer.from("png"),
      now: () => AFTER_SEVEN,
      stateFile,
    });
    await scheduler2.tick();
    assert.deepEqual(second.sent, []);
  }),
);
