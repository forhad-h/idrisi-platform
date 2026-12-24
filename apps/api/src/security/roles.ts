/**
 * Roles and what each may read (Plan 16, part 1).
 *
 * Every request runs as a viewer: an actor name and one of four roles. Until
 * sign-in arrives (part 2), the viewer is the configured default role; with
 * the dev role switcher on (`API_DEV_ROLE_SWITCHER=true`, never in
 * production) the map's "view as" picker sets it per request through the
 * `x-idrisi-role` header.
 *
 * Reading follows bayt-al-hikma/classification's "no read up": a role sees an
 * entity only if its clearance is at or above the entity's classification.
 */
import { CLASSIFICATION_CODES, canRead } from "bayt-al-hikma/classification";

export const ROLES = ["analyst", "operator", "admin", "auditor"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_HEADER = "x-idrisi-role";
export const ACTOR_HEADER = "x-idrisi-actor";

/**
 * Clearance per role. Analysts stop below SECRET; auditors read the log, not
 * intelligence. Cerbos decides in a running stack (`infra/cerbos/policies/`,
 * see `authz.ts`); this table is the built-in copy for tests and a dev API
 * without Cerbos, and a test against Cerbos keeps the two in agreement.
 */
export const ROLE_CLEARANCE: Readonly<Record<Role, string>> = {
  analyst: "CONFIDENTIAL",
  operator: "SECRET",
  admin: "TOP_SECRET",
  auditor: "UNCLASSIFIED",
};

/** Roles that may change geofences (at or below their clearance), rules and alerts. */
export const WRITERS: readonly Role[] = ["analyst", "operator", "admin"];

/** Roles that may read and verify the audit log. */
export const AUDIT_READERS: readonly Role[] = ["auditor", "admin"];

export interface Viewer {
  readonly actor: string;
  readonly role: Role;
  /** Classification codes this viewer may read (no read up). */
  readonly readable: readonly string[];
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** The classification codes `role` may read, lowest first. */
export function readableClassifications(role: Role): string[] {
  return CLASSIFICATION_CODES.filter((code) => canRead(ROLE_CLEARANCE[role], code));
}

export function viewerFor(role: Role, actor = "anonymous"): Viewer {
  return { actor, role, readable: readableClassifications(role) };
}

export interface ViewerSettings {
  readonly defaultRole: Role;
  /** Dev only: honour the role and actor headers. */
  readonly devRoleSwitcher: boolean;
}

const ACTOR_PATTERN = /^[\w.@-]{1,64}$/;

/** The viewer for one request. Headers count only with the dev switcher on. */
export function viewerFromHeaders(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  settings: ViewerSettings,
): Viewer {
  if (!settings.devRoleSwitcher) return viewerFor(settings.defaultRole);
  const one = (name: string) => {
    const value = headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const role = one(ROLE_HEADER)?.trim().toLowerCase();
  const actor = one(ACTOR_HEADER)?.trim();
  return viewerFor(
    isRole(role) ? role : settings.defaultRole,
    actor && ACTOR_PATTERN.test(actor) ? `dev:${actor}` : "dev",
  );
}

/** The viewer with what `authorizer` (Cerbos in a running stack) allows its role to read. */
export async function resolveViewer(
  viewer: Viewer,
  authorizer: { readable(role: Role): Promise<readonly string[]> },
): Promise<Viewer> {
  return { ...viewer, readable: await authorizer.readable(viewer.role) };
}
