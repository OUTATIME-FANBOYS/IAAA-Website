import { PDFDocument } from "pdf-lib";
import type { UploadType } from "./files";

/** An extra file that was already checked (type by its first bytes, size). */
export interface ExtraFile {
  name: string;
  type: UploadType;
  bytes: Uint8Array;
}

/** A4 in PostScript points, and the margin around an image page. */
const A4 = { width: 595.28, height: 841.89 };
const IMAGE_MARGIN = 36;

/**
 * Adds the extra files after the rendered report, in the order given: each image on its own A4 page
 * (scaled down to fit, never up), each PDF's pages as they are.
 * Throws with the file name when a file cannot be read (for example an encrypted PDF).
 */
export async function appendExtras(report: Uint8Array, extras: ExtraFile[]): Promise<Uint8Array> {
  const out = await PDFDocument.load(report);
  for (const extra of extras) {
    try {
      if (extra.type === "application/pdf") {
        const source = await PDFDocument.load(extra.bytes);
        const pages = await out.copyPages(source, source.getPageIndices());
        pages.forEach((page) => out.addPage(page));
      } else {
        const image = extra.type === "image/png" ? await out.embedPng(extra.bytes) : await out.embedJpg(extra.bytes);
        const page = out.addPage([A4.width, A4.height]);
        const maxWidth = A4.width - IMAGE_MARGIN * 2;
        const maxHeight = A4.height - IMAGE_MARGIN * 2;
        const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        page.drawImage(image, {
          x: (A4.width - width) / 2,
          y: (A4.height - height) / 2,
          width,
          height,
        });
      }
    } catch {
      throw new Error(`"${extra.name}" could not be added to the report. Check that it is a valid, unlocked file.`);
    }
  }
  return out.save();
}
