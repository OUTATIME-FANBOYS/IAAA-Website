/**
 * Server-side check that the caller of POST /api/reports is an Administrator of the Sanity project.
 * The Studio hides the button for other users, but that is not the protection: this check decides.
 *
 * Steps (all with the caller's own token, so nothing here needs an extra secret):
 * 1. GET /users/me, to learn the caller's sanityUserId. A bad or expired token fails here.
 * 2. GET /access/project/{projectId}/users/{sanityUserId}, to read the caller's project roles.
 *    The caller needs the members-read permission for this; Administrators have it.
 * Anything other than a clear "administrator" role on this project is refused (fail closed).
 * The token is never logged or returned.
 */

const USERS_ME_URL = "https://api.sanity.io/v2021-06-07/users/me";
const ACCESS_BASE_URL = "https://api.sanity.io/v2025-07-11/access/project";
const ADMIN_ROLE = "administrator";
const TIMEOUT_MS = 10_000;
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{20,512}$/;

export type AdminCheck =
  | { ok: true; sanityUserId: string }
  | { ok: false; status: 401 | 403 | 503; error: string };

/** The "Authorization: Bearer <token>" value's token part, or null when the header is not in that form. */
export function bearerToken(header: string | null): string | null {
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match && TOKEN_PATTERN.test(match[1]) ? match[1] : null;
}

export async function verifyAdministrator(
  token: string | null,
  { projectId, fetchImpl = fetch }: { projectId: string; fetchImpl?: typeof fetch },
): Promise<AdminCheck> {
  if (!token) return { ok: false, status: 401, error: "Sign in to Sanity Studio to make a report." };
  if (!projectId) return { ok: false, status: 503, error: "The website is not set up for reports." };

  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  try {
    const me = await fetchImpl(USERS_ME_URL, { headers, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (me.status === 401) return { ok: false, status: 401, error: "Your Sanity session is not valid. Reload Studio and try again." };
    if (!me.ok) return unavailable(`users/me returned ${me.status}`);
    const user = (await me.json()) as { sanityUserId?: unknown };
    if (typeof user.sanityUserId !== "string" || !user.sanityUserId) return unavailable("users/me has no sanityUserId");

    const url = `${ACCESS_BASE_URL}/${encodeURIComponent(projectId)}/users/${encodeURIComponent(user.sanityUserId)}`;
    const access = await fetchImpl(url, { headers, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    // 403 means the caller cannot read project members, so they are not an Administrator here.
    if (access.status === 401 || access.status === 403) {
      return { ok: false, status: 403, error: "Only Administrators can make a report." };
    }
    if (!access.ok) return unavailable(`access/project/users returned ${access.status}`);

    const body = (await access.json()) as { memberships?: { resourceType?: unknown; resourceId?: unknown; roleNames?: unknown }[] };
    const isAdmin = (body.memberships ?? []).some(
      (m) =>
        m.resourceType === "project" &&
        m.resourceId === projectId &&
        Array.isArray(m.roleNames) &&
        m.roleNames.includes(ADMIN_ROLE),
    );
    if (!isAdmin) return { ok: false, status: 403, error: "Only Administrators can make a report." };
    return { ok: true, sanityUserId: user.sanityUserId };
  } catch (error) {
    return unavailable((error as Error).name === "TimeoutError" ? "timeout" : "network error");
  }
}

function unavailable(reason: string): AdminCheck {
  // The reason is a fixed phrase from this file (never the token or a response body).
  console.error(`Report: could not check the Administrator role (${reason}).`);
  return { ok: false, status: 503, error: "The role check is unavailable right now. Try again in a few minutes." };
}
