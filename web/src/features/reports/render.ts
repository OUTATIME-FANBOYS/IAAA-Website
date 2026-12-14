import type { Browser, HTTPRequest } from "puppeteer-core";

/**
 * Headless Chromium that prints the event's print page to PDF. It runs on a Vercel function
 * (@sparticuz/chromium) and only ever loads two hosts: this site and the Sanity image CDN.
 * Every other request, including redirects and file: URLs, is aborted (server-side request forgery guard).
 */

const SANITY_CDN_HOST = "cdn.sanity.io";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RENDER_TIMEOUT_MS = 60_000;

export class RenderError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 502,
  ) {
    super(message);
  }
}

/** The print page of one event, on the given site. Throws for a slug that is not a plain slug. */
export function printUrl(siteOrigin: string, slug: string): string {
  if (!SLUG.test(slug)) throw new RenderError("The event has an unusual address (slug) and cannot be printed.", 404);
  return new URL(`/print/events/${slug}`, siteOrigin).toString();
}

/** The site origin the renderer may load: https, or plain http on localhost for local testing. */
export function isAllowedSiteOrigin(siteOrigin: string): boolean {
  try {
    const url = new URL(siteOrigin);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return false;
    return url.protocol === "https:" || (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}

/** True only for the site itself (same host) or the Sanity image CDN over https. data: URLs are inline and allowed. */
export function isAllowedRenderUrl(url: string, siteOrigin: string): boolean {
  if (url.startsWith("data:")) return true;
  let target: URL;
  let site: URL;
  try {
    target = new URL(url);
    site = new URL(siteOrigin);
  } catch {
    return false;
  }
  if (target.username || target.password) return false;
  if (target.protocol === "https:" && target.hostname === SANITY_CDN_HOST) return true;
  return target.protocol === site.protocol && target.host === site.host && isAllowedSiteOrigin(siteOrigin);
}

/** Launches Chromium: the bundled build on Vercel, or a local Chrome when REPORT_CHROME_PATH is set (development only). */
async function launchBrowser(): Promise<Browser> {
  const puppeteer = (await import("puppeteer-core")).default;
  const localChrome = process.env.REPORT_CHROME_PATH;
  if (localChrome) {
    return puppeteer.launch({ executablePath: localChrome, headless: true });
  }
  const chromium = (await import("@sparticuz/chromium")).default;
  return puppeteer.launch({
    args: chromium.args,
    executablePath: await chromium.executablePath(),
    headless: "shell",
  });
}

/** Prints `url` (which must be on the site) to A4 PDF bytes. */
export async function renderPrintPdf(url: string, siteOrigin: string, launch = launchBrowser): Promise<Uint8Array> {
  if (!isAllowedSiteOrigin(siteOrigin) || !isAllowedRenderUrl(url, siteOrigin)) {
    throw new RenderError("The report page is not on this site.", 502);
  }
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on("request", (request: HTTPRequest) => {
      if (isAllowedRenderUrl(request.url(), siteOrigin)) void request.continue();
      else void request.abort("blockedbyclient");
    });
    page.setDefaultNavigationTimeout(RENDER_TIMEOUT_MS);

    const response = await page.goto(url, { waitUntil: "load" });
    if (!response) throw new RenderError("The report page did not load.", 502);
    if (response.status() === 404) throw new RenderError("This event has no published page to print.", 404);
    if (!response.ok()) throw new RenderError("The report page did not load.", 502);

    // Images below the fold are lazy-loaded; make them load before printing. A failed image is skipped.
    await page.evaluate(async () => {
      document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]').forEach((img) => (img.loading = "eager"));
      await document.fonts.ready;
      await Promise.all(
        Array.from(document.images).map((img) =>
          img.complete
            ? null
            : new Promise<void>((resolve) => {
                img.addEventListener("load", () => resolve(), { once: true });
                img.addEventListener("error", () => resolve(), { once: true });
              }),
        ),
      );
    });
    await page.emulateMediaType("print");
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    return new Uint8Array(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}
