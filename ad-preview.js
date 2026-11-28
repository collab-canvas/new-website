// Live ad preview, shared by the Store form and the admin "post an ad" form.
// Shows the ad exactly as it will look in the three places it appears: the sidebar, the Store list and (for Double ads) Discord.
import { h } from "./ui.js";

// Same hosts the server accepts for banners (payments.js BANNER_HOSTS).
const HOSTS = [/^cdn\.discordapp\.com$/, /^media\.discordapp\.net$/, /^i\.imgur\.com$/, /^(?:[\w-]+\.)?image2url\.com$/];
export const bannerAllowed = (u) => { try { const x = new URL(u); return x.protocol === "https:" && HOSTS.some((re) => re.test(x.hostname)); } catch { return false; } };

export function adPreview({ handle = "you" } = {}) {
  const mkImg = () => h("img", { alt: "", referrerpolicy: "no-referrer", hidden: true, decoding: "async" });
  const imgs = [mkImg(), mkImg(), mkImg()];
  const note = h("small", { class: "ad-prev-note", role: "status" });
  const sTitle = h("b"), sDesc = h("span"), sBy = h("small");
  const lTitle = h("b"), lDesc = h("p"), lMeta = h("small", { class: "muted" });
  const dTitle = h("div", { class: "ad-prev-dtitle" }), dDesc = h("div", { class: "ad-prev-ddesc" }), dFoot = h("div", { class: "ad-prev-dfoot" }), dLink = h("div", { class: "ad-prev-dlink" });
  const discord = h("div", { class: "ad-prev-block", hidden: true },
    h("div", { class: "ad-prev-label" }, "Discord ad channel (Double ad)"),
    h("div", { class: "ad-prev-discord" }, h("div", { class: "ad-prev-dbot" }, h("b", null, "CollabCanvas Ads"), h("span", null, "APP")), dLink, h("div", { class: "ad-prev-embed" }, dTitle, dDesc, imgs[2], dFoot)));
  const el = h("div", { class: "ad-prev" },
    h("div", { class: "ad-prev-head" }, h("span", { class: "ad-prev-live" }), "Live preview"),
    h("div", { class: "ad-prev-block" }, h("div", { class: "ad-prev-label" }, "Sidebar"), h("div", { class: "cc-ad-card ad-prev-side" }, imgs[0], sTitle, sDesc, sBy)),
    h("div", { class: "ad-prev-block" }, h("div", { class: "ad-prev-label" }, "Store list"),
      h("article", { class: "store-ad" }, imgs[1], lTitle, lDesc, h("div", { class: "row" }, h("span", { class: "btn sm primary" }, "Join server"), lMeta))),
    discord, note);

  let last = null;
  const setBanner = (url) => {
    if (url === last) return;
    last = url; note.textContent = "";
    for (const i of imgs) { i.hidden = true; i.removeAttribute("src"); }
    if (!url) return;
    if (!bannerAllowed(url)) { note.textContent = "Banner links must be direct image links from Discord, Imgur or image2url."; return; }
    for (const i of imgs) i.src = url;
  };
  for (const i of imgs) {
    i.addEventListener("load", () => { if (i.getAttribute("src") === last) i.hidden = false; });
    i.addEventListener("error", () => { if (i.getAttribute("src") === last) { i.hidden = true; note.textContent = "That banner couldn't be loaded — check it is a direct link to an image."; } });
  }

  /** v: { title, description, bannerUrl, inviteUrl, double, days, handle, name } */
  function update(v = {}) {
    const title = String(v.title || "").trim() || "Your server name";
    const desc = String(v.description || "").trim() || "A description of your community.";
    const by = String(v.handle || handle).replace(/^@+/, "");
    sTitle.textContent = title; sDesc.textContent = desc.slice(0, 120); sBy.textContent = `by @${by}`;
    lTitle.textContent = title; lDesc.textContent = desc.slice(0, 280);
    lMeta.textContent = `by @${by} · ${v.days ? `runs ${v.days} day${Number(v.days) === 1 ? "" : "s"}` : "runs for the length you choose"}`;
    discord.hidden = !v.double;
    dLink.textContent = String(v.inviteUrl || "").trim() || "https://discord.gg/yourcode";
    dTitle.textContent = title; dDesc.textContent = desc.slice(0, 400) + (desc.length > 400 ? "…" : "");
    dFoot.textContent = `Posted by ${v.name || by}`;
    setBanner(String(v.bannerUrl || "").trim());
  }
  update();
  return { el, update };
}
