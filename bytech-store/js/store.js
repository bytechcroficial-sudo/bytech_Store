(() => {
  "use strict";

  const currency = new Intl.NumberFormat("es-CR", { style: "currency", currency: "CRC", maximumFractionDigits: 0 });
  const CART_KEY = "bytech_cart_v2";
  const BUYER_KEYS = { name: "bytech_buyer_name", phone: "bytech_buyer_phone", address: "bytech_buyer_address" };
  const PRODUCTS_PER_PAGE = 12;
  const PRODUCT_VIEW_KEY = "bytech_product_view";
  const $ = (id) => document.getElementById(id);
  const isCategoryPage = document.body?.dataset.page === "category";
  const isSearchPage = document.body?.dataset.page === "search";
  const initialSearchParams = new URLSearchParams(window.location.search);
  const requestedCategory = initialSearchParams.get("category") || "";
  const requestedSubcategory = initialSearchParams.get("subcategory") || "";
  const requestedParentCategory = initialSearchParams.get("parent_category") || "";
  const requestedBrand = initialSearchParams.get("brand") || "";
  const requestedQuery = initialSearchParams.get("q") || "";
  const requestedPromotion = initialSearchParams.get("promo") === "1";
  let activeCategory = "";
  let activeParentCategory = "";
  let activeSearchParentCategory = "";
  let activeSubcategory = "";
  let activeSearchBrand = "";
  let activePromotionOnly = requestedPromotion;
  const activeBrands = new Set();
  const activeSubcategories = new Set();
  const config = window.BYTECH_CONFIG || {};
  const DEFAULT_SOCIALS = {
    facebook: "https://www.facebook.com/share/1Cvpdcpwd8/",
    instagram: "https://www.instagram.com/bytech.cr?jplx=MTRweW5mdjZtcWw5aA==",
    tiktok: "https://www.tiktok.com/@bytech.cr?_r=1&_t=ZS-9BvOwPxh1ko",
    whatsapp: "https://wa.me/50660399665",
    youtube: ""
  };
  let supabaseClient;
  let socialConfig = { ...DEFAULT_SOCIALS };
  let products = [];
  let cart = loadCart();
  let toastTimer;
  let searchTimer;
  let visibleLimit = PRODUCTS_PER_PAGE;
  let productViewMode = safeStorageGet(PRODUCT_VIEW_KEY) === "list" ? "list" : "grid";
  const DEFAULT_HOMEPAGE_LAYOUT = {
    hero: { enabled: true, eyebrow: "EQUIPÁ TU ESPACIO", title: "Tecnología que", accent: "conecta con vos.", description: "Descubrí accesorios, audio y tecnología seleccionada para acompañarte todos los días.", primary_text: "Explorar productos", primary_url: "#catalogo", secondary_text: "Ver promociones", secondary_url: "search.html?promo=1" },
    benefits_enabled: true,
    promotions: { enabled: true, eyebrow: "OPORTUNIDADES BYTECH", title: "Promociones", accent: "destacadas.", subtitle: "Precios especiales en productos seleccionados.", product_ids: [] },
    custom: { enabled: false, type: "products", eyebrow: "BYTECH", title: "Una selección", accent: "especial.", subtitle: "", body: "", product_ids: [], link_text: "", link_url: "" },
    brands: { enabled: false, eyebrow: "MARCAS DISPONIBLES", title: "Marcas", accent: "seleccionadas.", subtitle: "Una selección de marcas disponibles en Bytech.", brand_names: [], max_items: 6 },
    about: { enabled: true, eyebrow: "BYTECH COSTA RICA", title: "La tecnología correcta", accent: "hace la diferencia.", subtitle: "¿Tenés dudas sobre un producto? Escribinos y te ayudamos a elegir lo que mejor se adapte a vos.", link_text: "Hablemos por WhatsApp" },
    purchase_info: {
      enabled: true, eyebrow: "ANTES DE CONFIRMAR", title: "Comprá con información", accent: "clara.",
      subtitle: "Te acompañamos para que conozcás los detalles importantes de tu compra antes de realizar el pedido.",
      button_text: "Consultar por WhatsApp", button_url: "",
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
    blocks: []
  };
  let homepageLayout = JSON.parse(JSON.stringify(DEFAULT_HOMEPAGE_LAYOUT));
  let homepageLayoutConfigured = false;
  const productSearchIndex = new WeakMap();

  const elements = {
    grid: $("productGrid"), message: $("catalogMessage"), count: $("catalogCount"),
    search: $("searchInput"), searchForm: $("searchForm"), searchSuggestions: $("searchSuggestions"),
    brand: $("brandFilter"), category: $("categoryFilter"), sort: $("sortFilter"),
    clearFilters: $("clearFiltersBtn"), pagination: $("catalogPagination"), shownCount: $("catalogShownCount"),
    loadMore: $("loadMoreProductsBtn"), viewGrid: $("viewGridBtn"), viewList: $("viewListBtn"),
    cartPanel: $("cartPanel"), backdrop: $("cartBackdrop"), cartItems: $("cartItems"),
    cartEmpty: $("cartEmpty"), cartCheckout: $("cartCheckout"), cartCount: $("cartCount"),
    headerCartCount: $("headerCartCount"), cartHeaderCount: $("cartHeaderCount"),
    subtotal: $("subtotal"), total: $("total"), buyerName: $("buyerName"),
    buyerPhone: $("buyerPhone"), buyerAddress: $("buyerAddress"),
    categoryMenuToggle: $("categoryMenuToggle"), categoryMenuPanel: $("categoryMenuPanel"),
    categoryBrandFilters: $("categoryBrandFilters"), categorySubcategoryFilters: $("categorySubcategoryFilters"),
    categoryPageTitle: $("categoryPageTitle"),
    categoryBreadcrumb: $("categoryBreadcrumb"), categoryHeadingName: $("categoryHeadingName"),
    clearBrandFilters: $("clearBrandFiltersBtn"),
    promotionFilter: $("promotionFilter"), promotionCount: $("promotionCount"),
    promotionFilterSection: $("categoryPromotionSection"), clearSubcategoryFilters: $("clearSubcategoryFiltersBtn")
  };

  function safeStorageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function safeStorageSet(key, value) { try { localStorage.setItem(key, value); } catch { /* El carrito seguirá funcionando durante esta visita. */ } }
  function loadCart() {
    try {
      const saved = JSON.parse(safeStorageGet(CART_KEY) || "[]");
      return Array.isArray(saved) ? saved.filter(item => item && item.slug && Number(item.price) >= 0 && Number(item.qty) > 0) : [];
    } catch { return []; }
  }
  function saveCart() { safeStorageSet(CART_KEY, JSON.stringify(cart)); }
  function showToast(message) {
    const toast = $("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
  }
  function imagePath(path) {
    const value = String(path || "").trim();
    if (!value) return "";
    if (/^https?:\/\//i.test(value) || value.startsWith("data:")) return value;
    return value.startsWith("/") ? value : `/${value}`;
  }
  function textElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = text ?? "";
    return node;
  }
  function setCartOpen(open) {
    elements.cartPanel.classList.toggle("open", open);
    elements.backdrop.classList.toggle("open", open);
    document.body.classList.toggle("cart-open", open);
    elements.cartPanel.setAttribute("aria-hidden", String(!open));
    $("cartFab").setAttribute("aria-expanded", String(open));
  }
  function openCart() { setCartOpen(true); }
  function closeCart() { setCartOpen(false); }

  async function loadProducts() {
    try {
      supabaseClient = window.getBytechSupabase();
      await window.loadBytechBranding?.(supabaseClient);
      await loadSocialLinks();
      await loadHomepageLayout();
      applySeasonalTheme(homepageLayout.seasonal_theme || "none");
      const { data, error } = await supabaseClient
        .from("products")
        .select("id, slug, title, brand, parent_category, category, price, normal_price, discount_price, discount_percentage, stock, status, badge, subtitle, description, image, images, gallery_base, whatsapp_text, features, created_at")
        .eq("status", "active")
        .gt("stock", 0)
        .order("title", { ascending: true });
      if (error) throw error;
      products = Array.isArray(data) ? data : [];
      products.forEach(product => {
        const searchable = normalizeSearchText([product.title, product.slug, product.brand, product.parent_category, product.category, product.subtitle, product.description]
          .filter(Boolean).join(" "));
        productSearchIndex.set(product, searchable);
      });
      syncCartWithCatalog();
      if (isCategoryPage) {
        const parentMatch = products.find(product => normalizeCategory(product.parent_category || "General") === normalizeCategory(requestedCategory));
        const subcategoryRequest = requestedSubcategory || (!parentMatch ? requestedCategory : "");
        const subcategoryMatch = subcategoryRequest
          ? products.find(product => normalizeCategory(product.category) === normalizeCategory(subcategoryRequest))
          : null;
        activeParentCategory = parentMatch?.parent_category || subcategoryMatch?.parent_category || "General";
        activeSubcategory = subcategoryMatch?.category || "";
        const subcategoryFilterSection = $("categorySubcategoryFilterSection");
        if (subcategoryFilterSection) subcategoryFilterSection.hidden = Boolean(activeSubcategory);
        activePromotionOnly = requestedPromotion;
        if (elements.promotionFilter) elements.promotionFilter.checked = activePromotionOnly;
        const label = activeSubcategory ? `${categoryLabel(activeParentCategory)} / ${categoryLabel(activeSubcategory)}` : categoryLabel(activeParentCategory || "General");
        if (elements.categoryPageTitle) elements.categoryPageTitle.textContent = label;
        if (elements.categoryBreadcrumb) elements.categoryBreadcrumb.textContent = label;
        if (elements.categoryHeadingName) elements.categoryHeadingName.textContent = label;
        document.title = `${label} | Bytech Costa Rica`;
      }
      if (isSearchPage) {
        activePromotionOnly = requestedPromotion;
        if (elements.promotionFilter) elements.promotionFilter.checked = activePromotionOnly;
        const categoryMatch = products.find(product => normalizeCategory(product.category) === normalizeCategory(requestedCategory));
        const parentMatch = products.find(product => normalizeCategory(product.parent_category || "General") === normalizeCategory(requestedParentCategory));
        const brandMatch = products.find(product => normalizeSearchText(product.brand) === normalizeSearchText(requestedBrand));
        activeCategory = categoryMatch?.category || "";
        activeSearchParentCategory = parentMatch?.parent_category || "";
        activeSearchBrand = brandMatch?.brand || "";
        if (activeSearchBrand) activeBrands.add(activeSearchBrand);
        if (elements.search) elements.search.value = requestedQuery;
        updateSearchPageHeading();
      }
      populateBrands();
      populateCategories();
      populateCategoryMenu();
      renderHomeShowcases();
      if (isCategoryPage || isSearchPage) renderCategoryBrandFilters();
      if (isCategoryPage) renderCategorySubcategoryFilters();
      renderProducts();
      if (new URLSearchParams(window.location.search).get("cart") === "1") {
        openCart();
      }
      if (!products.length) {
        elements.message.textContent = "Aún no hay productos publicados. Agregalos desde el panel de administración.";
      } else {
        elements.message.textContent = "";
      }
    } catch (error) {
      console.error("Error cargando productos:", error);
      elements.grid.replaceChildren(textElement("div", "empty-state", "No pudimos conectar con el catálogo."));
      elements.count.textContent = "Catálogo no disponible";
      if (elements.pagination) elements.pagination.hidden = true;
      elements.message.textContent = error.message || "Revisa la configuración de Supabase y vuelve a cargar la página.";
    }
  }

  function syncCartWithCatalog() {
    const currentBySlug = new Map(products.map(product => [product.slug, product]));
    cart = cart.filter(item => {
      const current = currentBySlug.get(item.slug);
      if (!current) return false;
      const stock = Math.max(0, Number(current.stock) || 0);
      item.name = current.title;
      item.price = currentPrice(current);
      item.image = current.image || "";
      item.stock = stock;
      item.qty = Math.min(Number(item.qty) || 1, stock);
      return item.qty > 0;
    });
    saveCart();
    renderCart();
  }

  function currentPrice(product) {
    const normal = Number(product?.normal_price ?? product?.price) || 0;
    const discounted = product?.discount_price === null || product?.discount_price === undefined || product?.discount_price === ""
      ? null : Number(product.discount_price);
    return discounted !== null && Number.isFinite(discounted) && discounted >= 0 && discounted < normal ? discounted : normal;
  }

  function pricingFor(product) {
    const normal = Number(product?.normal_price ?? product?.price) || 0;
    const current = currentPrice(product);
    const hasDiscount = current < normal;
    const percentage = hasDiscount
      ? (Number(product.discount_percentage) || Math.round(((normal - current) / normal) * 100))
      : 0;
    return { normal, current, hasDiscount, percentage };
  }

  async function loadSocialLinks() {
    const container = $("socialLinks");
    if (!container || !supabaseClient) return;
    let links = { ...DEFAULT_SOCIALS };
    try {
      const { data, error } = await supabaseClient.from("store_settings")
        .select("value").eq("key", "social_links").maybeSingle();
      if (!error && data?.value) links = { ...links, ...JSON.parse(data.value) };
    } catch (error) {
      console.warn("No se pudieron cargar las redes sociales; se usarán los enlaces predeterminados.", error);
    }
    socialConfig = links;
    Object.entries(links).forEach(([key, url]) => {
      const anchor = container.querySelector(`[data-social="${key}"]`);
      if (!anchor) return;
      const safeUrl = typeof url === "string" && /^https:\/\//i.test(url.trim()) ? url.trim() : "";
      anchor.href = safeUrl || "#";
      anchor.hidden = !safeUrl;
      anchor.setAttribute("aria-hidden", String(!safeUrl));
      if (safeUrl) anchor.removeAttribute("tabindex");
      else anchor.setAttribute("tabindex", "-1");
    });
    const whatsappLink = String(links.whatsapp || "").trim();
    if (whatsappLink && $("aboutWhatsapp")) $("aboutWhatsapp").href = whatsappLink;
    if (whatsappLink && $("footerWhatsapp")) $("footerWhatsapp").href = whatsappLink;
  }

  function normalizeCategory(value) { return normalizeSearchText(value); }
  async function loadHomepageLayout() {
    homepageLayout = JSON.parse(JSON.stringify(DEFAULT_HOMEPAGE_LAYOUT));
    homepageLayoutConfigured = false;
    try {
      const { data, error } = await supabaseClient.from("store_settings")
        .select("value").eq("key", "homepage_layout").maybeSingle();
      if (error) throw error;
      if (!data?.value) return;
      const saved = JSON.parse(data.value);
      if (!saved || typeof saved !== "object") return;
      homepageLayoutConfigured = true;
      ["hero", "promotions", "custom", "brands", "about", "purchase_info"].forEach(key => {
        if (saved[key] && typeof saved[key] === "object") {
          homepageLayout[key] = { ...homepageLayout[key], ...saved[key] };
        }
      });
      homepageLayout.benefits_enabled = saved.benefits_enabled !== false;
      homepageLayout.seasonal_theme = ["none", "christmas", "autumn", "summer", "spring"].includes(saved.seasonal_theme) ? saved.seasonal_theme : "none";
      const sectionKeys = ["blocks", "promotions", "brands", "catalog", "purchase_info", "about"];
      const savedOrder = Array.isArray(saved.section_order) ? saved.section_order.filter(key => sectionKeys.includes(key)) : [];
      homepageLayout.section_order = [...new Set(savedOrder)];
      DEFAULT_HOMEPAGE_LAYOUT.section_order.forEach((key, index) => {
        if (homepageLayout.section_order.includes(key)) return;
        const nextKey = DEFAULT_HOMEPAGE_LAYOUT.section_order.slice(index + 1).find(next => homepageLayout.section_order.includes(next));
        if (nextKey) homepageLayout.section_order.splice(homepageLayout.section_order.indexOf(nextKey), 0, key);
        else homepageLayout.section_order.push(key);
      });
      homepageLayout.section_visibility = { ...DEFAULT_HOMEPAGE_LAYOUT.section_visibility, ...(saved.section_visibility && typeof saved.section_visibility === "object" ? saved.section_visibility : {}) };
      if (saved.purchase_info && typeof saved.purchase_info === "object") {
        homepageLayout.purchase_info = { ...DEFAULT_HOMEPAGE_LAYOUT.purchase_info, ...saved.purchase_info };
        homepageLayout.purchase_info.cards = Array.isArray(saved.purchase_info.cards) ? saved.purchase_info.cards.slice(0, 8) : DEFAULT_HOMEPAGE_LAYOUT.purchase_info.cards;
        homepageLayout.purchase_info.faqs = Array.isArray(saved.purchase_info.faqs) ? saved.purchase_info.faqs.slice(0, 10) : DEFAULT_HOMEPAGE_LAYOUT.purchase_info.faqs;
      }
      if (!saved.section_visibility && saved.brands?.enabled === true) homepageLayout.section_visibility.brands = true;
      if (Array.isArray(saved.blocks)) {
        homepageLayout.blocks = saved.blocks;
      } else if (saved.custom && saved.custom.enabled === true) {
        // Migra en memoria la sección personalizada de la versión anterior al nuevo editor por bloques.
        homepageLayout.blocks = [{
          id: "legacy-custom",
          type: saved.custom.type === "text" ? "text" : "products",
          enabled: true,
          eyebrow: saved.custom.eyebrow || "BYTECH",
          title: saved.custom.title || "Una selección",
          accent: saved.custom.accent || "",
          subtitle: saved.custom.subtitle || "",
          body: saved.custom.body || "",
          image_url: "",
          link_text: saved.custom.link_text || "",
          link_url: saved.custom.link_url || "",
          product_ids: Array.isArray(saved.custom.product_ids) ? saved.custom.product_ids : []
        }];
      }
    } catch (error) {
      console.warn("No se pudo cargar la personalización de la página principal; se usarán los valores predeterminados.", error);
    }
  }

  function normalizeSearchText(value) {
    return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es")
      .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  }
  function matchesAllSearchTerms(haystack, query) {
    const terms = normalizeSearchText(query).split(" ").filter(Boolean);
    return terms.every(term => haystack.includes(term));
  }
  function productsInCurrentCategory() {
    if (isCategoryPage) {
      return products.filter(product => {
        const parentMatches = normalizeCategory(product.parent_category || "General") === normalizeCategory(activeParentCategory || "General");
        const fixedSubcategoryMatches = !activeSubcategory || normalizeCategory(product.category) === normalizeCategory(activeSubcategory);
        return parentMatches && fixedSubcategoryMatches;
      });
    }
    if (isSearchPage) return products.filter(product =>
      (!activeCategory || normalizeCategory(product.category) === normalizeCategory(activeCategory))
      && (!activeSearchParentCategory || normalizeCategory(product.parent_category || "General") === normalizeCategory(activeSearchParentCategory))
    );
    return products;
  }
  function productsInSearchFacetScope() {
    let scope = productsInCurrentCategory();
    if (isCategoryPage && activeSubcategories.size) scope = scope.filter(product => activeSubcategories.has(String(product.category || "").trim()));
    if (isSearchPage) {
      const query = normalizeSearchText(elements.search?.value || "");
      if (query) scope = scope.filter(product => matchesAllSearchTerms(productSearchIndex.get(product) || "", query));
    }
    return scope;
  }
  function updatePromotionFilterCount() {
    if (!elements.promotionCount) return;
    const scope = productsInSearchFacetScope().filter(product =>
      activeBrands.size === 0 || activeBrands.has(String(product.brand || "").trim())
    );
    const count = scope.filter(product => pricingFor(product).hasDiscount).length;
    elements.promotionCount.textContent = String(count);
    if (elements.promotionFilter) {
      elements.promotionFilter.checked = activePromotionOnly;
      elements.promotionFilter.disabled = count === 0 && !activePromotionOnly;
    }
    if (elements.promotionFilterSection) elements.promotionFilterSection.hidden = count === 0 && !activePromotionOnly;
  }
  function populateBrands() {
    const current = elements.brand.value;
    const brands = [...new Set(productsInCurrentCategory().map(product => String(product.brand || "").trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "es"));
    elements.brand.innerHTML = '<option value="all">Todas las marcas</option>';
    brands.forEach(brand => {
      const option = document.createElement("option");
      option.value = brand;
      option.textContent = brand;
      elements.brand.appendChild(option);
    });
    if (brands.includes(current)) elements.brand.value = current;
  }

  function populateCategories() {
    const current = elements.category.value;
    const categories = [...new Set(products.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
    elements.category.innerHTML = '<option value="all">Todas las categorías</option>';
    categories.forEach(category => {
      const option = document.createElement("option");
      option.value = category;
      option.textContent = categoryLabel(category);
      elements.category.appendChild(option);
    });
    if ((isCategoryPage || isSearchPage) && categories.includes(activeCategory)) elements.category.value = activeCategory;
    else if (categories.includes(current)) elements.category.value = current;
  }
  function categoryLabel(value) {
    const labels = { audifonos: "Audífonos", mouse: "Mouse", teclados: "Teclados", mandos: "Mandos" };
    return labels[value] || String(value).replaceAll("_", " ").replace(/\b\w/g, c => c.toUpperCase());
  }
  function populateCategoryMenu() {
    const panel = elements.categoryMenuPanel;
    if (!panel) return;
    panel.replaceChildren();
    panel.appendChild(textElement("span", "category-menu-heading", "EXPLORÁ POR CATEGORÍA"));
    const grouped = new Map();
    products.forEach(product => {
      const parent = String(product.parent_category || "General").trim() || "General";
      const subcategory = String(product.category || "").trim();
      if (!grouped.has(parent)) grouped.set(parent, new Set());
      if (subcategory) grouped.get(parent).add(subcategory);
    });
    const groups = [...grouped.entries()].filter(([parent]) => normalizeSearchText(parent) !== "general");
    const general = grouped.get("General") || [...grouped.entries()].find(([parent]) => normalizeSearchText(parent) === "general")?.[1];
    if (general?.size) groups.push(["", general]);
    if (!groups.length) {
      panel.appendChild(textElement("span", "category-menu-empty", "Pronto agregaremos categorías."));
      return;
    }
    groups.sort((a, b) => categoryLabel(a[0] || "").localeCompare(categoryLabel(b[0] || ""), "es"));
    groups.forEach(([parent, subcategories]) => {
      const group = document.createElement("div");
      group.className = "category-menu-group";
      if (parent) {
        const parentLink = textElement("a", "category-menu-link category-menu-parent", categoryLabel(parent));
        parentLink.href = `category.html?category=${encodeURIComponent(parent)}`;
        parentLink.setAttribute("role", "menuitem");
        group.appendChild(parentLink);
      }
      [...subcategories].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b), "es")).forEach(subcategory => {
        const link = textElement("a", parent ? "category-menu-sublink" : "category-menu-link", categoryLabel(subcategory));
        link.href = parent
          ? `category.html?category=${encodeURIComponent(parent)}&subcategory=${encodeURIComponent(subcategory)}`
          : `category.html?category=General&subcategory=${encodeURIComponent(subcategory)}`;
        link.setAttribute("role", "menuitem");
        group.appendChild(link);
      });
      panel.appendChild(group);
    });
  }

  function categoryGlyph(category) {
    const value = normalizeSearchText(category);
    if (/audif|audio|headset|parlante|sonido/.test(value)) return "◖))";
    if (/mouse|raton/.test(value)) return "⌁";
    if (/teclad/.test(value)) return "▤";
    if (/mando|control|gamepad|gaming/.test(value)) return "⌘";
    if (/celular|telefono|tablet|smartphone/.test(value)) return "▯";
    if (/cable|adaptador|accesorio/.test(value)) return "⌘";
    if (/monitor|pantalla/.test(value)) return "▣";
    return "B.";
  }

  function applyHomeHeading(prefix, config) {
    const eyebrow = $( `${prefix}Eyebrow` );
    const title = $( `${prefix}Title` );
    const accent = $( `${prefix}Accent` );
    const subtitle = $( `${prefix}Subtitle` );
    if (eyebrow) eyebrow.textContent = String(config.eyebrow || "BYTECH");
    if (title) {
      const titleText = String(config.title || "");
      if (accent && accent.parentElement === title) {
        const textNode = [...title.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
        if (textNode) textNode.nodeValue = `${titleText} `;
        else title.insertBefore(document.createTextNode(`${titleText} `), accent);
      } else title.textContent = titleText;
    }
    if (accent) accent.textContent = String(config.accent || "");
    if (subtitle) {
      subtitle.textContent = String(config.subtitle || "");
      subtitle.hidden = !String(config.subtitle || "").trim();
    }
  }

  function isSafeStoreLink(value) {
    return /^(https:\/\/|\/|#|[a-z0-9_-]+\.html)/i.test(String(value || "").trim());
  }

  function applySeasonalTheme(theme) {
    const allowed = ["christmas", "autumn", "summer", "spring"];
    const selected = allowed.includes(theme) ? theme : "none";
    if (window.BYTECH_SEASONAL?.apply) {
      window.BYTECH_SEASONAL.apply(selected);
      return;
    }
    const body = document.body;
    document.querySelectorAll(".seasonal-ribbon, .season-name, .seasonal-name, .seasonal-label, .season-indicator").forEach(node => node.remove());
    body.dataset.season = selected;
    body.classList.remove("season-christmas", "season-autumn", "season-summer", "season-spring");
    document.getElementById("seasonalAtmosphere")?.remove();
    if (selected === "none") return;
    const glyphs = {
      christmas: ["❄", "✧", "❄", "✦", "❅", "✧", "❄", "✦"],
      autumn: ["❧", "✦", "❧", "✧", "❧", "✦", "❧", "✧"],
      summer: ["☼", "✦", "✧", "☼", "✧", "✦", "☼", "✧"],
      spring: ["✿", "✧", "❀", "✿", "✦", "❀", "✧", "✿"]
    }[selected];
    const overlay = document.createElement("div");
    overlay.id = "seasonalAtmosphere";
    overlay.className = `seasonal-atmosphere seasonal-atmosphere-${selected}`;
    overlay.setAttribute("aria-hidden", "true");
    glyphs.forEach((glyph, index) => {
      const particle = document.createElement("span");
      particle.className = "seasonal-particle";
      particle.textContent = glyph;
      particle.style.left = `${5 + index * 12.5}%`;
      particle.style.animationDelay = `${(index % 4) * -2.1}s`;
      particle.style.animationDuration = `${16 + (index % 4) * 2.5}s`;
      particle.style.fontSize = `${13 + (index % 3) * 5}px`;
      overlay.appendChild(particle);
    });
    body.classList.add(`season-${selected}`);
    body.appendChild(overlay);
  }

  function arrangeHomepageSections() {
    if (document.body?.dataset.page !== "home") return;
    const main = document.querySelector("body[data-page='home'] > main");
    if (!main) return;
    const nodes = {
      blocks: $("homeDynamicBlocks"),
      promotions: $("ofertas"),
      brands: $("marcas"),
      catalog: $("catalogo"),
      purchase_info: $("compra-segura"),
      about: $("nosotros")
    };
    const order = Array.isArray(homepageLayout.section_order) ? homepageLayout.section_order : DEFAULT_HOMEPAGE_LAYOUT.section_order;
    order.forEach(key => { if (nodes[key]) main.appendChild(nodes[key]); });
  }

  function makeHomeHeading(block) {
    const heading = document.createElement("div");
    heading.className = "home-section-heading";
    const copy = document.createElement("div");
    const eyebrow = textElement("p", "eyebrow", block.eyebrow || "BYTECH");
    const title = document.createElement("h2");
    title.append(document.createTextNode(`${String(block.title || "").trim()} `));
    if (block.accent) title.appendChild(textElement("span", "", block.accent));
    const subtitle = textElement("p", "section-subtitle", block.subtitle || "");
    subtitle.hidden = !String(block.subtitle || "").trim();
    copy.append(eyebrow, title, subtitle);
    heading.appendChild(copy);
    const linkText = String(block.link_text || "").trim();
    const linkUrl = String(block.link_url || "").trim();
    if (linkText && isSafeStoreLink(linkUrl)) {
      const link = textElement("a", "home-section-link", `${linkText} ↗`);
      link.href = linkUrl;
      heading.appendChild(link);
    }
    return heading;
  }

  function renderDynamicHomeBlocks() {
    const container = $("homeDynamicBlocks");
    if (!container) return;
    const isVisible = homepageLayout.section_visibility?.blocks !== false;
    container.hidden = !isVisible;
    container.replaceChildren();
    if (!isVisible) return;
    const blocks = Array.isArray(homepageLayout.blocks) ? homepageLayout.blocks : [];

    blocks.filter(block => block && block.enabled !== false).forEach(block => {
      const type = ["banner", "products", "text"].includes(block.type) ? block.type : "text";
      const title = String(block.title || "").trim();
      const body = String(block.body || "").trim();
      const linkText = String(block.link_text || "").trim();
      const linkUrl = String(block.link_url || "").trim();
      const validLink = linkText && isSafeStoreLink(linkUrl);

      if (type === "banner") {
        if (!block.image_url || !/^https?:\/\//i.test(String(block.image_url))) return;
        const mode = block.banner_mode === "image" || (!block.banner_mode && !title && !String(block.subtitle || "").trim()) ? "image" : "overlay";
        const section = document.createElement("section");
        section.className = `home-banner-block section-shell ${mode === "image" ? "home-banner--image" : "home-banner--overlay"}`;
        const visual = document.createElement("div");
        visual.className = "home-banner-visual";
        visual.dataset.fit = block.image_fit === "cover" ? "cover" : "contain";
        const clampBannerPosition = value => {
          const number = Number(value);
          return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : 50;
        };
        visual.style.setProperty("--banner-position-desktop", `${clampBannerPosition(block.image_position_x)}% ${clampBannerPosition(block.image_position_y)}%`);
        visual.style.setProperty("--banner-position-mobile", `${clampBannerPosition(block.mobile_image_position_x)}% ${clampBannerPosition(block.mobile_image_position_y)}%`);
        const picture = document.createElement("picture");
        picture.className = "home-banner-picture";
        if (block.mobile_image_url && /^https?:\/\//i.test(String(block.mobile_image_url))) {
          const mobileSource = document.createElement("source");
          mobileSource.media = "(max-width: 700px)";
          mobileSource.srcset = String(block.mobile_image_url);
          picture.appendChild(mobileSource);
        }
        const image = document.createElement("img");
        image.src = String(block.image_url);
        image.alt = String(block.alt_text || title || "Banner de Bytech");
        image.loading = "lazy";
        image.decoding = "async";
        image.onerror = () => section.remove();
        picture.appendChild(image);
        visual.appendChild(picture);

        if (mode === "image") {
          if (linkUrl && isSafeStoreLink(linkUrl)) {
            const link = document.createElement("a");
            link.className = "home-banner-image-link";
            link.href = linkUrl;
            link.setAttribute("aria-label", image.alt || "Ver contenido destacado");
            link.appendChild(visual);
            section.appendChild(link);
          } else {
            section.appendChild(visual);
          }
        } else {
          const copy = document.createElement("div");
          copy.className = "home-banner-copy";
          if (String(block.eyebrow || "").trim()) copy.appendChild(textElement("p", "eyebrow", block.eyebrow));
          const heading = document.createElement("h2");
          heading.append(document.createTextNode(`${title} `));
          if (block.accent) heading.appendChild(textElement("span", "", block.accent));
          if (title || block.accent) copy.appendChild(heading);
          if (block.subtitle) copy.appendChild(textElement("p", "home-banner-description", block.subtitle));
          if (validLink) {
            const link = textElement("a", "button button-primary", `${linkText} ↗`);
            link.href = linkUrl;
            copy.appendChild(link);
          }
          section.append(visual, copy);
        }
        container.appendChild(section);
        return;
      }

      if (type === "products") {
        const chosen = Array.isArray(block.product_ids)
          ? block.product_ids.map(id => products.find(product => String(product.id) === String(id))).filter(Boolean)
          : [];
        if (!chosen.length) return;
        const section = document.createElement("section");
        section.className = "home-collection home-block-collection section-shell";
        section.appendChild(makeHomeHeading(block));
        const grid = document.createElement("div");
        grid.className = "home-products-grid";
        chosen.slice(0, 8).forEach(product => grid.appendChild(createProductCard(product)));
        section.appendChild(grid);
        container.appendChild(section);
        return;
      }

      if (type === "text" && (body || title)) {
        const section = document.createElement("section");
        section.className = "home-info-block section-shell";
        section.appendChild(makeHomeHeading(block));
        if (body) section.appendChild(textElement("p", "home-info-body", body));
        if (validLink) {
          const link = textElement("a", "text-link home-info-link", `${linkText} ↗`);
          link.href = linkUrl;
          section.appendChild(link);
        }
        container.appendChild(section);
      }
    });
  }

  function renderPurchaseConfidence() {
    if (document.body?.dataset.page !== "home") return;
    const section = $("compra-segura");
    if (!section) return;
    const config = homepageLayout.purchase_info || DEFAULT_HOMEPAGE_LAYOUT.purchase_info;
    const visible = config.enabled !== false && homepageLayout.section_visibility?.purchase_info !== false;
    section.hidden = !visible;
    document.querySelectorAll('a[href="#compra-segura"], a[href="index.html#compra-segura"]').forEach(link => { link.hidden = !visible; });
    if (!visible) return;

    applyHomeHeading("purchaseConfidence", config);
    const button = $("purchaseConfidenceLink");
    const buttonText = String(config.button_text || "").trim();
    const configuredUrl = String(config.button_url || "").trim();
    const whatsappUrl = String(socialConfig.whatsapp || "").trim();
    const buttonUrl = configuredUrl || whatsappUrl;
    if (button) {
      button.hidden = !buttonText || !buttonUrl || !/^https:\/\//i.test(buttonUrl);
      button.href = button.hidden ? "#" : buttonUrl;
      button.textContent = buttonText ? `${buttonText} ↗` : "";
      if (buttonUrl && /^https:\/\//i.test(buttonUrl)) {
        button.target = "_blank";
        button.rel = "noopener noreferrer";
      }
    }

    const cards = $("purchaseConfidenceCards");
    if (cards) {
      cards.replaceChildren();
      (Array.isArray(config.cards) ? config.cards : []).slice(0, 8).forEach(item => {
        if (!item || (!String(item.title || "").trim() && !String(item.text || "").trim())) return;
        const article = document.createElement("article");
        article.className = "purchase-confidence-card";
        const icon = textElement("span", "purchase-confidence-icon", String(item.icon || "◇").slice(0, 5));
        icon.setAttribute("aria-hidden", "true");
        const copy = document.createElement("div");
        if (String(item.title || "").trim()) copy.appendChild(textElement("h3", "", String(item.title).trim()));
        if (String(item.text || "").trim()) copy.appendChild(textElement("p", "", String(item.text).trim()));
        article.append(icon, copy);
        cards.appendChild(article);
      });
    }

    const faq = $("purchaseConfidenceFaq");
    if (faq) {
      faq.replaceChildren();
      (Array.isArray(config.faqs) ? config.faqs : []).slice(0, 10).forEach(item => {
        const question = String(item?.question || "").trim();
        const answer = String(item?.answer || "").trim();
        if (!question || !answer) return;
        const details = document.createElement("details");
        const summary = textElement("summary", "", question);
        const paragraph = textElement("p", "", answer);
        details.append(summary, paragraph);
        faq.appendChild(details);
      });
      faq.hidden = faq.childElementCount === 0;
    }
  }

  function renderHomeShowcases() {
    const aboutEnabled = homepageLayout.about?.enabled !== false;
    document.querySelectorAll('a[href="index.html#nosotros"], a[href="#nosotros"]').forEach(link => { link.hidden = !aboutEnabled; });
    if (document.body?.dataset.page !== "home") return;

    const heroConfig = homepageLayout.hero || DEFAULT_HOMEPAGE_LAYOUT.hero;
    const promoConfig = homepageLayout.promotions || DEFAULT_HOMEPAGE_LAYOUT.promotions;
    const brandConfig = homepageLayout.brands || DEFAULT_HOMEPAGE_LAYOUT.brands;
    const aboutConfig = homepageLayout.about || DEFAULT_HOMEPAGE_LAYOUT.about;
    applySeasonalTheme(homepageLayout.seasonal_theme || "none");

    const heroSection = $("inicio");
    if (heroSection) {
      heroSection.hidden = heroConfig.enabled === false;
      const heroEyebrow = $("heroEyebrow");
      const heroTitle = $("heroTitle");
      const heroAccent = $("heroAccent");
      const heroDescription = $("heroDescription");
      const setHeroTitle = () => {
        if (!heroTitle) return;
        const textNode = [...heroTitle.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
        if (textNode) textNode.nodeValue = `${String(heroConfig.title || "")} `;
        if (heroAccent) heroAccent.textContent = String(heroConfig.accent || "");
      };
      if (heroEyebrow) heroEyebrow.textContent = String(heroConfig.eyebrow || "BYTECH");
      setHeroTitle();
      if (heroDescription) { heroDescription.textContent = String(heroConfig.description || ""); heroDescription.hidden = !String(heroConfig.description || "").trim(); }
      const primary = $("heroPrimaryLink");
      if (primary) {
        primary.href = isSafeStoreLink(heroConfig.primary_url) ? heroConfig.primary_url : "#catalogo";
        const label = $("heroPrimaryText"); if (label) label.textContent = String(heroConfig.primary_text || "");
        primary.hidden = !String(heroConfig.primary_text || "").trim();
      }
      const secondary = $("heroSecondaryLink");
      if (secondary) {
        secondary.href = isSafeStoreLink(heroConfig.secondary_url) ? heroConfig.secondary_url : "search.html?promo=1";
        const label = $("heroSecondaryText"); if (label) label.textContent = String(heroConfig.secondary_text || "");
        secondary.hidden = !String(heroConfig.secondary_text || "").trim();
      }
    }
    const benefitsSection = $("homeBenefits");
    if (benefitsSection) benefitsSection.hidden = homepageLayout.benefits_enabled === false;
    const homeNavStart = $("homeNavStartLink");
    const footerHome = $("footerHomeLink");
    if (homeNavStart) homeNavStart.hidden = heroConfig.enabled === false;
    if (footerHome) footerHome.hidden = heroConfig.enabled === false;

    const aboutSection = $("nosotros");
    const aboutNavLink = $("navAboutLink");
    const showAbout = aboutConfig.enabled !== false && homepageLayout.section_visibility?.about !== false;
    if (aboutSection) {
      aboutSection.hidden = !showAbout;
      applyHomeHeading("about", aboutConfig);
      const aboutLinkText = $("aboutLinkText");
      if (aboutLinkText) aboutLinkText.textContent = String(aboutConfig.link_text || "Hablemos por WhatsApp");
      const aboutLink = $("aboutWhatsapp");
      if (aboutLink) aboutLink.hidden = !String(aboutConfig.link_text || "").trim();
    }
    if (aboutNavLink) aboutNavLink.hidden = !showAbout;

    const categorySection = $("explorar-categorias");
    if (categorySection) categorySection.remove();

    renderDynamicHomeBlocks();

    const offers = products.filter(product => pricingFor(product).hasDiscount)
      .sort((a, b) => pricingFor(b).percentage - pricingFor(a).percentage || currentPrice(a) - currentPrice(b));
    const selectedOffers = Array.isArray(promoConfig.product_ids) && promoConfig.product_ids.length
      ? promoConfig.product_ids.map(id => products.find(product => String(product.id) === String(id))).filter(product => product && pricingFor(product).hasDiscount)
      : offers.slice(0, 4);
    const offersSection = $("ofertas");
    const offersGrid = $("homeOffersGrid");
    const heroOffersLink = document.querySelector(".hero-offers-link");
    const showOffers = promoConfig.enabled !== false && homepageLayout.section_visibility?.promotions !== false && selectedOffers.length > 0;
    if (heroOffersLink) {
      const secondaryIsPromotionLink = /(?:^|[?&])promo=1(?:&|$)/i.test(String(heroConfig.secondary_url || ""));
      heroOffersLink.hidden = !String(heroConfig.secondary_text || "").trim() || (secondaryIsPromotionLink && !showOffers);
    }
    if (offersSection && offersGrid) {
      offersSection.hidden = !showOffers;
      applyHomeHeading("homeOffers", promoConfig);
      offersGrid.replaceChildren();
      selectedOffers.slice(0, 8).forEach(product => offersGrid.appendChild(createProductCard(product)));
    }

    // La sección anterior de contenido fijo se desactiva; ahora el administrador
    // controla varios bloques independientes en #homeDynamicBlocks.
    const legacyCustom = $("homeCustomSection");
    if (legacyCustom) legacyCustom.remove();

    const brandGrid = $("homeBrandGrid");
    const brandSection = $("marcas");
    const availableBrands = [...new Set(products.map(product => String(product.brand || "").trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "es"));
    const requestedBrands = Array.isArray(brandConfig.brand_names) ? brandConfig.brand_names : [];
    const brandLimit = Math.max(1, Math.min(10, Number(brandConfig.max_items) || 6));
    const selectedBrands = (requestedBrands.length ? requestedBrands.filter(name => availableBrands.includes(name)) : availableBrands).slice(0, brandLimit);
    if (brandGrid && brandSection) {
      brandSection.hidden = brandConfig.enabled !== true || homepageLayout.section_visibility?.brands === false || selectedBrands.length === 0;
      applyHomeHeading("homeBrands", brandConfig);
      brandGrid.replaceChildren();
      selectedBrands.forEach(brand => {
        const link = document.createElement("a");
        link.className = "home-brand-pill";
        link.href = `search.html?brand=${encodeURIComponent(brand)}`;
        link.append(textElement("span", "home-brand-mark", brand.slice(0, 1).toUpperCase()), textElement("span", "", brand), textElement("span", "home-brand-arrow", "↗"));
        brandGrid.appendChild(link);
      });
      const navLink = $("brandsNavLink");
      const footerLink = $("footerBrandsLink");
      if (navLink) navLink.hidden = brandSection.hidden;
      if (footerLink) footerLink.hidden = brandSection.hidden;
    }
    renderPurchaseConfidence();
    const catalogSection = $("catalogo");
    const showCatalog = homepageLayout.section_visibility?.catalog !== false;
    if (catalogSection) catalogSection.hidden = !showCatalog;
    // Evita dejar accesos que llevan a una sección oculta. Las categorías y la búsqueda
    // siguen disponibles como vías alternativas para descubrir productos.
    document.querySelectorAll('a[href="#catalogo"]').forEach(link => { link.hidden = !showCatalog; });
    arrangeHomepageSections();
  }

  function renderCategoryBrandFilters() {
    const container = elements.categoryBrandFilters;
    if (!container) return;
    container.replaceChildren();
    const categoryProducts = productsInSearchFacetScope();
    const brandCounts = new Map();
    categoryProducts.forEach(product => {
      const brand = String(product.brand || "").trim();
      if (brand) brandCounts.set(brand, (brandCounts.get(brand) || 0) + 1);
    });
    const brands = [...brandCounts.keys()].sort((a, b) => a.localeCompare(b, "es"));
    if (!brands.length) {
      container.appendChild(textElement("p", "category-filter-empty", "No hay marcas disponibles en esta categoría."));
      return;
    }
    brands.forEach(brand => {
      const label = document.createElement("label");
      label.className = "category-brand-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = brand;
      checkbox.checked = activeBrands.has(brand);
      checkbox.setAttribute("aria-label", `Filtrar por ${brand}`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) activeBrands.add(brand);
        else activeBrands.delete(brand);
        if (isSearchPage) updateSearchPageHeading();
        visibleLimit = PRODUCTS_PER_PAGE;
        renderProducts();
        if (elements.clearBrandFilters) elements.clearBrandFilters.disabled = activeBrands.size === 0;
      });
      const name = textElement("span", "category-brand-name", brand);
      const count = textElement("span", "category-brand-count", String(brandCounts.get(brand)));
      label.append(checkbox, name, count);
      container.appendChild(label);
    });
    if (elements.clearBrandFilters) elements.clearBrandFilters.disabled = activeBrands.size === 0;
  }

  function renderCategorySubcategoryFilters() {
    const container = elements.categorySubcategoryFilters;
    if (!container) return;
    container.replaceChildren();
    const counts = new Map();
    productsInCurrentCategory().forEach(product => {
      const name = String(product.category || "").trim();
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    });
    const subcategories = [...counts.keys()].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b), "es"));
    if (!subcategories.length) {
      container.appendChild(textElement("p", "category-filter-empty", "No hay subcategorías disponibles."));
      return;
    }
    subcategories.forEach(subcategory => {
      const label = document.createElement("label");
      label.className = "category-brand-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = subcategory;
      checkbox.checked = activeSubcategories.has(subcategory);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) activeSubcategories.add(subcategory);
        else activeSubcategories.delete(subcategory);
        renderCategoryBrandFilters();
        updatePromotionFilterCount();
        if (elements.clearSubcategoryFilters) elements.clearSubcategoryFilters.disabled = activeSubcategories.size === 0;
        visibleLimit = PRODUCTS_PER_PAGE;
        renderProducts();
      });
      label.append(checkbox, textElement("span", "category-brand-name", categoryLabel(subcategory)), textElement("span", "category-brand-count", String(counts.get(subcategory))));
      container.appendChild(label);
    });
    if (elements.clearSubcategoryFilters) elements.clearSubcategoryFilters.disabled = activeSubcategories.size === 0;
  }

  function updateSearchPageHeading() {
    if (!isSearchPage) return;
    const query = String(elements.search?.value || "").trim();
    const category = activeCategory ? categoryLabel(activeCategory) : "";
    const parentCategory = activeSearchParentCategory ? categoryLabel(activeSearchParentCategory) : "";
    const brand = activeBrands.size === 1 ? [...activeBrands][0] : "";
    const parts = [brand, parentCategory, category, query, activePromotionOnly ? "En promoción" : ""].filter(Boolean);
    const label = parts.length ? parts.join(" · ") : "Todos los productos";
    if (elements.categoryPageTitle) elements.categoryPageTitle.textContent = query ? `Resultados para “${query}”` : label;
    if (elements.categoryBreadcrumb) elements.categoryBreadcrumb.textContent = "Resultados";
    if (elements.categoryHeadingName) elements.categoryHeadingName.textContent = label;
    const description = activePromotionOnly
      ? "Mostramos productos con descuento. Podés combinar esta selección con los filtros de marca y categoría."
      : (query
        ? "Encontramos productos relacionados con tu búsqueda. Refiná los resultados por marca o categoría."
        : "Explorá el catálogo completo y utilizá los filtros para encontrar lo que necesitás.");
    const descriptionNode = $("categoryPageDescription");
    if (descriptionNode) descriptionNode.textContent = description;
    document.title = `${query ? `Búsqueda: ${query}` : label} | Bytech Costa Rica`;
  }

  function editDistance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let previous = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const saved = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
        previous = saved;
      }
    }
    return row[b.length];
  }

  function findEntityInQuery(query, entries, labelFor = value => value) {
    const normalizedQuery = normalizeSearchText(query);
    const candidates = entries.map(value => ({ value, variants: [...new Set([normalizeSearchText(value), normalizeSearchText(labelFor(value))].filter(Boolean))] }));
    const phraseMatches = [];
    candidates.forEach(candidate => candidate.variants.forEach(variant => {
      if (variant && (` ${normalizedQuery} `).includes(` ${variant} `)) phraseMatches.push({ value: candidate.value, variant });
    }));
    if (phraseMatches.length) return phraseMatches.sort((a, b) => b.variant.length - a.variant.length)[0].value;
    if (normalizedQuery) {
      const queryTokens = normalizedQuery.split(" ").filter(token => token.length >= 5);
      const fuzzy = candidates.map(candidate => ({
        value: candidate.value,
        distance: Math.min(...queryTokens.flatMap(token => candidate.variants.map(variant =>
          variant.includes(" ") || variant.length < 5 ? 99 : editDistance(token, variant))))
      })).filter(item => item.distance <= 2)
        .sort((a, b) => a.distance - b.distance);
      if (fuzzy.length && (fuzzy.length === 1 || fuzzy[0].distance < fuzzy[1].distance)) return fuzzy[0].value;
    }
    return "";
  }

  function removePhraseFromQuery(query, phrase) {
    const tokens = normalizeSearchText(query).split(" ").filter(Boolean);
    const target = normalizeSearchText(phrase).split(" ").filter(Boolean);
    if (!target.length || target.length > tokens.length) return tokens.join(" ");
    const kept = [];
    for (let i = 0; i < tokens.length;) {
      const matches = target.every((token, index) => {
        const actual = tokens[i + index] || "";
        const fuzzyLimit = token.length >= 8 && actual.length >= 8 ? 2 : 1;
        return actual === token || (token.length >= 5 && actual.length >= 5 && editDistance(actual, token) <= fuzzyLimit);
      });
      if (matches) i += target.length;
      else kept.push(tokens[i++]);
    }
    return kept.join(" ");
  }

  function commonValue(items, key) {
    const values = [...new Set(items.map(item => String(item[key] || "").trim()).filter(Boolean))];
    return values.length === 1 ? values[0] : "";
  }

  function resolveSearchRoute(rawQuery) {
    const original = String(rawQuery || "").trim();
    const normalized = normalizeSearchText(original);
    const categories = [...new Set(products.map(product => String(product.category || "").trim()).filter(Boolean))];
    const parentCategories = [...new Set(products.map(product => String(product.parent_category || "General").trim()).filter(Boolean))];
    const brands = [...new Set(products.map(product => String(product.brand || "").trim()).filter(Boolean))];
    let parentCategory = findEntityInQuery(normalized, parentCategories, categoryLabel);
    let category = findEntityInQuery(normalized, categories, categoryLabel);
    let brand = findEntityInQuery(normalized, brands);
    let residual = normalized;
    if (parentCategory) residual = removePhraseFromQuery(residual, categoryLabel(parentCategory));
    if (category) residual = removePhraseFromQuery(residual, categoryLabel(category));
    if (brand) residual = removePhraseFromQuery(residual, brand);

    const queryTokens = residual.split(" ").filter(Boolean);
    const matching = products.filter(product => {
      const haystack = productSearchIndex.get(product) || "";
      const brandMatches = !brand || normalizeSearchText(product.brand) === normalizeSearchText(brand);
      const categoryMatches = !category || normalizeCategory(product.category) === normalizeCategory(category);
      const parentMatches = !parentCategory || normalizeCategory(product.parent_category || "General") === normalizeCategory(parentCategory);
      return queryTokens.length > 0 && queryTokens.every(token => haystack.includes(token)) && brandMatches && categoryMatches && parentMatches;
    });
    if (matching.length && residual) {
      if (!brand) brand = commonValue(matching, "brand");
      if (!category) category = commonValue(matching, "category");
      if (!parentCategory) parentCategory = commonValue(matching, "parent_category");
      if (brand) residual = removePhraseFromQuery(residual, brand);
      if (category) residual = removePhraseFromQuery(residual, categoryLabel(category));
      if (parentCategory) residual = removePhraseFromQuery(residual, categoryLabel(parentCategory));
    }

    const params = new URLSearchParams();
    if (residual) params.set("q", residual);
    if (brand) params.set("brand", brand);
    if (parentCategory) params.set("parent_category", parentCategory);
    if (category) params.set("category", category);
    if (activePromotionOnly) params.set("promo", "1");
    if (!params.toString() && original) params.set("q", original);
    return `search.html${params.toString() ? `?${params.toString()}` : ""}`;
  }

  function navigateToSearch(query = elements.search?.value || "", selected = null) {
    if (!String(query || "").trim() && !selected) {
      showToast("Escribí un producto, marca o categoría para buscar.");
      elements.search?.focus();
      return;
    }
    let destination;
    if (selected?.type === "parentCategory") {
      const params = new URLSearchParams({ category: selected.value });
      if (activePromotionOnly) params.set("promo", "1");
      destination = `category.html?${params.toString()}`;
    } else if (selected?.type === "subcategory") {
      const product = products.find(item => normalizeCategory(item.category) === normalizeCategory(selected.value));
      const params = new URLSearchParams({ category: product?.parent_category || "General", subcategory: selected.value });
      if (activePromotionOnly) params.set("promo", "1");
      destination = `category.html?${params.toString()}`;
    } else if (selected?.type === "category") {
      const params = new URLSearchParams({ category: selected.value });
      if (activePromotionOnly) params.set("promo", "1");
      destination = `search.html?${params.toString()}`;
    } else if (selected?.type === "brand") {
      const params = new URLSearchParams({ brand: selected.value });
      if (activePromotionOnly) params.set("promo", "1");
      destination = `search.html?${params.toString()}`;
    } else if (selected?.type === "product") {
      let productTerms = String(selected.product.title || "");
      if (selected.product.brand) productTerms = removePhraseFromQuery(productTerms, selected.product.brand);
      if (selected.product.category) productTerms = removePhraseFromQuery(productTerms, categoryLabel(selected.product.category));
      const params = new URLSearchParams();
      if (productTerms) params.set("q", productTerms);
      if (selected.product.brand) params.set("brand", selected.product.brand);
      if (selected.product.category) params.set("category", selected.product.category);
      if (activePromotionOnly) params.set("promo", "1");
      destination = `search.html?${params.toString()}`;
    } else {
      destination = resolveSearchRoute(query);
    }
    // Resolve relative to the current page so GitHub Pages project paths (/repo/) work.
    const target = new URL(destination, document.baseURI);
    window.location.assign(target.href);
  }

  function renderSearchSuggestions(rawQuery) {
    const panel = elements.searchSuggestions;
    if (!panel || !products.length) return;
    const query = normalizeSearchText(rawQuery);
    panel.replaceChildren();
    if (!query) { panel.hidden = true; return; }
    const parentCategories = [...new Set(products.map(product => String(product.parent_category || "General").trim()).filter(Boolean))]
      .filter(category => normalizeSearchText(categoryLabel(category)).includes(query) || query.includes(normalizeSearchText(categoryLabel(category))))
      .slice(0, 3);
    const categories = [...new Set(products.map(product => String(product.category || "").trim()).filter(Boolean))]
      .filter(category => normalizeSearchText(categoryLabel(category)).includes(query) || query.includes(normalizeSearchText(categoryLabel(category))))
      .slice(0, 3);
    const brands = [...new Set(products.map(product => String(product.brand || "").trim()).filter(Boolean))]
      .filter(brand => normalizeSearchText(brand).includes(query) || query.includes(normalizeSearchText(brand)))
      .slice(0, 3);
    const productMatches = products.filter(product => matchesAllSearchTerms(productSearchIndex.get(product) || "", query)).slice(0, 5);
    const appendGroup = (heading, items, type, label) => {
      if (!items.length) return;
      panel.appendChild(textElement("div", "search-suggestion-heading", heading));
      items.forEach(item => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "search-suggestion-option";
        button.setAttribute("role", "option");
        button.dataset.suggestionType = type;
        button.dataset.suggestionValue = type === "product" ? item.slug : item;
        const primary = textElement("span", "search-suggestion-primary", label(item));
        const secondary = textElement("small", "search-suggestion-secondary", type === "product" ? `${item.brand || "Bytech"}${item.category ? ` · ${categoryLabel(item.category)}` : ""}` : (type === "brand" ? "Ver todos los productos de esta marca" : "Explorar categoría"));
        button.append(primary, secondary);
        panel.appendChild(button);
      });
    };
    appendGroup("CATEGORÍAS PRINCIPALES", parentCategories, "parentCategory", categoryLabel);
    appendGroup("SUBCATEGORÍAS", categories, "subcategory", categoryLabel);
    appendGroup("MARCAS", brands, "brand", value => value);
    appendGroup("PRODUCTOS", productMatches, "product", product => product.title);
    if (!panel.childElementCount) {
      panel.appendChild(textElement("p", "search-suggestion-empty", "Presioná Enter para buscar en todo el catálogo."));
    }
    panel.hidden = false;
  }

  function setCategoryMenuOpen(open) {
    const wrapper = $("categoryNavDropdown");
    const toggle = elements.categoryMenuToggle;
    const panel = elements.categoryMenuPanel;
    if (!wrapper || !toggle || !panel) return;
    wrapper.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", String(open));
    panel.hidden = !open;
  }

  function getVisibleProducts() {
    const query = normalizeSearchText(elements.search?.value || "");
    const brand = elements.brand?.value || "all";
    const category = elements.category?.value || "all";
    const visible = products.filter(product => {
      const haystack = productSearchIndex.get(product) || "";
      const brandMatches = (isCategoryPage || isSearchPage)
        ? (activeBrands.size === 0 || activeBrands.has(String(product.brand || "").trim()))
        : (brand === "all" || product.brand === brand);
      const categoryMatches = isCategoryPage
        ? normalizeCategory(product.parent_category || "General") === normalizeCategory(activeParentCategory || "General")
          && (!activeSubcategory || normalizeCategory(product.category) === normalizeCategory(activeSubcategory))
          && (!activeSubcategories.size || activeSubcategories.has(String(product.category || "").trim()))
        : (category === "all" || normalizeCategory(product.category) === normalizeCategory(category))
          && (!isSearchPage || !activeSearchParentCategory || normalizeCategory(product.parent_category || "General") === normalizeCategory(activeSearchParentCategory));
      const promotionMatches = !activePromotionOnly || pricingFor(product).hasDiscount;
      return (!query || matchesAllSearchTerms(haystack, query)) && brandMatches && categoryMatches && promotionMatches;
    });
    switch (elements.sort.value) {
      case "recent": visible.sort((a, b) => (Date.parse(b.created_at || "") || 0) - (Date.parse(a.created_at || "") || 0)); break;
      case "price-asc": visible.sort((a, b) => currentPrice(a) - currentPrice(b)); break;
      case "price-desc": visible.sort((a, b) => currentPrice(b) - currentPrice(a)); break;
      case "name": visible.sort((a, b) => String(a.title).localeCompare(String(b.title), "es")); break;
      default: visible.sort((a, b) => String(a.title).localeCompare(String(b.title), "es"));
    }
    return visible;
  }
  function renderProducts() {
    updatePromotionFilterCount();
    const visible = getVisibleProducts();
    const shown = Math.min(visible.length, visibleLimit);
    elements.grid.replaceChildren();
    elements.grid.classList.toggle("list-view", productViewMode === "list");
    elements.count.textContent = `${visible.length} ${visible.length === 1 ? "producto" : "productos"}`;
    const hasFilters = Boolean(elements.search?.value.trim()) || (elements.brand && elements.brand.value !== "all")
      || (!isCategoryPage && elements.category && elements.category.value !== "all") || elements.sort.value !== "featured"
      || activeBrands.size > 0 || activeSubcategories.size > 0 || activePromotionOnly;
    if (elements.clearFilters) elements.clearFilters.disabled = !hasFilters;
    if (!visible.length) {
      const categoryExists = isCategoryPage
        ? products.some(product => normalizeCategory(product.parent_category || "General") === normalizeCategory(activeParentCategory || "General"))
        : (!(isSearchPage && activeCategory) || products.some(product => normalizeCategory(product.category) === normalizeCategory(activeCategory)));
      const emptyMessage = !products.length ? "No hay productos publicados todavía."
        : ((isCategoryPage || isSearchPage) && activeCategory && !categoryExists ? "Esta categoría no existe o ya no tiene productos publicados." : "No encontramos productos con esos filtros. Probá con otra palabra o quitá algún filtro.");
      elements.grid.appendChild(textElement("div", "empty-state", emptyMessage));
      if (elements.pagination) elements.pagination.hidden = true;
      return;
    }
    visible.slice(0, shown).forEach(product => elements.grid.appendChild(createProductCard(product)));
    if (elements.pagination && elements.shownCount && elements.loadMore) {
      const hasMore = shown < visible.length;
      elements.pagination.hidden = !hasMore;
      elements.shownCount.textContent = `Mostrando ${shown} de ${visible.length} ${visible.length === 1 ? "producto" : "productos"}`;
      if (hasMore) {
        const remaining = Math.min(PRODUCTS_PER_PAGE, visible.length - shown);
        elements.loadMore.innerHTML = `Mostrar ${remaining} más <span aria-hidden="true">↓</span>`;
      }
    }
  }

  function setProductView(mode) {
    productViewMode = mode === "list" ? "list" : "grid";
    safeStorageSet(PRODUCT_VIEW_KEY, productViewMode);
    elements.grid.classList.toggle("list-view", productViewMode === "list");
    [[elements.viewGrid, "grid"], [elements.viewList, "list"]].forEach(([button, buttonMode]) => {
      if (!button) return;
      const active = productViewMode === buttonMode;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }
  function productImages(product) {
    const saved = Array.isArray(product.images)
      ? product.images.filter(url => typeof url === "string" && url.trim())
      : [];
    const urls = saved.length ? saved : (product.image ? [product.image] : []);
    return [...new Set(urls.map(imagePath).filter(Boolean))];
  }

  function createProductCard(product) {
    const card = document.createElement("article");
    card.className = "product-card";
    card.tabIndex = 0;
    card.setAttribute("role", "link");
    card.setAttribute("aria-label", `Ver detalle de ${product.title || "producto"}`);
    const detailUrl = `producto.html?slug=${encodeURIComponent(product.slug || "")}`;
    card.addEventListener("click", event => {
      if (event.target.closest("button, a")) return;
      window.location.href = detailUrl;
    });
    card.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        if (event.target === card) {
          event.preventDefault();
          window.location.href = detailUrl;
        }
      }
    });
    const imageWrap = document.createElement("div");
    imageWrap.className = "product-image-wrap";
    if (product.badge) imageWrap.appendChild(textElement("span", "product-badge", product.badge));

    const gallery = productImages(product);
    if (gallery.length) {
      const img = document.createElement("img");
      img.className = "product-image";
      img.alt = product.title || "Producto Bytech";
      img.loading = "lazy";
      img.decoding = "async";
      img.fetchPriority = "low";
      let galleryIndex = 0;
      let counter = null;
      const showImage = () => {
        img.src = gallery[galleryIndex];
        img.alt = `${product.title || "Producto Bytech"} - imagen ${galleryIndex + 1} de ${gallery.length}`;
        if (counter) counter.textContent = `${galleryIndex + 1} / ${gallery.length}`;
      };
      img.onerror = () => {
        img.remove();
        imageWrap.querySelectorAll(".product-gallery-arrow,.product-gallery-count").forEach(node => node.remove());
        imageWrap.appendChild(textElement("div", "image-placeholder", "B."));
      };
      imageWrap.appendChild(img);

      if (gallery.length > 1) {
        const prev = textElement("button", "product-gallery-arrow prev", "‹");
        prev.type = "button";
        prev.setAttribute("aria-label", "Ver imagen anterior");
        prev.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          galleryIndex = (galleryIndex - 1 + gallery.length) % gallery.length;
          showImage();
        });
        const next = textElement("button", "product-gallery-arrow next", "›");
        next.type = "button";
        next.setAttribute("aria-label", "Ver imagen siguiente");
        next.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          galleryIndex = (galleryIndex + 1) % gallery.length;
          showImage();
        });
        counter = textElement("span", "product-gallery-count", `1 / ${gallery.length}`);
        imageWrap.append(prev, next, counter);
      }
      showImage();
    } else {
      imageWrap.appendChild(textElement("div", "image-placeholder", "B."));
    }

    const info = document.createElement("div");
    info.className = "product-info";
    info.appendChild(textElement("p", "product-brand", product.brand || categoryLabel(product.category || "Bytech")));
    info.appendChild(textElement("h3", "product-title", product.title || "Producto"));
    info.appendChild(textElement("p", "product-subtitle", product.subtitle || ""));
    const priceRow = document.createElement("div");
    priceRow.className = "product-price-row";
    const pricing = pricingFor(product);
    if (pricing.hasDiscount) {
      priceRow.appendChild(textElement("del", "product-price-normal", currency.format(pricing.normal)));
      priceRow.appendChild(textElement("strong", "product-price product-price-sale", currency.format(pricing.current)));
      priceRow.appendChild(textElement("span", "discount-pill", `${pricing.percentage}% OFF`));
    } else {
      priceRow.appendChild(textElement("strong", "product-price", currency.format(pricing.normal)));
    }
    const stock = Number(product.stock) || 0;
    priceRow.appendChild(textElement("span", `stock-label${stock <= 0 ? " out" : ""}`, stock > 0 ? `${stock} disponibles` : "Agotado"));
    info.appendChild(priceRow);
    const addButton = textElement("button", "add-button", stock > 0 ? "AGREGAR AL CARRITO +" : "AGOTADO");
    addButton.type = "button";
    addButton.disabled = stock <= 0;
    addButton.addEventListener("click", event => {
      event.stopPropagation();
      addToCart(product);
    });
    info.appendChild(addButton);
    const detailLink = textElement("a", "product-detail-link", "Ver detalles ↗");
    detailLink.href = detailUrl;
    info.appendChild(detailLink);
    card.append(imageWrap, info);
    return card;
  }

  function addToCart(product) {
    const available = Number(product.stock) || 0;
    if (available <= 0) return showToast("Este producto está agotado.");
    const existing = cart.find(item => item.slug === product.slug);
    const currentQty = existing ? Number(existing.qty) : 0;
    if (currentQty >= available) return showToast("No hay más unidades disponibles en el inventario.");
    if (existing) {
      existing.qty += 1;
      existing.price = currentPrice(product);
      existing.name = product.title;
      existing.image = product.image || "";
      existing.stock = available;
    } else {
      cart.push({ slug: product.slug, name: product.title, price: currentPrice(product), image: product.image || "", qty: 1, stock: available });
    }
    saveCart();
    renderCart();
    openCart();
    showToast("Producto agregado al carrito.");
  }
  function renderCart() {
    elements.cartItems.replaceChildren();
    let subtotal = 0;
    let quantityTotal = 0;
    cart.forEach((item, index) => {
      const quantity = Math.max(1, Number(item.qty) || 1);
      const price = Math.max(0, Number(item.price) || 0);
      subtotal += price * quantity;
      quantityTotal += quantity;
      const row = document.createElement("div");
      row.className = "cart-item";
      const imageContainer = document.createElement("div");
      imageContainer.className = "cart-item-image";
      const src = imagePath(item.image);
      if (src) {
        const img = document.createElement("img");
        img.src = src; img.alt = item.name || "Producto"; img.loading = "lazy";
        img.onerror = () => { img.remove(); imageContainer.textContent = "B."; };
        imageContainer.appendChild(img);
      } else imageContainer.textContent = "B.";
      const content = document.createElement("div");
      content.appendChild(textElement("h4", "", item.name || "Producto"));
      content.appendChild(textElement("div", "cart-item-price", `${currency.format(price)} c/u`));
      const bottom = document.createElement("div"); bottom.className = "cart-item-bottom";
      const controls = document.createElement("div"); controls.className = "qty-controls";
      const dec = textElement("button", "", "−"); dec.type = "button"; dec.setAttribute("aria-label", "Disminuir cantidad");
      dec.addEventListener("click", () => changeQuantity(index, -1));
      const count = textElement("strong", "", String(quantity));
      const inc = textElement("button", "", "+"); inc.type = "button"; inc.setAttribute("aria-label", "Aumentar cantidad");
      inc.disabled = quantity >= Number(item.stock || 999999);
      inc.addEventListener("click", () => changeQuantity(index, 1));
      controls.append(dec, count, inc);
      const remove = textElement("button", "remove-item", "Eliminar"); remove.type = "button";
      remove.addEventListener("click", () => removeCartItem(index));
      bottom.append(controls, remove);
      content.appendChild(bottom);
      row.append(imageContainer, content);
      elements.cartItems.appendChild(row);
    });
    elements.cartCount.textContent = String(quantityTotal);
    elements.headerCartCount.textContent = String(quantityTotal);
    elements.cartHeaderCount.textContent = `(${quantityTotal})`;
    elements.subtotal.textContent = currency.format(subtotal);
    elements.total.textContent = currency.format(subtotal);
    const empty = cart.length === 0;
    elements.cartEmpty.classList.toggle("visible", empty);
    elements.cartCheckout.classList.toggle("hidden", empty);
    elements.cartItems.classList.toggle("hidden", empty);
  }
  function changeQuantity(index, change) {
    const item = cart[index]; if (!item) return;
    const next = Number(item.qty) + change;
    if (next <= 0) cart.splice(index, 1);
    else if (change > 0 && next > Number(item.stock || 999999)) return showToast("No hay más unidades disponibles.");
    else item.qty = next;
    saveCart(); renderCart();
  }
  function removeCartItem(index) { cart.splice(index, 1); saveCart(); renderCart(); showToast("Producto eliminado."); }
  function clearCart() { cart = []; saveCart(); renderCart(); showToast("Carrito vaciado."); }
  function saveBuyerInfo() {
    safeStorageSet(BUYER_KEYS.name, elements.buyerName.value);
    safeStorageSet(BUYER_KEYS.phone, elements.buyerPhone.value);
    safeStorageSet(BUYER_KEYS.address, elements.buyerAddress.value);
  }
  function loadBuyerInfo() {
    elements.buyerName.value = safeStorageGet(BUYER_KEYS.name) || "";
    elements.buyerPhone.value = safeStorageGet(BUYER_KEYS.phone) || "";
    elements.buyerAddress.value = safeStorageGet(BUYER_KEYS.address) || "";
  }
  function buildOrderText() {
    const lines = [
      `Hola ${config.STORE_NAME || "Bytech"}, quiero realizar este pedido:`, "",
      `Nombre: ${elements.buyerName.value.trim()}`,
      `Teléfono: ${elements.buyerPhone.value.trim()}`,
      `Dirección: ${elements.buyerAddress.value.trim()}`, "", "Productos:"
    ];
    let total = 0;
    cart.forEach(item => {
      const lineTotal = Number(item.price) * Number(item.qty);
      total += lineTotal;
      lines.push(`- ${item.name} x${item.qty} — ${currency.format(lineTotal)}`);
    });
    lines.push("", `Total estimado: ${currency.format(total)}`, "", "Quedo pendiente de confirmar disponibilidad, entrega y forma de pago.");
    return lines.join("\n");
  }
  function sendWhatsAppOrder() {
    if (!cart.length) return showToast("Tu carrito está vacío.");
    const buyer = [elements.buyerName.value.trim(), elements.buyerPhone.value.trim(), elements.buyerAddress.value.trim()];
    const missing = ["nombre", "teléfono", "dirección"].filter((label, index) => !buyer[index]);
    if (missing.length) return showToast(`Completá: ${missing.join(", ")}.`);
    const number = String(config.WHATSAPP_NUMBER || "50660399665").replace(/\D/g, "");
    let url = `https://wa.me/${number}`;
    try {
      const configured = String(socialConfig.whatsapp || "").trim();
      if (configured) url = configured;
      const target = new URL(url);
      target.searchParams.set("text", buildOrderText());
      url = target.toString();
    } catch {
      url = `https://wa.me/${number}?text=${encodeURIComponent(buildOrderText())}`;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  $("cartFab").addEventListener("click", openCart);
  $("headerCartBtn").addEventListener("click", openCart);
  $("closeCartBtn").addEventListener("click", closeCart);
  $("cartBackdrop").addEventListener("click", closeCart);
  $("continueShoppingBtn").addEventListener("click", closeCart);
  $("clearCartBtn").addEventListener("click", clearCart);
  $("whatsappCheckoutBtn").addEventListener("click", sendWhatsAppOrder);
  [elements.buyerName, elements.buyerPhone, elements.buyerAddress].forEach(input => input.addEventListener("input", saveBuyerInfo));
  elements.search?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      visibleLimit = PRODUCTS_PER_PAGE;
      renderProducts();
      renderSearchSuggestions(elements.search.value);
      if (isSearchPage) updateSearchPageHeading();
      if (isSearchPage) renderCategoryBrandFilters();
    }, 160);
  });
  elements.searchForm?.addEventListener("submit", event => {
    event.preventDefault();
    navigateToSearch();
  });
  elements.searchSuggestions?.addEventListener("click", event => {
    const option = event.target.closest("[data-suggestion-type]");
    if (!option) return;
    const type = option.dataset.suggestionType;
    if (type === "product") {
      const product = products.find(item => item.slug === option.dataset.suggestionValue);
      if (product) navigateToSearch(product.title, { type: "product", product });
    } else {
      navigateToSearch(elements.search.value, { type, value: option.dataset.suggestionValue });
    }
  });
  document.addEventListener("click", event => {
    if (!event.target.closest("#searchForm")) {
      if (elements.searchSuggestions) elements.searchSuggestions.hidden = true;
    }
  });
  [elements.brand, elements.category, elements.sort].forEach(input => {
    input?.addEventListener("change", () => {
      if (isSearchPage && input === elements.category) {
        activeCategory = elements.category.value === "all" ? "" : elements.category.value;
        activeBrands.clear();
        renderCategoryBrandFilters();
        updateSearchPageHeading();
      }
      visibleLimit = PRODUCTS_PER_PAGE;
      renderProducts();
    });
  });
  elements.clearFilters?.addEventListener("click", () => {
    if (elements.search) elements.search.value = "";
    if (elements.brand) elements.brand.value = "all";
    if (!isCategoryPage && elements.category) elements.category.value = "all";
    if (elements.sort) elements.sort.value = "featured";
    activeBrands.clear();
    activeSubcategories.clear();
    activeSearchBrand = "";
    activePromotionOnly = false;
    if (elements.promotionFilter) elements.promotionFilter.checked = false;
    if (isSearchPage) {
      activeCategory = "";
      activeSearchParentCategory = "";
      const url = new URL(window.location.href);
      ["q", "brand", "category", "parent_category", "promo"].forEach(key => url.searchParams.delete(key));
      window.history.replaceState({}, "", url.href);
    } else if (isCategoryPage) {
      const url = new URL(window.location.href);
      url.searchParams.delete("promo");
      window.history.replaceState({}, "", url.href);
    }
    if (elements.searchSuggestions) elements.searchSuggestions.hidden = true;
    if (isCategoryPage || isSearchPage) renderCategoryBrandFilters();
    if (isCategoryPage) renderCategorySubcategoryFilters();
    if (isSearchPage) updateSearchPageHeading();
    visibleLimit = PRODUCTS_PER_PAGE;
    renderProducts();
  });
  elements.loadMore?.addEventListener("click", () => {
    visibleLimit += PRODUCTS_PER_PAGE;
    renderProducts();
  });
  elements.promotionFilter?.addEventListener("change", () => {
    activePromotionOnly = elements.promotionFilter.checked;
    visibleLimit = PRODUCTS_PER_PAGE;
    if (isSearchPage) updateSearchPageHeading();
    renderProducts();
    // Keep the selected filter shareable and persistent on refresh.
    if (isSearchPage || isCategoryPage) {
      const url = new URL(window.location.href);
      if (activePromotionOnly) url.searchParams.set("promo", "1");
      else url.searchParams.delete("promo");
      window.history.replaceState({}, "", url.href);
    }
  });
  elements.clearBrandFilters?.addEventListener("click", () => {
    activeBrands.clear();
    activeSearchBrand = "";
    renderCategoryBrandFilters();
    if (isSearchPage) updateSearchPageHeading();
    visibleLimit = PRODUCTS_PER_PAGE;
    renderProducts();
  });
  elements.clearSubcategoryFilters?.addEventListener("click", () => {
    activeSubcategories.clear();
    renderCategorySubcategoryFilters();
    renderCategoryBrandFilters();
    if (elements.clearSubcategoryFilters) elements.clearSubcategoryFilters.disabled = true;
    visibleLimit = PRODUCTS_PER_PAGE;
    renderProducts();
  });
  elements.categoryMenuToggle?.addEventListener("click", () => {
    const open = elements.categoryMenuToggle.getAttribute("aria-expanded") !== "true";
    setCategoryMenuOpen(open);
  });
  elements.categoryMenuPanel?.addEventListener("click", event => {
    if (event.target.closest("a")) setCategoryMenuOpen(false);
  });
  document.addEventListener("click", event => {
    if (!event.target.closest("#categoryNavDropdown")) setCategoryMenuOpen(false);
  });
  elements.viewGrid?.addEventListener("click", () => setProductView("grid"));
  elements.viewList?.addEventListener("click", () => setProductView("list"));
  setProductView(productViewMode);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") { closeCart(); setCategoryMenuOpen(false); if (elements.searchSuggestions) elements.searchSuggestions.hidden = true; }
  });
  window.addEventListener("storage", event => { if (event.key === CART_KEY) { cart = loadCart(); renderCart(); } });
  $("currentYear").textContent = String(new Date().getFullYear());
  if ($("aboutWhatsapp")) $("aboutWhatsapp").href = `https://wa.me/${String(config.WHATSAPP_NUMBER || "50660399665").replace(/\D/g, "")}`;
  loadBuyerInfo();
  renderCart();
  loadProducts();
})();
