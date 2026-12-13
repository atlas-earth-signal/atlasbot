// ==========================================
// 🧪 区域名の解決テスト（警報系の地図用）
// ==========================================
// 📌 一次細分区域名・府県予報区名から EEW 細分区域ポリゴンへの
// 解決規則を固定する。実イベントでの実測（警報 89 件中 87 件
// 解決・竜巻 49 件全件解決）は
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fillCreditSuffix,
  fillSpecForRegions,
  matchSubdivisions,
  mergePrimaryArea,
  normalizePrefName,
  prefRegionNames,
  primaryFallbackForCode,
  regionAnchors,
  resolveAreaRegions,
  resolveAreasWithPrimaryFallback,
  PRIMARY_AREA_CREDIT_SUFFIX,
  type PrimaryAreasMaster,
} from '../src/render/maps/area-fill.js';
import {EEW_REGION_CREDIT_SUFFIX} from '../src/render/maps/core.js';
import type {RegionPolygons} from '../src/render/maps/region-fill.js';

// 🗺️ テスト用の正方形ポリゴン（[経度, 緯度]）
function square(lon0: number, lat0: number, size = 1): [number, number][][][] {
  return [
    [
      [
        [lon0, lat0],
        [lon0 + size, lat0],
        [lon0 + size, lat0 + size],
        [lon0, lat0 + size],
        [lon0, lat0],
      ],
    ],
  ];
}

const REGIONS: RegionPolygons = {
  上川地方北部: {code: 1, pref: '北海道', polygons: square(142, 44)},
  上川地方中部: {code: 2, pref: '北海道', polygons: square(142, 43)},
  上川地方南部: {code: 3, pref: '北海道', polygons: square(142, 42)},
  石狩地方北部: {code: 4, pref: '北海道', polygons: square(141, 43)},
  空知地方: {code: 5, pref: '北海道', polygons: square(141.8, 43.2)},
  後志地方: {code: 6, pref: '北海道', polygons: square(140.5, 42.8)},
  石川県能登: {code: 7, pref: '石川県', polygons: square(136, 37)},
  石川県加賀: {code: 8, pref: '石川県', polygons: square(136, 36)},
  伊豆大島: {code: 9, pref: '東京都', polygons: square(139.3, 34.7, 0.3)},
  新島: {code: 10, pref: '東京都', polygons: square(139.2, 34.3, 0.3)},
  神津島: {code: 11, pref: '東京都', polygons: square(139.1, 34.2, 0.3)},
  三宅島: {code: 12, pref: '東京都', polygons: square(139.5, 34.1, 0.3)},
  八丈島: {code: 13, pref: '東京都', polygons: square(139.7, 33.1, 0.3)},
  三重県北部: {code: 14, pref: '三重県', polygons: square(136.5, 35)},
  三重県中部: {code: 15, pref: '三重県', polygons: square(136.5, 34.5)},
  宮城県北部: {code: 16, pref: '宮城県', polygons: square(141, 39)},
  宮城県中部: {code: 17, pref: '宮城県', polygons: square(141, 38.3)},
  宮城県南部: {code: 18, pref: '宮城県', polygons: square(141, 37.8)},
  京都府南部: {code: 19, pref: '京都', polygons: square(135.5, 34.8)},
  京都府北部: {code: 20, pref: '京都', polygons: square(135.3, 35.4)},
  福岡県北九州: {code: 21, pref: '福岡県', polygons: square(130.8, 33.8)},
  福岡県福岡: {code: 22, pref: '福岡県', polygons: square(130.3, 33.5)},
  福岡県筑豊: {code: 44, pref: '福岡県', polygons: square(130.7, 33.6)},
  福岡県筑後: {code: 45, pref: '福岡県', polygons: square(130.5, 33.2)},
  熊本県熊本: {code: 46, pref: '熊本県', polygons: square(130.7, 32.8)},
  熊本県阿蘇: {code: 47, pref: '熊本県', polygons: square(131, 32.9)},
  熊本県球磨: {code: 48, pref: '熊本県', polygons: square(130.8, 32.3)},
  熊本県天草・芦北: {code: 49, pref: '熊本県', polygons: square(130.2, 32.5)},
  鹿児島県薩摩: {code: 23, pref: '鹿児島県', polygons: square(130.5, 31.5)},
  鹿児島県大隅: {code: 24, pref: '鹿児島県', polygons: square(131, 31)},
  千葉県東部: {code: 25, pref: '千葉県', polygons: square(140.3, 35.5)},
  神奈川県東部: {code: 26, pref: '神奈川県', polygons: square(139.6, 35.4)},
  鹿児島県種子島: {
    code: 27,
    pref: '鹿児島県',
    polygons: square(130.9, 30.6, 0.4),
  },
  鹿児島県屋久島: {
    code: 28,
    pref: '鹿児島県',
    polygons: square(130.5, 30.3, 0.3),
  },
  長崎県北部: {code: 29, pref: '長崎県', polygons: square(129.8, 33.2)},
  長崎県南西部: {code: 30, pref: '長崎県', polygons: square(129.7, 32.7)},
  長崎県島原半島: {
    code: 31,
    pref: '長崎県',
    polygons: square(130.2, 32.7, 0.4),
  },
  長崎県壱岐: {code: 32, pref: '長崎県', polygons: square(129.7, 33.8, 0.3)},
  長崎県対馬: {code: 33, pref: '長崎県', polygons: square(129.3, 34.2, 0.4)},
  長崎県五島: {code: 34, pref: '長崎県', polygons: square(128.9, 32.7, 0.4)},
  広島県北部: {code: 35, pref: '広島県', polygons: square(132.7, 34.8)},
  広島県南東部: {code: 36, pref: '広島県', polygons: square(133.2, 34.3, 0.6)},
  広島県南西部: {code: 37, pref: '広島県', polygons: square(132.2, 34.2, 0.6)},
  兵庫県北部: {code: 38, pref: '兵庫県', polygons: square(134.8, 35.3)},
  兵庫県南東部: {code: 39, pref: '兵庫県', polygons: square(135.3, 34.6, 0.5)},
  兵庫県南西部: {code: 40, pref: '兵庫県', polygons: square(134.6, 34.7, 0.5)},
  兵庫県淡路島: {code: 41, pref: '兵庫県', polygons: square(134.8, 34.2, 0.4)},
  奈良県: {code: 42, pref: '奈良県', polygons: square(135.8, 34.3, 0.8)},
  小笠原: {code: 43, pref: '東京都', polygons: square(142.2, 27.1, 0.3)},
};

test('normalizePrefName: 県/府/都だけを落とし、北海道はそのまま', () => {
  assert.equal(normalizePrefName('京都府'), '京都');
  assert.equal(normalizePrefName('東京都'), '東京');
  assert.equal(normalizePrefName('石川県'), '石川');
  assert.equal(normalizePrefName('北海道'), '北海道');
});

test('prefRegionNames: マスター側の接尾辞欠落（京都）でも引ける', () => {
  assert.deepEqual(prefRegionNames(REGIONS, '京都府').sort(), [
    '京都府北部',
    '京都府南部',
  ]);
  assert.deepEqual(prefRegionNames(REGIONS, '北海道').length, 6);
  assert.deepEqual(prefRegionNames(REGIONS, '存在しない県'), []);
});

test('matchSubdivisions: 一次細分区域名を同県内の細分区域へ束ねる', () => {
  assert.deepEqual(matchSubdivisions(REGIONS, '北海道', '上川地方').sort(), [
    '上川地方中部',
    '上川地方北部',
    '上川地方南部',
  ]);
  // 📌 区域キーが「石川県能登」の形でも部分一致で引ける
  assert.deepEqual(matchSubdivisions(REGIONS, '石川県', '能登'), [
    '石川県能登',
  ]);
  // 📌 「地方」を落とした形でも引ける
  assert.deepEqual(matchSubdivisions(REGIONS, '福岡県', '北九州地方'), [
    '福岡県北九州',
  ]);
});

test('matchSubdivisions: 別名表（伊豆諸島・三重県北中部）', () => {
  assert.deepEqual(
    matchSubdivisions(REGIONS, '東京都', '伊豆諸島北部').sort(),
    ['伊豆大島', '新島', '神津島'],
  );
  assert.deepEqual(
    matchSubdivisions(REGIONS, '東京都', '伊豆諸島南部').sort(),
    ['三宅島', '八丈島'],
  );
  assert.deepEqual(matchSubdivisions(REGIONS, '三重県', '北中部').sort(), [
    '三重県中部',
    '三重県北部',
  ]);
});

test('matchSubdivisions: EEW 区域に無い区分（宮城県東部・西部）は空（縮退用）', () => {
  assert.deepEqual(matchSubdivisions(REGIONS, '宮城県', '東部'), []);
  assert.deepEqual(matchSubdivisions(REGIONS, '宮城県', '西部'), []);
});

test('matchSubdivisions: 「・」複合名は各部を解決して束ねる（実イベントの形）', () => {
  // 📌 2026-11-30 の実イベント（VPWW53 由来）: areaCode 460030
  assert.deepEqual(
    matchSubdivisions(REGIONS, '鹿児島県', '種子島・屋久島地方').sort(),
    ['鹿児島県屋久島', '鹿児島県種子島'],
  );
  // 📌 2026-11-30 の実イベント: areaCode 420030
  assert.deepEqual(matchSubdivisions(REGIONS, '長崎県', '壱岐・対馬').sort(), [
    '長崎県壱岐',
    '長崎県対馬',
  ]);
  // 📌 一部でも引けない複合名は採用しない（部分的な塗りで誤認させない）
  assert.deepEqual(
    matchSubdivisions(REGIONS, '鹿児島県', '種子島・存在しない島地方'),
    [],
  );
});

test('matchSubdivisions: 一次細分区域の束の対応表（南部・小笠原諸島）', () => {
  assert.deepEqual(matchSubdivisions(REGIONS, '長崎県', '南部').sort(), [
    '長崎県南西部',
    '長崎県島原半島',
  ]);
  assert.deepEqual(matchSubdivisions(REGIONS, '広島県', '南部').sort(), [
    '広島県南東部',
    '広島県南西部',
  ]);
  assert.deepEqual(matchSubdivisions(REGIONS, '兵庫県', '南部').sort(), [
    '兵庫県南東部',
    '兵庫県南西部',
    '兵庫県淡路島',
  ]);
  assert.deepEqual(matchSubdivisions(REGIONS, '東京都', '小笠原諸島'), [
    '小笠原',
  ]);
  // 📌 束の対応はイベントの都道府県の候補だけに限る（上の各
  // deepEqual が、他県の区域が混ざらないことの固定も兼ねる）
});

test('matchSubdivisions: 県名と同名の一次細分区域は県名接頭辞で膨らまない（福岡地方・熊本地方）', () => {
  // 📌 「地方」を落とした形（福岡・熊本）が県名（福岡県・熊本県）
  // の接頭辞でもあるため、前方一致が同県の全区域に当たって塗り
  // すぎていた。末尾一致（県名を除いた部分の完全一致）で、その
  // 区域だけに確定することを固定する
  assert.deepEqual(matchSubdivisions(REGIONS, '福岡県', '福岡地方'), [
    '福岡県福岡',
  ]);
  assert.deepEqual(matchSubdivisions(REGIONS, '熊本県', '熊本地方'), [
    '熊本県熊本',
  ]);
  // 📌 同県の他の一次細分区域は個別に引ける
  assert.deepEqual(matchSubdivisions(REGIONS, '福岡県', '筑豊地方'), [
    '福岡県筑豊',
  ]);
  assert.deepEqual(matchSubdivisions(REGIONS, '福岡県', '筑後地方'), [
    '福岡県筑後',
  ]);
  assert.deepEqual(matchSubdivisions(REGIONS, '熊本県', '阿蘇地方'), [
    '熊本県阿蘇',
  ]);
  assert.deepEqual(matchSubdivisions(REGIONS, '熊本県', '球磨地方'), [
    '熊本県球磨',
  ]);
  assert.deepEqual(matchSubdivisions(REGIONS, '熊本県', '天草・芦北地方'), [
    '熊本県天草・芦北',
  ]);
});

test('matchSubdivisions: EEW 区域が1つだけの県はその区域が粒度（奈良県）', () => {
  // 📌 2026-11-30 の実イベント: areaCode 290020（南部）/ 290010（北部）。
  // 奈良県は EEW 区域が都道府県全体の1区域しか無い
  assert.deepEqual(matchSubdivisions(REGIONS, '奈良県', '南部'), ['奈良県']);
  assert.deepEqual(matchSubdivisions(REGIONS, '奈良県', '北部'), ['奈良県']);
});

test('resolveAreaRegions: 都道府県名は全区域、注記は落とす', () => {
  assert.deepEqual(resolveAreaRegions(REGIONS, '石川県').sort(), [
    '石川県加賀',
    '石川県能登',
  ]);
  assert.deepEqual(
    resolveAreaRegions(REGIONS, '鹿児島県（奄美地方除く）').sort(),
    ['鹿児島県大隅', '鹿児島県屋久島', '鹿児島県種子島', '鹿児島県薩摩'],
  );
});

test('resolveAreaRegions: 複合名（石狩・空知・後志地方）を分解して束ねる', () => {
  const hit = resolveAreaRegions(REGIONS, '石狩・空知・後志地方');
  assert.ok(hit.includes('石狩地方北部'));
  assert.ok(hit.includes('空知地方'));
  assert.ok(hit.includes('後志地方'));
});

test('resolveAreaRegions: 細分区域名は単一県に収まる場合だけ採用する', () => {
  assert.deepEqual(resolveAreaRegions(REGIONS, '能登'), ['石川県能登']);
  // 📌 「東部」は千葉県・神奈川県の両方にあり県を特定できない
  // ため採用しない（関係ない県を塗らないための規則）
  assert.deepEqual(resolveAreaRegions(REGIONS, '東部'), []);
  assert.deepEqual(resolveAreaRegions(REGIONS, '存在しない地方'), []);
  assert.deepEqual(resolveAreaRegions(REGIONS, '伊豆諸島南部').sort(), [
    '三宅島',
    '八丈島',
  ]);
});

test('fillSpecForRegions: 単色の塗り指定を作り、空なら null', () => {
  const spec = fillSpecForRegions(
    REGIONS,
    ['石川県能登', '存在しない区域'],
    '#d32f2f',
  );
  assert.ok(spec);
  assert.deepEqual([...spec.scaleByName.keys()], ['石川県能登']);
  assert.equal(spec.colorByName?.get('石川県能登'), '#d32f2f');
  assert.equal(fillSpecForRegions(REGIONS, [], '#d32f2f'), null);
  assert.equal(
    fillSpecForRegions(REGIONS, ['存在しない区域'], '#d32f2f'),
    null,
  );
});

test('regionAnchors: 区域群の外接矩形の四隅を返す', () => {
  const anchors = regionAnchors(REGIONS, ['石川県能登', '石川県加賀']);
  assert.equal(anchors.length, 4);
  const lats = anchors.map(a => a.lat);
  const lons = anchors.map(a => a.lon);
  assert.equal(Math.min(...lats), 36);
  assert.equal(Math.max(...lats), 38);
  assert.equal(Math.min(...lons), 136);
  assert.equal(Math.max(...lons), 137);
  assert.deepEqual(regionAnchors(REGIONS, []), []);
});

// ------------------------------------------
// 🗾 一次細分区域ポリゴン (primary-areas) による最終段のテスト
// ------------------------------------------
// 📌 名前解決で引けない区域 (宮城県東部・西部) だけを、区域
// コード/正式名で引く最終段。現在解決できている区域の結果が
// 変わらないこともここで固定する
const PRIMARY: PrimaryAreasMaster = {
  areas: {
    '040010': {name: '東部', pref: '宮城県', polygons: square(140.8, 38)},
    '040020': {name: '西部', pref: '宮城県', polygons: square(140.3, 37.9)},
    '012010': {name: '上川地方', pref: '北海道', polygons: square(142, 41)},
  },
};

test('primaryFallbackForCode: コードで引き、合体した表とキーを返す', () => {
  const hit = primaryFallbackForCode(REGIONS, PRIMARY, '040010');
  assert.ok(hit);
  assert.equal(hit.key, '宮城県東部');
  assert.equal(hit.regions['宮城県東部'].code, 40010);
  assert.equal(hit.regions['宮城県東部'].pref, '宮城県');
  // 📌 元の表は変更しない
  assert.equal('宮城県東部' in REGIONS, false);
});

test('primaryFallbackForCode: 未収録コード・マスター無しは null', () => {
  assert.equal(primaryFallbackForCode(REGIONS, PRIMARY, '999999'), null);
  assert.equal(primaryFallbackForCode(REGIONS, null, '040010'), null);
  assert.equal(primaryFallbackForCode(REGIONS, undefined, '040010'), null);
});

test('mergePrimaryArea: 表示キーが EEW 区域と衝突したら合体しない', () => {
  const withEast: RegionPolygons = {
    ...REGIONS,
    宮城県東部: {code: 99, pref: '宮城県', polygons: square(141, 38)},
  };
  assert.equal(
    mergePrimaryArea(withEast, '040010', PRIMARY.areas['040010']),
    null,
  );
  assert.equal(primaryFallbackForCode(withEast, PRIMARY, '040010'), null);
  // 📌 ポリゴンが空の区域も合体しない
  assert.equal(
    mergePrimaryArea(REGIONS, '040020', {
      name: '西部',
      pref: '宮城県',
      polygons: [],
    }),
    null,
  );
});

test('resolveAreasWithPrimaryFallback: 宮城県東部は正式名で最終段が引く', () => {
  const r = resolveAreasWithPrimaryFallback(REGIONS, PRIMARY, ['宮城県東部']);
  assert.deepEqual(r.matched, ['宮城県東部']);
  assert.equal(r.usedPrimary, true);
  assert.equal(r.usedEew, false);
  // 📌 マスターが無ければ引けないまま
  const none = resolveAreasWithPrimaryFallback(REGIONS, null, ['宮城県東部']);
  assert.deepEqual(none.matched, []);
  assert.equal(none.usedPrimary, false);
});

test('resolveAreasWithPrimaryFallback: 名前解決できる区域は最終段を使わない', () => {
  // 📌 上川地方は EEW 区域名で解決する。マスター側に同名の
  // 一次細分区域 (012010) があっても結果は
  const r = resolveAreasWithPrimaryFallback(REGIONS, PRIMARY, ['上川地方']);
  assert.deepEqual(r.matched.sort(), [
    '上川地方中部',
    '上川地方北部',
    '上川地方南部',
  ]);
  assert.equal(r.usedPrimary, false);
  assert.equal(r.usedEew, true);
  assert.equal(r.regions, REGIONS);
});

test('resolveAreasWithPrimaryFallback: 混在リストでは両方の印が立つ', () => {
  const r = resolveAreasWithPrimaryFallback(REGIONS, PRIMARY, [
    '宮城県西部',
    '上川地方',
  ]);
  assert.ok(r.matched.includes('宮城県西部'));
  assert.ok(r.matched.includes('上川地方北部'));
  assert.equal(r.usedPrimary, true);
  assert.equal(r.usedEew, true);
});

test('fillCreditSuffix: 使った出典に応じて切り替わる', () => {
  assert.equal(fillCreditSuffix(true, false), undefined);
  assert.equal(fillCreditSuffix(false, false), undefined);
  assert.equal(fillCreditSuffix(false, true), PRIMARY_AREA_CREDIT_SUFFIX);
  const both = fillCreditSuffix(true, true);
  assert.ok(both?.includes('NII Geoshape'));
  assert.ok(both?.includes('気象庁 予報区等GISデータ'));
});

test('警報系の区域クレジット: フッターは短い出典名だけ（フッター短名ルール）', () => {
  // 📌 正式な帰属表示は CREDITS.md が正で、長文の帰属文や
  // ライセンス名は地図フッターへ出さない（PR #99 の市区町村
  // ポリゴンと同じ扱いを警報系にも広げたもの）
  assert.equal(PRIMARY_AREA_CREDIT_SUFFIX, '／区域：気象庁 予報区等GISデータ');
  assert.equal(EEW_REGION_CREDIT_SUFFIX, '／区域：NII Geoshape');
  for (const suffix of [
    PRIMARY_AREA_CREDIT_SUFFIX,
    EEW_REGION_CREDIT_SUFFIX,
    fillCreditSuffix(true, true),
    fillCreditSuffix(false, true),
  ]) {
    assert.ok(suffix, 'サフィックスがある');
    assert.ok(!suffix.includes('(CC BY 4.0)'), 'ライセンス名を出さない');
    assert.ok(!suffix.includes('公共データ利用規約'), '規約名を出さない');
    assert.ok(!suffix.includes('を加工'), '加工の明示文を出さない');
  }
});
