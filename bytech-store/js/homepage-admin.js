(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const DEFAULT_LAYOUT = {
    promotions: { enabled: true, eyebrow: "OPORTUNIDADES BYTECH", title: "Promociones", accent: "destacadas.", subtitle: "Precios especiales en productos seleccionados.", product_ids: [] },
    custom: { enabled: false, type: "products", eyebrow: "BYTECH", title: "Una selección", accent: "especial.", subtitle: "", body: "", product_ids: [], link_text: "", link_url: "" },
    brands: { enabled: true, eyebrow: "MARCAS DISPONIBLES", title: "Marcas", accent: "seleccionadas.", subtitle: "Una selección de marcas disponibles en Bytech.", brand_names: [], max_items: 6 }
  };

  let db;
  let products = [];
  let availableBrands = [];
  let selectedPromoIds = new Set();
  let selectedCustomIds = new Set();
  let selectedBrandNames = new Set();

  function setStatus(message, type = "") {
    const node = $("homepageLayoutStatus");
    if (!node) return;
    node.textContent = message;
    node.className = `admin-status${type ? ` ${type}` : ""}`;
  }

  function normalizeLayout(raw) {
    const layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
    if (raw && typeof raw === "object") {
      for (const key of Object.keys(layout)) {
        if (raw[key] && typeof raw[key] === "object") layout[key] = { ...layout[key], ...raw[key] };
      }
    }
    return layout;
  }

  function productIsDiscounted(product) {
    const normal = Number(product.normal_price ?? product.price ?? 0);
    const sale = Number(product.discount_price ?? 0);
    return Number.isFinite(normal) && Number.isFinite(sale) && normal > 0 && sale >= 0 && sale < normal;
  }

  function productSearchText(product) {
    return [product.title, product.brand, product.parent_category, product.category, product.slug]
      .filter(Boolean).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  function makePickerRow({ checked, title, detail, value, onChange }) {
    const label = document.createElement("label");
    label.className = "homepage-picker-item";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = checked;
    input.value = value;
    input.addEventListener("change", () => onChange(input.checked, input));
    const copy = document.createElement("span");
    copy.className = "homepage-picker-copy";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const small = document.createElement("small");
    small.textContent = detail || "";
    copy.append(strong, small);
    label.append(input, copy);
    return label;
  }

  function renderSelectionSummary(summaryId, countId, selected, options, singularLabel, pluralLabel, getKey, getTitle, maxCount = null, availableCount = options.length) {
    const summary = $(summaryId);
    const count = $(countId);
    if (count) {
      const limitText = Number.isFinite(maxCount) ? ` · máximo ${maxCount}` : "";
      count.textContent = `${selected.size} ${selected.size === 1 ? "seleccionado" : "seleccionados"} · ${availableCount} disponibles${limitText}`;
    }
    if (!summary) return;
    summary.replaceChildren();
    const selectedOptions = [...selected]
      .map(key => options.find(option => String(getKey(option)) === String(key)))
      .filter(Boolean);
    if (!selected.size) {
      summary.textContent = `Ningún ${singularLabel} seleccionado. Usá el buscador y abrí «Seleccionar ${pluralLabel}».`;
      return;
    }
    const lead = document.createElement("span");
    lead.className = "homepage-selection-count";
    lead.textContent = `${selected.size} ${selected.size === 1 ? singularLabel : pluralLabel} ${selected.size === 1 ? "seleccionado" : "seleccionados"}:`;
    summary.appendChild(lead);
    selectedOptions.slice(0, 4).forEach(option => {
      const chip = document.createElement("span");
      chip.className = "homepage-selection-chip";
      chip.textContent = getTitle(option);
      summary.appendChild(chip);
    });
    if (selected.size > selectedOptions.length) {
      const extra = document.createElement("span");
      extra.className = "homepage-selection-more";
      extra.textContent = `+${selected.size - selectedOptions.length} no disponibles`;
      summary.appendChild(extra);
    } else if (selected.size > 4) {
      const extra = document.createElement("span");
      extra.className = "homepage-selection-more";
      extra.textContent = `+${selected.size - 4} más`;
      summary.appendChild(extra);
    }
  }

  function renderProductPicker(containerId, searchId, selected, filteredProducts, maxCount = 8, summaryId, countId) {
    const container = $(containerId);
    const query = String($(searchId).value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    container.replaceChildren();
    const visible = filteredProducts.filter(product => !query || productSearchText(product).includes(query));
    renderSelectionSummary(summaryId, countId, selected, products, "producto", "productos", product => product.id, product => product.title || "Producto sin nombre", maxCount, filteredProducts.length);
    if (!visible.length) {
      const empty = document.createElement("p");
      empty.className = "homepage-picker-empty";
      empty.textContent = filteredProducts.length ? "No hay coincidencias con esa búsqueda." : "No hay productos disponibles para seleccionar.";
      container.appendChild(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    visible.forEach(product => {
      const detailParts = [product.brand, product.parent_category, product.category].filter(Boolean);
      const detail = detailParts.join(" · ") + (productIsDiscounted(product) ? " · En promoción" : "");
      const row = makePickerRow({
        checked: selected.has(String(product.id)),
        title: product.title || "Producto sin nombre",
        detail,
        value: product.id,
        onChange: (checked, input) => {
          const id = String(product.id);
          if (checked && selected.size >= maxCount) {
            input.checked = false;
            setStatus(`Podés elegir un máximo de ${maxCount} productos para esta sección.`, "error");
            return;
          }
          if (checked) selected.add(id); else selected.delete(id);
          renderSelectionSummary(summaryId, countId, selected, products, "producto", "productos", item => item.id, item => item.title || "Producto sin nombre", maxCount);
          setStatus(`${selected.size} producto(s) seleccionado(s).`);
        }
      });
      fragment.appendChild(row);
    });
    container.appendChild(fragment);
  }

  function renderBrandPicker() {
    const container = $("homeBrandPicker");
    const query = String($("homeBrandSearch").value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const visible = availableBrands.filter(brand => !query || brand.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().includes(query));
    container.replaceChildren();
    renderSelectionSummary("homeBrandSelectionSummary", "homeBrandPickerCount", selectedBrandNames, availableBrands, "marca", "marcas", brand => brand, brand => brand);
    if (!visible.length) {
      const empty = document.createElement("p");
      empty.className = "homepage-picker-empty";
      empty.textContent = availableBrands.length ? "No se encontraron marcas." : "No hay marcas asociadas a productos publicados.";
      container.appendChild(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    visible.forEach(brand => fragment.appendChild(makePickerRow({
      checked: selectedBrandNames.has(brand), title: brand,
      detail: `${products.filter(product => String(product.brand || "").trim() === brand).length} producto(s) publicados`,
      value: brand,
      onChange: checked => {
        if (checked) selectedBrandNames.add(brand); else selectedBrandNames.delete(brand);
        renderSelectionSummary("homeBrandSelectionSummary", "homeBrandPickerCount", selectedBrandNames, availableBrands, "marca", "marcas", item => item, item => item);
        setStatus(`${selectedBrandNames.size} marca(s) seleccionada(s).`);
      }
    })));
    container.appendChild(fragment);
  }

  function toggleCustomType() {
    const isText = $("homeCustomType").value === "text";
    $("homeCustomTextField").hidden = !isText;
    $("homeCustomProductsField").hidden = isText;
  }

  function assignLayout(raw) {
    const layout = normalizeLayout(raw);
    const promo = layout.promotions;
    const custom = layout.custom;
    const brands = layout.brands;
    $("homePromotionsEnabled").checked = promo.enabled !== false;
    $("homePromotionsEyebrow").value = promo.eyebrow || "";
    $("homePromotionsTitle").value = promo.title || "";
    $("homePromotionsAccent").value = promo.accent || "";
    $("homePromotionsSubtitle").value = promo.subtitle || "";
    selectedPromoIds = new Set((Array.isArray(promo.product_ids) ? promo.product_ids : []).map(String));

    $("homeCustomEnabled").checked = custom.enabled === true;
    $("homeCustomType").value = custom.type === "text" ? "text" : "products";
    $("homeCustomEyebrow").value = custom.eyebrow || "";
    $("homeCustomTitle").value = custom.title || "";
    $("homeCustomAccent").value = custom.accent || "";
    $("homeCustomSubtitle").value = custom.subtitle || "";
    $("homeCustomBody").value = custom.body || "";
    $("homeCustomLinkText").value = custom.link_text || "";
    $("homeCustomLinkUrl").value = custom.link_url || "";
    selectedCustomIds = new Set((Array.isArray(custom.product_ids) ? custom.product_ids : []).map(String));

    $("homeBrandsEnabled").checked = brands.enabled !== false;
    $("homeBrandsEyebrow").value = brands.eyebrow || "";
    $("homeBrandsTitle").value = brands.title || "";
    $("homeBrandsAccent").value = brands.accent || "";
    $("homeBrandsSubtitle").value = brands.subtitle || "";
    $("homeBrandsMaxItems").value = String([4, 6, 8, 10].includes(Number(brands.max_items)) ? Number(brands.max_items) : 6);
    selectedBrandNames = new Set(Array.isArray(brands.brand_names) ? brands.brand_names : []);
    toggleCustomType();
    renderPickers();
  }

  function renderPickers() {
    const discounted = products.filter(productIsDiscounted);
    renderProductPicker("homePromoProductPicker", "homePromoProductSearch", selectedPromoIds, discounted, 8, "homePromoSelectionSummary", "homePromoPickerCount");
    renderProductPicker("homeCustomProductPicker", "homeCustomProductSearch", selectedCustomIds, products, 8, "homeCustomSelectionSummary", "homeCustomPickerCount");
    renderBrandPicker();
  }

  function collectLayout() {
    const linkText = $("homeCustomLinkText").value.trim();
    const linkUrl = $("homeCustomLinkUrl").value.trim();
    if (linkText && linkUrl && !/^(https:\/\/|\/|#|[a-z0-9_-]+\.html)/i.test(linkUrl)) {
      throw new Error("El enlace de la sección personalizada debe ser una URL HTTPS o una ruta interna de la tienda.");
    }
    return {
      promotions: {
        enabled: $("homePromotionsEnabled").checked,
        eyebrow: $("homePromotionsEyebrow").value.trim(),
        title: $("homePromotionsTitle").value.trim(),
        accent: $("homePromotionsAccent").value.trim(),
        subtitle: $("homePromotionsSubtitle").value.trim(),
        product_ids: [...selectedPromoIds].slice(0, 8)
      },
      custom: {
        enabled: $("homeCustomEnabled").checked,
        type: $("homeCustomType").value === "text" ? "text" : "products",
        eyebrow: $("homeCustomEyebrow").value.trim(),
        title: $("homeCustomTitle").value.trim(),
        accent: $("homeCustomAccent").value.trim(),
        subtitle: $("homeCustomSubtitle").value.trim(),
        body: $("homeCustomBody").value.trim(),
        product_ids: [...selectedCustomIds].slice(0, 8),
        link_text: linkText,
        link_url: linkUrl
      },
      brands: {
        enabled: $("homeBrandsEnabled").checked,
        eyebrow: $("homeBrandsEyebrow").value.trim(),
        title: $("homeBrandsTitle").value.trim(),
        accent: $("homeBrandsAccent").value.trim(),
        subtitle: $("homeBrandsSubtitle").value.trim(),
        brand_names: [...selectedBrandNames],
        max_items: Number($("homeBrandsMaxItems").value) || 6
      }
    };
  }

  async function loadSettings() {
    const { data, error } = await db.from("store_settings").select("value").eq("key", "homepage_layout").maybeSingle();
    if (error) throw error;
    if (!data?.value) {
      assignLayout(DEFAULT_LAYOUT);
      return;
    }
    let parsed;
    try { parsed = JSON.parse(data.value); }
    catch { throw new Error("La configuración guardada de la página principal no es válida. Podés restablecer los valores sugeridos."); }
    assignLayout(parsed);
  }

  async function loadEditorData() {
    const [productResult, brandResult] = await Promise.all([
      db.from("products").select("id,slug,title,brand,parent_category,category,price,normal_price,discount_price,status").eq("status", "active").order("title", { ascending: true }),
      db.from("brands").select("id,name").order("name", { ascending: true })
    ]);
    if (productResult.error) throw productResult.error;
    products = productResult.data || [];
    const brandRows = brandResult.error ? [] : (brandResult.data || []);
    const fromProducts = products.map(product => String(product.brand || "").trim()).filter(Boolean);
    availableBrands = [...new Set([...brandRows.map(item => String(item.name || "").trim()), ...fromProducts].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "es"));
    await loadSettings();
  }

  async function saveLayout() {
    const button = $("saveHomepageLayoutBtn");
    const original = button.textContent;
    button.disabled = true;
    button.textContent = "Guardando…";
    setStatus("Guardando configuración de la página principal…");
    try {
      const layout = collectLayout();
      const { error } = await db.from("store_settings").upsert({
        key: "homepage_layout",
        value: JSON.stringify(layout),
        updated_at: new Date().toISOString()
      }, { onConflict: "key" });
      if (error) throw error;
      setStatus("Cambios guardados. Actualizá la página principal para verlos.", "success");
    } catch (error) {
      console.error(error);
      setStatus(error.message || "No se pudieron guardar los cambios.", "error");
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  async function verifyAccess() {
    db = window.getBytechSupabase();
    const { data: sessionData, error: sessionError } = await db.auth.getSession();
    if (sessionError) throw sessionError;
    const user = sessionData?.session?.user;
    if (!user) return false;
    const { data: admin, error } = await db.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    return Boolean(admin);
  }

  async function init() {
    try {
      const authorized = await verifyAccess();
      $("homeEditorLoading").classList.add("hidden");
      if (!authorized) {
        $("homeEditorAccessDenied").classList.remove("hidden");
        $("homeEditorDashboard").classList.add("hidden");
        return;
      }
      await loadEditorData();
      $("homeEditorDashboard").classList.remove("hidden");
    } catch (error) {
      console.error(error);
      $("homeEditorLoading").classList.remove("hidden");
      $("homeEditorLoading").querySelector(".admin-subtitle").textContent = error.message || "No se pudo abrir el editor. Revisá la conexión a Supabase.";
    }
  }

  $("homePromoProductSearch").addEventListener("input", () => {
    $("homePromoPickerDisclosure").open = Boolean($("homePromoProductSearch").value.trim());
    renderPickers();
  });
  $("homeCustomProductSearch").addEventListener("input", () => {
    $("homeCustomPickerDisclosure").open = Boolean($("homeCustomProductSearch").value.trim());
    renderPickers();
  });
  $("homeBrandSearch").addEventListener("input", () => {
    $("homeBrandPickerDisclosure").open = Boolean($("homeBrandSearch").value.trim());
    renderBrandPicker();
  });
  $("homeCustomType").addEventListener("change", toggleCustomType);
  $("saveHomepageLayoutBtn").addEventListener("click", () => { void saveLayout(); });
  $("resetHomepageLayoutBtn").addEventListener("click", () => {
    if (!confirm("¿Restablecer los valores sugeridos? La selección manual de promociones, productos y marcas volverá a quedar vacía.")) return;
    assignLayout(DEFAULT_LAYOUT);
    setStatus("Valores sugeridos cargados. Presioná Guardar para aplicarlos.");
  });
  $("homeEditorLogout").addEventListener("click", async () => {
    if (db) await db.auth.signOut();
    window.location.href = "admin.html";
  });

  void init();
})();
