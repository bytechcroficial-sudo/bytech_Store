(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const money = new Intl.NumberFormat("es-CR", { style: "currency", currency: "CRC", maximumFractionDigits: 0 });
  const dateTime = new Intl.DateTimeFormat("es-CR", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Costa_Rica" });
  const dateOnly = new Intl.DateTimeFormat("es-CR", { dateStyle: "medium", timeZone: "America/Costa_Rica" });

  let db = null;
  let currentUser = null;
  let adminReady = false;
  let products = [];
  let selectedItems = [];
  let reportSalesAll = [];
  let customersCache = [];
  let selectedCustomer = null;
  let customerLookupToken = 0;
  let logoDataUrl = "";
  let couponBackgroundDataUrl = "";
  let reportTruncated = false;
  let proformasCache = [];
  let couponsCache = [];
  let activeCoupon = null;
  let activeProformaId = null;
  let activeProformaData = null;
  let editingProformaId = null;
  let couponSelectedProductIds = new Set();
  let paymentTarget = null;
  let couponUsageCounts = new Map();
  let couponRedemptionsCache = [];
  let couponRedemptionSales = new Map();

  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const fmtMoney = value => money.format(Number(value) || 0);
  const fmtDate = value => {
    try { return dateTime.format(new Date(value)); } catch { return String(value || "—"); }
  };
  const setStatus = (message, type = "") => {
    const node = $("globalStatus");
    node.textContent = message || "";
    node.className = `sales-global-status${type ? ` ${type}` : ""}`;
  };
  const setConnection = (message, failed = false) => {
    const node = $("connectionPill");
    node.innerHTML = `<i></i>${esc(message)}`;
    node.classList.toggle("is-error", failed);
  };
  const setBusy = (button, busy, label) => {
    if (!button) return;
    if (busy) {
      if (!button.dataset.originalText) button.dataset.originalText = button.innerHTML;
      button.disabled = true;
      if (label) {
        const labelNode = button.querySelector("span");
        if (labelNode) labelNode.textContent = label;
        else button.textContent = label;
      }
    } else {
      button.disabled = false;
      if (button.dataset.originalText) button.innerHTML = button.dataset.originalText;
      delete button.dataset.originalText;
    }
  };

  function effectivePrice(product) {
    const raw = product?.price ?? product?.discount_price ?? product?.normal_price ?? 0;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }

  function regularPrice(product) {
    const regular = Number(product?.normal_price);
    return Number.isFinite(regular) && regular > 0 ? Math.max(regular, effectivePrice(product)) : effectivePrice(product);
  }

  function itemLineBase(item) {
    return Math.max(0, effectivePrice(item.product) * Number(item.quantity || 0));
  }

  function itemDiscountAmount(item) {
    if (!item?.itemDiscountEnabled) return 0;
    const base = itemLineBase(item);
    const value = Math.round(Math.max(0, Number(item.itemDiscountValue) || 0) * 100) / 100;
    const requested = item.itemDiscountType === "percent" ? base * Math.min(100, value) / 100 : value;
    return Math.min(base, Math.max(0, Math.round(requested * 100) / 100));
  }

  function validateItemDiscounts() {
    for (const item of selectedItems) {
      if (!item.itemDiscountEnabled) continue;
      const type = item.itemDiscountType || "amount";
      const value = Number(item.itemDiscountValue || 0);
      const base = itemLineBase(item);
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`El descuento de ${item.product.title} debe ser un monto válido y no negativo.`);
      }
      if (type === "percent" && value > 100) {
        throw new Error(`El descuento de ${item.product.title} no puede superar el 100 %.`);
      }
      if (type === "amount" && value > base + 0.009) {
        throw new Error(`El descuento de ${item.product.title} no puede superar ${fmtMoney(base)}.`);
      }
      if (!["amount", "percent"].includes(type)) {
        throw new Error(`El tipo de descuento de ${item.product.title} no es válido.`);
      }
    }
  }

  function saleTotals() {
    const gross = selectedItems.reduce((sum, item) => sum + regularPrice(item.product) * item.quantity, 0);
    const netBeforeExtra = selectedItems.reduce((sum, item) => sum + itemLineBase(item) - itemDiscountAmount(item), 0);
    const productDiscount = Math.max(0, gross - netBeforeExtra);
    const discountEnabled = Boolean($("saleDiscountEnabled")?.checked);
    const type = $("saleDiscountType")?.value || "amount";
    const raw = discountEnabled ? Math.max(0, Number($("saleDiscountValue")?.value) || 0) : 0;
    const requestedExtra = type === "percent" ? netBeforeExtra * raw / 100 : raw;
    const requestedExtraDiscount = Math.min(netBeforeExtra, Math.max(0, requestedExtra));
    const canStackCoupon = Boolean(activeCoupon?.allow_with_other_discounts);
    const extraDiscount = activeCoupon && !canStackCoupon ? 0 : requestedExtraDiscount;
    let couponDiscount = 0;
    if (activeCoupon) {
      const eligibleIds = Array.isArray(activeCoupon.product_ids) && activeCoupon.product_ids.length
        ? new Set(activeCoupon.product_ids.map(String)) : null;
      const eligibleSubtotal = selectedItems.reduce((sum, item) => {
        if (eligibleIds && !eligibleIds.has(String(item.product.id))) return sum;
        return sum + itemLineBase(item) - itemDiscountAmount(item);
      }, 0);
      const allocatedGeneralDiscount = netBeforeExtra > 0
        ? extraDiscount * (eligibleSubtotal / netBeforeExtra) : 0;
      const couponBase = Math.max(0, eligibleSubtotal - allocatedGeneralDiscount);
      couponDiscount = activeCoupon.discount_type === "percent"
        ? Math.round(couponBase * Number(activeCoupon.discount_value || 0)) / 100
        : Math.min(couponBase, Number(activeCoupon.discount_value || 0));
      couponDiscount = Math.round(couponDiscount * 100) / 100;
    }
    const shippingIncluded = Boolean($("shippingIncluded")?.checked);
    const enteredShipping = Math.max(0, Number($("shippingCost")?.value) || 0);
    const shippingCost = shippingIncluded ? enteredShipping : 0;
    if (activeProformaData) {
      return {
        gross: Number(activeProformaData.subtotal || gross),
        netBeforeExtra: Number(activeProformaData.subtotal_after_product_discount || netBeforeExtra),
        productDiscount: Number(activeProformaData.product_discount_total || productDiscount),
        extraDiscount: Number(activeProformaData.sale_discount_total || 0), couponDiscount: 0,
        shippingIncluded: Boolean(activeProformaData.shipping_included),
        shippingCost: Number(activeProformaData.shipping_cost || 0),
        merchandiseTotal: Math.max(0, Number(activeProformaData.total || 0) - Number(activeProformaData.shipping_cost || 0)),
        total: Number(activeProformaData.total || 0)
      };
    }
    const merchandiseTotal = Math.max(0, netBeforeExtra - extraDiscount - couponDiscount);
    return { gross, netBeforeExtra, productDiscount, extraDiscount, couponDiscount, shippingIncluded, shippingCost, merchandiseTotal, total: merchandiseTotal + shippingCost };
  }

  function unitCount() {
    return selectedItems.reduce((sum, item) => sum + item.quantity, 0);
  }

  async function validateSelectedInventory() {
    const ids = [...new Set(selectedItems.map(item => item.product.id))];
    if (!ids.length) throw new Error("Agregá al menos un producto con existencias.");
    const { data, error } = await db.from("products")
      .select("id,title,stock,status")
      .in("id", ids);
    if (error) throw error;
    const latestProducts = new Map((data || []).map(product => [String(product.id), product]));

    for (const item of [...selectedItems]) {
      const latest = latestProducts.get(String(item.product.id));
      if (!latest || latest.status !== "active" || Number(latest.stock) <= 0) {
        selectedItems = selectedItems.filter(row => row.product.id !== item.product.id);
        products = products.filter(row => row.id !== item.product.id);
        renderCart();
        renderSearchResults();
        throw new Error(`${latest?.title || item.product.title} ya no tiene existencias. Se retiró del detalle de la venta.`);
      }
      const available = Number(latest.stock);
      item.product.stock = available;
      item.product.status = latest.status;
      const catalogProduct = products.find(row => row.id === item.product.id);
      if (catalogProduct) catalogProduct.stock = available;
      if (item.quantity > available) {
        renderCart();
        renderSearchResults();
        throw new Error(`Inventario insuficiente para ${latest.title || item.product.title}. Disponible: ${available}; solicitado: ${item.quantity}. Ajustá la cantidad para continuar.`);
      }
    }
  }

  function normalizeIdentification(value) {
    return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  async function ensureAdmin() {
    db = window.getBytechSupabase();
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    if (!data.session?.user) {
      throw new Error("No hay una sesión activa. Iniciá sesión desde el panel de administración.");
    }
    currentUser = data.session.user;
    const { data: admin, error: adminError } = await db.from("admin_users")
      .select("user_id").eq("user_id", currentUser.id).maybeSingle();
    if (adminError) throw adminError;
    if (!admin) throw new Error("Tu usuario no tiene permisos de administrador para usar Facturar y Reportes.");
    adminReady = true;
  }

  async function imageBlobToDataUrl(blob, outputType = "image/png", quality = 0.92) {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const image = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("No se pudo abrir la imagen para el PDF."));
        img.src = objectUrl;
      });
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No se pudo preparar la imagen para el PDF.");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return outputType === "image/jpeg" ? canvas.toDataURL(outputType, quality) : canvas.toDataURL(outputType);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  async function loadLogoForPdf() {
    try {
      const { data, error } = await db.from("store_settings")
        .select("value")
        .eq("key", "logo_url")
        .maybeSingle();
      if (error) throw error;
      const logoUrl = String(data?.value || "").trim();
      if (!logoUrl || !/^https?:\/\//i.test(logoUrl)) {
        logoDataUrl = "";
        return;
      }
      const response = await fetch(logoUrl, { mode: "cors", cache: "no-store", credentials: "omit" });
      if (!response.ok) throw new Error(`No se pudo descargar el logo desde Supabase (${response.status}).`);
      const blob = await response.blob();
      if (!String(blob.type || "").startsWith("image/")) throw new Error("El archivo configurado como logo no es una imagen válida.");
      logoDataUrl = await imageBlobToDataUrl(blob, "image/png");
    } catch (error) {
      console.error("No se pudo cargar el logo de Supabase para el PDF:", error);
      logoDataUrl = "";
    }
  }


  async function loadCouponBackgroundForPdf() {
    try {
      const response = await fetch("assets/bytech-coupon-background.jpg?v=12.6.3", { cache: "no-cache", credentials: "same-origin" });
      if (!response.ok) throw new Error(`No se pudo cargar el fondo del cupón (${response.status}).`);
      const blob = await response.blob();
      if (!String(blob.type || "").startsWith("image/")) throw new Error("El fondo del cupón no es una imagen válida.");
      couponBackgroundDataUrl = await imageBlobToDataUrl(blob, "image/jpeg", 0.94);
    } catch (error) {
      couponBackgroundDataUrl = "";
      console.warn("No se pudo cargar el fondo de cupones de Bytech:", error);
    }
  }

  async function loadProducts() {
    const { data, error } = await db.from("products")
      .select("id,slug,title,brand,price,normal_price,discount_price,stock,status")
      .eq("status", "active").gt("stock", 0).order("title", { ascending: true }).limit(2000);
    if (error) throw error;
    products = (data || []).filter(product => Number(product.stock) > 0 && product.status === "active");
    renderSearchResults();
  }

  function renderSearchResults() {
    const query = $("productSearch").value.trim().toLocaleLowerCase("es");
    const container = $("productSearchResults");
    if (query.length < 2) {
      container.innerHTML = '<p class="sales-search-hint">Escribí al menos 2 caracteres para buscar por código o nombre.</p>';
      return;
    }
    const matches = products.filter(product => {
      if (product.status !== "active" || Number(product.stock) <= 0) return false;
      const haystack = [product.slug, product.title, product.brand].filter(Boolean).join(" ").toLocaleLowerCase("es");
      return haystack.includes(query);
    }).slice(0, 12);
    if (!matches.length) {
      container.innerHTML = '<p class="sales-search-hint">No se encontraron productos activos con existencias para esa búsqueda.</p>';
      return;
    }
    container.innerHTML = matches.map(product => `
      <article class="sales-search-result">
        <div class="sales-search-product"><strong>${esc(product.title)}</strong><small>Código: ${esc(product.slug || "—")} · ${esc(product.brand || "Sin marca")} · Stock: ${Number(product.stock) || 0}</small></div>
        <div class="sales-search-price">${esc(fmtMoney(effectivePrice(product)))}${regularPrice(product) > effectivePrice(product) ? `<small class="sales-product-was-price">${esc(fmtMoney(regularPrice(product)))}</small>` : ""}</div>
        <button type="button" data-add-product="${esc(product.id)}">Agregar ＋</button>
      </article>`).join("");
  }

  function invalidateLoadedProforma() {
    if (!activeProformaId) return;
    activeProformaId = null;
    activeProformaData = null;
    $("saveSaleBtn").querySelector("span").textContent = "Registrar venta y generar PDF";
    $("saleCouponStatus").textContent = "Se modificó el detalle original. La venta ya no se convertirá desde la proforma.";
    renderCartTotals();
    updateSummaryFields();
  }

  function addProduct(productId) {
    invalidateLoadedProforma();
    if (activeCoupon) clearSaleCoupon();
    const product = products.find(item => item.id === productId);
    const quantity = Math.floor(Number($("productSearchQty").value));
    if (!product) return setStatus("No se encontró el producto seleccionado. Actualizá el catálogo.", "error");
    if (product.status !== "active" || !Number.isFinite(Number(product.stock)) || Number(product.stock) <= 0) {
      products = products.filter(item => item.id !== productId);
      renderSearchResults();
      return setStatus(`${product.title} no tiene existencias y se ocultó de la venta.`, "error");
    }
    if (!Number.isInteger(quantity) || quantity < 1) return setStatus("La cantidad debe ser un número entero mayor que cero.", "error");
    const existing = selectedItems.find(item => item.product.id === product.id);
    const nextQuantity = quantity + (existing?.quantity || 0);
    if (nextQuantity > Number(product.stock)) return setStatus(`Inventario insuficiente para ${product.title}. Disponible: ${product.stock}.`, "error");
    if (existing) existing.quantity = nextQuantity;
    else selectedItems.push({ product, quantity, itemDiscountEnabled: false, itemDiscountType: "amount", itemDiscountValue: 0 });
    $("productSearch").value = "";
    $("productSearchQty").value = "1";
    renderSearchResults();
    renderCart();
    setStatus(`${product.title} agregado al detalle.`, "success");
  }

  function renderCart() {
    const list = $("saleItemsList");
    if (!selectedItems.length) {
      list.innerHTML = '<p class="sales-empty-state">Todavía no agregaste productos.</p>';
    } else {
      list.innerHTML = selectedItems.map(item => {
        const regular = regularPrice(item.product);
        const current = effectivePrice(item.product);
        const perUnitDiscount = Math.max(0, regular - current);
        const lineRegular = regular * item.quantity;
        const catalogLineNet = current * item.quantity;
        const specialDiscount = itemDiscountAmount(item);
        const finalLine = Math.max(0, catalogLineNet - specialDiscount);
        const discountEnabled = Boolean(item.itemDiscountEnabled);
        const discountType = item.itemDiscountType || "amount";
        const discountValue = Number(item.itemDiscountValue || 0);
        const discountInvalid = discountEnabled && (discountValue < 0 || (discountType === "percent" ? discountValue > 100 : discountValue > catalogLineNet + 0.009));
        const discountWarning = discountInvalid
          ? `<small class="sales-item-discount-warning">${discountType === "percent" ? "El porcentaje máximo es 100 %." : `El monto máximo es ${esc(fmtMoney(catalogLineNet))}.`}</small>`
          : "";
        const promoNote = perUnitDiscount > 0
          ? `<span class="sales-cart-price-note"><s>${esc(fmtMoney(regular))}</s><b>${esc(fmtMoney(current))}</b> por unidad <em>Promoción de catálogo</em></span>`
          : `<span class="sales-cart-price-note"><b>${esc(fmtMoney(current))}</b> por unidad</span>`;
        const discountDescription = specialDiscount > 0.009
          ? `<small class="sales-item-discount-applied">${discountType === "percent" && discountValue >= 100 ? "Regalía aplicada" : `Descuento especial ${discountType === "percent" ? `${discountValue}%` : fmtMoney(discountValue)}: − ${esc(fmtMoney(specialDiscount))}`}</small>`
          : "";
        return `<article class="sales-cart-row sales-cart-row-discount" data-cart-row="${esc(item.product.id)}">
          <div class="sales-cart-copy">
            <strong>${esc(item.product.title)}</strong>
            <small class="sales-cart-meta">${esc(item.product.slug || "Sin código")} · ${esc(item.product.brand || "Bytech")} · Stock ${Number(item.product.stock)}</small>
            ${promoNote}
            <div class="sales-item-discount-controls">
              <label class="sales-item-discount-toggle">
                <input type="checkbox" data-item-discount-enabled="${esc(item.product.id)}" ${discountEnabled ? "checked" : ""}>
                <span>Aplicar descuento</span>
              </label>
              ${discountEnabled ? `<div class="sales-item-discount-panel">
                <div class="sales-item-discount-modes" role="group" aria-label="Tipo de descuento de ${esc(item.product.title)}">
                  <button type="button" data-item-discount-mode="amount" data-product-id="${esc(item.product.id)}" aria-pressed="${discountType === "amount"}">₡ Monto</button>
                  <button type="button" data-item-discount-mode="percent" data-product-id="${esc(item.product.id)}" aria-pressed="${discountType === "percent"}">% Porcentaje</button>
                </div>
                <input type="number" min="0" max="${discountType === "percent" ? "100" : esc(catalogLineNet)}" step="0.01" value="${esc(discountValue)}" data-item-discount-value="${esc(item.product.id)}" aria-label="${discountType === "percent" ? "Porcentaje" : "Monto en colones"} de descuento para ${esc(item.product.title)}" placeholder="${discountType === "percent" ? "0 %" : "₡ 0"}">
                <button type="button" data-item-gift="${esc(item.product.id)}" title="Aplicar como regalo (100 %)">Regalía</button>
              </div>
              <small class="sales-item-discount-help">${discountType === "percent" ? "El porcentaje se aplica al total de esta línea." : "El monto se descuenta una vez del total de esta línea."}</small>
              ${discountDescription}
              ${discountWarning}` : ""}
            </div>
          </div>
          <input type="number" min="1" max="${Number(item.product.stock)}" step="1" value="${item.quantity}" data-cart-qty="${esc(item.product.id)}" aria-label="Cantidad de ${esc(item.product.title)}">
          <span class="sales-cart-line-amount"><small>Subtotal ${esc(fmtMoney(lineRegular))}</small><strong>${esc(fmtMoney(finalLine))}</strong>${specialDiscount > 0.009 ? `<small>− ${esc(fmtMoney(specialDiscount))}</small>` : ""}</span>
          <button type="button" class="sales-cart-remove" data-remove-cart="${esc(item.product.id)}" aria-label="Quitar ${esc(item.product.title)}">×</button>
        </article>`;
      }).join("");
    }
    renderCartTotals();
  }

  function renderCartTotals() {
    const totals = saleTotals();
    $("saleGrossSubtotalLabel").textContent = "Subtotal a precio regular";
    $("saleGrossSubtotal").textContent = fmtMoney(totals.gross);
    $("saleProductDiscount").textContent = `- ${fmtMoney(totals.productDiscount)}`;
    $("saleExtraDiscount").textContent = `- ${fmtMoney(totals.extraDiscount)}`;
    $("saleCouponDiscount").textContent = `- ${fmtMoney(totals.couponDiscount || 0)}`;
    $("saleCouponDiscountRow").classList.toggle("hidden", Number(totals.couponDiscount || 0) <= 0.009);
    $("salePromoSubtotal").textContent = fmtMoney(totals.netBeforeExtra);
    $("salePromoSubtotalRow").classList.toggle("hidden", totals.productDiscount <= 0.009);
    $("saleProductDiscountRow").classList.toggle("hidden", totals.productDiscount <= 0.009);
    $("saleExtraDiscountRow").classList.toggle("hidden", totals.extraDiscount <= 0.009);
    const couponBlocksGeneralDiscount = Boolean(activeCoupon && !activeCoupon.allow_with_other_discounts);
    $("saleDiscountFields").classList.toggle("hidden", !$("saleDiscountEnabled").checked || couponBlocksGeneralDiscount || Boolean(activeProformaId));
    $("saleDiscountEnabled").disabled = couponBlocksGeneralDiscount || Boolean(activeProformaId);
    $("saleDiscountType").disabled = couponBlocksGeneralDiscount || Boolean(activeProformaId);
    $("saleDiscountValue").disabled = couponBlocksGeneralDiscount || Boolean(activeProformaId);
    $("shippingIncluded").disabled = Boolean(activeProformaId);
    $("shippingCost").disabled = Boolean(activeProformaId);
    $("saleCouponCode").disabled = Boolean(activeProformaId);
    $("applySaleCouponBtn").disabled = Boolean(activeProformaId);
    $("paymentMode").disabled = false;
    $("initialPaymentAmount").max = String(Math.max(0, totals.total));
    if ($("paymentMode").value === "partial" && Number(totals.total) > 0) {
      const currentDeposit = Number($("initialPaymentAmount").value || 0);
      if (currentDeposit >= Number(totals.total)) {
        $("initialPaymentAmount").value = String(Math.max(0.01, Math.round((Number(totals.total) * 0.3) * 100) / 100));
      }
    }
    if (couponBlocksGeneralDiscount) { $("saleDiscountEnabled").checked = false; $("saleDiscountValue").value = "0"; }
    if (activeProformaId) { $("saleDiscountEnabled").checked = false; $("saleDiscountValue").value = "0"; }
    $("shippingCostWrap").classList.toggle("hidden", !totals.shippingIncluded);
    $("saleShippingRow").classList.toggle("hidden", !totals.shippingIncluded);
    $("saleShippingAmount").textContent = totals.shippingCost > 0 ? fmtMoney(totals.shippingCost) : "Gratis";
    $("saleAdjustedSubtotal").textContent = fmtMoney(totals.total);
    $("saleTotal").textContent = fmtMoney(totals.total);
    $("cartItemCount").textContent = `${unitCount()} ${unitCount() === 1 ? "unidad" : "unidades"}`;
    $("summaryTotal").textContent = fmtMoney(totals.total);
    $("summaryUnits").textContent = String(unitCount());
  }

  function updateSummaryFields() {
    $("summaryCustomer").textContent = $("customerName").value.trim() || "Consumidor ocasional";
    $("summaryDocument").textContent = activeProformaId ? "Conversión de proforma" : "Recibo comercial";
  }

  function handleCartAction(event) {
    invalidateLoadedProforma();
    if (activeCoupon) clearSaleCoupon();
    const giveaway = event.target.closest("[data-item-gift]");
    if (giveaway) {
      const item = selectedItems.find(row => row.product.id === giveaway.dataset.itemGift);
      if (!item) return;
      item.itemDiscountEnabled = true;
      item.itemDiscountType = "percent";
      item.itemDiscountValue = 100;
      renderCart();
      setStatus(`${item.product.title} marcado como regalía: descuento del 100 %.`, "success");
      return;
    }
    const discountMode = event.target.closest("[data-item-discount-mode]");
    if (discountMode) {
      const item = selectedItems.find(row => row.product.id === discountMode.dataset.productId);
      if (!item) return;
      item.itemDiscountType = discountMode.dataset.itemDiscountMode;
      item.itemDiscountValue = 0;
      renderCart();
      const nextInput = document.querySelector(`[data-item-discount-value="${CSS.escape(String(item.product.id))}"]`);
      nextInput?.focus();
      return;
    }
    const remove = event.target.closest("[data-remove-cart]");
    if (remove) {
      selectedItems = selectedItems.filter(item => item.product.id !== remove.dataset.removeCart);
      renderCart();
      return;
    }
    const qtyInput = event.target.closest("[data-cart-qty]");
    if (qtyInput) {
      const item = selectedItems.find(row => row.product.id === qtyInput.dataset.cartQty);
      if (!item) return;
      const value = Number(qtyInput.value);
      const available = Number(item.product.stock);
      if (!Number.isFinite(available) || available <= 0) {
        selectedItems = selectedItems.filter(row => row.product.id !== item.product.id);
        products = products.filter(row => row.id !== item.product.id);
        renderCart();
        renderSearchResults();
        setStatus(`${item.product.title} ya no tiene existencias y se retiró del detalle.`, "error");
        return;
      }
      if (!Number.isInteger(value) || value < 1) {
        qtyInput.value = String(item.quantity);
        setStatus("La cantidad debe ser un entero mayor que cero.", "error");
        return;
      }
      if (value > available) {
        item.quantity = available;
        renderCart();
        setStatus(`Solo hay ${available} unidades de ${item.product.title}. Se ajustó la cantidad disponible.`, "error");
        return;
      }
      item.quantity = value;
      renderCart();
    }
  }

  function handleItemDiscountToggle(event) {
    invalidateLoadedProforma();
    if (activeCoupon) clearSaleCoupon();
    const toggle = event.target.closest("[data-item-discount-enabled]");
    if (!toggle) return;
    const item = selectedItems.find(row => row.product.id === toggle.dataset.itemDiscountEnabled);
    if (!item) return;
    item.itemDiscountEnabled = toggle.checked;
    if (!item.itemDiscountEnabled) {
      item.itemDiscountType = "amount";
      item.itemDiscountValue = 0;
    }
    renderCart();
  }

  function handleItemDiscountInput(event) {
    invalidateLoadedProforma();
    if (activeCoupon) clearSaleCoupon();
    const input = event.target.closest("[data-item-discount-value]");
    if (!input) return;
    const item = selectedItems.find(row => row.product.id === input.dataset.itemDiscountValue);
    if (!item) return;
    item.itemDiscountValue = input.value === "" ? 0 : Number(input.value);
    renderCartTotals();
    const requested = Number(input.value);
    if (Number.isFinite(requested) && requested >= 0) {
      const base = itemLineBase(item);
      if ((item.itemDiscountType === "percent" && requested > 100) || (item.itemDiscountType !== "percent" && requested > base + 0.009)) {
        input.setCustomValidity(item.itemDiscountType === "percent" ? "El descuento no puede superar el 100 %." : `El descuento no puede superar ${fmtMoney(base)}.`);
      } else {
        input.setCustomValidity("");
      }
    } else {
      input.setCustomValidity("Ingresá un descuento válido.");
    }
  }

  function clearForm({ silent = false, keepSaveButtonDisabled = false } = {}) {
    const form = $("saleForm");
    form.reset();
    selectedItems = [];
    activeCoupon = null;
    activeProformaId = null;
    activeProformaData = null;
    editingProformaId = null;

    // No depender únicamente del evento reset: estos valores alimentan estados ocultos,
    // resúmenes y cálculos que deben volver siempre a una venta nueva.
    ["sellerName", "sellerId", "sellerContact", "saleNotes", "productSearch", "saleCouponCode"].forEach(id => {
      if ($(id)) $(id).value = "";
    });
    $("saleDiscountEnabled").checked = false;
    $("saleDiscountType").value = "amount";
    $("saleDiscountValue").value = "0";
    $("shippingIncluded").checked = false;
    $("shippingCost").value = "0";
    $("productSearchQty").value = "1";
    $("paymentMode").value = "full";
    $("paymentMethod").value = "No especificado";
    $("initialPaymentWrap").classList.add("hidden");
    $("createProformaBtn").textContent = "Generar proforma PDF";
    // La etiqueta normal debe prevalecer sobre el HTML que setBusy() guardó temporalmente.
    delete $("createProformaBtn").dataset.originalText;
    $("saveSaleBtn").disabled = Boolean(keepSaveButtonDisabled);
    $("saveSaleBtn").innerHTML = '<span>Registrar venta y generar PDF</span><b>↗</b>';
    delete $("saveSaleBtn").dataset.originalText;
    $("saleCouponStatus").textContent = "Opcional. El cupón no se combina con el descuento adicional general.";
    $("clearSaleCouponBtn").classList.add("hidden");
    clearSaleCustomer();
    renderSearchResults();
    renderCart();
    updateSummaryFields();
    if (!silent) setStatus("Formulario limpio.");
    $("productSearch").focus();
  }

  function addLogoToPdf(doc, x, y, maxWidth, maxHeight) {
    if (logoDataUrl) {
      try {
        const props = doc.getImageProperties(logoDataUrl);
        const ratio = Math.min(maxWidth / props.width, maxHeight / props.height);
        const width = props.width * ratio;
        const height = props.height * ratio;
        let type = "PNG";
        if (logoDataUrl.startsWith("data:image/jpeg")) type = "JPEG";
        if (logoDataUrl.startsWith("data:image/webp")) type = "WEBP";
        doc.addImage(logoDataUrl, type, x + (maxWidth - width) / 2, y + (maxHeight - height) / 2, width, height, undefined, "FAST");
        return true;
      } catch (error) {
        console.warn("No se pudo incrustar el logo en el PDF:", error);
      }
    }
    doc.setFillColor(77, 163, 255);
    doc.roundedRect(x, y + 3, 15, 15, 3, 3, "F");
    doc.setTextColor(6, 17, 31);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text("B", x + 5, y + 13.5);
    doc.setTextColor(245, 249, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(17);
    doc.text("BYTECH", x + 20, y + 11.5);
    doc.setTextColor(164, 184, 207);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.text("COSTA RICA  ·  TECNOLOGÍA Y AUDIO", x + 20, y + 18);
    return false;
  }

  function pdfMoney(value) {
    const amount = Math.round(Number(value) || 0);
    const plain = String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return `CRC ${plain}`;
  }

  // Limpia comillas sueltas que algunos datos importados traen como parte del texto.
  // No modifica los datos originales de Supabase; solo la representación del comprobante.
  function pdfCleanText(value) {
    return String(value ?? "").replace(/[\"“”]/g, "").replace(/[ \t]{2,}/g, " ").trim();
  }

  function buildPdf(sale, options = {}) {
    const isProforma = Boolean(options.isProforma || sale.is_proforma);
    if (!window.jspdf?.jsPDF) throw new Error("No se pudo cargar el generador de PDF. Actualizá la página e intentá de nuevo.");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
    if (typeof doc.autoTable !== "function") throw new Error("No se pudo cargar el componente de tablas del PDF. Revisá tu conexión e intentá de nuevo.");

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const left = 15;
    const right = pageWidth - 15;
    const width = right - left;
    const bottomLimit = pageHeight - 23;
    const items = Array.isArray(sale.bytech_sale_items)
      ? sale.bytech_sale_items
      : (Array.isArray(sale.items) ? sale.items : []);
    const payments = (Array.isArray(sale.bytech_sale_payments) ? [...sale.bytech_sale_payments] : [])
      .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
    const isCancelled = sale.sale_status === "cancelled";
    const isApartado = !isProforma && (
      Boolean(sale.was_apartado) ||
      sale.payment_status === "partial" ||
      payments.length > 1
    );
    const receivedFromHistory = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const finalTotal = Math.max(0, Number(sale.total || 0));
    const paid = Math.max(0, Number(sale.amount_paid ?? (receivedFromHistory > 0 ? receivedFromHistory : finalTotal)));
    // Al anular una venta, Supabase puede llevar el saldo contable a cero. Para el comprobante
    // se muestra el saldo que quedó sin cobrar antes de anular, calculado contra los pagos reales.
    const balance = isCancelled
      ? Math.max(0, finalTotal - paid)
      : Math.max(0, Number(sale.balance_due ?? (finalTotal - paid)));
    const docLabel = isProforma
      ? "PROFORMA · COTIZACIÓN COMERCIAL"
      : (isCancelled ? "COMPROBANTE DE VENTA · ANULADO" : "COMPROBANTE DE VENTA");

    const drawContinuationHeader = (label = "BYTECH COSTA RICA  ·  COMPROBANTE DE VENTA") => {
      doc.setFillColor(7, 11, 20);
      doc.rect(0, 0, pageWidth, 13, "F");
      doc.setTextColor(223, 234, 246);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7);
      doc.text(label, left, 8.5);
    };

    // Cabecera principal: el teléfono se integra aquí y deja de aparecer suelto en el pie.
    doc.setFillColor(7, 11, 20);
    doc.rect(0, 0, pageWidth, 48, "F");
    doc.setFillColor(77, 163, 255);
    doc.rect(0, 47, pageWidth * .68, 1.1, "F");
    doc.setFillColor(128, 101, 255);
    doc.rect(pageWidth * .68, 47, pageWidth * .32, 1.1, "F");
    addLogoToPdf(doc, left, 8, 68, 31);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    doc.setTextColor(158, 190, 222);
    doc.text("BYTECH  ·  +506 6039 9665", left, 43);
    doc.setTextColor(183, 199, 218);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.text(docLabel, right, 13, { align: "right" });
    doc.setTextColor(245, 249, 255);
    doc.setFontSize(13);
    doc.text(String(sale.receipt_number || sale.proforma_number || ""), right, 22, { align: "right" });
    doc.setTextColor(158, 178, 200);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(fmtDate(sale.created_at), right, 30, { align: "right" });
    doc.setTextColor(132, 156, 182);
    doc.setFontSize(6.5);
    doc.text("COSTA RICA  ·  MONEDA CRC", right, 37, { align: "right" });
    if (isCancelled) {
      doc.setTextColor(255, 190, 196);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.text("VENTA ANULADA", right, 43, { align: "right" });
    }

    let y = 57;
    const sectionTitle = (title, subtitle = "") => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(28, 47, 71);
      doc.text(title.toUpperCase(), left, y);
      if (subtitle) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.4);
        doc.setTextColor(118, 136, 158);
        doc.text(subtitle, right, y, { align: "right" });
      }
      doc.setDrawColor(220, 229, 238);
      doc.setLineWidth(.3);
      doc.line(left, y + 2, right, y + 2);
      y += 7;
    };
    const cardField = (label, value, x, atY, maxWidth) => {
      if (!String(value || "").trim()) return;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(5.8);
      doc.setTextColor(118, 136, 158);
      doc.text(label.toUpperCase(), x, atY);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.4);
      doc.setTextColor(39, 55, 75);
      const lines = doc.splitTextToSize(pdfCleanText(value), maxWidth).slice(0, 2);
      doc.text(lines, x, atY + 3.6);
    };
    const ensureSpace = (needed, continuationLabel) => {
      if (y + needed <= bottomLimit) return;
      doc.addPage();
      drawContinuationHeader(continuationLabel);
      y = 21;
    };
    const drawTextPanel = (title, text, variant = "normal") => {
      const clean = pdfCleanText(text);
      if (!clean) return;
      const lines = doc.splitTextToSize(clean, width - 12);
      const panelHeight = Math.max(14, lines.length * 3.6 + 8);
      ensureSpace(panelHeight + 12, isCancelled ? "BYTECH COSTA RICA  ·  VENTA ANULADA" : "BYTECH COSTA RICA  ·  COMPROBANTE DE VENTA");
      sectionTitle(title);
      if (variant === "danger") {
        doc.setFillColor(255, 244, 245);
        doc.setDrawColor(245, 205, 210);
      } else {
        doc.setFillColor(246, 249, 252);
        doc.setDrawColor(229, 235, 242);
      }
      doc.roundedRect(left, y - 2, width, panelHeight, 2, 2, "FD");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.2);
      doc.setTextColor(variant === "danger" ? 105 : 69, variant === "danger" ? 47 : 85, variant === "danger" ? 56 : 103);
      doc.text(lines, left + 6, y + 4);
      y += panelHeight + 4;
    };

    sectionTitle("Información del cliente", "DATOS DEL COMPRADOR");
    const customerValues = [
      ["Cliente", sale.customer_name || "Consumidor final"],
      ["Teléfono", sale.customer_phone],
      ["Identificación", sale.customer_identification],
      ["Correo", sale.customer_email],
      ["Dirección", sale.customer_address]
    ].filter(([, value]) => String(value || "").trim());
    const fieldRows = Math.ceil(customerValues.length / 2);
    const fieldHeight = 11.5;
    const customerBoxHeight = Math.max(18, fieldRows * fieldHeight + 5);
    doc.setFillColor(246, 249, 252);
    doc.setDrawColor(229, 235, 242);
    doc.roundedRect(left, y - 3, width, customerBoxHeight, 2.5, 2.5, "FD");
    customerValues.forEach(([label, value], index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const x = left + 6 + column * (width / 2);
      cardField(label, value, x, y + 3.5 + row * fieldHeight, width / 2 - 13);
    });
    y += customerBoxHeight + 5;

    if (sale.seller_name || sale.seller_identification || sale.seller_contact) {
      sectionTitle("Información del vendedor");
      const sellerLine = [
        sale.seller_name ? `Nombre: ${pdfCleanText(sale.seller_name)}` : "",
        sale.seller_identification ? `Identificación: ${pdfCleanText(sale.seller_identification)}` : "",
        sale.seller_contact ? `Contacto: ${pdfCleanText(sale.seller_contact)}` : ""
      ].filter(Boolean).join("   ·   ");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(61, 79, 100);
      const sellerLines = doc.splitTextToSize(sellerLine, width);
      doc.text(sellerLines, left, y);
      y += Math.max(5, sellerLines.length * 3.5 + 1);
    }

    const continuationDocumentTitle = isProforma ? "BYTECH COSTA RICA  ·  PROFORMA COMERCIAL" : "BYTECH COSTA RICA  ·  COMPROBANTE DE VENTA";
    ensureSpace(17, continuationDocumentTitle);
    const hasItemDiscounts = items.some(item =>
      Number(item.product_discount_total || 0) + Number(item.item_discount_total || 0) > 0.009
    );
    sectionTitle("Detalle de productos", `${items.length} ${items.length === 1 ? "línea" : "líneas"}`);
    const tableRows = items.map(item => {
      const quantity = Number(item.quantity || 0);
      const regularUnit = Number(item.unit_regular_price ?? item.unit_price ?? 0);
      const discountTotal = Number(item.product_discount_total || 0) + Number(item.item_discount_total || 0);
      const detail = [
        pdfCleanText(item.product_name || "Producto"),
        item.product_brand ? `Marca: ${pdfCleanText(item.product_brand)}` : "",
        item.product_code ? `Código: ${pdfCleanText(item.product_code)}` : ""
      ].filter(Boolean).join("\n");
      const specialDiscount = Number(item.item_discount_total || 0);
      const notes = [];
      if (specialDiscount > .009) {
        notes.push(`Descuento especial: ${item.item_discount_type === "percent" ? `${Number(item.item_discount_value || 0)}%` : pdfMoney(item.item_discount_value || 0)}`);
      }
      if (item.item_discount_type === "percent" && Number(item.item_discount_value || 0) >= 100) notes.push("REGALÍA");
      const row = [
        [detail, ...notes].filter(Boolean).join("\n"),
        String(quantity),
        pdfMoney(regularUnit)
      ];
      if (hasItemDiscounts) row.push(discountTotal > .009 ? `- ${pdfMoney(discountTotal)}` : "—");
      row.push(pdfMoney(item.line_total ?? Math.max(0, Number(item.unit_price || 0) * quantity - specialDiscount)));
      return row;
    });
    doc.autoTable({
      startY: y,
      head: [hasItemDiscounts
        ? ["PRODUCTO / DESCRIPCIÓN", "CANT.", "PRECIO UNITARIO", "DESCUENTO", "TOTAL LÍNEA"]
        : ["PRODUCTO / DESCRIPCIÓN", "CANT.", "PRECIO UNITARIO", "TOTAL LÍNEA"]
      ],
      body: tableRows,
      theme: "striped",
      margin: { left, right: pageWidth - right, bottom: 23 },
      tableWidth: width,
      styles: {
        font: "helvetica", fontSize: 6.8,
        cellPadding: { top: 2.1, right: 1.5, bottom: 2.1, left: 1.5 },
        textColor: [47, 64, 83], lineColor: [229, 235, 242], lineWidth: .15,
        overflow: "linebreak", valign: "middle", minCellHeight: 7
      },
      headStyles: { fillColor: [10, 24, 42], textColor: [235, 243, 252], fontStyle: "bold", fontSize: 6.1, cellPadding: { top: 2.3, right: 1.2, bottom: 2.3, left: 1.2 } },
      alternateRowStyles: { fillColor: [247, 250, 253] },
      columnStyles: hasItemDiscounts ? {
        0: { cellWidth: 74, halign: "left", fontSize: 6.6 },
        1: { cellWidth: 11, halign: "center", fontSize: 6.2 },
        2: { cellWidth: 25, halign: "right", fontSize: 6.1, overflow: "ellipsize", cellPadding: { top: 2, right: 1.2, bottom: 2, left: 1.2 } },
        3: { cellWidth: 30, halign: "right", fontSize: 6.1, overflow: "ellipsize", cellPadding: { top: 2, right: 1.2, bottom: 2, left: 1.2 } },
        4: { cellWidth: 40, halign: "right", fontSize: 6.2, fontStyle: "bold", overflow: "ellipsize", cellPadding: { top: 2, right: 1.2, bottom: 2, left: 1.2 } }
      } : {
        0: { cellWidth: 99, halign: "left", fontSize: 6.6 },
        1: { cellWidth: 12, halign: "center", fontSize: 6.2 },
        2: { cellWidth: 32, halign: "right", fontSize: 6.2, overflow: "ellipsize" },
        3: { cellWidth: 37, halign: "right", fontSize: 6.2, fontStyle: "bold", overflow: "ellipsize" }
      },
      didDrawPage: () => {
        if (doc.internal.getCurrentPageInfo().pageNumber > 1) drawContinuationHeader(continuationDocumentTitle);
      }
    });
    y = doc.lastAutoTable.finalY + 6;

    // Resumen comercial simplificado: monto base, solo descuentos aplicables, envío y total.
    // Se eliminan subtotales intermedios para que el cliente identifique el importe final de inmediato.
    const summaryWidth = 112;
    const summaryX = right - summaryWidth;
    const saleGross = Number(sale.subtotal ?? sale.total ?? 0);
    const productDiscount = Math.max(0, Number(sale.product_discount_total || 0));
    const couponDiscount = Math.max(0, Number(sale.coupon_discount_total || 0));
    const extraSaleDiscount = Math.max(0, Number(sale.sale_discount_total || 0) - couponDiscount);
    const shippingIncluded = Boolean(sale.shipping_included);
    const shippingCost = shippingIncluded ? Math.max(0, Number(sale.shipping_cost || 0)) : 0;
    const summaryRows = [["Monto", pdfMoney(saleGross)]];
    if (productDiscount > .009) summaryRows.push(["Descuentos por producto", `− ${pdfMoney(productDiscount)}`]);
    if (extraSaleDiscount > .009) summaryRows.push(["Descuento adicional", `− ${pdfMoney(extraSaleDiscount)}`]);
    if (couponDiscount > .009) summaryRows.push(["Descuento por cupón", `− ${pdfMoney(couponDiscount)}`]);
    if (shippingIncluded) summaryRows.push(["Envío", shippingCost > .009 ? pdfMoney(shippingCost) : "Gratis"]);

    const summaryEstimatedHeight = 12 + summaryRows.length * 6.1;
    if (y + summaryEstimatedHeight > bottomLimit) {
      doc.addPage();
      drawContinuationHeader(continuationDocumentTitle);
      y = 21;
    }
    doc.autoTable({
      startY: y,
      head: [["DETALLE", "MONTO"]],
      body: summaryRows,
      foot: [[isCancelled ? "TOTAL ANULADO" : "TOTAL", pdfMoney(finalTotal)]],
      showFoot: "lastPage",
      tableWidth: summaryWidth,
      margin: { left: summaryX, right: pageWidth - right, bottom: 23 },
      theme: "plain",
      styles: { font: "helvetica", fontSize: 7.1, cellPadding: { top: 2.5, right: 2, bottom: 2.5, left: 2 }, textColor: [47, 64, 83], lineWidth: 0, overflow: "linebreak", valign: "middle" },
      headStyles: { fillColor: [239, 244, 249], textColor: [36, 54, 75], fontStyle: "bold", fontSize: 6.6, cellPadding: { top: 2.8, right: 2, bottom: 2.8, left: 2 } },
      bodyStyles: { minCellHeight: 5.5 },
      footStyles: { fillColor: [8, 20, 36], textColor: [245, 249, 255], fontStyle: "bold", fontSize: 8.1, cellPadding: { top: 3, right: 2, bottom: 3, left: 2 } },
      columnStyles: { 0: { cellWidth: 68, halign: "left", fontSize: 6.7 }, 1: { cellWidth: 44, halign: "right", fontSize: 6.4, fontStyle: "bold", overflow: "ellipsize" } },
      didDrawPage: () => {
        if (doc.internal.getCurrentPageInfo().pageNumber > 1) drawContinuationHeader(continuationDocumentTitle);
      }
    });
    y = doc.lastAutoTable.finalY + 6;

    if (isProforma) {
      ensureSpace(30, continuationDocumentTitle);
      doc.setFillColor(246, 249, 252);
      doc.setDrawColor(229, 235, 242);
      doc.roundedRect(left, y, width, 25, 2, 2, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.2);
      doc.setTextColor(117, 135, 155);
      doc.text("VIGENCIA DE LA COTIZACIÓN", left + 5, y + 6);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(42, 60, 81);
      doc.text(sale.expires_at ? `Hasta ${sale.expires_at}` : "Máximo 3 días naturales desde su emisión", left + 5, y + 13);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.2);
      doc.setTextColor(125, 91, 97);
      doc.text("Cotización comercial: no es factura ni reserva existencias.", left + 5, y + 20);
      y += 29;
    } else {
      // La primera página únicamente muestra el método de pago. Abonos y saldos se detallan
      // exclusivamente en la página siguiente cuando la venta fue registrada como apartado.
      ensureSpace(18, continuationDocumentTitle);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.2);
      doc.setTextColor(117, 135, 155);
      doc.text("MÉTODO DE PAGO", left, y + 1);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(42, 60, 81);
      doc.text(String(sale.payment_method || "No especificado"), left, y + 6);
      y += 12;
    }

    // Observaciones y motivo de anulación pertenecen a la primera parte del documento;
    // nunca se dibujan debajo del cuadro de saldo de la página de pagos.
    if (!isProforma && isCancelled) {
      const cancellationText = [
        sale.cancellation_reason ? `Motivo: ${sale.cancellation_reason}` : "Motivo: Sin motivo indicado",
        sale.cancelled_at ? `Anulada el: ${fmtDate(sale.cancelled_at)}` : ""
      ].filter(Boolean).join("\n");
      drawTextPanel("Anulación de la venta", cancellationText, "danger");
    }
    if (sale.notes) drawTextPanel("Observaciones", sale.notes);
    if (isProforma) {
      // Observaciones de una proforma también quedan antes del pie de página.
    }

    if (isApartado) {
      // Segunda página independiente: resumen de saldos en la parte superior y luego el
      // historial tabular. No se comparte el cursor Y con las observaciones de la primera página.
      doc.addPage();
      drawContinuationHeader("BYTECH COSTA RICA  ·  HISTORIAL DE PAGOS Y ABONOS");
      let paymentY = 22;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(28, 47, 71);
      doc.text("HISTORIAL DE PAGOS Y ABONOS", left, paymentY);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(118, 136, 158);
      const paymentSubtitle = `${sale.receipt_number || "Venta"}  ·  ${sale.customer_name || "Consumidor final"}`;
      const paymentSubtitleLines = doc.splitTextToSize(paymentSubtitle, width);
      doc.text(paymentSubtitleLines.slice(0, 1), left, paymentY + 6);
      doc.setDrawColor(220, 229, 238);
      doc.line(left, paymentY + 9, right, paymentY + 9);
      paymentY += 16;

      const cardGap = 4;
      const cardWidth = (width - cardGap * 2) / 3;
      const balanceCards = [
        { label: "TOTAL DE LA VENTA", value: pdfMoney(finalTotal), color: [28, 47, 71] },
        { label: "TOTAL ABONADO", value: pdfMoney(paid), color: [37, 112, 86] },
        { label: isCancelled ? "SALDO ANULADO" : "SALDO PENDIENTE", value: pdfMoney(balance), color: isCancelled ? [160, 62, 73] : [37, 92, 132] }
      ];
      balanceCards.forEach((card, index) => {
        const x = left + index * (cardWidth + cardGap);
        doc.setFillColor(246, 249, 252);
        doc.setDrawColor(229, 235, 242);
        doc.roundedRect(x, paymentY, cardWidth, 21, 2, 2, "FD");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(5.8);
        doc.setTextColor(91, 108, 126);
        doc.text(card.label, x + 4, paymentY + 7);
        doc.setFontSize(8.2);
        doc.setTextColor(...card.color);
        doc.text(card.value, x + 4, paymentY + 15);
      });
      paymentY += 29;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.2);
      doc.setTextColor(28, 47, 71);
      doc.text("MOVIMIENTOS REGISTRADOS", left, paymentY);
      paymentY += 4;

      const paymentRows = payments.length ? payments.map(payment => [
        fmtDate(payment.created_at),
        payment.is_initial ? "Abono inicial" : "Abono",
        payment.payment_method || sale.payment_method || "No especificado",
        payment.reference || payment.notes || "—",
        pdfMoney(payment.amount)
      ]) : (paid > .009 ? [[fmtDate(sale.created_at), "Abono inicial", sale.payment_method || "No especificado", "Registro inicial", pdfMoney(paid)]] : []);
      doc.autoTable({
        startY: paymentY,
        head: [["FECHA", "TIPO", "MÉTODO", "REFERENCIA / OBSERVACIÓN", "MONTO"]],
        body: paymentRows,
        theme: "striped",
        margin: { left, right: pageWidth - right, bottom: 23 },
        styles: {
          font: "helvetica", fontSize: 6.8, cellPadding: 2.3,
          textColor: [47, 64, 83], lineColor: [229, 235, 242], lineWidth: .15,
          overflow: "linebreak", valign: "middle", minCellHeight: 7
        },
        headStyles: { fillColor: [10, 24, 42], textColor: [235, 243, 252], fontStyle: "bold", fontSize: 6.2, cellPadding: 2.5 },
        alternateRowStyles: { fillColor: [247, 250, 253] },
        columnStyles: {
          0: { cellWidth: 31 },
          1: { cellWidth: 25 },
          2: { cellWidth: 31 },
          3: { cellWidth: 67, halign: "left" },
          4: { cellWidth: 25, halign: "right", fontStyle: "bold" }
        },
        didDrawPage: () => drawContinuationHeader("BYTECH COSTA RICA  ·  HISTORIAL DE PAGOS Y ABONOS")
      });
      if (!paymentRows.length) {
        const noPaymentsY = doc.lastAutoTable?.finalY || paymentY;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(118, 136, 158);
        doc.text("No hay movimientos de pago registrados.", left, noPaymentsY + 7);
      }
    }

    // Pie de página discreto: el contacto ya está integrado en la cabecera.
    const totalPages = doc.internal.getNumberOfPages();
    for (let page = 1; page <= totalPages; page += 1) {
      doc.setPage(page);
      doc.setDrawColor(223, 230, 238);
      doc.setLineWidth(.25);
      doc.line(left, pageHeight - 17, right, pageHeight - 17);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.8);
      doc.setTextColor(54, 75, 98);
      const footerText = isProforma
        ? "COTIZACIÓN COMERCIAL · NO ES FACTURA"
        : (isCancelled ? "REGISTRO DE VENTA ANULADA · BYTECH" : "GRACIAS POR ELEGIR BYTECH");
      doc.text(footerText, left, pageHeight - 10.5);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.8);
      doc.setTextColor(83, 103, 125);
      doc.text(`${page} / ${totalPages}`, right, pageHeight - 10.5, { align: "right" });
    }
    return doc;
  }

  function pdfFilename(sale) {
    const safe = String(sale.receipt_number || sale.proforma_number || "venta").replace(/[^a-z0-9-]/gi, "-");
    return `Bytech-${safe}.pdf`;
  }

  function downloadPdf(sale, options = {}) {
    const doc = buildPdf(sale, options);
    doc.save(pdfFilename(sale));
  }

  async function getReceiptFunctionError(error) {
    const context = error?.context;
    if (context && typeof context.clone === "function") {
      try {
        const responseBody = await context.clone().json();
        if (responseBody?.error) return String(responseBody.error);
        if (responseBody?.message) return String(responseBody.message);
      } catch (_) {
        // La respuesta puede no ser JSON cuando falla la conexión o el preflight CORS.
      }
    }

    const message = String(error?.message || error || "Error desconocido.");
    const errorName = String(error?.name || "");
    if (errorName === "FunctionsFetchError" || /Failed to send a request to the Edge Function/i.test(message)) {
      return "No se pudo conectar con la función send-receipt de Supabase. Revisá que esté desplegada en este mismo proyecto y que su CORS permita las solicitudes del navegador. La venta ya quedó registrada; podés reenviar el comprobante desde Reportes cuando se corrija la conexión.";
    }
    if (errorName === "FunctionsRelayError") {
      return "Supabase no pudo dirigir la solicitud a send-receipt. Verificá que la función esté desplegada y revisá sus registros en Edge Functions → send-receipt → Logs.";
    }
    if (errorName === "FunctionsHttpError") {
      return `La función send-receipt respondió con un error: ${message}. Revisá sus registros en Supabase → Edge Functions → send-receipt → Logs.`;
    }
    return message;
  }

  async function sendReceiptEmail(sale, button = null) {
    if (!sale.customer_email) throw new Error("Esta venta no tiene correo de cliente registrado.");
    const doc = buildPdf(sale);
    const dataUri = doc.output("datauristring");
    const pdfBase64 = dataUri.slice(dataUri.indexOf(",") + 1);
    if (!pdfBase64 || pdfBase64.length > 7_000_000) throw new Error("El PDF está vacío o supera el tamaño permitido para el envío.");
    const items = Array.isArray(sale.bytech_sale_items) ? sale.bytech_sale_items : (Array.isArray(sale.items) ? sale.items : []);
    const emailItems = items.slice(0, 50).map(item => ({
      name: item.product_name || "Producto",
      code: item.product_code || "",
      quantity: Number(item.quantity || 0),
      lineTotal: Number(item.line_total || 0),
      isGift: (item.item_discount_type === "percent" && Number(item.item_discount_value || 0) >= 100) ||
        (Number(item.item_discount_total || 0) > 0 && Number(item.line_total || 0) <= 0)
    }));
    setBusy(button, true, "Enviando…");
    try {
      const { data, error } = await db.functions.invoke("send-receipt", {
        body: {
          recipient: sale.customer_email,
          customerName: sale.customer_name,
          receiptNumber: sale.receipt_number,
          createdAt: sale.created_at,
          paymentMethod: sale.payment_method,
          subtotal: Number(sale.subtotal || 0),
          discountTotal: Number(sale.product_discount_total || 0) + Number(sale.sale_discount_total || 0),
          shippingIncluded: Boolean(sale.shipping_included),
          shippingCost: Number(sale.shipping_cost || 0),
          total: Number(sale.total || 0),
          items: emailItems,
          filename: pdfFilename(sale),
          pdfBase64
        }
      });
      if (error) throw new Error(await getReceiptFunctionError(error));
      const deliveryId = data?.id || data?.data?.id || null;
      const sentAt = new Date().toISOString();
      sale.email_sent_at = sentAt;
      sale.email_delivery_id = deliveryId;
      const { error: updateError } = await db.from("bytech_sales")
        .update({ email_sent_at: sentAt, email_delivery_id: deliveryId })
        .eq("id", sale.id);
      if (updateError) {
        console.warn("El proveedor aceptó el correo, pero no se pudo actualizar el estado en el historial:", updateError);
        return { ...(data || {}), trackingWarning: updateError.message || "No se pudo actualizar el registro del correo." };
      }
      return data;
    } finally {
      setBusy(button, false);
    }
  }

  function setInlineCustomerStatus(message, type = "") {
    const node = $("customerLookupStatus");
    node.textContent = message;
    node.className = `sales-customer-lookup-status${type ? ` ${type}` : ""}`;
  }

  function clearSaleCustomer() {
    invalidateLoadedProforma();
    if (activeCoupon) clearSaleCoupon();
    selectedCustomer = null;
    $("customerRecordId").value = "";
    $("customerRecordSelect").value = "";
    $("customerId").value = "";
    $("customerIdentification").value = "";
    $("customerName").value = "";
    $("customerPhone").value = "";
    $("customerEmail").value = "";
    $("customerAddress").value = "";
    $("customerSearchPanel").classList.remove("hidden");
    $("customerSelectedCard").classList.add("hidden");
    $("customerSearchResults").innerHTML = "";
    $("customerSearchResults").classList.add("hidden");
    $("goToCustomersBtn").classList.add("hidden");
    setInlineCustomerStatus("No se seleccionó un cliente. Podés continuar como venta ocasional.");
    updateSummaryFields();
  }

  function renderCustomerMatches(matches) {
    const host = $("customerSearchResults");
    if (!matches.length) {
      host.innerHTML = '<p class="sales-empty-state sales-customer-no-results">No encontramos coincidencias con esos datos.</p>';
      host.classList.remove("hidden");
      return;
    }
    host.innerHTML = matches.map(customer => {
      const details = [
        customer.identification ? `ID ${esc(customer.identification)}` : "Sin identificación",
        customer.phone ? esc(customer.phone) : "",
        customer.email ? esc(customer.email) : ""
      ].filter(Boolean).join(" · ");
      return `<article class="sales-customer-result">
        <div class="sales-customer-result-copy"><strong>${esc(customer.name)}</strong><small>${details || "Sin datos adicionales"}</small>${customer.address ? `<small>${esc(customer.address)}</small>` : ""}</div>
        <button type="button" data-pick-customer="${esc(customer.id)}">Seleccionar</button>
      </article>`;
    }).join("");
    host.classList.remove("hidden");
  }

  function fillSaleCustomer(customer) {
    if (activeCoupon) clearSaleCoupon();
    selectedCustomer = customer || null;
    $("customerRecordId").value = customer?.id || "";
    $("customerRecordSelect").value = customer?.id || "";
    $("customerIdentification").value = customer?.identification || "";
    $("customerName").value = customer?.name || "";
    $("customerPhone").value = customer?.phone || "";
    $("customerEmail").value = customer?.email || "";
    $("customerAddress").value = customer?.address || "";
    $("customerId").value = "";
    $("customerSearchPanel").classList.add("hidden");
    $("customerSearchResults").classList.add("hidden");
    $("customerSearchResults").innerHTML = "";
    $("goToCustomersBtn").classList.add("hidden");
    $("customerSelectedCard").classList.remove("hidden");
    $("selectedCustomerName").textContent = customer?.name || "—";
    $("selectedCustomerIdentification").textContent = customer?.identification ? `Identificación: ${customer.identification}` : "Sin identificación";
    $("selectedCustomerContact").textContent = [customer?.phone, customer?.email].filter(Boolean).join(" · ") || "Sin teléfono ni correo";
    $("selectedCustomerAddress").textContent = customer?.address || "Sin dirección registrada";
    setInlineCustomerStatus("Cliente vinculado a esta venta.", "success");
    updateSummaryFields();
  }

  async function lookupSaleCustomer() {
    const lookup = $("customerId").value.trim();
    const normalized = normalizeIdentification(lookup);
    const term = lookup.toLocaleLowerCase("es");
    const token = ++customerLookupToken;
    if (lookup.length < 2 && normalized.length < 2) {
      setInlineCustomerStatus("Escribí al menos 2 caracteres para buscar.");
      $("customerSearchResults").classList.add("hidden");
      return null;
    }
    const button = $("customerLookupBtn");
    setBusy(button, true, "Buscando…");
    $("goToCustomersBtn").classList.add("hidden");
    $("customerSearchResults").classList.add("hidden");
    setInlineCustomerStatus("Buscando coincidencias en el directorio…");
    try {
      const localMatches = customersCache.filter(customer => customer.is_active !== false && (
        String(customer.name || "").toLocaleLowerCase("es").includes(term) ||
        String(customer.identification || "").toLocaleLowerCase("es").includes(term) ||
        String(customer.phone || "").toLocaleLowerCase("es").includes(term) ||
        String(customer.email || "").toLocaleLowerCase("es").includes(term) ||
        (normalized && String(customer.identification_normalized || normalizeIdentification(customer.identification)).includes(normalized))
      ));

      const safeTerm = lookup.replace(/[%,_]/g, " ").trim();
      const customerFields = "id,identification,identification_normalized,name,phone,email,address,notes,is_active,created_at,updated_at";
      const queries = [];
      if (normalized.length >= 2) {
        queries.push(db.from("bytech_customers").select(customerFields).eq("is_active", true).ilike("identification_normalized", `%${normalized}%`).limit(12));
      }
      if (safeTerm.length >= 2) {
        queries.push(db.from("bytech_customers").select(customerFields).eq("is_active", true).ilike("name", `%${safeTerm}%`).limit(12));
        queries.push(db.from("bytech_customers").select(customerFields).eq("is_active", true).ilike("identification", `%${safeTerm}%`).limit(12));
        queries.push(db.from("bytech_customers").select(customerFields).eq("is_active", true).ilike("phone", `%${safeTerm}%`).limit(12));
      }
      const remoteResults = await Promise.all(queries);
      if (token !== customerLookupToken) return null;
      const merged = new Map(localMatches.map(customer => [customer.id, customer]));
      for (const result of remoteResults) {
        if (result.error) throw result.error;
        for (const customer of result.data || []) merged.set(customer.id, customer);
      }
      const matches = [...merged.values()].filter(customer => customer.is_active !== false);
      const exactId = normalized.length >= 3 ? matches.find(customer => customer.identification_normalized === normalized) : null;
      matches.sort((a, b) => {
        if (exactId && a.id === exactId.id) return -1;
        if (exactId && b.id === exactId.id) return 1;
        return String(a.name || "").localeCompare(String(b.name || ""), "es");
      });
      const knownIds = new Set(customersCache.map(item => item.id));
      customersCache = [...customersCache, ...matches.filter(item => !knownIds.has(item.id))];
      renderCustomerMatches(matches.slice(0, 12));
      if (!matches.length) {
        setInlineCustomerStatus("No hay clientes coincidentes. Podés registrarlo desde el panel Clientes.");
        $("goToCustomersBtn").classList.remove("hidden");
      } else {
        setInlineCustomerStatus(`${matches.length} ${matches.length === 1 ? "coincidencia" : "coincidencias"}. Seleccioná la ficha correcta para vincularla.`, "success");
      }
      return matches;
    } catch (error) {
      if (token === customerLookupToken) setInlineCustomerStatus(error.message || "No se pudo consultar el cliente.", "error");
      throw error;
    } finally {
      if (token === customerLookupToken) setBusy(button, false);
    }
  }

  async function saveCustomerRecord(customer, customerId = "") {
    const name = String(customer.name || "").trim();
    if (!name) throw new Error("El nombre del cliente es obligatorio para guardar su ficha.");
    const payload = {
      identification: String(customer.identification || "").trim(),
      name,
      phone: String(customer.phone || "").trim(),
      email: String(customer.email || "").trim(),
      address: String(customer.address || "").trim(),
      notes: String(customer.notes || "").trim(),
      is_active: customer.is_active !== false,
      updated_by: currentUser.id
    };
    if (customerId) {
      const { data, error } = await db.from("bytech_customers").update(payload).eq("id", customerId)
        .select("id,identification,identification_normalized,name,phone,email,address,notes,is_active,created_at,updated_at").single();
      if (error) throw error;
      return data;
    }
    payload.created_by = currentUser.id;
    const { data, error } = await db.from("bytech_customers").insert(payload)
      .select("id,identification,identification_normalized,name,phone,email,address,notes,is_active,created_at,updated_at").single();
    if (error) {
      if (error.code === "23505") throw new Error("Ya existe un cliente con esa identificación. Buscalo para modificar su ficha.");
      throw error;
    }
    return data;
  }

  async function loadCustomers() {
    const { data, error } = await db.from("bytech_customers")
      .select("id,identification,identification_normalized,name,phone,email,address,notes,is_active,created_at,updated_at")
      .order("name", { ascending: true }).limit(2000);
    if (error) throw error;
    customersCache = data || [];
    $("customersCountBadge").textContent = String(customersCache.length);
    renderCustomers();
    const selectedId = selectedCustomer?.id || $("customerRecordId").value || "";
    $("customerRecordSelect").innerHTML = '<option value="">Sin cliente registrado / consumidor ocasional</option>' + customersCache
      .filter(customer => customer.is_active !== false)
      .map(customer => `<option value="${esc(customer.id)}">${esc(customer.name)}${customer.identification ? ` · ${esc(customer.identification)}` : ""}</option>`).join("");
    $("customerRecordSelect").value = selectedId;
  }

  function renderCustomers() {
    const query = $("customersSearch").value.trim().toLocaleLowerCase("es");
    const active = customersCache.filter(customer => customer.is_active !== false);
    const filtered = active.filter(customer => [customer.name, customer.identification, customer.phone, customer.email, customer.address]
      .join(" ").toLocaleLowerCase("es").includes(query));
    $("customersListSummary").textContent = `${active.length} ${active.length === 1 ? "cliente activo" : "clientes activos"}${query ? ` · ${filtered.length} coincidencias` : ""}`;
    if (!filtered.length) {
      $("customersList").innerHTML = '<p class="sales-empty-state">No hay clientes que coincidan con la búsqueda.</p>';
      return;
    }
    $("customersList").innerHTML = filtered.map(customer => `
      <article class="sales-customer-row">
        <div><strong>${esc(customer.name)}</strong><small>${customer.identification ? `ID: ${esc(customer.identification)} · ` : "Sin identificación · "}${esc(customer.phone || "Sin teléfono")}${customer.email ? ` · ${esc(customer.email)}` : ""}</small></div>
        <button type="button" data-edit-customer="${esc(customer.id)}">Editar</button>
      </article>`).join("");
  }

  function resetCustomerForm() {
    $("customerForm").reset();
    $("editCustomerId").value = "";
    $("customerEditorTitle").textContent = "Registrar cliente";
    $("saveCustomerBtn").textContent = "Guardar cliente";
  }

  function editCustomer(customerId) {
    const customer = customersCache.find(item => item.id === customerId);
    if (!customer) return;
    $("editCustomerId").value = customer.id;
    $("clientIdentification").value = customer.identification || "";
    $("clientName").value = customer.name || "";
    $("clientPhone").value = customer.phone || "";
    $("clientEmail").value = customer.email || "";
    $("clientAddress").value = customer.address || "";
    $("clientNotes").value = customer.notes || "";
    $("customerEditorTitle").textContent = "Editar cliente";
    $("saveCustomerBtn").textContent = "Guardar cambios";
    $("clientName").focus();
  }

  async function submitCustomerForm(event) {
    event.preventDefault();
    const button = $("saveCustomerBtn");
    setBusy(button, true, "Guardando…");
    const customerId = $("editCustomerId").value.trim();
    try {
      const saved = await saveCustomerRecord({
        identification: $("clientIdentification").value,
        name: $("clientName").value,
        phone: $("clientPhone").value,
        email: $("clientEmail").value,
        address: $("clientAddress").value,
        notes: $("clientNotes").value,
        is_active: true
      }, customerId);
      await loadCustomers();
      resetCustomerForm();
      setStatus(customerId ? "Cliente actualizado correctamente." : "Cliente registrado correctamente.", "success");
      if (selectedCustomer?.id === saved.id) fillSaleCustomer(saved);
    } catch (error) {
      setStatus(error.message || "No se pudo guardar el cliente.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  async function loadReportSales() {
    const list = $("salesInvoiceList");
    if (list) list.innerHTML = '<p class="sales-empty-state">Consultando historial de facturas…</p>';
    const selectFields = "id,customer_id,receipt_number,created_at,customer_name,customer_identification,customer_email,customer_phone,customer_address,seller_name,seller_identification,seller_contact,payment_method,notes,subtotal,subtotal_after_product_discount,product_discount_total,sale_discount_total,shipping_included,shipping_cost,total,email_sent_at,email_delivery_id,sale_status,cancelled_at,cancelled_by,cancellation_reason,amount_paid,balance_due,payment_status,was_apartado,coupon_code,coupon_discount_total,bytech_sale_items(id,product_id,product_code,product_name,product_brand,quantity,unit_price,unit_regular_price,product_discount_total,item_discount_type,item_discount_value,item_discount_total,line_total),bytech_sale_payments(id,amount,payment_method,reference,notes,is_initial,created_at)";
    const pageSize = 1000;
    const allRows = [];
    let offset = 0;
    reportTruncated = false;
    while (true) {
      const { data, error } = await db.from("bytech_sales")
        .select(selectFields)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      const page = data || [];
      allRows.push(...page);
      if (page.length < pageSize) break;
      offset += pageSize;
      if (allRows.length % 5000 === 0) setStatus(`Cargando facturas… ${allRows.length.toLocaleString("es-CR")} registros consultados.`, "");
    }
    reportSalesAll = allRows;
    $("invoiceCountBadge").textContent = String(reportSalesAll.length);
    renderReport();
    renderInvoiceList();
    renderApartados();
  }

  async function refreshCommercialDataAfterSave() {
    // Dos fases: primero los datos maestros; después los documentos que dependen de ellos.
    // Así los selectores de clientes/productos y los reportes nunca quedan con referencias viejas.
    const firstPass = await Promise.allSettled([loadProducts(), loadCustomers()]);
    const secondPass = await Promise.allSettled([loadReportSales(), loadProformas(), loadCoupons()]);
    const errors = [...firstPass, ...secondPass]
      .filter(result => result.status === "rejected")
      .map(result => result.reason?.message || "No se pudo actualizar uno de los módulos.");

    // Recalcular también el panel de venta y el resumen lateral, aunque alguna pestaña no esté abierta.
    // Las funciones conservan los filtros de búsqueda actuales de cada listado.
    try {
      renderSearchResults();
      renderCart();
      updateSummaryFields();
    } catch (renderError) {
      errors.push(renderError?.message || "No se pudo redibujar el formulario de venta.");
    }
    return [...new Set(errors)];
  }

  // Compatibilidad con botones/atajos de versiones anteriores del panel.
  // La implementación oficial se mantiene dentro de este módulo.
  window.reportSales = (...args) => loadReportSales(...args);
  window.loadBytechSalesReport = window.reportSales;
  if (typeof window.reportSales === "function") { window.reportSalesReady = true; }

  function breakdownMarkup(entries, total, formatter = value => String(value)) {
    if (!entries.length) return '<span class="sales-breakdown-empty">No hay datos para este período.</span>';
    return entries.map(([label, amount]) => {
      const percentage = total ? Math.max(2, amount / total * 100) : 0;
      return `<div class="sales-breakdown-row"><span>${esc(label)}</span><strong>${esc(formatter(amount))}</strong><div class="sales-breakdown-bar"><i style="width:${percentage.toFixed(1)}%"></i></div></div>`;
    }).join("");
  }

  function costaRicaDateParts(value) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Costa_Rica", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date(value));
    const get = type => parts.find(part => part.type === type)?.value || "00";
    return { year: get("year"), month: get("month"), day: get("day") };
  }

  function saleLocalDateKey(sale) {
    const date = costaRicaDateParts(sale.created_at);
    return `${date.year}-${date.month}-${date.day}`;
  }

  function getReportPeriodSales() {
    const from = $("reportFrom").value;
    const to = $("reportTo").value;
    if (from && to && from > to) throw new Error("La fecha inicial del análisis no puede ser posterior a la fecha final.");
    return reportSalesAll.filter(sale => {
      const key = saleLocalDateKey(sale);
      return (!from || key >= from) && (!to || key <= to);
    });
  }

  function renderInvoiceList() {
    const query = $("invoiceSearch").value.trim().toLocaleLowerCase("es");
    const statusFilter = $("invoiceStatusFilter").value;
    const from = $("invoiceFrom").value;
    const to = $("invoiceTo").value;
    if (from && to && from > to) {
      $("invoiceTo").setCustomValidity("La fecha hasta debe ser igual o posterior a la fecha desde.");
      $("invoiceTo").reportValidity();
      return;
    }
    $("invoiceTo").setCustomValidity("");

    const filtered = reportSalesAll.filter(sale => {
      const status = sale.sale_status || "completed";
      if (statusFilter !== "all" && status !== statusFilter) return false;
      const dateKey = saleLocalDateKey(sale);
      if (from && dateKey < from) return false;
      if (to && dateKey > to) return false;
      const itemsText = (sale.bytech_sale_items || []).map(item => `${item.product_name || ""} ${item.product_code || ""} ${item.product_id || ""}`).join(" ");
      const haystack = [sale.id, sale.receipt_number, sale.customer_name, sale.customer_identification, sale.customer_email, sale.customer_phone, sale.seller_name, sale.cancellation_reason, sale.payment_method, itemsText].join(" ").toLocaleLowerCase("es");
      return !query || haystack.includes(query);
    });

    $("invoiceResultsSummary").textContent = `Mostrando ${filtered.length.toLocaleString("es-CR")} de ${reportSalesAll.length.toLocaleString("es-CR")} facturas`;
    const applied = [];
    if (query) applied.push(`Búsqueda: “${query}”`);
    if (from || to) applied.push(`${from || "Inicio"} – ${to || "Actualidad"}`);
    if (statusFilter !== "all") applied.push(statusFilter === "completed" ? "Completadas" : "Anuladas");
    $("invoiceFilterState").textContent = applied.length ? applied.join(" · ") : "Sin filtros aplicados";

    if (!filtered.length) {
      $("salesInvoiceList").innerHTML = '<p class="sales-empty-state">No se encontraron facturas con esos criterios. Probá cambiar las fechas o limpiar los filtros.</p>';
    } else {
      $("salesInvoiceList").innerHTML = filtered.map(sale => {
        const itemUnits = (sale.bytech_sale_items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0);
        const isCancelled = sale.sale_status === "cancelled";
        const emailTag = sale.email_sent_at ? "Correo enviado" : (sale.customer_email ? "Correo pendiente" : "Sin correo");
        const emailButton = !isCancelled && sale.customer_email ? `<button type="button" data-report-action="email" data-sale-id="${esc(sale.id)}">${sale.email_sent_at ? "Reenviar correo" : "Enviar correo"}</button>` : "";
        const cancelButton = !isCancelled ? `<button class="sales-cancel-button" type="button" data-report-action="cancel" data-sale-id="${esc(sale.id)}">Anular venta</button>` : "";
        const paymentStatus = sale.payment_status || "paid";
        const paymentTag = !isCancelled && paymentStatus === "partial"
          ? '<span class="sales-status-tag pending">Apartado con saldo</span>'
          : (!isCancelled && sale.was_apartado ? '<span class="sales-status-tag completed">Apartado pagado</span>' : "");
        const statusTag = isCancelled ? '<span class="sales-status-tag cancelled">Anulada</span>' : '<span class="sales-status-tag completed">Completada</span>';
        const cancellationInfo = isCancelled ? `<small class="sales-cancellation-detail">Anulada ${sale.cancelled_at ? `el ${esc(fmtDate(sale.cancelled_at))}` : ""} · Motivo: ${esc(sale.cancellation_reason || "No indicado")}</small>` : "";
        const discounts = Number(sale.product_discount_total || 0) + Number(sale.sale_discount_total || 0);
        const discountInfo = discounts > 0.009 ? `<small class="sales-report-discount">Descuentos: ${esc(fmtMoney(discounts))}</small>` : "";
        const shippingInfo = sale.shipping_included ? `<small class="sales-report-shipping">Envío incluido · ${sale.shipping_cost > 0 ? esc(fmtMoney(sale.shipping_cost)) : "Gratis"}</small>` : "";
        const sellerInfo = sale.seller_name ? `<small>Vendedor: ${esc(sale.seller_name)}</small>` : "";
        const paymentInfo = sale.was_apartado || paymentStatus === "partial" || isCancelled ? `<small class="sales-payment-pending">Abonado ${esc(fmtMoney(sale.amount_paid))} · ${isCancelled ? "Saldo anulado" : "Saldo"} ${esc(fmtMoney(sale.balance_due))}</small>` : "";
        const paymentButton = !isCancelled && paymentStatus === "partial" ? `<button type="button" data-report-action="payment" data-sale-id="${esc(sale.id)}">Registrar abono</button>` : "";
        return `<article class="sales-report-card ${isCancelled ? "is-cancelled" : ""}">
          <div class="sales-report-main">
            <div class="sales-report-title"><strong>${esc(sale.receipt_number)}</strong><span class="sales-doc-tag">Recibo comercial</span>${statusTag}${paymentTag}</div>
            <small>${esc(fmtDate(sale.created_at))} · ${esc(sale.customer_name || "Consumidor final")}${sale.customer_identification ? ` · ID ${esc(sale.customer_identification)}` : ""}</small>
            <small>${itemUnits} ${itemUnits === 1 ? "unidad" : "unidades"} · ${esc(sale.payment_method || "No especificado")} · ${esc(emailTag)}</small>
            ${sellerInfo}${discountInfo}${shippingInfo}${paymentInfo}${cancellationInfo}
            <strong class="sales-report-total">${esc(fmtMoney(sale.total))}</strong>
          </div>
          <div class="sales-report-actions"><button type="button" data-report-action="pdf" data-sale-id="${esc(sale.id)}">${isCancelled ? "Descargar PDF anulado" : "Descargar PDF"}</button>${emailButton}${paymentButton}${cancelButton}</div>
        </article>`;
      }).join("");
    }
    const completed = reportSalesAll.filter(sale => (sale.sale_status || "completed") === "completed").length;
    const cancelled = reportSalesAll.filter(sale => sale.sale_status === "cancelled").length;
    $("invoiceLimitNote").textContent = `${reportSalesAll.length.toLocaleString("es-CR")} registros en el historial · ${completed} completadas · ${cancelled} anuladas.`;
  }

  function renderReport() {
    let reportRows;
    try { reportRows = getReportPeriodSales(); }
    catch (error) { setStatus(error.message, "error"); return; }
    const reportFrom = $("reportFrom").value;
    const reportTo = $("reportTo").value;
    $("reportPeriodLabel").textContent = reportFrom && reportTo ? `${reportFrom} al ${reportTo}` : reportFrom ? `Desde ${reportFrom}` : reportTo ? `Hasta ${reportTo}` : "Todo el historial";
    const activeSales = reportRows.filter(sale => (sale.sale_status || "completed") === "completed");
    const cancelledSales = reportRows.filter(sale => sale.sale_status === "cancelled");
    const netRevenue = activeSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
    const grossSales = activeSales.reduce((sum, sale) => sum + Number(sale.subtotal ?? sale.total ?? 0), 0);
    const saleItems = activeSales.flatMap(sale => sale.bytech_sale_items || []);
    const catalogDiscounts = saleItems.reduce((sum, item) => sum + Number(item.product_discount_total || 0), 0);
    const itemSpecificDiscounts = saleItems.reduce((sum, item) => sum + Number(item.item_discount_total || 0), 0);
    const productDiscounts = activeSales.reduce((sum, sale) => sum + Number(sale.product_discount_total || 0), 0);
    const unallocatedProductDiscounts = Math.max(0, productDiscounts - catalogDiscounts - itemSpecificDiscounts);
    const extraDiscounts = activeSales.reduce((sum, sale) => sum + Number(sale.sale_discount_total || 0), 0);
    const allDiscounts = productDiscounts + extraDiscounts;
    const shippingSales = activeSales.filter(sale => sale.shipping_included);
    const shippingRevenue = shippingSales.reduce((sum, sale) => sum + Number(sale.shipping_cost || 0), 0);
    const units = saleItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    const uniqueProducts = new Set(saleItems.map(item => item.product_id || `${item.product_code || ""}:${item.product_name || "Producto"}`));
    const avgUnits = activeSales.length ? units / activeSales.length : 0;
    const discountRate = grossSales > 0 ? allDiscounts / grossSales * 100 : 0;

    $("kpiSalesCount").textContent = String(activeSales.length);
    $("kpiSalesTotal").textContent = fmtMoney(netRevenue);
    $("kpiGrossTotal").textContent = fmtMoney(grossSales);
    $("kpiDiscounts").textContent = fmtMoney(allDiscounts);
    $("kpiShippingTotal").textContent = fmtMoney(shippingRevenue);
    $("kpiAverage").textContent = fmtMoney(activeSales.length ? netRevenue / activeSales.length : 0);
    $("kpiUnits").textContent = String(units);
    $("kpiCancelledCount").textContent = String(cancelledSales.length);
    $("kpiCancelledTotal").textContent = fmtMoney(cancelledSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0));
    $("kpiAvgUnits").textContent = avgUnits.toLocaleString("es-CR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    $("kpiDiscountRate").textContent = `${discountRate.toLocaleString("es-CR", { maximumFractionDigits: 1 })}%`;
    $("kpiUniqueProducts").textContent = String(uniqueProducts.size);
    $("kpiShippingSales").textContent = String(shippingSales.length);

    const paymentAmounts = new Map();
    activeSales.forEach(sale => {
      const payment = sale.payment_method || "No especificado";
      paymentAmounts.set(payment, (paymentAmounts.get(payment) || 0) + Number(sale.total || 0));
    });
    const paymentEntries = [...paymentAmounts.entries()].sort((a, b) => b[1] - a[1]);
    $("documentBreakdown").innerHTML = breakdownMarkup([["Ventas completadas", activeSales.length], ["Ventas anuladas", cancelledSales.length]], reportRows.length || 1);
    $("paymentBreakdown").innerHTML = breakdownMarkup(paymentEntries, netRevenue, fmtMoney);
    const discountEntries = [
      ["Promociones de catálogo", catalogDiscounts],
      ["Descuentos por artículo", itemSpecificDiscounts],
      ["Otros descuentos de productos", unallocatedProductDiscounts],
      ["Descuentos adicionales de venta", extraDiscounts]
    ].filter(([, value]) => value > 0.009);
    $("discountBreakdown").innerHTML = breakdownMarkup(discountEntries, allDiscounts, fmtMoney);

    const customerPurchases = new Map();
    const productSales = new Map();
    const brandSales = new Map();
    const sellerSales = new Map();
    const dailySales = new Map();
    activeSales.forEach(sale => {
      const normalizedId = normalizeIdentification(sale.customer_identification);
      const nameKey = String(sale.customer_name || "").trim().toLocaleLowerCase("es");
      const hasCustomerIdentity = Boolean(sale.customer_id || normalizedId || (nameKey && nameKey !== "consumidor final"));
      if (hasCustomerIdentity) {
        const customerKey = sale.customer_id || (normalizedId ? `id:${normalizedId}` : `name:${nameKey}`);
        customerPurchases.set(customerKey, (customerPurchases.get(customerKey) || 0) + 1);
      }
      const sellerName = String(sale.seller_name || "").trim() || "Sin vendedor asignado";
      const sellerEntry = sellerSales.get(sellerName) || { revenue: 0, sales: 0 };
      sellerEntry.revenue += Number(sale.total || 0);
      sellerEntry.sales += 1;
      sellerSales.set(sellerName, sellerEntry);

      const date = costaRicaDateParts(sale.created_at);
      const dailyKey = `${date.year}-${date.month}-${date.day}`;
      const dailyEntry = dailySales.get(dailyKey) || { revenue: 0, sales: 0, date: dailyKey, year: date.year, month: date.month, day: date.day };
      dailyEntry.revenue += Number(sale.total || 0);
      dailyEntry.sales += 1;
      dailySales.set(dailyKey, dailyEntry);

      (sale.bytech_sale_items || []).forEach(item => {
        const productKey = item.product_id || `${item.product_code || ""}:${item.product_name || "Producto"}`;
        const entry = productSales.get(productKey) || { id: item.product_id || "", name: item.product_name || "Producto", code: item.product_code || "", brand: item.product_brand || "Sin marca", units: 0, revenue: 0 };
        entry.units += Number(item.quantity || 0);
        entry.revenue += Number(item.line_total || 0);
        productSales.set(productKey, entry);

        const brand = String(item.product_brand || "Sin marca").trim() || "Sin marca";
        const brandEntry = brandSales.get(brand) || { revenue: 0, units: 0 };
        brandEntry.revenue += Number(item.line_total || 0);
        brandEntry.units += Number(item.quantity || 0);
        brandSales.set(brand, brandEntry);
      });
    });
    const uniqueCustomers = customerPurchases.size;
    const repeatCustomers = [...customerPurchases.values()].filter(count => count > 1).length;
    const repeatRate = uniqueCustomers ? repeatCustomers / uniqueCustomers * 100 : 0;
    $("customerBreakdown").innerHTML = breakdownMarkup([
      ["Clientes identificados / registrados", uniqueCustomers],
      ["Clientes con compras recurrentes", repeatCustomers]
    ], Math.max(uniqueCustomers, 1)) + `<div class="sales-breakdown-row sales-breakdown-text-metric"><span>Tasa de recurrencia</span><strong>${repeatRate.toLocaleString("es-CR", { maximumFractionDigits: 1 })}%</strong><div class="sales-breakdown-bar"><i style="width:${Math.max(0, Math.min(100, repeatRate)).toFixed(1)}%"></i></div></div>`;

    const topProducts = [...productSales.values()].sort((a, b) => b.units - a.units || b.revenue - a.revenue).slice(0, 8);
    if (!topProducts.length) {
      $("topProductsBreakdown").innerHTML = '<span class="sales-breakdown-empty">No hay productos vendidos en este período.</span>';
    } else {
      const maxUnits = Math.max(...topProducts.map(item => item.units), 1);
      $("topProductsBreakdown").innerHTML = topProducts.map(item => `
        <div class="sales-breakdown-row sales-top-product-row">
          <span>${esc(item.name)}${item.code ? ` · ${esc(item.code)}` : ""}<small class="sales-top-product-id">ID producto: ${esc(item.id || "No conservado en el registro")}</small></span>
          <strong>${item.units} u. · ${esc(fmtMoney(item.revenue))}</strong>
          <div class="sales-breakdown-bar"><i style="width:${Math.max(2, item.units / maxUnits * 100).toFixed(1)}%"></i></div>
        </div>`).join("");
    }

    const topBrands = [...brandSales.entries()].sort((a, b) => b[1].revenue - a[1].revenue).slice(0, 8);
    $("brandBreakdown").innerHTML = breakdownMarkup(topBrands.map(([name, value]) => [`${name} · ${value.units} unidades`, value.revenue]), netRevenue, fmtMoney);
    const topSellers = [...sellerSales.entries()].sort((a, b) => b[1].revenue - a[1].revenue).slice(0, 8);
    $("sellerBreakdown").innerHTML = breakdownMarkup(topSellers.map(([name, value]) => [`${name} · ${value.sales} ventas`, value.revenue]), netRevenue, fmtMoney);

    const periodStart = reportFrom || [...dailySales.keys()].sort()[0] || "";
    const periodEnd = reportTo || [...dailySales.keys()].sort().at(-1) || "";
    const rangeSpan = periodStart && periodEnd ? (Date.parse(`${periodEnd}T12:00:00-06:00`) - Date.parse(`${periodStart}T12:00:00-06:00`)) / 86400000 : 0;
    let trendEntries;
    if (rangeSpan > 45) {
      const monthly = new Map();
      [...dailySales.values()].forEach(entry => {
        const key = `${entry.year}-${entry.month}`;
        const aggregate = monthly.get(key) || { revenue: 0, sales: 0, label: new Intl.DateTimeFormat("es-CR", { month: "short", year: "numeric", timeZone: "America/Costa_Rica" }).format(new Date(`${entry.date}T12:00:00-06:00`)) };
        aggregate.revenue += entry.revenue; aggregate.sales += entry.sales; monthly.set(key, aggregate);
      });
      trendEntries = [...monthly.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, value]) => [value.label, value.revenue]);
    } else {
      trendEntries = [...dailySales.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, value]) => {
        const label = new Intl.DateTimeFormat("es-CR", { day: "numeric", month: "short", timeZone: "America/Costa_Rica" }).format(new Date(`${key}T12:00:00-06:00`));
        return [`${label} · ${value.sales} ventas`, value.revenue];
      });
    }
    $("salesTrendBreakdown").innerHTML = breakdownMarkup(trendEntries.slice(-14), Math.max(...trendEntries.map(([, value]) => value), 1), fmtMoney);


  }

  async function cancelSaleRecord(sale, button) {
    if (!sale || sale.sale_status === "cancelled") throw new Error("Esta venta ya está anulada.");
    const reason = window.prompt(`Indicá el motivo para anular ${sale.receipt_number}:`);
    if (reason === null) return;
    const cleanReason = reason.trim();
    if (cleanReason.length < 4) throw new Error("Escribí un motivo de al menos 4 caracteres.");
    const received = Number(sale.amount_paid || 0);
    const confirmText = `¿Confirmás la anulación de ${sale.receipt_number}?

Se devolverán las unidades al inventario y la operación quedará en el historial como ANULADA.${received > 0.009 ? `

Importante: hay ${fmtMoney(received)} registrados como recibidos. La anulación no genera un reembolso automático; esos pagos quedarán visibles en el PDF y el historial para conciliarlos por separado.` : ""}`;
    if (!window.confirm(confirmText)) return;
    setBusy(button, true, "Anulando…");
    try {
      const { error } = await db.rpc("cancel_bytech_sale", { p_sale_id: sale.id, p_reason: cleanReason });
      if (error) throw error;
      await Promise.all([loadProducts(), loadReportSales()]);
      setStatus(`Venta ${sale.receipt_number} anulada. El inventario fue restaurado${received > 0.009 ? `; los pagos recibidos (${fmtMoney(received)}) permanecen registrados para conciliación` : ""}.`, "success");
    } catch (error) {
      console.error("No se pudo anular la venta:", error);
      setStatus(error.message || "No se pudo anular la venta.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  async function handleReportAction(event) {
    const button = event.target.closest("button[data-report-action]");
    if (!button) return;
    const sale = reportSalesAll.find(item => item.id === button.dataset.saleId);
    if (!sale) return;

    if (button.dataset.reportAction === "payment") return openPaymentModal(sale);

    if (button.dataset.reportAction === "cancel") {
      try { await cancelSaleRecord(sale, button); }
      catch (error) { setStatus(error.message || "No se pudo anular la venta.", "error"); }
      return;
    }

    if (button.dataset.reportAction === "pdf") {
      try { downloadPdf(sale); setStatus(`PDF ${sale.receipt_number} generado.`, "success"); }
      catch (error) { setStatus(error.message || "No se pudo generar el PDF.", "error"); }
      return;
    }
    if (button.dataset.reportAction === "email") {
      try {
        await sendReceiptEmail(sale, button);
        setStatus(`Comprobante enviado a ${sale.customer_email}.`, "success");
        renderInvoiceList();
      } catch (error) {
        console.error(error);
        setStatus(`No se pudo enviar el correo: ${error.message || error}`, "error");
      }
    }
  }


  async function saveSale(event) {
    event.preventDefault();
    if (!selectedItems.length) return setStatus("Agregá al menos un producto a la venta.", "error");
    let customerName = $("customerName").value.trim() || "Consumidor final";
    try { validateItemDiscounts(); }
    catch (error) { return setStatus(error.message, "error"); }
    const totals = saleTotals();
    const discountEnabled = Boolean($("saleDiscountEnabled").checked);
    const discountMode = discountEnabled ? $("saleDiscountType").value : "amount";
    const discountValue = discountEnabled ? Math.max(0, Number($("saleDiscountValue").value) || 0) : 0;
    if (discountMode === "percent" && discountValue > 100) return setStatus("El descuento porcentual no puede superar el 100 %.", "error");
    if (discountMode === "amount" && discountValue > totals.netBeforeExtra + 0.009) return setStatus("El descuento adicional no puede superar el subtotal de la venta.", "error");
    if (totals.extraDiscount < 0 || totals.total < 0) return setStatus("El descuento no es válido.", "error");
    const shippingValue = $("shippingIncluded").checked ? Number($("shippingCost").value || 0) : 0;
    if (!Number.isFinite(shippingValue) || shippingValue < 0 || shippingValue > 99999999) return setStatus("El precio del envío debe ser un monto entre ₡0 y ₡99.999.999.", "error");

    const documentType = "receipt";
    const invoiceStatus = "not_applicable";
    const invoiceNumber = "";
    const invoiceKey = "";
    const saveButton = $("saveSaleBtn");
    setBusy(saveButton, true, "Registrando venta…");
    setStatus("Validando datos del cliente, descuentos e inventario en Supabase…");

    let saleWasSaved = false;
    try {
      await validateSelectedInventory();
      if (!selectedItems.length) throw new Error("La venta quedó sin productos disponibles. Agregá productos con existencias.");
      const customerId = selectedCustomer?.id || null;
      customerName = selectedCustomer?.name || $("customerName").value.trim() || "Consumidor final";

      const payload = {
        p_customer_id: customerId,
        p_customer_name: customerName,
        p_customer_identification: $("customerIdentification").value.trim(),
        p_customer_email: $("customerEmail").value.trim(),
        p_customer_phone: $("customerPhone").value.trim(),
        p_customer_address: $("customerAddress").value.trim(),
        p_seller_name: $("sellerName").value.trim(),
        p_seller_identification: $("sellerId").value.trim(),
        p_seller_contact: $("sellerContact").value.trim(),
        p_payment_method: $("paymentMethod").value,
        p_notes: $("saleNotes").value.trim(),
        p_items: selectedItems.map(item => ({
          product_id: item.product.id,
          quantity: item.quantity,
          item_discount_type: item.itemDiscountEnabled ? (item.itemDiscountType || "amount") : "amount",
          item_discount_value: item.itemDiscountEnabled ? Number((Number(item.itemDiscountValue) || 0).toFixed(2)) : 0
        })),
        p_sale_discount_type: discountMode,
        p_sale_discount_value: Number(discountValue.toFixed(2)),
        p_shipping_included: totals.shippingIncluded,
        p_shipping_cost: Number(totals.shippingCost.toFixed(2)),
        p_document_type: documentType,
        p_electronic_invoice_status: invoiceStatus,
        p_electronic_invoice_number: invoiceNumber,
        p_electronic_invoice_key: invoiceKey,
        p_electronic_invoice_provider: "",
        p_electronic_invoice_url: "",
        p_coupon_code: activeCoupon?.code || "",
        p_initial_payment: $("paymentMode").value === "partial" ? Number(Number($("initialPaymentAmount").value || 0).toFixed(2)) : null,
        p_proforma_id: activeProformaId
      };
      if ($( "paymentMode").value === "partial") {
        const deposit = Number($("initialPaymentAmount").value || 0);
        if (!Number.isFinite(deposit) || deposit <= 0 || deposit >= totals.total) throw new Error("El abono inicial debe ser mayor que cero y menor que el total para crear un apartado.");
      }

      const { data, error } = await db.rpc("create_bytech_sale_with_commercial_terms", payload);
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (!result?.sale_id || !result?.receipt_number) throw new Error("Supabase no devolvió el consecutivo de la venta.");
      saleWasSaved = true;

      const now = new Date().toISOString();
      const sale = {
        id: result.sale_id,
        customer_id: customerId,
        receipt_number: result.receipt_number,
        created_at: now,
        customer_name: customerName,
        customer_identification: payload.p_customer_identification,
        customer_email: payload.p_customer_email,
        customer_phone: payload.p_customer_phone,
        customer_address: payload.p_customer_address,
        seller_name: payload.p_seller_name,
        seller_identification: payload.p_seller_identification,
        seller_contact: payload.p_seller_contact,
        payment_method: payload.p_payment_method,
        notes: payload.p_notes,
        subtotal: Number(result.subtotal || totals.gross),
        subtotal_after_product_discount: Number(result.subtotal_after_product_discount ?? totals.netBeforeExtra),
        product_discount_total: Number(result.product_discount_total ?? totals.productDiscount),
        sale_discount_total: Number(result.sale_discount_total ?? totals.extraDiscount),
        shipping_included: Boolean(result.shipping_included ?? totals.shippingIncluded),
        shipping_cost: Number(result.shipping_cost ?? totals.shippingCost),
        total: Number(result.total ?? totals.total),
        amount_paid: Number(result.amount_paid ?? totals.total),
        balance_due: Number(result.balance_due || 0),
        payment_status: result.payment_status || "paid",
        was_apartado: result.payment_status === "partial",
        coupon_code: activeCoupon?.code || "",
        coupon_discount_total: Number(result.coupon_discount_total || 0),
        sale_status: "completed",
        cancelled_at: null,
        cancelled_by: null,
        cancellation_reason: "",
        document_type: documentType,
        electronic_invoice_status: invoiceStatus,
        electronic_invoice_number: invoiceNumber,
        electronic_invoice_key: invoiceKey,
        electronic_invoice_provider: payload.p_electronic_invoice_provider,
        electronic_invoice_url: payload.p_electronic_invoice_url,
        items: selectedItems.map(item => {
          const regular = regularPrice(item.product);
          const current = effectivePrice(item.product);
          const specialDiscount = itemDiscountAmount(item);
          return {
            product_id: item.product.id,
            product_code: item.product.slug,
            product_name: item.product.title,
            product_brand: item.product.brand,
            quantity: item.quantity,
            unit_regular_price: regular,
            unit_price: current,
            product_discount_total: Math.max(0, regular - current) * item.quantity,
            item_discount_type: item.itemDiscountEnabled ? (item.itemDiscountType || "amount") : "amount",
            item_discount_value: item.itemDiscountEnabled ? Number(item.itemDiscountValue || 0) : 0,
            item_discount_total: specialDiscount,
            line_total: Math.max(0, current * item.quantity - specialDiscount)
          };
        })
      };
      try {
        const { data: fullSale, error: fetchError } = await db.from("bytech_sales")
          .select("id,customer_id,receipt_number,created_at,customer_name,customer_identification,customer_email,customer_phone,customer_address,seller_name,seller_identification,seller_contact,payment_method,notes,subtotal,subtotal_after_product_discount,product_discount_total,sale_discount_total,shipping_included,shipping_cost,total,email_sent_at,email_delivery_id,sale_status,cancelled_at,cancelled_by,cancellation_reason,amount_paid,balance_due,payment_status,was_apartado,coupon_code,coupon_discount_total,bytech_sale_items(id,product_id,product_code,product_name,product_brand,quantity,unit_price,unit_regular_price,product_discount_total,item_discount_type,item_discount_value,item_discount_total,line_total),bytech_sale_payments(id,amount,payment_method,reference,notes,is_initial,created_at)")
          .eq("id", result.sale_id).single();
        if (fetchError) throw fetchError;
        Object.assign(sale, fullSale);
        sale.items = fullSale.bytech_sale_items || [];
        sale.bytech_sale_payments = fullSale.bytech_sale_payments || [];
      } catch (fetchError) {
        console.warn("No se pudo recuperar la venta completa; consultando las líneas guardadas:", fetchError);
        try {
          const { data: savedItems, error: itemsError } = await db.from("bytech_sale_items")
            .select("id,product_id,product_code,product_name,product_brand,quantity,unit_price,unit_regular_price,product_discount_total,item_discount_type,item_discount_value,item_discount_total,line_total")
            .eq("sale_id", result.sale_id).order("created_at", { ascending: true });
          if (itemsError) throw itemsError;
          if (Array.isArray(savedItems) && savedItems.length) sale.items = savedItems;
        } catch (itemsError) {
          console.warn("No se pudieron recuperar las líneas persistidas; el PDF usará el respaldo local:", itemsError);
        }
      }

      let finalMessage = sale.balance_due > 0.009
        ? `Apartado ${sale.receipt_number} registrado. Abono: ${fmtMoney(sale.amount_paid)} · saldo pendiente: ${fmtMoney(sale.balance_due)}. Existencias reservadas.`
        : `Venta ${sale.receipt_number} registrada y existencias actualizadas.`;
      let operationWarning = false;
      try {
        downloadPdf(sale);
        finalMessage += " PDF generado.";
      } catch (pdfError) {
        console.error(pdfError);
        operationWarning = true;
        finalMessage += ` No se pudo generar el PDF: ${pdfError.message || pdfError}`;
      }

      // El registro ya existe: limpiar inmediatamente después de emitir el comprobante.
      // Se mantiene bloqueado el botón mientras termina el correo y la actualización de paneles.
      clearForm({ silent: true, keepSaveButtonDisabled: true });
      // Iniciar la recarga de todos los módulos de inmediato y dejarla correr junto al correo.
      const refreshPromise = refreshCommercialDataAfterSave();

      if (sale.customer_email) {
        try {
          const emailResult = await sendReceiptEmail(sale);
          finalMessage += ` Comprobante enviado a ${sale.customer_email}.`;
          if (emailResult?.trackingWarning) {
            operationWarning = true;
            finalMessage += " El proveedor aceptó el correo, pero no se pudo actualizar su estado en el historial.";
          }
        } catch (emailError) {
          console.warn("La venta se guardó pero no fue posible enviar el correo:", emailError);
          operationWarning = true;
          finalMessage += ` La venta quedó guardada, pero el correo no se envió: ${emailError.message || emailError}`;
        }
      } else {
        finalMessage += " No se indicó correo para el cliente.";
      }

      const refreshWarnings = await refreshPromise;
      // El correo puede terminar después de que el historial ya se haya consultado.
      // Sin otra consulta completa, sincronizamos en memoria su marca de envío.
      if (sale.email_sent_at) {
        const cachedSale = reportSalesAll.find(row => row.id === sale.id);
        if (cachedSale) {
          cachedSale.email_sent_at = sale.email_sent_at;
          cachedSale.email_delivery_id = sale.email_delivery_id;
          renderInvoiceList();
        }
      }
      if (refreshWarnings.length) {
        operationWarning = true;
        finalMessage += ` No se pudieron actualizar algunos módulos: ${refreshWarnings.join(" · ")}`;
      } else {
        finalMessage += " Formulario limpio y datos actualizados desde Supabase.";
      }
      setStatus(finalMessage, operationWarning ? "error" : "success");
    } catch (error) {
      console.error(error);
      if (saleWasSaved) {
        setStatus(`La venta se registró, pero ocurrió un problema al completar la pantalla: ${error.message || error}. Revisá Reportes antes de volver a registrarla.`, "error");
      } else {
        setStatus(error.message || "No se pudo registrar la venta.", "error");
      }
    } finally {
      setBusy(saveButton, false);
    }
  }

  function todayCostaRicaKey() {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Costa_Rica", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const get = type => parts.find(item => item.type === type)?.value || "00";
    return `${get("year")}-${get("month")}-${get("day")}`;
  }

  function getProformaStatus(proforma) {
    if (["pending", "accepted"].includes(proforma.status) && proforma.expires_at && proforma.expires_at < todayCostaRicaKey()) return "expired";
    return proforma.status || "pending";
  }

  function proformaStatusLabel(status) {
    return ({ pending: "Pendiente", accepted: "Aceptada", rejected: "Rechazada", expired: "Vencida", converted: "Convertida" })[status] || status;
  }

  function proformaPdfData(proforma) {
    const items = (proforma.bytech_proforma_items || []).map(item => ({
      product_id: item.product_id,
      product_code: item.product_code,
      product_name: item.product_name,
      product_brand: item.product_brand,
      quantity: item.quantity,
      unit_price: item.unit_price,
      unit_regular_price: item.unit_regular_price,
      product_discount_total: item.product_discount_total,
      item_discount_type: item.item_discount_type,
      item_discount_value: item.item_discount_value,
      item_discount_total: item.item_discount_total,
      line_total: item.line_total
    }));
    return {
      ...proforma,
      is_proforma: true,
      receipt_number: proforma.proforma_number,
      created_at: proforma.created_at,
      payment_method: "No aplica: cotización",
      sale_status: "completed",
      items,
      expires_at: proforma.expires_at
    };
  }

  async function createProforma() {
    if (!selectedItems.length) return setStatus("Agregá al menos un producto para generar la proforma.", "error");
    if (activeProformaId) return setStatus("Estás preparando la conversión de una proforma. Limpiá el formulario antes de crear o editar otra cotización.", "error");
    if (activeCoupon) return setStatus("Quitá el cupón antes de generar la proforma. Los cupones se aplican al registrar la venta.", "error");
    try { validateItemDiscounts(); } catch (error) { return setStatus(error.message, "error"); }
    const totals = saleTotals();
    const discountEnabled = Boolean($("saleDiscountEnabled").checked);
    const discountType = discountEnabled ? $("saleDiscountType").value : "amount";
    const discountValue = discountEnabled ? Math.max(0, Number($("saleDiscountValue").value) || 0) : 0;
    const button = $("createProformaBtn");
    const editingId = editingProformaId;
    setBusy(button, true, editingId ? "Actualizando…" : "Generando…");
    setStatus(editingId ? "Actualizando la cotización. La vigencia se renovará por un máximo de 3 días…" : "Guardando proforma. No se registrará una venta ni se rebajará inventario…");
    let savedProformaNumber = "";
    let pdfFailure = "";
    try {
      const payload = {
        p_customer_id: selectedCustomer?.id || null,
        p_customer_name: $("customerName").value.trim() || "Consumidor final",
        p_customer_identification: $("customerIdentification").value.trim(),
        p_customer_email: $("customerEmail").value.trim(),
        p_customer_phone: $("customerPhone").value.trim(),
        p_customer_address: $("customerAddress").value.trim(),
        p_seller_name: $("sellerName").value.trim(),
        p_seller_identification: $("sellerId").value.trim(),
        p_seller_contact: $("sellerContact").value.trim(),
        p_notes: $("saleNotes").value.trim(),
        p_items: selectedItems.map(item => ({
          product_id: item.product.id,
          quantity: item.quantity,
          item_discount_type: item.itemDiscountEnabled ? item.itemDiscountType : "amount",
          item_discount_value: item.itemDiscountEnabled ? Number(Number(item.itemDiscountValue || 0).toFixed(2)) : 0
        })),
        p_sale_discount_type: discountType,
        p_sale_discount_value: Number(discountValue.toFixed(2)),
        p_shipping_included: totals.shippingIncluded,
        p_shipping_cost: Number(totals.shippingCost.toFixed(2)),
        p_validity_days: 3
      };
      const { data, error } = editingId
        ? await db.rpc("update_bytech_proforma", { p_proforma_id: editingId, ...payload })
        : await db.rpc("create_bytech_proforma", payload);
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (!result?.proforma_id || !result?.proforma_number) throw new Error("Supabase no devolvió el número de proforma.");
      savedProformaNumber = result.proforma_number;
      let proforma = null;
      try {
        const { data: fetchedProforma, error: fetchError } = await db.from("bytech_proformas")
          .select("*,bytech_proforma_items(*)").eq("id", result.proforma_id).single();
        if (fetchError) throw fetchError;
        proforma = fetchedProforma;
      } catch (fetchError) {
        pdfFailure = `No se pudo recuperar la cotización para preparar el PDF (${fetchError.message || fetchError})`;
        console.warn(pdfFailure);
      }
      if (proforma) {
        try {
          downloadPdf(proformaPdfData(proforma), { isProforma: true });
        } catch (pdfError) {
          pdfFailure = pdfError.message || String(pdfError);
          console.error(pdfError);
        }
      }
      // El registro ya existe en Supabase: limpiar aunque la lectura para el PDF falle.
      clearForm();
      const refreshWarnings = await refreshCommercialDataAfterSave();
      const actionLabel = editingId ? "actualizada" : "generada";
      let message = `Proforma ${result.proforma_number} ${actionLabel}. Vigencia máxima: 3 días. Formulario limpio y datos recargados desde Supabase.`;
      if (pdfFailure) message += ` No se pudo generar el PDF automáticamente (${pdfFailure}); descargalo desde el módulo Proformas.`;
      if (refreshWarnings.length) message += ` Algunos datos no se actualizaron: ${refreshWarnings.join(" · ")}`;
      setStatus(message, refreshWarnings.length || pdfFailure ? "error" : "success");
    } catch (error) {
      console.error("No se pudo guardar la proforma:", error);
      if (savedProformaNumber) {
        setStatus(`La proforma ${savedProformaNumber} sí quedó guardada, pero ocurrió un problema al completar la pantalla. Revisá el módulo Proformas antes de repetir la operación. Detalle: ${error.message || error}`, "error");
      } else {
        setStatus(error.message || "No se pudo generar o actualizar la proforma.", "error");
      }
    } finally {
      setBusy(button, false);
    }
  }

  async function loadProformas() {
    $("proformaList").innerHTML = '<p class="sales-empty-state">Consultando proformas…</p>';
    const { data, error } = await db.from("bytech_proformas")
      .select("*,bytech_proforma_items(*)")
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) throw error;
    proformasCache = data || [];
    $("proformaCountBadge").textContent = String(proformasCache.length);
    renderProformas();
  }

  function renderProformas() {
    if (!$("proformaList")) return;
    const query = $("proformaSearch").value.trim().toLocaleLowerCase("es");
    const statusFilter = $("proformaStatusFilter").value;
    const rows = proformasCache.filter(row => {
      const status = getProformaStatus(row);
      if (statusFilter !== "all" && status !== statusFilter) return false;
      const haystack = `${row.proforma_number || ""} ${row.customer_name || ""} ${row.customer_identification || ""} ${row.customer_phone || ""}`.toLocaleLowerCase("es");
      return !query || haystack.includes(query);
    });
    $("proformaResultsSummary").textContent = `Mostrando ${rows.length} de ${proformasCache.length} proformas`;
    if (!rows.length) {
      $("proformaList").innerHTML = '<p class="sales-empty-state">No hay proformas con esos criterios.</p>';
      return;
    }
    $("proformaList").innerHTML = rows.map(row => {
      const status = getProformaStatus(row);
      const tagClass = status === "accepted" || status === "converted" ? "completed" : status === "rejected" || status === "expired" ? "cancelled" : "pending";
      const canConvert = ["pending", "accepted"].includes(status);
      const canEdit = status !== "converted";
      const actions = [
        `<button type="button" data-proforma-action="pdf" data-proforma-id="${esc(row.id)}">PDF</button>`,
        canEdit ? `<button type="button" data-proforma-action="edit" data-proforma-id="${esc(row.id)}">Editar</button>` : "",
        canConvert ? `<button type="button" data-proforma-action="convert" data-proforma-id="${esc(row.id)}">Convertir en venta</button>` : "",
        canConvert ? `<button type="button" data-proforma-action="accept" data-proforma-id="${esc(row.id)}">Marcar como aceptada</button><button type="button" data-proforma-action="reject" data-proforma-id="${esc(row.id)}">Rechazar</button>` : ""
      ].join("");
      const lineCount = (row.bytech_proforma_items || []).length;
      return `<article class="sales-report-card">
        <div class="sales-report-main"><div class="sales-report-title"><strong>${esc(row.proforma_number)}</strong><span class="sales-status-tag ${tagClass}">${esc(proformaStatusLabel(status))}</span></div>
          <small>${esc(fmtDate(row.created_at))} · ${esc(row.customer_name || "Consumidor final")}</small>
          <small>${lineCount} ${lineCount === 1 ? "línea" : "líneas"} · Vence: ${esc(row.expires_at || "—")}</small>
          ${row.converted_sale_id ? `<small>Venta relacionada: ${esc(row.converted_sale_id)}</small>` : ""}
          <strong class="sales-report-total">${esc(fmtMoney(row.total))}</strong>
        </div><div class="sales-report-actions">${actions}</div>
      </article>`;
    }).join("");
  }

  async function editProforma(proforma) {
    if (!proforma || proforma.status === "converted" || proforma.converted_sale_id) throw new Error("Una proforma convertida ya no se puede editar.");
    if (!Array.isArray(proforma.bytech_proforma_items) || !proforma.bytech_proforma_items.length) throw new Error("La proforma no tiene líneas para editar.");
    await loadProducts();
    clearForm();
    editingProformaId = proforma.id;
    const missingProducts = [];
    selectedItems = proforma.bytech_proforma_items.map(line => {
      const product = products.find(item => String(item.id) === String(line.product_id));
      if (!product || product.status !== "active") {
        missingProducts.push(line.product_name || "Producto no disponible");
        return null;
      }
      const quotedProduct = { ...product, price: Number(line.unit_price), normal_price: Number(line.unit_regular_price) };
      return {
        product: quotedProduct,
        quantity: Number(line.quantity),
        itemDiscountEnabled: Number(line.item_discount_value || 0) > 0,
        itemDiscountType: line.item_discount_type || "amount",
        itemDiscountValue: Number(line.item_discount_value || 0)
      };
    }).filter(Boolean);
    if (!selectedItems.length) throw new Error("Ningún producto de esta proforma sigue activo. No se puede actualizar hasta seleccionar productos activos.");
    if (proforma.customer_id) {
      const { data: customer, error } = await db.from("bytech_customers").select("*").eq("id", proforma.customer_id).maybeSingle();
      if (error) throw error;
      if (customer) fillSaleCustomer(customer);
      else setProformaCustomerSnapshot(proforma);
    } else setProformaCustomerSnapshot(proforma);
    $("sellerName").value = proforma.seller_name || "";
    $("sellerId").value = proforma.seller_identification || "";
    $("sellerContact").value = proforma.seller_contact || "";
    $("saleNotes").value = proforma.notes || "";
    $("shippingIncluded").checked = Boolean(proforma.shipping_included);
    $("shippingCost").value = String(proforma.shipping_cost || 0);
    $("saleDiscountEnabled").checked = Number(proforma.sale_discount_total || 0) > 0;
    $("saleDiscountType").value = "amount";
    $("saleDiscountValue").value = String(proforma.sale_discount_total || 0);
    $("paymentMode").value = "full";
    $("createProformaBtn").textContent = `Guardar cambios de ${proforma.proforma_number}`;
    $("saveSaleBtn").disabled = true;
    $("saveSaleBtn").querySelector("span").textContent = "Edición de proforma activa";
    renderCart();
    updateSummaryFields();
    await switchTab("facturar");
    const missingNote = missingProducts.length ? ` Productos retirados del catálogo y omitidos: ${missingProducts.join(", ")}.` : "";
    setStatus(`Editando ${proforma.proforma_number}. Al guardar se renovará su vigencia por 3 días.${missingNote}`, missingProducts.length ? "error" : "success");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function convertProformaToSale(proforma) {
    const status = getProformaStatus(proforma);
    if (!["pending", "accepted"].includes(status)) throw new Error("Esta proforma no está disponible para convertirse en venta.");
    if (status === "expired") throw new Error("La proforma está vencida. Generá una nueva cotización.");
    if (!Array.isArray(proforma.bytech_proforma_items) || !proforma.bytech_proforma_items.length) throw new Error("La proforma no tiene líneas de productos.");
    await loadProducts();
    const nextItems = proforma.bytech_proforma_items.map(line => {
      const product = products.find(item => String(item.id) === String(line.product_id));
      if (!product || product.status !== "active") throw new Error(`El producto ${line.product_name} ya no está disponible en el catálogo. Actualizá la proforma.`);
      if (Number(product.stock) < Number(line.quantity)) throw new Error(`Inventario insuficiente para ${line.product_name}. Disponible: ${product.stock}; cotizado: ${line.quantity}.`);
      const quoteProduct = { ...product, price: Number(line.unit_price), normal_price: Number(line.unit_regular_price) };
      return {
        product: quoteProduct,
        quantity: Number(line.quantity),
        itemDiscountEnabled: Number(line.item_discount_value || 0) > 0,
        itemDiscountType: line.item_discount_type || "amount",
        itemDiscountValue: Number(line.item_discount_value || 0)
      };
    });
    clearForm();
    selectedItems = nextItems;
    if (proforma.customer_id) {
      const { data: customer, error } = await db.from("bytech_customers").select("*").eq("id", proforma.customer_id).maybeSingle();
      if (error) throw error;
      if (customer) fillSaleCustomer(customer);
      else setProformaCustomerSnapshot(proforma);
    } else setProformaCustomerSnapshot(proforma);
    $("sellerName").value = proforma.seller_name || "";
    $("sellerId").value = proforma.seller_identification || "";
    $("sellerContact").value = proforma.seller_contact || "";
    $("saleNotes").value = proforma.notes || "";
    $("shippingIncluded").checked = Boolean(proforma.shipping_included);
    $("shippingCost").value = String(proforma.shipping_cost || 0);
    $("paymentMode").value = "full";
    activeProformaId = proforma.id;
    activeProformaData = proforma;
    $("saveSaleBtn").querySelector("span").textContent = "Convertir proforma y registrar venta";
    $("saleCouponStatus").textContent = `Conversión de ${proforma.proforma_number}: se conservarán los precios cotizados.`;
    renderCart();
    updateSummaryFields();
    await switchTab("facturar");
    setStatus(`Proforma ${proforma.proforma_number} cargada. Revisá el detalle y registrá la venta para reservar el inventario.`, "success");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function setProformaCustomerSnapshot(proforma) {
    selectedCustomer = null;
    $("customerRecordId").value = "";
    $("customerIdentification").value = proforma.customer_identification || "";
    $("customerName").value = proforma.customer_name || "Consumidor final";
    $("customerPhone").value = proforma.customer_phone || "";
    $("customerEmail").value = proforma.customer_email || "";
    $("customerAddress").value = proforma.customer_address || "";
    $("customerSearchPanel").classList.add("hidden");
    $("customerSelectedCard").classList.remove("hidden");
    $("selectedCustomerName").textContent = $("customerName").value;
    $("selectedCustomerIdentification").textContent = $("customerIdentification").value ? `ID: ${$("customerIdentification").value}` : "Cliente de la proforma";
    $("selectedCustomerContact").textContent = [$("customerPhone").value, $("customerEmail").value].filter(Boolean).join(" · ");
    $("selectedCustomerAddress").textContent = $("customerAddress").value;
    setInlineCustomerStatus("Datos del cliente recuperados de la proforma.");
  }

  async function handleProformaAction(event) {
    const button = event.target.closest("button[data-proforma-action]");
    if (!button) return;
    const proforma = proformasCache.find(row => row.id === button.dataset.proformaId);
    if (!proforma) return;
    const action = button.dataset.proformaAction;
    try {
      if (action === "pdf") {
        downloadPdf(proformaPdfData(proforma), { isProforma: true });
        return setStatus(`PDF ${proforma.proforma_number} generado.`, "success");
      }
      if (action === "edit") return await editProforma(proforma);
      if (action === "convert") return await convertProformaToSale(proforma);
      if (action === "accept" || action === "reject") {
        const nextStatus = action === "accept" ? "accepted" : "rejected";
        if (action === "reject" && !window.confirm(`¿Marcar ${proforma.proforma_number} como rechazada?`)) return;
        setBusy(button, true, "Guardando…");
        const { error } = await db.rpc("set_bytech_proforma_status", { p_proforma_id: proforma.id, p_status: nextStatus });
        if (error) throw error;
        await loadProformas();
        setStatus(`Proforma ${proforma.proforma_number}: ${proformaStatusLabel(nextStatus).toLowerCase()}.`, "success");
      }
    } catch (error) {
      console.error(error);
      setStatus(error.message || "No se pudo completar la acción de la proforma.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  function renderApartados() {
    if (!$("apartadoList")) return;
    const query = $("apartadoSearch").value.trim().toLocaleLowerCase("es");
    const filter = $("apartadoStatusFilter").value;
    const apartados = reportSalesAll.filter(sale =>
      (sale.sale_status || "completed") !== "cancelled" &&
      (Boolean(sale.was_apartado) || (sale.payment_status || "paid") === "partial")
    );
    const rows = apartados.filter(sale => {
      const status = sale.payment_status || "paid";
      if (filter !== "all" && status !== filter) return false;
      const haystack = `${sale.receipt_number || ""} ${sale.customer_name || ""} ${sale.customer_identification || ""} ${sale.customer_phone || ""}`.toLocaleLowerCase("es");
      return !query || haystack.includes(query);
    });
    const pendingCount = apartados.filter(sale => Number(sale.balance_due || 0) > 0.009).length;
    $("apartadoCountBadge").textContent = String(pendingCount);
    $("apartadoResultsSummary").textContent = `Mostrando ${rows.length} apartados · ${pendingCount} con saldo pendiente`;
    if (!rows.length) {
      $("apartadoList").innerHTML = '<p class="sales-empty-state">No hay apartados con esos criterios.</p>';
      return;
    }
    $("apartadoList").innerHTML = rows.map(sale => {
      const partial = Number(sale.balance_due || 0) > 0.009;
      const payments = sale.bytech_sale_payments || [];
      return `<article class="sales-report-card"><div class="sales-report-main">
        <div class="sales-report-title"><strong>${esc(sale.receipt_number)}</strong><span class="sales-status-tag ${partial ? "pending" : "completed"}">${partial ? "Saldo pendiente" : "Apartado pagado"}</span></div>
        <small>${esc(fmtDate(sale.created_at))} · ${esc(sale.customer_name || "Consumidor final")}</small>
        <small>Total ${esc(fmtMoney(sale.total))} · Abonado ${esc(fmtMoney(sale.amount_paid))} · ${payments.length} ${payments.length === 1 ? "pago" : "pagos"}</small>
        <strong class="sales-report-total">Saldo: ${esc(fmtMoney(sale.balance_due))}</strong>
      </div><div class="sales-report-actions">${partial ? `<button type="button" data-apartado-action="history" data-sale-id="${esc(sale.id)}">Historial / abonar</button>` : `<button type="button" data-apartado-action="history" data-sale-id="${esc(sale.id)}">Ver historial</button>`}<button type="button" data-apartado-action="pdf" data-sale-id="${esc(sale.id)}">PDF</button><button type="button" class="sales-cancel-button" data-apartado-action="cancel" data-sale-id="${esc(sale.id)}">Anular venta</button></div></article>`;
    }).join("");
  }

  function openPaymentModal(sale) {
    paymentTarget = sale;
    $("paymentSaleId").value = sale.id;
    $("paymentModalSaleLabel").textContent = `${sale.receipt_number} · ${sale.customer_name || "Consumidor final"}`;
    const balance = Number(sale.balance_due || 0);
    $("paymentBalanceLabel").textContent = fmtMoney(balance);
    $("paymentAmount").max = String(balance);
    $("paymentAmount").value = String(balance);
    $("paymentMethodMore").value = sale.payment_method || "No especificado";
    $("paymentModalTitle").textContent = balance > 0.009 ? "Registrar abono" : "Historial de pagos";
    $("paymentForm").classList.toggle("hidden", balance <= 0.009);
    const payments = [...(sale.bytech_sale_payments || [])].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    $("paymentHistory").innerHTML = payments.length ? payments.map((payment, index) => `
      <div class="sales-payment-history-row"><span><strong>${index + 1}. ${esc(payment.is_initial ? "Abono inicial" : "Abono")}</strong><small>${esc(fmtDate(payment.created_at))} · ${esc(payment.payment_method || "No especificado")}${payment.reference ? ` · Ref. ${esc(payment.reference)}` : ""}</small></span><b>${esc(fmtMoney(payment.amount))}</b></div>`).join("") : '<p class="sales-empty-state">No hay pagos registrados.</p>';
    $("paymentModal").classList.remove("hidden");
    $("paymentAmount").focus();
  }

  function closePaymentModal() {
    $("paymentModal").classList.add("hidden");
    $("paymentForm").reset();
    paymentTarget = null;
    $("paymentModalTitle").textContent = "Registrar abono";
    $("paymentForm").classList.remove("hidden");
  }


  async function saveAdditionalPayment(event) {
    event.preventDefault();
    const saleId = $("paymentSaleId").value;
    const amount = Number($("paymentAmount").value || 0);
    const paymentMethod = $("paymentMethodMore").value;
    const paymentReference = $("paymentReference").value.trim();
    const paymentNotes = $("paymentNotes").value.trim();
    if (!saleId || !Number.isFinite(amount) || amount <= 0) return setStatus("Ingresá un monto válido para el abono.", "error");
    const button = $("paymentForm").querySelector('button[type="submit"]');
    setBusy(button, true, "Registrando…");
    let paymentSaved = false;
    try {
      const { data, error } = await db.rpc("add_bytech_sale_payment", {
        p_sale_id: saleId,
        p_amount: Number(amount.toFixed(2)),
        p_payment_method: paymentMethod,
        p_reference: paymentReference,
        p_notes: paymentNotes
      });
      if (error) throw error;
      paymentSaved = true;
      const result = Array.isArray(data) ? data[0] : data;
      try { await loadReportSales(); }
      catch (refreshError) {
        console.warn("El abono se guardó, pero no se pudo actualizar la lista:", refreshError);
        closePaymentModal();
        setStatus("El abono sí quedó registrado en Supabase, pero no se pudo actualizar el historial. Actualizá Apartados antes de registrar otro abono para evitar duplicarlo.", "error");
        return;
      }
      closePaymentModal();
      const updated = reportSalesAll.find(sale => sale.id === saleId);
      if (updated) {
        try {
          downloadPdf(updated);
        } catch (pdfError) { console.warn("No se pudo generar el comprobante del abono", pdfError); }
      }
      setStatus(result?.balance_due > 0 ? `Abono registrado. Nuevo saldo: ${fmtMoney(result.balance_due)}.` : "Abono registrado. La venta quedó completamente pagada.", "success");
    } catch (error) {
      console.error(error);
      setStatus(paymentSaved
        ? "El abono sí quedó registrado. Actualizá el historial antes de intentar otra operación."
        : (error.message || "No se pudo registrar el abono."), "error");
    } finally {
      setBusy(button, false);
    }
  }

  async function handleApartadoAction(event) {
    const button = event.target.closest("button[data-apartado-action]");
    if (!button) return;
    const sale = reportSalesAll.find(row => row.id === button.dataset.saleId);
    if (!sale) return;
    if (button.dataset.apartadoAction === "pdf") {
      try { downloadPdf(sale); } catch (error) { setStatus(error.message || "No se pudo generar el PDF.", "error"); }
      return;
    }
    if (button.dataset.apartadoAction === "cancel") {
      try { await cancelSaleRecord(sale, button); }
      catch (error) { setStatus(error.message || "No se pudo anular la venta.", "error"); }
      return;
    }
    openPaymentModal(sale);
  }

  async function applySaleCoupon() {
    if (activeProformaId) return setStatus("Quitá la conversión de proforma antes de aplicar un cupón.", "error");
    if (!selectedItems.length) return setStatus("Agregá productos antes de aplicar un cupón.", "error");
    const code = $("saleCouponCode").value.trim().toUpperCase();
    if (!code) return setStatus("Escribí el código del cupón.", "error");
    const totals = saleTotals();
    const button = $("applySaleCouponBtn");
    setBusy(button, true, "Validando…");
    try {
      const { data, error } = await db.rpc("preview_bytech_coupon", {
        p_code: code,
        p_customer_id: selectedCustomer?.id || null,
        p_customer_identification: $("customerIdentification").value.trim(),
        p_customer_name: $("customerName").value.trim() || "Consumidor final",
        p_subtotal: Number(totals.netBeforeExtra.toFixed(2))
      });
      if (error) throw error;
      const coupon = Array.isArray(data) ? data[0] : data;
      if (!coupon) throw new Error("No se pudo validar el cupón.");
      const storedCoupon = couponsCache.find(row => String(row.code || "").toUpperCase() === code);
      if (!storedCoupon) throw new Error("No se encontró la configuración del cupón. Actualizá el listado de cupones y volvé a intentarlo.");
      coupon.allow_with_other_discounts = Boolean(storedCoupon.allow_with_other_discounts);
      coupon.discount_type = coupon.discount_type || storedCoupon.discount_type;
      coupon.discount_value = Number(coupon.discount_value ?? storedCoupon.discount_value ?? 0);
      if (coupon.audience === "individual" && coupon.assigned_customer_id !== (selectedCustomer?.id || null)) throw new Error("Este cupón es individual y está asignado a otro cliente.");
      const eligibleIds = Array.isArray(coupon.product_ids) && coupon.product_ids.length
        ? new Set(coupon.product_ids.map(String)) : null;
      const eligibleItems = selectedItems.filter(item => !eligibleIds || eligibleIds.has(String(item.product.id)));
      const hasCatalogPromotion = eligibleItems.some(item => regularPrice(item.product) - effectivePrice(item.product) > 0.009);
      const hasItemDiscount = eligibleItems.some(item => itemDiscountAmount(item) > 0.009);
      if (!coupon.allow_with_other_discounts && (totals.extraDiscount > 0.009 || hasCatalogPromotion || hasItemDiscount)) {
        throw new Error("Este cupón no permite acumularse con otros descuentos. Desactivá el descuento general y quitá las promociones o descuentos por artículo de los productos incluidos, o usá un cupón acumulable.");
      }
      const eligibleSubtotalBeforeGeneral = eligibleItems.reduce((sum, item) => {
        return sum + itemLineBase(item) - itemDiscountAmount(item);
      }, 0);
      if (eligibleSubtotalBeforeGeneral <= 0) throw new Error("Este cupón no aplica a los productos seleccionados.");
      const allocatedGeneralDiscount = coupon.allow_with_other_discounts && totals.netBeforeExtra > 0
        ? totals.extraDiscount * (eligibleSubtotalBeforeGeneral / totals.netBeforeExtra) : 0;
      const eligibleSubtotal = Math.max(0, eligibleSubtotalBeforeGeneral - allocatedGeneralDiscount);
      if (eligibleSubtotal + 0.009 < Number(coupon.min_purchase_amount || 0)) throw new Error(`La compra mínima aplicable para este cupón es ${fmtMoney(coupon.min_purchase_amount)}.`);
      coupon.discount_amount = coupon.discount_type === "percent"
        ? Math.round(eligibleSubtotal * Number(coupon.discount_value) / 100 * 100) / 100
        : Math.min(eligibleSubtotal, Number(coupon.discount_value));
      coupon.discount_amount = Math.round(coupon.discount_amount * 100) / 100;
      coupon.code = coupon.coupon_code || code;
      activeCoupon = coupon;
      $("saleCouponCode").value = coupon.coupon_code || code;
      $("saleCouponStatus").textContent = `${coupon.coupon_code || code}: descuento ${fmtMoney(coupon.discount_amount)} aplicado. ${coupon.allow_with_other_discounts ? "Acumulable con otros descuentos." : "No acumulable con otros descuentos."} Vence: ${coupon.expires_on || "sin fecha"}.`;
      $("clearSaleCouponBtn").classList.remove("hidden");
      renderCartTotals();
      setStatus(`Cupón ${coupon.coupon_code || code} validado. El descuento se confirmará al registrar la venta.`, "success");
    } catch (error) {
      activeCoupon = null;
      $("clearSaleCouponBtn").classList.add("hidden");
      renderCartTotals();
      setStatus(error.message || "No se pudo aplicar el cupón.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  function clearSaleCoupon() {
    activeCoupon = null;
    $("saleCouponCode").value = "";
    $("saleCouponStatus").textContent = "Cupón retirado. Podés usar el descuento adicional general.";
    $("clearSaleCouponBtn").classList.add("hidden");
    renderCartTotals();
  }

  function renderCouponProductOptions() {
    const container = $("couponProductsList");
    if (!container) return;
    const query = $("couponProductSearch")?.value.trim().toLocaleLowerCase("es") || "";
    const activeProducts = products.filter(product => product.status === "active").slice().sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "es"));
    const visible = activeProducts.filter(product => [product.title, product.brand, product.slug].filter(Boolean).join(" ").toLocaleLowerCase("es").includes(query));
    const selectedCount = couponSelectedProductIds.size;
    if ($("couponProductsSummary")) $("couponProductsSummary").textContent = `${selectedCount} producto(s) seleccionado(s) de ${activeProducts.length}`;
    if (!visible.length) {
      container.innerHTML = '<div class="sales-coupon-product-empty">No hay productos que coincidan con esa búsqueda.</div>';
      return;
    }
    container.innerHTML = visible.map(product => `
      <label class="sales-coupon-product-option">
        <input type="checkbox" data-coupon-product="${esc(product.id)}" ${couponSelectedProductIds.has(String(product.id)) ? "checked" : ""}>
        <span><strong>${esc(product.title || "Producto")}</strong><small>${esc([product.slug || "Sin código", product.brand || "Sin marca", `Stock: ${Number(product.stock || 0)}`].join(" · "))}</small></span>
      </label>`).join("");
  }

  async function loadCoupons() {
    $("couponList").innerHTML = '<p class="sales-empty-state">Consultando cupones…</p>';
    const [couponResult, redemptionResult] = await Promise.all([
      (async () => {
        const rows = [];
        const pageSize = 1000;
        let offset = 0;
        while (true) {
          const { data: page, error: pageError } = await db.from("bytech_coupons")
            .select("*").order("created_at", { ascending: false }).range(offset, offset + pageSize - 1);
          if (pageError) throw pageError;
          rows.push(...(page || []));
          if (!page || page.length < pageSize) break;
          offset += pageSize;
        }
        return rows;
      })(),
      (async () => {
        const rows = [];
        const pageSize = 1000;
        let offset = 0;
        while (true) {
          const { data: page, error: pageError } = await db.from("bytech_coupon_redemptions")
            .select("id,coupon_id,sale_id,coupon_code,customer_key,customer_name,discount_amount,redeemed_at")
            .order("redeemed_at", { ascending: false }).range(offset, offset + pageSize - 1);
          if (pageError) throw pageError;
          rows.push(...(page || []));
          if (!page || page.length < pageSize) break;
          offset += pageSize;
        }
        return rows;
      })()
    ]);
    const redemptions = redemptionResult || [];
    couponsCache = couponResult || [];
    couponRedemptionsCache = redemptions;
    couponRedemptionSales = new Map();
    const saleIds = [...new Set(redemptions.map(row => row.sale_id).filter(Boolean))];
    for (let i = 0; i < saleIds.length; i += 200) {
      const batch = saleIds.slice(i, i + 200);
      const { data: sales, error: salesError } = await db.from("bytech_sales")
        .select("id,receipt_number,created_at,sale_status,total,cancellation_reason,cancelled_at")
        .in("id", batch);
      if (salesError) throw salesError;
      (sales || []).forEach(sale => couponRedemptionSales.set(sale.id, sale));
    }
    const customerSelect = $("couponAssignedCustomer");
    if (customerSelect) customerSelect.innerHTML = '<option value="">Seleccioná un cliente</option>' + customersCache.filter(c => c.is_active !== false).map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.identification ? ` · ${esc(c.identification)}` : ""}</option>`).join("");
    renderCouponProductOptions();
    couponUsageCounts = new Map();
    (redemptions || []).forEach(row => couponUsageCounts.set(row.coupon_id, (couponUsageCounts.get(row.coupon_id) || 0) + 1));
    renderCoupons();
  }

  function renderCoupons() {
    const query = $("couponSearch").value.trim().toUpperCase();
    const rows = couponsCache.filter(coupon => !query || coupon.code.includes(query));
    $("couponListSummary").textContent = `${rows.length} de ${couponsCache.length} cupones`;
    if (!rows.length) {
      $("couponList").innerHTML = '<p class="sales-empty-state">No hay cupones registrados.</p>';
      return;
    }
    $("couponList").innerHTML = rows.map(coupon => {
      const value = coupon.discount_type === "percent" ? `${Number(coupon.discount_value)} %` : fmtMoney(coupon.discount_value);
      const used = couponUsageCounts.get(coupon.id) || 0;
      const uses = `${used}/${Number(coupon.usage_limit || 0)} usos totales`;
      const currentStatus = couponCurrentStatus(coupon);
      const statusClass = currentStatus === "Activo" ? "completed" : (currentStatus === "Agotado" || currentStatus === "Vencido" || currentStatus === "Inactivo" ? "cancelled" : "pending");
      return `<article class="sales-report-card"><div class="sales-report-main"><div class="sales-report-title"><strong>${esc(coupon.code)}</strong><span class="sales-status-tag ${statusClass}">${esc(currentStatus)}</span></div>
        <small>Descuento: ${esc(value)} · Compra mínima: ${esc(fmtMoney(coupon.min_purchase_amount))}</small>
        <small>Vigencia: ${esc(coupon.starts_on || "Desde ahora")} – ${esc(coupon.expires_on || "Fecha no definida")} · ${esc(uses)}</small>
        <small>Máximo por cliente: ${Number(coupon.per_customer_limit || 1)} · ${coupon.audience === "individual" ? "Individual" : "Público"}</small>
        <small>${coupon.allow_with_other_discounts ? "Acumulable con otros descuentos" : "No acumulable con otros descuentos"}</small>
        <small>Aplicación: ${Array.isArray(coupon.product_ids) && coupon.product_ids.length ? `${coupon.product_ids.length} producto(s) seleccionado(s)` : "Todos los productos"}${coupon.audience === "individual" ? ` · Cliente: ${esc(customersCache.find(c => c.id === coupon.assigned_customer_id)?.name || "Asignado")}` : ""}</small></div>
        <div class="sales-report-actions"><button type="button" data-coupon-action="pdf" data-coupon-id="${esc(coupon.id)}">PDF del cupón</button><button type="button" data-coupon-action="toggle" data-coupon-id="${esc(coupon.id)}">${coupon.is_active ? "Desactivar" : "Activar"}</button></div></article>`;
    }).join("");
  }

  function couponCurrentStatus(coupon, today = null) {
    if (!today) {
      const localDate = costaRicaDateParts(new Date());
      today = `${localDate.year}-${localDate.month}-${localDate.day}`;
    }
    if (!coupon.is_active) return "Inactivo";
    if (coupon.starts_on && coupon.starts_on > today) return "Programado";
    if (coupon.expires_on && coupon.expires_on < today) return "Vencido";
    const used = couponUsageCounts.get(coupon.id) || 0;
    if (used >= Number(coupon.usage_limit || 0)) return "Agotado";
    return "Activo";
  }

  function exportCouponUsageCsv() {
    const headers = [
      "codigo_cupon", "estado_cupon", "tipo_descuento", "valor_descuento", "fecha_inicio", "fecha_vencimiento",
      "usos_registrados", "limite_usos_totales", "limite_por_cliente", "distribucion", "cliente_asignado",
      "alcance_productos", "acumulable_con_otros_descuentos", "estado_uso", "fecha_uso", "cliente_que_uso", "identificador_cliente",
      "numero_venta", "id_venta", "monto_descuento_crc", "estado_venta", "total_venta_crc", "motivo_anulacion"
    ];
    const rows = [];
    const redemptionsByCoupon = new Map();
    couponRedemptionsCache.forEach(redemption => {
      if (!redemptionsByCoupon.has(redemption.coupon_id)) redemptionsByCoupon.set(redemption.coupon_id, []);
      redemptionsByCoupon.get(redemption.coupon_id).push(redemption);
    });
    couponsCache.forEach(coupon => {
      const uses = redemptionsByCoupon.get(coupon.id) || [];
      const assignedCustomer = customersCache.find(customer => customer.id === coupon.assigned_customer_id);
      const base = [
        coupon.code, couponCurrentStatus(coupon), coupon.discount_type === "percent" ? "Porcentaje" : "Monto fijo",
        coupon.discount_value, coupon.starts_on || "", coupon.expires_on || "", uses.length,
        coupon.usage_limit, coupon.per_customer_limit, coupon.audience === "individual" ? "Individual" : "Publico",
        assignedCustomer?.name || "", Array.isArray(coupon.product_ids) && coupon.product_ids.length ? `${coupon.product_ids.length} productos seleccionados` : "Todos los productos",
        coupon.allow_with_other_discounts ? "true" : "false"
      ];
      if (!uses.length) {
        rows.push([...base, "Sin uso registrado", "", "", "", "", "", "", "", "", ""]);
        return;
      }
      uses.forEach(redemption => {
        const sale = couponRedemptionSales.get(redemption.sale_id);
        const saleStatus = sale?.sale_status === "cancelled" ? "Venta anulada" : (sale ? "Venta completada" : "Venta no disponible");
        rows.push([
          ...base, sale?.sale_status === "cancelled" ? "Usado en venta anulada" : "Usado", redemption.redeemed_at || "",
          redemption.customer_name || "", redemption.customer_key || "", sale?.receipt_number || "", redemption.sale_id || "",
          redemption.discount_amount, saleStatus, sale?.total ?? "", sale?.cancellation_reason || ""
        ]);
      });
    });
    if (!rows.length) return setStatus("No hay cupones para exportar.", "error");
    const localDate = costaRicaDateParts(new Date());
    downloadCsv(`Bytech-reporte-cupones-${localDate.year}-${localDate.month}-${localDate.day}.csv`, headers, rows);
    setStatus(`Reporte de cupones descargado: ${couponsCache.length} cupones y ${couponRedemptionsCache.length} usos registrados.`, "success");
  }

  async function submitCouponForm(event) {
    event.preventDefault();
    const code = $("couponCode").value.trim().toUpperCase();
    const type = $("couponType").value;
    const value = Number($("couponValue").value || 0);
    const min = Number($("couponMinPurchase").value || 0);
    const usageLimit = Number($("couponUsageLimit").value || 0);
    const perCustomer = Number($("couponPerCustomerLimit").value || 0);
    const audience = $("couponAudience").value;
    const assignedCustomerId = $("couponAssignedCustomer").value || null;
    const scope = $("couponScope").value;
    const productIds = scope === "selected" ? [...couponSelectedProductIds] : null;
    if (audience === "individual" && !assignedCustomerId) return setStatus("Seleccioná el cliente al que se asignará este cupón individual.", "error");
    if (scope === "selected" && !productIds.length) return setStatus("Seleccioná al menos un producto para este cupón.", "error");
    if (code.length < 3 || !/^[A-Z0-9_-]+$/.test(code)) return setStatus("El código debe tener al menos 3 caracteres y usar solo letras, números, guion o guion bajo.", "error");
    if (!Number.isFinite(value) || value <= 0 || (type === "percent" && value > 100)) return setStatus("El valor del cupón no es válido.", "error");
    if (!Number.isFinite(min) || min < 0 || !Number.isInteger(perCustomer) || perCustomer < 1 || perCustomer > 100 || !Number.isInteger(usageLimit) || usageLimit < 1 || usageLimit > 10000) return setStatus("Los cupones requieren un límite total de 1 a 10.000 usos y un límite por cliente de 1 a 100.", "error");
    if (!$("couponExpiresOn").value) return setStatus("Definí una fecha de vencimiento para que el cupón no quede vigente indefinidamente.", "error");
    if ($("couponStartsOn").value && $("couponExpiresOn").value && $("couponStartsOn").value > $("couponExpiresOn").value) return setStatus("La fecha inicial no puede ser posterior al vencimiento.", "error");
    const button = $("couponForm").querySelector('button[type="submit"]');
    setBusy(button, true, "Guardando…");
    try {
      const { error } = await db.from("bytech_coupons").insert({
        code,
        discount_type: type,
        discount_value: Number(value.toFixed(2)),
        min_purchase_amount: Number(min.toFixed(2)),
        starts_on: $("couponStartsOn").value || null,
        expires_on: $("couponExpiresOn").value || null,
        usage_limit: usageLimit,
        per_customer_limit: perCustomer,
        audience,
        assigned_customer_id: audience === "individual" ? assignedCustomerId : null,
        product_ids: productIds,
        allow_with_other_discounts: Boolean($("couponAllowWithOtherDiscounts")?.checked),
        is_active: true,
        created_by: currentUser?.id || null
      });
      if (error) throw error;
      $("couponForm").reset();
      couponSelectedProductIds = new Set();
      $("couponProductSearch").value = "";
      renderCouponProductOptions();
      $("couponAssignedCustomerWrap").classList.add("hidden");
      $("couponProductsWrap").classList.add("hidden");
      $("couponPerCustomerLimit").value = "1";
      $("couponMinPurchase").value = "0";
      await loadCoupons();
      setStatus(`Cupón ${code} creado.`, "success");
    } catch (error) {
      console.error(error);
      setStatus(error.message || "No se pudo guardar el cupón.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  async function downloadCouponPdf(coupon) {
    // Refrescar el logo desde Supabase justo al emitir el cupón, no desde el fondo gráfico.
    await loadLogoForPdf();
    if (!window.jspdf?.jsPDF) throw new Error("No se pudo cargar el generador de PDF.");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "mm", format: [210, 118.125], orientation: "landscape", compress: true });
    const w = doc.internal.pageSize.getWidth();
    const h = doc.internal.pageSize.getHeight();
    const centerX = w / 2;
    const safeCode = String(coupon.code || "BYTECH").trim().toUpperCase();
    const amount = Number(coupon.discount_value || 0);
    const discountValue = coupon.discount_type === "percent"
      ? `${amount}%`
      : `₡${String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, " ")}`;
    const assignedCustomer = coupon.audience === "individual"
      ? customersCache.find(customer => customer.id === coupon.assigned_customer_id)?.name || "Cliente asignado"
      : "";
    const productIds = Array.isArray(coupon.product_ids) ? coupon.product_ids : [];
    const isStackable = Boolean(coupon.allow_with_other_discounts);

    let hasCustomFonts = false;
    const fontPack = window.BytechPdfFonts;
    if (fontPack?.regular && fontPack?.display) {
      try {
        doc.addFileToVFS("BytechSans-Regular.ttf", fontPack.regular);
        doc.addFont("BytechSans-Regular.ttf", "BytechSans", "normal");
        doc.addFileToVFS("BytechDisplay-ExtraBold.ttf", fontPack.display);
        doc.addFont("BytechDisplay-ExtraBold.ttf", "BytechDisplay", "bold");
        hasCustomFonts = true;
      } catch (fontError) {
        console.warn("No se pudo registrar la tipografía del cupón; se usará una fuente de respaldo.", fontError);
      }
    }
    const setCouponFont = (weight = "normal") => {
      if (hasCustomFonts) doc.setFont(weight === "bold" ? "BytechDisplay" : "BytechSans", weight);
      else doc.setFont("helvetica", weight);
    };
    const addTrackedText = (text, x, y, options = {}) => {
      if (typeof doc.setCharSpace === "function") doc.setCharSpace(options.charSpace ?? 0.45);
      doc.text(text, x, y, options);
      if (typeof doc.setCharSpace === "function") doc.setCharSpace(0);
    };

    if (couponBackgroundDataUrl) {
      doc.addImage(couponBackgroundDataUrl, "JPEG", 0, 0, w, h, undefined, "FAST");
    } else {
      doc.setFillColor(5, 8, 15);
      doc.rect(0, 0, w, h, "F");
      doc.setFillColor(18, 91, 166);
      doc.rect(0, 0, w, 1.2, "F");
    }

    // El logo nunca está incrustado en el fondo. Se carga desde Supabase para
    // que los cupones nuevos siempre reflejen el logo vigente de la tienda.
    addLogoToPdf(doc, 12, 8.5, 27, 14);

    // Etiqueta superior para reforzar el aspecto de cupón premium.
    doc.setFillColor(7, 24, 43);
    doc.setDrawColor(67, 160, 255);
    doc.setLineWidth(0.35);
    doc.roundedRect(151, 9, 45, 9, 3, 3, "FD");
    setCouponFont("bold");
    doc.setFontSize(5.5);
    doc.setTextColor(176, 218, 255);
    addTrackedText("CUPÓN EXCLUSIVO", 173.5, 14.8, { align: "center", charSpace: 0.55 });

    setCouponFont("bold");
    doc.setFontSize(8.2);
    doc.setTextColor(230, 242, 255);
    addTrackedText("UN BENEFICIO ESPECIAL PARA VOS", centerX, 29, { align: "center", charSpace: 0.7 });
    doc.setDrawColor(47, 145, 246);
    doc.setLineWidth(0.7);
    doc.line(77, 34, 133, 34);

    setCouponFont("bold");
    let discountSize = coupon.discount_type === "percent" ? 39 : 34;
    while (discountSize > 22) {
      doc.setFontSize(discountSize);
      if (doc.getTextWidth(discountValue) <= 145) break;
      discountSize -= 1;
    }
    doc.setTextColor(8, 77, 150);
    doc.text(discountValue, centerX + 0.35, 59.4, { align: "center" });
    doc.setTextColor(107, 194, 255);
    doc.text(discountValue, centerX, 58.8, { align: "center" });
    setCouponFont("bold");
    doc.setFontSize(7.6);
    doc.setTextColor(244, 249, 255);
    addTrackedText("DE DESCUENTO", centerX, 66, { align: "center", charSpace: 1.25 });

    // Placa de código estilo ticket, con muescas laterales y tipografía de alto peso.
    doc.setFillColor(5, 17, 31);
    doc.setDrawColor(92, 180, 255);
    doc.setLineWidth(0.5);
    doc.roundedRect(56, 73, 98, 18, 2.8, 2.8, "FD");
    doc.setFillColor(5, 17, 31);
    doc.circle(56, 82, 2.2, "F");
    doc.circle(154, 82, 2.2, "F");
    setCouponFont("bold");
    doc.setFontSize(5.2);
    doc.setTextColor(131, 190, 244);
    addTrackedText("CÓDIGO DE TU CUPÓN", centerX, 78, { align: "center", charSpace: 0.85 });
    let codeSize = 12.2;
    while (codeSize > 7.5) {
      doc.setFontSize(codeSize);
      if (doc.getTextWidth(safeCode) <= 84) break;
      codeSize -= 0.5;
    }
    doc.setTextColor(248, 252, 255);
    doc.text(safeCode, centerX, 87.2, { align: "center" });

    setCouponFont("normal");
    doc.setFontSize(6.1);
    doc.setTextColor(221, 235, 250);
    doc.text("Presentá este código al pagar tu compra", centerX, 98, { align: "center" });

    const conditions = [];
    if (coupon.expires_on) {
      const match = String(coupon.expires_on).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const dateLabel = match ? `${match[3]}/${match[2]}/${match[1]}` : String(coupon.expires_on);
      conditions.push(`Válido hasta ${dateLabel}`);
    }
    if (Number(coupon.min_purchase_amount || 0) > 0) conditions.push(`Compra mínima ${pdfMoney(coupon.min_purchase_amount)}`);
    if (productIds.length) conditions.push("En productos seleccionados");
    if (assignedCustomer) conditions.push(`Para: ${assignedCustomer}`);
    const conditionText = conditions.join("   ·   ") || "Válido según condiciones de la promoción";
    doc.setFontSize(5.3);
    doc.setTextColor(170, 198, 229);
    const conditionLines = doc.splitTextToSize(conditionText, 175).slice(0, 2);
    doc.text(conditionLines, centerX, conditionLines.length > 1 ? 104 : 105, { align: "center" });

    doc.setFontSize(5.1);
    doc.setTextColor(isStackable ? 105 : 145, isStackable ? 204 : 164, isStackable ? 255 : 188);
    doc.text(isStackable ? "Acumulable con otros descuentos." : "No acumulable con otros descuentos.", centerX, 112, { align: "center" });

    doc.save(`BYTECH-CUPON-${safeCode.replace(/[^A-Z0-9_-]/gi, "-")}.pdf`);
  }

  async function handleCouponAction(event) {
    const button = event.target.closest("button[data-coupon-action]");
    if (!button) return;
    const coupon = couponsCache.find(row => row.id === button.dataset.couponId);
    if (!coupon) return;
    if (button.dataset.couponAction === "pdf") {
      try { await downloadCouponPdf(coupon); } catch (error) { setStatus(error.message || "No se pudo generar el PDF del cupón.", "error"); }
      return;
    }
    setBusy(button, true, "Actualizando…");
    try {
      const { error } = await db.from("bytech_coupons").update({ is_active: !coupon.is_active }).eq("id", coupon.id);
      if (error) throw error;
      await loadCoupons();
      setStatus(`Cupón ${coupon.code} ${coupon.is_active ? "desactivado" : "activado"}.`, "success");
    } catch (error) {
      setStatus(error.message || "No se pudo actualizar el cupón.", "error");
    } finally { setBusy(button, false); }
  }

  function csvCell(value) {
    let text = String(value ?? "");
    if (/^[\s]*[=+@]/.test(text) || /^[\s]*-[0-9]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function downloadCsv(filename, headers, rows) {
    const csv = "\uFEFF" + [headers, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function reportFilePeriod() {
    return `${$("reportFrom").value || "inicio"}-${$("reportTo").value || "actual"}`;
  }

  function getExportSalesInPeriod() {
    return getReportPeriodSales();
  }

  function exportSalesHeadersCsv() {
    const periodSales = getExportSalesInPeriod();
    if (!periodSales.length) return setStatus("No hay ventas para exportar en el período seleccionado.", "error");
    const headers = ["sale_id", "receipt_number", "created_at", "sale_status", "customer_id", "customer_name", "customer_identification", "customer_email", "customer_phone", "customer_address", "seller_name", "seller_identification", "seller_contact", "payment_method", "subtotal_regular_crc", "subtotal_after_product_discount_crc", "product_discount_total_crc", "sale_discount_total_crc", "shipping_included", "shipping_cost_crc", "total_crc", "email_sent_at", "cancellation_reason", "cancelled_at"];
    const rows = periodSales.map(sale => [
      sale.id, sale.receipt_number, sale.created_at, sale.sale_status || "completed", sale.customer_id,
      sale.customer_name, sale.customer_identification, sale.customer_email, sale.customer_phone, sale.customer_address,
      sale.seller_name, sale.seller_identification, sale.seller_contact, sale.payment_method,
      sale.subtotal, sale.subtotal_after_product_discount, sale.product_discount_total, sale.sale_discount_total,
      sale.shipping_included ? "true" : "false", sale.shipping_included ? sale.shipping_cost : 0, sale.total,
      sale.email_sent_at, sale.cancellation_reason, sale.cancelled_at
    ]);
    downloadCsv(`Bytech-ventas-cabecera-${reportFilePeriod()}.csv`, headers, rows);
    setStatus(`CSV de cabecera descargado: ${rows.length.toLocaleString("es-CR")} ventas.`, "success");
  }

  function exportSalesLinesCsv() {
    const periodSales = getExportSalesInPeriod();
    const rows = periodSales.flatMap(sale => (sale.bytech_sale_items || []).map(item => [
      item.id, sale.id, sale.receipt_number, sale.created_at, sale.sale_status || "completed",
      item.product_id, item.product_code, item.product_name, item.product_brand, item.quantity,
      item.unit_price, item.unit_regular_price, Number(item.unit_regular_price || 0) * Number(item.quantity || 0),
      item.product_discount_total, item.item_discount_type || "amount", item.item_discount_value || 0,
      item.item_discount_total || 0, item.line_total
    ]));
    if (!rows.length) return setStatus("No hay líneas de productos para exportar en el período seleccionado.", "error");
    const headers = ["sale_item_id", "sale_id", "receipt_number", "sale_created_at", "sale_status", "product_id", "product_code", "product_name_snapshot", "product_brand_snapshot", "quantity", "unit_price_crc", "unit_regular_price_crc", "line_gross_regular_crc", "catalog_discount_total_crc", "item_discount_type", "item_discount_value", "item_discount_total_crc", "line_total_after_item_discounts_crc"];
    downloadCsv(`Bytech-ventas-detalle-productos-${reportFilePeriod()}.csv`, headers, rows);
    setStatus(`CSV de detalle descargado: ${rows.length.toLocaleString("es-CR")} líneas de productos.`, "success");
  }

  async function exportProductsCatalogCsv() {
    const button = $("exportProductsCsv");
    setBusy(button, true, "Consultando catálogo…");
    try {
      // Tabla maestra compacta: conserva el product_id para relacionarla con ventas-detalle.
      // Se omiten imágenes, galerías, características, textos de WhatsApp y metadatos internos.
      const fields = "id,slug,title,brand,parent_category,category,price,normal_price,discount_price,discount_percentage,stock,status";
      const pageSize = 1000;
      const catalog = [];
      let offset = 0;
      while (true) {
        const { data, error } = await db.from("products")
          .select(fields)
          .order("title", { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        const page = data || [];
        catalog.push(...page);
        if (page.length < pageSize) break;
        offset += pageSize;
      }
      if (!catalog.length) throw new Error("No se encontraron productos en el catálogo.");

      const headers = [
        "product_id", "product_code", "product_name", "brand", "parent_category", "category",
        "regular_price_crc", "discount_price_crc", "current_price_crc", "discount_percentage",
        "stock_units", "product_status", "available_for_sale"
      ];
      const rows = catalog.map(product => {
        const regularPrice = Number(product.normal_price ?? product.price ?? 0);
        const discountPrice = product.discount_price == null || product.discount_price === ""
          ? ""
          : Number(product.discount_price);
        const currentPrice = Number(product.price ?? (discountPrice !== "" ? discountPrice : regularPrice));
        const discountPercentage = product.discount_percentage != null
          ? Number(product.discount_percentage)
          : (discountPrice !== "" && regularPrice > 0 && discountPrice < regularPrice
            ? Math.round(((regularPrice - discountPrice) / regularPrice) * 100)
            : 0);
        const stock = Number(product.stock || 0);
        const active = String(product.status || "active") === "active";
        return [
          product.id,
          product.slug,
          product.title,
          product.brand,
          product.parent_category,
          product.category,
          regularPrice,
          discountPrice,
          currentPrice,
          discountPercentage,
          stock,
          product.status || "active",
          active && stock > 0
        ];
      });
      downloadCsv(`Bytech-catalogo-productos-${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
      setStatus(`Catálogo simplificado exportado: ${rows.length.toLocaleString("es-CR")} productos y ${headers.length} columnas.`, "success");
    } catch (error) {
      console.error(error);
      setStatus(error.message || "No se pudo exportar el catálogo de productos.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  function setDefaultReportDates() {
    const now = new Date();
    const dateParts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Costa_Rica", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const part = type => dateParts.find(item => item.type === type)?.value || "00";
    const today = `${part("year")}-${part("month")}-${part("day")}`;
    const firstDay = `${today.slice(0, 8)}01`;
    $("reportFrom").value = firstDay;
    $("reportTo").value = today;
    $("invoiceFrom").value = "";
    $("invoiceTo").value = "";
    $("todayLabel").textContent = dateOnly.format(now);
  }

  async function switchTab(tab) {
    const panels = ["facturar", "facturas", "proformas", "apartados", "cupones", "reportes", "clientes"];
    document.querySelectorAll(".sales-tab").forEach(button => button.classList.toggle("is-active", button.dataset.tab === tab));
    panels.forEach(name => {
      const panel = $(`${name}Panel`);
      if (panel) panel.classList.toggle("is-active", name === tab);
    });
    if (["facturas", "reportes", "apartados"].includes(tab) && !reportSalesAll.length) {
      try { await loadReportSales(); }
      catch (error) { setStatus(error.message || "No se pudo cargar el historial comercial.", "error"); }
    }
    if (tab === "clientes") {
      try { await loadCustomers(); }
      catch (error) { setStatus(error.message || "No se pudo cargar el directorio de clientes.", "error"); }
    }
    if (tab === "proformas") {
      try { await loadProformas(); }
      catch (error) { setStatus(error.message || "No se pudieron cargar las proformas. Ejecutá las migraciones SQL V12.5.7 y V12.5.8.", "error"); }
    }
    if (tab === "apartados") renderApartados();
    if (tab === "cupones") {
      try { await loadCoupons(); }
      catch (error) { setStatus(error.message || "No se pudieron cargar los cupones. Ejecutá las migraciones SQL V12.5.7 y V12.5.8.", "error"); }
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function initialize() {
    try {
      await ensureAdmin();
      setConnection("Conectado a Supabase");
      setDefaultReportDates();
      await Promise.all([loadProducts(), loadLogoForPdf(), loadCustomers(), loadCouponBackgroundForPdf()]);
      renderCart();
      updateSummaryFields();
      await loadReportSales();
      setStatus("Catálogo, clientes, ventas e inventario conectados correctamente.", "success");
    } catch (error) {
      console.error(error);
      setConnection("Sin acceso", true);
      setStatus(error.message || "No se pudo iniciar el módulo. Revisá la conexión y los permisos del usuario.", "error");
      $("saleForm").querySelectorAll("input,select,textarea,button").forEach(control => control.disabled = true);
    }
  }

  document.querySelectorAll(".sales-tab").forEach(button => button.addEventListener("click", () => switchTab(button.dataset.tab)));
  $("productSearch").addEventListener("input", renderSearchResults);
  $("productSearchResults").addEventListener("click", event => {
    const button = event.target.closest("button[data-add-product]");
    if (button) addProduct(button.dataset.addProduct);
  });
  $("saleItemsList").addEventListener("click", handleCartAction);
  $("saleItemsList").addEventListener("change", handleCartAction);
  $("saleItemsList").addEventListener("change", handleItemDiscountToggle);
  $("saleItemsList").addEventListener("input", handleItemDiscountInput);
  $("saleForm").addEventListener("submit", saveSale);
  $("clearSaleBtn").addEventListener("click", clearForm);
  $("customerId").addEventListener("input", () => {
    customerLookupToken += 1;
    setBusy($("customerLookupBtn"), false);
    $("customerSearchResults").classList.add("hidden");
    $("customerSearchResults").innerHTML = "";
    $("goToCustomersBtn").classList.add("hidden");
    const query = $("customerId").value.trim();
    setInlineCustomerStatus(query.length >= 2 ? "Presioná Seleccionar para consultar las coincidencias." : "Escribí una cédula o nombre, o continuá como venta ocasional.");
  });
  $("customerId").addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      lookupSaleCustomer().catch(error => setStatus(error.message, "error"));
    }
  });
  $("customerLookupBtn").addEventListener("click", () => lookupSaleCustomer().catch(error => setStatus(error.message, "error")));
  $("customerSearchResults").addEventListener("click", event => {
    const button = event.target.closest("button[data-pick-customer]");
    if (!button) return;
    const customer = customersCache.find(item => item.id === button.dataset.pickCustomer);
    if (customer) fillSaleCustomer(customer);
  });
  $("changeCustomerBtn").addEventListener("click", () => {
    clearSaleCustomer();
    $("customerId").focus();
  });
  $("clearSelectedCustomerBtn").addEventListener("click", clearSaleCustomer);
  $("clearCustomerBtn").addEventListener("click", clearSaleCustomer);
  $("goToCustomersBtn").addEventListener("click", () => switchTab("clientes"));
  $("saleDiscountEnabled").addEventListener("change", renderCart);
  $("saleDiscountType").addEventListener("change", renderCart);
  $("saleDiscountValue").addEventListener("input", renderCart);
  $("shippingIncluded").addEventListener("change", renderCart);
  $("shippingCost").addEventListener("input", renderCart);
  $("customersSearch").addEventListener("input", renderCustomers);
  $("customersList").addEventListener("click", event => {
    const button = event.target.closest("button[data-edit-customer]");
    if (button) editCustomer(button.dataset.editCustomer);
  });
  $("customerForm").addEventListener("submit", submitCustomerForm);
  $("newCustomerBtn").addEventListener("click", () => {
    resetCustomerForm();
    $("clientName").focus();
  });
  $("cancelCustomerEditBtn").addEventListener("click", resetCustomerForm);
  $("invoiceFiltersForm").addEventListener("submit", event => {
    event.preventDefault();
    renderInvoiceList();
  });
  $("clearInvoiceFilters").addEventListener("click", () => {
    $("invoiceFiltersForm").reset();
    $("invoiceTo").setCustomValidity("");
    renderInvoiceList();
    $("invoiceSearch").focus();
  });
  $("salesInvoiceList").addEventListener("click", handleReportAction);
  $("applyReportFilters").addEventListener("click", () => {
    const from = $("reportFrom").value;
    const to = $("reportTo").value;
    if (from && to && from > to) return setStatus("La fecha inicial del análisis no puede ser posterior a la fecha final.", "error");
    renderReport();
    setStatus("Análisis actualizado.", "success");
  });
  $("refreshReportsBtn").addEventListener("click", async () => {
    const button = $("refreshReportsBtn");
    setBusy(button, true, "Actualizando…");
    try { await Promise.all([loadProducts(), loadReportSales(), loadCustomers()]); setStatus("Datos actualizados desde Supabase.", "success"); }
    catch (error) { setStatus(error.message || "No se pudieron actualizar los datos.", "error"); }
    finally { setBusy(button, false); }
  });
  $("refreshInvoicesBtn").addEventListener("click", async () => {
    const button = $("refreshInvoicesBtn");
    setBusy(button, true, "Actualizando…");
    try { await loadReportSales(); setStatus("Historial de facturas actualizado.", "success"); }
    catch (error) { setStatus(error.message || "No se pudo actualizar el historial de facturas.", "error"); }
    finally { setBusy(button, false); }
  });
  $("createProformaBtn").addEventListener("click", createProforma);
  $("applySaleCouponBtn").addEventListener("click", applySaleCoupon);
  $("clearSaleCouponBtn").addEventListener("click", clearSaleCoupon);
  $("saleCouponCode").addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); applySaleCoupon(); } });
  $("saleCouponCode").addEventListener("input", () => {
    if (activeCoupon && $("saleCouponCode").value.trim().toUpperCase() !== activeCoupon.code) {
      activeCoupon = null;
      $("saleCouponStatus").textContent = "El código cambió. Volvé a aplicar el cupón para validar el nuevo descuento.";
      $("clearSaleCouponBtn").classList.add("hidden");
      renderCartTotals();
    }
  });
  $("paymentMode").addEventListener("change", () => {
    const partial = $("paymentMode").value === "partial";
    $("initialPaymentWrap").classList.toggle("hidden", !partial);
    if (partial) {
      const total = Number(saleTotals().total || 0);
      const suggested = Math.max(1, Math.min(Math.round(total * 0.3), Math.max(1, Math.floor(total - 1))));
      $("initialPaymentAmount").value = String(suggested);
      $("initialPaymentAmount").max = String(total);
    }
  });
  $("proformaFiltersForm").addEventListener("submit", event => { event.preventDefault(); renderProformas(); });
  $("proformaSearch").addEventListener("input", renderProformas);
  $("proformaStatusFilter").addEventListener("change", renderProformas);
  $("proformaList").addEventListener("click", handleProformaAction);
  $("refreshProformasBtn").addEventListener("click", async () => {
    const button = $("refreshProformasBtn"); setBusy(button, true, "Actualizando…");
    try { await loadProformas(); setStatus("Proformas actualizadas.", "success"); }
    catch (error) { setStatus(error.message || "No se pudieron actualizar las proformas.", "error"); }
    finally { setBusy(button, false); }
  });
  $("apartadoFiltersForm").addEventListener("submit", event => { event.preventDefault(); renderApartados(); });
  $("apartadoSearch").addEventListener("input", renderApartados);
  $("apartadoStatusFilter").addEventListener("change", renderApartados);
  $("apartadoList").addEventListener("click", handleApartadoAction);
  $("refreshApartadosBtn").addEventListener("click", async () => {
    const button = $("refreshApartadosBtn"); setBusy(button, true, "Actualizando…");
    try { await loadReportSales(); renderApartados(); setStatus("Apartados actualizados.", "success"); }
    catch (error) { setStatus(error.message || "No se pudieron actualizar los apartados.", "error"); }
    finally { setBusy(button, false); }
  });
  $("couponForm").addEventListener("submit", submitCouponForm);
  $("couponAudience").addEventListener("change", () => $("couponAssignedCustomerWrap").classList.toggle("hidden", $("couponAudience").value !== "individual"));
  $("couponScope").addEventListener("change", () => $("couponProductsWrap").classList.toggle("hidden", $("couponScope").value !== "selected"));
  $("couponProductSearch").addEventListener("input", renderCouponProductOptions);
  $("couponProductsList").addEventListener("change", event => {
    const checkbox = event.target.closest("input[data-coupon-product]");
    if (!checkbox) return;
    const productId = String(checkbox.dataset.couponProduct);
    if (checkbox.checked) couponSelectedProductIds.add(productId);
    else couponSelectedProductIds.delete(productId);
    if ($("couponProductsSummary")) {
      const activeCount = products.filter(product => product.status === "active").length;
      $("couponProductsSummary").textContent = `${couponSelectedProductIds.size} producto(s) seleccionado(s) de ${activeCount}`;
    }
  });
  $("selectVisibleCouponProducts").addEventListener("click", () => {
    const query = $("couponProductSearch").value.trim().toLocaleLowerCase("es");
    products.filter(product => product.status === "active" && [product.title, product.brand, product.slug].filter(Boolean).join(" ").toLocaleLowerCase("es").includes(query)).forEach(product => couponSelectedProductIds.add(String(product.id)));
    renderCouponProductOptions();
  });
  $("clearCouponProducts").addEventListener("click", () => { couponSelectedProductIds.clear(); renderCouponProductOptions(); });
  $("couponSearch").addEventListener("input", renderCoupons);
  $("exportCouponUsageCsv").addEventListener("click", exportCouponUsageCsv);
  $("couponList").addEventListener("click", handleCouponAction);
  $("refreshCouponsBtn").addEventListener("click", async () => {
    const button = $("refreshCouponsBtn"); setBusy(button, true, "Actualizando…");
    try { await loadCoupons(); setStatus("Cupones actualizados.", "success"); }
    catch (error) { setStatus(error.message || "No se pudieron actualizar los cupones.", "error"); }
    finally { setBusy(button, false); }
  });
  $("paymentForm").addEventListener("submit", saveAdditionalPayment);
  $("closePaymentModalBtn").addEventListener("click", closePaymentModal);
  $("cancelPaymentModalBtn").addEventListener("click", closePaymentModal);
  $("paymentModal").addEventListener("click", event => { if (event.target === $("paymentModal")) closePaymentModal(); });

  $("exportSalesLinesCsv").addEventListener("click", () => {
    try { exportSalesLinesCsv(); } catch (error) { setStatus(error.message || "No se pudo exportar el detalle de ventas.", "error"); }
  });
  $("exportSalesHeadersCsv").addEventListener("click", () => {
    try { exportSalesHeadersCsv(); } catch (error) { setStatus(error.message || "No se pudo exportar el resumen de ventas.", "error"); }
  });
  $("exportProductsCsv").addEventListener("click", exportProductsCatalogCsv);
  window.addEventListener("beforeunload", () => {
    if (logoPreviewObjectUrl) URL.revokeObjectURL(logoPreviewObjectUrl);
  });

  initialize();
})();
