"use client";

import type { GeofenceSummary } from "@idrisi/shared";
import { useState } from "react";

export interface GeofencePanelProps {
  readonly geofences: readonly GeofenceSummary[];
  readonly inside: ReadonlyMap<string, number>;
  readonly drawing: boolean;
  readonly corners: number;
  readonly error: string | null;
  onStart(): void;
  onCancel(): void;
  onSave(name: string): void;
  onDelete(id: string): void;
  /** Geofences with an active alert rule (Plan 12). */
  readonly alerting: ReadonlySet<string>;
  onToggleAlerting(geofence: GeofenceSummary): void;
}

/** Lists the geofences with their aircraft counts, and drives drawing a new one. */
export function GeofencePanel(props: GeofencePanelProps) {
  const [name, setName] = useState("");
  const canSave = props.corners >= 3 && name.trim() !== "";
  return (
    <section className="panel geofences" aria-label="Geofences" data-testid="geofences">
      <h2>Geofences</h2>
      {props.geofences.length === 0 && !props.drawing && <p className="muted">None yet.</p>}
      <ul>
        {props.geofences.map((g) => (
          <li key={g.id} data-testid="geofence">
            <span className="name">{g.name}</span>
            <span className="count" data-testid="geofence-inside">
              {props.inside.get(g.id) ?? 0} aircraft inside
            </span>
            <button
              type="button"
              className={props.alerting.has(g.id) ? "alerting on" : "alerting"}
              aria-pressed={props.alerting.has(g.id)}
              title="Alert when an aircraft enters"
              onClick={() => props.onToggleAlerting(g)}
            >
              {props.alerting.has(g.id) ? "Alerting" : "Alert on entry"}
            </button>
            <button
              type="button"
              aria-label={`Delete ${g.name}`}
              onClick={() => props.onDelete(g.id)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      {props.drawing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSave) return;
            props.onSave(name.trim());
            setName("");
          }}
        >
          <p className="muted">
            Click the map to add corners ({props.corners} so far, at least 3).
          </p>
          <input
            aria-label="Geofence name"
            placeholder="Name"
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="row">
            <button type="submit" disabled={!canSave}>
              Save
            </button>
            <button type="button" onClick={props.onCancel}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={props.onStart}>
          Draw geofence
        </button>
      )}
      {props.error && <p className="status error">{props.error}</p>}
    </section>
  );
}
