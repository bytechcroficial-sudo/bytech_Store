(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const STORAGE_BUCKET = "bytech-assets";
  const MAX_BLOCKS = 10;
  const MAX_PRODUCTS_PER_BLOCK = 8;
  const DEFAULT_LAYOUT = {
    hero: {
      enabled: true,
      eyebrow: "EQUIPÁ TU ESPACIO",
      title: "Tecnología que",
      accent: "conecta con vos.",
      description: "Descubrí accesorios, audio y tecnología seleccionada para acompañarte todos los días.",
      primary_text: "Explorar productos",
      primary_url: "#catalogo",
      secondary_text: "Ver promociones",
      secondary_url: "search.html?promo=1"
    },
    benefits_enabled: true,
    promotions: {
      enabled: true,
      eyebrow: "OPORTUNIDADES BYTECH",
      title: "Promociones",
      accent: "destacadas.",
      subtitle: "Precios especiales en productos seleccionados.",
      product_ids: []
    },
    brands: {
      enabled: false,
      eyebrow: "MARCAS DISPONIBLES",
      title: "Marcas",
      accent: "seleccionadas.",
      subtitle: "Una selección de marcas disponibles en Bytech.",
      brand_names: [],
      max_items: 6
    },
    about: {
      enabled: true,
      eyebrow: "BYTECH COSTA RICA",
      title: "La tecnología correcta",
      accent: "hace la diferencia.",
      subtitle: "¿Tenés dudas sobre un producto? Escribinos y te ayudamos a elegir lo que mejor se adapte a vos.",
      link_text: "Hablemos por WhatsApp"
    },
    purchase_info: {
      enabled: true,
      eyebrow: "ANTES DE CONFIRMAR",
      title: "Comprá con información",
      accent: "clara.",
      subtitle: "Te acompañamos para que conozcás los detalles importantes de tu compra antes de realizar el pedido.",
      button_text: "Consultar por WhatsApp",
      button_url: "",
      cards: [
        { icon: "✓", title: "Disponibilidad", text: "El catálogo muestra productos con existencias. Confirmamos la disponibilidad al coordinar tu pedido." },
        { icon: "↗", title: "Envíos nacionales", text: "Coordinamos el destino, el costo y el plazo de entrega antes de confirmar la compra." },
        { icon: "₡", title: "Forma de pago", text: "Consultá por WhatsApp los métodos disponibles para tu pedido antes de realizar el pago." },
        { icon: "◇", title: "Garantía y cambios", text: "Solicitá las condiciones aplicables al producto y el procedimiento correspondiente antes de comprar." }
      ],
      faqs: [
        { question: "¿Cómo confirmo que el producto sigue disponible?", answer: "Podés agregarlo al carrito y enviarnos el pedido por WhatsApp. Revisaremos la disponibilidad antes de confirmar la operación." },
        { question: "¿Cuánto cuesta el envío y cuánto tarda?", answer: "El costo y el tiempo estimado dependen de la ubicación y se coordinan contigo antes de confirmar el pedido." },
        { question: "¿Qué métodos de pago aceptan?", answer: "Escribinos para conocer las opciones de pago vigentes. Te las confirmaremos antes de que realicés cualquier pago." },
        { question: "¿Cómo funciona la garantía o un cambio?", answer: "Las condiciones pueden variar según el producto. Consultá la cobertura, los plazos y el procedimiento aplicable antes de finalizar la compra." }
      ]
    },
    seasonal_theme: "none",
    section_order: ["blocks", "promotions", "brands", "catalog", "purchase_info", "about"],
    section_visibility: { blocks: true, promotions: true, brands: false, catalog: true, purchase_info: true, about: true },
    blocks: [],
    custom: { enabled: false, type: "products", product_ids: [] }
  };

  let db;
  let products = [];
  let availableBrands = [];
  let selectedPromoIds = new Set();
  let selectedBrandNames = new Set();
  let contentBlocks = [];
  let purchaseInfoCards = [];
  let purchaseInfoFaqs = [];
  const HOMEPAGE_SECTION_KEYS = ["blocks", "promotions", "brands", "catalog", "purchase_info", "about"];
  const HOMEPAGE_SECTION_LABELS = {
    blocks: ["Bloques personalizados", "Banners, colecciones e información"],
    promotions: ["Promociones destacadas", "Productos con descuento elegidos por vos"],
    brands: ["Marcas favoritas", "Panel opcional de marcas"],
    catalog: ["Catálogo de productos", "Listado principal de la tienda"],
    purchase_info: ["Antes de confirmar", "Información de compra, pagos, envíos y garantías"],
    about: ["Sección de contacto", "Mensaje y enlace de WhatsApp" ]
  };
  let sectionOrder = [...DEFAULT_LAYOUT.section_order];
  let sectionVisibility = { ...DEFAULT_LAYOUT.section_visibility };

  function setStatus(message, type = "") {
    const node = $("homepageLayoutStatus");
    if (!node) return;
    node.textContent = message;
    node.className = `admin-status${type ? ` ${type}` : ""}`;
  }

  function normalizeText(value) {
    return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  }

  function normalizeLayout(raw) {
    const layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
    if (!raw || typeof raw !== "object") return layout;
    if (raw.hero && typeof raw.hero === "object") layout.hero = { ...layout.hero, ...raw.hero };
    layout.benefits_enabled = raw.benefits_enabled !== false;
    if (raw.promotions && typeof raw.promotions === "object") layout.promotions = { ...layout.promotions, ...raw.promotions };
    if (raw.brands && typeof raw.brands === "object") layout.brands = { ...layout.brands, ...raw.brands };
    if (raw.about && typeof raw.about === "object") layout.about = { ...layout.about, ...raw.about };
    if (raw.purchase_info && typeof raw.purchase_info === "object") {
      layout.purchase_info = { ...layout.purchase_info, ...raw.purchase_info };
      layout.purchase_info.cards = Array.isArray(raw.purchase_info.cards)
        ? raw.purchase_info.cards.filter(item => item && typeof item === "object").slice(0, 8).map(item => ({ icon: String(item.icon || "◇").slice(0, 5), title: String(item.title || ""), text: String(item.text || "") }))
        : layout.purchase_info.cards;
      layout.purchase_info.faqs = Array.isArray(raw.purchase_info.faqs)
        ? raw.purchase_info.faqs.filter(item => item && typeof item === "object").slice(0, 10).map(item => ({ question: String(item.question || ""), answer: String(item.answer || "") }))
        : layout.purchase_info.faqs;
    }
    layout.seasonal_theme = ["none", "christmas", "autumn", "summer", "spring"].includes(raw.seasonal_theme) ? raw.seasonal_theme : "none";
    const savedOrder = Array.isArray(raw.section_order) ? raw.section_order.filter(key => HOMEPAGE_SECTION_KEYS.includes(key)) : [];
    layout.section_order = [...new Set(savedOrder)];
    DEFAULT_LAYOUT.section_order.forEach((key, index) => {
      if (layout.section_order.includes(key)) return;
      const nextKey = DEFAULT_LAYOUT.section_order.slice(index + 1).find(next => layout.section_order.includes(next));
      if (nextKey) layout.section_order.splice(layout.section_order.indexOf(nextKey), 0, key);
      else layout.section_order.push(key);
    });
    layout.section_visibility = { ...DEFAULT_LAYOUT.section_visibility, ...(raw.section_visibility && typeof raw.section_visibility === "object" ? raw.section_visibility : {}) };
    if (!raw.section_visibility && raw.brands?.enabled === true) layout.section_visibility.brands = true;

    if (Array.isArray(raw.blocks)) {
      layout.blocks = raw.blocks.filter(block => block && typeof block === "object")
        .map((block, index) => ({
          id: String(block.id || `block-${index + 1}`),
          type: ["banner", "products", "text"].includes(block.type) ? block.type : "text",
          enabled: block.enabled !== false,
          eyebrow: String(block.eyebrow || "BYTECH"),
          title: String(block.title || ""),
          accent: String(block.accent || ""),
          subtitle: String(block.subtitle || ""),
          body: String(block.body || ""),
          image_url: String(block.image_url || ""),
          mobile_image_url: String(block.mobile_image_url || ""),
          image_fit: block.image_fit === "cover" ? "cover" : "contain",
          image_position_x: clampPercent(block.image_position_x, 50),
          image_position_y: clampPercent(block.image_position_y, 50),
          mobile_image_position_x: clampPercent(block.mobile_image_position_x, 50),
          mobile_image_position_y: clampPercent(block.mobile_image_position_y, 50),
          banner_mode: block.banner_mode === "image" ? "image" : (String(block.title || block.subtitle || "").trim() ? "overlay" : "image"),
          alt_text: String(block.alt_text || block.title || "Banner de Bytech"),
          link_text: String(block.link_text || ""),
          link_url: String(block.link_url || ""),
          product_ids: Array.isArray(block.product_ids) ? block.product_ids.map(String).slice(0, MAX_PRODUCTS_PER_BLOCK) : []
        }));
    } else if (raw.custom && raw.custom.enabled === true) {
      // Conserva la sección personalizada creada con versiones anteriores.
      layout.blocks = [{
        id: "legacy-custom",
        type: raw.custom.type === "text" ? "text" : "products",
        enabled: true,
        eyebrow: String(raw.custom.eyebrow || "BYTECH"),
        title: String(raw.custom.title || "Una selección"),
        accent: String(raw.custom.accent || ""),
        subtitle: String(raw.custom.subtitle || ""),
        body: String(raw.custom.body || ""),
        image_url: "",
        link_text: String(raw.custom.link_text || ""),
        link_url: String(raw.custom.link_url || ""),
        product_ids: Array.isArray(raw.custom.product_ids) ? raw.custom.product_ids.map(String).slice(0, MAX_PRODUCTS_PER_BLOCK) : []
      }];
    }
    return layout;
  }

  function clampPercent(value, fallback = 50) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : fallback;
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

  function makePickerRow({ checked, title, detail, value, image, onChange }) {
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
    if (image && /^https?:\/\//i.test(String(image))) {
      const thumbnail = document.createElement("img");
      thumbnail.className = "homepage-picker-thumb";
      thumbnail.src = String(image);
      thumbnail.alt = "";
      thumbnail.loading = "lazy";
      thumbnail.decoding = "async";
      thumbnail.onerror = () => thumbnail.remove();
      label.append(input, thumbnail, copy);
    } else {
      label.append(input, copy);
    }
    return label;
  }

  function renderSelectionSummary(summaryId, countId, selected, options, singular, plural, getKey, getTitle, maxCount = null) {
    const summary = $(summaryId);
    const count = $(countId);
    if (count) count.textContent = `${selected.size} seleccionados · ${options.length} disponibles${maxCount ? ` · máximo ${maxCount}` : ""}`;
    if (!summary) return;
    summary.replaceChildren();
    const selectedOptions = [...selected].map(key => options.find(option => String(getKey(option)) === String(key))).filter(Boolean);
    if (!selected.size) {
      summary.textContent = `Ningún ${singular} seleccionado.`;
      return;
    }
    const lead = document.createElement("span");
    lead.className = "homepage-selection-count";
    lead.textContent = `${selected.size} ${selected.size === 1 ? singular : plural}:`;
    summary.appendChild(lead);
    selectedOptions.slice(0, 4).forEach(option => {
      const chip = document.createElement("span");
      chip.className = "homepage-selection-chip";
      chip.textContent = getTitle(option);
      summary.appendChild(chip);
    });
    if (selected.size > selectedOptions.length) {
      const chip = document.createElement("span");
      chip.className = "homepage-selection-chip";
      chip.textContent = `+${selected.size - selectedOptions.length}`;
      summary.appendChild(chip);
    }
  }

  function renderSimpleProductPicker(container, query, selected, list, maxCount, summaryId, countId) {
    container.replaceChildren();
    const normalized = normalizeText(query);
    const filtered = list.filter(product => !normalized || productSearchText(product).includes(normalized));
    renderSelectionSummary(summaryId, countId, selected, list, "producto", "productos", item => item.id, item => item.title || "Producto", maxCount);
    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "homepage-picker-empty";
      empty.textContent = list.length ? "No hay coincidencias con esa búsqueda." : "No hay productos disponibles para seleccionar.";
      container.appendChild(empty);
      return;
    }
    filtered.slice(0, 100).forEach(product => {
      const detail = [product.brand, product.parent_category, product.category].filter(Boolean).join(" · ") + (productIsDiscounted(product) ? " · En promoción" : "");
      container.appendChild(makePickerRow({
        checked: selected.has(String(product.id)),
        title: product.title || "Producto sin nombre",
        detail,
        value: product.id,
        image: (Array.isArray(product.images) ? product.images.find(url => /^https?:\/\//i.test(String(url || ""))) : null) || product.image || "",
        onChange: (checked, input) => {
          const id = String(product.id);
          if (checked && selected.size >= maxCount) {
            input.checked = false;
            setStatus(`Podés elegir un máximo de ${maxCount} productos.`, "error");
            return;
          }
          if (checked) selected.add(id); else selected.delete(id);
          renderSelectionSummary(summaryId, countId, selected, list, "producto", "productos", item => item.id, item => item.title || "Producto", maxCount);
          setStatus(`${selected.size} producto(s) seleccionado(s).`);
        }
      }));
    });
    if (filtered.length > 100) {
      const note = document.createElement("p");
      note.className = "homepage-picker-empty";
      note.textContent = "Mostrando las primeras 100 coincidencias. Escribí para afinar la búsqueda.";
      container.appendChild(note);
    }
  }

  function renderPromoPicker() {
    const discounted = products.filter(productIsDiscounted);
    renderSimpleProductPicker($("homePromoProductPicker"), $("homePromoProductSearch").value, selectedPromoIds, discounted, 8, "homePromoSelectionSummary", "homePromoPickerCount");
  }

  function renderBrandPicker() {
    const container = $("homeBrandPicker");
    const query = normalizeText($("homeBrandSearch").value);
    const visible = availableBrands.filter(brand => !query || normalizeText(brand).includes(query));
    container.replaceChildren();
    renderSelectionSummary("homeBrandSelectionSummary", "homeBrandPickerCount", selectedBrandNames, availableBrands, "marca", "marcas", brand => brand, brand => brand);
    if (!visible.length) {
      const empty = document.createElement("p");
      empty.className = "homepage-picker-empty";
      empty.textContent = availableBrands.length ? "No se encontraron marcas." : "No hay marcas asociadas a productos publicados.";
      container.appendChild(empty);
      return;
    }
    visible.slice(0, 120).forEach(brand => {
      const total = products.filter(product => String(product.brand || "").trim() === brand).length;
      container.appendChild(makePickerRow({
        checked: selectedBrandNames.has(brand), title: brand,
        detail: `${total} producto(s) publicados`, value: brand,
        onChange: checked => {
          if (checked) selectedBrandNames.add(brand); else selectedBrandNames.delete(brand);
          renderSelectionSummary("homeBrandSelectionSummary", "homeBrandPickerCount", selectedBrandNames, availableBrands, "marca", "marcas", item => item, item => item);
          setStatus(`${selectedBrandNames.size} marca(s) seleccionada(s).`);
        }
      }));
    });
  }

  function createId() {
    return window.crypto?.randomUUID?.() || `block-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  }

  function makeField(labelText, control, className = "") {
    const wrapper = document.createElement("div");
    wrapper.className = `homepage-editor-field${className ? ` ${className}` : ""}`;
    const isLabelable = control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement;
    const label = document.createElement(isLabelable ? "label" : "div");
    if (!isLabelable) label.className = "homepage-editor-field-label";
    label.textContent = labelText;
    if (isLabelable && control.id) label.htmlFor = control.id;
    wrapper.append(label, control);
    return wrapper;
  }

  function makeTextInput(value, placeholder, onInput, type = "text") {
    const input = document.createElement("input");
    input.type = type;
    input.value = value || "";
    input.maxLength = type === "url" ? 500 : 180;
    input.placeholder = placeholder || "";
    input.addEventListener("input", () => onInput(input.value));
    return input;
  }

  function renderBlockProductOptions(block, container, query) {
    container.replaceChildren();
    const selected = new Set((block.product_ids || []).map(String));
    const normalized = normalizeText(query);
    const filtered = products.filter(product => !normalized || productSearchText(product).includes(normalized));
    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "homepage-picker-empty";
      empty.textContent = "No se encontraron productos.";
      container.appendChild(empty);
      return;
    }
    filtered.slice(0, 100).forEach(product => {
      const detail = [product.brand, product.category].filter(Boolean).join(" · ");
      container.appendChild(makePickerRow({
        checked: selected.has(String(product.id)),
        title: product.title || "Producto sin nombre",
        detail,
        value: product.id,
        image: (Array.isArray(product.images) ? product.images.find(url => /^https?:\/\//i.test(String(url || ""))) : null) || product.image || "",
        onChange: (checked, input) => {
          const id = String(product.id);
          const current = new Set((block.product_ids || []).map(String));
          if (checked && current.size >= MAX_PRODUCTS_PER_BLOCK) {
            input.checked = false;
            setStatus(`Cada colección admite hasta ${MAX_PRODUCTS_PER_BLOCK} productos.`, "error");
            return;
          }
          if (checked) current.add(id); else current.delete(id);
          block.product_ids = [...current];
          const summary = container.parentElement.querySelector(".homepage-block-product-count");
          if (summary) summary.textContent = `${current.size} de ${MAX_PRODUCTS_PER_BLOCK} productos seleccionados`;
          setStatus("Selección de productos actualizada. Guardá los cambios para publicarla.");
        }
      }));
    });
  }

  function renderContentBlocks() {
    const container = $("homepageContentBlocks");
    container.replaceChildren();
    if (!contentBlocks.length) {
      const empty = document.createElement("p");
      empty.className = "homepage-picker-empty homepage-blocks-empty";
      empty.textContent = "Todavía no agregaste bloques. Elegí una opción para comenzar.";
      container.appendChild(empty);
      return;
    }

    contentBlocks.forEach((block, index) => {
      const card = document.createElement("article");
      card.className = "homepage-block-editor-card";
      card.dataset.blockId = block.id;

      const header = document.createElement("div");
      header.className = "homepage-block-editor-header";
      const heading = document.createElement("div");
      const typeName = block.type === "banner" ? "Banner" : block.type === "products" ? "Colección de productos" : "Bloque informativo";
      const title = document.createElement("strong");
      title.textContent = `${index + 1}. ${typeName}`;
      const hint = document.createElement("small");
      hint.textContent = block.type === "banner"
        ? (block.banner_mode === "image" ? "Imagen panorámica sin texto" : "Imagen con texto integrado")
        : block.type === "products" ? "Elegí los productos que querés destacar" : "Título y texto para comunicar algo";
      heading.append(title, hint);

      const actions = document.createElement("div");
      actions.className = "homepage-block-actions";
      const enabledLabel = document.createElement("label");
      enabledLabel.className = "homepage-switch homepage-block-enable";
      const enabled = document.createElement("input");
      enabled.type = "checkbox";
      enabled.checked = block.enabled !== false;
      enabled.addEventListener("change", () => { block.enabled = enabled.checked; card.classList.toggle("is-disabled", !enabled.checked); });
      enabledLabel.append(enabled, document.createTextNode("Mostrar"));
      const up = document.createElement("button");
      up.type = "button"; up.className = "admin-button homepage-order-button"; up.textContent = "↑"; up.title = "Mover arriba"; up.disabled = index === 0;
      up.addEventListener("click", () => { [contentBlocks[index - 1], contentBlocks[index]] = [contentBlocks[index], contentBlocks[index - 1]]; renderContentBlocks(); });
      const down = document.createElement("button");
      down.type = "button"; down.className = "admin-button homepage-order-button"; down.textContent = "↓"; down.title = "Mover abajo"; down.disabled = index === contentBlocks.length - 1;
      down.addEventListener("click", () => { [contentBlocks[index + 1], contentBlocks[index]] = [contentBlocks[index], contentBlocks[index + 1]]; renderContentBlocks(); });
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "admin-button danger homepage-remove-block"; remove.textContent = "Quitar";
      remove.addEventListener("click", () => { if (!confirm("¿Quitar este bloque de la portada?")) return; contentBlocks.splice(index, 1); renderContentBlocks(); });
      actions.append(enabledLabel, up, down, remove);
      header.append(heading, actions);
      card.appendChild(header);

      const disclosure = document.createElement("details");
      disclosure.className = "homepage-block-disclosure";
      disclosure.open = block._open === true;
      const disclosureSummary = document.createElement("summary");
      const disclosureLabel = document.createElement("span");
      disclosureLabel.textContent = "Editar contenido";
      const disclosureHint = document.createElement("small");
      disclosureHint.textContent = block.type === "products"
        ? `${(block.product_ids || []).length} productos elegidos`
        : block.type === "banner" ? (block.image_url ? "Imagen cargada" : "Agregar imagen") : "Configurar texto y enlace";
      disclosureSummary.append(disclosureLabel, disclosureHint);
      disclosure.appendChild(disclosureSummary);
      disclosure.addEventListener("toggle", () => { block._open = disclosure.open; });

      const fields = document.createElement("div");
      fields.className = "homepage-editor-fields homepage-block-fields";

      if (block.type === "banner") {
        let activePreviewViewport = block._previewViewport === "mobile" ? "mobile" : "desktop";
        const bannerEditor = document.createElement("div");
        bannerEditor.className = "homepage-banner-editor-layout full";
        const controls = document.createElement("div");
        controls.className = "homepage-banner-controls";
        const previewColumn = document.createElement("aside");
        previewColumn.className = "homepage-banner-preview-column";

        const modeOptions = document.createElement("div");
        modeOptions.className = "homepage-banner-mode-options";
        [
          { value: "image", title: "Solo imagen", detail: "Banner limpio" },
          { value: "overlay", title: "Imagen + texto", detail: "Texto integrado" }
        ].forEach(option => {
          const label = document.createElement("label");
          label.className = "homepage-banner-mode-option";
          const radio = document.createElement("input");
          radio.type = "radio";
          radio.name = `banner-mode-${block.id}`;
          radio.value = option.value;
          radio.checked = (block.banner_mode === "overlay" ? "overlay" : "image") === option.value;
          radio.addEventListener("change", () => {
            if (!radio.checked) return;
            block.banner_mode = option.value;
            block._open = true;
            renderContentBlocks();
          });
          const copy = document.createElement("span");
          const strong = document.createElement("strong"); strong.textContent = option.title;
          const small = document.createElement("small"); small.textContent = option.detail;
          copy.append(strong, small);
          label.append(radio, copy);
          modeOptions.appendChild(label);
        });
        controls.appendChild(makeField("Presentación del banner", modeOptions, "full"));

        const previewHeading = document.createElement("div");
        previewHeading.className = "homepage-banner-preview-heading";
        const previewTitle = document.createElement("strong"); previewTitle.textContent = "Vista previa";
        const previewDescription = document.createElement("small"); previewDescription.textContent = "Vista igual a la portada. Arrastrá para ajustar el encuadre.";
        previewHeading.append(previewTitle, previewDescription);
        const previewButtons = document.createElement("div");
        previewButtons.className = "homepage-banner-preview-switch";
        const preview = document.createElement("div");
        preview.className = "homepage-banner-preview";
        const updatePreviewButtons = () => {
          preview.dataset.viewport = activePreviewViewport;
          previewButtons.querySelectorAll("button").forEach(button => {
            const selected = button.dataset.viewport === activePreviewViewport;
            button.classList.toggle("is-active", selected);
            button.setAttribute("aria-pressed", String(selected));
          });
        };
        [
          { value: "desktop", label: "Escritorio" },
          { value: "mobile", label: "Celular" }
        ].forEach(item => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "admin-button homepage-preview-device";
          button.dataset.viewport = item.value;
          button.textContent = item.label;
          button.addEventListener("click", () => {
            activePreviewViewport = item.value;
            block._previewViewport = item.value;
            updatePreviewButtons();
            updateBannerPreview(preview, block, activePreviewViewport);
            updateCropControls();
          });
          previewButtons.appendChild(button);
        });
        const updatePreview = () => {
          updateBannerPreview(preview, block, activePreviewViewport);
          updatePreviewButtons();
          if (typeof updateCropControls === "function") updateCropControls();
        };
        previewHeading.appendChild(previewButtons);
        previewColumn.append(previewHeading, preview);

        if (block.banner_mode === "overlay") {
          controls.appendChild(makeField("Texto superior (opcional)", makeTextInput(block.eyebrow, "BYTECH", value => { block.eyebrow = value; updatePreview(); })));
          controls.appendChild(makeField("Título", makeTextInput(block.title, "Título del banner", value => { block.title = value; hint.textContent = value || "Imagen con texto integrado"; updatePreview(); })));
          controls.appendChild(makeField("Texto resaltado (opcional)", makeTextInput(block.accent, "Opcional", value => { block.accent = value; updatePreview(); })));
          controls.appendChild(makeField("Descripción corta (opcional)", makeTextInput(block.subtitle, "Una frase breve", value => { block.subtitle = value; updatePreview(); }), "full"));
        }

        const desktopUrl = makeTextInput(block.image_url, "https://... URL pública de la imagen", value => {
          block.image_url = value.trim();
          updatePreview();
          disclosureHint.textContent = block.image_url ? "Imagen de escritorio configurada" : "Agregar imagen";
        }, "url");
        const mobileUrl = makeTextInput(block.mobile_image_url, "URL pública de una imagen adaptada a celular", value => {
          block.mobile_image_url = value.trim();
          updatePreview();
        }, "url");

        const createUploadControl = (property, labelText, targetInput) => {
          const uploadWrap = document.createElement("div");
          uploadWrap.className = "homepage-banner-upload-control";
          const upload = document.createElement("input");
          upload.type = "file";
          upload.accept = "image/png,image/jpeg,image/webp";
          upload.className = "homepage-banner-file-input";
          upload.setAttribute("aria-label", labelText);
          const button = document.createElement("button");
          button.type = "button";
          button.className = "admin-button homepage-upload-button";
          button.textContent = "↑ Elegir imagen";
          button.addEventListener("click", () => upload.click());
          const fileName = document.createElement("span");
          fileName.className = "homepage-banner-file-name";
          fileName.textContent = block[property] ? "Imagen configurada" : "Ningún archivo seleccionado";
          const fileNote = document.createElement("small");
          fileNote.className = "homepage-banner-file-note";
          fileNote.textContent = `${labelText} · también podés arrastrar el archivo aquí`;
          const uploadFile = async file => {
            if (!file) return;
            if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
              setStatus("La imagen debe ser PNG, JPG o WebP.", "error");
              return;
            }
            if (file.size > 8 * 1024 * 1024) {
              setStatus("La imagen no puede superar 8 MB.", "error");
              return;
            }
            try {
              button.disabled = true;
              uploadWrap.classList.add("is-uploading");
              button.textContent = "Subiendo…";
              fileName.textContent = file.name || "Subiendo imagen…";
              setStatus("Subiendo imagen a Supabase Storage…");
              const safeName = String(file.name || "banner").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").toLowerCase();
              const prefix = property === "mobile_image_url" ? "mobile-" : "desktop-";
              const path = `homepage/banners/${prefix}${Date.now()}-${safeName || "banner.webp"}`;
              const { error } = await db.storage.from(STORAGE_BUCKET).upload(path, file, {
                cacheControl: "3600", upsert: false, contentType: file.type
              });
              if (error) throw error;
              const { data } = db.storage.from(STORAGE_BUCKET).getPublicUrl(path);
              if (!data?.publicUrl) throw new Error("No se pudo obtener la URL pública de la imagen.");
              block[property] = data.publicUrl;
              targetInput.value = data.publicUrl;
              fileName.textContent = file.name || "Imagen cargada";
              disclosureHint.textContent = property === "image_url" ? "Imagen de escritorio configurada" : "Imagen de escritorio y celular configuradas";
              updatePreview();
              setStatus("Imagen cargada. Guardá los cambios de portada para publicarla.", "success");
            } catch (error) {
              console.error(error);
              setStatus(error.message || "No se pudo subir la imagen. También podés pegar una URL pública.", "error");
              fileName.textContent = "No se pudo cargar · intentá otra vez";
            } finally {
              button.disabled = false;
              uploadWrap.classList.remove("is-uploading", "is-dragover");
              button.textContent = "↑ Elegir imagen";
              upload.value = "";
            }
          };
          upload.addEventListener("change", () => uploadFile(upload.files?.[0]));
          uploadWrap.addEventListener("dragover", event => {
            event.preventDefault();
            if (!button.disabled) uploadWrap.classList.add("is-dragover");
          });
          uploadWrap.addEventListener("dragleave", event => {
            if (!uploadWrap.contains(event.relatedTarget)) uploadWrap.classList.remove("is-dragover");
          });
          uploadWrap.addEventListener("drop", event => {
            event.preventDefault();
            uploadWrap.classList.remove("is-dragover");
            if (!button.disabled) uploadFile(event.dataTransfer?.files?.[0]);
          });
          uploadWrap.append(button, fileName, fileNote, upload);
          return uploadWrap;
        };
        controls.appendChild(makeField("Imagen principal", createUploadControl("image_url", "PNG, JPG o WebP · máximo 8 MB", desktopUrl), "full"));

        const fitSelect = document.createElement("select");
        fitSelect.innerHTML = '<option value="contain">Mostrar imagen completa · sin recortar</option><option value="cover">Llenar el espacio · puede recortar</option>';
        fitSelect.value = block.image_fit === "cover" ? "cover" : "contain";
        fitSelect.addEventListener("change", () => {
          block.image_fit = fitSelect.value;
          updatePreview();
          updateCropControls();
        });
        if (block.banner_mode === "image") {
          controls.appendChild(makeField("Ajuste de imagen", fitSelect, "full"));
        }

        const cropControls = document.createElement("div");
        cropControls.className = "homepage-banner-crop-controls full";
        const cropHeader = document.createElement("div");
        cropHeader.className = "homepage-banner-crop-header";
        const cropTitle = document.createElement("strong");
        cropTitle.textContent = "Encuadre de la imagen";
        const centerButton = document.createElement("button");
        centerButton.type = "button";
        centerButton.className = "admin-button homepage-banner-center-button";
        centerButton.textContent = "Centrar";
        centerButton.addEventListener("click", () => {
          const mobile = activePreviewViewport === "mobile";
          if (mobile) {
            block.mobile_image_position_x = 50;
            block.mobile_image_position_y = 50;
          } else {
            block.image_position_x = 50;
            block.image_position_y = 50;
          }
          updatePreview();
        });
        cropHeader.append(cropTitle, centerButton);
        const cropHint = document.createElement("small");
        cropHint.className = "homepage-banner-crop-hint";
        cropHint.textContent = "Arrastrá la imagen en la vista previa o ajustá su posición.";
        const cropSliders = document.createElement("div");
        cropSliders.className = "homepage-banner-crop-sliders";
        const createPositionSlider = (axis, labelText) => {
          const wrapper = document.createElement("label");
          wrapper.className = "homepage-banner-position-control";
          const label = document.createElement("span");
          const value = document.createElement("output");
          const input = document.createElement("input");
          input.type = "range";
          input.min = "0";
          input.max = "100";
          input.step = "1";
          input.setAttribute("aria-label", `${labelText} de la imagen`);
          label.textContent = labelText;
          wrapper.append(label, value, input);
          input.addEventListener("input", () => {
            const mobile = activePreviewViewport === "mobile";
            const key = `${mobile ? "mobile_image_position" : "image_position"}_${axis}`;
            block[key] = clampPercent(input.value);
            value.textContent = `${block[key]}%`;
            preview._applyBannerPosition?.(block, activePreviewViewport);
          });
          wrapper._input = input;
          wrapper._value = value;
          return wrapper;
        };
        const positionXControl = createPositionSlider("x", "Horizontal");
        const positionYControl = createPositionSlider("y", "Vertical");
        cropSliders.append(positionXControl, positionYControl);
        cropControls.append(cropHeader, cropHint, cropSliders);
        controls.appendChild(cropControls);
        const updateCropControls = () => {
          const canCrop = block.banner_mode === "overlay" || block.image_fit === "cover";
          cropControls.hidden = !canCrop;
          const mobile = activePreviewViewport === "mobile";
          const x = clampPercent(mobile ? block.mobile_image_position_x : block.image_position_x);
          const y = clampPercent(mobile ? block.mobile_image_position_y : block.image_position_y);
          positionXControl._input.value = String(x);
          positionXControl._value.textContent = `${x}%`;
          positionYControl._input.value = String(y);
          positionYControl._value.textContent = `${y}%`;
          cropHint.textContent = mobile
            ? (mobileUrl?.value?.trim() ? "Ajustando el encuadre para la imagen móvil." : "Se usa la imagen principal con un encuadre propio para celular.")
            : "Arrastrá la imagen en la vista previa o ajustá su posición.";
        };

        const advanced = document.createElement("details");
        advanced.className = "homepage-banner-advanced";
        const advancedSummary = document.createElement("summary");
        const advancedTitle = document.createElement("strong"); advancedTitle.textContent = "Opciones avanzadas";
        const advancedHint = document.createElement("small"); advancedHint.textContent = "URL pública, imagen móvil y texto alternativo";
        advancedSummary.append(advancedTitle, advancedHint);
        const advancedFields = document.createElement("div");
        advancedFields.className = "homepage-banner-advanced-fields";
        advancedFields.appendChild(makeField("URL pública de imagen principal", desktopUrl, "full"));
        advancedFields.appendChild(makeField("Imagen para celular (opcional)", mobileUrl, "full"));
        advancedFields.appendChild(makeField("Subir versión móvil (opcional)", createUploadControl("mobile_image_url", "Usala si querés un encuadre especial para celular", mobileUrl), "full"));
        if (block.banner_mode === "image") {
          advancedFields.appendChild(makeField("Texto alternativo", makeTextInput(block.alt_text, "Descripción breve de la imagen", value => { block.alt_text = value; }), "full"));
        }
        advanced.append(advancedSummary, advancedFields);
        controls.appendChild(advanced);

        const linkUrl = makeTextInput(block.link_url, "#catalogo, search.html?promo=1 o https://...", value => { block.link_url = value; }, "url");
        controls.appendChild(makeField(block.banner_mode === "image" ? "Enlace al hacer clic en el banner (opcional)" : "Enlace del botón (opcional)", linkUrl, "full"));
        if (block.banner_mode === "overlay") {
          controls.appendChild(makeField("Texto del botón (opcional)", makeTextInput(block.link_text, "Ver más", value => { block.link_text = value; updatePreview(); })));
        }

        const sizeNote = document.createElement("p");
        sizeNote.className = "homepage-banner-size-note full";
        sizeNote.textContent = "La vista previa usa el mismo marco que la portada. En «Llenar el espacio» podés arrastrar la imagen o usar los controles de encuadre. Recomendado: escritorio 1920 × 600 px; celular 1080 × 1350 px.";
        controls.appendChild(sizeNote);

        bannerEditor.append(controls, previewColumn);
        fields.appendChild(bannerEditor);
        updatePreview();
        updateCropControls();
      }

      if (block.type === "products" || block.type === "text") {
        fields.appendChild(makeField("Texto superior", makeTextInput(block.eyebrow, "BYTECH", value => block.eyebrow = value)));
        fields.appendChild(makeField("Título", makeTextInput(block.title, "Título de la sección", value => block.title = value)));
        fields.appendChild(makeField("Texto resaltado", makeTextInput(block.accent, "Opcional", value => block.accent = value)));
        fields.appendChild(makeField("Descripción corta", makeTextInput(block.subtitle, "Una frase para presentar el contenido", value => block.subtitle = value)));
      }

      if (block.type === "products") {
        const search = document.createElement("input");
        search.type = "search"; search.placeholder = "Buscar producto por nombre, marca o categoría…"; search.autocomplete = "off";
        const count = document.createElement("small"); count.className = "homepage-block-product-count"; count.textContent = `${(block.product_ids || []).length} de ${MAX_PRODUCTS_PER_BLOCK} productos seleccionados`;
        const details = document.createElement("details"); details.className = "homepage-picker-disclosure homepage-block-picker-disclosure";
        const summary = document.createElement("summary"); summary.append(document.createElement("span"), document.createElement("small"));
        summary.firstChild.textContent = "Elegir productos";
        summary.lastChild.textContent = count.textContent;
        const picker = document.createElement("div"); picker.className = "homepage-picker";
        details.append(summary, picker);
        search.addEventListener("input", () => { details.open = Boolean(search.value.trim()); renderBlockProductOptions(block, picker, search.value); });
        renderBlockProductOptions(block, picker, "");
        fields.appendChild(makeField("Buscar productos", search, "full"));
        const holder = document.createElement("div"); holder.className = "homepage-editor-field full"; holder.append(count, details); fields.appendChild(holder);
        picker.addEventListener("change", () => {
          summary.lastChild.textContent = `${(block.product_ids || []).length} de ${MAX_PRODUCTS_PER_BLOCK} productos seleccionados`;
          count.textContent = summary.lastChild.textContent;
          disclosureHint.textContent = `${(block.product_ids || []).length} productos elegidos`;
        });
      }

      if (block.type === "text") {
        const body = document.createElement("textarea"); body.maxLength = 1400; body.value = block.body || ""; body.placeholder = "Escribí información, un aviso, políticas o un mensaje para tus clientes…";
        body.addEventListener("input", () => block.body = body.value);
        fields.appendChild(makeField("Contenido", body, "full"));
        fields.appendChild(makeField("Texto del botón (opcional)", makeTextInput(block.link_text, "Ver más", value => { block.link_text = value; })));
        fields.appendChild(makeField("Enlace del botón (opcional)", makeTextInput(block.link_url, "search.html?q=... o https://...", value => block.link_url = value, "url")));
      }

      disclosure.appendChild(fields);
      card.appendChild(disclosure);
      if (!block.enabled) card.classList.add("is-disabled");
      container.appendChild(card);
    });
  }

  function updateBannerPreview(container, source, viewport = "desktop") {
    const block = source && typeof source === "object" ? source : { image_url: String(source || ""), banner_mode: "image" };
    const mode = block.banner_mode === "overlay" ? "overlay" : "image";
    const mobile = viewport === "mobile";
    const mobileUrl = String(block.mobile_image_url || "").trim();
    const desktopUrl = String(block.image_url || "").trim();
    const url = mobile && mobileUrl ? mobileUrl : desktopUrl;
    const x = clampPercent(mobile ? block.mobile_image_position_x : block.image_position_x, 50);
    const y = clampPercent(mobile ? block.mobile_image_position_y : block.image_position_y, 50);
    const canCrop = mode === "overlay" || block.image_fit === "cover";

    container.dataset.mode = mode;
    container.dataset.viewport = mobile ? "mobile" : "desktop";
    container.dataset.fit = block.image_fit === "cover" ? "cover" : "contain";
    container.replaceChildren();
    container._applyBannerPosition = (currentBlock, currentViewport) => {
      const isMobile = currentViewport === "mobile";
      const posX = clampPercent(isMobile ? currentBlock.mobile_image_position_x : currentBlock.image_position_x, 50);
      const posY = clampPercent(isMobile ? currentBlock.mobile_image_position_y : currentBlock.image_position_y, 50);
      const targetImage = container.querySelector(".homepage-banner-preview-image");
      const targetVisual = container.querySelector(".home-banner-visual");
      const positionValue = `${posX}% ${posY}%`;
      if (targetImage) targetImage.style.objectPosition = positionValue;
      if (targetVisual) targetVisual.style.setProperty(isMobile ? "--banner-position-mobile" : "--banner-position-desktop", positionValue);
      const cropLabel = container.querySelector(".homepage-banner-preview-position-label");
      if (cropLabel) cropLabel.textContent = `Encuadre ${posX}% · ${posY}%`;
    };

    if (!url || !/^https?:\/\//i.test(url)) {
      const empty = document.createElement("div");
      empty.className = "homepage-banner-preview-empty";
      const icon = document.createElement("span"); icon.textContent = "▧";
      const title = document.createElement("strong"); title.textContent = "Así se verá tu banner";
      const detail = document.createElement("small");
      detail.textContent = mobile && !mobileUrl && desktopUrl
        ? "Se usará la imagen principal en celular."
        : "Subí una imagen para ver el encuadre real de la portada.";
      empty.append(icon, title, detail);
      container.appendChild(empty);
      return;
    }

    // Reuse the same public banner classes so the editor preview follows the storefront styles.
    const page = document.createElement("div");
    page.className = "homepage-banner-preview-page";
    const section = document.createElement("section");
    section.className = `home-banner-block section-shell homepage-banner-preview-section ${mode === "image" ? "home-banner--image" : "home-banner--overlay"}`;
    const visual = document.createElement("div");
    visual.className = "home-banner-visual";
    visual.dataset.fit = block.image_fit === "cover" ? "cover" : "contain";
    visual.style.setProperty("--banner-position-desktop", `${clampPercent(block.image_position_x, 50)}% ${clampPercent(block.image_position_y, 50)}%`);
    visual.style.setProperty("--banner-position-mobile", `${clampPercent(block.mobile_image_position_x, 50)}% ${clampPercent(block.mobile_image_position_y, 50)}%`);
    const picture = document.createElement("picture");
    picture.className = "home-banner-picture";
    const image = document.createElement("img");
    image.className = "homepage-banner-preview-image";
    image.src = url;
    image.alt = String(block.alt_text || block.title || "Vista previa del banner");
    image.loading = "eager";
    image.decoding = "async";
    image.style.objectPosition = `${x}% ${y}%`;
    image.draggable = false;
    image.onerror = () => {
      container.replaceChildren();
      const message = document.createElement("div");
      message.className = "homepage-banner-preview-empty is-error";
      message.textContent = "No se pudo cargar esta imagen. Revisá la URL o volvé a subir el archivo.";
      container.appendChild(message);
    };
    picture.appendChild(image);
    visual.appendChild(picture);

    if (mode === "overlay") {
      const copy = document.createElement("div");
      copy.className = "home-banner-copy homepage-banner-preview-copy";
      const previewText = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        node.textContent = String(text || "");
        return node;
      };
      if (block.eyebrow) copy.appendChild(previewText("p", "eyebrow", block.eyebrow));
      const titleText = [String(block.title || "").trim(), String(block.accent || "").trim()].filter(Boolean).join(" ");
      if (titleText) copy.appendChild(previewText("h2", "", titleText));
      if (block.subtitle) copy.appendChild(previewText("p", "home-banner-description", block.subtitle));
      if (block.link_text) copy.appendChild(previewText("span", "button button-primary homepage-banner-preview-button", block.link_text));
      section.append(visual, copy);
    } else {
      section.appendChild(visual);
    }
    page.appendChild(section);
    container.appendChild(page);

    const positionLabel = document.createElement("small");
    positionLabel.className = "homepage-banner-preview-position-label";
    positionLabel.textContent = `Encuadre ${x}% · ${y}%`;
    container.appendChild(positionLabel);

    if (canCrop) {
      let drag = null;
      const getPositionKeys = () => mobile
        ? ["mobile_image_position_x", "mobile_image_position_y"]
        : ["image_position_x", "image_position_y"];
      const dragSurface = section;
      dragSurface.classList.add("is-draggable-crop");
      dragSurface.setAttribute("role", "application");
      dragSurface.setAttribute("aria-label", "Arrastrá para ajustar el encuadre del banner");
      dragSurface.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        drag = { x: event.clientX, y: event.clientY, startX: x, startY: y, moved: false };
        dragSurface.classList.add("is-cropping");
        dragSurface.setPointerCapture?.(event.pointerId);
        event.preventDefault();
      });
      dragSurface.addEventListener("pointermove", event => {
        if (!drag) return;
        const rect = visual.getBoundingClientRect();
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 1) drag.moved = true;
        const [xKey, yKey] = getPositionKeys();
        // object-position moves the visible crop opposite to the pointer direction.
        block[xKey] = clampPercent(drag.startX - (dx / Math.max(1, rect.width)) * 100, 50);
        block[yKey] = clampPercent(drag.startY - (dy / Math.max(1, rect.height)) * 100, 50);
        const nextX = block[xKey];
        const nextY = block[yKey];
        const positionValue = `${nextX}% ${nextY}%`;
        image.style.objectPosition = positionValue;
        visual.style.setProperty(mobile ? "--banner-position-mobile" : "--banner-position-desktop", positionValue);
        positionLabel.textContent = `Encuadre ${nextX}% · ${nextY}%`;
        const sliders = container.parentElement?.parentElement?.querySelectorAll(".homepage-banner-position-control input");
        if (sliders?.length === 2) {
          sliders[0].value = String(nextX);
          sliders[1].value = String(nextY);
          sliders[0].parentElement.querySelector("output").textContent = `${nextX}%`;
          sliders[1].parentElement.querySelector("output").textContent = `${nextY}%`;
        }
      });
      const stopDrag = () => {
        if (!drag) return;
        drag = null;
        dragSurface.classList.remove("is-cropping");
      };
      dragSurface.addEventListener("pointerup", stopDrag);
      dragSurface.addEventListener("pointercancel", stopDrag);
      dragSurface.addEventListener("lostpointercapture", stopDrag);
    }
  }

  function addBlock(type) {
    if (contentBlocks.length >= MAX_BLOCKS) {
      setStatus(`La portada admite hasta ${MAX_BLOCKS} bloques de contenido.`, "error");
      return;
    }
    const templates = {
      banner: { type: "banner", banner_mode: "image", image_fit: "contain", image_position_x: 50, image_position_y: 50, mobile_image_position_x: 50, mobile_image_position_y: 50, mobile_image_url: "", alt_text: "Banner de Bytech", eyebrow: "BYTECH", title: "", accent: "", subtitle: "", image_url: "", body: "", link_text: "", link_url: "", product_ids: [] },
      products: { type: "products", eyebrow: "BYTECH", title: "Productos seleccionados", accent: "", subtitle: "Una selección para vos.", image_url: "", body: "", link_text: "Ver catálogo", link_url: "#catalogo", product_ids: [] },
      text: { type: "text", eyebrow: "INFORMACIÓN", title: "Información para nuestros clientes", accent: "", subtitle: "", image_url: "", body: "Escribí aquí el mensaje que querés compartir.", link_text: "", link_url: "", product_ids: [] }
    };
    contentBlocks.push({ id: createId(), enabled: true, _open: true, ...templates[type] });
    renderContentBlocks();
    setStatus("Bloque agregado. Personalizalo y guardá los cambios para publicarlo.");
  }

  function makePurchaseInfoTextarea(value, placeholder, onInput) {
    const textarea = document.createElement("textarea");
    textarea.value = value || "";
    textarea.rows = 3;
    textarea.maxLength = 420;
    textarea.placeholder = placeholder || "";
    textarea.addEventListener("input", () => onInput(textarea.value));
    return textarea;
  }

  function renderPurchaseInfoEditors() {
    const cardsContainer = $("purchaseInfoCardsEditor");
    const faqContainer = $("purchaseInfoFaqEditor");
    if (!cardsContainer || !faqContainer) return;

    const renderEntries = (container, entries, type) => {
      container.replaceChildren();
      if (!entries.length) {
        const empty = document.createElement("p");
        empty.className = "homepage-picker-empty";
        empty.textContent = type === "card" ? "No hay tarjetas informativas. Podés agregar una." : "No hay preguntas frecuentes. Podés agregar una.";
        container.appendChild(empty);
        return;
      }
      entries.forEach((item, index) => {
        const entry = document.createElement("article");
        entry.className = "homepage-purchase-info-entry";
        const header = document.createElement("div");
        header.className = "homepage-purchase-info-entry-header";
        const title = document.createElement("strong");
        title.textContent = type === "card" ? `Tarjeta ${index + 1}` : `Pregunta ${index + 1}`;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "admin-button danger";
        remove.textContent = "Quitar";
        remove.addEventListener("click", () => {
          const list = type === "card" ? purchaseInfoCards : purchaseInfoFaqs;
          list.splice(index, 1);
          renderPurchaseInfoEditors();
        });
        header.append(title, remove);
        const fields = document.createElement("div");
        fields.className = "homepage-editor-fields";
        if (type === "card") {
          fields.appendChild(makeField("Ícono o símbolo", makeTextInput(item.icon, "✓", value => { item.icon = value.slice(0, 5); })));
          fields.appendChild(makeField("Título", makeTextInput(item.title, "Disponibilidad", value => { item.title = value; })));
          fields.appendChild(makeField("Descripción", makePurchaseInfoTextarea(item.text, "Explicá este punto de compra…", value => { item.text = value; }), "full"));
        } else {
          fields.appendChild(makeField("Pregunta", makeTextInput(item.question, "¿Cómo funciona…?", value => { item.question = value; }), "full"));
          fields.appendChild(makeField("Respuesta", makePurchaseInfoTextarea(item.answer, "Escribí una respuesta clara…", value => { item.answer = value; }), "full"));
        }
        entry.append(header, fields);
        container.appendChild(entry);
      });
    };

    renderEntries(cardsContainer, purchaseInfoCards, "card");
    renderEntries(faqContainer, purchaseInfoFaqs, "faq");
    const cardsCount = $("purchaseInfoCardsCount");
    const faqCount = $("purchaseInfoFaqCount");
    if (cardsCount) cardsCount.textContent = `${purchaseInfoCards.length}/8 tarjetas`;
    if (faqCount) faqCount.textContent = `${purchaseInfoFaqs.length}/10 preguntas`;
    $("addPurchaseInfoCardBtn").disabled = purchaseInfoCards.length >= 8;
    $("addPurchaseInfoFaqBtn").disabled = purchaseInfoFaqs.length >= 10;
  }

  function addPurchaseInfoEntry(type) {
    if (type === "card") {
      if (purchaseInfoCards.length >= 8) return setStatus("Podés agregar hasta ocho tarjetas informativas.", "error");
      purchaseInfoCards.push({ icon: "◇", title: "Nuevo punto", text: "Agregá una explicación breve y precisa." });
    } else {
      if (purchaseInfoFaqs.length >= 10) return setStatus("Podés agregar hasta diez preguntas frecuentes.", "error");
      purchaseInfoFaqs.push({ question: "Nueva pregunta", answer: "Escribí la respuesta para tus clientes." });
    }
    renderPurchaseInfoEditors();
  }

  function renderSectionOrder() {
    const container = $("homeSectionOrderList");
    if (!container) return;
    container.replaceChildren();
    sectionOrder.forEach((key, index) => {
      const row = document.createElement("div");
      row.className = "homepage-order-row";
      row.dataset.sectionKey = key;
      const copy = document.createElement("div");
      copy.className = "homepage-order-copy";
      const title = document.createElement("strong");
      title.textContent = `${index + 1}. ${HOMEPAGE_SECTION_LABELS[key][0]}`;
      const hint = document.createElement("small");
      hint.textContent = HOMEPAGE_SECTION_LABELS[key][1];
      copy.append(title, hint);
      const controls = document.createElement("div");
      controls.className = "homepage-order-controls";
      const visibleLabel = document.createElement("label");
      visibleLabel.className = "homepage-switch homepage-order-visible";
      const visible = document.createElement("input");
      visible.type = "checkbox";
      visible.checked = sectionVisibility[key] !== false;
      visible.setAttribute("aria-label", `Mostrar ${HOMEPAGE_SECTION_LABELS[key][0]}`);
      visible.addEventListener("change", () => {
        sectionVisibility[key] = visible.checked;
        if (key === "promotions") $("homePromotionsEnabled").checked = visible.checked;
        if (key === "brands") $("homeBrandsEnabled").checked = visible.checked;
        if (key === "about") $("homeAboutEnabled").checked = visible.checked;
        if (key === "purchase_info") $("homePurchaseInfoEnabled").checked = visible.checked;
        setStatus("Visibilidad actualizada. Guardá los cambios para publicarlos.");
      });
      visibleLabel.append(visible, document.createTextNode("Mostrar"));
      const up = document.createElement("button");
      up.type = "button"; up.className = "admin-button homepage-order-button"; up.textContent = "↑"; up.title = "Mover sección arriba"; up.disabled = index === 0;
      up.addEventListener("click", () => {
        [sectionOrder[index - 1], sectionOrder[index]] = [sectionOrder[index], sectionOrder[index - 1]];
        renderSectionOrder();
        setStatus(`«${HOMEPAGE_SECTION_LABELS[key][0]}» movida hacia arriba. Revisá el orden y guardá para publicar.`);
      });
      const down = document.createElement("button");
      down.type = "button"; down.className = "admin-button homepage-order-button"; down.textContent = "↓"; down.title = "Mover sección abajo"; down.disabled = index === sectionOrder.length - 1;
      down.addEventListener("click", () => {
        [sectionOrder[index + 1], sectionOrder[index]] = [sectionOrder[index], sectionOrder[index + 1]];
        renderSectionOrder();
        setStatus(`«${HOMEPAGE_SECTION_LABELS[key][0]}» movida hacia abajo. Revisá el orden y guardá para publicar.`);
      });
      controls.append(visibleLabel, up, down);
      row.append(copy, controls);
      container.appendChild(row);
    });
  }

  function collapseHomepageEditorCards() {
    document.querySelectorAll("#homeEditorDashboard .homepage-editor-grid > .homepage-editor-card").forEach(card => {
      const header = card.querySelector(":scope > .homepage-editor-card-header");
      if (!header || card.parentElement?.classList.contains("homepage-admin-accordion-content")) return;
      const title = header.querySelector("h2")?.textContent?.trim() || "Configurar sección";
      const description = header.querySelector("p")?.textContent?.trim() || "Personalizá este módulo de la portada.";
      const toggle = header.querySelector(".homepage-switch");
      const accordion = document.createElement("details");
      accordion.className = "homepage-admin-accordion";
      accordion.open = false;
      const summary = document.createElement("summary");
      const copy = document.createElement("span");
      copy.className = "homepage-admin-accordion-copy";
      const strong = document.createElement("strong");
      strong.textContent = title;
      const small = document.createElement("small");
      small.textContent = description;
      copy.append(strong, small);
      summary.appendChild(copy);
      if (toggle) {
        toggle.classList.add("homepage-accordion-switch");
        toggle.addEventListener("click", event => event.stopPropagation());
        summary.appendChild(toggle);
      }
      const content = document.createElement("div");
      content.className = "homepage-admin-accordion-content";
      card.parentNode.insertBefore(accordion, card);
      accordion.append(summary, content);
      content.appendChild(card);
      header.remove();
    });
  }

  function assignLayout(raw) {
    const layout = normalizeLayout(raw);
    const hero = layout.hero;
    const promo = layout.promotions;
    const brands = layout.brands;
    const about = layout.about;
    const purchaseInfo = layout.purchase_info;
    sectionOrder = [...layout.section_order];
    sectionVisibility = { ...layout.section_visibility };
    sectionVisibility.promotions = promo.enabled !== false && sectionVisibility.promotions !== false;
    sectionVisibility.brands = brands.enabled === true && sectionVisibility.brands !== false;
    sectionVisibility.about = about.enabled !== false && sectionVisibility.about !== false;
    sectionVisibility.purchase_info = purchaseInfo.enabled !== false && sectionVisibility.purchase_info !== false;
    $("homeHeroEnabled").checked = hero.enabled !== false;
    $("homeHeroEyebrow").value = hero.eyebrow || "";
    $("homeHeroTitle").value = hero.title || "";
    $("homeHeroAccent").value = hero.accent || "";
    $("homeHeroDescription").value = hero.description || "";
    $("homeHeroPrimaryText").value = hero.primary_text || "";
    $("homeHeroPrimaryUrl").value = hero.primary_url || "";
    $("homeHeroSecondaryText").value = hero.secondary_text || "";
    $("homeHeroSecondaryUrl").value = hero.secondary_url || "";
    $("homeBenefitsEnabled").checked = layout.benefits_enabled !== false;
    $("homeSeasonTheme").value = layout.seasonal_theme;
    $("homeAboutEnabled").checked = about.enabled !== false && sectionVisibility.about !== false;
    $("homeAboutEyebrow").value = about.eyebrow || "";
    $("homeAboutTitle").value = about.title || "";
    $("homeAboutAccent").value = about.accent || "";
    $("homeAboutSubtitle").value = about.subtitle || "";
    $("homeAboutLinkText").value = about.link_text || "";
    $("homePurchaseInfoEnabled").checked = purchaseInfo.enabled !== false && sectionVisibility.purchase_info !== false;
    $("homePurchaseInfoEyebrow").value = purchaseInfo.eyebrow || "";
    $("homePurchaseInfoTitle").value = purchaseInfo.title || "";
    $("homePurchaseInfoAccent").value = purchaseInfo.accent || "";
    $("homePurchaseInfoSubtitle").value = purchaseInfo.subtitle || "";
    $("homePurchaseInfoButtonText").value = purchaseInfo.button_text || "";
    $("homePurchaseInfoButtonUrl").value = purchaseInfo.button_url || "";
    purchaseInfoCards = Array.isArray(purchaseInfo.cards) ? purchaseInfo.cards.map(item => ({ ...item })) : [];
    purchaseInfoFaqs = Array.isArray(purchaseInfo.faqs) ? purchaseInfo.faqs.map(item => ({ ...item })) : [];
    $("homePromotionsEnabled").checked = promo.enabled !== false && sectionVisibility.promotions !== false;
    $("homePromotionsEyebrow").value = promo.eyebrow || "";
    $("homePromotionsTitle").value = promo.title || "";
    $("homePromotionsAccent").value = promo.accent || "";
    $("homePromotionsSubtitle").value = promo.subtitle || "";
    selectedPromoIds = new Set((Array.isArray(promo.product_ids) ? promo.product_ids : []).map(String));
    $("homeBrandsEnabled").checked = brands.enabled === true && sectionVisibility.brands !== false;
    $("homeBrandsEyebrow").value = brands.eyebrow || "";
    $("homeBrandsTitle").value = brands.title || "";
    $("homeBrandsAccent").value = brands.accent || "";
    $("homeBrandsSubtitle").value = brands.subtitle || "";
    $("homeBrandsMaxItems").value = String([4, 6, 8, 10].includes(Number(brands.max_items)) ? Number(brands.max_items) : 6);
    selectedBrandNames = new Set(Array.isArray(brands.brand_names) ? brands.brand_names : []);
    contentBlocks = layout.blocks;
    updateSeasonPreview();
    renderSectionOrder();
    renderPickers();
    renderContentBlocks();
    renderPurchaseInfoEditors();
  }

  function updateSeasonPreview() {
    const preview = $("homeSeasonPreview");
    const value = $("homeSeasonTheme").value;
    preview.dataset.season = value;
    const messages = {
      none: ["BYTECH", "Apariencia original de la tienda."],
      christmas: ["BYTECH", "Copos sutiles en azul y cian."],
      autumn: ["BYTECH", "Formas de hojas en azul y violeta."],
      summer: ["BYTECH", "Destellos luminosos en turquesa y azul."],
      spring: ["BYTECH", "Detalles florales en azul y violeta."]
    };
    preview.querySelector("span").textContent = messages[value][0];
    preview.querySelector("small").textContent = messages[value][1];
  }

  function renderPickers() {
    renderPromoPicker();
    renderBrandPicker();
  }

  function safeLink(value) {
    return /^(https:\/\/|\/|#|[a-z0-9_-]+\.html)/i.test(String(value || "").trim());
  }

  function collectLayout() {
    const blocks = contentBlocks.map(block => ({
      id: String(block.id),
      type: block.type,
      enabled: block.enabled !== false,
      eyebrow: String(block.eyebrow || "").trim(),
      title: String(block.title || "").trim(),
      accent: String(block.accent || "").trim(),
      subtitle: String(block.subtitle || "").trim(),
      body: String(block.body || "").trim(),
      image_url: String(block.image_url || "").trim(),
      mobile_image_url: String(block.mobile_image_url || "").trim(),
      image_fit: block.image_fit === "cover" ? "cover" : "contain",
      image_position_x: clampPercent(block.image_position_x, 50),
      image_position_y: clampPercent(block.image_position_y, 50),
      mobile_image_position_x: clampPercent(block.mobile_image_position_x, 50),
      mobile_image_position_y: clampPercent(block.mobile_image_position_y, 50),
      banner_mode: block.banner_mode === "image" ? "image" : "overlay",
      alt_text: String(block.alt_text || block.title || "Banner de Bytech").trim(),
      link_text: String(block.link_text || "").trim(),
      link_url: String(block.link_url || "").trim(),
      product_ids: [...new Set((block.product_ids || []).map(String))].slice(0, MAX_PRODUCTS_PER_BLOCK)
    }));
    for (const block of blocks) {
      if (!block.enabled) continue;
      if (block.link_url && !safeLink(block.link_url)) throw new Error(`El enlace del bloque «${block.title || "sin título"}» debe ser HTTPS o una ruta interna de la tienda.`);
      if (block.image_url && !/^https?:\/\//i.test(block.image_url)) throw new Error(`La imagen del banner «${block.title || "sin título"}» debe usar una URL pública HTTP o HTTPS.`);
      if (block.mobile_image_url && !/^https?:\/\//i.test(block.mobile_image_url)) throw new Error(`La imagen móvil del banner «${block.title || "sin título"}» debe usar una URL pública HTTP o HTTPS.`);
      if (block.type === "banner" && !block.image_url) throw new Error("Agregá una imagen para el banner antes de guardar la portada.");
      if (block.type === "banner" && block.banner_mode === "overlay" && !block.title && !block.subtitle) throw new Error("Agregá un título o una descripción para el banner con texto.");
      if (block.type === "products" && !block.product_ids.length) throw new Error(`Seleccioná al menos un producto para la colección «${block.title || "sin título"}» o quitá ese bloque.`);
      if (block.type === "text" && !block.body) throw new Error(`Agregá el contenido del bloque «${block.title || "sin título"}».`);
    }
    const hero = {
      enabled: $("homeHeroEnabled").checked,
      eyebrow: $("homeHeroEyebrow").value.trim(),
      title: $("homeHeroTitle").value.trim(),
      accent: $("homeHeroAccent").value.trim(),
      description: $("homeHeroDescription").value.trim(),
      primary_text: $("homeHeroPrimaryText").value.trim(),
      primary_url: $("homeHeroPrimaryUrl").value.trim(),
      secondary_text: $("homeHeroSecondaryText").value.trim(),
      secondary_url: $("homeHeroSecondaryUrl").value.trim()
    };
    if (hero.enabled && hero.primary_text && !safeLink(hero.primary_url)) throw new Error("El enlace del botón principal debe ser HTTPS o una ruta interna de la tienda.");
    if (hero.enabled && hero.secondary_text && !safeLink(hero.secondary_url)) throw new Error("El enlace del botón secundario debe ser HTTPS o una ruta interna de la tienda.");
    const purchaseButtonUrl = $("homePurchaseInfoButtonUrl").value.trim();
    if ($("homePurchaseInfoButtonText").value.trim() && purchaseButtonUrl && !safeLink(purchaseButtonUrl)) throw new Error("El enlace de información de compra debe ser HTTPS o una ruta interna de la tienda.");
    return {
      hero,
      benefits_enabled: $("homeBenefitsEnabled").checked,
      promotions: {
        enabled: $("homePromotionsEnabled").checked,
        eyebrow: $("homePromotionsEyebrow").value.trim(),
        title: $("homePromotionsTitle").value.trim(),
        accent: $("homePromotionsAccent").value.trim(),
        subtitle: $("homePromotionsSubtitle").value.trim(),
        product_ids: [...selectedPromoIds].slice(0, 8)
      },
      brands: {
        enabled: $("homeBrandsEnabled").checked,
        eyebrow: $("homeBrandsEyebrow").value.trim(),
        title: $("homeBrandsTitle").value.trim(),
        accent: $("homeBrandsAccent").value.trim(),
        subtitle: $("homeBrandsSubtitle").value.trim(),
        brand_names: [...selectedBrandNames],
        max_items: Number($("homeBrandsMaxItems").value) || 6
      },
      about: {
        enabled: $("homeAboutEnabled").checked,
        eyebrow: $("homeAboutEyebrow").value.trim(),
        title: $("homeAboutTitle").value.trim(),
        accent: $("homeAboutAccent").value.trim(),
        subtitle: $("homeAboutSubtitle").value.trim(),
        link_text: $("homeAboutLinkText").value.trim()
      },
      purchase_info: {
        enabled: $("homePurchaseInfoEnabled").checked,
        eyebrow: $("homePurchaseInfoEyebrow").value.trim(),
        title: $("homePurchaseInfoTitle").value.trim(),
        accent: $("homePurchaseInfoAccent").value.trim(),
        subtitle: $("homePurchaseInfoSubtitle").value.trim(),
        button_text: $("homePurchaseInfoButtonText").value.trim(),
        button_url: $("homePurchaseInfoButtonUrl").value.trim(),
        cards: purchaseInfoCards.map(item => ({ icon: String(item.icon || "◇").trim().slice(0, 5), title: String(item.title || "").trim(), text: String(item.text || "").trim() })),
        faqs: purchaseInfoFaqs.map(item => ({ question: String(item.question || "").trim(), answer: String(item.answer || "").trim() }))
      },
      seasonal_theme: $("homeSeasonTheme").value,
      section_order: [...sectionOrder],
      section_visibility: {
        blocks: sectionVisibility.blocks !== false,
        promotions: $("homePromotionsEnabled").checked && sectionVisibility.promotions !== false,
        brands: $("homeBrandsEnabled").checked && sectionVisibility.brands !== false,
        catalog: sectionVisibility.catalog !== false,
        purchase_info: $("homePurchaseInfoEnabled").checked && sectionVisibility.purchase_info !== false,
        about: $("homeAboutEnabled").checked && sectionVisibility.about !== false
      },
      blocks,
      custom: { enabled: false, type: "products", product_ids: [] }
    };
  }

  async function loadSettings() {
    const { data, error } = await db.from("store_settings").select("value").eq("key", "homepage_layout").maybeSingle();
    if (error) throw error;
    assignLayout(data?.value ? JSON.parse(data.value) : DEFAULT_LAYOUT);
  }

  async function loadEditorData() {
    const [productResult, brandResult] = await Promise.all([
      db.from("products").select("id,slug,title,brand,parent_category,category,price,normal_price,discount_price,status,image,images").eq("status", "active").order("title", { ascending: true }),
      db.from("brands").select("id,name").order("name", { ascending: true })
    ]);
    if (productResult.error) throw productResult.error;
    products = productResult.data || [];
    const brandRows = brandResult.error ? [] : (brandResult.data || []);
    availableBrands = [...new Set([...brandRows.map(item => String(item.name || "").trim()), ...products.map(product => String(product.brand || "").trim())].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "es"));
    await loadSettings();
  }

  async function saveLayout() {
    const button = $("saveHomepageLayoutBtn");
    const layout = collectLayout();
    const sectionSummary = layout.section_order.map((key, index) => {
      const visible = layout.section_visibility[key] !== false;
      return `${index + 1}. ${HOMEPAGE_SECTION_LABELS[key][0]} — ${visible ? "Mostrar" : "Ocultar"}`;
    }).join("\n");
    const confirmation = [
      "Revisá cómo quedará organizada la portada:",
      "",
      sectionSummary,
      "",
      "La portada principal y la franja de beneficios mantienen sus ajustes independientes.",
      "¿Confirmás guardar y publicar estos cambios?"
    ].join("\n");
    if (!window.confirm(confirmation)) {
      setStatus("No se publicaron cambios. Podés seguir ajustando el orden y la visibilidad.");
      return;
    }

    const original = button.textContent;
    button.disabled = true;
    button.textContent = "Guardando…";
    setStatus("Guardando configuración de la página principal…");
    try {
      const { error } = await db.from("store_settings").upsert({
        key: "homepage_layout",
        value: JSON.stringify(layout),
        updated_at: new Date().toISOString()
      }, { onConflict: "key" });
      if (error) throw error;
      setStatus("Cambios guardados. Actualizá la tienda para ver la nueva portada.", "success");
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
      collapseHomepageEditorCards();
    } catch (error) {
      console.error(error);
      $("homeEditorLoading").querySelector(".admin-subtitle").textContent = error.message || "No se pudo abrir el editor. Revisá la conexión a Supabase.";
    }
  }

  $("homePromoProductSearch").addEventListener("input", () => {
    $("homePromoPickerDisclosure").open = Boolean($("homePromoProductSearch").value.trim());
    renderPromoPicker();
  });
  $("homeBrandSearch").addEventListener("input", () => {
    $("homeBrandPickerDisclosure").open = Boolean($("homeBrandSearch").value.trim());
    renderBrandPicker();
  });
  $("homeSeasonTheme").addEventListener("change", updateSeasonPreview);
  $("homePromotionsEnabled").addEventListener("change", () => { sectionVisibility.promotions = $("homePromotionsEnabled").checked; renderSectionOrder(); });
  $("homeBrandsEnabled").addEventListener("change", () => { sectionVisibility.brands = $("homeBrandsEnabled").checked; renderSectionOrder(); });
  $("homeAboutEnabled").addEventListener("change", () => { sectionVisibility.about = $("homeAboutEnabled").checked; renderSectionOrder(); });
  $("homePurchaseInfoEnabled").addEventListener("change", () => { sectionVisibility.purchase_info = $("homePurchaseInfoEnabled").checked; renderSectionOrder(); });
  $("addPurchaseInfoCardBtn").addEventListener("click", () => addPurchaseInfoEntry("card"));
  $("addPurchaseInfoFaqBtn").addEventListener("click", () => addPurchaseInfoEntry("faq"));
  $("addHomepageBannerBtn").addEventListener("click", () => addBlock("banner"));
  $("addHomepageProductsBtn").addEventListener("click", () => addBlock("products"));
  $("addHomepageTextBtn").addEventListener("click", () => addBlock("text"));
  $("saveHomepageLayoutBtn").addEventListener("click", () => { void saveLayout(); });
  $("resetHomepageLayoutBtn").addEventListener("click", () => {
    if (!confirm("¿Restablecer la portada? Se quitarán los bloques personalizados y se volverán a los valores sugeridos.")) return;
    selectedPromoIds = new Set();
    selectedBrandNames = new Set();
    contentBlocks = [];
    assignLayout(DEFAULT_LAYOUT);
    setStatus("Valores sugeridos cargados. Presioná Guardar para aplicarlos.");
  });
  $("homeEditorLogout").addEventListener("click", async () => {
    if (db) await db.auth.signOut();
    window.location.href = "admin.html";
  });

  void init();
})();
