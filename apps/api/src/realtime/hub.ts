/**
 * In-process fan-out: the stream reader publishes batches of points, each
 * connected WebSocket subscribes. Every API replica tails the Redis Stream
 * itself, so replicas need no shared state to serve their own clients.
 */
import type { TrackPoint } from "@idrisi/shared";

export type TrackListener = (points: readonly TrackPoint[]) => void;

export class TrackHub {
  private readonly listeners = new Set<TrackListener>();

  get size(): number {
    return this.listeners.size;
  }

  subscribe(listener: TrackListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(points: readonly TrackPoint[]): void {
    if (points.length === 0) return;
    for (const listener of this.listeners) listener(points);
  }
}
