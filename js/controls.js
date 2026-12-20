// 年スライダー
export function initYearSlider({ years, initialYear, onChange }) {
  const slider = document.getElementById("yearSlider");
  const ticks = document.getElementById("yearTicks");
  const labels = document.getElementById("tickLabels");

  slider.min = 0;
  slider.max = years.length - 1;
  slider.step = 1;
  slider.value = years.indexOf(initialYear);

  ticks.innerHTML = years.map((_, i) => `<option value="${i}"></option>`).join("");
  labels.innerHTML = years.map((y) => `<span>${y}</span>`).join("");

  slider.addEventListener("input", () => onChange(years[Number(slider.value)]));
}
