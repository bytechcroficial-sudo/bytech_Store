(() => {
  "use strict";

  const currency = new Intl.NumberFormat("es-CR", { style: "currency", currency: "CRC", maximumFractionDigits: 0 });
  const config = window.BYTECH_CONFIG || {};
  const DEFAULT_SOCIALS = {
    facebook: "https://www.facebook.com/share/1Cvpdcpwd8/",
    instagram: "https://www.instagram.com/bytech.cr?jplx=MTRweW5mdjZtcWw5aA==",
    tiktok: "https://www.tiktok.com/@bytech.cr?_r=1&_t=ZS-9BvOwPxh1ko",
    whatsapp: "https://wa.me/50660399665",
    youtube: ""
  };
  const CART_KEY = "bytech_cart_v2";
  const BUYER_KEYS = { name: "bytech_buyer_name", phone: "bytech_buyer_phone", address: "bytech_buyer_address" };
  const $ = id => document.getElementById(id);
  let currentProduct = null;
  let socialLinks = { ...DEFAULT_SOCIALS };
  let toastTimer;

  function text(id, value) { const node = $(id); if (node) node.textContent = value ?? ""; }
  function safeStorageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function safeStorageSet(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
  function readCart() {
    try {
      const value = JSON.parse(safeStorageGet(CART_KEY) || "[]");
      return Array.isArray(value) ? value.filter(item => item && item.slug && Number(item.qty) > 0) : [];
    } catch { return []; }
  }
  function writeCart(cart) {
    if (!safeStorageSet(CART_KEY, JSON.stringify(cart))) return false;
    window.dispatchEvent(new CustomEvent("bytech:cart-updated", { detail: { cart } }));
    return true;
  }
  function cartQuantity(cart = readCart()) { return cart.reduce((total, item) => total + Math.max(0, Number(item.qty) || 0), 0); }
  function updateCartCount() {
    const count = cartQuantity();
    text("detailCartCount", String(count));
    text("detailCartCountText", `(${count})`);
    text("detailCartHeaderCount", `(${count})`);
  }
  function showToast(message) {
    const toast = $("detailToast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2300);
  }
  function setCartOpen(open) {
    const panel = $("detailCartPanel");
    const backdrop = $("detailCartBackdrop");
    if (!panel || !backdrop) return;
    panel.classList.toggle("open", open);
    backdrop.classList.toggle("open", open);
    document.body.classList.toggle("cart-open", open);
    panel.setAttribute("aria-hidden", String(!open));
    $("detailHeaderCartBtn")?.setAttribute("aria-expanded", String(open));
    if (open) renderCartDrawer();
  }
  function stopCartNavigation(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    }
    setCartOpen(true);
  }
  function openCart() { setCartOpen(true); }
  function closeCart() { setCartOpen(false); }
  function normalizedImages(product) {
    const images = Array.isArray(product?.images) ? product.images.filter(url => typeof url === "string" && url.trim()) : [];
    if (images.length) return [...new Set(images)];
    return product?.image ? [product.image] : [];
  }
  function imageList(product) { return normalizedImages(product); }
  function pricing(product) {
    const normal = Number(product.normal_price ?? product.price) || 0;
    const discount = product.discount_price === null || product.discount_price === undefined || product.discount_price === "" ? null : Number(product.discount_price);
    const hasDiscount = discount !== null && Number.isFinite(discount) && discount >= 0 && discount < normal;
    const current = hasDiscount ? discount : normal;
    const percentage = hasDiscount ? Math.round((normal - current) / normal * 100) : 0;
    return { normal, current, hasDiscount, percentage };
  }
  function activeProductForPurchase() {
    return currentProduct;
  }
  function showPrice(product) {
    const values = pricing(product);
    const wrapper = $("detailPrice");
    wrapper.replaceChildren();
    if (values.hasDiscount) {
      const before = document.createElement("del"); before.className = "detail-price-normal"; before.textContent = currency.format(values.normal);
      const after = document.createElement("strong"); after.className = "detail-price-current sale"; after.textContent = currency.format(values.current);
      const badge = document.createElement("span"); badge.className = "discount-pill detail-discount-pill"; badge.textContent = `${values.percentage}% de descuento`;
      wrapper.append(before, after, badge);
    } else {
      const current = document.createElement("strong"); current.className = "detail-price-current"; current.textContent = currency.format(values.normal); wrapper.append(current);
    }
  }
  function setGallery(images, title) {
    const main = $("detailMainImage");
    const thumbnails = $("detailThumbnails");
    const wrap = main.parentElement;
    const placeholder = wrap.querySelector(".detail-no-image");
    if (placeholder) placeholder.remove();
    thumbnails.replaceChildren();
    if (!images.length) {
      main.classList.add("hidden");
      const noImage = document.createElement("div"); noImage.className = "detail-no-image"; noImage.textContent = "BYTECH"; wrap.appendChild(noImage);
      return;
    }
    main.classList.remove("hidden");
    main.onerror = () => {
      main.classList.add("hidden"); thumbnails.replaceChildren();
      const noImage = document.createElement("div"); noImage.className = "detail-no-image"; noImage.textContent = "Imagen no disponible"; wrap.appendChild(noImage);
    };
    main.src = images[0]; main.alt = `${title} - imagen 1`;
    images.forEach((url, index) => {
      const button = document.createElement("button"); button.type = "button"; button.className = `detail-thumbnail${index === 0 ? " active" : ""}`;
      button.setAttribute("aria-label", `Ver imagen ${index + 1} de ${images.length}`);
      const img = document.createElement("img"); img.src = url; img.alt = ""; img.loading = "lazy"; img.onerror = () => button.remove();
      button.appendChild(img);
      button.addEventListener("click", () => {
        main.src = url; main.alt = `${title} - imagen ${index + 1}`;
        thumbnails.querySelectorAll(".detail-thumbnail").forEach(node => node.classList.remove("active")); button.classList.add("active");
      });
      thumbnails.appendChild(button);
    });
  }
  function updateWhatsappLink() {
    const item = activeProductForPurchase();
    if (!item) return;
    const number = String(config.WHATSAPP_NUMBER || "50660399665").replace(/\D/g, "");
    const price = pricing(item);
    const message = `${String(item.whatsapp_text || `Hola, quiero consultar por ${item.title}`).trim()} (ID ${item.slug}). Precio: ${currency.format(price.current)}.`;
    let whatsappUrl = `https://wa.me/${number}`;
    try {
      if (socialLinks.whatsapp) whatsappUrl = socialLinks.whatsapp;
      const wa = new URL(whatsappUrl); wa.searchParams.set("text", message); whatsappUrl = wa.toString();
    } catch { /* Usa el número de respaldo. */ }
    $("detailWhatsapp").href = whatsappUrl;
  }
  function addCurrentProductToCart() {
    const product = activeProductForPurchase();
    if (!product) return;
    const stock = Math.max(0, Number(product.stock) || 0);
    if (stock <= 0) { text("detailCartFeedback", "Este producto está agotado."); return; }
    const cart = readCart();
    const existing = cart.find(item => item.slug === product.slug);
    if (existing && Number(existing.qty) >= stock) { text("detailCartFeedback", "No hay más unidades disponibles en el inventario."); return; }
    const price = pricing(product).current;
    const image = imageList(product)[0] || product.image || "";
    const itemName = product.title;
    if (existing) {
      existing.qty = (Number(existing.qty) || 0) + 1;
      existing.name = itemName;
      existing.price = price;
      existing.image = image;
      existing.stock = stock;
    } else {
      cart.push({ slug: product.slug, name: itemName, price, image, qty: 1, stock });
    }
    if (!writeCart(cart)) { text("detailCartFeedback", "No se pudo guardar el carrito. Revisá el almacenamiento del navegador."); return; }
    updateCartCount(); renderCartDrawer();
    text("detailCartFeedback", "¡Producto agregado al carrito!");
    const button = $("detailAddToCart");
    button.textContent = "✓ Agregado al carrito";
    window.setTimeout(() => { button.textContent = button.dataset.originalLabel || "＋ Agregar al carrito"; }, 1300);
  }
  function renderCartDrawer() {
    const cart = readCart();
    const itemsContainer = $("detailCartItems");
    itemsContainer.replaceChildren();
    let subtotal = 0;
    cart.forEach((item, index) => {
      const qty = Math.max(1, Number(item.qty) || 1);
      const price = Math.max(0, Number(item.price) || 0);
      subtotal += qty * price;
      const row = document.createElement("div"); row.className = "cart-item";
      const imageWrap = document.createElement("div"); imageWrap.className = "cart-item-image";
      if (item.image) { const img = document.createElement("img"); img.src = item.image; img.alt = item.name || "Producto"; img.loading = "lazy"; img.onerror = () => { img.remove(); imageWrap.textContent = "B."; }; imageWrap.appendChild(img); }
      else imageWrap.textContent = "B.";
      const content = document.createElement("div");
      const heading = document.createElement("h4"); heading.textContent = item.name || "Producto";
      const unitPrice = document.createElement("div"); unitPrice.className = "cart-item-price"; unitPrice.textContent = `${currency.format(price)} c/u`;
      const bottom = document.createElement("div"); bottom.className = "cart-item-bottom";
      const controls = document.createElement("div"); controls.className = "qty-controls";
      const decrease = document.createElement("button"); decrease.type = "button"; decrease.textContent = "−"; decrease.setAttribute("aria-label", "Disminuir cantidad"); decrease.addEventListener("click", () => changeCartQuantity(index, -1));
      const count = document.createElement("strong"); count.textContent = String(qty);
      const increase = document.createElement("button"); increase.type = "button"; increase.textContent = "+"; increase.disabled = qty >= Number(item.stock || 999999); increase.setAttribute("aria-label", "Aumentar cantidad"); increase.addEventListener("click", () => changeCartQuantity(index, 1));
      controls.append(decrease, count, increase);
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "remove-item"; remove.textContent = "Eliminar"; remove.addEventListener("click", () => removeCartItem(index));
      bottom.append(controls, remove); content.append(heading, unitPrice, bottom); row.append(imageWrap, content); itemsContainer.appendChild(row);
    });
    const totalQuantity = cartQuantity(cart);
    text("detailCartCount", String(totalQuantity)); text("detailCartCountText", `(${totalQuantity})`); text("detailCartHeaderCount", `(${totalQuantity})`);
    text("detailCartSubtotal", currency.format(subtotal)); text("detailCartTotal", currency.format(subtotal));
    const empty = cart.length === 0;
    $("detailCartEmpty").classList.toggle("visible", empty);
    $("detailCartCheckout").classList.toggle("hidden", empty);
    itemsContainer.classList.toggle("hidden", empty);
  }
  function changeCartQuantity(index, change) {
    const cart = readCart(); const item = cart[index]; if (!item) return;
    const next = Number(item.qty) + change;
    if (next <= 0) cart.splice(index, 1);
    else if (change > 0 && next > Number(item.stock || 999999)) { showToast("No hay más unidades disponibles."); return; }
    else item.qty = next;
    writeCart(cart); renderCartDrawer(); updateCartCount();
  }
  function removeCartItem(index) { const cart = readCart(); cart.splice(index, 1); writeCart(cart); renderCartDrawer(); updateCartCount(); showToast("Producto eliminado."); }
  function clearCart() { writeCart([]); renderCartDrawer(); updateCartCount(); showToast("Carrito vaciado."); }
  function loadBuyerInfo() {
    $("detailBuyerName").value = safeStorageGet(BUYER_KEYS.name) || "";
    $("detailBuyerPhone").value = safeStorageGet(BUYER_KEYS.phone) || "";
    $("detailBuyerAddress").value = safeStorageGet(BUYER_KEYS.address) || "";
  }
  function saveBuyerInfo() {
    safeStorageSet(BUYER_KEYS.name, $("detailBuyerName").value);
    safeStorageSet(BUYER_KEYS.phone, $("detailBuyerPhone").value);
    safeStorageSet(BUYER_KEYS.address, $("detailBuyerAddress").value);
  }
  function sendWhatsAppOrder() {
    const cart = readCart();
    if (!cart.length) return showToast("Tu carrito está vacío.");
    saveBuyerInfo();
    const buyer = [$("detailBuyerName").value.trim(), $("detailBuyerPhone").value.trim(), $("detailBuyerAddress").value.trim()];
    const missing = ["nombre", "teléfono", "dirección"].filter((label, index) => !buyer[index]);
    if (missing.length) return showToast(`Completá: ${missing.join(", ")}.`);
    let total = 0;
    const lines = ["Hola Bytech, quiero realizar este pedido:", "", `Nombre: ${buyer[0]}`, `Teléfono: ${buyer[1]}`, `Dirección: ${buyer[2]}`, "", "Productos:"];
    cart.forEach(item => { const line = Number(item.price) * Number(item.qty); total += line; lines.push(`- ${item.name} x${item.qty} — ${currency.format(line)}`); });
    lines.push("", `Total estimado: ${currency.format(total)}`, "", "Quedo pendiente de confirmar disponibilidad, entrega y forma de pago.");
    const number = String(config.WHATSAPP_NUMBER || "50660399665").replace(/\D/g, "");
    let url = socialLinks.whatsapp || `https://wa.me/${number}`;
    try { const target = new URL(url); target.searchParams.set("text", lines.join("\n")); url = target.toString(); }
    catch { url = `https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`; }
    window.open(url, "_blank", "noopener,noreferrer");
  }
  async function loadSocials(client) {
    let links = { ...DEFAULT_SOCIALS };
    try {
      const { data, error } = await client.from("store_settings").select("value").eq("key", "social_links").maybeSingle();
      if (!error && data?.value) links = { ...links, ...JSON.parse(data.value) };
    } catch (error) { console.warn("No se pudieron cargar las redes sociales.", error); }
    socialLinks = links;
    const container = $("socialLinks");
    Object.entries(links).forEach(([key, value]) => {
      const anchor = container?.querySelector(`[data-social="${key}"]`); if (!anchor) return;
      const url = typeof value === "string" && /^https:\/\//i.test(value.trim()) ? value.trim() : "";
      anchor.href = url || "#"; anchor.hidden = !url; anchor.tabIndex = url ? 0 : -1;
    });
  }
  function setError(message) {
    $("detailLoading").classList.add("hidden"); $("productDetail").classList.add("hidden");
    text("detailError", message); $("detailError").classList.remove("hidden");
  }
  function renderProduct(product) {
    currentProduct = product;
    text("detailBrand", product.brand || "BYTECH");
    const categoryLink = $("detailCategory");
    const categoryName = String(product.category || "Sin categoría").replaceAll("_", " ").replace(/\b\w/g, char => char.toLocaleUpperCase("es"));
    if (categoryLink) {
      categoryLink.textContent = categoryName;
      categoryLink.href = `category.html?category=${encodeURIComponent(product.parent_category || "General")}&subcategory=${encodeURIComponent(product.category || "")}`;
      categoryLink.setAttribute("aria-label", `Ver productos de la categoría ${categoryName}`);
    }
    text("detailTitle", product.title || "Producto"); text("detailSubtitle", product.subtitle || "");
    text("detailDescription", product.description || "No hay una descripción adicional para este producto.");
    text("detailIdentifier", `Identificador: ${product.slug}`);
    const badge = $("detailBadge");
    if (product.badge) { badge.textContent = product.badge; badge.classList.remove("hidden"); } else badge.classList.add("hidden");
    showPrice(product); setGallery(imageList(product), product.title || "Producto Bytech");
    const features = Array.isArray(product.features) ? product.features : [];
    const list = $("detailFeatures"); list.replaceChildren();
    features.forEach((feature, index) => {
      const li = document.createElement("li");
      li.className = "detail-feature-card";
      const copy = document.createElement("div");
      copy.className = "detail-feature-copy";
      const strong = document.createElement("strong");
      strong.textContent = feature?.title || "Detalle";
      const span = document.createElement("span");
      span.textContent = feature?.text || "";
      copy.append(strong, span);
      li.appendChild(copy);
      list.appendChild(li);
    });
    $("detailFeaturesSection").classList.toggle("hidden", features.length === 0);
    document.title = `${product.title} | Bytech Costa Rica`;
    $("detailLoading").classList.add("hidden"); $("detailError").classList.add("hidden"); $("productDetail").classList.remove("hidden");
  }
  function createRelatedProductCard(product) {
    const values = pricing(product);
    const card = document.createElement("article");
    card.className = "related-product-card";
    const link = document.createElement("a");
    link.className = "related-product-image-wrap";
    link.href = `producto.html?slug=${encodeURIComponent(product.slug)}`;
    link.setAttribute("aria-label", `Ver ${product.title || "producto"}`);
    const images = normalizedImages(product);
    if (images.length) {
      const image = document.createElement("img");
      image.src = images[0];
      image.alt = product.title || "Producto Bytech";
      image.loading = "lazy";
      image.decoding = "async";
      image.onerror = () => { image.remove(); link.classList.add("no-related-image"); link.textContent = "BYTECH"; };
      link.appendChild(image);
    } else {
      link.classList.add("no-related-image");
      link.textContent = "BYTECH";
    }

    const content = document.createElement("div");
    content.className = "related-product-info";
    const brand = document.createElement("p");
    brand.className = "related-product-brand";
    brand.textContent = product.brand || "BYTECH";
    const title = document.createElement("h3");
    const titleLink = document.createElement("a");
    titleLink.href = `producto.html?slug=${encodeURIComponent(product.slug)}`;
    titleLink.textContent = product.title || "Producto";
    title.appendChild(titleLink);
    const priceRow = document.createElement("div");
    priceRow.className = "related-product-price-row";
    const price = document.createElement("strong");
    price.className = values.hasDiscount ? "related-product-price sale" : "related-product-price";
    price.textContent = currency.format(values.current);
    priceRow.appendChild(price);
    if (values.hasDiscount) {
      const before = document.createElement("del");
      before.className = "related-product-normal-price";
      before.textContent = currency.format(values.normal);
      priceRow.appendChild(before);
    }
    const action = document.createElement("a");
    action.className = "related-product-action";
    action.href = `producto.html?slug=${encodeURIComponent(product.slug)}`;
    action.textContent = "Ver producto ↗";
    content.append(brand, title, priceRow, action);
    card.append(link, content);
    return card;
  }

  async function loadRelatedProducts(client, product) {
    const section = $("relatedProductsSection");
    const grid = $("relatedProductsGrid");
    if (!section || !grid || !product) return;
    section.hidden = true;
    grid.replaceChildren();
    const fields = "id,slug,title,brand,parent_category,category,price,normal_price,discount_price,stock,image,images,created_at";
    const collected = new Map();
    const fetchMatches = async (column, value, limit = 16) => {
      if (!value) return;
      try {
        const { data, error } = await client.from("products")
          .select(fields).eq("status", "active").gt("stock", 0).eq(column, value).neq("id", product.id)
          .order("created_at", { ascending: false }).limit(limit);
        if (error) throw error;
        (data || []).forEach(item => collected.set(String(item.id), item));
      } catch (error) {
        console.warn(`No se pudieron cargar sugerencias por ${column}.`, error);
      }
    };

    await fetchMatches("category", product.category, 16);
    if (collected.size < 8) await fetchMatches("brand", product.brand, 16);
    if (collected.size < 4) await fetchMatches("parent_category", product.parent_category, 16);

    let suggestions = [...collected.values()];
    if (suggestions.length < 4) {
      try {
        const { data, error } = await client.from("products")
          .select(fields).eq("status", "active").gt("stock", 0).neq("id", product.id)
          .order("created_at", { ascending: false }).limit(60);
        if (error) throw error;
        (data || []).forEach(item => { if (!collected.has(String(item.id))) suggestions.push(item); });
      } catch (error) {
        console.warn("No se pudieron cargar sugerencias adicionales.", error);
      }
    }

    const categoryKey = String(product.category || "").toLocaleLowerCase("es");
    const brandKey = String(product.brand || "").toLocaleLowerCase("es");
    const parentKey = String(product.parent_category || "").toLocaleLowerCase("es");
    suggestions.sort((a, b) => {
      const score = item => (String(item.category || "").toLocaleLowerCase("es") === categoryKey ? 4 : 0)
        + (String(item.brand || "").toLocaleLowerCase("es") === brandKey ? 3 : 0)
        + (String(item.parent_category || "").toLocaleLowerCase("es") === parentKey ? 1 : 0);
      return score(b) - score(a);
    });

    suggestions.slice(0, 4).forEach(item => grid.appendChild(createRelatedProductCard(item)));
    section.hidden = grid.children.length === 0;
  }

  async function syncDetailHomeNavigation(client) {
    const aboutLink = $("detailAboutNavLink");
    if (!aboutLink) return;
    try {
      const { data, error } = await client.from("store_settings").select("value").eq("key", "homepage_layout").maybeSingle();
      if (error) throw error;
      if (!data?.value) return;
      const layout = typeof data.value === "string" ? JSON.parse(data.value) : data.value;
      aboutLink.hidden = layout?.about?.enabled === false;
    } catch (error) {
      console.warn("No se pudo sincronizar el enlace de Nosotros.", error);
    }
  }

  async function init() {
    const slug = new URLSearchParams(window.location.search).get("slug");
    if (!slug) return setError("No se indicó el identificador del producto. Volvé al catálogo y seleccioná un producto.");
    try {
      const db = window.getBytechSupabase();
      await Promise.all([window.loadBytechBranding?.(db), loadSocials(db), syncDetailHomeNavigation(db), window.BYTECH_SEASONAL?.ready || Promise.resolve()]);
      const { data, error } = await db.from("products")
        .select("id,slug,title,brand,parent_category,category,price,normal_price,discount_price,discount_percentage,stock,status,badge,subtitle,description,image,images,whatsapp_text,features")
        .eq("slug", slug).eq("status", "active").gt("stock", 0).maybeSingle();
      if (error) throw error;
      if (!data) return setError("No encontramos ese producto. Puede que haya sido retirado o que el enlace ya no esté disponible.");
      currentProduct = data;
      renderProduct(data);
      try {
        const { data: categoryRows, error: categoryError } = await db.from("products")
          .select("parent_category,category").eq("status", "active").gt("stock", 0);
        if (categoryError) throw categoryError;
        window.BYTECH_CATEGORY_NAV?.renderMenu(categoryRows || []);
        window.BYTECH_CATEGORY_NAV?.bindDropdown();
      } catch (categoryError) {
        console.warn("No se pudieron cargar los accesos de categorías en el producto.", categoryError);
      }
      const stock = Number(data.stock) || 0;
      text("detailStock", stock > 0 ? `${stock} unidades disponibles` : "Actualmente agotado");
      $("detailStock").classList.toggle("out", stock <= 0);
      const catalogStatus = $("detailCatalogStatus");
      if (catalogStatus) {
        catalogStatus.classList.toggle("is-out", stock <= 0);
        catalogStatus.lastChild.textContent = stock > 0 ? " DISPONIBLE" : " AGOTADO";
      }
      $("detailAddToCart").disabled = stock <= 0;
      $("detailAddToCart").dataset.originalLabel = stock > 0 ? "＋ Agregar al carrito" : "Producto agotado";
      $("detailAddToCart").textContent = $("detailAddToCart").dataset.originalLabel;
      updateWhatsappLink();
      void loadRelatedProducts(db, data);
    } catch (error) {
      console.error("Error cargando detalle del producto:", error);
      setError(error.message || "No se pudo cargar el producto. Revisá la conexión e intentá nuevamente.");
    }
  }

  $("detailAddToCart").addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); addCurrentProductToCart(); });
  // Delegación en captura: aunque otra versión del panel agregue un listener
  // o el botón quede envuelto accidentalmente por un enlace, el carrito se
  // abre en producto.html y no se permite navegación al catálogo.
  document.addEventListener("click", event => {
    const trigger = event.target.closest?.("#detailHeaderCartBtn, #detailViewCart");
    if (!trigger) return;
    stopCartNavigation(event);
  }, true);
  $("detailCloseCartBtn").addEventListener("click", closeCart);
  $("detailCartBackdrop").addEventListener("click", closeCart);
  $("detailContinueShoppingBtn").addEventListener("click", closeCart);
  $("detailClearCartBtn").addEventListener("click", clearCart);
  $("detailWhatsappCheckoutBtn").addEventListener("click", sendWhatsAppOrder);
  [$("detailBuyerName"), $("detailBuyerPhone"), $("detailBuyerAddress")].forEach(input => input.addEventListener("input", saveBuyerInfo));
  document.addEventListener("keydown", event => { if (event.key === "Escape") closeCart(); });
  window.addEventListener("storage", event => { if (event.key === CART_KEY) { updateCartCount(); renderCartDrawer(); } });
  window.addEventListener("bytech:cart-updated", () => { updateCartCount(); renderCartDrawer(); });
  $("detailYear").textContent = String(new Date().getFullYear());
  loadBuyerInfo(); updateCartCount(); renderCartDrawer();
  if (new URLSearchParams(window.location.search).get("cart") === "1") openCart();
  init();
})();
