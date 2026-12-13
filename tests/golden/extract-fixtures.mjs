// ==========================================
// 🧰 ゴールデン回帰用フィクスチャの抽出スクリプト
// ==========================================
// 📌 tests/golden/fixtures/ のマスター抜粋は、ハブ（ATLAS）が
// Bot へ配布しているマスターデータの実物から、ゴールデン
// フレームに必要な範囲だけを機械的に切り出したもの。手入力や
// 推測で作ったデータは混ぜない（フィクスチャは実データのみ）。
//
// 使い方:
//   node tests/golden/extract-fixtures.mjs <マスターのディレクトリ>
//   （ディレクトリには stations.json / station-prefs.json /
//     eew-polygons.json / municipality-polygons.json /
//     municipalities.json / tsunami-zones.json /
//     tsunami-zone-coastline.json / rivers.json /
//     marine-areas.json が要る）
// 抽出後にゴールデン画像へ影響が出た場合は、変更内容を確認して
// から UPDATE_GOLDENS=1 で再生成すること（README.md 参照）。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const masterDir = process.argv[2];
if (!masterDir) {
  console.error("usage: node tests/golden/extract-fixtures.mjs <master-dir>");
  process.exit(1);
}
const outDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const load = (name) => JSON.parse(readFileSync(join(masterDir, name), "utf8"));
const save = (name, data) => {
  writeFileSync(join(outDir, name), `${JSON.stringify(data, null, 1)}\n`);
  console.log(name, JSON.stringify(data).length, "bytes");
};

// 📍 北海道の震度観測点（EEW の地域代表点の導出に使う）
// station-prefs で北海道に属する観測点だけを、マスターの並びの
// まま切り出す
const stations = load("stations.json").stations;
const prefs = load("station-prefs.json").prefs;
const hokkaidoStations = stations.filter((s) => prefs[s.addr] === "北海道");
const hokkaidoPrefs = {};
for (const s of hokkaidoStations) hokkaidoPrefs[s.addr] = prefs[s.addr];
save("hokkaido-stations.json", { stations: hokkaidoStations, stationPrefs: hokkaidoPrefs });

// 📍 熊本県の震度観測点（2026-12-09 18:10 天草・芦北 M2.6 の
// 実イベントのゴールデンで使う。北海道と同じ切り出し方）
const kumamotoStations = stations.filter((s) => prefs[s.addr] === "熊本県");
const kumamotoPrefs = {};
for (const s of kumamotoStations) kumamotoPrefs[s.addr] = prefs[s.addr];
save("kumamoto-stations.json", { stations: kumamotoStations, stationPrefs: kumamotoPrefs });

// 🗾 EEW 細分区域ポリゴン（ゴールデンフレームで使う区域だけ）
const regionNames = [
  "根室地方北部",
  "根室地方中部",
  "根室地方南部",
  "釧路地方中南部",
  "日高地方西部",
  "日高地方中部",
  "日高地方東部",
  "上川地方北部",
  "上川地方中部",
  "上川地方南部",
  "群馬県南部",
  "群馬県北部",
  "熊本県天草・芦北",
];
const allRegions = load("eew-polygons.json").regions;
const regions = {};
for (const name of regionNames) {
  if (!allRegions[name]) throw new Error(`region not found: ${name}`);
  regions[name] = allRegions[name];
}
save("regions-excerpt.json", regions);

// 🏙️ 市区町村ポリゴン（日高・根室の両フレームを覆う範囲と外接
// 矩形が交差するもの）
const FRAME = { minLon: 140.5, maxLon: 146.3, minLat: 41.7, maxLat: 44.4 };
const allMunis = load("municipality-polygons.json").municipalities;
const munis = {};
for (const [code, m] of Object.entries(allMunis)) {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const poly of m.polygons) {
    for (const ring of poly) {
      for (const [x, y] of ring) {
        if (x < minLon) minLon = x;
        if (x > maxLon) maxLon = x;
        if (y < minLat) minLat = y;
        if (y > maxLat) maxLat = y;
      }
    }
  }
  if (maxLon >= FRAME.minLon && minLon <= FRAME.maxLon && maxLat >= FRAME.minLat && minLat <= FRAME.maxLat) {
    munis[code] = m;
  }
}
save("municipalities-excerpt.json", { municipalities: munis });

// 🌧️ 市区町村ポリゴン・代表点（危険度分布の熊本フレーム用）。
// ポリゴンは熊本県の画角と外接矩形が交差するもの、代表点は
// 熊本県（prefCode 43）の全件を切り出す
const FRAME_KUMAMOTO = { minLon: 129.8, maxLon: 131.4, minLat: 31.9, maxLat: 33.4 };
const kumamotoMunis = {};
for (const [code, m] of Object.entries(allMunis)) {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const poly of m.polygons) {
    for (const ring of poly) {
      for (const [x, y] of ring) {
        if (x < minLon) minLon = x;
        if (x > maxLon) maxLon = x;
        if (y < minLat) minLat = y;
        if (y > maxLat) maxLat = y;
      }
    }
  }
  if (maxLon >= FRAME_KUMAMOTO.minLon && minLon <= FRAME_KUMAMOTO.maxLon && maxLat >= FRAME_KUMAMOTO.minLat && minLat <= FRAME_KUMAMOTO.maxLat) {
    kumamotoMunis[code] = m;
  }
}
save("municipality-polygons-kumamoto-excerpt.json", { municipalities: kumamotoMunis });

const allPoints = load("municipalities.json").municipalities;
const kumamotoPoints = {};
for (const [code, e] of Object.entries(allPoints)) {
  if (e.prefCode === "43") kumamotoPoints[code] = e;
}
save("municipalities-kumamoto.json", { municipalities: kumamotoPoints });

// 🌊 津波予報区の代表座標と海岸線（三陸フレームの区域）
const zoneNames = ["岩手県", "宮城県", "福島県"];
const allZones = load("tsunami-zones.json").zones;
const zones = {};
for (const name of zoneNames) {
  if (!allZones[name]) throw new Error(`zone not found: ${name}`);
  zones[name] = allZones[name];
}
save("tsunami-zones-excerpt.json", { zones });

// 🌊 海岸線は予報区コードがキー
const allCoast = load("tsunami-zone-coastline.json").zones;
const coast = {};
for (const name of zoneNames) {
  const code = String(allZones[name].code);
  if (!allCoast[code]) throw new Error(`coastline not found: ${name} (${code})`);
  coast[code] = allCoast[code];
}
save("tsunami-coastline-excerpt.json", { zones: coast });

// 🏞️ 河川線（多摩川。川の防災情報の実フィクスチャの対象河川）
const allRivers = load("rivers.json").rivers;
if (!allRivers["多摩川"]) throw new Error("river not found: 多摩川");
save("rivers-tamagawa.json", { rivers: { "多摩川": allRivers["多摩川"] } });

// 🚢 地方海上予報区ポリゴン（長崎フレームの4海域。海上警報・
// 海上予報のゴールデンで使う）
const marineAreaNames = ["長崎西海上", "済州島西海上", "女島南西海上", "九州西方海上"];
const allMarineAreas = load("marine-areas.json").areas;
const marineAreas = {};
for (const [code, entry] of Object.entries(allMarineAreas)) {
  if (marineAreaNames.includes(entry.name)) marineAreas[code] = entry;
}
if (Object.keys(marineAreas).length !== marineAreaNames.length) {
  throw new Error("marine areas not found");
}
save("marine-areas-nagasaki.json", { areas: marineAreas });
