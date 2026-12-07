// Shared list selector. The selected ID belongs to the panel command, not to global state.
import { api, esc } from "./api.js";
import { html } from "./ui.js";
export const listArgs = args => ({ id: args.some(a => /^LIST=/i.test(a)) ? decodeURIComponent(args.find(a => /^LIST=/i.test(a)).slice(5)) : undefined, args: args.filter(a => !/^LIST=/i.test(a)) });
export const listCommand = (fn, id) => `${fn} LIST=${encodeURIComponent(id)}`;
export const loadLists = kind => api.get(`/api/lists?kind=${kind}`);
export const changeList = (kind, body) => api.post(`/api/lists?kind=${kind}`, body);
export function chooseList(catalog, id) {
  const key = id ? (Object.keys(catalog.lists).find(key => key.toUpperCase() === String(id).toUpperCase()) || id) : catalog.defaultId;
  return Object.hasOwn(catalog.lists, key) ? { id: key, ...catalog.lists[key] } : null;
}
export function listSelect(catalog, id, onSelect) {
  const el = html(`<select aria-label="Saved list">${Object.entries(catalog.lists).map(([key,l]) => `<option value="${esc(key)}" ${key === id ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select>`);
  el.onchange = () => onSelect(el.value);
  return el;
}
export function listManager(ctx, kind, catalog, selected, go) {
  const root = html(`<div class="wform" style="margin-bottom:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center"><b>${kind === "portfolio" ? "Portfolio" : "Watchlist"}</b><span data-select></span><button type="button" data-action="create">New</button><button type="button" data-action="rename">Rename</button><button type="button" data-action="copy">Copy</button><button type="button" data-action="delete" ${Object.keys(catalog.lists).length === 1 ? "disabled" : ""}>Delete</button><span data-editor></span></div>`);
  root.querySelector("[data-select]").append(listSelect(catalog, selected.id, go));
  root.onclick = e => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (!action) return;
    const holder = root.querySelector("[data-editor]");
    holder.innerHTML = "";
    const del = action === "delete";
    const form = html(`<form style="display:inline-flex;gap:5px;align-items:center">${del ? `<span>Delete “${esc(selected.name)}” and its entries?</span>` : `<input aria-label="List name" maxlength="60" required placeholder="List name" value="${esc(action === "rename" ? selected.name : action === "copy" ? selected.name + " copy" : "")}">`}<button type="submit">${del ? "Confirm delete" : "Save"}</button><button type="button" data-cancel>Cancel</button><span role="alert" data-error></span></form>`);
    holder.append(form);
    form.querySelector("[data-cancel]").onclick = () => { holder.innerHTML = ""; };
    form.onsubmit = async ev => {
      ev.preventDefault();
      const button = form.querySelector('[type="submit"]'); button.disabled = true;
      try {
        const d = await changeList(kind, { action, id: selected.id, revision: selected.revision, name: form.querySelector("input")?.value });
        if (ctx.live()) go(d.selectedId);
      } catch (err) { form.querySelector("[data-error]").textContent = err.message; button.disabled = false; }
    };
    form.querySelector("input")?.focus();
  };
  return root;
}
