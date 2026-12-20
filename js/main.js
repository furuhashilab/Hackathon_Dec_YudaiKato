// 地図の初期化と状態管理
import { addAreaLabels, addDataLayers, addStationLabels, CLASSES, meshAt, meshFrames, setPosition, setSelected, setTop18, setZeroYear } from "./layers.js";
import { initYearSlider } from "./controls.js";
import { BASEMAPS, DEFAULT_BASEMAP, muteBasemap, switchBasemap } from "./basemaps.js";
import { renderAreas, renderCensusCard, renderClusters, renderMesh, renderTown } from "./panel.js";

const DATA = {
  mesh: "./data/processed/yokoze_mesh.geojson",
  areas: "./data/processed/areas.geojson",
  rivers: "./data/processed/rivers.geojson",
  stations: "./data/processed/stations.geojson",
  summary: "./data/processed/summary.json",
};

const INITIAL_PITCH = 45;
const TOP_VIEW_MS = 800; // 真上／斜めの切り替え時間

// 比較用：?theme=dark で背景を暗くした版。CSS 変数を読む前（レイヤ追加前）にクラスを付ける
const THEME = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";
document.documentElement.classList.toggle("theme-dark", THEME === "dark");
const MOBILE = window.matchMedia("(max-width: 767px)");

const state = { year: 2020, mesh: null, frames: null, areas: null, rivers: null, stations: null, summary: null, selectedId: null, top18: false, basemap: DEFAULT_BASEMAP };

const nf = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
const $ = (id) => document.getElementById(id);

function renderStat() {
  const pop = state.summary.town.population;
  const now = pop[String(state.year)];
  const base = pop["2020"];
  $("statYear").textContent = `${state.year}年`;
  $("statPop").textContent = `${nf.format(Math.round(now))}人`;
  const pct = ((now - base) / base) * 100;
  $("statDiff").textContent = state.year === 2020 ? "" : `2020年比 ${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`;
}

function selectedProps() {
  if (!state.selectedId) return null;
  return state.mesh.features.find((f) => f.properties.MESH_ID === state.selectedId)?.properties ?? null;
}

function renderPanel() {
  const { summary, year } = state;
  renderMesh($("meshSection"), summary, selectedProps(), year);
  renderTown($("townSection"), summary, year);
  renderAreas($("areaSection"), summary, year);
  renderClusters($("clusterSection"), summary, year);
}

// 凡例：分類ごとのメッシュ数は summary.json の class_counts
function renderLegend() {
  const { class_labels: labels, class_counts: counts } = state.summary;
  $("legendItems").innerHTML = CLASSES.map(
    (c) => `<li><span class="swatch swatch-${c}" aria-hidden="true"></span>${labels[c]}<span class="legend-count">${counts[c]}メッシュ</span></li>`,
  ).join("");
}

const pctText = (to, from) => {
  const p = ((to - from) / from) * 100;
  return `${p >= 0 ? "+" : "−"}${Math.abs(p).toFixed(1)}%`;
};

// 結論バー：数値は summary.json から
function renderSummaryBar() {
  const { town, clusters } = state.summary;
  const p20 = town.population["2020"], p70 = town.population["2070"];
  const iso = clusters.isolated.population;
  $("summaryMain").innerHTML =
    `横瀬町の人口 <b>${nf.format(Math.round(p20))}人</b>（2020年）→ <b>${nf.format(Math.round(p70))}人</b>（2070年推計、${pctText(p70, p20)}）｜離れた集落は <b>${pctText(iso["2070"], iso["2020"])}</b>`;
  // バーの高さ（折り返しで変わる）を CSS 変数に入れ、地図・パネル・凡例の上端をそろえる
  const bar = $("summaryBar");
  const setH = () => document.documentElement.style.setProperty("--bar-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  setH();
  new ResizeObserver(setH).observe(bar);
}

// 真上から見る／斜めから見る。PC は地図右上（ズームボタンの下）、スマホは下部パネルのボタン（どちらも data-view-toggle）
class ViewToggleControl {
  onAdd() {
    this._el = document.createElement("div");
    this._el.className = "maplibregl-ctrl maplibregl-ctrl-group view-toggle-ctrl";
    this._el.innerHTML = '<button type="button" class="view-toggle-btn" data-view-toggle aria-pressed="false">真上から見る</button>';
    return this._el;
  }
  onRemove() {
    this._el.remove();
  }
}

function initViewToggle(map, bounds) {
  let tilted = null; // 真上に切り替える前の視点（戻すときに使う）
  const update = () => {
    const top = map.getPitch() < 1;
    for (const b of document.querySelectorAll("[data-view-toggle]")) {
      b.textContent = top ? "斜めから見る" : "真上から見る";
      b.setAttribute("aria-pressed", String(top));
    }
  };
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-view-toggle]")) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : TOP_VIEW_MS;
    if (map.getPitch() < 1) {
      map.easeTo({ ...(tilted ?? { pitch: INITIAL_PITCH }), duration });
    } else {
      tilted = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
      // 真上からは町全体が凡例・下部パネルを避けて入るように寄せる（真上なら cameraForBounds がそのまま使える）
      const a = freeArea(map, 16);
      const box = map.getContainer().getBoundingClientRect();
      const cam = map.cameraForBounds(bounds, {
        padding: { left: a.left, right: box.width - a.right, top: a.top, bottom: box.height - a.bottom },
        bearing: 0,
      });
      map.easeTo({ ...(cam ?? {}), pitch: 0, bearing: 0, duration });
    }
  });
  map.on("pitchend", update);
  update();
}

// 凡例（スマホでは折りたたみ。初期状態は閉じて「凡例」ボタンだけ）
function initLegendToggle() {
  const legend = document.querySelector(".legend");
  const button = $("legendToggle");
  button.addEventListener("click", () => {
    const open = !legend.classList.contains("is-open");
    legend.classList.toggle("is-open", open);
    button.setAttribute("aria-expanded", String(open));
  });
}

// ホバーのツールチップ（マウスのある PC のみ）
const CAN_HOVER = window.matchMedia("(hover: hover) and (pointer: fine) and (min-width: 768px)");
function initTooltip(map) {
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "mesh-tip", offset: 12, maxWidth: "240px" });
  map.on("mousemove", (e) => {
    if (!CAN_HOVER.matches) return;
    const p = meshAt(map, e.point);
    if (!p) { popup.remove(); return; }
    const v = p[`PTN_${state.year}`];
    const pop = v === 0 ? "推計上0" : `${nf.format(Math.round(v))}人`;
    popup.setLngLat(e.lngLat).setHTML(
      `<div>${p.area}</div><div>${state.year}年 <b>${pop}</b></div>` +
      `<div class="tip-class"><span class="swatch swatch-${p.class}" aria-hidden="true"></span>${p.class === "zero" ? "" : "維持率 "}${state.summary.class_labels[p.class]}</div>`,
    ).addTo(map);
  });
  map.getCanvas().addEventListener("mouseleave", () => popup.remove());
}

function meshBounds(fc) {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of fc.features) {
    for (const [x, y] of f.geometry.coordinates[0]) {
      w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y);
    }
  }
  return [[w, s], [e, n]];
}

// ---------------------------------------------------- パネル（スマホはボトムシート）
function setSheetOpen(open) {
  $("panel").classList.toggle("is-open", open);
  $("panelOpen").setAttribute("aria-expanded", String(open));
}

function initPanelControls() {
  $("panelOpen").addEventListener("click", () => setSheetOpen(!$("panel").classList.contains("is-open")));
  $("panelClose").addEventListener("click", () => setSheetOpen(false));
  const dialog = $("aboutDialog");
  $("aboutButton").addEventListener("click", () => dialog.showModal());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // 外側のクリックで閉じる
}

// 発表モード（PC）：右パネルを畳んで地図を広げる。もう一度押すと戻る
function initPresentMode(map) {
  const button = $("presentButton");
  button.addEventListener("click", () => {
    const on = !document.body.classList.contains("is-presenting");
    document.body.classList.toggle("is-presenting", on);
    button.setAttribute("aria-pressed", String(on));
    button.textContent = on ? "パネルを表示" : "全画面";
    map.resize();
  });
}

/**
 * 初期視点：柱の範囲が、地図の見える部分（凡例と下部パネルを除いた領域）に収まる最大の大きさになるよう合わせる。
 * 傾けた状態で範囲の四隅を画面に投影し、はみ出し・余りに応じてズームと中心を数回補正する
 * （真上から合わせてから傾けると、縦が縮んで町が小さくなるため）。上の余白は高い柱が伸びる分。
 */
/** 地図の中で、凡例・下部パネル・右上のボタンを除いた「町を置ける領域」（地図コンテナ内の座標） */
function freeArea(map, topExtra) {
  const box = map.getContainer().getBoundingClientRect();
  const controls = document.querySelector(".controls").getBoundingClientRect();
  const legend = document.querySelector(".legend").getBoundingClientRect();
  return MOBILE.matches
    ? { left: 16, right: box.width - 48, top: legend.bottom - box.top + topExtra, bottom: controls.top - box.top - 10 }
    : { left: legend.right - box.left + 16, right: box.width - 48, top: topExtra, bottom: controls.top - box.top - 16 };
}

function initialCamera(map, bounds) {
  const box = map.getContainer().getBoundingClientRect();
  const target = freeArea(map, MOBILE.matches ? 60 : 60);
  const [[w, s], [e, n]] = bounds;
  const corners = [[w, s], [e, s], [e, n], [w, n]];
  map.jumpTo({ center: [(w + e) / 2, (s + n) / 2], zoom: 12, pitch: INITIAL_PITCH, bearing: 0 });
  for (let i = 0; i < 4; i++) {
    const pts = corners.map((c) => map.project(c));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const k = Math.min((target.right - target.left) / (Math.max(...xs) - Math.min(...xs)),
                       (target.bottom - target.top) / (Math.max(...ys) - Math.min(...ys)));
    const mid = map.unproject([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]);
    const want = map.unproject([(target.left + target.right) / 2, (target.top + target.bottom) / 2]);
    const c = map.getCenter();
    map.jumpTo({ center: [c.lng + (mid.lng - want.lng), c.lat + (mid.lat - want.lat)], zoom: map.getZoom() + Math.log2(k) });
  }
  return { center: map.getCenter(), zoom: map.getZoom(), pitch: INITIAL_PITCH, bearing: 0 };
}

function initTop18(map) {
  const button = $("top18Button");
  const message = $("top18Message");
  const { top18, town } = state.summary;
  message.textContent = `2070年の町全体 ${nf.format(Math.round(town.population["2070"]))}人 ≒ 2020年の上位18ブロック ${nf.format(Math.round(top18.population_2020))}人`;
  button.addEventListener("click", () => {
    state.top18 = !state.top18;
    button.setAttribute("aria-pressed", String(state.top18));
    message.hidden = !state.top18;
    setTop18(map, state.top18);
  });
}

// 背景地図の切り替え。年・選択メッシュ・上位18の状態は state に持ち、style.load で addDataLayers() が復元する
function initBasemapSwitch(map) {
  const box = $("basemapSwitch");
  for (const [key, b] of Object.entries(BASEMAPS)) {
    const label = document.createElement("label");
    label.innerHTML = `<input type="radio" name="basemap" value="${key}"${key === state.basemap ? " checked" : ""}><span>${b.label}</span>`;
    box.append(label);
  }
  box.addEventListener("change", (e) => {
    const key = e.target.value;
    if (key === state.basemap) return;
    state.basemap = key;
    switchBasemap(map, key);
  });
}

async function main() {
  const urls = [DATA.mesh, DATA.areas, DATA.rivers, DATA.stations, DATA.summary];
  const [mesh, areas, rivers, stations, summary] = await Promise.all(
    urls.map((url) =>
      fetch(url).then((r) => {
        if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
        return r.json();
      })),
  );
  Object.assign(state, { mesh, frames: meshFrames(mesh), areas, rivers, stations, summary, years: summary.years });
  renderSummaryBar();
  renderStat();
  renderLegend();
  renderPanel();
  renderCensusCard($("censusSection"), summary);
  initPanelControls();
  initLegendToggle();

  const map = new maplibregl.Map({
    container: "map",
    style: BASEMAPS[state.basemap].style,
    center: [139.125, 35.975],
    zoom: 12,
    maxPitch: 70,
    attributionControl: { compact: true },
  });
  const cam = initialCamera(map, meshBounds(mesh));
  if (cam) map.jumpTo(cam);
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
  map.addControl(new ViewToggleControl(), "top-right");
  window.yokozeMap = map; // デバッグ用

  // 下部の操作パネルが帰属表示（出典）を隠さないよう、帰属表示の高さを CSS 変数に入れる
  const attrib = map.getContainer().querySelector(".maplibregl-ctrl-bottom-right");
  if (attrib) {
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--attrib-h", `${Math.ceil(attrib.getBoundingClientRect().height)}px`);
    }).observe(attrib);
  }

  map.on("style.load", () => {
    muteBasemap(map, state.basemap);
    addDataLayers(map, state);
    setTop18(map, state.top18);
  });
  addAreaLabels(map, areas);
  addStationLabels(map, stations);
  initTop18(map);
  initBasemapSwitch(map);
  initPresentMode(map);
  initTooltip(map);
  initViewToggle(map, meshBounds(mesh));

  map.on("click", (e) => {
    const props = meshAt(map, e.point);
    state.selectedId = props?.MESH_ID ?? null;
    setSelected(map, state.selectedId);
    renderMesh($("meshSection"), summary, selectedProps(), state.year);
    if (props) {
      if (MOBILE.matches) setSheetOpen(true);
      $("meshSection").scrollIntoView({ block: "start", behavior: "smooth" });
    }
  });
  map.on("mousemove", (e) => {
    map.getCanvas().style.cursor = meshAt(map, e.point) ? "pointer" : "";
  });

  initYearSlider({
    years: summary.years,
    initialYear: state.year,
    // 毎フレーム：柱の高さだけ（式の差し替え）
    onPosition: (pos) => setPosition(map, summary.years, pos),
    // 表示する5年値が変わったときだけ：数字・点線・パネル・グラフ
    onYear: (year) => {
      state.year = year;
      setZeroYear(map, year);
      renderStat();
      renderPanel();
    },
  });
}

main().catch((err) => {
  console.error(err);
  $("statPop").textContent = "データを読み込めませんでした";
});
