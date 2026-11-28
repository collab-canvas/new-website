// Appearance & behaviour preferences. Applied instantly, remembered in this browser, and synced to your account when signed in.
import { api, state } from "./api.js";
import { debounce } from "./ui.js";

const T = () => window.ccTheme;
export const MODES = [
  { id: "system", name: "System", desc: "Match your device" },
  { id: "light", name: "Light", desc: "Clean and bright" },
  { id: "dark", name: "Dark", desc: "Easy on the eyes" },
  { id: "midnight", name: "Midnight", desc: "True black, great for OLED" },
  { id: "sepia", name: "Sepia", desc: "Warm paper tones" },
];
export const ACCENT_NAMES = { brand: "CollabCanvas", emerald: "Emerald", violet: "Violet", ocean: "Ocean", sunset: "Sunset", rose: "Rose", amber: "Amber", graphite: "Graphite", teal: "Teal" };
export const BANNERS = {
  aurora: "linear-gradient(120deg,#2fb385,#7c6af0)", sunset: "linear-gradient(120deg,#f0743c,#e5487f)", ocean: "linear-gradient(120deg,#2f8fe0,#1fb5c4)",
  forest: "linear-gradient(120deg,#1f7a52,#8bc34a)", berry: "linear-gradient(120deg,#8e3fd1,#e5487f)", slate: "linear-gradient(120deg,#39434f,#6b7783)",
  gold: "linear-gradient(120deg,#e0a21c,#f0743c)", candy: "linear-gradient(120deg,#ff8fb1,#8fd3ff)",
};

let prefs = T().load();
export const getPrefs = () => prefs;
let unsynced = false; // a local change the account hasn't received yet
async function push() {
  if (!state.me || !unsynced) return;
  const sent = JSON.stringify(prefs);
  try { await api("/me/prefs", { method: "PUT", body: prefs }); if (JSON.stringify(prefs) === sent) unsynced = false; } catch { /* offline: local copy still applies and is retried later */ }
}
const sync = debounce(push, 700);
// Save straight away when the tab is hidden/closed so a quick theme change isn't lost.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") push(); });
window.addEventListener("pagehide", () => { push(); });

export function setPrefs(patch, { save = true } = {}) {
  prefs = T().merge({ ...prefs, ...patch, chat: { ...prefs.chat, ...(patch.chat || {}) } });
  T().apply(prefs);
  try { localStorage.setItem("cc-prefs", JSON.stringify(prefs)); } catch { /* private mode */ }
  window.dispatchEvent(new Event("cc:prefs"));
  if (save) { unsynced = true; sync(); }
}
/** Called after sign-in/load: the account's saved preferences win over this browser's. */
export function adoptAccountPrefs(serverPrefs) {
  if (unsynced) { push(); return; } // local changes not saved yet: keep them
  if (serverPrefs && Object.keys(serverPrefs).length) setPrefs(serverPrefs, { save: false });
  else if (state.me) { unsynced = true; sync(); }
}
export const isDark = () => document.documentElement.dataset.theme === "dark";
export function timeFmt(ts) {
  const t = prefs.chat.time;
  return new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: t === "auto" ? undefined : t === "12" });
}
