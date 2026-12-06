(() => {
  "use strict";

  function fallbackLogo(img) {
    img.classList.add("hidden");
    const fallback = img.parentElement?.querySelector(".brand-copy");
    if (fallback) fallback.classList.remove("hidden");
  }

  function applyLogo(img, logoUrl) {
    const fallback = img.parentElement?.querySelector(".brand-copy");
    img.onload = () => {
      img.classList.remove("hidden");
      if (fallback) fallback.classList.add("hidden");
    };
    img.onerror = () => fallbackLogo(img);
    img.alt = "Bytech Costa Rica";
    img.src = logoUrl;
    if (img.complete && img.naturalWidth > 0) {
      img.classList.remove("hidden");
      if (fallback) fallback.classList.add("hidden");
    }
  }

  async function loadBytechBranding(client) {
    if (!client) return "";
    try {
      const { data, error } = await client
        .from("store_settings")
        .select("value")
        .eq("key", "logo_url")
        .maybeSingle();
      if (error) throw error;

      const logoUrl = String(data?.value || "").trim();
      document.querySelectorAll("[data-brand-logo]").forEach(img => {
        if (logoUrl) applyLogo(img, logoUrl);
        else fallbackLogo(img);
      });

      const favicon = document.querySelector("[data-brand-favicon]");
      if (favicon && logoUrl) favicon.href = logoUrl;
      return logoUrl;
    } catch (error) {
      console.warn("No fue posible cargar el logo de Bytech:", error.message || error);
      document.querySelectorAll("[data-brand-logo]").forEach(fallbackLogo);
      return "";
    }
  }

  window.loadBytechBranding = loadBytechBranding;

  async function autoLoadBranding() {
    if (typeof window.getBytechSupabase !== "function") return;
    try {
      await loadBytechBranding(window.getBytechSupabase());
    } catch (error) {
      console.warn("No se pudo iniciar la carga del logo:", error.message || error);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", autoLoadBranding, { once: true });
  } else {
    autoLoadBranding();
  }
})();
