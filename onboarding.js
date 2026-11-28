import { api, state } from "./api.js";
import { h, toast } from "./ui.js";
import { boardModal } from "./components.js";
import { mountIntroGrid } from "./intro-grid.js";

const PROVIDERS = [
  ["discord", "Discord"],
  ["roblox", "Roblox"],
  ["google", "Google"],
  ["github", "GitHub"],
];

export function onboardingModal() {
  if (!state.me || state.me.onboardingComplete !== false || document.querySelector(".cc-onboard-overlay")) return;

  let view = "intro";
  let guideStep = 0;
  let timer = 0;
  let closing = false;
  let grid = null;
  let leaving = false;
  const overlay = h("div", {
    class: "cc-onboard-overlay",
    role: "presentation",
    onclick: (event) => { if (event.target === overlay) event.preventDefault(); },
  });
  const panel = h("section", {
    class: "cc-onboard-panel is-cinematic",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "cc-onboard-title",
    tabindex: "-1",
  });
  overlay.append(panel);
  document.body.append(overlay);

  const closeButton = h("button", {
    class: "cc-onboard-close",
    type: "button",
    "aria-label": "Skip the welcome guide",
    onclick: () => { void finish(); },
  }, "×");

  function showIntro() {
    view = "intro";
    leaving = false;
    panel.className = "cc-onboard-panel is-cinematic";
    const introGridEl = h("div", { class: "cc-intro-grid", "aria-hidden": "true" });
    panel.replaceChildren(
      introGridEl,
      h("div", { class: "cc-intro-title" },
        h("div", { class: "cc-intro-brand" },
          h("img", { src: "/logo.svg", alt: "", decoding: "async" }),
          h("strong", { id: "cc-onboard-title" }, "Collab ", h("span", null, "Canvas"))),
        h("p", { class: "cc-intro-kicker" }, "Make room for your next idea"),
        h("p", { class: "cc-intro-tagline" }, "Sketch it. Share it. Build it together."),
        h("div", { class: "cc-intro-doodle" }, h("img", { src: "/mascot-doodle.png", alt: "Doodle, the CollabCanvas mascot", decoding: "async" }))),
      h("button", { class: "cc-onboard-skip", type: "button", onclick: showGuide }, "Skip intro · Start the guide"));
    grid?.destroy();
    grid = mountIntroGrid(introGridEl);
    window.setTimeout(() => panel.focus(), 0);
    timer = window.setTimeout(showGuide, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1000 : 7000);
  }

  function showGuide() {
    window.clearTimeout(timer);
    if (!overlay.isConnected || leaving) return;
    leaving = true;
    const go = () => {
      if (!overlay.isConnected) return;
      grid?.destroy();
      grid = null;
      view = "guide";
      panel.className = "cc-onboard-panel is-guide";
      drawGuide();
    };
    // Let the grid zoom and fade out before the guide card appears.
    if (view === "intro" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      panel.classList.add("is-leaving");
      window.setTimeout(go, 520);
    } else go();
  }

  function drawGuide() {
    if (!overlay.isConnected || view !== "guide") return;
    const isLogin = guideStep === 0;
    const linked = PROVIDERS.filter(([key]) => state.me?.[key]);
    const providerLabels = linked.length
      ? linked.map(([, label]) => h("span", { class: "cc-guide-provider" }, `${label} · connected`))
      : [h("span", { class: "cc-guide-provider" }, "Your account is ready")];

    const visual = h("div", { class: "cc-guide-visual" },
      h("div", { class: "cc-guide-brand" }, h("img", { src: "/logo.svg", alt: "" }), h("span", null, "CollabCanvas")),
      h("span", { class: "cc-guide-step" }, isLogin ? "01 / SIGN-IN GUIDE" : "02 / QUICK SETUP"),
      h("h2", { id: "cc-onboard-title" }, isLogin ? "Your account, your way." : "Turn a sketch into a shared idea."),
      h("div", { class: "cc-guide-mascot" }, h("img", { src: "/mascot-doodle.png", alt: "Doodle says hello", decoding: "async" })));

    const copy = isLogin
      ? h("div", { class: "cc-guide-copy" },
        h("p", { class: "cc-guide-eyebrow" }, "WELCOME TO THE CANVAS"),
        h("h3", null, `You're in, ${String(state.me?.name || "maker").trim().split(/\s+/)[0]}.`),
        h("p", null, "You can sign in with any account connected to your CollabCanvas profile. Add a backup sign-in whenever you like, so you’re never locked out if you switch providers."),
        h("div", { class: "cc-guide-providers", "aria-label": "Connected sign-in accounts" }, providerLabels),
        h("div", { class: "cc-guide-note" }, h("b", null, "Manage sign-ins:"), " open your account menu → Settings → Accounts to link another provider."),
        actions())
      : h("div", { class: "cc-guide-copy" },
        h("p", { class: "cc-guide-eyebrow" }, "YOUR FIRST THREE STEPS"),
        h("h3", null, "Set up your creative space."),
        h("p", null, "Create a board for your idea, give it a name and a short description, then use the canvas to sketch, collect references and invite people to share feedback."),
        h("div", { class: "cc-guide-note" },
          h("b", null, "1. Create"), " a board with the New board button. ",
          h("b", null, "2. Sketch"), " with shapes, notes and images. ",
          h("b", null, "3. Share"), " when you’re ready — choose who can see it in board settings."),
        actions());

    panel.replaceChildren(visual, copy, closeButton);
    panel.focus();
  }

  function actions() {
    const back = guideStep > 0
      ? h("button", { class: "btn", type: "button", onclick: () => { guideStep = 0; drawGuide(); } }, "Back")
      : null;
    const primary = guideStep === 0
      ? h("button", { class: "btn primary", type: "button", onclick: () => { guideStep = 1; drawGuide(); } }, "Show me the setup")
      : h("button", { class: "btn primary", type: "button", onclick: () => { void startBoard(); } }, "Create my first board");
    const later = h("button", { class: "btn", type: "button", onclick: () => { void finish(); } }, guideStep === 0 ? "Explore first" : "Go to my dashboard");
    return h("div", null,
      h("div", { class: "cc-guide-actions" }, back, primary, later),
      h("div", { class: "cc-guide-dots", "aria-label": `Step ${guideStep + 1} of 2` },
        h("i", { class: guideStep === 0 ? "on" : "" }),
        h("i", { class: guideStep === 1 ? "on" : "" })));
  }

  async function finish() {
    if (closing) return;
    closing = true;
    window.clearTimeout(timer);
    grid?.destroy();
    document.removeEventListener("keydown", onKeyDown);
    try {
      await api("/me/onboarding/complete", { method: "POST", body: {} });
      if (state.me) state.me.onboardingComplete = true;
    } catch (error) {
      toast(error.message || "Couldn’t save your welcome guide status.", true);
    }
    overlay.remove();
  }

  async function startBoard() {
    await finish();
    if (state.me) boardModal();
  }

  function onKeyDown(event) {
    if (event.key === "Escape" && overlay.isConnected) {
      event.preventDefault();
      void finish();
    }
  }
  document.addEventListener("keydown", onKeyDown);
  showIntro();
  return overlay;
}
