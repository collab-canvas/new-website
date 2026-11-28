export const state = { me: null, config: {}, tags: null };

export async function api(path, { method = "GET", body, raw, type, headers: extraHeaders = {} } = {}) {
  const headers = { "X-Requested-With": "cc", ...extraHeaders };
  let payload;
  if (raw) { headers["Content-Type"] = type || raw.type; payload = raw; }
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  let res;
  try { res = await fetch(`/api${path}`, { method, headers, body: payload, credentials: "same-origin" }); }
  catch { throw new Error("Can't reach the server. Check your connection."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || "Something went wrong."); e.status = res.status; e.code = data.code; throw e; }
  return data;
}

export async function loadMe() {
  const d = await api("/me");
  state.me = d.user; state.config = d.config || {};
  return state.me;
}
export async function loadTags() {
  if (!state.tags) {
    const d = await api("/tags");
    d.all = d.all || d.groups.flatMap((g) => g.tags);
    state.tags = d;
  }
  return state.tags;
}
export const POPULAR = ["Needs Feedback", "Engineering", "Robotics", "Minecraft", "Programming", "Design", "Electronics", "3D Printing", "Game Dev", "Illustration", "Science", "Woodworking", "AI & ML", "Music", "Architecture", "Beginner Friendly"];

/** Early access: true for members with the Discord Tester role (and admins). Use it to show unreleased features; the server must ALSO guard the endpoints (requireEarlyAccess). */
export const hasEarlyAccess = () => !!(state.me?.isTester || state.me?.isAdmin);
