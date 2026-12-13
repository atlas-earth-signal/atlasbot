// ==========================================
// 天気予報くらべの表画像（1280 × 可変高）
// ==========================================
// /forecast の Embed と同じ比較データ（forecast.ts の
// CapitalForecast）を、レポート形式の図と同じ作法で表の画像に
// 描く。データ取得は Embed 側と共有で、ここでは二度引かない。
// 並べ方は縦積み: 「今日」の節に4情報源を全幅の行で並べ、次に
// 「明日」の節を同じ形で続ける（今日・明日を横に並べる格子では
// 1セルが半幅になり、Discord の埋め込み表示で文字が潰れて
// 読めないため）。各行は情報源ラベル列と内容列からなり、内容は天気
// （気象庁は公式文をそのまま）を行に、気温と降水確率の行をその
// 下に置く。天気は 27px とし、埋め込み表示サイズでも判読できる
// 大きさにした。降水確率を公開していない気象庁モデルは
// 「降水確率 ―」、取得に失敗した情報源の行は「取得できません
// でした」と明示する（他源の値で埋めない）。出典と取得時刻は
// Embed のフッターと同一文面を下端のクレジット帯に置く。
import {createCanvas, type SKRSContext2D} from '@napi-rs/canvas';
import {
  FORECAST_MODEL_IDS,
  FORECAST_MODEL_LABELS,
  WMO_WEATHER,
  type CapitalForecast,
  type JmaForecastDay,
  type ModelForecastDay,
} from '../../domain/forecast.js';
import {
  dayFieldName,
  forecastFooterText,
  popLabel,
  tempRangeLabel,
} from '../../domain/presentation/forecast.js';
import {ACCENT, FONT, creditBandRect, wrapText} from './core.js';

// ------------------------------------------
// 寸法とレイアウト定数
// ------------------------------------------
// 幅はレポート形式マップと同じ 1280。高さは節と行の積み上げ
// から決まる（単一地点では 1000px 以下に収まる。DESIGN.md）
export const FORECAST_TABLE_W = 1280;
const MARGIN_X = 32;
const CONTENT_W = FORECAST_TABLE_W - MARGIN_X * 2;
// 情報源ラベルの列幅（「気象庁（公式）」が 20px で収まる幅）
const LABEL_COL_W = 176;
const CELL_PAD_X = 14;
// タイトル行の下端＝最初の節の開始位置
const TABLE_TOP = 84;
const SECTION_H = 46;
const SECTION_FONT_PX = 23;
// 節と節の間隔
const SECTION_GAP = 14;
const ROW_PAD_Y = 11;
const LABEL_FONT_PX = 20;
const LABEL_LINE_H = 26;
const WEATHER_FONT_PX = 27;
const WEATHER_LINE_H = 35;
const STATS_FONT_PX = 20;
const STATS_LINE_H = 27;
const STATS_GAP = 5;
// 表の下端とクレジット帯の間の余白
const FOOTER_GAP = 10;

// 添付ファイル名（Embed の attachment:// 参照と対にする）
export const FORECAST_TABLE_FILENAME = 'forecast-table.png';

// ------------------------------------------
// 色（レポート形式マップのパネルと共通の色味）
// ------------------------------------------
export const FORECAST_TABLE_BG = '#0d2138';
const SECTION_BG = '#1b3a5c';
const ROW_ALT_BG = 'rgba(255,255,255,0.04)';
const GRID_LINE = 'rgba(255,255,255,0.22)';
const TEXT_COLOR = '#ffffff';
const STATS_COLOR = '#dfe9f5';
const SUB_COLOR = '#9fb4c8';
// クレジット帯の下地（core.ts のヘッダー／クレジットパネルと
// 同じ半透明の濃色）
const BAND_BG = 'rgba(4,10,16,0.62)';

// ------------------------------------------
// レイアウト（純粋計算。ctx は文字の実測だけに使う）
// ------------------------------------------
export interface ForecastTableCell {
  // 天気の表示行（セル幅で折り返し済み。取得失敗時は
  // ["取得できませんでした"] の1行だけ）
  weatherLines: string[];
  // 気温と降水確率の行（例: "14°/14° / 降水確率 60%"）。
  // 取得失敗時は null
  stats: string | null;
  // この情報源が取得できなかったか
  failed: boolean;
}

export interface ForecastTableRow {
  // 情報源の表示名
  label: string;
  // その日のセル（天気行＋統計行）
  cell: ForecastTableCell;
  // 行の上端 Y
  y: number;
  // 行の高さ
  h: number;
}

export interface ForecastTableSection {
  // 節の見出し（"今日 12/7（月）" など）
  dayLabel: string;
  // 節の上端 Y
  y: number;
  // 見出し帯の高さ
  headerH: number;
  // 情報源の行（4行）
  rows: ForecastTableRow[];
  // 節の下端 Y（最後の行の下端）
  bottom: number;
}

export interface ForecastTableLayout {
  width: number;
  height: number;
  title: string;
  sections: ForecastTableSection[];
  footer: string;
}

function failedCell(): ForecastTableCell {
  return {weatherLines: ['取得できませんでした'], stats: null, failed: true};
}

// セル1つの中身の高さ（天気行＋統計行）
function cellContentH(cell: ForecastTableCell): number {
  const weatherH = cell.weatherLines.length * WEATHER_LINE_H;
  return weatherH + (cell.stats !== null ? STATS_GAP + STATS_LINE_H : 0);
}

function jmaCell(
  ctx: SKRSContext2D,
  day: JmaForecastDay | null,
): ForecastTableCell {
  if (!day) return failedCell();
  ctx.font = `bold ${WEATHER_FONT_PX}px ${FONT}`;
  return {
    weatherLines: wrapText(
      ctx,
      day.weather ?? '―',
      CONTENT_W - LABEL_COL_W - CELL_PAD_X * 2,
      3,
    ),
    stats: `${tempRangeLabel(day.tMin, day.tMax)} / ${popLabel(day.popMax)}`,
    failed: false,
  };
}

function modelCell(
  ctx: SKRSContext2D,
  day: ModelForecastDay | null,
): ForecastTableCell {
  if (!day) return failedCell();
  ctx.font = `bold ${WEATHER_FONT_PX}px ${FONT}`;
  const weather = day.code !== null ? (WMO_WEATHER[day.code] ?? '―') : '―';
  return {
    weatherLines: wrapText(
      ctx,
      weather,
      CONTENT_W - LABEL_COL_W - CELL_PAD_X * 2,
      3,
    ),
    stats: `${tempRangeLabel(day.tMin, day.tMax)} / ${popLabel(day.popMax)}`,
    failed: false,
  };
}

/**
 * 表のレイアウトを計算する。タイトル・節見出し・全セルの文字列
 * と行の配置をここで確定させ、描画側はそれをなぞるだけにする
 * （テストはこの層でセル文字列と寸法を固定する）。
 */
export function forecastTableLayout(
  ctx: SKRSContext2D,
  fc: CapitalForecast,
): ForecastTableLayout {
  const sections: ForecastTableSection[] = [];
  let y = TABLE_TOP;
  for (let d = 0; d < 2; d++) {
    const dayIndex = d as 0 | 1;
    const sectionY = y;
    let rowY = sectionY + SECTION_H;
    const cells: [string, ForecastTableCell][] = [
      ['気象庁（公式）', jmaCell(ctx, fc.jma ? fc.jma[dayIndex] : null)],
      ...FORECAST_MODEL_IDS.map((model): [string, ForecastTableCell] => {
        const days = fc.models[model];
        return [
          FORECAST_MODEL_LABELS[model],
          modelCell(ctx, days ? days[dayIndex] : null),
        ];
      }),
    ];
    const rows: ForecastTableRow[] = cells.map(([label, cell]) => {
      const h = Math.max(LABEL_LINE_H, cellContentH(cell)) + ROW_PAD_Y * 2;
      const row = {label, cell, y: rowY, h};
      rowY += h;
      return row;
    });
    sections.push({
      dayLabel: dayFieldName(dayIndex, fc.dates[dayIndex]),
      y: sectionY,
      headerH: SECTION_H,
      rows,
      bottom: rowY,
    });
    y = rowY + SECTION_GAP;
  }
  // クレジット帯の高さは core のメインクレジット帯と揃える
  const bandH = creditBandRect(FORECAST_TABLE_W, 0).h;
  const last = sections[sections.length - 1];
  return {
    width: FORECAST_TABLE_W,
    height: last.bottom + FOOTER_GAP + bandH,
    title: `天気予報くらべ（${fc.capital.city}）`,
    sections,
    footer: forecastFooterText(fc),
  };
}

// ------------------------------------------
// 描画
// ------------------------------------------
/**
 * 比較予報を表の PNG に描く。失敗時は例外を投げる（呼び出し側の
 * コマンドハンドラが Embed のみでの応答へ落とす）。
 */
export function buildForecastTablePng(fc: CapitalForecast): Buffer {
  const scratch = createCanvas(FORECAST_TABLE_W, 8);
  const layout = forecastTableLayout(scratch.getContext('2d'), fc);
  const canvas = createCanvas(layout.width, layout.height);
  const ctx = canvas.getContext('2d');
  const tableX = MARGIN_X;
  const tableW = CONTENT_W;
  const cellX = tableX + LABEL_COL_W + CELL_PAD_X;

  ctx.fillStyle = FORECAST_TABLE_BG;
  ctx.fillRect(0, 0, layout.width, layout.height);
  // 左端のアクセント帯（右パネルと同じ作法）
  ctx.fillStyle = ACCENT;
  ctx.fillRect(0, 0, 4, layout.height);

  // タイトル
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = TEXT_COLOR;
  ctx.font = `bold 32px ${FONT}`;
  ctx.fillText(layout.title, MARGIN_X, 54);

  for (const section of layout.sections) {
    // 節の見出し帯
    ctx.fillStyle = SECTION_BG;
    ctx.fillRect(tableX, section.y, tableW, section.headerH);
    ctx.fillStyle = TEXT_COLOR;
    ctx.font = `bold ${SECTION_FONT_PX}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(
      section.dayLabel,
      tableX + CELL_PAD_X,
      section.y + section.headerH / 2 + 1,
    );
    ctx.textBaseline = 'alphabetic';

    // データ行
    section.rows.forEach((row, i) => {
      if (i % 2 === 1) {
        ctx.fillStyle = ROW_ALT_BG;
        ctx.fillRect(tableX, row.y, tableW, row.h);
      }
      // 情報源ラベル
      ctx.fillStyle = TEXT_COLOR;
      ctx.font = `bold ${LABEL_FONT_PX}px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.fillText(
        row.label,
        tableX + CELL_PAD_X,
        row.y + ROW_PAD_Y + LABEL_LINE_H / 2 + 1,
      );
      ctx.textBaseline = 'alphabetic';
      // 天気と統計
      const contentTop = row.y + ROW_PAD_Y;
      ctx.font = `bold ${WEATHER_FONT_PX}px ${FONT}`;
      ctx.fillStyle = row.cell.failed ? SUB_COLOR : TEXT_COLOR;
      row.cell.weatherLines.forEach((line, li) => {
        ctx.fillText(
          line,
          cellX,
          contentTop + WEATHER_FONT_PX + li * WEATHER_LINE_H,
        );
      });
      if (row.cell.stats !== null) {
        ctx.font = `${STATS_FONT_PX}px ${FONT}`;
        ctx.fillStyle = STATS_COLOR;
        ctx.fillText(
          row.cell.stats,
          cellX,
          contentTop +
            row.cell.weatherLines.length * WEATHER_LINE_H +
            STATS_GAP +
            STATS_FONT_PX,
        );
      }
    });

    // 罫線（節の外周・見出し下・行境界・ラベル列境界）
    ctx.strokeStyle = GRID_LINE;
    ctx.lineWidth = 1;
    ctx.strokeRect(
      tableX + 0.5,
      section.y + 0.5,
      tableW - 1,
      section.bottom - section.y - 1,
    );
    ctx.beginPath();
    ctx.moveTo(tableX, section.y + section.headerH + 0.5);
    ctx.lineTo(tableX + tableW, section.y + section.headerH + 0.5);
    for (const row of section.rows.slice(0, -1)) {
      ctx.moveTo(tableX, row.y + row.h + 0.5);
      ctx.lineTo(tableX + tableW, row.y + row.h + 0.5);
    }
    const gx = tableX + LABEL_COL_W + 0.5;
    ctx.moveTo(gx, section.y + section.headerH);
    ctx.lineTo(gx, section.bottom);
    ctx.stroke();
  }

  // クレジット帯（出典と取得時刻。Embed のフッターと同一文面）
  const band = creditBandRect(layout.width, layout.height);
  ctx.fillStyle = BAND_BG;
  ctx.fillRect(band.x, band.y, band.w, band.h);
  ctx.fillStyle = STATS_COLOR;
  ctx.font = `13px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(layout.footer, layout.width - 16, layout.height - 14);
  ctx.textAlign = 'left';

  return canvas.toBuffer('image/png');
}
