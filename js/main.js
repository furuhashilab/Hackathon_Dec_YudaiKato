// 地図の初期化と状態管理
import { addAreaLabels, addDataLayers, CLASSES, setYear } from "./layers.js";
import { initYearSlider } from "./controls.js";

const DATA = {
  mesh: "./data/processed/yokoze_mesh.geojson",
  areas: "./data/processed/areas.geojson",
  rivers: "./data/processed/rivers.geojson",
  summary: "./data/processed/summary.json",
};

const PALE_STYLE = {
  version: 8,
  sources: {
    pale: {
      type: "raster",
      tiles: ["https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"],
      tileSize: 256,
      minzoom: 2,
      maxzoom: 18,
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>',
    },
  },
  layers: [{ id: "pale", type: "raster", source: "pale" }],
};

const INITIAL_PITCH = 55;

const state = { year: 2020, mesh: null, areas: null, rivers: null, summary: null };

const nf = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });

function renderStat() {
  const pop = state.summary.town.population;
  const now = pop[String(state.year)];
  const base = pop["2020"];
  document.getElementById("statYear").textContent = `${state.year}年`;
  document.getElementById("statPop").textContent = `${nf.format(Math.round(now))}人`;
  const pct = ((now - base) / base) * 100;
  document.getElementById("statDiff").textContent =
    state.year === 2020 ? "" : `2020年比 ${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`;
}

// 凡例：分類ごとのメッシュ数は summary.json の class_counts
function renderLegend() {
  const { class_labels: labels, class_counts: counts } = state.summary;
  document.getElementById("legendItems").innerHTML = CLASSES.map(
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

async function main() {
  const [mesh, areas, rivers, summary] = await Promise.all(
    [DATA.mesh, DATA.areas, DATA.rivers, DATA.summary].map((url) =>
      fetch(url).then((r) => {
        if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
        return r.json();
      })),
  );
  Object.assign(state, { mesh, areas, rivers, summary });
  renderStat();
  renderLegend();

  const map = new maplibregl.Map({
    container: "map",
    style: PALE_STYLE,
    center: [139.125, 35.975],
    zoom: 12,
    maxPitch: 70,
    attributionControl: { compact: true },
  });
  // 真上から見た範囲で合わせてから傾ける（傾けたまま fitBounds すると町が画面の奥に寄るため）
  const cam = map.cameraForBounds(meshBounds(mesh), { padding: { top: 30, bottom: 150, left: 30, right: 30 } });
  if (cam) map.jumpTo({ ...cam, pitch: INITIAL_PITCH, bearing: 0 });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
  window.yokozeMap = map; // デバッグ用

  map.on("style.load", () => addDataLayers(map, state));
  addAreaLabels(map, areas);

  initYearSlider({
    years: summary.years,
    initialYear: state.year,
    onChange: (year, duration) => {
      state.year = year;
      setYear(map, year, duration);
      renderStat();
    },
  });
}

main().catch((err) => {
  console.error(err);
  document.getElementById("statPop").textContent = "データを読み込めませんでした";
});
