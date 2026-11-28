const routes = [];
let cleanups = [];
let token = 0;
const bar = () => document.getElementById("progress");

export const route = (re, handler) => routes.push({ re, handler });
export const onLeave = (fn) => cleanups.push(fn);
export const setTitle = (t) => { document.title = t ? `${t} · CollabCanvas` : "CollabCanvas — project boards for makers"; };

export async function navigate(to, { replace = false } = {}) {
  if (to === location.pathname + location.search && !replace) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  history[replace ? "replaceState" : "pushState"]({}, "", to);
  await render();
}

export async function render() {
  const my = ++token;
  for (const fn of cleanups.splice(0)) { try { fn(); } catch {} }
  document.body.classList.remove("board-page", "chat-page", "admin-page", "bare-page", "console-home");
  const p = bar(); p.className = "on";
  const url = new URL(location.href);
  let node;
  for (const r of routes) {
    const m = url.pathname.match(r.re);
    if (!m) continue;
    try { // pageClass() lets a view mark <body> (e.g. "board-page") but only while this is still the latest navigation,
    // so a slow page that finishes loading late can't leave its layout class stuck on the next page.
    node = await r.handler({ params: m.slice(1).map((x) => (x === undefined ? x : decodeURIComponent(x))), query: url.searchParams, pageClass: (c) => { if (my === token) document.body.classList.add(c); } }); }
    catch (e) { console.error(e); node = null; }
    break;
  }
  if (my !== token) return;
  const main = document.getElementById("main");
  main.replaceChildren(...(node ? [node] : []));
  if (!history.state?.keepScroll) window.scrollTo(0, 0);
  p.className = "done"; setTimeout(() => { if (my === token) p.className = ""; }, 700);
  window.dispatchEvent(new Event("cc:route"));
}

document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest?.("a[href]");
  if (!a || a.target || a.hasAttribute("download") || a.dataset.external) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || /^\/(auth|api|uploads)\//.test(u.pathname)) return;
  e.preventDefault();
  navigate(u.pathname + u.search);
});
window.addEventListener("popstate", () => render());
