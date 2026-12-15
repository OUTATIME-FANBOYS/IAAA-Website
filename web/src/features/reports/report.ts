import { createClient, type SanityClient } from "next-sanity";
import { apiVersion, dataset, projectId } from "@/sanity/lib/client";
import { MAX_EXTRA_BYTES, sniffUpload, type ReportRequest } from "./files";
import { appendExtras, type ExtraFile } from "./pdf";
import { printUrl, RenderError } from "./render";

/** A failure with the HTTP status the API route should answer with. The message is safe to show the Studio user. */
export class ReportError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409 | 422 | 502,
  ) {
    super(message);
  }
}

/** Sanity client that writes as the caller (their own token, already checked to be an Administrator). */
export function createCallerClient(token: string): SanityClient {
  return createClient({ projectId, dataset, apiVersion, token, useCdn: false, perspective: "raw" });
}

export interface ReportDeps {
  client: SanityClient;
  /** The site the report is printed from (the origin the request came to). */
  siteOrigin: string;
  renderPdf: (url: string) => Promise<Uint8Array>;
  fetchAssetBytes: (url: string) => Promise<Uint8Array>;
}

export interface ReportResult {
  assetId: string;
  url: string;
}

type AssetRow = { _id: string; _type: string; url?: string; size?: number; originalFilename?: string };
const ASSET_TYPES = ["sanity.imageAsset", "sanity.fileAsset"];
const FETCH_TIMEOUT_MS = 20_000;

/**
 * Makes the report of one event: the published event page as PDF, with the extra files after it.
 * The PDF is uploaded as a file asset and referenced from the event (reportPdf). A draft of the event
 * gets the same reference, so publishing that draft later does not drop it.
 */
export async function createEventReport(request: ReportRequest, deps: ReportDeps): Promise<ReportResult> {
  const { client } = deps;
  const id = request.eventId;
  const event = await client.fetch<{ slug: string | null; hasDraft: boolean } | null>(
    `*[_id == $id][0]{ "slug": slug.current, "hasDraft": count(*[_id == $draft]) > 0 }`,
    { id, draft: `drafts.${id}` },
  );
  if (!event) throw new ReportError("The event is not published. Publish it, then make the report.", 409);
  if (!event.slug) throw new ReportError("The event needs an address (slug) before its report can be made.", 422);

  const extras = await loadExtras(request.extraAssetIds, deps);

  let base: Uint8Array;
  try {
    base = await deps.renderPdf(printUrl(deps.siteOrigin, event.slug));
  } catch (error) {
    if (error instanceof RenderError) throw new ReportError(error.message, error.status === 404 ? 409 : 502);
    throw error;
  }

  let pdf: Uint8Array;
  try {
    pdf = await appendExtras(base, extras);
  } catch (error) {
    throw new ReportError((error as Error).message, 422);
  }

  const asset = await client.assets.upload("file", Buffer.from(pdf), {
    filename: `${event.slug}-report.pdf`,
    contentType: "application/pdf",
  });

  const fields = {
    reportPdf: { _type: "file", asset: { _type: "reference", _ref: asset._id } },
    reportPdfGeneratedAt: new Date().toISOString(),
  };
  const tx = client.transaction().patch(id, (p) => p.set(fields));
  if (event.hasDraft) tx.patch(`drafts.${id}`, (p) => p.set(fields));
  await tx.commit();

  return { assetId: asset._id, url: asset.url };
}

/** Looks up each extra asset, downloads it from the Sanity CDN and checks its real type and size. */
async function loadExtras(ids: string[], deps: ReportDeps): Promise<ExtraFile[]> {
  if (ids.length === 0) return [];
  const rows = await deps.client.fetch<AssetRow[]>(
    `*[_id in $ids]{ _id, _type, url, size, originalFilename }`,
    { ids },
  );
  const byId = new Map(rows.map((row) => [row._id, row]));

  const extras: ExtraFile[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row || !ASSET_TYPES.includes(row._type) || !row.url) {
      throw new ReportError("One of the extra files was not found. Upload it again.", 422);
    }
    const name = row.originalFilename ?? "extra file";
    if ((row.size ?? Number.POSITIVE_INFINITY) > MAX_EXTRA_BYTES) {
      throw new ReportError(`"${name}" is larger than 10 MB.`, 422);
    }
    const bytes = await deps.fetchAssetBytes(row.url);
    const type = sniffUpload(bytes);
    const isPdfAsset = row._type === "sanity.fileAsset";
    if (!type || (type === "application/pdf") !== isPdfAsset) {
      throw new ReportError(`"${name}" must be a JPEG, PNG or PDF file.`, 422);
    }
    extras.push({ name, type, bytes });
  }
  return extras;
}

/** Downloads an asset from the Sanity image CDN only (never from an address supplied by the caller). */
export async function fetchAssetBytes(url: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.hostname !== "cdn.sanity.io") {
    throw new ReportError("An extra file is not on the Sanity file host.", 422);
  }
  const res = await fetchImpl(target, { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new ReportError("An extra file could not be downloaded. Try again.", 502);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_EXTRA_BYTES) throw new ReportError("An extra file is larger than 10 MB.", 422);
  return bytes;
}
