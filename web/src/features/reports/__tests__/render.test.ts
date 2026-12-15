import { describe, expect, it, vi } from "vitest";
import type { Browser } from "puppeteer-core";
import { isAllowedRenderUrl, isAllowedSiteOrigin, printUrl, renderPrintPdf, RenderError } from "../render";

const SITE = "https://iaaa.example";

describe("printUrl", () => {
  it("builds the print page address on the site", () => {
    expect(printUrl(SITE, "great-elephant-migration")).toBe("https://iaaa.example/print/events/great-elephant-migration");
  });

  it("refuses a slug that is not a plain slug", () => {
    for (const slug of ["../admin", "a/b", "Upper", "a?x=1", "", "a--b-", "a b"]) {
      expect(() => printUrl(SITE, slug)).toThrow(RenderError);
    }
  });
});

describe("isAllowedSiteOrigin", () => {
  it("accepts https origins and localhost over http", () => {
    expect(isAllowedSiteOrigin("https://iaaa.example")).toBe(true);
    expect(isAllowedSiteOrigin("http://localhost:3000")).toBe(true);
  });

  it("refuses other http origins, paths, credentials and garbage", () => {
    expect(isAllowedSiteOrigin("http://iaaa.example")).toBe(false);
    expect(isAllowedSiteOrigin("https://iaaa.example/some/path")).toBe(false);
    expect(isAllowedSiteOrigin("https://user:pw@iaaa.example")).toBe(false);
    expect(isAllowedSiteOrigin("file:///etc")).toBe(false);
    expect(isAllowedSiteOrigin("not a url")).toBe(false);
  });
});

describe("isAllowedRenderUrl", () => {
  it("allows the site itself and the Sanity image CDN", () => {
    expect(isAllowedRenderUrl("https://iaaa.example/print/events/x", SITE)).toBe(true);
    expect(isAllowedRenderUrl("https://iaaa.example/_next/static/a.css", SITE)).toBe(true);
    expect(isAllowedRenderUrl("https://cdn.sanity.io/images/p/d/a-1x1.jpg", SITE)).toBe(true);
    expect(isAllowedRenderUrl("data:image/png;base64,AAAA", SITE)).toBe(true);
  });

  it("refuses other hosts, lookalike hosts, other schemes and embedded credentials", () => {
    expect(isAllowedRenderUrl("https://evil.example/x", SITE)).toBe(false);
    expect(isAllowedRenderUrl("https://iaaa.example.evil.example/x", SITE)).toBe(false);
    expect(isAllowedRenderUrl("https://cdn.sanity.io.evil.example/x", SITE)).toBe(false);
    expect(isAllowedRenderUrl("http://iaaa.example/x", SITE)).toBe(false);
    expect(isAllowedRenderUrl("file:///etc/passwd", SITE)).toBe(false);
    expect(isAllowedRenderUrl("http://169.254.169.254/latest/meta-data", SITE)).toBe(false);
    expect(isAllowedRenderUrl("https://user:pw@iaaa.example/x", SITE)).toBe(false);
    expect(isAllowedRenderUrl("not a url", SITE)).toBe(false);
  });
});

/** A stand-in for the Chromium browser: records the request handler and the calls made. */
function fakeBrowser({ status = 200, ok = true }: { status?: number; ok?: boolean } = {}) {
  let onRequest: ((request: unknown) => void) | undefined;
  const page = {
    setRequestInterception: vi.fn(async () => undefined),
    on: vi.fn((event: string, handler: (request: unknown) => void) => {
      if (event === "request") onRequest = handler;
    }),
    setDefaultNavigationTimeout: vi.fn(),
    goto: vi.fn(async () => ({ status: () => status, ok: () => ok })),
    evaluate: vi.fn(async () => undefined),
    emulateMediaType: vi.fn(async () => undefined),
    pdf: vi.fn(async () => new Uint8Array([0x25, 0x50, 0x44, 0x46])),
  };
  const browser = {
    newPage: vi.fn(async () => page),
    close: vi.fn(async () => undefined),
  };
  return {
    browser,
    page,
    /** Simulates the browser asking for a URL, and returns what the renderer did with it. */
    request(url: string) {
      const request = { url: () => url, continue: vi.fn(async () => undefined), abort: vi.fn(async () => undefined) };
      onRequest?.(request);
      return request;
    },
    launch: async () => browser as unknown as Browser,
  };
}

describe("renderPrintPdf", () => {
  it("refuses to start for a page that is not on the site, without launching Chromium", async () => {
    const launch = vi.fn();
    await expect(renderPrintPdf("https://evil.example/print/events/x", SITE, launch as never)).rejects.toThrow(RenderError);
    expect(launch).not.toHaveBeenCalled();
  });

  it("lets the page load its own assets and the Sanity CDN, and aborts everything else", async () => {
    const fake = fakeBrowser();
    await renderPrintPdf(printUrl(SITE, "x"), SITE, fake.launch);

    expect(fake.request("https://iaaa.example/_next/static/chunk.js").continue).toHaveBeenCalled();
    expect(fake.request("https://cdn.sanity.io/images/p/d/a.jpg").continue).toHaveBeenCalled();
    expect(fake.request("data:image/gif;base64,R0lGOD").continue).toHaveBeenCalled();

    const blocked = fake.request("http://169.254.169.254/latest/meta-data/");
    expect(blocked.abort).toHaveBeenCalledWith("blockedbyclient");
    expect(blocked.continue).not.toHaveBeenCalled();
    expect(fake.request("https://evil.example/collect").abort).toHaveBeenCalled();
    expect(fake.request("file:///etc/passwd").abort).toHaveBeenCalled();
  });

  it("returns the PDF from a print-media render and always closes the browser", async () => {
    const fake = fakeBrowser();
    const pdf = await renderPrintPdf(printUrl(SITE, "x"), SITE, fake.launch);
    expect(Array.from(pdf)).toEqual([0x25, 0x50, 0x44, 0x46]);
    expect(fake.page.emulateMediaType).toHaveBeenCalledWith("print");
    expect(fake.page.pdf).toHaveBeenCalledWith(expect.objectContaining({ printBackground: true, preferCSSPageSize: true }));
    expect(fake.browser.close).toHaveBeenCalledTimes(1);
  });

  it("reports a missing published event as 404", async () => {
    const fake = fakeBrowser({ status: 404, ok: false });
    const error = await renderPrintPdf(printUrl(SITE, "x"), SITE, fake.launch).catch((e) => e);
    expect(error).toBeInstanceOf(RenderError);
    expect(error.status).toBe(404);
    expect(fake.browser.close).toHaveBeenCalledTimes(1);
  });

  it("reports a failed page load as 502 and still closes the browser", async () => {
    const fake = fakeBrowser({ status: 500, ok: false });
    const error = await renderPrintPdf(printUrl(SITE, "x"), SITE, fake.launch).catch((e) => e);
    expect(error).toBeInstanceOf(RenderError);
    expect(error.status).toBe(502);
    expect(fake.browser.close).toHaveBeenCalledTimes(1);
  });
});
