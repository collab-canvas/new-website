import { h, icon, avatar, toast, timeAgo, debounce } from "./ui.js";
import { api } from "./api.js";

const actionLabels = {
  mute: "Mute",
  unmute: "Unmute",
  kick: "Kick",
  ban: "Ban",
  unban: "Unban",
};

export function moderationPanel({ admin = false } = {}) {
  const root = h("section", { class: "mod-panel" });
  const notice = h("div", { class: "mod-webhook-status", role: "status" }, "Loading moderation status…");
  const search = h("input", { class: "input", type: "search", placeholder: "Find a user by name or handle", autocomplete: "off", "aria-label": "Find a moderation target" });
  const candidates = h("div", { class: "mod-user-list" }, h("p", { class: "mod-muted" }, "Search for a user to select a target or witness."));
  const selected = h("div", { class: "mod-selected" }, "No target selected.");
  const action = h("select", { class: "input", "aria-label": "Moderation action" },
    h("option", { value: "mute" }, "Mute"),
    h("option", { value: "unmute" }, "Unmute"),
    h("option", { value: "kick" }, "Kick"),
    admin ? h("option", { value: "ban" }, "Ban") : null,
    admin ? h("option", { value: "unban" }, "Unban") : null);
  const durationInput = h("input", { class: "input", type: "number", min: "1", max: "10080", value: "60", inputmode: "numeric", "aria-label": "Mute duration in minutes" });
  const duration = h("label", { class: "mod-field" }, h("span", null, "Mute duration in minutes"), durationInput);
  const reason = h("textarea", { class: "input", rows: 3, maxlength: "500", placeholder: "Record the reason for this action", "aria-label": "Moderation reason" });
  const witnessCount = h("span", { class: "mod-witness-count" }, "0 / 5 witnesses");
  const submit = h("button", { class: "btn primary", type: "button", onclick: submitAction }, icon("shield"), "Save moderation action");
  const logFilter = h("input", { class: "input", type: "search", placeholder: "Filter logs by handle", "aria-label": "Filter moderation logs" });
  const logs = h("div", { class: "mod-log-list" }, h("p", { class: "mod-muted" }, "Loading audit records…"));
  const loadLogsButton = h("button", { class: "btn sm", type: "button", onclick: () => loadLogs(logFilter.value) }, icon("search"), "Load logs");
  const witnesses = new Set();
  let selectedTarget = null;
  let busy = false;

  function renderSelected() {
    selected.replaceChildren(selectedTarget
      ? h("div", { class: "mod-selected-user" }, avatar(selectedTarget, "sm"), h("span", null, h("b", null, selectedTarget.name || selectedTarget.handle), h("small", null, `@${selectedTarget.handle}`)), h("button", { class: "btn ghost sm", type: "button", onclick: () => { selectedTarget = null; renderSelected(); } }, "Clear"))
      : h("span", { class: "mod-muted" }, "No target selected."));
  }

  function updateWitnessCount() {
    witnessCount.textContent = `${witnesses.size} / 5 witnesses`;
  }

  function drawUsers(users) {
    if (!users.length) {
      candidates.replaceChildren(h("p", { class: "mod-muted" }, "No matching users."));
      return;
    }
    candidates.replaceChildren(...users.map((user) => {
      const chosen = selectedTarget?.handle === user.handle;
      const checked = witnesses.has(user.handle);
      const select = h("button", {
        class: `mod-user-choice${chosen ? " selected" : ""}${user.protected ? " protected" : ""}`,
        type: "button",
        disabled: user.protected,
        title: user.protected ? "Staff and admin accounts are protected from staff moderation." : "Select as target",
        onclick: () => {
          if (user.protected) return;
          selectedTarget = user;
          if (witnesses.has(user.handle)) witnesses.delete(user.handle);
          updateWitnessCount();
          renderSelected();
          drawUsers(users);
        },
      },
        avatar(user, "sm"),
        h("span", { class: "mod-user-main" }, h("b", null, user.name || user.handle), h("small", null, `@${user.handle}`)),
        user.banned ? h("span", { class: "mod-user-state" }, "Banned") : user.mutedUntil > Date.now() ? h("span", { class: "mod-user-state" }, "Muted") : null,
        user.protected ? h("span", { class: "mod-user-state" }, "Staff") : null);
      const checkbox = h("input", {
        type: "checkbox",
        checked,
        disabled: user.protected || chosen || (!checked && witnesses.size >= 5),
        "aria-label": `Select ${user.name || user.handle} as a witness`,
        onchange: (event) => {
          if (event.currentTarget.checked) witnesses.add(user.handle);
          else witnesses.delete(user.handle);
          updateWitnessCount();
          drawUsers(users);
        },
      });
      return h("div", { class: "mod-user-row" }, select, h("label", { class: "mod-witness-choice" }, checkbox, "Witness"));
    }));
  }

  async function loadUsers() {
    try {
      const data = await api(`/staff/moderation/users?q=${encodeURIComponent(search.value.trim())}`);
      drawUsers(data.users || []);
    } catch (error) {
      candidates.replaceChildren(h("p", { class: "mod-muted" }, error.message || "Could not load users."));
    }
  }

  async function loadLogs(filter = "") {
    logs.replaceChildren(h("p", { class: "mod-muted" }, "Loading audit records…"));
    try {
      const data = await api(`/staff/moderation/logs?limit=60&handle=${encodeURIComponent(filter.trim())}`);
      const hook = data.webhook || {};
      notice.classList.toggle("is-ready", !!hook.valid);
      notice.classList.toggle("is-warning", !hook.valid);
      notice.replaceChildren(
        h("span", { class: "mod-status-dot" }),
        h("span", null, hook.valid
          ? `Moderation webhook ready · ${hook.pending || 0} queued`
          : hook.configured
            ? `MOD-WEBHOOK is set but not a valid Discord webhook · ${hook.pending || 0} queued`
            : `No MOD-WEBHOOK configured · actions are saved in the audit log${hook.pending ? ` · ${hook.pending} queued` : ""}`),
      );
      if (!data.logs?.length) {
        logs.replaceChildren(h("p", { class: "mod-muted" }, "No moderation actions match this filter."));
        return;
      }
      logs.replaceChildren(...data.logs.map((entry) => {
        const target = entry.target ? (entry.targetType === "user" || entry.targetType === "message" || entry.targetType === "comment" ? `@${entry.target}` : entry.target) : entry.targetType;
        const witnessText = entry.witnesses?.length ? entry.witnesses.map((person) => `@${person.handle}`).join(", ") : "None";
        const webhookText = entry.webhook === "sent" ? "Webhook sent" : entry.webhook === "retrying" ? "Webhook retry queued" : "Webhook queued";
        return h("article", { class: "mod-log-entry" },
          h("div", { class: "mod-log-top" },
            h("strong", null, entry.action.replaceAll("_", " ")),
            h("time", { title: new Date(entry.createdAt).toLocaleString() }, timeAgo(entry.createdAt)),
            h("span", { class: `mod-log-webhook ${entry.webhook}` }, webhookText)),
          h("p", null, h("b", null, `@${entry.actor}`), " → ", target),
          h("p", { class: "mod-log-reason" }, entry.reason),
          h("div", { class: "mod-log-meta" },
            entry.durationMinutes ? h("span", null, `${entry.durationMinutes} minute(s)`) : null,
            entry.targetRef ? h("span", null, `${entry.targetType} ${entry.targetRef}`) : null,
            h("span", null, `Witnesses: ${witnessText}`)));
      }));
    } catch (error) {
      notice.classList.add("is-warning");
      notice.textContent = error.message || "Could not load moderation status.";
      logs.replaceChildren(h("p", { class: "mod-muted" }, "Could not load moderation audit records."));
    }
  }

  async function submitAction() {
    if (busy) return;
    if (!selectedTarget) return toast("Select a target user first.", true);
    if (reason.value.trim().length < 3) return toast("Add a reason of at least three characters.", true);
    const kind = action.value;
    if (["kick", "ban", "unban"].includes(kind)) {
      const consequence = kind === "kick"
        ? `Kick @${selectedTarget.handle}? Their current sessions will end, but they can sign in again.`
        : kind === "ban"
          ? `Ban @${selectedTarget.handle}? They will be signed out and blocked from signing in.`
          : `Unban @${selectedTarget.handle}? They will be allowed to sign in again.`;
      if (!window.confirm(consequence)) return;
    }
    busy = true;
    submit.disabled = true;
    try {
      await api("/staff/moderation/actions", {
        method: "POST",
        body: {
          action: kind,
          handle: selectedTarget.handle,
          reason: reason.value.trim(),
          minutes: durationInput.value,
          witnesses: [...witnesses],
        },
      });
      toast(`${actionLabels[kind]} recorded for @${selectedTarget.handle}.`);
      witnesses.clear();
      reason.value = "";
      updateWitnessCount();
      search.value = selectedTarget.handle;
      logFilter.value = selectedTarget.handle;
      await Promise.all([loadUsers(), loadLogs(selectedTarget.handle)]);
    } catch (error) {
      toast(error.message || "Could not save this moderation action.", true);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  }

  action.addEventListener("change", () => { duration.hidden = action.value !== "mute"; });
  search.addEventListener("input", debounce(loadUsers, 220));
  logFilter.addEventListener("keydown", (event) => { if (event.key === "Enter") loadLogs(logFilter.value); });
  root.append(
    h("div", { class: "mod-panel-head" }, h("div", null, h("span", { class: "mod-eyebrow" }, "STAFF TOOLS"), h("h2", null, "Moderation & audit log")), notice),
    h("p", { class: "mod-intro" }, "Select a user, add witnesses, and record a reason. Mutes, kicks, bans, content removals, report resolutions, and staff role changes are saved to the audit log."),
    h("div", { class: "mod-layout" },
      h("section", { class: "mod-form" },
        h("h3", null, "Record an action"),
        h("label", { class: "mod-field" }, h("span", null, "Search users"), search),
        candidates,
        h("div", { class: "mod-selected-label" }, h("b", null, "Target"), selected),
        h("label", { class: "mod-field" }, h("span", null, "Action"), action),
        duration,
        h("label", { class: "mod-field" }, h("span", null, "Reason"), reason),
        h("div", { class: "mod-witness-heading" }, h("b", null, "Witnesses"), witnessCount),
        h("p", { class: "mod-muted" }, "Select up to five witnesses from the user results above."),
        submit),
      h("section", { class: "mod-logs" },
        h("div", { class: "mod-logs-head" }, h("div", null, h("h3", null, "Recent actions"), h("p", { class: "mod-muted" }, "Stored records remain available if the webhook is offline.")), h("div", { class: "mod-log-search" }, logFilter, loadLogsButton)),
        logs)));
  void loadUsers();
  void loadLogs();
  return root;
}
