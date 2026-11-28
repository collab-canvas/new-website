# CollabCanvas

Project boards with a built-in whiteboard, reference images, feedback and follows — a Pinterest-style
feed of things people are making. Runs as one Node web service (Express + built-in Node SQLite) with Discord, Roblox, Google and GitHub sign-in.

Created by **cmdz_astryx** & **the.ultimate_warrior**.

## What's inside

- **Whiteboard editor** – pen, eraser, shapes, arrows, text, sticky notes, image references (upload / drag-drop / paste), pan & zoom, undo/redo, touch support, autosave
- **Signed-in home** – a focused, console-inspired Creations page with your boards, follower/like activity, and a one-click new-board action
- **Boards feed** – masonry layout, search, 460 tags, trending / new / most followed sorting
- **Feedback & follows** – comments on every board, follow boards and find them under *Following*
- **Sign in with Discord, Roblox, Google or GitHub** – OAuth for all four (Roblox and Google use PKCE; only public name + avatar are read). Link any combination to one account from *Settings → Accounts*; Roblox and GitHub show as a badge + link on your profile
- **Profiles & status** – banner, pronouns, location, bio, badges, online / idle / do-not-disturb / invisible plus a custom status
- **Private accounts** – switch your whole profile to private, approve or decline follow requests, and restrict profile details and public boards to approved followers
- **Community chat** (`/chat`) – Discord-style channels, live updates (SSE), replies, reactions, @mentions, emoji, member list; guests can read, signed-in users can post
- **User-made channels & invites** – anyone signed in can create public or private channels (15 each), share expiring / limited-use invite links (`/chat/invite/CODE`), browse public channels, remove members and delete their channel. Private channels are invisible and unreadable to non-members, including over the live stream
- **Slide-out sidebars** – a site-wide menu drawer plus slide-out channel and member drawers in chat (overlay on phones)
- **Chat filter** – slurs are blocked, swearing is starred out, links / invites / e-mails / phone numbers are removed (staff can post links), plus rate limits, duplicate and caps checks, staff moderation and a Report button
- **Themes & settings** (`/settings`) – Light, Dark, Midnight (true black), Sepia, 8 accent colours + any custom colour, corner style, text size, density, reduced motion, chat options; synced to your account
- **Discord bot** – a bot API (`/api/bot/*`) used by the companion bot
- **Free for everyone** – no plans or subscriptions; private boards and generous storage included. The Store (`/store`) offers one-time Stripe ads and donations
- **Moderation** – canvas text screening, user selection and witnesses, persistent audit history for mute/kick/ban and other staff actions, and an optional retrying Discord webhook (`MOD-WEBHOOK`)
- **Terms of Service & Privacy Policy** pages, light/dark theme, no tracking

## Deploy on Render

1. Push this folder to a GitHub repo (the files are already at the repo root).
2. In Render choose **New → Blueprint** and select the repo (it reads `render.yaml`).
   This creates a web service plus a 5 GB persistent disk mounted at `/var/data`
   (database + uploads). Persistent disks need a paid instance type and a single instance.
3. Fill in the environment variables Render asks for:

   | Variable | Value |
   |---|---|
   | `SITE_URL` | Your public URL, e.g. `https://collabcanvas.onrender.com` (no trailing slash) |
   | `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | From the Discord Developer Portal → OAuth2 |
   | `BOT_API_KEY` | Generated for you – copy it into the bot's environment |
| `APPLICATIONS_WEBHOOK_1/_2` | Discord channel webhooks (see "Applications") |
| `MOD-WEBHOOK` (or `MOD_WEBHOOK` on hosts that disallow hyphens) | Optional Discord moderation audit webhook; actions remain saved locally if it is not configured |
   | `ADMIN_DISCORD_IDS` | Your numeric Discord user ID(s), comma-separated |
   | `ROBLOX_CLIENT_ID` / `ROBLOX_CLIENT_SECRET` | From the Roblox Creator Dashboard (optional) |
   | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth client (optional) |
   | `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub OAuth app (optional) |

4a. **Staff & Moderator panels (Discord roles, no bot):** signing in with Discord requests the `identify` and `guilds.members.read` scopes. The site reads the member's own roles in guild `1570881204490600549` and compares role IDs: `1571112250167791708` opens the **Staff panel** (`/staff`: applications, reports) and `1575225377486278797` opens the **Moderator panel** (`/moderator`: mute/kick, audit log, reports, chat moderation). The two are separate; admins (`ADMIN_DISCORD_IDS`) can open both. Every protected API route re-checks with Discord (cached for at most 30 s; panel entry always re-checks), so removing a role in Discord revokes access within seconds. If Discord is unreachable the last good answer is kept for 5 minutes, then access is denied. Override the IDs with `DISCORD_GUILD_ID`, `DISCORD_STAFF_ROLE_ID`, `DISCORD_MODERATOR_ROLE_ID`. Tokens are stored encrypted on the server only. People who signed in before this update must sign in with Discord once more to grant the new scope.
   **Tester role** `1575225969508225086` (`DISCORD_TESTER_ROLE_ID`) gives early access to unreleased features: guard a new API route with `requireEarlyAccess` (from `discord-rbac.js`) and show its UI only when `hasEarlyAccess()` (from `api.js`) is true. Testers also get a "Tester" badge. Admins always have early access.
4. **Discord OAuth:** in the Developer Portal → your application → OAuth2 → Redirects, add
   `https://YOUR-SITE/auth/discord/callback` (exactly). Only the `identify` scope is used.
5. **Roblox OAuth (optional):** at <https://create.roblox.com/dashboard/credentials> create an *OAuth 2.0 App*, set the redirect URL to
   `https://YOUR-SITE/auth/roblox/callback`, tick the `openid` and `profile` scopes, then put the client ID/secret in `ROBLOX_CLIENT_ID` /
   `ROBLOX_CLIENT_SECRET`. (Roblox may keep new apps in a limited-testing state until you submit them for review — check the app's page in the dashboard.)
   Add your Roblox user ID to `ADMIN_ROBLOX_IDS` if you want to moderate from a Roblox login.
6. **Google (optional):** Google Cloud Console → APIs & Services → Credentials → *Create OAuth client ID* (Web application). Authorised redirect URI: `https://YOUR-SITE/auth/google/callback`. Put the values in `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. (Only the `openid` and `profile` scopes are used.)
7. **GitHub (optional):** <https://github.com/settings/developers> → *New OAuth App*, callback URL `https://YOUR-SITE/auth/github/callback`, then set `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`.
8. Deploy the Discord bot (see the bot zip) with the same `BOT_API_KEY` and `COLLABCANVAS_SITE_URL`.




## Local development

```bash
npm install
cp .env.example .env      # set DEV_LOGIN=true to skip Discord locally
   export $(grep -v '^#' .env | grep -v '^MOD-WEBHOOK=' | xargs)   # MOD-WEBHOOK is read directly from .env
npm run dev
```
Open http://localhost:3000 and use **Dev login** (only works when `NODE_ENV` is not `production`).

## Upgrading an existing install

Just deploy — the database upgrades itself on start-up (users can now have a Roblox ID instead of a Discord ID; all boards, comments and sessions are kept).
Accounts that only signed in with Discord can link Roblox, Google or GitHub later in *Settings → Accounts*. Roblox-only accounts can link Discord there to use the bot.

## Chat filter

Edit the word lists at the top of `filter.js`, or add words without touching code with `EXTRA_BLOCKED_WORDS` (message rejected) and
`EXTRA_MASKED_WORDS` (replaced with `*`). `CHAT_ALLOWED_DOMAINS` whitelists link domains (your own site, YouTube, GitHub, Roblox, Imgur, Ko-fi and Tenor are allowed by default).
Messages are filtered when sent and again when shown, so list updates apply to old messages. Filters are a safety net, not a substitute for moderators.

## Notes

- **Backups:** everything lives in `DATA_DIR` (`collabcanvas.db` + `uploads/`). Enable Render disk snapshots.
- **Scaling:** SQLite on one disk means one instance. If you outgrow that, move the data layer to Postgres + object storage.
- **Moderation / legal:** the Terms and Privacy pages are sensible starting points written for England & Wales / UK GDPR,
  but they are not legal advice — add a contact email and have them reviewed before launching widely.
- **Security:** CSRF header on all writes, HttpOnly session cookies, hashed session tokens, rate limits, strict CSP,
  upload magic-byte checks (no SVG uploads), and server-side sanitising of all board data.

## Guests, test mode and tags

- **Guests only see the core pages**: Home, Terms and Privacy. Everything else (Explore, boards, profiles, chat, Following, Settings, Admin) shows a sign-in screen, and the API and `/uploads` return 401 without a session. Only `/api/me`, `/api/stats` and `/api/tags` stay public. The sitemap lists the core pages only and board titles are no longer put in link-preview metadata.
- **Test mode** limits the whole site to staff and selected testers. Turn it on from **Admin → Test mode** (or set `TEST_MODE=true`). Add testers by handle, or by `provider:id` (for example `discord:123456789`) so they can get in the first time they sign in. You can also pre-approve people with `TESTER_IDS`. Testers see a striped "Test mode" banner. Everyone else is signed out until you turn it off. The Discord bot API is not affected.
- **Tags**: 1,260 tags. The 800 added in `tags-extra.js` each have a short description (shown as tooltips, in Browse all tags, search, and on Explore when a tag is selected). `/api/tags` returns them in `descriptions`.
- **Sign-in logos**: Discord, Roblox, Google and GitHub use their real marks, inlined in `ui.js` (`brandIcon`) so the strict CSP still applies.

## New community features and Discord notifications

The idea randomiser, searchable directory, private notes, published note pages, board collaborators, staff moderator panel and unlisted application page are included in the current build. Existing chat channels and invite flows remain available at `/chat`.

### Applications: review in the admin panel, copy in Discord (v5)

No bot is needed any more. Create **two webhooks in each channel** (Channel settings → Integrations → Webhooks → New Webhook → Copy URL) and set
`APPLICATIONS_WEBHOOK_1` / `_2` (applications channel).

- Messages are cut into short chunks (under 1,800 characters), saved to a SQLite outbox before sending, and delivered in order across the configured webhooks. On a 429 the sender waits as long as Discord asks; failed chunks retry with backoff after an outage or server restart, without resending chunks already marked delivered.
- Applications are **saved first**. Discord is only a copy, so an outage or a missing webhook never loses one. The admin panel (`/admin`) shows everything in full.
- **Admin → Applications**: Pending / Accepted / Denied lists; open one to read every question and answer, add a note, then **Accept** or **Deny**. The decision is posted to the channel.
- `/admin` shows a *Setup needed* box if a webhook or the image scanner is missing.

### Respectful content only (v5)

- **Swearing**: titles, descriptions, tags, "looking for" lines, comments and published notes that contain swearing, sexual words or slurs are rejected. Public/unlisted boards can't be saved with flagged text on the canvas (text boxes, sticky notes, link cards); the editor tells the person what to change and stops retrying. Private (Pro) boards are checked when they are made public.
- **Image screening**: uploaded images are checked on the CollabCanvas server using a locally executed, in-house skin-region heuristic (`sharp` decodes the image locally). Image bytes are not sent to OpenAI or any external detector. The heuristic is not a trained nudity classifier: it can miss content and produce false positives. Use a properly trained locally hosted model before relying on this for robust moderation. If the scanner cannot run, uploads are refused.

`/application` is intentionally not linked in navigation or included in the sitemap. Applicants must have a signed-in account with a linked Discord identity. Admins can grant non-admin moderator access from `/admin`; assigned moderators use `/staff`.

Creator avatar images are resolved online from public Discord profile lookup data and served from Discord’s public CDN. This is independent of the CollabCanvas Social Discord bot and does not require a bot token in the website configuration. If the lookup service is unavailable, the site falls back to the saved public avatar or Discord’s computed default avatar.

## v3 redesign notes

- New home (`home.js`), navbar (in `app.js`), design layer (`app2.css`), and `features.js` (quick view, card size, saved searches, recently viewed, PNG/SVG export).
- `/api/home` (signed-in only) returns real recent feedback from public boards for "What people say".
- `/applications` is now an alias of the still-unlisted `/application` page.

## v4 changes

- **Private channels only** – there are no public or built-in channels any more. Anyone signed in can create private channels (15 each) and share expiring/limited invite links; the old public channels were converted to private on upgrade.
- **Block, report, mention** – block people from their profile, a chat profile card or a comment (their messages/comments disappear for you and they can't @mention you); report users, comments and messages from the same places. Manage blocks from the account menu → Blocked users.
- **Canvas** – link cards, images from a web address (server-side, https + public hosts only, copied to your uploads), chain connectors between any two items, opacity, lock, dashed strokes, custom colours, copy/paste, bring to front/back.
- **Unlimited tags** – the 1,260 curated tags are still there, and any valid word can now be a custom tag (filtered like chat).
- **Staff** – Admin → Staff: search anyone and make them moderator / senior moderator. Staff see the staff panel, can resolve reports, delete chat messages and mute. Founders (the two Discord IDs in `FOUNDER_IDS`, `db.js`) get a Founder badge.
- **Home** – every sign-in method advertised, a revamped "Bring it to your Discord server" section with an Add to Discord button, and founder quotes with their real Discord profile pictures.


## v6 social and monitoring additions

- Maker follows are separate from board follows; profile pages show followers, following and likes and include a QR/share action. QR images are generated from the public profile URL using QRServer (the URL is public profile information).
- Boards support likes and repost actions.
- `/faq` provides the website FAQ. The footer links to the FAQ and public Instatus page.
- Admin → Bot & service monitoring reads `https://collab-canvas.instatus.com/summary.json` and shows bot heartbeats. Each bot should POST JSON `{ "botId": "collabcanvas", "name": "CollabCanvas Bot" }` to `/api/bot/heartbeat` with `Authorization: Bot YOUR_BOT_API_KEY` at least once per minute. A bot is marked offline after two minutes.






## v13 navigation and runtime polish

- Navigation now uses a compact sticky header, active states, an expandable mobile/tablet board search, a clearer workspace sidebar, and a raised phone tab bar.
- Link styling no longer uses underlines; content links remain distinguishable through accent colors, weight, and focus states.
- The catch-all page route uses a regular expression so startup works with both Express 4 and Express 5.

## Resource usage

- Public `/api/ads`, `/api/stats` and `/api/status/summary` are cached in memory for 30 s (status keeps the last good copy if the provider is down); QR images are cached for a day.
- JSON bodies are capped at 256 KB everywhere except canvas saves (3 MB).
- The image scanner (sharp) runs single-threaded with its cache off, so uploads don't spike memory.
- Per-user rate-limit maps are pruned, there is one hourly housekeeping timer, the ads query has an index, and the unused `@fontsource-variable/inter` dependency was removed.

## Store: ads and donations (one-time Stripe payments)

Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, and add a Stripe webhook to `https://YOUR-SITE/webhooks/stripe` for the `checkout.session.completed` event. No products or price IDs are needed: amounts are created at checkout. Test keys (`sk_test_`) only accept test webhooks and live keys only live ones.

- Ads: £3 for 7 days, £10 for 30 days, +£2 Double ad. An ad goes live when the verified webhook arrives and is deleted (with its banner and Discord post) when it ends.
- `AD_WEBHOOK` (or `AD-WEBHOOK` where hyphens are allowed — **use `AD_WEBHOOK` on Render**) is the Discord webhook that receives Double ads. Failed posts are retried automatically.
- `PAYMENTS_WEBHOOK_1` (+ optional `_2`) is a Discord webhook that logs every ad payment, donation, free/admin ad, ad removal, refund, dispute and "paid but not published" problem.
- Stripe webhook endpoint `https://YOUR-SITE/webhooks/stripe`: send `checkout.session.completed` (required) and, optionally, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.refunded`, `charge.dispute.created` (these only add log lines). Ads also go live when the buyer returns from Stripe, even if the webhook is late.
- Admin → **Ads** lists every ad, removes any ad (banner + Discord post too) and posts ads by hand without payment. `AD_CODES=CODE=percentOff,...` defines advertising codes (100 = free, no Stripe).
- Text is filtered, links/mentions are rejected, and banners (Discord, Imgur or image2url links) are copied to our server and screened before payment. Admins can delete any ad on `/store`.
- Donations are recorded in the `donations` table.
