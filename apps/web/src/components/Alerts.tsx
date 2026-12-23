"use client";

import type { AlertSummary } from "@idrisi/shared";
import { useEffect } from "react";

/** How long a toast stays before it hides (the alert stays in the list). */
const TOAST_MS = 10_000;

function Toast(props: {
  alert: AlertSummary;
  onAcknowledge(id: string): void;
  onDismiss(id: string): void;
}) {
  const { alert, onDismiss } = props;
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(alert.id), TOAST_MS);
    return () => clearTimeout(timer);
  }, [alert.id, onDismiss]);
  return (
    <div className={`toast ${alert.severity}`} role="alert" data-testid="alert-toast">
      <span className="message">{alert.message}</span>
      <button type="button" onClick={() => props.onAcknowledge(alert.id)}>
        Acknowledge
      </button>
      <button type="button" aria-label="Hide" onClick={() => onDismiss(alert.id)}>
        ×
      </button>
    </div>
  );
}

export function AlertToasts(props: {
  toasts: readonly AlertSummary[];
  onAcknowledge(id: string): void;
  onDismiss(id: string): void;
}) {
  if (props.toasts.length === 0) return null;
  return (
    <div className="toasts" aria-live="polite">
      {props.toasts.map((alert) => (
        <Toast
          key={alert.id}
          alert={alert}
          onAcknowledge={props.onAcknowledge}
          onDismiss={props.onDismiss}
        />
      ))}
    </div>
  );
}

/** The open alerts: a count in the status panel that opens the list. */
export function AlertList(props: {
  open: readonly AlertSummary[];
  expanded: boolean;
  onToggle(): void;
  onAcknowledge(id: string): void;
}) {
  return (
    <div className="alert-list">
      <button
        type="button"
        className={props.open.length > 0 ? "alert-count active" : "alert-count"}
        data-testid="alert-count"
        onClick={props.onToggle}
      >
        {props.open.length} open alert{props.open.length === 1 ? "" : "s"}
      </button>
      {props.expanded && props.open.length > 0 && (
        <ul>
          {props.open.map((a) => (
            <li key={a.id} className={a.severity}>
              <span>{a.message}</span>
              <button type="button" onClick={() => props.onAcknowledge(a.id)}>
                Acknowledge
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
