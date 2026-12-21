// 右パネル（PC）／ボトムシート（スマホ）の中身
import { lineChart, toIndex } from "./charts.js?v=6d8e12b7";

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

/**
 * 維持率（2070年÷2020年）の表示。区分（下限を含む）と食い違わないよう、四捨五入ではなく切り捨てで整数％にする
 * （例：0.498 は「50%」ではなく「49%」＝25〜50%の区分）。0より大きく1%未満は「1%未満」
 */
export function formatRate(r) {
  const p = Math.floor(r * 100);
  return r > 0 && p < 1 ? "1%未満" : `${p}%`;
}

const formatPct = (v) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);

// ------------------------------------------------------ この地図からわかること
/** 数字＋小さな単位（HTML） */
const withUnit = (num, unit) => `${num}<span class="unit">${unit}</span>`;
/** 増減率（「−74.2」と「%」に分けて、単位を小さく） */
const pctFig = (now, base) => withUnit(`${now >= base ? "+" : "−"}${Math.abs(((now - base) / base) * 100).toFixed(1)}`, "%");

/** 2020〜2070年の推移の小さな線（スパークライン）。縦軸は0から各系列の最大値まで */
function sparkline(years, values, label) {
  const W = 96, H = 36, P = 3;
  const max = Math.max(...years.map((y) => values[y])) || 1;
  const x = (i) => P + (i / (years.length - 1)) * (W - 2 * P);
  const y = (v) => H - P - (v / max) * (H - 2 * P);
  const pts = years.map((yr, i) => [x(i), y(values[yr])]);
  const d = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  const area = `${d} L${pts.at(-1)[0].toFixed(1)} ${H - P} L${pts[0][0].toFixed(1)} ${H - P} Z`;
  const [sx, sy] = pts[0], [ex, ey] = pts.at(-1);
  return `<svg class="insight-spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">` +
    `<path class="spark-area" d="${area}"/><path class="spark-line" d="${d}"/>` +
    `<circle class="spark-start" cx="${sx}" cy="${sy}" r="2.2"/><circle class="spark-end" cx="${ex}" cy="${ey}" r="3"/></svg>`;
}

/**
 * 3枚の指標タイル（大きな数字＋2020〜2070年のスパークライン）。押すと該当するメッシュを強調して地図を移動する
 * （main.js が data-focus を見て処理）。数値はすべて summary.json とメッシュのデータから計算する
 */
export function renderInsights(el, summary, mesh) {
  const years = summary.years;
  const first = years[0], last = years.at(-1);
  const town = summary.town.population;
  const area = "芦ヶ久保地区";
  const ap = summary.areas[area].population;
  const iso = summary.clusters.isolated.population;
  const zero = mesh.features.filter((f) => f.properties.class === "zero");
  const zeroIso = zero.filter((f) => f.properties.isolated).length;
  const span = `${first}→${last}年`;
  // 高齢化率（65歳以上の割合）。年齢別のデータは2025年以降のみ
  const ageYears = years.filter((y) => summary.town.aged_65_rate[String(y)] !== undefined);
  const a0 = ageYears[0], a1 = ageYears.at(-1);
  const townAged = summary.town.aged_65_rate, areaAged = summary.areas[area].aged_65_rate;
  const rate1 = (v) => `${(v * 100).toFixed(1)}%`;
  const card = (key, title, figure, sub, values) => `
    <button type="button" class="insight" data-focus="${esc(key)}" aria-pressed="false">
      <span class="insight-go">地図で見る ›</span>
      <span class="insight-title">${title}</span>
      <span class="insight-figure num">${figure}</span>
      ${sparkline(years, values, `${first}〜${last}年の推移`)}
      <span class="insight-sub">${sub}</span>
    </button>`;
  el.innerHTML = `
    <h2 class="panel-h" id="insightTitle">この地図からわかること</h2>
    <div class="insights">
      ${card("town", "町全体", pctFig(town[last], town[first]), `${span}　${nf.format(Math.round(town[first]))}人→${nf.format(Math.round(town[last]))}人`, town)}
      ${card(`area:${area}`, `${area}<span class="insight-note">（横瀬川の上流側）</span>`, pctFig(ap[last], ap[first]), `${span}　${nf.format(Math.round(ap[first]))}人→${nf.format(Math.round(ap[last]))}人`, ap)}
      ${card("cluster:isolated", "離れた居住地", pctFig(iso[last], iso[first]), `推計上0の${zero.length}メッシュのうち${zeroIso}`, iso)}
      <button type="button" class="insight" data-scroll="agingSection">
        <span class="insight-go">グラフで見る ›</span>
        <span class="insight-title">高齢化率<span class="insight-note">（65歳以上の割合）</span></span>
        <span class="insight-figure num">${withUnit((townAged[a1] * 100).toFixed(1), "%")}</span>
        ${sparkline(ageYears, townAged, `${a0}〜${a1}年の高齢化率の推移`)}
        <span class="insight-sub">町全体 ${a0}年 ${rate1(townAged[a0])}→${a1}年<br>${area} ${rate1(areaAged[a0])}→${rate1(areaAged[a1])}</span>
      </button>
    </div>`;
}

// ---------------------------------------------------------------- 町全体
export function renderTown(el, summary, year) {
  const pop = summary.town.population;
  const aged = summary.town.aged_65_rate[String(year)];
  // 縦軸は切りのいい目盛り（2,000人ごと）。人数そのものは下部パネルの大きな数字に出ているので、ここには出さない
  const STEP = 2000;
  const yMax = Math.ceil(Math.max(...summary.years.map((y) => pop[y])) / STEP) * STEP;
  const yTicks = Array.from({ length: yMax / STEP + 1 }, (_, i) => i * STEP);
  el.innerHTML = `
    <h2 class="panel-h">町全体の推移</h2>
    ${lineChart({
      years: summary.years,
      series: [{ label: "町全体", values: pop, color: cssVar("--series-town") }],
      selectedYear: year,
      yMax,
      yTicks,
      yFormat: (v) => nf.format(Math.round(v)),
      title: `町全体の人口の推移。${year}年は${formatPop(pop[year])}`,
    })}
    <p class="panel-note">高齢化率（65歳以上）：${year === 2020 ? "2020年は年齢別のデータなし" : formatPct(aged)}</p>`;
}

// ------------------------------------------------- 地区別・塊別（指数グラフ＋表）
function groupTable(rows, year, { aged = false, meshes = false } = {}) {
  return `<table class="panel-table">
    <thead><tr><th></th><th>${year}年</th><th>2020年比</th>${aged ? "<th>高齢化率</th>" : ""}${meshes ? "<th>メッシュ</th>" : ""}</tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <th><button type="button" class="series-name" data-focus="${esc(r.focus)}" aria-pressed="false" title="地図で強調"><span class="series-key" style="border-color:${r.color};${r.dash ? "border-style:dashed" : ""}"></span>${esc(r.label)}</button></th>
      <td>${formatPop(r.values[year])}</td>
      <td>${r.values["2020"] > 0 ? `${(((r.values[year] - r.values["2020"]) / r.values["2020"]) * 100).toFixed(1).replace("-", "−")}%` : "—"}</td>
      ${aged ? `<td>${year === 2020 ? "—" : formatPct(r.aged?.[String(year)])}</td>` : ""}
      ${meshes ? `<td>${r.meshes}</td>` : ""}
    </tr>`).join("")}</tbody></table>`;
}

const pctChange = (now, base) => `${now >= base ? "+" : "−"}${Math.abs(((now - base) / base) * 100).toFixed(1)}%`;

function indexChart(summary, rows, year, title) {
  const last = summary.years.at(-1);
  return lineChart({
    years: summary.years,
    series: rows.map((r) => ({ label: r.label, values: toIndex(r.values), color: r.color, dash: r.dash })),
    // 線の右端に名前と、最後の年（2070年）の2020年比
    endLabels: rows.map((r) => [r.label, `${last}年 ${pctChange(r.values[last], r.values["2020"])}`]),
    endLabelFocus: rows.map((r) => r.focus),
    selectedYear: year,
    yMax: 100,
    yTicks: [0, 50, 100],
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
    focus: `area:${name}`,
  }));
  el.innerHTML = `
    <h2 class="panel-h">地区別の推移</h2>
    <p class="panel-note">2020年＝100 とした指数。人数は下の表。地区名を押すと地図で強調</p>
    ${indexChart(summary, rows, year, "地区別の人口の推移（2020年＝100）")}
    ${groupTable(rows, year, { aged: true })}
    <p class="panel-note">地区＝国勢調査の大字（${rows.map((r) => `${esc(r.label)} ${r.meshes}メッシュ`).join("、")}）。地区別の高齢化率は秘匿・合算の誤差を含みます（「このマップについて」）</p>`;
}

export function renderClusters(el, summary, year) {
  const c = summary.clusters;
  const rows = [
    { label: "メインの塊", values: c.main.population, color: cssVar("--series-main"), meshes: c.main.meshes, focus: "cluster:main" },
    { label: "離れた居住地", values: c.isolated.population, color: cssVar("--series-isolated"), dash: "4 3", meshes: c.isolated.meshes, focus: "cluster:isolated" },
  ];
  el.innerHTML = `
    <h2 class="panel-h">メインの塊と離れた居住地</h2>
    <p class="panel-note">2020年＝100 とした指数。人数は下の表。名前を押すと地図で強調</p>
    ${indexChart(summary, rows, year, "メインの塊と離れた居住地の人口の推移（2020年＝100）")}
    ${groupTable(rows, year)}
    <p class="panel-note">メッシュが辺または角で接してつながる範囲で分けた区分（メインの塊 ${rows[0].meshes}メッシュ、離れた居住地 ${rows[1].meshes}メッシュ・${c.isolated.clusters.length}か所）</p>`;
}

// ------------------------------------------------- 横瀬川からの距離と人口推移
/**
 * river_distance_summary.json（OSM 由来の派生データ）から。読み込めなかったとき（null）は欄ごと隠す。
 * 数字はすべて集計 JSON から作る（文中の割合・メッシュ数も）
 */
export function renderRiver(el, rs, year) {
  el.hidden = !rs;
  if (!rs) {
    el.innerHTML = "";
    return;
  }
  const ins = rs.insights;
  // 2070年までに推計上0になるメッシュ：全体は区分の合計、500m圏は500m未満の区分（groups）、最も近い区分の数
  const zeroTotal = rs.bands.reduce((a, b) => a + b.zero_by_2070, 0);
  const zeroWithin = rs.groups.find((g) => g.max_m === rs.method.buffer_m)?.zero_by_2070;
  const nearest = rs.bands[0];
  const zeroNear = nearest.zero_by_2070;
  const last = rs.years.at(-1);
  const rows = rs.bands.map((b, i) => ({
    label: b.label,
    values: b.population,
    meshes: b.meshes,
    color: cssVar(`--dist-${i + 1}`),
    dash: i === rs.bands.length - 1 ? "4 3" : undefined,
    focus: `river:${b.key}`,
  }));
  const max = Math.max(...rows.flatMap((r) => Object.values(r.values)));
  const step = 10 ** Math.floor(Math.log10(max)); // 目盛りの刻み（例：1,000）
  const yMax = Math.ceil(max / step) * step;
  // 2070年の2020年比の幅（区分による違いを数字で示す。近い・遠いの優劣は書かない）
  const rets = rs.bands.map((b) => b.retention[String(last)] - 1);
  const lo = Math.min(...rets), hi = Math.max(...rets);
  const pctTxt = (v) => `${v < 0 ? "−" : "+"}${Math.abs(v * 100).toFixed(1)}%`;
  el.innerHTML = `
    <h2 class="panel-h">横瀬川からの距離と人口推移</h2>
    <div class="river-facts">
      <p class="river-fact">横瀬町の人口の約${Math.round(ins.share_within_500m * 100)}%が横瀬川500m圏のメッシュに分布<span class="river-fact-sub">${ins.base_year}年。${ins.meshes_total}メッシュ中${ins.meshes_within_500m}メッシュが500m圏</span></p>
      <p class="river-fact">2070年までに推計上0になる${zeroTotal}メッシュのうち${zeroWithin}が横瀬川500m圏（${zeroNear}は${esc(nearest.label)}）<span class="river-fact-sub">離れた居住地の${ins.isolated_total}メッシュ中${ins.isolated_within_500m}メッシュも500m圏に位置</span></p>
    </div>
    <p class="panel-note">人数（人）。横瀬川までの距離で4つに分けた区分ごとの合計。区分名を押すと地図で強調</p>
    ${lineChart({
      years: rs.years,
      series: rows.map((r) => ({ label: r.label, values: r.values, color: r.color, dash: r.dash })),
      endLabels: rows.map((r) => [r.label, `${last}年 ${pctChange(r.values[last], r.values["2020"])}`]),
      endLabelFocus: rows.map((r) => r.focus),
      selectedYear: year,
      yMax,
      yTicks: [0, yMax / 2, yMax],
      yFormat: (v) => nf.format(v),
      height: 180,
      title: `横瀬川からの距離の区分ごとの人口の推移（${rs.years[0]}〜${last}年）`,
    })}
    ${groupTable(rows, year, { meshes: true })}
    <p class="panel-note">${last}年の2020年比は区分によって ${pctTxt(lo)}〜${pctTxt(hi)}。</p>
    <p class="panel-note">距離は250mメッシュの中心点から横瀬川の線（OpenStreetMap）までの直線距離です。500m圏は水文学的な流域界ではなく、メッシュ内の個々の住民の住所や川からの距離を示すものでもありません。川との近さが人口減少の原因だとは言えません。OSMの河川データの整備状況に依存し、将来推計人口は確定した未来ではありません（「このマップについて」）</p>`;
}

// ---------------------------------------------------------------- メッシュ詳細
export function renderMesh(el, summary, props, year, agedText = "", riverText = null) {
  // 未選択のときは欄ごと隠す
  el.hidden = !props;
  if (!props) {
    el.innerHTML = "";
    return;
  }
  const values = Object.fromEntries(summary.years.map((y) => [y, props[`PTN_${y}`]]));
  const now = values[year];
  const zeroFrom = props.zero_from;
  el.innerHTML = `
    <div class="mesh-head">
      <h2 class="panel-h">メッシュの詳細 <span class="panel-id">${esc(props.MESH_ID)}</span></h2>
      <button type="button" class="mesh-close" data-mesh-close aria-label="メッシュの詳細を閉じる">×</button>
    </div>
    <p class="panel-figure"><span class="panel-year">${year}年</span> ${formatPop(now)}
      <span class="panel-sub">${year === 2020 ? "" : "2020年比 "}${formatChange(now, values[2020], year)}</span></p>
    <dl class="panel-dl">
      <dt>地区</dt><dd>${esc(props.area)}（${esc(props.area_src)}）</dd>
      <dt>つながり</dt><dd>${props.isolated ? `離れた居住地（${esc(props.cluster)}）` : "メインの塊"}</dd>
      <dt>2070年までの維持率</dt><dd>${props.class === "zero" ? esc(summary.class_labels.zero) : `${formatRate(props.ratio_2070)}（${esc(summary.class_labels[props.class])}）`}</dd>
      ${zeroFrom ? `<dt>推計上0</dt><dd>${zeroFrom}年から</dd>` : ""}
      ${agedText ? `<dt>高齢化率（${year}年）</dt><dd>${agedText}</dd>` : ""}
      ${riverText ? `<dt>横瀬川からの距離</dt><dd>${esc(riverText)}</dd>` : ""}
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

// ------------------------------------------------------------ 高齢化率の推移
/** 町全体と地区別の高齢化率（65歳以上の割合）の推移。年齢別のデータは2025年以降のみ */
export function renderAging(el, summary, year) {
  const years = summary.years.filter((y) => summary.town.aged_65_rate[String(y)] !== undefined);
  const last = years.at(-1);
  const pct = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v * 100]));
  const colors = [cssVar("--series-a"), cssVar("--series-b")];
  const rows = [
    { label: "町全体", values: pct(summary.town.aged_65_rate), color: cssVar("--series-town"), dash: "4 3" },
    ...summary.area_order.map((name, i) => ({ label: name, values: pct(summary.areas[name].aged_65_rate), color: colors[i], focus: `area:${name}` })),
  ];
  el.innerHTML = `
    <h2 class="panel-h">高齢化率の推移</h2>
    <p class="panel-note">65歳以上の割合（${years[0]}年〜。2020年は年齢別のデータなし）。点線は町全体</p>
    ${lineChart({
      years,
      series: rows.map((r) => ({ label: r.label, values: r.values, color: r.color, dash: r.dash })),
      endLabels: rows.map((r) => [r.label, `${last}年 ${r.values[last].toFixed(1)}%`]),
      endLabelFocus: rows.map((r) => r.focus),
      selectedYear: years.includes(year) ? year : undefined,
      yMax: 100,
      yTicks: [0, 50, 100],
      yFormat: (v) => `${Math.round(v)}%`,
      title: `町全体と地区別の高齢化率の推移（${years[0]}〜${last}年）`,
    })}
    <p class="panel-note">${year === 2020 ? "2020年は年齢別のデータがないため、線は2025年から。" : ""}地区別の値は、秘匿で近くのメッシュと合算された分の誤差を含みます（2035年以降、毎年1組が地区をまたぐ。「このマップについて」）</p>`;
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
      <div><p class="census-label">推計（R6国政局推計）</p><p class="census-value">${withUnit(nf.format(Math.round(est)), "人")}</p><p class="panel-note">160メッシュの合計</p></div>
      <div><p class="census-label">国勢調査</p><p class="census-value">${withUnit(nf.format(c.value), "人")}</p><p class="panel-note">速報値、${esc(c.publisher)} ${yy}年${mm}月${dd}日発表</p></div>
    </div>
    <p class="panel-sub">速報は推計より ${nf.format(Math.abs(Math.round(diff)))}人${diff < 0 ? "少ない" : "多い"}（${((diff / est) * 100).toFixed(1).replace("-", "−")}%）。
      出典：<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.publisher)}「${esc(c.title)}」</a></p>`;
}
