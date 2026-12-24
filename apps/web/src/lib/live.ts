/**
 * The browser side of the API's live feed (Plan 08): a WebSocket to
 * `/ws/tracks` that reconnects by itself, waiting 1 s, 2 s, 4 s … up to
 * 15 s between tries.
 */
import type { AlertSummary, LiveMessage, TrackPoint } from "@idrisi/shared";

import { getViewAs } from "./viewAs";

/** The API's live feed path (`apps/api/src/realtime/gateway.ts`). */
const LIVE_TRACKS_PATH = "/ws/tracks";

export interface LiveHandlers {
  onOpen(): void;
  onPoints(points: readonly TrackPoint[]): void;
  /** A new alert (Plan 12). */
  onAlert?(alert: AlertSummary): void;
  onClose(): void;
}

/** Something that pushes track points; the feed polls while it is closed. */
export interface LiveSource {
  /** Starts connecting; returns a function that stops for good. */
  connect(handlers: LiveHandlers): () => void;
}

const MIN_RETRY_MS = 1000;
const MAX_RETRY_MS = 15_000;

export function webSocketSource(wsUrl: string): LiveSource {
  return {
    connect(handlers) {
      let socket: WebSocket | null = null;
      let retryMs = MIN_RETRY_MS;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let stopped = false;

      const open = () => {
        if (stopped) return;
        // Dev "view as" (Plan 16): browsers can't set headers on a WebSocket.
        const role = getViewAs();
        const query = role ? `?role=${encodeURIComponent(role)}` : "";
        const ws = new WebSocket(`${wsUrl}${LIVE_TRACKS_PATH}${query}`);
        socket = ws;
        let opened = false;
        ws.onopen = () => {
          opened = true;
          retryMs = MIN_RETRY_MS;
          handlers.onOpen();
        };
        ws.onmessage = (event) => {
          let message: LiveMessage;
          try {
            message = JSON.parse(String(event.data)) as LiveMessage;
          } catch {
            return;
          }
          if (message.type === "tracks" && Array.isArray(message.points)) {
            handlers.onPoints(message.points);
          } else if (message.type === "alert" && message.alert) {
            handlers.onAlert?.(message.alert);
          }
        };
        ws.onclose = () => {
          if (socket === ws) socket = null;
          if (opened) handlers.onClose();
          if (stopped) return;
          timer = setTimeout(open, retryMs);
          retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
        };
      };
      open();

      return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
        socket?.close();
        socket = null;
      };
    },
  };
}
