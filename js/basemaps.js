// 背景地図の定義と切り替え
// 帰属表示は各ソースが持つ（地理院タイルは下の attribution、OpenFreeMap はタイルの TileJSON の attribution）。
// setStyle で背景を替えると帰属表示も自動で入れ替わる。データの出典は addDataLayers() のソースが常に出す。

export const BASEMAPS = {
  pale: {
    label: "地理院 淡色",
    style: {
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
    },
  },
  // OpenFreeMap（キー・登録不要、利用回数の制限なし、SLA なし）。帰属表示：OpenFreeMap © OpenMapTiles Data from OpenStreetMap
  osm: {
    label: "OpenFreeMap",
    style: "https://tiles.openfreemap.org/styles/positron",
  },
};

export const DEFAULT_BASEMAP = "pale";

/**
 * 背景地図を切り替える。カメラ（中心・ズーム・傾き・向き）は切り替え後に戻す。
 * データのレイヤは呼び出し側の style.load で addDataLayers() により復元する。
 */
export function switchBasemap(map, key) {
  const camera = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
  map.once("style.load", () => map.jumpTo(camera));
  map.setStyle(BASEMAPS[key].style, { diff: false });
}
