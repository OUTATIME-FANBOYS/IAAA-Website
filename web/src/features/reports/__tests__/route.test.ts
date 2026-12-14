import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "sk-test-token-0123456789abcdef";
const STUDIO = "https://iaaa.sanity.studio";

type RouteModule = typeof import("@/app/api/reports/route");

/** Loads the route with a project id configured, so the role check actually runs. */
async function loadRoute(): Promise<RouteModule> {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SANITY_PROJECT_ID", "proj123");
  return import("@/app/api/reports/route");
}

function post(body: unknown, { origin = STUDIO, auth = `Bearer ${TOKEN}`, raw }: { origin?: string | null; auth?: string | null; raw?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (origin) headers.origin = origin;
  if (auth) headers.authorization = auth;
  return new Request("https://iaaa.example/api/reports", {
    method: "POST",
    headers,
    body: raw ?? JSON.stringify(body),
  });
}

/** Answers the two Sanity access calls the route makes before anything else. */
function sanityAnswers({ roleNames }: { roleNames: string[] }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/users/me")) return Response.json({ sanityUserId: "user-1" });
    if (url.includes("/access/project/")) {
      return Response.json({ memberships: [{ resourceType: "project", resourceId: "proj123", roleNames }] });
    }
    throw new Error(`unexpected request to ${url}`);
  });
}

describe("POST /api/reports", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("refuses a request from an origin that is not Sanity Studio, before any other check", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { POST } = await loadRoute();
    const res = await POST(post({ eventId: "e1" }, { origin: "https://evil.example" }) as never);
    expect(res.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a request without a Bearer token", async () => {
    const { POST } = await loadRoute();
    const res = await POST(post({ eventId: "e1" }, { auth: null }) as never);
    expect(res.status).toBe(401);
  });

  it("refuses a token that Sanity does not accept", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    const { POST } = await loadRoute();
    const res = await POST(post({ eventId: "e1" }) as never);
    expect(res.status).toBe(401);
  });

  it("refuses a signed-in user who is not an Administrator, and says so", async () => {
    vi.stubGlobal("fetch", sanityAnswers({ roleNames: ["editor"] }));
    const { POST } = await loadRoute();
    const res = await POST(post({ eventId: "e1" }) as never);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Only Administrators can make a report." });
  });

  it("answers 503 when the project is not configured, instead of guessing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SANITY_PROJECT_ID", "");
    vi.resetModules();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { POST } = await import("@/app/api/reports/route");
    const res = await POST(post({ eventId: "e1" }) as never);
    expect(res.status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a bad body for an Administrator, before rendering anything", async () => {
    vi.stubGlobal("fetch", sanityAnswers({ roleNames: ["administrator"] }));
    const { POST } = await loadRoute();

    const notJson = await POST(post(null, { raw: "{not json" }) as never);
    expect(notJson.status).toBe(400);

    const draftId = await POST(post({ eventId: "drafts.e1" }) as never);
    expect(draftId.status).toBe(400);

    const badAsset = await POST(post({ eventId: "e1", extraAssetIds: ["https://evil.example/x.pdf"] }) as never);
    expect(badAsset.status).toBe(400);

    const tooBig = await POST(post(null, { raw: JSON.stringify({ eventId: "e1", pad: "x".repeat(9000) }) }) as never);
    expect(tooBig.status).toBe(413);
  });

  it("answers the browser preflight for Studio, and nothing for other origins", async () => {
    const { OPTIONS } = await loadRoute();
    const ok = await OPTIONS(new Request("https://iaaa.example/api/reports", { method: "OPTIONS", headers: { origin: STUDIO } }) as never);
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(STUDIO);
    expect(ok.headers.get("access-control-allow-headers")).toContain("Authorization");

    const other = await OPTIONS(new Request("https://iaaa.example/api/reports", { method: "OPTIONS", headers: { origin: "https://evil.example" } }) as never);
    expect(other.status).toBe(403);
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});
