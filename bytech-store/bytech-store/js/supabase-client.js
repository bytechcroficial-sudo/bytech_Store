(function () {
  const config = window.BYTECH_CONFIG || {};
  const missing = !config.SUPABASE_URL || !config.SUPABASE_ANON_KEY ||
    config.SUPABASE_URL.includes("PEGA_AQUI") || config.SUPABASE_ANON_KEY.includes("PEGA_AQUI") || config.SUPABASE_ANON_KEY === "xx" || config.SUPABASE_ANON_KEY.length < 20;

  window.getBytechSupabase = function () {
    if (missing) throw new Error("Falta configurar la URL y la clave pública de Supabase en js/config.js.");
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      throw new Error("No se pudo cargar la librería de Supabase. Revisa tu conexión a Internet.");
    }
    if (!window.__bytechSupabaseClient) {
      window.__bytechSupabaseClient = window.supabase.createClient(
        config.SUPABASE_URL,
        config.SUPABASE_ANON_KEY,
        { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
      );
    }
    return window.__bytechSupabaseClient;
  };

  window.BYTECH_SUPABASE_CONFIGURED = !missing;
})();
