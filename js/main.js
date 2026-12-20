// 地図の初期化と状態管理
import { addAreaLabels, addDataLayers, addStationLabels, CLASSES, meshAt, setSelected, setTop18, setYear } from "./layers.js";
import { initYearSlider } from "./controls.js";
import { BASEMAPS, DEFAULT_BASEMAP, switchBasemap } from "./basemaps.js";
import { renderAreas, renderCensusCard, renderClusters, renderMesh, renderTown } from "./panel.js";

const DATA = {
  mesh: "./data/processed/yokoze_mesh.geojson",
  areas: "./data/processed/areas.geojson",
  rivers: "./data/processed/rivers.geojson",
  stations: "./data/processed/stations.geojson",
  summary: "./data/processed/summary.json",
};

const INITIAL_PITCH = 55;
const MOBILE = window.matchMedia("(max-width: 767px)");

const state = { year: 2020, mesh: null, areas: null, rivers: null, stations: null, summary: null, selectedId: null, top18: false, basemap: DEFAULT_BASEMAP };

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
    (c) => `<li><span class="swatch swatch-${c}" aria-hidden="true"></span>${labels[c]}<span class="legend-count">${counts[c]}</span></li>`,
  ).join("");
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
  Object.assign(state, { mesh, areas, rivers, stations, summary });
  renderStat();
  renderLegend();
  renderPanel();
  renderCensusCard($("censusSection"), summary);
  initPanelControls();

  const map = new maplibregl.Map({
    container: "map",
    style: BASEMAPS[state.basemap].style,
    center: [139.125, 35.975],
    zoom: 12,
    maxPitch: 70,
    attributionControl: { compact: true },
  });
  // 真上から見た範囲で合わせてから傾ける（傾けたまま fitBounds すると町が画面の奥に寄るため）
  // PC では左上の凡例の幅だけ左を空け、2020年の高い柱（町の西側）が凡例に重ならないようにする
  const legendEl = document.querySelector(".legend");
  const legendPad = legendEl && window.innerWidth >= 768 ? Math.round(legendEl.getBoundingClientRect().width) + 24 : 30;
  const cam = map.cameraForBounds(meshBounds(mesh), { padding: { top: 70, bottom: 150, left: legendPad, right: 30 } });
  if (cam) map.jumpTo({ ...cam, pitch: INITIAL_PITCH, bearing: 0 });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
  window.yokozeMap = map; // デバッグ用

  // 下部の操作パネルが帰属表示（出典）を隠さないよう、帰属表示の高さを CSS 変数に入れる
  const attrib = map.getContainer().querySelector(".maplibregl-ctrl-bottom-right");
  if (attrib) {
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--attrib-h", `${Math.ceil(attrib.getBoundingClientRect().height)}px`);
    }).observe(attrib);
  }

  map.on("style.load", () => {
    addDataLayers(map, state);
    setTop18(map, state.top18);
  });
  addAreaLabels(map, areas);
  addStationLabels(map, stations);
  initTop18(map);
  initBasemapSwitch(map);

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
    onChange: (year, duration) => {
      state.year = year;
      setYear(map, year, duration);
      renderStat();
      renderPanel();
    },
  });
}

main().catch((err) => {
  console.error(err);
  $("statPop").textContent = "データを読み込めませんでした";
});
