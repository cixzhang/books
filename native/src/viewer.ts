// Declarative picture-book viewer (build 15): the HTML-SDK
// contract's partial, honest form. SPEC.md's custom HTML viewer
// needs a sandboxed WebView; no WebView dependency ships in this
// app and none is added here, so a book instead declares
// views/viewer.json — pages with an image, text, and tap hotspots
// referencing passage IDs (the anchor currency) — and the host
// renders it full-screen with Astryx components, owns progress,
// and always keeps the escape hatch. Arbitrary HTML/JS viewers
// remain a native-module decision, stated in FEATURES.md.
// Pure module: validate.py fixture-checks it.
import {httpUrlOf, shortUntrusted} from './package-guard';

export const VIEWER_SDK_MAJOR = 1;
export const MAX_VIEWER_PAGES = 500;
export const MAX_HOTSPOTS_PER_PAGE = 32;
export const MAX_VIEWER_TEXT_CHARS = 2000;
export const MAX_VIEWER_IMAGE_CHARS = 2_100_000;
export const MAX_VIEWER_TOTAL_IMAGE_CHARS = 8_000_000;
/** Hotspots are touch targets: below this fraction of the page
 * image they are untappable, so they reject instead of rendering
 * a decorative speck. Labels render as badges over the image and
 * are capped so a badge cannot cover the page. */
export const MIN_HOTSPOT_FRACTION = 0.1;
export const MAX_HOTSPOT_LABEL_CHARS = 40;

export type HotspotAction =
  | {type: 'goTo'; passageId: string}
  | {type: 'next'} | {type: 'prev'};
export interface ViewerHotspot {
  label: string;
  /** Fractions of the page image (0..1), origin top-left. */
  x: number; y: number; w: number; h: number;
  action: HotspotAction;
}
export interface ViewerPage {
  passageId?: string;
  /** data:image URI (capped) or http(s) URL; absent = the host
   * falls back to the passage's own illustration, if any. */
  image?: string;
  text: string;
  hotspots: ViewerHotspot[];
}
export interface ViewerPackage {
  sdkVersion: string;
  title?: string;
  pages: ViewerPage[];
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function frac(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) &&
    v >= 0 && v <= 1 ? v : undefined;
}

/** Validate views/viewer.json. Structural problems are named
 * errors; the caller (package install / stored load) treats any
 * error as "no viewer" and falls back to the standard frame —
 * a broken viewer never breaks the book (SPEC fallback rule).
 * When passageIds is given, page/hotspot references to unknown
 * passages are rejected by name. */
export function guardViewer(
  raw: unknown, passageIds?: ReadonlySet<string>,
): ViewerPackage {
  if (!isRec(raw))
    throw new Error('views/viewer.json: viewer must be an object');
  const sdk = raw.sdkVersion;
  // Strict version shape (validator NO-GO): '1abc', 1, '1', and
  // '01.0' are not SDK versions this build can claim to render.
  const sdkText = typeof sdk === 'string' ? sdk.trim() : '';
  if (!/^1\.\d{1,3}$/.test(sdkText))
    throw new Error(
      'views/viewer.json: unsupported sdkVersion ' +
      `${shortUntrusted(sdk)} ` +
      `(this build renders SDK ${VIEWER_SDK_MAJOR}.x)`);
  if (!Array.isArray(raw.pages) || !raw.pages.length)
    throw new Error('views/viewer.json: pages must be a non-empty list');
  if (raw.pages.length > MAX_VIEWER_PAGES)
    throw new Error(
      `views/viewer.json: too many pages (${raw.pages.length}, ` +
      `cap ${MAX_VIEWER_PAGES})`);
  let imageChars = 0;
  const pages: ViewerPage[] = raw.pages.map((entry, pi) => {
    const where = `views/viewer.json page ${pi + 1}`;
    if (!isRec(entry))
      throw new Error(`${where}: page must be an object`);
    const passageId = typeof entry.passageId === 'string' &&
      entry.passageId && entry.passageId.length <= 500
      ? entry.passageId : undefined;
    if (entry.passageId !== undefined && !passageId)
      throw new Error(`${where}: invalid passageId`);
    if (passageId && passageIds && !passageIds.has(passageId))
      throw new Error(`${where}: unknown passageId ${shortUntrusted(passageId)}`);
    let image: string | undefined;
    if (entry.image !== undefined) {
      if (typeof entry.image !== 'string' || !entry.image)
        throw new Error(`${where}: invalid image`);
      if (entry.image.startsWith('data:image/')) {
        if (entry.image.length > MAX_VIEWER_IMAGE_CHARS)
          throw new Error(
            `${where}: image too large ` +
            `(cap ${MAX_VIEWER_IMAGE_CHARS} characters)`);
        imageChars += entry.image.length;
        if (imageChars > MAX_VIEWER_TOTAL_IMAGE_CHARS)
          throw new Error(
            `views/viewer.json: images too large in total ` +
            `(cap ${MAX_VIEWER_TOTAL_IMAGE_CHARS} characters)`);
        image = entry.image;
      } else {
        image = httpUrlOf(entry.image);
        if (!image)
          throw new Error(
            `${where}: image must be a data:image URI or http(s) URL`);
      }
    }
    const text = typeof entry.text === 'string' ? entry.text : '';
    if (text.length > MAX_VIEWER_TEXT_CHARS)
      throw new Error(
        `${where}: text too large (cap ${MAX_VIEWER_TEXT_CHARS} characters)`);
    if (!image && !text && !passageId)
      throw new Error(`${where}: page has no image, text, or passage`);
    const rawHotspots = entry.hotspots ?? [];
    if (!Array.isArray(rawHotspots))
      throw new Error(`${where}: hotspots must be a list`);
    if (rawHotspots.length > MAX_HOTSPOTS_PER_PAGE)
      throw new Error(
        `${where}: too many hotspots (${rawHotspots.length}, ` +
        `cap ${MAX_HOTSPOTS_PER_PAGE})`);
    const hotspots: ViewerHotspot[] = rawHotspots.map((h, hi) => {
      const hWhere = `${where} hotspot ${hi + 1}`;
      if (!isRec(h)) throw new Error(`${hWhere}: must be an object`);
      const label = typeof h.label === 'string' && h.label.trim()
        ? h.label.trim() : undefined;
      if (!label) throw new Error(`${hWhere}: label required`);
      if (label.length > MAX_HOTSPOT_LABEL_CHARS)
        throw new Error(
          `${hWhere}: label too large ` +
          `(cap ${MAX_HOTSPOT_LABEL_CHARS} characters)`);
      const x = frac(h.x); const y = frac(h.y);
      const w = frac(h.w); const hh = frac(h.h);
      if (x === undefined || y === undefined ||
          w === undefined || hh === undefined ||
          w < MIN_HOTSPOT_FRACTION || hh < MIN_HOTSPOT_FRACTION ||
          x + w > 1.001 || y + hh > 1.001)
        throw new Error(
          `${hWhere}: x/y/w/h must be fractions inside the page ` +
          `with w/h at least ${MIN_HOTSPOT_FRACTION} (touch target)`);
      // Two accepted shapes: the authored package form
      // (goToPassageId / next / prev) and the stored guarded form
      // (action: {type, passageId?}) this function itself emits —
      // a guarded viewer is persisted in the installed library and
      // re-guarded on load, so guard -> JSON -> re-guard must
      // roundtrip (validator NO-GO round 2: it rejected its own
      // output and the picture book silently fell back).
      const stored = isRec(h.action) ? h.action : undefined;
      if (h.action !== undefined && (!stored ||
          (stored.type !== 'goTo' && stored.type !== 'next' &&
           stored.type !== 'prev') ||
          (stored.type === 'goTo' &&
           (typeof stored.passageId !== 'string' ||
            !stored.passageId))))
        throw new Error(
          `${hWhere}: invalid action (needs type goTo with ` +
          'passageId, next, or prev)');
      const actions = [
        typeof h.goToPassageId === 'string' && h.goToPassageId
          ? 'goTo' : null,
        h.next === true ? 'next' : null,
        h.prev === true ? 'prev' : null,
        stored ? stored.type as string : null,
      ].filter(Boolean);
      if (actions.length !== 1)
        throw new Error(
          `${hWhere}: needs exactly one of goToPassageId, next, prev`);
      let action: HotspotAction;
      if (actions[0] === 'goTo') {
        const target = (stored ? stored.passageId
          : h.goToPassageId) as string;
        if (target.length > 500)
          throw new Error(`${hWhere}: invalid goToPassageId`);
        if (passageIds && !passageIds.has(target))
          throw new Error(
            `${hWhere}: unknown goToPassageId ` +
            shortUntrusted(target));
        action = {type: 'goTo', passageId: target};
      } else if (actions[0] === 'next') action = {type: 'next'};
      else action = {type: 'prev'};
      return {label, x, y, w, h: hh, action};
    });
    return {...(passageId ? {passageId} : {}),
      ...(image ? {image} : {}), text, hotspots};
  });
  return {
    sdkVersion: sdkText,
    ...(typeof raw.title === 'string' && raw.title
      ? {title: raw.title.slice(0, 300)} : {}),
    pages,
  };
}

/** Page index a passage opens on (exact page, else the last page
 * at or before it in passage order, else 0). */
export function viewerPageForPassage(
  viewer: ViewerPackage, passageId: string,
  passageOrder?: ReadonlyMap<string, number>,
): number {
  let best = 0; let bestOrder = -1;
  const target = passageOrder?.get(passageId);
  viewer.pages.forEach((p, i) => {
    if (!p.passageId) return;
    if (p.passageId === passageId) { best = i; bestOrder = Infinity; }
    else if (target !== undefined && bestOrder !== Infinity) {
      const o = passageOrder?.get(p.passageId) ?? -1;
      if (o >= 0 && o <= target && o > bestOrder) {
        best = i; bestOrder = o;
      }
    }
  });
  return best;
}

export function clampViewerPage(
  viewer: ViewerPackage, page: number,
): number {
  return Math.min(Math.max(0, Math.floor(page) || 0),
    viewer.pages.length - 1);
}

/** Where a hotspot tap lands: a page index, plus the passage the
 * host progress should move to (the target passage for goTo, the
 * destination page's passage for next/prev). */
export function hotspotDestination(
  viewer: ViewerPackage, page: number, hotspot: ViewerHotspot,
  passageOrder?: ReadonlyMap<string, number>,
): {page: number; passageId?: string} {
  const a = hotspot.action;
  if (a.type === 'goTo')
    return {page: viewerPageForPassage(viewer, a.passageId,
      passageOrder), passageId: a.passageId};
  const next = clampViewerPage(viewer,
    page + (a.type === 'next' ? 1 : -1));
  return {page: next, passageId: viewer.pages[next]?.passageId};
}
