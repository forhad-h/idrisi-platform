/**
 * Open alerts and the toasts for new ones (Plan 12). New alerts arrive on
 * the live feed; the list is loaded at start and after each change, so a
 * missed push still shows up. Acknowledging removes an alert from both.
 */
import type { AlertSummary, RuleSummary } from "@idrisi/shared";

export interface AlertsApi {
  listOpen(): Promise<AlertSummary[]>;
  acknowledge(id: string): Promise<AlertSummary>;
  listRules(): Promise<RuleSummary[]>;
  createRule(input: { name: string; geofenceId: string; entityType: string }): Promise<RuleSummary>;
  deleteRule(id: string): Promise<unknown>;
}

export interface AlertsState {
  /** Unacknowledged alerts, newest first. */
  readonly open: readonly AlertSummary[];
  /** New alerts to show as toasts, newest first. */
  readonly toasts: readonly AlertSummary[];
}

/** How many toasts show at once. */
export const MAX_TOASTS = 4;

export function withNewAlert(state: AlertsState, alert: AlertSummary): AlertsState {
  if (state.open.some((a) => a.id === alert.id)) return state;
  return {
    open: [alert, ...state.open],
    toasts: [alert, ...state.toasts.filter((t) => t.id !== alert.id)].slice(0, MAX_TOASTS),
  };
}

export function withoutAlert(state: AlertsState, id: string): AlertsState {
  return {
    open: state.open.filter((a) => a.id !== id),
    toasts: state.toasts.filter((a) => a.id !== id),
  };
}

export function withoutToast(state: AlertsState, id: string): AlertsState {
  return { ...state, toasts: state.toasts.filter((a) => a.id !== id) };
}
