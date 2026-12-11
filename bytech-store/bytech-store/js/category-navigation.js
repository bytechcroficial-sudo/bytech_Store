(() => {
  "use strict";

  const clean = value => String(value || "").trim();
  const normalize = value => clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
  const label = value => {
    const text = clean(value).replaceAll("_", " ");
    const known = { audifonos: "Audífonos", mouse: "Mouse", teclados: "Teclados", mandos: "Mandos" };
    return known[normalize(text)] || text.replace(/\b\w/g, char => char.toLocaleUpperCase("es"));
  };
  const categoryHref = (parent, subcategory = "") => {
    const params = new URLSearchParams();
    params.set("category", clean(parent) || "General");
    if (subcategory) params.set("subcategory", clean(subcategory));
    return `category.html?${params.toString()}`;
  };

  function collectGroups(products) {
    const groups = new Map();
    (Array.isArray(products) ? products : []).forEach(product => {
      const parent = clean(product?.parent_category) || "General";
      const sub = clean(product?.category);
      if (!groups.has(parent)) groups.set(parent, new Set());
      if (sub) groups.get(parent).add(sub);
    });
    return [...groups.entries()].sort((a, b) => {
      const ag = normalize(a[0]) === "general" ? "" : a[0];
      const bg = normalize(b[0]) === "general" ? "" : b[0];
      return label(ag).localeCompare(label(bg), "es");
    });
  }

  function makeAnchor(className, text, href, isActive = false) {
    const link = document.createElement("a");
    link.className = className + (isActive ? " is-active" : "");
    link.textContent = text;
    link.href = href;
    if (isActive) link.setAttribute("aria-current", "page");
    return link;
  }

  function renderMenu(products, options = {}) {
    const panel = document.getElementById(options.menuPanelId || "categoryMenuPanel");
    if (!panel) return;
    panel.replaceChildren();
    const heading = document.createElement("span");
    heading.className = "category-menu-heading";
    heading.textContent = "EXPLORÁ POR CATEGORÍA";
    panel.appendChild(heading);

    let count = 0;
    collectGroups(products).forEach(([parent, subcategories]) => {
      const group = document.createElement("div");
      group.className = "category-menu-group";
      if (normalize(parent) !== "general") {
        const parentLink = makeAnchor("category-menu-link category-menu-parent", label(parent), categoryHref(parent));
        parentLink.setAttribute("role", "menuitem");
        group.appendChild(parentLink);
        count++;
      }
      [...subcategories].sort((a, b) => label(a).localeCompare(label(b), "es")).forEach(sub => {
        const link = makeAnchor(normalize(parent) === "general" ? "category-menu-link" : "category-menu-sublink", label(sub), categoryHref(parent, sub));
        link.setAttribute("role", "menuitem");
        group.appendChild(link);
        count++;
      });
      if (group.children.length) panel.appendChild(group);
    });
    if (!count) {
      const empty = document.createElement("span");
      empty.className = "category-menu-empty";
      empty.textContent = "Pronto agregaremos categorías.";
      panel.appendChild(empty);
    }
  }

  function bindDropdown() {
    const wrapper = document.getElementById("categoryNavDropdown");
    const toggle = document.getElementById("categoryMenuToggle");
    const panel = document.getElementById("categoryMenuPanel");
    if (!wrapper || !toggle || !panel || toggle.dataset.categoryNavBound === "true") return;
    toggle.dataset.categoryNavBound = "true";
    const close = () => {
      wrapper.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
      panel.hidden = true;
    };
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      wrapper.classList.toggle("open", open);
      toggle.setAttribute("aria-expanded", String(open));
      panel.hidden = !open;
    });
    panel.addEventListener("click", event => { if (event.target.closest("a")) close(); });
    document.addEventListener("click", event => { if (!event.target.closest("#categoryNavDropdown")) close(); });
    document.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
  }

  window.BYTECH_CATEGORY_NAV = { renderMenu, bindDropdown };
})();
