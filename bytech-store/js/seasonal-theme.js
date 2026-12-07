(() => {
  "use strict";

  const THEMES = {
    none: { glyphs: [] },
    christmas: { glyphs: ["❄", "✧", "❄", "✦", "❅", "✧", "❄", "✦", "❄", "✧"] },
    autumn: { glyphs: ["❧", "✦", "❧", "✧", "❧", "✦", "❧", "✧", "❧", "✦"] },
    summer: { glyphs: ["☼", "✦", "✧", "☼", "✧", "✦", "☼", "✧", "☼", "✦"] },
    spring: { glyphs: ["✿", "✧", "❀", "✿", "✦", "❀", "✧", "✿", "❀", "✦"] }
  };

  function apply(theme) {
    const selected = Object.prototype.hasOwnProperty.call(THEMES, theme) ? theme : "none";
    const body = document.body;
    if (!body) return;
    document.querySelectorAll(".seasonal-ribbon, .season-name, .seasonal-name, .seasonal-label, .season-indicator").forEach(node => node.remove());
    body.dataset.season = selected;
    body.classList.remove("season-christmas", "season-autumn", "season-summer", "season-spring");
    document.getElementById("seasonalAtmosphere")?.remove();
    const themeColors = { none: "#08111f", christmas: "#08152a", autumn: "#10132a", summer: "#071b2b", spring: "#11152d" };
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColors[selected]);
    if (selected === "none") return;

    body.classList.add(`season-${selected}`);
    const overlay = document.createElement("div");
    overlay.id = "seasonalAtmosphere";
    overlay.className = `seasonal-atmosphere seasonal-atmosphere-${selected}`;
    overlay.setAttribute("aria-hidden", "true");
    THEMES[selected].glyphs.forEach((glyph, index) => {
      const particle = document.createElement("span");
      particle.className = "seasonal-particle";
      particle.textContent = glyph;
      particle.style.left = `${4 + index * 9.1}%`;
      particle.style.animationDelay = `${(index % 5) * -1.9}s`;
      particle.style.animationDuration = `${17 + (index % 4) * 2.6}s`;
      particle.style.fontSize = `${13 + (index % 4) * 4}px`;
      overlay.appendChild(particle);
    });
    body.appendChild(overlay);
  }

  async function load() {
    try {
      const client = window.getBytechSupabase?.();
      if (!client) return apply("none");
      const { data, error } = await client.from("store_settings").select("value").eq("key", "homepage_layout").maybeSingle();
      if (error) throw error;
      const raw = data?.value;
      const layout = typeof raw === "string" ? JSON.parse(raw) : raw;
      apply(layout?.seasonal_theme || "none");
    } catch (error) {
      console.warn("No se pudo cargar el estilo de temporada.", error);
      apply("none");
    }
  }

  window.BYTECH_SEASONAL = { apply, ready: load() };
})();
