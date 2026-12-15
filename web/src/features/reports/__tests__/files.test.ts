import { describe, expect, it } from "vitest";
import { MAX_EXTRA_FILES, parseReportRequest, sniffUpload } from "../files";

const ASSET = `image-${"a".repeat(40)}-800x600-jpg`;
const PDF_ASSET = `file-${"b".repeat(40)}-pdf`;

describe("sniffUpload", () => {
  it("recognises JPEG, PNG and PDF by their first bytes", () => {
    expect(sniffUpload(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("image/jpeg");
    expect(sniffUpload(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffUpload(new TextEncoder().encode("%PDF-1.7\n"))).toBe("application/pdf");
  });

  it("refuses WebP, HTML and other data, whatever the name says", () => {
    expect(sniffUpload(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBeNull();
    expect(sniffUpload(new TextEncoder().encode("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffUpload(new Uint8Array([0xff, 0xd8]))).toBeNull(); // too short to be a JPEG
    expect(sniffUpload(new Uint8Array())).toBeNull();
  });

  it("refuses a PDF header that is not at the very start", () => {
    expect(sniffUpload(new TextEncoder().encode("junk %PDF-1.4"))).toBeNull();
  });
});

describe("parseReportRequest", () => {
  it("accepts an event id and asset ids", () => {
    expect(parseReportRequest({ eventId: "abc-123", extraAssetIds: [ASSET, PDF_ASSET] })).toEqual({
      ok: true,
      value: { eventId: "abc-123", extraAssetIds: [ASSET, PDF_ASSET] },
    });
  });

  it("treats the extra files as optional", () => {
    expect(parseReportRequest({ eventId: "abc" })).toEqual({ ok: true, value: { eventId: "abc", extraAssetIds: [] } });
  });

  it("refuses draft ids, so a report is always made from the published event", () => {
    expect(parseReportRequest({ eventId: "drafts.abc" }).ok).toBe(false);
  });

  it("refuses ids with path or query characters", () => {
    for (const eventId of ["../x", "a/b", "a?b=1", "", " ", "x".repeat(200)]) {
      expect(parseReportRequest({ eventId }).ok).toBe(false);
    }
  });

  it("refuses too many extra files and duplicates", () => {
    const many = Array.from({ length: MAX_EXTRA_FILES + 1 }, (_, i) => `image-${i.toString(16).padStart(40, "0")}-jpg`);
    expect(parseReportRequest({ eventId: "abc", extraAssetIds: many }).ok).toBe(false);
    expect(parseReportRequest({ eventId: "abc", extraAssetIds: [ASSET, ASSET] })).toEqual({
      ok: false,
      error: "Each extra file can be added once.",
    });
  });

  it("refuses asset ids that are not Sanity asset ids", () => {
    expect(parseReportRequest({ eventId: "abc", extraAssetIds: ["https://evil.example/x.pdf"] }).ok).toBe(false);
    expect(parseReportRequest({ eventId: "abc", extraAssetIds: [42] }).ok).toBe(false);
  });

  it("refuses bodies that are not objects", () => {
    expect(parseReportRequest(null).ok).toBe(false);
    expect(parseReportRequest(["abc"]).ok).toBe(false);
    expect(parseReportRequest("abc").ok).toBe(false);
  });
});
