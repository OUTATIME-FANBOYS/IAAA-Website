/** Validation of the report request and of the extra files. Pure functions, no network. */

/** Most extra files (images and PDFs) one report can add. */
export const MAX_EXTRA_FILES = 10;
/** Largest extra file. Each one is downloaded again by the function, so the limit also protects its memory. */
export const MAX_EXTRA_BYTES = 10 * 1024 * 1024;
/** The request body only carries ids and is small; anything bigger is not a report request. */
export const MAX_REQUEST_BYTES = 8 * 1024;

/** Sanity document ids: "drafts." is never accepted here (the report is always made from the published event). */
const EVENT_ID = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/;
/** Sanity asset ids: image-<sha1>-<w>x<h>-<ext> or file-<sha1>-<ext>. */
const ASSET_ID = /^(image|file)-[a-f0-9]{40}(?:-\d+x\d+)?-[a-z0-9]+$/;

export type UploadType = "image/jpeg" | "image/png" | "application/pdf";

/** Identifies the real file type from its first bytes, ignoring the file name and any claimed type. */
export function sniffUpload(bytes: Uint8Array): UploadType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && pngSignature.every((b, i) => bytes[i] === b)) return "image/png";
  // "%PDF-" at the very start; files with junk before the header are refused rather than guessed at.
  const pdf = [0x25, 0x50, 0x44, 0x46, 0x2d];
  if (bytes.length >= 5 && pdf.every((b, i) => bytes[i] === b)) return "application/pdf";
  return null;
}

export interface ReportRequest {
  eventId: string;
  extraAssetIds: string[];
}

export type ParseResult = { ok: true; value: ReportRequest } | { ok: false; error: string };

/** Checks the JSON body of POST /api/reports. Anything unexpected is refused with a short reason. */
export function parseReportRequest(body: unknown): ParseResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "The request body must be a JSON object." };
  const { eventId, extraAssetIds = [] } = body as { eventId?: unknown; extraAssetIds?: unknown };

  if (typeof eventId !== "string" || !EVENT_ID.test(eventId) || eventId.startsWith("drafts.")) {
    return { ok: false, error: "eventId must be the id of an event." };
  }
  if (!Array.isArray(extraAssetIds) || extraAssetIds.length > MAX_EXTRA_FILES) {
    return { ok: false, error: `Choose at most ${MAX_EXTRA_FILES} extra files.` };
  }
  if (!extraAssetIds.every((id): id is string => typeof id === "string" && ASSET_ID.test(id))) {
    return { ok: false, error: "extraAssetIds must be Sanity asset ids." };
  }
  if (new Set(extraAssetIds).size !== extraAssetIds.length) {
    return { ok: false, error: "Each extra file can be added once." };
  }
  return { ok: true, value: { eventId, extraAssetIds } };
}
