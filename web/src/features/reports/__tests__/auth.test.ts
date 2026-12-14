import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bearerToken, verifyAdministrator } from "../auth";

const PROJECT = "proj123";
const TOKEN = "sk-test-token-0123456789abcdef";

/** Builds a fetch mock answering /users/me and the project access endpoint. */
function sanityFetch({
  me = { status: 200, body: { sanityUserId: "user-1" } },
  access = { status: 200, body: { memberships: [] } },
}: {
  me?: { status: number; body?: unknown } | "reject";
  access?: { status: number; body?: unknown } | "reject";
}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const answer = url.includes("/users/me") ? me : access;
    if (answer === "reject") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status });
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const adminMembership = { memberships: [{ resourceType: "project", resourceId: PROJECT, roleNames: ["administrator"] }] };
const editorMembership = { memberships: [{ resourceType: "project", resourceId: PROJECT, roleNames: ["editor"] }] };

describe("bearerToken", () => {
  it("reads a Bearer token and refuses other shapes", () => {
    expect(bearerToken(`Bearer ${TOKEN}`)).toBe(TOKEN);
    expect(bearerToken(`bearer ${TOKEN}`)).toBe(TOKEN);
    expect(bearerToken(`Basic ${TOKEN}`)).toBeNull();
    expect(bearerToken(`Bearer short`)).toBeNull();
    expect(bearerToken(`Bearer a b`)).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });
});

describe("verifyAdministrator", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it("refuses without a token and does not call Sanity", async () => {
    const fetchImpl = sanityFetch({});
    const result = await verifyAdministrator(null, { projectId: PROJECT, fetchImpl });
    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses when the project id is not configured", async () => {
    const result = await verifyAdministrator(TOKEN, { projectId: "", fetchImpl: sanityFetch({}) });
    expect(result).toMatchObject({ ok: false, status: 503 });
  });

  it("accepts an Administrator of this project and sends the caller's token", async () => {
    const fetchImpl = sanityFetch({ access: { status: 200, body: adminMembership } });
    const result = await verifyAdministrator(TOKEN, { projectId: PROJECT, fetchImpl });
    expect(result).toEqual({ ok: true, sanityUserId: "user-1" });
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0][0]).toBe("https://api.sanity.io/v2021-06-07/users/me");
    expect(calls[1][0]).toBe(`https://api.sanity.io/v2025-07-11/access/project/${PROJECT}/users/user-1`);
    expect(calls[1][1].headers).toEqual(expect.objectContaining({ Authorization: `Bearer ${TOKEN}` }));
  });

  it("refuses an Editor (no administrator role)", async () => {
    const result = await verifyAdministrator(TOKEN, {
      projectId: PROJECT,
      fetchImpl: sanityFetch({ access: { status: 200, body: editorMembership } }),
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses an administrator role on a different project", async () => {
    const otherProject = { memberships: [{ resourceType: "project", resourceId: "other", roleNames: ["administrator"] }] };
    const result = await verifyAdministrator(TOKEN, {
      projectId: PROJECT,
      fetchImpl: sanityFetch({ access: { status: 200, body: otherProject } }),
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses an administrator role at organisation level only", async () => {
    const orgOnly = { memberships: [{ resourceType: "organization", resourceId: "org", roleNames: ["administrator"] }] };
    const result = await verifyAdministrator(TOKEN, {
      projectId: PROJECT,
      fetchImpl: sanityFetch({ access: { status: 200, body: orgOnly } }),
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses an expired or invalid token (401 from users/me)", async () => {
    const result = await verifyAdministrator(TOKEN, {
      projectId: PROJECT,
      fetchImpl: sanityFetch({ me: { status: 401 } }),
    });
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it("refuses when the caller cannot read project members (403)", async () => {
    const result = await verifyAdministrator(TOKEN, {
      projectId: PROJECT,
      fetchImpl: sanityFetch({ access: { status: 403 } }),
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it("fails closed when Sanity is unreachable or answers with a server error", async () => {
    expect(
      await verifyAdministrator(TOKEN, { projectId: PROJECT, fetchImpl: sanityFetch({ me: "reject" }) }),
    ).toMatchObject({ ok: false, status: 503 });
    expect(
      await verifyAdministrator(TOKEN, { projectId: PROJECT, fetchImpl: sanityFetch({ access: { status: 500 } }) }),
    ).toMatchObject({ ok: false, status: 503 });
  });

  it("fails closed when users/me gives no user id", async () => {
    const result = await verifyAdministrator(TOKEN, {
      projectId: PROJECT,
      fetchImpl: sanityFetch({ me: { status: 200, body: {} } }),
    });
    expect(result).toMatchObject({ ok: false, status: 503 });
  });

  it("never puts the token in the result or in the logs", async () => {
    const result = await verifyAdministrator(TOKEN, {
      projectId: PROJECT,
      fetchImpl: sanityFetch({ access: { status: 403 } }),
    });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    const logged = (console.error as unknown as ReturnType<typeof vi.fn>).mock.calls.flat().join(" ");
    expect(logged).not.toContain(TOKEN);
  });
});
