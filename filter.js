// Content filter used by chat, comments, bios, names and statuses.
//  - "block"  words: slurs / abuse / self-harm baiting → the whole text is rejected
//  - "mask"   words: ordinary swearing → replaced with ***
//  - links, e-mail addresses and phone numbers are removed from chat (keeps people safe, stops spam/scams)
// It sees through simple tricks (l33t, f.u.c.k, repeated letters, zero-width characters).
// Add your own words with the EXTRA_BLOCKED_WORDS / EXTRA_MASKED_WORDS env vars (comma-separated).
import { config } from "./config.js";

const BLOCK = [
  "nigger", "nigga", "faggot", "fag", "dyke", "tranny", "retard", "chink", "gook", "spic", "kike", "coon", "wetback", "paki",
  "kys", "kill yourself", "kill urself", "go die", "hang yourself", "rape you", "i will rape", "nazi scum", "heil hitler",
  "pedo", "pedophile", "paedo", "child porn", "cp links", "child sexual abuse",
];
const MASK = [
  "fuck", "fucker", "motherfucker", "shit", "bullshit", "bitch", "asshole", "arsehole", "dick", "dickhead", "cunt", "pussy", "cock",
  "bastard", "whore", "slut", "wanker", "twat", "bollocks", "piss", "prick", "douche", "jackass", "dumbass", "porn", "nude", "nudes",
  "ass", "arse", "tits", "boobs", "cum", "jizz", "blowjob", "handjob", "anal", "dildo", "sex", "sexual", "sexting", "horny",
  "naked", "genitals", "penis", "vagina", "masturbate", "orgasm", "hentai", "erotic", "pornography",
  "stfu", "wtf", "fck", "fuk", "sh1t",
];

const LEET = { a: "a@4", b: "b8", e: "e3", g: "g9q", i: "i1!|", l: "l1|", o: "o0", s: "s5$z", t: "t7+", u: "uv", c: "c(k", k: "kc" };
const escClass = (s) => s.replace(/[\]\\^-]/g, "\\$&");
const SEP = "[\\s._\\-*+,]{0,2}";
const SUFFIX = "(?:e?s|e?d|ers?|ing|in|y|ie|ies|head|hole|face)?";

function build(word, plain = false) {
  const spaced = word.replace(/\s+/g, "");
  const parts = [...spaced].map((c) => `[${escClass(LEET[c] || c)}]+`);
  const glue = spaced.length >= 4 ? SEP : "";
  const body = parts.join(glue);
  return new RegExp(`(?<![a-z0-9])${body}${plain ? "(?:s)?" : spaced.length >= 4 ? SUFFIX : "(?:e?s)?"}(?![a-z0-9])`, "gi");
}
const extra = (v) => String(v || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const blockRes = [...BLOCK, ...extra(process.env.EXTRA_BLOCKED_WORDS)].map((w) => build(w, true));
const maskRes = [...MASK, ...extra(process.env.EXTRA_MASKED_WORDS)].map(build);

const INVISIBLE = /[​-‏‪-‮⁠-⁤﻿­]/g;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ZALGO = /(\p{M}{2})\p{M}+/gu;

const EMAIL = /[a-z0-9._%+-]+\s?(?:@|\(at\)|\[at\])\s?[a-z0-9.-]+\s?(?:\.|\(dot\)|\[dot\])\s?[a-z]{2,}/gi;
const PHONE = /(?<!\d)(?:\+?\d[\s().-]?){9,14}\d(?!\d)/g;
const INVITE = /(?:discord(?:app)?\.(?:gg|com\/invite)|dsc\.gg|invite\.gg)\/[\w-]+/gi;
const TLDS = "com|net|org|io|gg|xyz|ru|cn|tk|ml|ga|cf|gq|top|info|biz|co|me|tv|ly|app|dev|link|site|online|shop|club|vip|cc|us|uk|de|fr|to|sh|fun|lol|live|store|click|pw|ws";
const URL_RE = new RegExp(`(?:https?:\\/\\/|www\\.)[^\\s<>]+|(?<![\\w@.-])(?:[a-z0-9-]+\\.)+(?:${TLDS})(?![\\w-])(?:\\/[^\\s<>]*)?`, "gi");

const siteHost = (() => { try { return new URL(config.siteUrl).hostname.toLowerCase(); } catch { return ""; } })();
const ALLOWED = new Set([siteHost, "youtube.com", "youtu.be", "roblox.com", "github.com", "imgur.com", "ko-fi.com", "tenor.com", ...extra(process.env.CHAT_ALLOWED_DOMAINS)].filter(Boolean));
const hostOk = (host) => { host = host.toLowerCase().replace(/^www\./, ""); return [...ALLOWED].some((a) => host === a || host.endsWith("." + a)); };

export function tidy(text) {
  return String(text ?? "").normalize("NFC").replace(INVISIBLE, "").replace(CONTROL, "").replace(ZALGO, "$1").replace(/(.)\1{9,}/gu, "$1$1$1");
}

/**
 * @param {string} input
 * @param {{links?: boolean, contact?: boolean, staff?: boolean}} opts links/contact: strip links and e-mail/phone (chat)
 * @returns {{text:string, blocked:boolean, masked:boolean, stripped:boolean}}
 */
export function filterText(input, { links = false, contact = false, staff = false } = {}) {
  let text = tidy(input);
  let blocked = false, masked = false, stripped = false;
  for (const re of blockRes) { re.lastIndex = 0; if (re.test(text)) { blocked = true; break; } }
  if (blocked) return { text, blocked, masked, stripped };
  for (const re of maskRes) text = text.replace(re, (m) => { masked = true; return "*".repeat(Math.min(m.length, 8)); });
  if (contact) {
    text = text.replace(EMAIL, () => { stripped = true; return "[hidden]"; }).replace(PHONE, () => { stripped = true; return "[hidden]"; });
  }
  if (links && !staff) {
    text = text.replace(INVITE, () => { stripped = true; return "[invite removed]"; });
    text = text.replace(URL_RE, (m) => {
      let host = m;
      try { host = new URL(/^https?:/i.test(m) ? m : "https://" + m).hostname; } catch { /* keep */ }
      if (hostOk(host)) return m;
      stripped = true; return "[link removed]";
    });
  }
  return { text, blocked, masked, stripped };
}

/** For profile fields & comments: swears are masked, slurs reject the save. `strict` rejects any hit (names). */
export function cleanField(input, label, { max = 280, strict = false, links = false } = {}) {
  const raw = tidy(input).trim().slice(0, max);
  const r = filterText(raw, { links });
  if (r.blocked || (strict && (r.masked || r.stripped))) throw new Error(`Your ${label} contains language that isn't allowed here.`);
  return r.text;
}

export const filterConfig = { allowedDomains: [...ALLOWED] };

/** True when the text contains swearing, sexual words or slurs — used for anything that gets published. */
export function isProfane(input) {
  const r = filterText(input);
  return r.blocked || r.masked;
}
