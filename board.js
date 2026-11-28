import { h, icon, avatar, toast, timeAgo, compact, plural, clear } from "./ui.js";
import { api, state } from "./api.js";
import { navigate, onLeave, setTitle, render } from "./router.js";
import { requireLogin, boardModal, reportModal, confirmModal } from "./components.js";
import { createEditor } from "./editor.js";
import { notFoundView } from "./views.js";
import { exportBoard, copyLink, trackViewed, forgetBoard } from "./features.js";
import { blockUser } from "./chat-ui.js";

export async function boardView({ params: [id], pageClass }) {
  let board;
  try { ({ board } = await api(`/boards/${id}`)); } catch (e) { if (e?.status === 404) forgetBoard(id); return notFoundView(); }
  setTitle(board.title); trackViewed(board);
  (pageClass || ((c) => document.body.classList.add(c)))("board-page");
  let tab = "feedback", comments = [], dirty = false, saving = false, timer = null, saveFailed = false;


  async function acceptUploadTerms() {
    return await new Promise((resolve) => {
      const check=h("input",{type:"checkbox"});
      const modal=h("div",{class:"scrim"},h("div",{class:"modal"},h("h2",null,"Before your first canvas upload"),h("p",null,"Please read the Terms of Service and Privacy Policy before uploading an image to a canvas."),h("p",null,h("a",{href:"/terms",target:"_blank",rel:"noopener"},"Terms of Service")," · ",h("a",{href:"/privacy",target:"_blank",rel:"noopener"},"Privacy Policy")),h("label",{class:"field",style:{display:"flex",gap:"10px",alignItems:"center"}},check,h("span",null,"I have read and agree to both documents.")),h("div",{class:"actions"},h("button",{class:"btn",onclick:()=>{modal.remove();resolve(false);}},"Cancel"),h("button",{class:"btn primary",onclick:()=>{const ok=check.checked;modal.remove();resolve(ok);}},"Continue"))));
      document.body.append(modal);
    });
  }
  async function withUploadConsent(operation) {
    try { return await operation(false); }
    catch (e) {
      if (e.code !== "consent_required") throw e;
      if (!await acceptUploadTerms()) throw new Error("Upload cancelled. You must accept the Terms and Privacy Policy before uploading.");
      return await operation(true);
    }
  }

  const status = h("span", { class: "savestate" }, h("i"), "Saved");
  const setStatus = (t, busy) => { status.className = `savestate${busy ? " busy" : ""}`; status.replaceChildren(h("i"), t); };

  async function save() {
    if (saving || !dirty) return;
    saving = true; dirty = false; setStatus("Saving…", true);
    try { await api(`/boards/${board.id}/canvas`, { method: "PUT", body: { elements: editor.getElements() } }); saveFailed = false; setStatus(dirty ? "Unsaved changes" : "Saved"); }
    catch (e) {
      dirty = true; saveFailed = true; clearTimeout(timer);
      if (e.code === "not_publishable") { setStatus("Not saved — remove the flagged text", true); toast(e.message, true); }   // no retry loop: it needs an edit first
      else { setStatus("Couldn't save — retrying", true); toast(e.message, true); timer = setTimeout(save, 5000); }
    }
    finally { saving = false; if (dirty && !saveFailed) schedule(); }
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(save, 2500); };

  const shell = h("div", { class: "canvas-shell" });
  const editor = createEditor(shell, {
    elements: board.canvas, canEdit: board.canEdit,
    onChange: () => { dirty = true; setStatus("Unsaved changes", true); schedule(); },
    upload: async (file) => withUploadConsent((accepted) => api(`/boards/${board.id}/upload`, { method: "POST", raw: file, headers: accepted ? { "X-CollabCanvas-Terms-Accepted": "true" } : {} })),
    importUrl: async (url) => withUploadConsent((accepted) => api(`/boards/${board.id}/import-image`, { method: "POST", body: { url, termsAccepted: accepted } })),
  });
  const beforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
  window.addEventListener("beforeunload", beforeUnload);
  onLeave(() => { window.removeEventListener("beforeunload", beforeUnload); editor.flush(); clearTimeout(timer); if (dirty) { dirty = true; saving = false; save(); } setTimeout(() => editor.destroy(), 50); clearInterval(poll); });

  // ---- header actions ----
  const fbtn = h("button", { class: "btn" });
  const drawFollow = () => { fbtn.className = `btn${board.following ? " following" : ""}`; fbtn.replaceChildren(icon("heart"), board.following ? "Following" : "Follow", h("span", { class: "muted", style: { marginLeft: "2px" } }, compact(board.followers))); };
  fbtn.onclick = async () => {
    if (!requireLogin("Sign in to follow boards and find them quickly later.")) return;
    const on = !board.following; fbtn.disabled = true;
    try { const r = await api(`/boards/${board.id}/follow`, { method: on ? "POST" : "DELETE" }); board.following = on; board.followers = r.followers; toast(on ? "Following — find it in your Following tab" : "Unfollowed"); drawFollow(); renderSide(); }
    catch (e) { toast(e.message, true); } finally { fbtn.disabled = false; }
  };
  drawFollow();
  const share = h("button", { class: "icon-btn", "aria-label": "Share", title: "Share", onclick: async () => {
    const url = `${location.origin}/b/${board.id}`;
    if (navigator.share) { try { await navigator.share({ title: board.title, url }); return; } catch {} }
    try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch { toast(url); }
  } }, icon("share"));

  const moreMenu = h("div", { class: "menu", hidden: true });
  const closeMenu = (e) => { if (!moreBtnWrap.contains(e.target)) { moreMenu.hidden = true; document.removeEventListener("click", closeMenu); } };
  const items = [
    h("button", { onclick: () => { moreMenu.hidden = true; copyLink(board.id); } }, icon("link"), "Copy link"),
    h("button", { onclick: () => { moreMenu.hidden = true; exportBoard(board, "png"); } }, icon("download"), "Download as PNG"),
    h("button", { onclick: () => { moreMenu.hidden = true; exportBoard(board, "svg"); } }, icon("download"), "Download as SVG"),
  ];
  if (state.me?.id === board.owner.id) items.push(h("button", { onclick: async () => {
    moreMenu.hidden = true;
    const handle = h("input", { class: "input", placeholder: "Invite by @handle" });
    const role = h("select", { class: "input" }, h("option", { value: "coowner" }, "Co-owner · full management"), h("option", { value: "manager" }, "Manager · edit canvas"), h("option", { value: "moderator" }, "Moderator · private access"));
    const rows = h("div", { class: "section" });
    const overlay = h("div", { class: "scrim" });
    async function refresh(){ try { const d=await api(`/boards/${board.id}/access`); rows.replaceChildren(...d.collaborators.map(c=>h("div",{class:"tester-row"},h("span",null,`@${c.handle} · ${c.role}`),h("button",{class:"btn sm",onclick:async()=>{await api(`/boards/${board.id}/access/${encodeURIComponent(c.handle)}`,{method:"DELETE"});refresh();}},"Remove")))); } catch(e){toast(e.message,true);} }
    const add=h("button",{class:"btn primary",onclick:async()=>{try{await api(`/boards/${board.id}/access`,{method:"POST",body:{handle:handle.value,role:role.value}});handle.value="";refresh();toast("Collaborator added");}catch(e){toast(e.message,true);}}},"Invite");
    overlay.append(h("div",{class:"modal"},h("h2",null,"Manage collaborators"),h("p",{class:"muted small"},"Invite people by their CollabCanvas handle and choose their access level."),handle,role,add,h("h3",null,"Current collaborators"),rows,h("button",{class:"btn",onclick:()=>overlay.remove()},"Close"))); document.body.append(overlay); await refresh();
  } }, icon("users"), "Manage collaborators"));
  if (board.canEdit) {
    items.push(h("button", { onclick: () => { moreMenu.hidden = true; boardModal(board, () => render()); } }, icon("sliders"), "Edit details"));
    if (state.me?.isAdmin || state.me?.id === board.owner.id) items.push(h("button", { onclick: () => { moreMenu.hidden = true; confirmModal("Delete this board?", "The canvas, images and comments will be permanently removed.", async () => { try { await api(`/boards/${board.id}`, { method: "DELETE" }); forgetBoard(board.id); dirty = false; toast("Board deleted"); navigate("/explore"); } catch (e) { toast(e.message, true); } }, "Delete board"); } }, icon("trash"), "Delete board"));
  } else items.push(h("button", { onclick: () => { moreMenu.hidden = true; reportModal("board", board.id); } }, icon("flag"), "Report board"));
  moreMenu.append(...items);
  const moreBtn = h("button", { class: "icon-btn", "aria-label": "More", onclick: (e) => { e.stopPropagation(); moreMenu.hidden = !moreMenu.hidden; if (!moreMenu.hidden) setTimeout(() => document.addEventListener("click", closeMenu), 0); } }, icon("sliders"));
  const moreBtnWrap = h("div", { class: "rel" }, moreBtn, moreMenu);

  const ui = { root: null };
  const toggle = h("button", { class: "icon-btn", "aria-label": "Toggle panel", title: "Feedback & details", onclick: () => ui.root.classList.toggle("closed") }, icon("panel"));

  const top = h("div", { class: "bp-top" },
    h("a", { class: "icon-btn", href: "/explore", "aria-label": "Back" }, icon("left")),
    h("h1", { title: board.title }, board.title),
    board.visibility !== "public" ? h("span", { class: "pill" }, icon(board.visibility === "private" ? "lock" : "link"), board.visibility === "private" ? "Private" : "Unlisted") : null,
    h("span", { class: "sp" }),
    board.canEdit ? status : h("span", { class: "pill" }, icon("eye"), "View only"),
    fbtn, share, moreBtnWrap, toggle);

  // ---- side panel ----
  const side = h("aside", { class: "bp-side" });
  const body = h("div", { class: "side-body" });
  const composerHost = h("div");
  const tabs = h("div", { class: "side-tabs" });
  function renderSide() {
    clear(tabs);
    tabs.append(h("button", { class: tab === "feedback" ? "on" : "", onclick: () => { tab = "feedback"; renderSide(); } }, `Feedback · ${comments.length}`), h("button", { class: tab === "about" ? "on" : "", onclick: () => { tab = "about"; renderSide(); } }, "About"));
    clear(body); clear(composerHost);
    if (tab === "about") return renderAbout();
    if (board.lookingFor) body.append(h("div", { class: "ask" }, h("small", null, "The creator is looking for"), board.lookingFor));
    if (!comments.length) body.append(h("div", { class: "empty", style: { padding: "36px 16px" } }, h("h3", { style: { fontSize: "17px" } }, "No feedback yet"), h("p", { class: "small" }, board.canEdit ? "Share the link to get thoughts on your board." : "Be the first to help — a specific, kind suggestion goes a long way.")));
    for (const c of comments.filter((x) => !state.me?.blocked?.some((b) => b.id === x.user.id))) {
      body.append(h("div", { class: "cm" }, h("a", { href: `/u/${c.user.handle}` }, avatar(c.user)), h("div", { class: "bubble" },
        h("div", { class: "hd" }, h("b", null, c.user.name), c.user.founder ? h("span", { class: "pill violet", style: { height: "17px", padding: "0 6px", fontSize: "10px" } }, "FOUNDER") : null, c.source === "discord" ? h("span", { class: "pill violet", style: { height: "17px", padding: "0 6px", fontSize: "10px" } }, "Discord") : null, h("span", null, timeAgo(c.createdAt)),
          state.me && state.me.id !== c.user.id ? h("button", { class: "x", "aria-label": "Report or block", title: "Report or block this person", onclick: () => commentMenu(c) }, icon("flag")) : null,
          state.me && (state.me.id === c.user.id || board.canModerate) ? h("button", { class: "x", "aria-label": "Delete comment", onclick: async () => { try { await api(`/comments/${c.id}`, { method: "DELETE" }); comments = comments.filter((x) => x.id !== c.id); renderSide(); } catch (e) { toast(e.message, true); } } }, icon("x")) : null),
        h("div", { class: "tx" }, c.body))));
    }
    const ta = h("textarea", { class: "input", maxlength: "1500", placeholder: state.me ? "Give feedback or ask a question…" : "Sign in to leave feedback" });
    const send = h("button", { class: "btn primary sm" }, "Post");
    send.onclick = async () => {
      if (!requireLogin("Sign in to leave feedback.")) return;
      if (!ta.value.trim()) return;
      send.disabled = true;
      try { ({ comments } = await api(`/boards/${board.id}/comments`, { method: "POST", body: { body: ta.value } })); renderSide(); body.scrollTop = body.scrollHeight; }
      catch (e) { toast(e.message, true); send.disabled = false; }
    };
    ta.addEventListener("focus", () => { if (!state.me) { ta.blur(); requireLogin("Sign in to leave feedback."); } });
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send.click(); });
    composerHost.append(h("div", { class: "composer" }, ta, h("div", { class: "row" }, h("span", { class: "small muted" }, "Ctrl + Enter to post"), send)));
  }
  function commentMenu(c) {
    import("./ui.js").then(({ modal }) => modal((box, close) => box.append(h("h2", null, `@${c.user.handle}`), h("p", { class: "sub" }, "Report this comment to our team, or block this person so you no longer see their comments or messages."),
      h("div", { class: "actions", style: { justifyContent: "flex-start", flexWrap: "wrap" } },
        h("button", { class: "btn", onclick: () => { close(); reportModal("comment", String(c.id)); } }, icon("flag"), "Report comment"),
        h("button", { class: "btn", onclick: () => { close(); reportModal("user", c.user.handle); } }, icon("flag"), "Report user"),
        c.user.staff ? null : h("button", { class: "btn danger", onclick: async () => { close(); try { await blockUser(c.user, true); toast(`Blocked @${c.user.handle}`); renderSide(); } catch (e) { toast(e.message, true); } } }, "Block user"),
        h("button", { class: "btn", onclick: () => close() }, "Close")))));
  }
  function renderAbout() {
    const o = board.owner;
    body.append(
      board.description ? h("p", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, board.description) : h("p", { class: "muted" }, "No description yet."),
      h("div", { class: "tagpick", style: { marginTop: "14px", display: "flex", flexWrap: "wrap", gap: "6px" } }, board.tags.map((t) => h("a", { class: "chip", style: { height: "28px", fontSize: "12.5px" }, href: `/explore?tag=${encodeURIComponent(t)}` }, t))),
      h("div", { class: "owner-row" }, avatar(o), h("div", { style: { flex: 1, minWidth: 0 } }, h("a", { href: `/u/${o.handle}` }, h("b", null, o.name)), h("div", { class: "muted small" }, `@${o.handle}`)),
        o.supportUrl ? h("a", { class: "btn accent sm", href: o.supportUrl, target: "_blank", rel: "noopener noreferrer nofollow ugc", "data-external": "1" }, icon("heart"), "Support") : null),
      h("div", { class: "stat-row" }, h("span", null, h("b", null, board.followers), " followers"), h("span", null, h("b", null, board.views), " views"), h("span", null, "Updated ", timeAgo(board.updatedAt))),
      h("p", { class: "small muted", style: { marginTop: "6px" } }, "Tip: follow this board from Discord with the CollabCanvas bot."),
      !board.canEdit ? h("button", { class: "btn ghost sm", style: { marginTop: "10px" }, onclick: () => reportModal("board", board.id) }, icon("flag"), "Report") : null);
  }
  side.append(tabs, body, composerHost);

  const root = h("div", { class: `bp${window.innerWidth <= 900 ? " closed" : ""}` }, h("div", { class: "bp-main" }, top, shell), side);
  ui.root = root;
  try { ({ comments } = await api(`/boards/${board.id}/comments`)); } catch {}
  renderSide();
  const poll = setInterval(async () => {
    if (document.hidden || tab !== "feedback" || document.activeElement?.tagName === "TEXTAREA") return;
    try { const r = await api(`/boards/${board.id}/comments`); if (r.comments.length !== comments.length) { comments = r.comments; renderSide(); } } catch {}
  }, 30000);
  return h("div", { class: "view" }, root);
}
