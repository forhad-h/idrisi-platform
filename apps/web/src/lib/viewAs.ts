/**
 * Dev-only "view as" (Plan 16). The picked role is kept for the browser tab
 * and sent as `x-idrisi-role` on every API call; the API honours it only when
 * started with `API_DEV_ROLE_SWITCHER=true`. Sign-in replaces this later.
 */
export const VIEW_AS_ROLES = ["analyst", "operator", "admin", "auditor"] as const;
export type ViewAsRole = (typeof VIEW_AS_ROLES)[number];

const KEY = "idrisi.viewAs";

export function isViewAsRole(value: unknown): value is ViewAsRole {
  return typeof value === "string" && (VIEW_AS_ROLES as readonly string[]).includes(value);
}

export function getViewAs(): ViewAsRole | null {
  if (typeof sessionStorage === "undefined") return null;
  const value = sessionStorage.getItem(KEY);
  return isViewAsRole(value) ? value : null;
}

export function setViewAs(role: ViewAsRole): void {
  sessionStorage.setItem(KEY, role);
}

/** Headers for an API call: the role, when one is picked. */
export function viewAsHeaders(): Record<string, string> {
  const role = getViewAs();
  return role ? { "x-idrisi-role": role } : {};
}
