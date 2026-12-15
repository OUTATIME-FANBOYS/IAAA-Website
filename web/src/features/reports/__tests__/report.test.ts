import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import type { SanityClient } from "next-sanity";
import { describe, expect, it, vi } from "vitest";
import { MAX_EXTRA_BYTES } from "../files";
import { createEventReport, fetchAssetBytes, ReportError } from "../report";
import { RenderError } from "../render";

const SITE = "https://iaaa.example";
const png = new Uint8Array(readFileSync(path.join(__dirname, "fixtures", "tiny.png")));
const IMAGE_ID = `image-${"c".repeat(40)}-1x1-png`;
const IMAGE_URL = "https://cdn.sanity.io/images/proj/production/c-1x1.png";

async function basePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([300, 400]);
  return doc.save();
}

type Event = { slug: string | null; hasDraft: boolean } | null;

/** Sanity client stand-in: answers the event lookup and the asset lookup, records uploads and patches. */
function fakeClient({ event, assets = [] }: { event: Event; assets?: unknown[] }) {
  const patched: { id: string; fields: Record<string, unknown> }[] = [];
  const tx = {
    patch: vi.fn((id: string, build: (p: { set: (f: Record<string, unknown>) => unknown }) => unknown) => {
      build({
        set: (fields) => {
          patched.push({ id, fields });
          return {};
        },
      });
      return tx;
    }),
    commit: vi.fn(async () => ({})),
  };
  const client = {
    fetch: vi.fn(async (query: string) => (query.includes("count(*[_id == $draft])") ? event : assets)),
    assets: {
      upload: vi.fn(async () => ({ _id: "file-" + "d".repeat(40) + "-pdf", url: "https://cdn.sanity.io/files/proj/production/r.pdf" })),
    },
    transaction: vi.fn(() => tx),
  };
  return { client: client as unknown as SanityClient, raw: client, tx, patched };
}

function deps(overrides: Partial<Parameters<typeof createEventReport>[1]> & { client: SanityClient }) {
  return {
    siteOrigin: SITE,
    renderPdf: vi.fn(async () => basePdf()),
    fetchAssetBytes: vi.fn(async () => png),
    ...overrides,
  };
}

describe("createEventReport", () => {
  it("refuses an event that is not published", async () => {
    const { client } = fakeClient({ event: null });
    await expect(createEventReport({ eventId: "e1", extraAssetIds: [] }, deps({ client }))).rejects.toMatchObject({
      status: 409,
    });
  });

  it("refuses an event without a slug, because its print page cannot be found", async () => {
    const { client } = fakeClient({ event: { slug: null, hasDraft: false } });
    await expect(createEventReport({ eventId: "e1", extraAssetIds: [] }, deps({ client }))).rejects.toMatchObject({
      status: 422,
    });
  });

  it("prints the published event page, uploads the PDF and references it from the event", async () => {
    const { client, raw, patched } = fakeClient({ event: { slug: "elephants", hasDraft: false } });
    const d = deps({ client });
    const result = await createEventReport({ eventId: "e1", extraAssetIds: [] }, d);

    expect(d.renderPdf).toHaveBeenCalledWith("https://iaaa.example/print/events/elephants");
    expect(raw.assets.upload).toHaveBeenCalledWith(
      "file",
      expect.any(Buffer),
      expect.objectContaining({ contentType: "application/pdf", filename: "elephants-report.pdf" }),
    );
    expect(patched).toEqual([
      {
        id: "e1",
        fields: expect.objectContaining({
          reportPdf: { _type: "file", asset: { _type: "reference", _ref: "file-" + "d".repeat(40) + "-pdf" } },
          reportPdfGeneratedAt: expect.any(String),
        }),
      },
    ]);
    expect(result).toEqual({ assetId: "file-" + "d".repeat(40) + "-pdf", url: "https://cdn.sanity.io/files/proj/production/r.pdf" });
  });

  it("also updates the draft when there is one, so publishing it later keeps the report", async () => {
    const { client, patched } = fakeClient({ event: { slug: "elephants", hasDraft: true } });
    await createEventReport({ eventId: "e1", extraAssetIds: [] }, deps({ client }));
    expect(patched.map((p) => p.id)).toEqual(["e1", "drafts.e1"]);
  });

  it("adds the extra images to the PDF it uploads", async () => {
    const { client, raw } = fakeClient({
      event: { slug: "elephants", hasDraft: false },
      assets: [{ _id: IMAGE_ID, _type: "sanity.imageAsset", url: IMAGE_URL, size: 500, originalFilename: "p.png" }],
    });
    const d = deps({ client });
    await createEventReport({ eventId: "e1", extraAssetIds: [IMAGE_ID] }, d);
    expect(d.fetchAssetBytes).toHaveBeenCalledWith(IMAGE_URL);
    const uploaded = (raw.assets.upload.mock.calls[0] as unknown[])[1] as Buffer;
    const doc = await PDFDocument.load(new Uint8Array(uploaded));
    expect(doc.getPageCount()).toBe(2);
  });

  it("refuses an extra file that is not in Sanity", async () => {
    const { client, raw } = fakeClient({ event: { slug: "elephants", hasDraft: false }, assets: [] });
    await expect(
      createEventReport({ eventId: "e1", extraAssetIds: [IMAGE_ID] }, deps({ client })),
    ).rejects.toBeInstanceOf(ReportError);
    expect(raw.assets.upload).not.toHaveBeenCalled();
  });

  it("refuses an extra whose real type does not match its asset type", async () => {
    const { client } = fakeClient({
      event: { slug: "elephants", hasDraft: false },
      assets: [{ _id: IMAGE_ID, _type: "sanity.imageAsset", url: IMAGE_URL, size: 500 }],
    });
    const d = deps({ client, fetchAssetBytes: vi.fn(async () => new TextEncoder().encode("%PDF-1.4 x")) });
    await expect(createEventReport({ eventId: "e1", extraAssetIds: [IMAGE_ID] }, d)).rejects.toMatchObject({ status: 422 });
  });

  it("refuses an extra over the size limit without downloading it", async () => {
    const { client } = fakeClient({
      event: { slug: "elephants", hasDraft: false },
      assets: [{ _id: IMAGE_ID, _type: "sanity.imageAsset", url: IMAGE_URL, size: MAX_EXTRA_BYTES + 1 }],
    });
    const d = deps({ client });
    await expect(createEventReport({ eventId: "e1", extraAssetIds: [IMAGE_ID] }, d)).rejects.toMatchObject({ status: 422 });
    expect(d.fetchAssetBytes).not.toHaveBeenCalled();
  });

  it("uploads nothing and writes nothing when Chromium cannot print the page", async () => {
    const { client, raw, tx } = fakeClient({ event: { slug: "elephants", hasDraft: false } });
    const d = deps({
      client,
      renderPdf: vi.fn(async () => {
        throw new RenderError("The report page did not load.", 502);
      }),
    });
    await expect(createEventReport({ eventId: "e1", extraAssetIds: [] }, d)).rejects.toMatchObject({ status: 502 });
    expect(raw.assets.upload).not.toHaveBeenCalled();
    expect(tx.commit).not.toHaveBeenCalled();
  });

  it("maps a page that is not published (404 from the print page) to 409", async () => {
    const { client } = fakeClient({ event: { slug: "elephants", hasDraft: false } });
    const d = deps({
      client,
      renderPdf: vi.fn(async () => {
        throw new RenderError("This event has no published page to print.", 404);
      }),
    });
    await expect(createEventReport({ eventId: "e1", extraAssetIds: [] }, d)).rejects.toMatchObject({ status: 409 });
  });
});

describe("fetchAssetBytes", () => {
  it("downloads only from the Sanity file host over https", async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(png)));
    const bytes = await fetchAssetBytes(IMAGE_URL, fetchImpl as unknown as typeof fetch);
    expect(bytes.length).toBe(png.length);
    await expect(fetchAssetBytes("https://evil.example/a.png", fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({
      status: 422,
    });
    await expect(fetchAssetBytes("http://cdn.sanity.io/a.png", fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({
      status: 422,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("refuses a download larger than the limit", async () => {
    const big = new Uint8Array(MAX_EXTRA_BYTES + 1);
    const fetchImpl = vi.fn(async () => new Response(big));
    await expect(fetchAssetBytes(IMAGE_URL, fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({ status: 422 });
  });
});
