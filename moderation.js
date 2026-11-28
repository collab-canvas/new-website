// Keeps published content collaborative and respectful: no swearing and no nudity.
//  - Text (board title, description, notes, canvas text, comments) is checked with the word filter in filter.js.
//  - Images are screened locally on the CollabCanvas server before storage.
import { isProfane } from "./filter.js";
import { imageExt } from "./sanitize.js";

export const NOT_PUBLISHABLE = "not_publishable";
const notPublishable = (msg) => Object.assign(new Error(msg), { code: NOT_PUBLISHABLE, status: 422 });

/** Throws if the text is not fit to publish. `label` is only used in the message. */
export function assertCleanText(text, label) {
  if (text && isProfane(text)) throw notPublishable(`Your ${label} contains swearing or inappropriate language. CollabCanvas is for respectful collaboration, so it can't be published until it's changed.`);
}

/** Checks every piece of text on a canvas (text boxes, sticky notes, link cards). */
export function assertCleanCanvas(elements) {
  for (const e of elements || []) {
    if (e.t === "text" || e.t === "note" || e.t === "link") assertCleanText(e.tx, e.t === "note" ? "sticky note" : e.t === "link" ? "link card" : "text");
  }
}

/** Everything about a board that becomes visible when it is public or unlisted. */
export function assertBoardPublishable({ title, description, lookingFor, tags, canvas }) {
  assertCleanText(title, "title");
  assertCleanText(description, "description");
  assertCleanText(lookingFor, "“looking for” line");
  for (const t of tags || []) assertCleanText(t, "tags");
  assertCleanCanvas(canvas);
}

/**
 * CollabCanvas local image screening.
 * This is an in-house skin-region heuristic, NOT a trained nudity classifier. It runs
 * entirely on this server and never transmits image bytes to another service. It can
 * miss nudity and can flag ordinary photos; production-grade detection needs a
 * properly trained, locally hosted model and human review.
 */
export const imageScanningOn = () => true;
export async function assertImageSafe(buf) {
  const ext = imageExt(buf);
  if (!ext) throw new Error("Only PNG, JPG, GIF or WebP images are supported.");
  let sharp;
  try { ({ default: sharp } = await import("sharp")); sharp.cache(false); sharp.concurrency(1); }
  catch { throw new Error("The local image scanner is not installed correctly. This image was not uploaded."); }
  let pixels;
  try {
    const out = await sharp(buf, { animated: false, limitInputPixels: 40_000_000 })
      .rotate().resize(128, 128, { fit: "inside", withoutEnlargement: true })
      .removeAlpha().raw().toBuffer({ resolveWithObject: true });
    pixels = out;
  } catch (e) {
    console.error("Local image scan decode failed:", e?.message);
    throw new Error("We couldn't inspect that image, so it wasn't uploaded.");
  }
  const { data, info } = pixels;
  if (info.channels < 3 || !info.width || !info.height) throw new Error("We couldn't inspect that image, so it wasn't uploaded.");
  let skin = 0, total = info.width * info.height;
  for (let i = 0; i < data.length; i += info.channels) {
    const r=data[i], g=data[i+1], b=data[i+2];
    const max=Math.max(r,g,b), min=Math.min(r,g,b);
    // Broad RGB skin-tone range; deliberately errs on the side of screening for review.
    if (r > 95 && g > 40 && b > 20 && r > g && r > b && (max-min) > 15 && (r-g) > 12 && (r-g) > 1.05 * (g-b)) skin++;
  }
  const ratio = skin / total;
  if (ratio >= 0.38) throw notPublishable("Our local image safety check flagged this image as potentially containing nudity. Please choose another image. This automated check can make mistakes.");
}
