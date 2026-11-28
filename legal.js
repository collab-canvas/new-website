import { h } from "./ui.js";

const UPDATED = "22 November 2026";
const CREATORS = "cmdz_astryx and the.ultimate_warrior";
const CONTACT = "Message cmdz_astryx or the.ultimate_warrior on Discord, or use the Report button on any board.";

const TERMS = [
  ["Welcome", [
    `CollabCanvas ("CollabCanvas", "we", "us") is a place to share projects on whiteboard-style boards, add references, and get feedback from other people. It is run by its creators, ${CREATORS}.`,
    "By signing in or using CollabCanvas (including our Discord bot) you agree to these Terms and our Privacy Policy. If you don't agree, please don't use the service.",
  ]],
  ["Who can use it", [
    "You must be at least 13 years old (or the minimum age to use Discord, Roblox or Google in your country, if higher). If you're under 18, make sure a parent or guardian is happy with you using the service.",
    "You sign in with Discord, Roblox, Google or GitHub. You're responsible for those accounts and for everything done through your CollabCanvas account.",
    "Community chat, channels you create, comments, names and profiles are automatically filtered and moderated. Channel owners can remove people from their own channels, and you're responsible for what happens in channels you own. Slurs, harassment, spam, scams, sharing personal contact details and advertising other servers or services in chat or on your boards aren't allowed, and moderators may delete messages, mute or ban accounts.",
  ]],
  ["Your content", [
    "You own what you create. We don't claim ownership of your boards, drawings, text, images or comments.",
    "To run the service, you give us a worldwide, non-exclusive, royalty-free licence to host, store, display, reproduce (for example as thumbnails and link previews) and distribute your content as needed to operate CollabCanvas. Public boards can be seen by anyone, including people who aren't signed in and search engines. Unlisted boards can be opened by anyone with the link. Private boards are visible only to you and to administrators when needed for moderation or safety.",
    "Only upload or post things you have the right to share. If you add reference images made by someone else, make sure you're allowed to use them, and credit the artist where appropriate.",
    "You can delete boards, comments or your whole account at any time. Deleted content is removed from the live service promptly; copies may remain in backups for a short period.",
  ]],
  ["Be a good maker", [
    "Don't use CollabCanvas to post or share anything that is illegal, hateful, harassing, threatening, sexually explicit, or that exploits or endangers children. Don't post other people's private information, impersonate others, spam, scrape the service at scale, or try to break, overload or gain unauthorised access to it.",
    "Don't upload malware or links designed to harm or deceive. Don't use the service to promote scams.",
    "Feedback should be constructive. Critique the work, not the person.",
  ]],
  ["Moderation", [
    "You can report boards, comments or people using the Report button. We may remove content, restrict features, or suspend accounts that break these rules or put others at risk, with or without notice where necessary. If we think a decision was a mistake, you can ask us to look again using the contact details below.",
  ]],
  ["Free to use, ads and donations", [
    "CollabCanvas is free to use, with fair limits on boards and storage. There are no paid plans or subscriptions.",
    "Signed-in members can buy a one-time ad for their Discord server from the Store (£3 for 7 days, £10 for 30 days, +£2 for a Double ad that is also posted in our Discord ad channel). Payments are handled by Stripe; we never see your card details. The ad goes live when Stripe confirms payment and is deleted, with all its data, when its time is up.",
    "Ads are checked automatically for inappropriate language and images, and moderators can permanently delete any ad or banner that breaks these Terms without a refund. Ads link to third-party sites that we don't control. Donations are optional one-off payments and are non-refundable unless the law says otherwise.",
  ]],
  ["Support links and tips", [
    "Creators can add a link to a page where people can support them (for example a tip jar). Those links go to third-party sites. CollabCanvas doesn't process those payments, isn't a party to them, and isn't responsible for what happens there.",
  ]],
  ["The Discord bot", [
    "The CollabCanvas bot lets you browse boards, follow them, comment and more from Discord. It acts on your behalf only after you've signed in to the website with the same Discord account. Server admins can configure an announcement channel for new public boards. Using the bot is subject to these Terms and to Discord's own terms and policies.",
  ]],
  ["Our service", [
    "We work hard to keep CollabCanvas running, but it's provided \"as is\" and \"as available\". We can't promise it'll always be free of errors, interruptions or data loss, so please keep your own copies of anything important.",
    "We may change, suspend or discontinue features at any time. We'll try to give notice of significant changes.",
  ]],
  ["Liability", [
    "Nothing in these Terms limits liability that can't legally be limited, including for death or personal injury caused by negligence, or for fraud.",
    "Subject to that, we aren't liable for indirect or consequential losses, or for loss of data, profit or opportunity, and our total liability to you for anything arising from the service is limited to £50. Feedback left by other users is their own opinion; we don't verify it.",
  ]],
  ["Copyright complaints", [
    "If you believe something on CollabCanvas infringes your copyright, tell us using the contact details below with a link to the content and an explanation of why it's yours. We'll review it and remove content where appropriate.",
  ]],
  ["Changes and law", [
    "We may update these Terms from time to time. If a change is significant we'll tell you on the site. Carrying on using CollabCanvas after a change means you accept it.",
    "These Terms are governed by the laws of England and Wales, and the courts of England and Wales have jurisdiction, though this doesn't affect any mandatory consumer rights you have where you live.",
  ]],
  ["Contact", [CONTACT]],
];

const PRIVACY = [
  ["The short version", [
    "We collect the minimum needed to run CollabCanvas. We don't sell your data and we don't use third-party analytics or tracking cookies.",
  ], "note"],
  ["Who we are", [
    `CollabCanvas is run by ${CREATORS} (the "controllers" of your personal data for the purposes of UK GDPR). ${CONTACT}`,
  ]],
  ["What we collect", [
    ["Account details from your sign-in provider", "When you sign in with Google we receive your Google account ID, name and profile picture (the \"openid\" and \"profile\" scopes only — never your email, contacts or Drive). When you sign in with GitHub we receive your GitHub ID, username, display name and avatar from your public profile — never your repositories. When you sign in with Roblox we receive your Roblox user ID, username, display name and avatar picture (the \"openid\" and \"profile\" scopes only) — never your password, friends, inventory or games. When you sign in, Discord shares your Discord user ID, username, display name and avatar with us (the \"identify\" scope only). We never receive your password, email address or access to your servers or messages."],
    ["Content you create", "Boards (titles, descriptions, tags, whiteboard elements), images you upload, comments, follows, and the optional bio and support link on your profile."],
    ["Chat, status and settings", "Chat messages (with your name and avatar), channels you create or join (and who is in them), invite links you make, reactions, your status, profile fields and your appearance settings are stored with your account. Chat keeps the most recent messages for up to 30 days. Others only see you as online if your status isn't set to Invisible and you've been active in the last few minutes."],
    ["Ads and donations", "If you buy an ad we store its title, description, banner image, invite link, length and status until it ends, then delete it. Stripe processes the payment; we receive only the amount and a session reference, never your card number. For donations we keep the amount and which account made it."],
    ["Discord server roles", "When you sign in with Discord we also ask to read your membership and roles in the CollabCanvas Discord server (the guilds.members.read permission) so staff and moderators get the right tools. We store whether you hold the Staff or Moderator role and keep your Discord access token, encrypted, on our server only. We never post as you or read your messages."],
    ["Bot usage", "If you use the Discord bot, we process your Discord user ID and the content of the commands you run (for example a comment or a board title). For servers that set up the announcement feed, we store the server ID, chosen channel ID and optional tag filter."],
    ["Technical data", "Like any web service, our host and server briefly handle your IP address and browser details to deliver pages, prevent abuse and rate-limit requests. We also count board views."],
    ["Sign-in security", "To warn you about sign-ins from a new device or network, we keep a keyed one-way hash of your network address plus a rough device label (for example \"Chrome on Windows\") for 30 days. We can't turn the hash back into an IP address. We also keep your inbox notifications (likes, follows, mentions and similar) for up to 90 days."],
    ["Reports", "If you report something, we store your report and who sent it so we can review it."],
  ], "defs"],
  ["Why we use it (legal bases)", [
    "To provide the service you asked for: signing you in, saving and showing your boards, comments and follows (contract). To keep the service secure, prevent abuse and handle reports (legitimate interests). To meet legal duties (legal obligation). Where we rely on consent, you can withdraw it at any time.",
  ]],
  ["Cookies and local storage", [
    "We use one essential cookie to keep you signed in (it's HttpOnly and expires after 30 days). We use your browser's local storage to remember your light/dark theme. That's it so there's no cookie banner to dismiss.",
  ]],
  ["Who we share data with", [
    ["Discord", "for sign-in, the bot, and Double ad posts."],
    ["Roblox, Google and GitHub", "for sign-in."],
    ["Stripe", "for one-time ad and donation payments."],
    ["Render", "our hosting provider, where the database and uploaded images are stored."],
    ["CollabCanvas local image screening", "we run an automated image check on our own server before an image is stored. Images are not sent to an external moderation or detection provider. The current heuristic can make mistakes and is not a guarantee that all nudity will be detected."],
  ], "list"],
  ["", ["We only use service providers that help us run CollabCanvas, and we don't sell personal data. We may disclose information if required by law or to protect people's safety. Your public content and your public profile (display name, username, avatar, bio, support link) are visible to everyone. Image files are served from unguessable links, but anyone who has a link can open it."]],
  ["International transfers", [
    "Our providers may process data outside the UK. Where that happens we rely on appropriate safeguards such as adequacy regulations or standard contractual clauses.",
  ]],
  ["How long we keep it", [
    "We keep your account and content until you delete them. Sessions expire after 30 days. If you delete your account in Settings, we delete your profile, boards, comments, follows, uploaded images from the live service. Backups are overwritten on a rolling basis.",
  ]],
  ["Your rights", [
    "Under UK GDPR you can ask to access, correct, delete or export your personal data, object to or restrict some processing, and complain to the Information Commissioner's Office (ico.org.uk). You can edit your bio and support link and delete your account yourself in Settings, or contact us for anything else.",
  ]],
  ["Children", [
    "CollabCanvas is not for children under 13 (or the minimum age to use Discord where you live, if higher). If you think a child has signed up, tell us and we'll remove the account.",
  ]],
  ["Security", [
    "We use HTTPS, HttpOnly cookies, hashed session tokens, request rate limiting, content security headers and validation of everything you send us. No system is perfectly secure, so please report anything suspicious to us.",
  ]],
  ["Changes", [
    "If we change this policy we'll update the date below and, for significant changes, tell you on the site.",
  ]],
];

function block(kind, items) {
  if (kind === "defs") return h("table", { class: "table" }, h("tbody", null, items.map(([a, b]) => h("tr", null, h("th", { style: { width: "30%" } }, a), h("td", null, b)))));
  if (kind === "list") return h("ul", null, items.map(([a, b]) => h("li", null, h("b", null, a), " — ", b)));
  return items.map((p) => h("p", { class: kind === "note" ? "note" : "" }, p));
}

function doc(title, sections) {
  return h("div", { class: "view" },
    h("article", { class: "narrow prose" },
      h("h1", null, title),
      h("p", { class: "updated" }, `Last updated ${UPDATED}`),
      sections.map(([head, items, kind]) => [head ? h("h2", null, head) : null, block(kind, items)]),
    ));
}
export const termsView = () => doc("Terms of Service", TERMS);
export const privacyView = () => doc("Privacy Policy", PRIVACY);
export { CREATORS };
