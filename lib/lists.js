// Named lists: read-time migration, explicit per-panel IDs, targeted writes with revision checks.
import { randomUUID } from "node:crypto";
import * as store from "./store.js";
export const DEFAULT_WATCH = ["SPX INDEX", "NDX INDEX", "AAPL US EQUITY", "NVDA US EQUITY", "MSFT US EQUITY", "BTC CRYPTO", "GC1 COMDTY", "EURUSD CURNCY"];
const KEY = { portfolio: "amberPortfolios", watchlist: "amberWatchlists" };
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const own = (o, k) => Object.hasOwn(o || {}, k);
export function catalog(kind, state = store.read("state", {})) {
  if (!KEY[kind]) throw bad("Use portfolio or watchlist");
  const saved = state[KEY[kind]];
  if (saved?.lists && Object.keys(saved.lists).length) return structuredClone(saved);
  const lists = {};
  if (kind === "portfolio") {
    const old = state.amberPort;
    lists.MAIN = { name: "Main", items: Array.isArray(old) ? old : Array.isArray(old?.holdings) ? old.holdings : [], revision: 0 };
  } else {
    const old = state.amberWatch;
    const legacy = Array.isArray(old) ? { MAIN: old } : old?.lists || { MAIN: DEFAULT_WATCH };
    for (const [id, items] of Object.entries(legacy)) {
      if (!Array.isArray(items)) continue;
      lists[id] = { name: id === "MAIN" ? "Main" : id, items: structuredClone(items), names: old?.names || {}, revision: 0 };
    }
    if (!Object.keys(lists).length) lists.MAIN = { name: "Main", items: [], names: {}, revision: 0 };
  }
  return { defaultId: own(lists, "MAIN") ? "MAIN" : Object.keys(lists)[0], lists };
}
export function selectList(kind, id, state) {
  const c = catalog(kind, state);
  const key = id ? (Object.keys(c.lists).find(key => key.toUpperCase() === String(id).toUpperCase()) || id) : c.defaultId;
  if (!own(c.lists, key)) throw bad("This list no longer exists. Choose another list.", 404);
  return { id: key, ...c.lists[key] };
}
function validItems(kind, items) {
  if (!Array.isArray(items) || items.length > (kind === "portfolio" ? 100 : 60)) throw bad(kind === "portfolio" ? "A portfolio holds up to 100 positions" : "A watchlist holds up to 60 securities");
  if (kind === "watchlist") {
    if (items.some(x => typeof x !== "string" || !x.trim() || x.length > 100)) throw bad("Invalid watchlist security");
    return [...new Set(items.map(x => x.trim().toUpperCase()))];
  }
  return items.map(h => {
    if (!h || typeof h.sec !== "string" || !h.sec.trim() || h.sec.length > 100 || !Number.isFinite(h.shares) || h.shares === 0 || !(h.cost == null || Number.isFinite(h.cost))) throw bad("Invalid portfolio position");
    return { sec: h.sec.trim().toUpperCase(), shares: h.shares, cost: h.cost ?? null };
  });
}
export function mutateList(kind, input) {
  const state = store.read("state", {}), c = catalog(kind, state);
  const { action, id, revision } = input;
  const current = own(c.lists, id) ? c.lists[id] : null;
  if (!["create", "copy", "rename", "delete", "items"].includes(action)) throw bad("Unknown list action");
  if (action !== "create") {
    if (!current) throw bad("This list no longer exists. Refresh and choose another list.", 404);
    if (revision !== current.revision) throw bad("This list changed in another panel. Refresh before saving again.", 409);
  }
  let selectedId = id;
  if (["create", "copy", "rename"].includes(action)) {
    const name = String(input.name || "").trim();
    if (!name || name.length > 60 || /[\x00-\x1f]/.test(name)) throw bad("Use a list name of 1–60 characters");
    if (Object.entries(c.lists).some(([k,v]) => (action !== "rename" || k !== id) && v.name.toLowerCase() === name.toLowerCase())) throw bad("A list with this name already exists");
    if (action === "rename") { current.name = name; current.revision++; }
    else {
      if (Object.keys(c.lists).length >= 50) throw bad("You can keep up to 50 lists of each kind");
      selectedId = randomUUID().toUpperCase();
      c.lists[selectedId] = { ...(action === "copy" ? structuredClone(current) : { items: [], names: {} }), name, revision: 0 };
    }
  } else if (action === "delete") {
    if (Object.keys(c.lists).length === 1) throw bad("Keep at least one list");
    delete c.lists[id];
    if (c.defaultId === id) c.defaultId = Object.keys(c.lists)[0];
    selectedId = c.defaultId;
  } else {
    current.items = validItems(kind, input.items);
    if (kind === "watchlist" && input.names && typeof input.names === "object" && !Array.isArray(input.names)) current.names = { ...current.names, ...input.names };
    current.revision++;
  }
  // First write retains an automatic migration snapshot. Existing unrelated state is kept.
  if (!state.amberNamedListsBackup) {
    store.write("state-before-named-lists", state);
    state.amberNamedListsBackup = true;
  }
  state[KEY[kind]] = c;
  // Keep old integrations working with the default portfolio and all watchlists.
  if (kind === "portfolio") state.amberPort = c.lists[c.defaultId].items;
  else state.amberWatch = { lists: Object.fromEntries(Object.entries(c.lists).map(([id,l]) => [id, l.items])), names: Object.assign({}, ...Object.values(c.lists).map(l => l.names || {})) };
  store.write("state", state);
  return { ...c, selectedId };
}
