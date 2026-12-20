// 右パネル（PC）／ボトムシート（スマホ）の中身
import { lineChart, toIndex } from "./charts.js?v=aff71f57";

const nf = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** 人数の表示。0 は「推計上0」、0より大きく0.5人未満は「1人未満」（「0人」と見分けがつかないため） */
export function formatPop(v) {
  if (v === 0) return "推計上0";
  if (v < 0.5) return "1人未満";
  return `${nf.format(Math.round(v))}人`;
}

function formatChange(now, base, year) {
  if (year === 2020) return "基準年（2020年）";
  if (!(base > 0)) return "—";
  const diff = now - base;
  const pct = (diff / base) * 100;
  const sign = (x) => (x >= 0 ? "+" : "−");
  return `${sign(diff)}${nf.format(Math.abs(Math.round(diff)))}人（${sign(pct)}${Math.abs(pct).toFixed(1)}%）`;
}

const formatPct = (v) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);

// ---------------------------------------------------------------- 町全体
export function renderTown(el, summary, year) {
  const pop = summary.town.population;
  const aged = summary.town.aged_65_rate[String(year)];
  el.innerHTML = `
    <h2 class="panel-h">町全体の推移</h2>
    <p class="panel-figure"><span class="panel-year">${year}年</span> ${formatPop(pop[year])}
      <span class="panel-sub">${year === 2020 ? "" : "2020年比 "}${formatChange(pop[year], pop["2020"], year)}</span></p>
    ${lineChart({
      years: summary.years,
      series: [{ label: "町全体", values: pop, color: cssVar("--series-town") }],
      selectedYear: year,
      yFormat: (v) => nf.format(Math.round(v)),
      title: `町全体の人口の推移。${year}年は${formatPop(pop[year])}`,
    })}
    <p class="panel-note">高齢化率（65歳以上）：${year === 2020 ? "2020年は年齢別のデータなし" : formatPct(aged)}</p>`;
}

// ------------------------------------------------- 地区別・塊別（指数グラフ＋表）
function groupTable(rows, year, { aged = false } = {}) {
  return `<table class="panel-table">
    <thead><tr><th></th><th>${year}年</th><th>2020年比</th>${aged ? "<th>高齢化率</th>" : ""}</tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <th><span class="series-key" style="border-color:${r.color};${r.dash ? "border-style:dashed" : ""}"></span>${esc(r.label)}</th>
      <td>${formatPop(r.values[year])}</td>
      <td>${r.values["2020"] > 0 ? `${(((r.values[year] - r.values["2020"]) / r.values["2020"]) * 100).toFixed(1).replace("-", "−")}%` : "—"}</td>
      ${aged ? `<td>${year === 2020 ? "—" : formatPct(r.aged?.[String(year)])}</td>` : ""}
    </tr>`).join("")}</tbody></table>`;
}

function indexChart(summary, rows, year, title) {
  return lineChart({
    years: summary.years,
    series: rows.map((r) => ({ label: r.label, values: toIndex(r.values), color: r.color, dash: r.dash })),
    selectedYear: year,
    yMax: 100,
    yFormat: (v) => `${Math.round(v)}`,
    title,
  });
}

export function renderAreas(el, summary, year) {
  const colors = [cssVar("--series-a"), cssVar("--series-b")];
  const rows = summary.area_order.map((name, i) => ({
    label: name,
    values: summary.areas[name].population,
    aged: summary.areas[name].aged_65_rate,
    color: colors[i],
    meshes: summary.areas[name].meshes,
  }));
  el.innerHTML = `
    <h2 class="panel-h">地区別の推移</h2>
    <p class="panel-note">2020年＝100 とした指数。人数は下の表</p>
    ${indexChart(summary, rows, year, "地区別の人口の推移（2020年＝100）")}
    ${groupTable(rows, year, { aged: true })}
    <p class="panel-note">地区＝国勢調査の大字（${rows.map((r) => `${esc(r.label)} ${r.meshes}メッシュ`).join("、")}）。地区別の高齢化率は秘匿・合算の誤差を含みます（「このマップについて」）</p>`;
}

export function renderClusters(el, summary, year) {
  const c = summary.clusters;
  const rows = [
    { label: "メインの塊", values: c.main.population, color: cssVar("--series-main"), meshes: c.main.meshes },
    { label: "離れた集落", values: c.isolated.population, color: cssVar("--series-isolated"), dash: "4 3", meshes: c.isolated.meshes },
  ];
  el.innerHTML = `
    <h2 class="panel-h">メインの塊と離れた集落</h2>
    <p class="panel-note">2020年＝100 とした指数。人数は下の表</p>
    ${indexChart(summary, rows, year, "メインの塊と離れた集落の人口の推移（2020年＝100）")}
    ${groupTable(rows, year)}
    <p class="panel-note">メッシュが辺または角で接してつながる範囲で分けた区分（メインの塊 ${rows[0].meshes}メッシュ、離れた集落 ${rows[1].meshes}メッシュ・${c.isolated.clusters.length}か所）</p>`;
}

// ---------------------------------------------------------------- メッシュ詳細
export function renderMesh(el, summary, props, year) {
  if (!props) {
    el.innerHTML = `<h2 class="panel-h">メッシュの詳細</h2><p class="panel-note">地図の柱（約250m四方）をクリックすると、ここに詳細が出ます。</p>`;
    return;
  }
  const values = Object.fromEntries(summary.years.map((y) => [y, props[`PTN_${y}`]]));
  const now = values[year];
  const zeroFrom = props.zero_from;
  el.innerHTML = `
    <h2 class="panel-h">メッシュの詳細 <span class="panel-id">${esc(props.MESH_ID)}</span></h2>
    <p class="panel-figure"><span class="panel-year">${year}年</span> ${formatPop(now)}
      <span class="panel-sub">${year === 2020 ? "" : "2020年比 "}${formatChange(now, values[2020], year)}</span></p>
    <dl class="panel-dl">
      <dt>地区</dt><dd>${esc(props.area)}（${esc(props.area_src)}）</dd>
      <dt>つながり</dt><dd>${props.isolated ? `離れた集落（${esc(props.cluster)}）` : "メインの塊"}</dd>
      <dt>2070年までの維持率</dt><dd>${esc(summary.class_labels[props.class])}</dd>
      ${zeroFrom ? `<dt>推計上0</dt><dd>${zeroFrom}年から</dd>` : ""}
    </dl>
    ${lineChart({
      years: summary.years,
      series: [{ label: "このメッシュ", values, color: cssVar(`--class-${props.class}`), outline: cssVar("--swatch-border") }],
      selectedYear: year,
      title: `メッシュ ${props.MESH_ID} の人口の推移`,
      width: 320,
      height: 70,
      compact: true,
    })}
    <ol class="mesh-years">${summary.years.map((y) => `<li${y === year ? ' class="is-current"' : ""}><span>${y}</span>${formatPop(values[y])}</li>`).join("")}</ol>`;
}

// ------------------------------------------------------------ 推計 vs 速報
export function renderCensusCard(el, summary) {
  const est = summary.town.population["2025"];
  const c = summary.census_2025_preliminary;
  const diff = c.value - est;
  const [yy, mm, dd] = c.published.split("-").map(Number);
  el.innerHTML = `
    <h2 class="panel-h">2025年：推計と速報</h2>
    <div class="census-grid">
      <div><p class="census-label">推計（R6国政局推計）</p><p class="census-value">${nf.format(Math.round(est))}人</p><p class="panel-note">160メッシュの合計</p></div>
      <div><p class="census-label">国勢調査</p><p class="census-value">${nf.format(c.value)}人</p><p class="panel-note">速報値、${esc(c.publisher)} ${yy}年${mm}月${dd}日発表</p></div>
    </div>
    <p class="panel-sub">速報は推計より ${nf.format(Math.abs(Math.round(diff)))}人${diff < 0 ? "少ない" : "多い"}（${((diff / est) * 100).toFixed(1).replace("-", "−")}%）。
      出典：<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.publisher)}「${esc(c.title)}」</a></p>`;
}
