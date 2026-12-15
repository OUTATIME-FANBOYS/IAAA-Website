import { NextResponse, type NextRequest } from "next/server";
import {
  MAX_REQUEST_BYTES,
  ReportError,
  bearerToken,
  createCallerClient,
  createEventReport,
  fetchAssetBytes,
  isAllowedSiteOrigin,
  parseReportRequest,
  renderPrintPdf,
  verifyAdministrator,
} from "@/features/reports";
import { projectId } from "@/sanity/lib/client";

/**
 * POST /api/reports: makes the PDF report of one event (Administrators only, checked here on the server).
 * Called by the "Create report" action in Sanity Studio, which sends the Studio user's token as a Bearer token.
 */
export const runtime = "nodejs";
// Vercel's Hobby (free) plan allows 60 seconds per function. Pro allows 300.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Sanity Studio runs on <name>.sanity.studio (or localhost:3333 in development). Nothing else may call this from a browser.
const STUDIO_ORIGIN = /^https:\/\/[a-z0-9-]+\.sanity\.studio$/;
const LOCAL_STUDIO_ORIGIN = "http://localhost:3333";

function allowedStudioOrigin(origin: string | null): string | null {
  if (!origin) return null;
  return origin === LOCAL_STUDIO_ORIGIN || STUDIO_ORIGIN.test(origin) ? origin : null;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = allowedStudioOrigin(origin);
  if (!allowed) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    Vary: "Origin",
  };
}

function reply(body: unknown, status: number, origin: string | null) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...corsHeaders(origin) } });
}

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin");
  return new NextResponse(null, { status: allowedStudioOrigin(origin) ? 204 : 403, headers: corsHeaders(origin) });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && !allowedStudioOrigin(origin)) return reply({ error: "This site does not accept reports from that origin." }, 403, origin);

  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return reply({ error: "Sign in to Sanity Studio to make a report." }, 401, origin);
  const check = await verifyAdministrator(token, { projectId });
  if (!check.ok) return reply({ error: check.error }, check.status, origin);

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_REQUEST_BYTES) return reply({ error: "The request is too large." }, 413, origin);
    body = JSON.parse(text);
  } catch {
    return reply({ error: "The request is not valid JSON." }, 400, origin);
  }
  const parsed = parseReportRequest(body);
  if (!parsed.ok) return reply({ error: parsed.error }, 400, origin);

  // The renderer only loads this origin and the Sanity CDN, so the origin must be one it accepts.
  const siteOrigin = new URL(request.url).origin;
  if (!isAllowedSiteOrigin(siteOrigin)) return reply({ error: "The report cannot be made from this address." }, 500, origin);

  try {
    const result = await createEventReport(parsed.value, {
      client: createCallerClient(token),
      siteOrigin,
      renderPdf: (url) => renderPrintPdf(url, siteOrigin),
      fetchAssetBytes: (url) => fetchAssetBytes(url),
    });
    return reply({ ok: true, ...result }, 200, origin);
  } catch (error) {
    if (error instanceof ReportError) return reply({ error: error.message }, error.status, origin);
    // Log the error type only: messages and request data are not written to the logs.
    console.error("Report: making the report failed:", (error as Error).name);
    return reply({ error: "The report could not be made. Try again." }, 500, origin);
  }
}
