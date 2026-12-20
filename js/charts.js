// 手書きの SVG 推移グラフ（ライブラリは使わない）
const NS = "http://www.w3.org/2000/svg";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * 折れ線グラフの SVG 文字列。
 * series: [{ label, values: {年: 値}, color, dash?, outline? }]（値が null の年は線を切る。outline は淡い色の線の縁取り）
 * selectedYear の位置に縦線と点を出す。yMax を省くと系列の最大値。
 */
export function lineChart({ years, series, selectedYear, yMax, yFormat = (v) => v, title, width = 320, height = 150, compact = false }) {
  const pad = compact ? { t: 6, r: 6, b: 16, l: 6 } : { t: 10, r: 12, b: 22, l: 44 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const max = yMax ?? Math.max(...series.flatMap((s) => years.map((y) => s.values[y] ?? 0)), 1);
  const x = (year) => pad.l + ((year - years[0]) / (years.at(-1) - years[0])) * w;
  const y = (v) => pad.t + h - (v / max) * h;

  const parts = [];
  if (!compact) {
    for (const v of [0, max / 2, max]) {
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
  return `<svg xmlns="${NS}" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(title)}">${parts.join("")}</svg>`;
}

/** {年: 人口} を 2020年=100 の指数に。2020年が0なら null。 */
export function toIndex(values) {
  const base = values["2020"] ?? values[2020];
  const out = {};
  for (const [k, v] of Object.entries(values)) out[k] = base > 0 ? (v / base) * 100 : null;
  return out;
}
