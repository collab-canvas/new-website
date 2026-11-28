// Runs before first paint (loaded in <head>) so there's no flash of the wrong theme.
// Preferences live in localStorage ("cc-prefs") and, for signed-in people, are also saved to their account (see prefs.js).
(function () {
  var ACCENTS = { brand: "#A33449", emerald: "#2fb385", violet: "#7c6af0", ocean: "#2f8fe0", sunset: "#f0743c", rose: "#e5487f", amber: "#e0a21c", graphite: "#56606b", teal: "#1fb5c4" };
  var DEFAULTS = { v: 2, zoom: false, mode: "system", accent: "brand", density: "comfortable", font: "default", radius: "default", motion: "system", chat: { time: "auto", avatars: true, compact: false, hideMembers: false } };
  var root = document.documentElement;
  var mq = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : { matches: false };

  function rgb(h) { h = h.replace("#", ""); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function hex(c) { return "#" + c.map(function (v) { return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"); }).join(""); }
  function mix(a, b, t) { var x = rgb(a), y = rgb(b); return hex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]); }
  function lum(h) { var c = rgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }

  function merge(p) {
    p = p && typeof p === "object" ? p : {};
    var out = {}; for (var k in DEFAULTS) out[k] = p[k] !== undefined ? p[k] : DEFAULTS[k];
    out.chat = Object.assign({}, DEFAULTS.chat, p.chat || {});
    return out;
  }
  function load() {
    try {
      var raw = localStorage.getItem("cc-prefs");
      if (raw) { var q = JSON.parse(raw); if (!q.v) { if (q.accent === "emerald") q.accent = "brand"; q.v = 2; } return merge(q); }
      var old = localStorage.getItem("cc-theme"); // pre-themes versions stored just light/dark
      if (old === "dark" || old === "light") return merge({ mode: old });
    } catch (e) {}
    return merge({});
  }

  function apply(p) {
    p = merge(p);
    var dark = p.mode === "dark" || p.mode === "midnight" || (p.mode === "system" && mq.matches);
    var mode = p.mode === "system" ? (dark ? "dark" : "light") : p.mode;
    root.dataset.theme = dark ? "dark" : "light";
    root.dataset.mode = mode;
    root.dataset.density = p.density;
    root.dataset.motion = p.motion;
    root.dataset.font = p.font;
    root.dataset.radius = p.radius;
    root.dataset.zoom = p.zoom ? "on" : "off";
    var vp = document.querySelector('meta[name="viewport"]');
    if (vp) vp.setAttribute("content", "width=device-width, initial-scale=1, viewport-fit=cover" + (p.zoom ? "" : ", maximum-scale=1, user-scalable=no"));
    root.style.setProperty("--fs", p.font === "small" ? "0.92" : p.font === "large" ? "1.12" : "1");
    var r = p.radius === "sharp" ? [6, 10] : p.radius === "round" ? [20, 30] : [14, 22];
    root.style.setProperty("--r", r[0] + "px"); root.style.setProperty("--r-lg", r[1] + "px");

    var base = ACCENTS[p.accent] || (/^#[0-9a-f]{6}$/i.test(p.accent) ? p.accent : ACCENTS.brand);
    var names = ["--accent", "--accent-2", "--accent-soft", "--accent-ink", "--on-accent"];
    if (p.accent === "brand") { names.forEach(function (n) { root.style.removeProperty(n); }); }
    else {
      var surf = mode === "midnight" ? "#0a0a0c" : dark ? "#121920" : mode === "sepia" ? "#fbf6ec" : "#ffffff";
      var acc = dark ? mix(base, "#ffffff", 0.14) : base;
      root.style.setProperty("--accent", acc);
      root.style.setProperty("--accent-2", dark ? mix(acc, "#ffffff", 0.15) : mix(acc, "#000000", 0.1));
      root.style.setProperty("--accent-soft", mix(surf, acc, dark ? 0.2 : 0.14));
      root.style.setProperty("--accent-ink", dark ? mix(acc, "#ffffff", 0.7) : mix(acc, "#000000", 0.55));
      root.style.setProperty("--on-accent", lum(acc) > 0.38 ? "#101820" : "#ffffff");
    }
    var meta = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < meta.length; i++) meta[i].removeAttribute("media");
    if (meta[0]) meta[0].setAttribute("content", mode === "midnight" ? "#000000" : dark ? "#0b1015" : mode === "sepia" ? "#f6efe2" : "#fbfbfa");
    for (var j = 1; j < meta.length; j++) meta[j].remove();
  }

  document.addEventListener("gesturestart", function (e) { if (root.dataset.zoom !== "on") e.preventDefault(); }, { passive: false });
  window.ccTheme = { ACCENTS: ACCENTS, DEFAULTS: DEFAULTS, merge: merge, load: load, apply: apply };
  apply(load());
  if (mq.addEventListener) mq.addEventListener("change", function () { var p = load(); if (p.mode === "system") apply(p); });
})();
