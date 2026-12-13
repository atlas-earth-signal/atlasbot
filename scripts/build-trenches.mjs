// ==========================================
// 海溝線データ（assets/trenches.json）の生成スクリプト
// ==========================================
// 目的: レポート地図の海溝オーバーレイに使う海溝・沈み込み帯の
// ポリラインを、PB2002 プレート境界モデルから抽出して生成する。
// 実行時にネットワーク取得は行わず、このスクリプトで事前に生成
// した資産をリポジトリへ同梱する（描画側は資産を読むだけ）。
//
// 出典: PB2002 — Bird, P. (2003) "An updated digital model of
// plate boundaries", Geochemistry, Geophysics, Geosystems, 4(3),
// 1027, doi:10.1029/2001GC000252。
// GeoJSON 変換版（Hugo Ahlenius / Nordpil、変換 csterling）を
// fraxen/tectonicplates から取得した（取得日: 2026-12-09）。
//   https://github.com/fraxen/tectonicplates
// ライセンス: Open Data Commons Attribution License (ODC-By)
// 1.0。帰属表示は CREDITS.md に記載する（同リポジトリの README /
// LICENSE.md も同じ条件を示している）。
//
// 抽出規則:
//   - PB2002_boundaries.json のうち properties.Type が
//     "subduction" のフィーチャ（65件。Bird のステップ分類で
//     全ステップ SUB の境界と一致する）だけを採る。
//   - 例外として境界 OK-PS（相模トラフ）を1件加える。Bird の
//     ステップ分類では OCB/CCB 混在で SUB ではないが、相模
//     トラフはフィリピン海プレートの沈み込み帯そのもので、
//     日本周辺の海溝ラベル（相模トラフ）を線の上に置くために
//     必要。判断の経緯は 
//   - 座標は小数3桁（約100m 精度）に丸める。原典の点列は
//     そもそも疎（全沈み込み帯で約1,300点）なため、間引きは
//     行わない。
//
// 使い方:
//   node scripts/build-trenches.mjs [--source <PB2002_boundaries.json のパス>]
//   --source を省略すると fraxen/tectonicplates の GitHub から
//   ダウンロードする。
//
// 生成物:
//   assets/trenches.json  { source, license, segments: [{ name, points }] }
//   points は [lon, lat] の列（他の同梱データと同じ向き）。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL =
  "https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json";
// 相模トラフとして例外的に加える境界名（上記ヘッダ参照）
const EXTRA_TRENCH_NAMES = new Set(["OK-PS"]);

function loadSource() {
  const idx = process.argv.indexOf("--source");
  if (idx >= 0) return JSON.parse(readFileSync(process.argv[idx + 1], "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "pb2002-"));
  const path = join(dir, "PB2002_boundaries.json");
  execFileSync("curl", ["-fsSL", "-o", path, SOURCE_URL], { stdio: "inherit" });
  return JSON.parse(readFileSync(path, "utf8"));
}

const round3 = (v) => Math.round(v * 1000) / 1000;

const fc = loadSource();
const segments = [];
for (const f of fc.features) {
  const name = f.properties?.Name ?? "";
  const isSubduction = f.properties?.Type === "subduction";
  if (!isSubduction && !EXTRA_TRENCH_NAMES.has(name)) continue;
  const coords = f.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) continue;
  const points = coords.map(([lon, lat]) => [round3(lon), round3(lat)]);
  segments.push({ name, points });
}

const out = {
  source:
    "PB2002 plate boundaries (Bird 2003), GeoJSON conversion by Hugo Ahlenius / Nordpil (fraxen/tectonicplates)",
  license: "Open Data Commons Attribution License (ODC-By) 1.0",
  segments,
};
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(root, "assets", "trenches.json");
writeFileSync(dest, JSON.stringify(out) + "\n");
const points = segments.reduce((n, s) => n + s.points.length, 0);
console.log(`wrote ${dest}: ${segments.length} segments, ${points} points`);
