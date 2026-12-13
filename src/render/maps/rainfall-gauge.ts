// ==========================================
// 🌧️ 雨量ゲージの共通指定（記録的短時間大雨情報・河川雨量観測所）
// ==========================================
// 📌 雨量（1時間雨量、mm）を絶対スケールの縦ゲージで示すための
// PanelGaugeSpec を作る純粋関数。記録的短時間大雨情報の
// イベントには地域ごとの基準値は載らず（種別の定義は
// 「その地点の歴代1位に迫る約100mm級」という相対的なもの）、
// 河川の雨量観測所の thresholds も水位専用（m）で雨量の基準は
// 存在しない。どちらの面も「データにある基準で割る」ことは
// できないため、絶対スケールに目安線を引く形に統一する
// 。
// 📏 目安線は 50 / 80 / 100mm。記録的短時間大雨情報の発表
// 水準（約100mm）に 100 を置き、その下の段として 50・80 を
// 引く。帯色は下から青（平常の雨）→深紫（記録的短時間大雨
// 情報の Embed 色 0x5e35b1）→橙赤→赤と深刻度で進める。
import type {PanelGaugeSpec} from './core.js';

// 📏 目安線（mm、昇順）
export const RAINFALL_GUIDE_MM = [50, 80, 100] as const;

// 🎨 目安線より上の帯の色（目安線の昇順に対応）
const RAINFALL_BAND_COLORS = ['#5e35b1', '#e64a19', '#d32f2f'] as const;

// 🎨 最下の目安線より下の帯の色
export const RAINFALL_BASE_COLOR = '#42a5f5';

/**
 * 🌧️ 雨量ゲージの指定を作る（純粋関数）。雨量が数値で無い
 * （null・欠測）場合は null を返し、呼び出し側は通常表示に
 * 倒す。スケールは 0 から、雨量が 100mm 以下なら上限 120mm、
 * 超える場合は雨量の 1.2 倍を 20mm 単位で切り上げた上限に
 * する（現在値が必ずスケール内に入る）。
 */
export function rainfallGaugeSpec(
  mm: number | null | undefined,
): PanelGaugeSpec | null {
  if (mm === null || mm === undefined || !Number.isFinite(mm) || mm < 0)
    return null;
  const max = mm <= 100 ? 120 : Math.ceil((mm * 1.2) / 20) * 20;
  return {
    min: 0,
    max,
    baseColor: RAINFALL_BASE_COLOR,
    boundaries: RAINFALL_GUIDE_MM.map((v, i) => ({
      value: v,
      label: `${v}mm`,
      color: RAINFALL_BAND_COLORS[i],
    })),
    current: mm,
    currentLabel: `現在 ${mm}mm`,
  };
}
