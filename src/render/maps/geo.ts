// ==========================================
// 測地計算の共通ヘルパー
// ==========================================
// destinationPoint と circlePolygon は台風・火山の両地図で
// 共通に使う。circlePolygon の既定ステップ数は呼び出し側で異なる
// (台風 72 / 火山 48) ため、この関数では steps を必須とし、
// 既定値は各モジュールのラッパーが保持する。

// 地球半径 (km)。円の描画と距離検証に使う
export const EARTH_RADIUS_KM = 6371;

// 中心から方位角 (度、北が 0 で時計回り) へ距離 (km) 進んだ
// 到達点 (球面近似)。円の輪郭生成に使う
export function destinationPoint(
  centre: {lat: number; lon: number},
  bearingDeg: number,
  distanceKm: number,
): {lat: number; lon: number} {
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const toDeg = (r: number): number => (r * 180) / Math.PI;
  const delta = distanceKm / EARTH_RADIUS_KM;
  const bearing = toRad(bearingDeg);
  const lat1 = toRad(centre.lat);
  const lon1 = toRad(centre.lon);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(delta) +
      Math.cos(lat1) * Math.sin(delta) * Math.cos(bearing),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(delta) * Math.cos(lat1),
      Math.cos(delta) - Math.sin(lat1) * Math.sin(lat2),
    );
  return {lat: toDeg(lat2), lon: toDeg(lon2)};
}

// 円の輪郭 (方位角を刻んだ点列)。半径は km で受け取り、各点は
// 中心から測地距離で半径ちょうどの位置に置く (投影の歪みは
// 描画側の射影が吸収する)
export function circlePolygon(
  centre: {lat: number; lon: number},
  radiusKm: number,
  steps: number,
): {lat: number; lon: number}[] {
  const out: {lat: number; lon: number}[] = [];
  for (let i = 0; i < steps; i++) {
    out.push(destinationPoint(centre, (i / steps) * 360, radiusKm));
  }
  return out;
}
