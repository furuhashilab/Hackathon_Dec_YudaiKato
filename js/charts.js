// 手書きの SVG 推移グラフ（ライブラリは使わない）
const NS = "http://www.w3.org/2000/svg";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * 折れ線グラフの SVG 文字列。
 * series: [{ label, values: {年: 値}, color, dash?, outline? }]（値が null の年は線を切る。outline は淡い色の線の縁取り）
 * selectedYear の位置に縦線と点を出す。yMax を省くと系列の最大値。
 * yTicks：縦軸の目盛り（省くと 0・半分・最大）。
 * endLabels：線の右端に付ける2行のラベル（系列ごとに [1行目, 2行目]）。凡例の代わりに線へ直接名前を書く
 */
export function lineChart({ years, series, selectedYear, yMax, yTicks, yFormat = (v) => v, title, width = 320, height = 150, compact = false, endLabels, endLabelFocus }) {
  const pad = compact ? { t: 6, r: 6, b: 16, l: 6 } : { t: 10, r: endLabels ? 92 : 12, b: 22, l: 44 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const max = yMax ?? Math.max(...series.flatMap((s) => years.map((y) => s.values[y] ?? 0)), 1);
  const x = (year) => pad.l + ((year - years[0]) / (years.at(-1) - years[0])) * w;
  const y = (v) => pad.t + h - (v / max) * h;

  const parts = [];
  if (!compact) {
    for (const v of yTicks ?? [0, max / 2, max]) {
      parts.push(`<line x1="${pad.l}" x2="${pad.l + w}" y1="${y(v)}" y2="${y(v)}" class="chart-grid"/>`);
      parts.push(`<text x="${pad.l - 4}" y="${y(v) + 3}" class="chart-axis" text-anchor="end">${esc(yFormat(v))}</text>`);
    }
    const ticks = [[years[0], "start"], [years[Math.floor(years.length / 2)], "middle"], [years.at(-1), "end"]];
    for (const [year, anchor] of ticks) {
      parts.push(`<text x="${x(year)}" y="${height - 6}" class="chart-axis" text-anchor="${anchor}">${year}</text>`);
    }
  } else {
    parts.push(`<line x1="${pad.l}" x2="${pad.l + w}" y1="${y(0)}" y2="${y(0)}" class="chart-grid"/>`);
    parts.push(`<text x="${pad.l}" y="${height - 3}" class="chart-axis">${years[0]}</text>`);
    parts.push(`<text x="${pad.l + w}" y="${height - 3}" class="chart-axis" text-anchor="end">${years.at(-1)}</text>`);
  }
  if (selectedYear !== undefined) {
    parts.push(`<line x1="${x(selectedYear)}" x2="${x(selectedYear)}" y1="${pad.t}" y2="${pad.t + h}" class="chart-cursor"/>`);
  }
  for (const s of series) {
    const d = years
      .filter((yr) => s.values[yr] !== null && s.values[yr] !== undefined)
      .map((yr, i) => `${i === 0 ? "M" : "L"}${x(yr).toFixed(1)} ${y(s.values[yr]).toFixed(1)}`)
      .join(" ");
    if (s.outline) parts.push(`<path d="${d}" fill="none" stroke="${s.outline}" stroke-width="4" stroke-linejoin="round"/>`);
    parts.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" ${s.dash ? `stroke-dasharray="${s.dash}"` : ""} stroke-linejoin="round"/>`);
    const v = s.values[selectedYear];
    if (selectedYear !== undefined && v !== null && v !== undefined) {
      parts.push(`<circle cx="${x(selectedYear)}" cy="${y(v)}" r="3.5" fill="${s.color}" stroke="${s.outline ?? "#fff"}" stroke-width="1.5"/>`);
    }
  }
  if (endLabels) {
    // 右端の値の高さに置き、近すぎるときは上下に離す。1つのラベル（2行）は1行目の上端 ASC から2行目の下端まで。
    // 実際の文字の高さで測ると30pxでは1〜2px重なったので、間を空けて34pxにする
    const ASC = 11, LINE2 = 14, DESC = 5, GAP = 34;
    const items = series
      .map((s, i) => ({ s, lines: endLabels[i], focus: endLabelFocus?.[i], y: y(s.values[years.at(-1)] ?? 0) }))
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < items.length; i++) items[i].y = Math.max(items[i].y, items[i - 1].y + GAP);
    // 下にはみ出す分は全体を上へ、その結果上にはみ出すなら上端に合わせる（グラフの枠の中に収める）
    const overflow = items.length ? items.at(-1).y + LINE2 + DESC - height : 0;
    if (overflow > 0) for (const it of items) it.y -= overflow;
    const underflow = items.length ? ASC - items[0].y : 0;
    if (underflow > 0) for (const it of items) it.y += underflow;
    for (const it of items) {
      const lx = pad.l + w + 6;
      // 押すと地図で強調（キーボードでは下の表の名前のボタンを使う）
      const focus = it.focus ? ` data-focus="${esc(it.focus)}"` : "";
      parts.push(`<text x="${lx}" y="${it.y - 1}" class="chart-end${it.focus ? " is-link" : ""}" fill="${it.s.color}"${focus}>` +
        `<tspan x="${lx}">${esc(it.lines[0])}</tspan><tspan x="${lx}" dy="14" class="chart-end-sub">${esc(it.lines[1])}</tspan></text>`);
    }
  }
  return `<svg xmlns="${NS}" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(title)}">${parts.join("")}</svg>`;
}

/** {年: 人口} を 2020年=100 の指数に。2020年が0なら null。 */
export function toIndex(values) {
  const base = values["2020"] ?? values[2020];
  const out = {};
  for (const [k, v] of Object.entries(values)) out[k] = base > 0 ? (v / base) * 100 : null;
  return out;
}
