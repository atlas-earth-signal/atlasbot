// ==========================================
// 🧪 自前描画の下地（タイル不使用）の回帰テスト
// ==========================================
// 📌 レポート図の下地は自前描画の簡易行政地図（境界データ）で、
// 外部タイルのライブ取得は行わない。完了定義は「タイルホストへ
// 到達できない環境でも全地図が描けること」。ここでは fetch を
// 全面禁止（呼ばれたら記録して例外）にした状態で主要ビルダーを
// 描き、PNG が返ることと fetch が一切呼ばれないことを固定する。
import assert from "node:assert/strict";
import test from "node:test";
import { buildStationCoordIndex } from "../src/domain/master.js";
import { buildQuakeMapPng } from "../src/render/maps/quake-map.js";
import { buildTsunamiMapPng } from "../src/render/maps/tsunami-map.js";
import { buildTyphoonMapPng } from "../src/render/maps/typhoon-map.js";
import { buildVolcanoMapPng, type VolcanoesMaster } from "../src/render/maps/volcano-map.js";
import { sampleQuakeEvent, sampleTsunamiEvent } from "../src/discord/samples.js";
import type { TyphoonEvent, VolcanoEvent } from "../src/domain/types.js";

const TSUNAMI_ZONES = {
  "岩手県沿岸": { code: 1, lat: 39.0, lon: 141.9, stations: 5 },
  "宮城県沿岸": { code: 2, lat: 38.3, lon: 141.0, stations: 6 },
  "福島県沿岸": { code: 3, lat: 37.5, lon: 141.0, stations: 4 },
  "茨城県沿岸": { code: 4, lat: 36.5, lon: 140.7, stations: 3 },
  "千葉県九十九里・外房": { code: 5, lat: 35.3, lon: 140.4, stations: 3 },
  "相模湾・三浦半島": { code: 6, lat: 35.2, lon: 139.6, stations: 2 },
  "静岡県沿岸": { code: 7, lat: 34.9, lon: 138.9, stations: 4 },
};

function typhoonEvent(): TyphoonEvent {
  return {
    source: "jma-xml",
    sources: ["jma-xml"],
    receivedAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
    kind: "typhoon",
    key: "typhoon:10",
    number: "10",
    name: "台風第10号",
    englishName: "SANBA",
    lat: 20.5,
    lon: 130.0,
    pressureHpa: 985,
    maxWindMs: 35,
    lines: ["・台風第10号"],
    fields: {
      englishName: "SANBA",
      maxWindSpeed: 35,
      name: "台風第10号",
      position: "北緯20.5度 東経130.0度付近",
      pressure: 985,
      typhoonNumber: "10",
    },
    time: "",
  } as TyphoonEvent;
}

const VOLCANOES: VolcanoesMaster["volcanoes"] = [
  { name: "霧島山（新燃岳）", lat: 31.934, lon: 130.763 },
  { name: "桜島", lat: 31.593, lon: 130.657 },
  { name: "浅間山", lat: 36.406, lon: 138.523 },
];

function volcanoEvent(): VolcanoEvent {
  return {
    kind: "volcano",
    key: "volcano:霧島山（新燃岳）:降灰予報:2026-11-30T11:00:00+09:00",
    source: "jma-xml",
    sources: ["jma-xml"],
    receivedAt: "2026-11-30T02:00:00.000Z",
    updatedAt: "2026-11-30T02:00:00.000Z",
    volcanoName: "霧島山（新燃岳）",
    category: "降灰予報",
    level: 2,
    levelName: "火口周辺規制",
    areas: ["宮崎県宮崎市", "宮崎県都城市", "鹿児島県霧島市"],
    reportDatetime: "2026-11-30T11:00:00+09:00",
    time: "2026-11-30T11:00:00+09:00",
    title: "火山名　霧島山（新燃岳）　降灰予報（定時）",
    headline: "現在、霧島山（新燃岳）は噴火警戒レベル２（火口周辺規制）です。",
    text: "",
  } as VolcanoEvent;
}

// 🚫 fetch を全面禁止にする（タイルホスト遮断の再現）。
// 呼ばれた URL を記録し、必ず例外を投げる
async function withFetchForbidden<T>(fn: () => Promise<T>): Promise<{ out: T; calls: string[] }> {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    calls.push(String(input));
    throw new Error("fetch forbidden in self-drawn basemap test");
  }) as typeof fetch;
  try {
    return { out: await fn(), calls };
  } finally {
    globalThis.fetch = original;
  }
}

function assertPng(png: Buffer | null): void {
  assert.ok(png, "PNG が返らない");
  assert.equal(png.subarray(0, 4).toString("hex"), "89504e47");
  assert.equal(png.readUInt32BE(16), 1280);
  assert.equal(png.readUInt32BE(20), 720);
}

test("自前下地: fetch 全面禁止でも主要ビルダーが描画でき、fetch も呼ばれない", async () => {
  const { calls } = await withFetchForbidden(async () => {
    assertPng(await buildQuakeMapPng(sampleQuakeEvent(), buildStationCoordIndex([])));
    assertPng(await buildTsunamiMapPng(sampleTsunamiEvent(), TSUNAMI_ZONES, null));
    assertPng(await buildTyphoonMapPng(typhoonEvent()));
    assertPng(await buildVolcanoMapPng(volcanoEvent(), VOLCANOES));
    return null;
  });
  assert.deepEqual(calls, [], `fetch が呼ばれた: ${calls.join(", ")}`);
});

test("自前下地: 台湾の国外地震（高精度レイヤー側）も fetch なしで描ける", async () => {
  // 📌 台湾は台湾公式の行政界レイヤーで描く
  const taiwan = {
    ...sampleQuakeEvent(),
    foreign: true,
    hypocenter: "台湾・宜蘭県沖",
    lat: 24.25,
    lon: 121.68,
    points: [],
  };
  const { out, calls } = await withFetchForbidden(() =>
    buildQuakeMapPng(taiwan, buildStationCoordIndex([])),
  );
  assertPng(out);
  assert.deepEqual(calls, [], `fetch が呼ばれた: ${calls.join(", ")}`);
});
