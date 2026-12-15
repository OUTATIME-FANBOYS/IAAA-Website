import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { appendExtras } from "../pdf";

const FIXTURES = path.join(__dirname, "fixtures");
const png = new Uint8Array(readFileSync(path.join(FIXTURES, "tiny.png")));
const jpg = new Uint8Array(readFileSync(path.join(FIXTURES, "tiny.jpg")));

/** A report stand-in: a PDF with the given number of blank pages. */
async function pdfWithPages(count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([300, 400]);
  return doc.save();
}

async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount();
}

describe("appendExtras", () => {
  it("returns the report unchanged when there are no extras", async () => {
    const report = await pdfWithPages(2);
    expect(await pageCount(await appendExtras(report, []))).toBe(2);
  });

  it("adds each image on its own A4 page and each PDF's pages after the report", async () => {
    const report = await pdfWithPages(2);
    const extraPdf = await pdfWithPages(3);
    const out = await appendExtras(report, [
      { name: "photo.png", type: "image/png", bytes: png },
      { name: "photo.jpg", type: "image/jpeg", bytes: jpg },
      { name: "press.pdf", type: "application/pdf", bytes: extraPdf },
    ]);
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2 + 1 + 1 + 3);
    const imagePage = doc.getPage(2);
    expect(imagePage.getWidth()).toBeCloseTo(595.28, 1);
    expect(imagePage.getHeight()).toBeCloseTo(841.89, 1);
  });

  it("names the file that cannot be read, instead of failing silently", async () => {
    const report = await pdfWithPages(1);
    const garbage = new TextEncoder().encode("%PDF-1.4 not really a pdf");
    await expect(
      appendExtras(report, [{ name: "broken.pdf", type: "application/pdf", bytes: garbage }]),
    ).rejects.toThrow('"broken.pdf" could not be added to the report');
  });
});
