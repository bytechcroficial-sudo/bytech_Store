(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const currency = new Intl.NumberFormat("es-CR", { style: "currency", currency: "CRC", maximumFractionDigits: 0 });
  const BUCKET = "bytech-assets";
  const MAX_PRODUCT_IMAGES = 8;
  const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
  const MAX_LOGO_SIZE = 5 * 1024 * 1024;
  const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
  const ADD_NEW = "__add_new__";

  const DEFAULT_SOCIALS = {
    facebook: "https://www.facebook.com/share/1Cvpdcpwd8/",
    instagram: "https://www.instagram.com/bytech.cr?jplx=MTRweW5mdjZtcWw5aA==",
    tiktok: "https://www.tiktok.com/@bytech.cr?_r=1&_t=ZS-9BvOwPxh1ko",
    whatsapp: "https://wa.me/50660399665",
    youtube: ""
  };

  let db;
  let products = [];
  let brands = [];
  let parentCategories = [];
  let categories = [];
  let editingId = null;
  let previewItems = [];
  let previewObjectUrls = [];
  let logoObjectUrl = "";
  let editingCatalogOption = null;
  let quickStockProduct = null;

  const fields = ["slug", "title", "brand", "parentCategory", "category", "normalPrice", "discountPrice", "stock", "status", "badge", "subtitle", "description", "image", "galleryBase"];
  const form = Object.fromEntries(fields.map(id => [id, $(id)]));

  function status(target, message, type = "") {
    const node = $(target);
    if (!node) return;
    node.textContent = message;
    node.className = `admin-status${type ? ` ${type}` : ""}`;
  }

  function setBusy(button, busy, text) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.originalText) button.dataset.originalText = button.textContent;
      button.disabled = true;
      button.textContent = text;
    } else {
      button.disabled = false;
      button.textContent = button.dataset.originalText || button.textContent;
      delete button.dataset.originalText;
    }
  }

  function normalizeName(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("es")
      .replace(/[^a-z0-9]+/g, "");
  }

  function categoryFolder(category) {
    return normalizeName(category) || "productos";
  }

  function updateAutoFields() {
    const slug = form.slug.value.trim();
    const folder = categoryFolder(form.category.value);
    form.galleryBase.value = slug ? `${folder}/${slug}/` : "";
  }

  function calculateDiscount() {
    const normal = Number(form.normalPrice.value);
    const discountValue = form.discountPrice.value.trim();
    const preview = $("discountPreview");
    if (!discountValue) {
      preview.textContent = "Sin descuento";
      preview.classList.remove("has-discount");
      return;
    }
    const discounted = Number(discountValue);
    if (!Number.isFinite(normal) || normal <= 0 || !Number.isFinite(discounted) || discounted < 0 || discounted >= normal) {
      preview.textContent = "El precio rebajado debe ser menor al normal";
      preview.classList.remove("has-discount");
      return;
    }
    const percent = Math.round(((normal - discounted) / normal) * 100);
    preview.textContent = `${percent}% de descuento`;
    preview.classList.add("has-discount");
  }

  function makeFeatureRow(title = "", text = "") {
    const row = document.createElement("div");
    row.className = "feature-row";
    const titleInput = document.createElement("input");
    titleInput.placeholder = "Título";
    titleInput.value = title;
    titleInput.maxLength = 80;
    titleInput.setAttribute("aria-label", "Título de característica");
    const textInput = document.createElement("input");
    textInput.placeholder = "Detalle";
    textInput.value = text;
    textInput.maxLength = 180;
    textInput.setAttribute("aria-label", "Detalle de característica");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "Eliminar característica";
    remove.addEventListener("click", () => row.remove());
    row.append(titleInput, textInput, remove);
    return row;
  }

  function renderFeatures(features = []) {
    const container = $("featuresContainer");
    container.replaceChildren();
    const list = Array.isArray(features) && features.length ? features : [{ title: "", text: "" }];
    list.forEach(feature => container.appendChild(makeFeatureRow(feature.title || "", feature.text || "")));
  }

  function getFeatures() {
    return [...document.querySelectorAll("#featuresContainer .feature-row")]
      .map(row => ({ title: row.children[0].value.trim(), text: row.children[1].value.trim() }))
      .filter(feature => feature.title || feature.text);
  }

  function normalizedProductImages(product) {
    const images = Array.isArray(product?.images) ? product.images.filter(item => typeof item === "string" && item.trim()) : [];
    if (images.length) return images;
    return product?.image ? [product.image] : [];
  }

  function clearImagePreview() {
    previewObjectUrls.forEach(url => URL.revokeObjectURL(url));
    previewObjectUrls = [];
    previewItems = [];
  }

  function releasePreviewItem(item) {
    if (!item?.local || !item.url) return;
    URL.revokeObjectURL(item.url);
    previewObjectUrls = previewObjectUrls.filter(url => url !== item.url);
  }

  function makeLocalPreviewItem(file) {
    const url = URL.createObjectURL(file);
    previewObjectUrls.push(url);
    return { url, name: file.name, file, local: true };
  }

  function validateImageFiles(files) {
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) return `El archivo ${file.name} no es PNG, JPG o WebP.`;
      if (file.size > MAX_IMAGE_SIZE) return `La imagen ${file.name} supera los 8 MB.`;
    }
    return "";
  }

  function replaceSingleImage(index) {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = IMAGE_TYPES.join(",");
    picker.addEventListener("change", () => {
      const file = picker.files?.[0];
      if (!file) return;
      const problem = validateImageFiles([file]);
      if (problem) return status("formStatus", problem, "error");
      if (index < 0 || index >= previewItems.length) return;
      releasePreviewItem(previewItems[index]);
      previewItems[index] = makeLocalPreviewItem(file);
      if (index === 0) form.image.value = previewItems[0].url;
      renderImagePreview();
      status("formStatus", `Se reemplazará únicamente la imagen ${index + 1}. Las demás se conservarán al guardar.`, "success");
    }, { once: true });
    picker.click();
  }

  function removePreviewImage(index) {
    const [removed] = previewItems.splice(index, 1);
    releasePreviewItem(removed);
    if (!previewItems.length) form.image.value = "";
    else form.image.value = previewItems[0].url;
    renderImagePreview();
    status("formStatus", "Imagen quitada de la galería. El cambio se aplicará al guardar el producto.");
  }

  function movePreviewImage(index, direction) {
    const nextIndex = index + direction;
    if (index < 0 || index >= previewItems.length || nextIndex < 0 || nextIndex >= previewItems.length) return;

    const [item] = previewItems.splice(index, 1);
    previewItems.splice(nextIndex, 0, item);
    form.image.value = previewItems[0]?.url || "";
    renderImagePreview();

    const position = nextIndex + 1;
    status(
      "formStatus",
      position === 1
        ? "Imagen movida a la primera posición y establecida como portada. Guardá el producto para aplicar el orden."
        : `Imagen movida a la posición ${position}. Guardá el producto para aplicar el orden.`,
      "success"
    );
  }

  function renderImagePreview() {
    const container = $("productImagePreview");
    container.replaceChildren();
    if (!previewItems.length) {
      const hint = document.createElement("p");
      hint.className = "admin-hint";
      hint.textContent = "No hay imágenes en la galería. Podés agregar algunas, pegar una URL o dejarla vacía.";
      container.appendChild(hint);
      return;
    }

    previewItems.forEach((item, index) => {
      const card = document.createElement("div");
      card.className = `image-preview-item${index === 0 ? " is-cover" : ""}`;
      const img = document.createElement("img");
      img.alt = item.name || `Imagen ${index + 1}`;
      img.src = item.url;
      const label = document.createElement("span");
      label.className = "cover-label";
      label.textContent = index === 0 ? "Portada seleccionada" : `Imagen ${index + 1}`;
      const name = document.createElement("span");
      name.className = "image-preview-name";
      name.textContent = item.name || `Imagen ${index + 1}`;

      const actions = document.createElement("div");
      actions.className = "image-preview-actions";
      const choose = document.createElement("button");
      choose.type = "button";
      choose.className = "choose-cover-button";
      choose.textContent = index === 0 ? "✓ Portada" : "Elegir portada";
      choose.disabled = index === 0;
      choose.addEventListener("click", () => {
        const [selected] = previewItems.splice(index, 1);
        previewItems.unshift(selected);
        form.image.value = previewItems[0]?.url || "";
        renderImagePreview();
        status("formStatus", "La imagen seleccionada ahora es la portada. Guardá el producto para aplicar el orden.", "success");
      });

      const moveUp = document.createElement("button");
      moveUp.type = "button";
      moveUp.className = "image-action-button image-order-button";
      moveUp.textContent = "↑ Subir";
      moveUp.title = "Mover imagen una posición hacia adelante";
      moveUp.setAttribute("aria-label", `Subir imagen ${index + 1}`);
      moveUp.disabled = index === 0;
      moveUp.addEventListener("click", () => movePreviewImage(index, -1));

      const moveDown = document.createElement("button");
      moveDown.type = "button";
      moveDown.className = "image-action-button image-order-button";
      moveDown.textContent = "↓ Bajar";
      moveDown.title = "Mover imagen una posición hacia atrás";
      moveDown.setAttribute("aria-label", `Bajar imagen ${index + 1}`);
      moveDown.disabled = index === previewItems.length - 1;
      moveDown.addEventListener("click", () => movePreviewImage(index, 1));

      const replace = document.createElement("button");
      replace.type = "button";
      replace.className = "image-action-button";
      replace.textContent = "Cambiar";
      replace.title = `Cambiar únicamente la imagen ${index + 1}`;
      replace.addEventListener("click", () => replaceSingleImage(index));

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "image-action-button danger";
      remove.textContent = "Quitar";
      remove.title = `Quitar imagen ${index + 1} de la galería`;
      remove.addEventListener("click", () => removePreviewImage(index));

      actions.append(choose, moveUp, moveDown, replace, remove);
      card.append(img, label, name, actions);
      container.appendChild(card);
    });
  }

  function setExistingImagePreview(product) {
    clearImagePreview();
    previewItems = normalizedProductImages(product).map((url, index) => ({
      url,
      name: `Imagen ${index + 1}`,
      local: false
    }));
    renderImagePreview();
  }

  function addFileImagePreview(files) {
    const problem = validateImageFiles(files);
    if (problem) return status("formStatus", problem, "error");
    // Si el usuario pegó una URL antes de cargar archivos, cuenta como una
    // imagen de la galería y no se pierde al agregar fotos.
    const pendingUrlCount = !previewItems.length && form.image.value.trim() ? 1 : 0;
    if (previewItems.length + pendingUrlCount + files.length > MAX_PRODUCT_IMAGES) {
      return status("formStatus", `Podés tener hasta ${MAX_PRODUCT_IMAGES} imágenes por producto. Actualmente hay ${previewItems.length + pendingUrlCount}.`, "error");
    }
    if (pendingUrlCount) {
      previewItems.push({ url: form.image.value.trim(), name: "Imagen por URL", local: false });
    }
    previewItems.push(...files.map(makeLocalPreviewItem));
    if (previewItems.length && !form.image.value.trim()) form.image.value = previewItems[0].url;
    renderImagePreview();
    status("formStatus", `${files.length} imagen(es) agregada(s). Las imágenes anteriores se conservaron.`, "success");
  }

  function replaceAllFileImagePreview(files) {
    if (!files.length) return;
    const problem = validateImageFiles(files);
    if (problem) return status("formStatus", problem, "error");
    if (files.length > MAX_PRODUCT_IMAGES) {
      return status("formStatus", `Podés seleccionar hasta ${MAX_PRODUCT_IMAGES} imágenes.`, "error");
    }
    clearImagePreview();
    previewItems = files.map(makeLocalPreviewItem);
    form.image.value = previewItems[0]?.url || "";
    renderImagePreview();
    status("formStatus", `Galería reemplazada: se cargarán ${files.length} imagen(es) nuevas y se quitarán las anteriores.`, "success");
  }

  async function getNextSlug() {
    try {
      const { data, error } = await db.rpc("next_product_slug");
      if (error) throw error;
      return String(data);
    } catch (error) {
      console.warn("No se pudo consultar la secuencia de identificadores; usando cálculo local.", error.message || error);
      const numeric = products.map(product => Number(product.slug)).filter(value => Number.isSafeInteger(value) && value >= 10000);
      return String(Math.max(10000, ...numeric) + 1);
    }
  }

  async function clearForm() {
    editingId = null;
    const editorDisclosure = $("productEditorDisclosure");
    if (editorDisclosure) editorDisclosure.open = false;
    const editorSummary = $("productEditorSummaryTitle");
    if (editorSummary) editorSummary.innerHTML = 'Agregar o editar producto<small>Formulario de producto, precios, imágenes y características</small>';
    clearImagePreview();
    $("productForm").reset();
    $("imageFiles").value = "";
    $("replaceImageFiles").value = "";
    form.status.value = "active";
    $("formTitle").textContent = "Agregar producto";
    $("saveBtn").textContent = "Guardar producto";
    $("cancelBtn").textContent = "Cancelar";
    $("deleteCurrentBtn").classList.add("hidden");
    $("editingBadge").classList.add("hidden");
    renderFeatures();
    renderImagePreview();
    form.image.value = "";
    calculateDiscount();
    status("formStatus", "");
    await populateSelects();
    const general = parentCategories.find(item => normalizeName(item.name) === "general");
    if (!form.parentCategory.value && general) form.parentCategory.value = general.name;
    populateSelect("category", false);
    if (db) form.slug.value = await getNextSlug();
    updateAutoFields();
  }

  async function fillForm(product) {
    editingId = product.id;
    const editorDisclosure = $("productEditorDisclosure");
    if (editorDisclosure) editorDisclosure.open = true;
    const editorSummary = $("productEditorSummaryTitle");
    if (editorSummary) editorSummary.innerHTML = 'Editar producto<small>Modificando un producto existente del inventario</small>';
    // Restablecer los filtros para que siempre estén disponibles las opciones
    // actuales del producto al entrar en modo edición.
    $("brandSearch").value = "";
    $("parentCategorySearch").value = "";
    $("categorySearch").value = "";
    populateSelect("brand", false);
    populateSelect("parentCategory", false);
    form.parentCategory.value = parentCategories.find(item => normalizeName(item.name) === normalizeName(product.parent_category || "General"))?.name || "General";
    populateSelect("category", false);
    form.slug.value = product.slug || "";
    form.title.value = product.title || "";
    form.brand.value = brands.find(item => normalizeName(item.name) === normalizeName(product.brand))?.name || product.brand || "";
    form.category.value = categories.find(item => normalizeName(item.name) === normalizeName(product.category) && item.parent_category_id === parentCategories.find(parent => normalizeName(parent.name) === normalizeName(form.parentCategory.value))?.id)?.name || product.category || "";
    form.normalPrice.value = product.normal_price ?? product.price ?? "";
    form.discountPrice.value = product.discount_price ?? "";
    form.stock.value = product.stock ?? 0;
    form.status.value = product.status || "active";
    form.badge.value = product.badge || "";
    form.subtitle.value = product.subtitle || "";
    form.description.value = product.description || "";
    form.image.value = product.image || "";
    $("imageFiles").value = "";
    $("replaceImageFiles").value = "";
    $("formTitle").textContent = `Editando: ${product.title}`;
    $("saveBtn").textContent = "Actualizar producto";
    $("cancelBtn").textContent = "Cancelar edición";
    $("deleteCurrentBtn").classList.remove("hidden");
    $("editingBadge").classList.remove("hidden");
    renderFeatures(product.features || []);
    setExistingImagePreview(product);
    calculateDiscount();
    updateAutoFields();
    status("formStatus", "Podés cambiar una sola foto desde su miniatura, agregar imágenes sin perder las actuales o reemplazar toda la galería.");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function buildProductPayload() {
    const normalPrice = Number(form.normalPrice.value);
    const discountInput = form.discountPrice.value.trim();
    const discountPrice = discountInput === "" ? null : Number(discountInput);
    const effectivePrice = discountPrice === null ? normalPrice : discountPrice;
    const slug = form.slug.value.trim();
    const title = form.title.value.trim();
    const previewUrls = previewItems.map(item => item.url).filter(Boolean);
    const imageUrl = previewUrls[0] || form.image.value.trim();
    return {
      slug,
      title,
      brand: form.brand.value.trim(),
      parent_category: form.parentCategory.value.trim(),
      category: form.category.value.trim(),
      normal_price: normalPrice,
      discount_price: discountPrice,
      price: effectivePrice,
      stock: Number(form.stock.value),
      status: form.status.value,
      badge: form.badge.value.trim(),
      subtitle: form.subtitle.value.trim(),
      description: form.description.value.trim(),
      image: imageUrl,
      images: previewUrls.length ? previewUrls : (imageUrl ? [imageUrl] : []),
      gallery_base: slug ? `${categoryFolder(form.category.value)}/${slug}/` : "",
      whatsapp_text: title ? `Hola, quiero información del ${title}` : "",
      features: getFeatures()
    };
  }

  function validateProduct(payload, files, previous = null) {
    if (!payload.slug || !payload.title || !payload.brand || !payload.parent_category || !payload.category) {
      return "Completá identificador, nombre, marca, categoría principal y subcategoría.";
    }
    if (!(previous && payload.slug === previous.slug) && (!/^\d{5,18}$/.test(payload.slug) || Number(payload.slug) < 10001)) {
      return "El identificador debe contener entre 5 y 18 dígitos y comenzar desde 10001.";
    }
    if (!Number.isFinite(payload.normal_price) || payload.normal_price < 0) return "Ingresá un precio normal válido.";
    if (payload.discount_price !== null && (!Number.isFinite(payload.discount_price) || payload.discount_price < 0 || payload.discount_price >= payload.normal_price)) {
      return "El precio con descuento debe ser menor que el precio normal.";
    }
    if (!Number.isInteger(payload.stock) || payload.stock < 0) return "El stock debe ser un número entero igual o mayor que cero.";
    if (previewItems.length > MAX_PRODUCT_IMAGES) return `Podés tener hasta ${MAX_PRODUCT_IMAGES} imágenes por producto.`;
    if (files.length > MAX_PRODUCT_IMAGES) return `Podés seleccionar hasta ${MAX_PRODUCT_IMAGES} imágenes por producto.`;
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) return `El archivo ${file.name} no es PNG, JPG o WebP.`;
      if (file.size > MAX_IMAGE_SIZE) return `La imagen ${file.name} supera los 8 MB.`;
    }
    return "";
  }

  async function validateUniqueSlug(slug) {
    const localDuplicate = products.some(product => product.slug === slug && product.id !== editingId);
    if (localDuplicate) return false;
    const { data, error } = await db.from("products").select("id").eq("slug", slug).maybeSingle();
    if (error && error.code !== "PGRST116") throw error;
    return !data || data.id === editingId;
  }

  function safeFileName(name) {
    return String(name || "imagen")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "imagen";
  }

  async function persistPreviewImages(slug) {
    const urls = [];
    const stamp = Date.now();
    for (let index = 0; index < previewItems.length; index += 1) {
      const item = previewItems[index];
      if (item.local && item.file) {
        status("formStatus", `Subiendo imagen ${index + 1} de ${previewItems.length}...`);
        const path = `products/${slug}/${stamp}-${index + 1}-${safeFileName(item.file.name)}`;
        const { error } = await db.storage.from(BUCKET).upload(path, item.file, {
          cacheControl: "3600",
          upsert: false,
          contentType: item.file.type
        });
        if (error) throw new Error(`No se pudo subir ${item.file.name}: ${error.message}`);
        const { data } = db.storage.from(BUCKET).getPublicUrl(path);
        if (!data?.publicUrl) throw new Error(`No se pudo obtener la URL pública de ${item.file.name}.`);
        urls.push(data.publicUrl);
      } else if (item.url) {
        // Las imágenes existentes se conservan en su posición original.
        urls.push(item.url);
      }
    }
    return urls;
  }

  async function saveProduct(event) {
    event.preventDefault();
    const payload = buildProductPayload();
    const fileItems = previewItems.filter(item => item.local && item.file);
    const previous = editingId ? products.find(item => item.id === editingId) : null;
    const problem = validateProduct(payload, fileItems.map(item => item.file), previous);
    if (problem) return status("formStatus", problem, "error");
    const button = $("saveBtn");
    setBusy(button, true, "Guardando...");
    status("formStatus", "Comprobando identificador...");

    try {
      if (!(await validateUniqueSlug(payload.slug))) {
        throw new Error("Ese identificador ya existe. Elegí otro número.");
      }

      if (previewItems.length) {
        // Sube solo los archivos nuevos o reemplazados y conserva las URLs
        // de las demás imágenes que ya estaban almacenadas en Supabase.
        const imageUrls = await persistPreviewImages(payload.slug);
        payload.images = imageUrls;
        payload.image = imageUrls[0] || "";
      } else if (editingId) {
        // Vaciar la galería es una acción intencional: se guarda sin imágenes.
        payload.images = [];
        payload.image = "";
      } else {
        payload.images = payload.image ? [payload.image] : [];
      }

      status("formStatus", "Guardando producto en Supabase...");
      const result = editingId
        ? await db.from("products").update(payload).eq("id", editingId).select().single()
        : await db.from("products").insert(payload).select().single();
      if (result.error) throw result.error;
      await loadProducts();
      await clearForm();
      const editorDisclosure = $("productEditorDisclosure");
      if (editorDisclosure) editorDisclosure.open = true;
      status("formStatus", "Producto guardado correctamente.", "success");
    } catch (error) {
      console.error(error);
      const message = error.code === "23505" ? "Ese identificador ya existe. Elegí otro número." : (error.message || "No se pudo guardar el producto.");
      status("formStatus", message, "error");
    } finally {
      setBusy(button, false);
    }
  }

  function optionConfig(kind) {
    const configs = {
      brand: { table: "brands", collection: brands, field: "brand", foreignKey: "brand_id", label: "marca", selectId: "brand", searchId: "brandSearch", managerSearchId: "brandManagementSearch", listId: "brandOptionsList" },
      parentCategory: { table: "parent_categories", collection: parentCategories, field: "parent_category", foreignKey: "parent_category_id", label: "categoría principal", selectId: "parentCategory", searchId: "parentCategorySearch", managerSearchId: "parentCategoryManagementSearch", listId: "parentCategoryOptionsList" },
      category: { table: "categories", collection: categories, field: "category", foreignKey: "category_id", label: "subcategoría", selectId: "category", searchId: "categorySearch", managerSearchId: "categoryManagementSearch", listId: "categoryOptionsList" }
    };
    return configs[kind];
  }

  function parentCategoryIdForSelected() {
    return parentCategories.find(item => normalizeName(item.name) === normalizeName(form.parentCategory.value))?.id || null;
  }

  function renderParentCategorySelectors() {
    const select = $("newSubcategoryParent");
    if (select) {
      const current = select.value;
      select.replaceChildren();
      const blank = document.createElement("option");
      blank.value = "";
      blank.textContent = "Elegí categoría principal";
      select.appendChild(blank);
      parentCategories.forEach(item => {
        const option = document.createElement("option");
        option.value = item.id;
        option.textContent = item.name;
        select.appendChild(option);
      });
      if (parentCategories.some(item => item.id === current)) select.value = current;
      else if (parentCategories.length === 1) select.value = parentCategories[0].id;
    }
  }

  async function getOrCreateOption(kind, rawName, parentId = null) {
    const config = optionConfig(kind);
    if (!config) throw new Error("Tipo de opción desconocido.");
    const name = String(rawName || "").trim().replace(/\s+/g, " ");
    const normalizedKey = normalizeName(name);
    if (!name || !normalizedKey) throw new Error("El nombre no puede estar vacío.");

    const existing = config.collection.find(item => item.normalized_key === normalizedKey || normalizeName(item.name) === normalizedKey);
    if (existing) {
      if (kind === "category" && parentId && existing.parent_category_id !== parentId) {
        throw new Error(`La subcategoría «${existing.name}» ya existe en otra categoría principal. Elegí esa categoría o renombrá la subcategoría.`);
      }
      return existing;
    }

    const payload = { name, normalized_key: normalizedKey };
    if (kind === "category") payload.parent_category_id = parentId || parentCategoryIdForSelected();
    if (kind === "category" && !payload.parent_category_id) throw new Error("Seleccioná primero una categoría principal.");

    const { data, error } = await db.from(config.table)
      .insert(payload)
      .select(kind === "category" ? "id,name,normalized_key,parent_category_id" : "id,name,normalized_key")
      .single();

    if (error) {
      if (error.code === "23505") {
        const { data: found, error: findError } = await db.from(config.table)
          .select(kind === "category" ? "id,name,normalized_key,parent_category_id" : "id,name,normalized_key")
          .eq("normalized_key", normalizedKey)
          .maybeSingle();
        if (findError) throw findError;
        if (found) return found;
      }
      throw error;
    }
    config.collection.push(data);
    config.collection.sort((a, b) => a.name.localeCompare(b.name, "es"));
    if (kind === "parentCategory") renderParentCategorySelectors();
    populateSelects();
    renderCatalogOptions();
    return data;
  }

  async function handleAddOption(kind) {
    const config = optionConfig(kind);
    const select = $(config.selectId);
    if (select.value !== ADD_NEW) return;
    const raw = window.prompt(`Escribí el nombre de la nueva ${config.label}:`);
    if (raw === null) {
      select.value = "";
      return;
    }
    try {
      const option = await getOrCreateOption(kind, raw, kind === "category" ? parentCategoryIdForSelected() : null);
      const search = $(config.searchId);
      if (search) search.value = "";
      if (kind === "parentCategory") {
        populateSelect("parentCategory", false);
        select.value = option.name;
        populateSelect("category", false);
      } else {
        populateSelect(kind, false);
        select.value = option.name;
      }
      if (kind === "category") updateAutoFields();
      status("formStatus", `La ${config.label} «${option.name}» está disponible.`, "success");
    } catch (error) {
      console.error(error);
      status("formStatus", error.message || `No se pudo agregar la ${config.label}.`, "error");
      select.value = "";
      if (kind === "category") updateAutoFields();
    }
  }

  function categoryOptionLabel(value) {
    const labels = { audifonos: "Audífonos", mouse: "Mouse", teclados: "Teclados", mandos: "Mandos" };
    return labels[String(value).toLowerCase()] || String(value);
  }

  function populateSelect(kind, preserveValue = true) {
    const config = optionConfig(kind);
    const select = $(config.selectId);
    if (!select) return;
    const current = preserveValue ? select.value : "";
    let options = config.collection;
    if (kind === "category") {
      const parentId = parentCategoryIdForSelected();
      options = categories.filter(item => item.parent_category_id === parentId);
    }
    const query = normalizeName($(config.searchId)?.value || "");
    let visibleOptions = options.filter(item => !query || normalizeName(item.name).includes(query));
    if (current && current !== ADD_NEW && !visibleOptions.some(item => item.name === current)) {
      const selectedItem = options.find(item => normalizeName(item.name) === normalizeName(current));
      if (selectedItem) visibleOptions = [selectedItem, ...visibleOptions];
    }

    select.replaceChildren();
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = kind === "brand" ? "Seleccioná una marca" : (kind === "parentCategory" ? "Seleccioná una categoría principal" : "Seleccioná una subcategoría");
    select.appendChild(blank);
    if (!visibleOptions.length) {
      const empty = document.createElement("option");
      empty.value = "";
      empty.disabled = true;
      empty.textContent = kind === "category" && !parentCategoryIdForSelected() ? "Seleccioná primero una categoría principal" : "No se encontraron coincidencias";
      select.appendChild(empty);
    }
    visibleOptions.forEach(item => {
      const option = document.createElement("option");
      option.value = item.name;
      option.textContent = kind === "category" ? categoryOptionLabel(item.name) : item.name;
      select.appendChild(option);
    });
    const addOption = document.createElement("option");
    addOption.value = ADD_NEW;
    addOption.textContent = kind === "brand" ? "＋ Agregar nueva marca" : (kind === "parentCategory" ? "＋ Agregar categoría principal" : "＋ Agregar subcategoría");
    select.appendChild(addOption);
    if (current && [...select.options].some(option => option.value === current)) select.value = current;
  }

  async function populateSelects() {
    populateSelect("brand");
    populateSelect("parentCategory");
    if (!form.parentCategory.value) {
      const general = parentCategories.find(item => normalizeName(item.name) === "general");
      if (general) form.parentCategory.value = general.name;
    }
    populateSelect("category");
    renderParentCategorySelectors();
  }

  function countProductsUsingOption(kind, option) {
    const config = optionConfig(kind);
    const normalized = normalizeName(option.name);
    return products.filter(product => normalizeName(product[config.field]) === normalized).length;
  }

  function renderCatalogOptionList(kind) {
    const config = optionConfig(kind);
    const container = $(config.listId);
    const options = config.collection;
    const query = normalizeName($(config.managerSearchId)?.value || "");
    const visibleOptions = options.filter(option => !query || normalizeName(option.name).includes(query));
    container.replaceChildren();

    if (!options.length) {
      const empty = document.createElement("p");
      empty.className = "admin-hint";
      empty.textContent = `Todavía no hay ${kind === "brand" ? "marcas" : (kind === "parentCategory" ? "categorías principales" : "subcategorías")}.`;
      container.appendChild(empty);
      return;
    }
    if (!visibleOptions.length) {
      const empty = document.createElement("p");
      empty.className = "admin-hint";
      empty.textContent = "No se encontraron coincidencias con esa búsqueda.";
      container.appendChild(empty);
      return;
    }

    visibleOptions.forEach(option => {
      const row = document.createElement("div");
      row.className = "catalog-option-row";
      const info = document.createElement("div");
      info.className = "catalog-option-info";
      const usage = countProductsUsingOption(kind, option);
      const meta = document.createElement("small");
      if (kind === "category") {
        const parent = parentCategories.find(item => item.id === option.parent_category_id);
        meta.textContent = `${parent?.name || "Sin categoría principal"} · ${usage} ${usage === 1 ? "producto" : "productos"}`;
      } else if (kind === "parentCategory") {
        const children = categories.filter(item => item.parent_category_id === option.id).length;
        meta.textContent = `${children} ${children === 1 ? "subcategoría" : "subcategorías"} · ${usage} ${usage === 1 ? "producto" : "productos"}`;
      } else {
        meta.textContent = usage ? `En uso por ${usage} ${usage === 1 ? "producto" : "productos"}` : "Sin productos asociados";
      }
      const isEditing = editingCatalogOption?.kind === kind && editingCatalogOption?.id === option.id;
      if (isEditing) {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "catalog-rename-input";
        input.value = option.name;
        input.maxLength = 80;
        input.setAttribute("aria-label", `Nuevo nombre para ${config.label}`);
        input.addEventListener("keydown", event => {
          if (event.key === "Enter") { event.preventDefault(); const save = row.querySelector('[data-action="save"]'); if (save) void updateCatalogOption(kind, option, input, save); }
          else if (event.key === "Escape") { editingCatalogOption = null; renderCatalogOptionList(kind); }
        });
        info.append(input, meta);
        const actions = document.createElement("div");
        actions.className = "catalog-option-actions";
        const save = document.createElement("button");
        save.type = "button"; save.className = "catalog-option-save"; save.dataset.action = "save"; save.textContent = "Guardar";
        save.addEventListener("click", () => { void updateCatalogOption(kind, option, input, save); });
        const cancel = document.createElement("button");
        cancel.type = "button"; cancel.className = "catalog-option-cancel"; cancel.textContent = "Cancelar";
        cancel.addEventListener("click", () => { editingCatalogOption = null; renderCatalogOptionList(kind); });
        actions.append(save, cancel); row.append(info, actions); container.appendChild(row);
        requestAnimationFrame(() => { input.focus(); input.select(); });
        return;
      }

      const name = document.createElement("strong");
      name.textContent = kind === "category" ? categoryOptionLabel(option.name) : option.name;
      info.append(name, meta);
      const actions = document.createElement("div");
      actions.className = "catalog-option-actions";
      if (kind === "category") {
        const move = document.createElement("select");
        move.className = "catalog-option-parent-select";
        move.setAttribute("aria-label", `Categoría principal para ${option.name}`);
        parentCategories.forEach(parent => { const choice = document.createElement("option"); choice.value = parent.id; choice.textContent = parent.name; move.appendChild(choice); });
        move.value = option.parent_category_id;
        const moveButton = document.createElement("button");
        moveButton.type = "button"; moveButton.className = "catalog-option-edit"; moveButton.textContent = "Mover";
        moveButton.addEventListener("click", () => { void moveSubcategory(option, move.value, moveButton); });
        actions.append(move, moveButton);
      }
      const edit = document.createElement("button");
      edit.type = "button"; edit.className = "catalog-option-edit"; edit.textContent = "Editar";
      edit.setAttribute("aria-label", `Editar ${config.label} ${option.name}`);
      edit.addEventListener("click", () => { editingCatalogOption = { kind, id: option.id }; renderCatalogOptionList(kind); });
      const remove = document.createElement("button");
      remove.type = "button"; remove.className = "catalog-option-remove"; remove.textContent = "Eliminar";
      remove.setAttribute("aria-label", `Eliminar ${config.label} ${option.name}`);
      remove.addEventListener("click", () => { void deleteCatalogOption(kind, option, remove); });
      actions.append(edit, remove);
      row.append(info, actions); container.appendChild(row);
    });
  }

  function renderCatalogOptions() {
    ["brand", "parentCategory", "category"].forEach(renderCatalogOptionList);
    renderParentCategorySelectors();
  }

  async function moveSubcategory(option, parentId, button) {
    const parent = parentCategories.find(item => item.id === parentId);
    if (!parent || parentId === option.parent_category_id) return;
    if (!confirm(`¿Mover «${option.name}» a la categoría principal «${parent.name}»? Sus productos también cambiarán de categoría principal.`)) return;
    setBusy(button, true, "Moviendo...");
    try {
      const { error: categoryError } = await db.from("categories").update({ parent_category_id: parent.id }).eq("id", option.id);
      if (categoryError) throw categoryError;
      const { error: productError } = await db.from("products").update({ parent_category: parent.name }).eq("category_id", option.id);
      if (productError) throw productError;
      option.parent_category_id = parent.id;
      products.forEach(product => { if (product.category_id === option.id || normalizeName(product.category) === normalizeName(option.name)) product.parent_category = parent.name; });
      renderCatalogOptions();
      status("catalogOptionsStatus", `La subcategoría «${option.name}» ahora pertenece a «${parent.name}».`, "success");
    } catch (error) {
      status("catalogOptionsStatus", error.message || "No se pudo mover la subcategoría.", "error");
    } finally { setBusy(button, false); }
  }

  async function updateCatalogOption(kind, option, input, button) {
    const config = optionConfig(kind);
    const oldName = option.name;
    const newName = String(input.value || "").trim().replace(/\s+/g, " ");
    const newKey = normalizeName(newName);
    if (kind === "parentCategory" && normalizeName(oldName) === "general" && newName !== oldName) {
      status("catalogOptionsStatus", "La categoría principal General es la categoría predeterminada para productos sin clasificación y no se puede renombrar.", "error");
      input.value = oldName;
      input.focus();
      return;
    }
    if (!newName || !newKey) { status("catalogOptionsStatus", `Escribí un nombre válido para la ${config.label}.`, "error"); input.focus(); return; }
    if (newName.length > 80) { status("catalogOptionsStatus", `El nombre de la ${config.label} no puede superar 80 caracteres.`, "error"); input.focus(); return; }
    const duplicate = config.collection.find(item => item.id !== option.id && normalizeName(item.name) === newKey);
    if (duplicate) { status("catalogOptionsStatus", `Ya existe otra ${config.label} con el nombre «${duplicate.name}».`, "error"); input.focus(); return; }
    if (newName === oldName) { editingCatalogOption = null; renderCatalogOptionList(kind); status("catalogOptionsStatus", "No hubo cambios en el nombre."); return; }
    setBusy(button, true, "Guardando...");
    status("catalogOptionsStatus", `Actualizando la ${config.label} y sus productos asociados...`);
    let catalogUpdated = false;
    try {
      const { error: catalogError } = await db.from(config.table).update({ name: newName }).eq("id", option.id);
      if (catalogError) { if (catalogError.code === "23505") throw new Error(`Ya existe otra ${config.label} con ese nombre.`); throw catalogError; }
      catalogUpdated = true;
      const { error: productsError } = await db.from("products").update({ [config.field]: newName }).eq(config.foreignKey, option.id);
      if (productsError) throw productsError;
      option.name = newName;
      config.collection.sort((a, b) => a.name.localeCompare(b.name, "es"));
      products.forEach(product => { if (normalizeName(product[config.field]) === normalizeName(oldName)) product[config.field] = newName; });
      const selected = $(config.selectId);
      if (selected && normalizeName(selected.value) === normalizeName(oldName)) selected.value = newName;
      const search = $(config.searchId); if (search && normalizeName(search.value) === normalizeName(oldName)) search.value = "";
      const managementSearch = $(config.managerSearchId); if (managementSearch) managementSearch.value = "";
      populateSelects();
      if (kind === "category") updateAutoFields();
      editingCatalogOption = null;
      renderCatalogOptions();
      status("catalogOptionsStatus", `La ${config.label} se renombró a «${newName}» y se actualizaron sus productos asociados.`, "success");
    } catch (error) {
      console.error(error);
      if (catalogUpdated) {
        const { error: rollbackError } = await db.from(config.table).update({ name: oldName }).eq("id", option.id);
        status("catalogOptionsStatus", rollbackError ? `No se pudo completar el cambio ni revertir automáticamente: ${rollbackError.message}` : `No se pudo actualizar los productos. Se restauró «${oldName}». ${error.message || ""}`, "error");
      } else status("catalogOptionsStatus", error.message || `No se pudo renombrar la ${config.label}.`, "error");
    } finally { editingCatalogOption = null; setBusy(button, false); renderCatalogOptionList(kind); }
  }

  async function deleteCatalogOption(kind, option, button) {
    const config = optionConfig(kind);
    if (kind === "parentCategory" && normalizeName(option.name) === "general") {
      status("catalogOptionsStatus", "La categoría principal General es necesaria como respaldo del catálogo y no se puede eliminar.", "error");
      return;
    }
    const usage = countProductsUsingOption(kind, option);
    if (usage) { status("catalogOptionsStatus", `No se puede eliminar «${option.name}»: está asignada a ${usage} ${usage === 1 ? "producto" : "productos"}.`, "error"); return; }
    if (kind === "parentCategory" && categories.some(item => item.parent_category_id === option.id)) {
      status("catalogOptionsStatus", `No se puede eliminar «${option.name}» porque todavía contiene subcategorías. Movelas o eliminá las subcategorías primero.`, "error"); return;
    }
    if (!confirm(`¿Eliminar la ${config.label} «${option.name}»? Esta acción no se puede deshacer.`)) return;
    setBusy(button, true, "Eliminando...");
    try {
      const { error } = await db.from(config.table).delete().eq("id", option.id);
      if (error) { if (error.code === "23503") throw new Error(`No se puede eliminar «${option.name}» porque todavía está vinculada a productos o subcategorías.`); throw error; }
      const index = config.collection.findIndex(item => item.id === option.id);
      if (index >= 0) config.collection.splice(index, 1);
      if (editingCatalogOption?.id === option.id) editingCatalogOption = null;
      if (kind === "brand") { $("brand").value = ""; $("brandSearch").value = ""; }
      if (kind === "parentCategory") { $("parentCategory").value = ""; $("parentCategorySearch").value = ""; populateSelect("category", false); }
      if (kind === "category") { $("category").value = ""; $("categorySearch").value = ""; updateAutoFields(); }
      await populateSelects();
      renderCatalogOptions();
      status("catalogOptionsStatus", `La ${config.label} «${option.name}» fue eliminada.`, "success");
    } catch (error) {
      console.error(error); status("catalogOptionsStatus", error.message || `No se pudo eliminar la ${config.label}.`, "error");
    } finally { setBusy(button, false); }
  }

  async function createCatalogOption(kind, rawName, parentId = null) {
    const option = await getOrCreateOption(kind, rawName, parentId);
    await populateSelects();
    renderCatalogOptions();
    status("catalogOptionsStatus", `Se agregó «${option.name}» correctamente.`, "success");
    return option;
  }

  async function loadCatalogOptions() {
    const [brandResult, parentResult, categoryResult] = await Promise.all([
      db.from("brands").select("id,name,normalized_key").order("name", { ascending: true }),
      db.from("parent_categories").select("id,name,normalized_key").order("name", { ascending: true }),
      db.from("categories").select("id,name,normalized_key,parent_category_id").order("name", { ascending: true })
    ]);
    if (brandResult.error) throw brandResult.error;
    if (parentResult.error) throw parentResult.error;
    if (categoryResult.error) throw categoryResult.error;
    brands = brandResult.data || [];
    parentCategories = parentResult.data || [];
    categories = categoryResult.data || [];
    await populateSelects();
    renderCatalogOptions();
  }

  async function deleteProduct(id, title) {
    try {
      // Conservar la clave histórica de cualquier línea de venta. Los productos
      // vendidos se archivan; solo se permite el borrado físico si no hay ventas.
      const { data: history, error: historyError } = await db.from("bytech_sale_items")
        .select("id").eq("product_id", id).limit(1).maybeSingle();
      if (historyError) throw historyError;

      if (history) {
        if (!confirm(`“${title}” tiene ventas registradas. Para conservar el vínculo histórico product_id, se marcará como INACTIVO y dejará de aparecer en la tienda. ¿Continuar?`)) return;
        const { error } = await db.from("products").update({ status: "inactive" }).eq("id", id);
        if (error) throw error;
        if (editingId === id) await clearForm();
        await loadProducts();
        status("formStatus", "Producto archivado. Sus ventas históricas conservan el ID de producto.", "success");
        return;
      }

      if (!confirm(`¿Eliminar definitivamente “${title}”? Este producto todavía no tiene ventas asociadas.`)) return;
      const { error } = await db.from("products").delete().eq("id", id);
      if (error) throw error;
      if (editingId === id) await clearForm();
      await loadProducts();
      status("formStatus", "Producto eliminado.", "success");
    } catch (error) {
      status("formStatus", error.message || "No se pudo eliminar el producto.", "error");
    }
  }

  async function duplicateProduct(product) {
    // Inicia un formulario nuevo: no debe conservar el ID del producto original.
    await clearForm();
    const editorDisclosure = $("productEditorDisclosure");
    if (editorDisclosure) editorDisclosure.open = true;
    const editorSummary = $("productEditorSummaryTitle");
    if (editorSummary) editorSummary.innerHTML = 'Duplicar producto<small>Preparando una nueva ficha a partir de un producto existente</small>';

    // Vaciar los filtros para que las opciones del producto copiado estén visibles.
    $("brandSearch").value = "";
    $("parentCategorySearch").value = "";
    $("categorySearch").value = "";
    populateSelect("brand", false);
    populateSelect("parentCategory", false);

    editingId = null;
    form.title.value = `${product.title || "Producto"} (copia)`;
    form.parentCategory.value = parentCategories.find(item => normalizeName(item.name) === normalizeName(product.parent_category || "General"))?.name || "General";
    populateSelect("category", false);
    form.brand.value = brands.find(item => normalizeName(item.name) === normalizeName(product.brand))?.name || product.brand || "";
    form.category.value = categories.find(item => normalizeName(item.name) === normalizeName(product.category) && item.parent_category_id === parentCategories.find(parent => normalizeName(parent.name) === normalizeName(form.parentCategory.value))?.id)?.name || product.category || "";
    form.normalPrice.value = product.normal_price ?? product.price ?? "";
    form.discountPrice.value = product.discount_price ?? "";
    form.stock.value = product.stock ?? 0;
    form.status.value = product.status || "active";
    form.badge.value = product.badge || "";
    form.subtitle.value = product.subtitle || "";
    form.description.value = product.description || "";
    form.image.value = product.image || "";
    // clearForm() ya asignó un identificador nuevo y disponible.

    // Las imágenes existentes se reutilizan como punto de partida.
    // Si se seleccionan fotos nuevas, estas reemplazarán la galería de la copia.
    setExistingImagePreview(product);
    renderFeatures(Array.isArray(product.features) ? product.features.map(feature => ({
      title: feature.title || "",
      text: feature.text || ""
    })) : []);

    $("formTitle").textContent = `Duplicar: ${product.title}`;
    $("saveBtn").textContent = "Guardar como nuevo producto";
    $("cancelBtn").textContent = "Cancelar copia";
    $("deleteCurrentBtn").classList.add("hidden");
    $("editingBadge").classList.add("hidden");
    calculateDiscount();
    updateAutoFields();
    status("formStatus", "Copia preparada. Cambiá el nombre, color, identificador o fotografías que necesités y guardá. El producto original no se modificará.", "success");
    window.scrollTo({ top: 0, behavior: "smooth" });
    form.title.focus();
    form.title.select();
  }

  function openQuickStock(productId) {
    const product = products.find(item => item.id === productId);
    if (!product) return;
    quickStockProduct = { id: product.id, stock: Number(product.stock) || 0, title: product.title, slug: product.slug };
    $("quickStockProductName").textContent = product.title || "Producto";
    $("quickStockCurrent").textContent = String(quickStockProduct.stock);
    $("quickStockProductCode").textContent = `Código ${product.slug || "—"}`;
    $("quickStockValue").value = String(quickStockProduct.stock);
    status("quickStockStatus", "Ingresá la nueva cantidad disponible.");
    status("quickStockGlobalStatus", "");
    const dialog = $("quickStockDialog");
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    window.setTimeout(() => { $("quickStockValue").focus(); $("quickStockValue").select(); }, 30);
  }

  function closeQuickStockDialog() {
    const dialog = $("quickStockDialog");
    if (dialog.open && typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
    quickStockProduct = null;
  }

  async function saveQuickStock() {
    const button = $("saveQuickStockBtn");
    if (!quickStockProduct) return;
    const nextStock = Number($("quickStockValue").value);
    if (!Number.isInteger(nextStock) || nextStock < 0 || nextStock > 999999) {
      status("quickStockStatus", "Ingresá un número entero entre 0 y 999.999.", "error");
      $("quickStockValue").focus();
      return;
    }
    if (nextStock === quickStockProduct.stock) {
      status("quickStockStatus", "La cantidad no cambió.", "success");
      return;
    }
    if (nextStock < quickStockProduct.stock && !window.confirm(`Vas a reducir las existencias de «${quickStockProduct.title}» de ${quickStockProduct.stock} a ${nextStock}. ¿Confirmás el ajuste?`)) return;

    setBusy(button, true, "Actualizando…");
    status("quickStockStatus", "Guardando nuevas existencias en Supabase…");
    try {
      // Control optimista: evita sobrescribir un stock que haya cambiado por una venta concurrente.
      const { data, error } = await db.from("products")
        .update({ stock: nextStock })
        .eq("id", quickStockProduct.id)
        .eq("stock", quickStockProduct.stock)
        .select("id,stock")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        await loadProducts();
        const latest = products.find(item => item.id === quickStockProduct.id);
        if (latest && Number(latest.stock) === quickStockProduct.stock) {
          throw new Error("Supabase no confirmó la actualización. Revisá que tu usuario administrador tenga permiso UPDATE sobre products.");
        }
        throw new Error("El stock cambió mientras editabas (posiblemente por una venta). La lista se actualizó; abrí el ajuste nuevamente.");
      }
      const title = quickStockProduct.title;
      await loadProducts();
      closeQuickStockDialog();
      status("quickStockGlobalStatus", `Existencias de «${title}» actualizadas: ${nextStock} unidades.`, "success");
    } catch (error) {
      console.error("No se pudo actualizar el stock rápidamente:", error);
      status("quickStockStatus", error.message || "No se pudieron actualizar las existencias.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  function renderProductList() {
    const list = $("adminProductList");
    const query = $("adminSearch").value.trim().toLocaleLowerCase("es");
    const filter = $("adminStatusFilter").value;
    const filtered = products.filter(product => {
      const haystack = `${product.title} ${product.slug} ${product.brand} ${product.parent_category || "General"} ${product.category}`.toLocaleLowerCase("es");
      return (!query || haystack.includes(query)) && (filter === "all" || product.status === filter);
    });
    list.replaceChildren();
    $("productTotal").textContent = `${products.length} ${products.length === 1 ? "producto" : "productos"}`;
    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "admin-hint";
      empty.textContent = "No hay productos para mostrar.";
      list.appendChild(empty);
      return;
    }
    filtered.forEach(product => {
      const row = document.createElement("div");
      row.className = "admin-product";
      const info = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = product.title;
      const meta = document.createElement("small");
      const normal = Number(product.normal_price ?? product.price) || 0;
      const discounted = product.discount_price === null || product.discount_price === undefined ? null : Number(product.discount_price);
      const priceText = discounted !== null && discounted < normal
        ? `${currency.format(normal)} → ${currency.format(discounted)} (${Number(product.discount_percentage) || Math.round((normal - discounted) / normal * 100)}% OFF)`
        : currency.format(normal);
      meta.textContent = `${product.slug} · ${product.brand} · ${product.parent_category || "General"} / ${product.category} · ${priceText} · Stock: ${product.stock} · ${product.status === "active" ? "Publicado" : "Oculto"}`;
      info.append(name, meta);
      const actions = document.createElement("div");
      actions.className = "admin-product-actions";
      const quickStock = document.createElement("button");
      quickStock.type = "button";
      quickStock.className = "stock-quick";
      quickStock.textContent = "Stock";
      quickStock.title = `Actualizar existencias de ${product.title}`;
      quickStock.setAttribute("aria-label", `Actualizar stock de ${product.title}`);
      quickStock.addEventListener("click", () => openQuickStock(product.id));
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "Editar";
      edit.addEventListener("click", () => { void fillForm(product).catch(error => status("formStatus", error.message || "No se pudo cargar el producto.", "error")); });
      const duplicate = document.createElement("button");
      duplicate.type = "button";
      duplicate.className = "duplicate";
      duplicate.textContent = "Duplicar";
      duplicate.title = `Crear una copia de ${product.title}`;
      duplicate.addEventListener("click", () => { void duplicateProduct(product); });
      const del = document.createElement("button");
      del.type = "button";
      del.className = "delete";
      del.textContent = "Eliminar";
      del.addEventListener("click", () => deleteProduct(product.id, product.title));
      actions.append(quickStock, edit, duplicate, del);
      row.append(info, actions);
      list.appendChild(row);
    });
  }

  function getXlsx() {
    if (!window.XLSX) throw new Error("No se pudo cargar el lector de Excel. Revisá la conexión a Internet y recargá el panel.");
    return window.XLSX;
  }

  const IMPORT_COLUMNS = ["slug", "title", "brand", "parent_category", "category", "normal_price", "discount_price", "stock", "status", "badge", "subtitle", "description", "image", "images_json", "features_json"];

  async function buildExportData() {
    const rows = products.map(product => ({
      slug: product.slug,
      title: product.title,
      brand: product.brand,
      parent_category: product.parent_category || "General",
      category: product.category,
      normal_price: product.normal_price ?? product.price,
      discount_price: product.discount_price ?? "",
      stock: product.stock,
      status: product.status,
      badge: product.badge || "",
      subtitle: product.subtitle || "",
      description: product.description || "",
      image: product.image || "",
      images_json: JSON.stringify(Array.isArray(product.images) ? product.images : (product.image ? [product.image] : [])),
      features_json: JSON.stringify(Array.isArray(product.features) ? product.features : [])
    }));
    return { rows };
  }

  function makeWorkbook(rows, sheetName = "Productos") {
    const XLSX = getXlsx();
    const values = [IMPORT_COLUMNS, ...rows.map(row => IMPORT_COLUMNS.map(column => row[column] ?? ""))];
    const worksheet = XLSX.utils.aoa_to_sheet(values);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
    return workbook;
  }

  async function exportCatalog(bookType) {
    const button = bookType === "xlsx" ? $("exportExcelBtn") : $("exportCsvBtn");
    try {
      setBusy(button, true, "Preparando...");
      const { rows } = await buildExportData();
      const workbook = makeWorkbook(rows, "Productos");
      const date = new Date().toISOString().slice(0, 10);
      getXlsx().writeFile(workbook, `bytech-catalogo-${date}.${bookType}`, bookType === "csv" ? { bookType: "csv" } : {});
      status("importStatus", `Exportación completada: ${rows.length} productos.`, "success");
    } catch (error) {
      console.error(error);
      status("importStatus", error.message || "No se pudo exportar el catálogo.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  function downloadTemplate() {
    try {
      const XLSX = getXlsx();
      const workbook = XLSX.utils.book_new();
      const worksheet = XLSX.utils.aoa_to_sheet([IMPORT_COLUMNS]);
      XLSX.utils.book_append_sheet(workbook, worksheet, "Plantilla");
      const guide = [
        ["Columna", "Descripción"],
        ["slug", "Identificador numérico único. Dejalo vacío para generar uno automáticamente."],
        ["title", "Nombre del producto (obligatorio)."],
        ["brand", "Marca. Si no existe, se crea automáticamente."],
        ["parent_category", "Categoría principal. Si no existe, se crea automáticamente; por defecto General."],
        ["category", "Subcategoría perteneciente a la categoría principal."],
        ["normal_price", "Precio normal en colones (obligatorio)."],
        ["discount_price", "Precio rebajado; dejar vacío si no hay descuento."],
        ["stock", "Existencias del producto. Debe ser un entero igual o mayor que cero."],
        ["status", "active o inactive."],
        ["badge", "Etiqueta opcional, por ejemplo Nuevo o Más vendido."],
        ["subtitle", "Subtítulo opcional del producto."],
        ["description", "Descripción del producto."],
        ["image", "URL pública de la imagen de portada."],
        ["images_json", "Lista JSON de URLs públicas de imágenes."],
        ["features_json", "Lista JSON de objetos con title y text."],
        ["Importante", "Excel/CSV no incorpora archivos binarios. Las imágenes deben estar en URLs públicas o cargarse desde el administrador."],
        ["Duplicados", "Por defecto los slugs existentes se omiten. Marcá Actualizar en el panel para reemplazarlos."]
      ];
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(guide), "Guía");
      XLSX.writeFile(workbook, "plantilla-importacion-bytech.xlsx");
      status("importStatus", "Plantilla descargada. Completá las columnas y conservá los encabezados.", "success");
    } catch (error) {
      status("importStatus", error.message || "No se pudo crear la plantilla.", "error");
    }
  }

  function normalizeHeader(value) { return normalizeName(value); }
  function getCell(row, aliases) {
    const keys = Object.keys(row || {});
    for (const alias of aliases) {
      const found = keys.find(key => normalizeHeader(key) === normalizeHeader(alias));
      if (found !== undefined) return row[found];
    }
    return "";
  }
  function parseJsonCell(value, fallback) {
    if (Array.isArray(value) || (value && typeof value === "object")) return value;
    const raw = String(value || "").trim();
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  }
  function parseImagesCell(value, fallback = []) {
    const parsed = parseJsonCell(value, null);
    if (Array.isArray(parsed)) return parsed.map(item => typeof item === "string" ? item : item?.url).filter(Boolean);
    const raw = String(value || "").trim();
    return raw ? raw.split(/[\n;|]/).map(item => item.trim()).filter(Boolean) : fallback;
  }
  function mapImportRow(source) {
    const title = String(getCell(source, ["title", "nombre", "producto", "nombre producto"])).trim();
    const brand = String(getCell(source, ["brand", "marca"])).trim();
    const parentCategory = String(getCell(source, ["parent_category", "categoria principal", "categoría principal"])).trim() || "General";
    const category = String(getCell(source, ["category", "subcategory", "subcategoria", "subcategoría", "categoria", "categoría"])).trim();
    const slug = String(getCell(source, ["slug", "identificador", "codigo", "código"])).trim();
    const normalRaw = getCell(source, ["normal_price", "precio normal", "precio", "price"]);
    const discountRaw = getCell(source, ["discount_price", "precio descuento", "precio rebajado"]);
    const images = parseImagesCell(getCell(source, ["images_json", "imagenes_json", "galeria_json"]), []);
    const image = String(getCell(source, ["image", "imagen", "portada"])).trim() || images[0] || "";
    return {
      slug, title, brand, parent_category: parentCategory, category, normal_price: normalRaw === "" ? NaN : Number(normalRaw),
      discount_price: discountRaw === "" || discountRaw === null ? null : Number(discountRaw),
      stock: Number(getCell(source, ["stock", "inventario", "existencias"]) || 0),
      status: normalizeName(getCell(source, ["status", "estado"])) === "inactivo" || normalizeName(getCell(source, ["status", "estado"])) === "oculto" ? "inactive" : "active",
      badge: String(getCell(source, ["badge", "etiqueta"])).trim(), subtitle: String(getCell(source, ["subtitle", "subtitulo", "subtítulo"])).trim(),
      description: String(getCell(source, ["description", "descripcion", "descripción"])).trim(),
      image, images: images.length ? images : (image ? [image] : []),
      features: parseJsonCell(getCell(source, ["features_json", "caracteristicas_json", "caracteristicas", "características"]), [])
    };
  }

  async function importCatalog() {
    const file = $("importFile").files?.[0];
    if (!file) return status("importStatus", "Seleccioná primero un archivo Excel o CSV.", "error");
    const button = $("importProductsBtn");
    setBusy(button, true, "Importando...");
    status("importStatus", "Leyendo archivo...");
    let created = 0, updated = 0, skipped = 0;
    const errors = [];
    try {
      const XLSX = getXlsx();
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: "", raw: false });
      if (!rows.length) throw new Error("El archivo no contiene filas de productos.");
      const updateExisting = $("updateExistingImport").checked;
      const slugsInFile = new Set();
      for (let index = 0; index < rows.length; index += 1) {
        const rowNumber = index + 2;
        try {
          const item = mapImportRow(rows[index]);
          if (!item.title || !item.brand || !item.parent_category || !item.category) throw new Error("Completá nombre, marca, categoría principal y subcategoría.");
          if (!Number.isFinite(item.normal_price) || item.normal_price < 0) throw new Error("Precio normal no válido.");
          if (item.discount_price !== null && (!Number.isFinite(item.discount_price) || item.discount_price < 0 || item.discount_price >= item.normal_price)) throw new Error("Precio con descuento no válido.");
          if (!Number.isInteger(item.stock) || item.stock < 0) throw new Error("Stock debe ser un entero igual o mayor que cero.");
          if (!item.slug) item.slug = await getNextSlug();
          if (!/^\d{5,18}$/.test(item.slug) || Number(item.slug) < 10001) throw new Error("El identificador debe tener al menos 5 dígitos y comenzar desde 10001.");
          if (slugsInFile.has(item.slug)) throw new Error(`El identificador ${item.slug} se repite dentro del archivo.`);
          slugsInFile.add(item.slug);
          const existing = products.find(product => product.slug === item.slug);
          if (existing && !updateExisting) { skipped += 1; continue; }
          const parentOption = await getOrCreateOption("parentCategory", item.parent_category);
          await getOrCreateOption("brand", item.brand);
          await getOrCreateOption("category", item.category, parentOption.id);
          const productPayload = {
            slug: item.slug, title: item.title, brand: item.brand, parent_category: parentOption.name, category: item.category,
            normal_price: item.normal_price, discount_price: item.discount_price,
            price: item.discount_price === null ? item.normal_price : item.discount_price,
            stock: item.stock, status: item.status, badge: item.badge, subtitle: item.subtitle,
            description: item.description, image: item.image, images: item.images,
            gallery_base: `${categoryFolder(item.category)}/${item.slug}/`,
            whatsapp_text: `Hola, quiero información del ${item.title}`,
            features: Array.isArray(item.features) ? item.features : []
          };
          if (existing) {
            const { error } = await db.from("products").update(productPayload).eq("id", existing.id);
            if (error) throw error;
            updated += 1;
          } else {
            const { error } = await db.from("products").insert(productPayload);
            if (error) throw error;
            created += 1;
          }
        } catch (error) { errors.push(`Fila ${rowNumber}: ${error.message || error}`); }
      }
      await loadProducts();
      const summary = `Importación finalizada. Nuevos: ${created}. Actualizados: ${updated}. Omitidos: ${skipped}. Errores: ${errors.length}.`;
      status("importStatus", errors.length ? `${summary} ${errors.slice(0, 5).join(" | ")}` : summary, errors.length ? "error" : "success");
      $("importFile").value = "";
    } catch (error) {
      console.error(error); status("importStatus", error.message || "No se pudo importar el archivo.", "error");
    } finally { setBusy(button, false); }
  }

  async function loadProducts() {
    const { data, error } = await db.from("products")
      .select("id,slug,title,brand,parent_category,parent_category_id,category,category_id,brand_id,price,normal_price,discount_price,discount_percentage,stock,status,badge,subtitle,description,image,images,gallery_base,whatsapp_text,features,created_at")
      .order("title", { ascending: true });
    if (error) throw error;
    products = data || [];
    renderProductList();
    renderCatalogOptions();
  }

  async function verifyAdmin(user) {
    const { data, error } = await db.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Este usuario no tiene permisos de administrador. Agregá su ID a la tabla admin_users en Supabase.");
  }

  async function loadLogoPreview() {
    const logoUrl = await window.loadBytechBranding?.(db);
    if (logoUrl) {
      $("logoPreview").src = logoUrl;
      $("logoPreview").classList.remove("hidden");
      $("logoPreviewEmpty").classList.add("hidden");
    } else {
      $("logoPreview").classList.add("hidden");
      $("logoPreviewEmpty").classList.remove("hidden");
    }
  }

  async function loadSocialSettings() {
    const { data, error } = await db.from("store_settings").select("value").eq("key", "social_links").maybeSingle();
    if (error) throw error;
    let stored = {};
    try { stored = data?.value ? JSON.parse(data.value) : {}; } catch { stored = {}; }
    const values = { ...DEFAULT_SOCIALS, ...stored };
    $("socialFacebook").value = values.facebook || "";
    $("socialInstagram").value = values.instagram || "";
    $("socialTikTok").value = values.tiktok || "";
    $("socialWhatsapp").value = values.whatsapp || "";
    $("socialYoutube").value = values.youtube || "";
  }

  async function saveSocialSettings(event) {
    event.preventDefault();
    const button = $("saveSocialBtn");
    setBusy(button, true, "Guardando...");
    status("socialStatus", "Guardando enlaces en Supabase...");
    try {
      const links = {
        facebook: $("socialFacebook").value.trim(),
        instagram: $("socialInstagram").value.trim(),
        tiktok: $("socialTikTok").value.trim(),
        whatsapp: $("socialWhatsapp").value.trim(),
        youtube: $("socialYoutube").value.trim()
      };
      for (const [key, value] of Object.entries(links)) {
        if (value && !/^https:\/\//i.test(value)) throw new Error(`El enlace de ${key} debe comenzar con https://`);
      }
      if (!links.whatsapp) throw new Error("Configurá el enlace de WhatsApp.");
      const { error } = await db.from("store_settings").upsert({
        key: "social_links",
        value: JSON.stringify(links),
        updated_at: new Date().toISOString()
      }, { onConflict: "key" });
      if (error) throw error;
      status("socialStatus", "Redes sociales guardadas correctamente.", "success");
    } catch (error) {
      console.error(error);
      status("socialStatus", error.message || "No se pudieron guardar los enlaces.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  async function showDashboard(user) {
    await verifyAdmin(user);
    $("loginSection").classList.add("hidden");
    $("requestResetSection").classList.add("hidden");
    $("changePasswordSection").classList.add("hidden");
    $("dashboardSection").classList.remove("hidden");
    $("logoutBtn").classList.remove("hidden");
    $("adminEmail").textContent = user.email || "Administrador";
    await Promise.all([loadLogoPreview(), loadCatalogOptions(), loadSocialSettings(), loadProducts()]);
    await clearForm();
  }

  function showOnlyAuthSection(sectionId) {
    ["loginSection", "requestResetSection", "changePasswordSection", "dashboardSection"].forEach(id => {
      $(id).classList.toggle("hidden", id !== sectionId);
    });
    $("logoutBtn").classList.add("hidden");
  }

  function isRecoveryRedirect() {
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    return query.get("reset") === "1" || hash.get("type") === "recovery";
  }

  async function saveLogo(event) {
    event.preventDefault();
    const file = $("logoFile").files[0];
    if (!file) return status("logoStatus", "Seleccioná el archivo del logo.", "error");
    if (!IMAGE_TYPES.includes(file.type)) return status("logoStatus", "El logo debe ser PNG, JPG o WebP.", "error");
    if (file.size > MAX_LOGO_SIZE) return status("logoStatus", "El logo supera los 5 MB.", "error");

    const button = $("saveLogoBtn");
    setBusy(button, true, "Subiendo logo...");
    status("logoStatus", "Subiendo logo a Supabase Storage...");
    try {
      const path = `branding/logo-${Date.now()}`;
      const { error: uploadError } = await db.storage.from(BUCKET).upload(path, file, {
        cacheControl: "0",
        upsert: false,
        contentType: file.type
      });
      if (uploadError) throw uploadError;
      const { data } = db.storage.from(BUCKET).getPublicUrl(path);
      if (!data?.publicUrl) throw new Error("No se pudo obtener la URL pública del logo.");
      const logoUrl = `${data.publicUrl}?v=${Date.now()}`;
      const { error: settingsError } = await db.from("store_settings").upsert({
        key: "logo_url",
        value: logoUrl,
        updated_at: new Date().toISOString()
      }, { onConflict: "key" });
      if (settingsError) throw settingsError;
      await loadLogoPreview();
      $("logoPreview").src = logoUrl;
      $("logoPreview").classList.remove("hidden");
      $("logoPreviewEmpty").classList.add("hidden");
      $("logoFile").value = "";
      status("logoStatus", "Logo guardado. La tienda lo cargará al actualizarse.", "success");
    } catch (error) {
      console.error(error);
      status("logoStatus", error.message || "No se pudo guardar el logo.", "error");
    } finally {
      setBusy(button, false);
    }
  }

  async function init() {
    try {
      db = window.getBytechSupabase();
      await loadLogoPreview();
      db.auth.onAuthStateChange((event, authSession) => {
        if (event === "PASSWORD_RECOVERY") {
          const recoveredEmail = authSession?.user?.email || "";
          if (recoveredEmail) {
            $("loginEmail").value = recoveredEmail;
            $("resetEmail").value = recoveredEmail;
          }
          showOnlyAuthSection("changePasswordSection");
        }
      });
      const { data, error } = await db.auth.getSession();
      if (error) throw error;
      if (isRecoveryRedirect() && data.session?.user) {
        const recoveredEmail = data.session.user.email || "";
        if (recoveredEmail) {
          $("loginEmail").value = recoveredEmail;
          $("resetEmail").value = recoveredEmail;
        }
        showOnlyAuthSection("changePasswordSection");
      } else if (data.session?.user) {
        try {
          await showDashboard(data.session.user);
        } catch (err) {
          await db.auth.signOut();
          status("loginStatus", err.message, "error");
        }
      }
    } catch (error) {
      status("loginStatus", error.message || "No se pudo iniciar el panel.", "error");
    }
  }

  $("loginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("loginBtn");
    setBusy(button, true, "Ingresando...");
    status("loginStatus", "Verificando usuario...");
    try {
      db = db || window.getBytechSupabase();
      const { data, error } = await db.auth.signInWithPassword({
        email: $("loginEmail").value.trim(),
        password: $("loginPassword").value
      });
      if (error) throw error;
      await showDashboard(data.user);
      status("loginStatus", "");
    } catch (error) {
      console.error(error);
      if (db) await db.auth.signOut().catch(() => {});
      status("loginStatus", error.message || "No fue posible iniciar sesión.", "error");
    } finally {
      setBusy(button, false);
    }
  });

  $("forgotPasswordBtn").addEventListener("click", () => {
    $("resetEmail").value = $("loginEmail").value.trim();
    status("resetRequestStatus", "");
    showOnlyAuthSection("requestResetSection");
  });
  $("backToLoginBtn").addEventListener("click", () => {
    status("loginStatus", "");
    showOnlyAuthSection("loginSection");
  });

  $("requestResetForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("sendResetBtn");
    setBusy(button, true, "Enviando...");
    status("resetRequestStatus", "Solicitando enlace de recuperación...");
    try {
      db = db || window.getBytechSupabase();
      const email = $("resetEmail").value.trim();
      const redirectTo = `${window.location.origin}${window.location.pathname}?reset=1`;
      const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
      status("resetRequestStatus", "Si el correo corresponde a una cuenta registrada, recibirás un enlace para cambiar la contraseña. Revisá también Spam.", "success");
    } catch (error) {
      console.error(error);
      status("resetRequestStatus", error.message || "No se pudo enviar el enlace. Revisá la configuración de correo de Supabase.", "error");
    } finally {
      setBusy(button, false);
    }
  });

  $("changePasswordForm").addEventListener("submit", async event => {
    event.preventDefault();
    const password = $("newPassword").value;
    const confirmation = $("confirmPassword").value;
    if (password.length < 8) return status("changePasswordStatus", "La contraseña debe tener al menos 8 caracteres.", "error");
    if (password !== confirmation) return status("changePasswordStatus", "Las contraseñas no coinciden.", "error");
    const button = $("saveNewPasswordBtn");
    setBusy(button, true, "Guardando...");
    status("changePasswordStatus", "Actualizando contraseña...");
    try {
      db = db || window.getBytechSupabase();
      const { error } = await db.auth.updateUser({ password });
      if (error) throw error;
      await db.auth.signOut();
      $("loginEmail").value = $("resetEmail").value.trim() || $("loginEmail").value.trim();
      $("loginPassword").value = "";
      $("newPassword").value = "";
      $("confirmPassword").value = "";
      showOnlyAuthSection("loginSection");
      status("loginStatus", "Contraseña actualizada. Ya podés ingresar con tu nueva contraseña.", "success");
      window.history.replaceState({}, document.title, window.location.pathname);
    } catch (error) {
      console.error(error);
      status("changePasswordStatus", error.message || "No se pudo actualizar la contraseña. Solicitá un enlace nuevo.", "error");
    } finally {
      setBusy(button, false);
    }
  });

  $("logoutBtn").addEventListener("click", async () => {
    if (db) await db.auth.signOut();
    products = [];
    clearImagePreview();
    editingId = null;
    $("dashboardSection").classList.add("hidden");
    $("loginSection").classList.remove("hidden");
    $("logoutBtn").classList.add("hidden");
    $("loginPassword").value = "";
  });

  $("productForm").addEventListener("submit", saveProduct);
  $("cancelBtn").addEventListener("click", async () => {
    // Cancelar descarta los cambios que aún no se han guardado y vuelve
    // al formulario vacío. No se envía ninguna actualización a Supabase.
    const wasEditing = editingId !== null;
    await clearForm();
    status("formStatus", wasEditing
      ? "Edición cancelada. El producto original no tuvo cambios."
      : "Formulario limpiado. No se guardó ningún cambio.", "success");
  });
  $("deleteCurrentBtn").addEventListener("click", () => {
    const product = products.find(item => item.id === editingId);
    if (product) deleteProduct(product.id, product.title);
  });
  $("addFeatureBtn").addEventListener("click", () => $("featuresContainer").appendChild(makeFeatureRow()));
  $("downloadTemplateBtn").addEventListener("click", downloadTemplate);
  $("exportExcelBtn").addEventListener("click", () => { void exportCatalog("xlsx"); });
  $("exportCsvBtn").addEventListener("click", () => { void exportCatalog("csv"); });
  $("importProductsBtn").addEventListener("click", () => { void importCatalog(); });

  $("brand").addEventListener("change", () => { void handleAddOption("brand"); });
  $("parentCategory").addEventListener("change", async () => {
    if ($( "parentCategory").value === ADD_NEW) { await handleAddOption("parentCategory"); return; }
    $("categorySearch").value = "";
    $("category").value = "";
    populateSelect("category", false);
    updateAutoFields();
  });
  $("category").addEventListener("change", () => { void handleAddOption("category"); updateAutoFields(); });
  $("brandSearch").addEventListener("input", () => populateSelect("brand", true));
  $("parentCategorySearch").addEventListener("input", () => populateSelect("parentCategory", true));
  $("categorySearch").addEventListener("input", () => populateSelect("category", true));
  $("brandManagementSearch").addEventListener("input", () => renderCatalogOptionList("brand"));
  $("parentCategoryManagementSearch").addEventListener("input", () => renderCatalogOptionList("parentCategory"));
  $("categoryManagementSearch").addEventListener("input", () => renderCatalogOptionList("category"));
  $("createParentCategoryForm").addEventListener("submit", async event => {
    event.preventDefault();
    const input = $("newParentCategoryName");
    try { const option = await createCatalogOption("parentCategory", input.value); input.value = ""; form.parentCategory.value = option.name; populateSelect("category", false); }
    catch (error) { status("catalogOptionsStatus", error.message || "No se pudo crear la categoría principal.", "error"); }
  });
  $("createSubcategoryForm").addEventListener("submit", async event => {
    event.preventDefault();
    const parentId = $("newSubcategoryParent").value;
    const input = $("newSubcategoryName");
    try { if (!parentId) throw new Error("Seleccioná una categoría principal."); const option = await createCatalogOption("category", input.value, parentId); input.value = ""; }
    catch (error) { status("catalogOptionsStatus", error.message || "No se pudo crear la subcategoría.", "error"); }
  });
  $("createBrandForm").addEventListener("submit", async event => {
    event.preventDefault();
    const input = $("newBrandName");
    try { await createCatalogOption("brand", input.value); input.value = ""; }
    catch (error) { status("catalogOptionsStatus", error.message || "No se pudo crear la marca.", "error"); }
  });
  form.slug.addEventListener("input", updateAutoFields);
  [form.normalPrice, form.discountPrice].forEach(input => input.addEventListener("input", calculateDiscount));

  form.image.addEventListener("change", () => {
    const url = form.image.value.trim();
    if (!url) return;
    const nextItem = { url, name: "Imagen por URL", local: false };
    if (previewItems.length) {
      releasePreviewItem(previewItems[0]);
      previewItems[0] = nextItem;
    } else {
      previewItems.unshift(nextItem);
    }
    renderImagePreview();
    status("formStatus", "La portada se actualizará con la URL indicada. Las demás imágenes se conservarán.");
  });

  $("imageFiles").addEventListener("change", event => {
    const files = [...event.target.files];
    if (files.length) addFileImagePreview(files);
    // Permite volver a seleccionar el mismo archivo si hace falta.
    event.target.value = "";
  });

  $("replaceImageFiles").addEventListener("change", event => {
    const files = [...event.target.files];
    if (files.length) replaceAllFileImagePreview(files);
    event.target.value = "";
  });

  $("adminSearch").addEventListener("input", renderProductList);
  $("adminStatusFilter").addEventListener("change", renderProductList);
  $("saveQuickStockBtn").addEventListener("click", () => { void saveQuickStock(); });
  $("quickStockValue").addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); void saveQuickStock(); } });
  $("closeQuickStockDialog").addEventListener("click", closeQuickStockDialog);
  $("cancelQuickStockBtn").addEventListener("click", closeQuickStockDialog);
  $("quickStockDialog").addEventListener("click", event => { if (event.target === $("quickStockDialog")) closeQuickStockDialog(); });
  $("quickStockDialog").addEventListener("close", () => { quickStockProduct = null; });

  $("logoFile").addEventListener("change", event => {
    const file = event.target.files[0];
    if (!file) return;
    if (logoObjectUrl) URL.revokeObjectURL(logoObjectUrl);
    logoObjectUrl = URL.createObjectURL(file);
    $("logoPreview").src = logoObjectUrl;
    $("logoPreview").classList.remove("hidden");
    $("logoPreviewEmpty").classList.add("hidden");
  });
  $("logoForm").addEventListener("submit", saveLogo);
  $("socialForm").addEventListener("submit", saveSocialSettings);

  renderFeatures();
  calculateDiscount();
  init();
})();
