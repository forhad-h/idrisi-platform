/**
 * In-process fan-out: a stream reader publishes batches (track points,
 * alerts), each connected WebSocket subscribes. Every API replica tails the Redis Stream
 * itself, so replicas need no shared state to serve their own clients.
 */
import type { AlertSummary, TrackPoint } from "@idrisi/shared";

export type Listener<T> = (items: readonly T[]) => void;

export class Hub<T> {
  private readonly listeners = new Set<Listener<T>>();

  get size(): number {
    return this.listeners.size;
  }

  subscribe(listener: Listener<T>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(items: readonly T[]): void {
    if (items.length === 0) return;
    for (const listener of this.listeners) listener(items);
  }
}

/** New track points (Plan 08). */
export class TrackHub extends Hub<TrackPoint> {}

/** New alerts (Plan 12). */
export class AlertHub extends Hub<AlertSummary> {}
