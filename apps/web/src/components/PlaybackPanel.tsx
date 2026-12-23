"use client";

import { SPEEDS } from "../lib/playback";

export const WINDOWS = [
  { label: "1 h", ms: 3_600_000 },
  { label: "6 h", ms: 6 * 3_600_000 },
  { label: "24 h", ms: 24 * 3_600_000 },
] as const;

export interface PlaybackPanelProps {
  readonly windowMs: number;
  readonly loading: boolean;
  readonly error: string | null;
  /** Null until a window is loaded. */
  readonly range: { readonly fromMs: number; readonly toMs: number } | null;
  readonly t: number;
  readonly playing: boolean;
  readonly speed: number;
  readonly aircraft: number;
  readonly truncated: boolean;
  onWindow(ms: number): void;
  onSeek(t: number): void;
  onPlay(playing: boolean): void;
  onSpeed(speed: number): void;
  onExit(): void;
}

const clock = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** Timeline scrubber, play/pause and speed for historical playback (Plan 13). */
export function PlaybackPanel(props: PlaybackPanelProps) {
  return (
    <section className="panel playback" aria-label="Playback" data-testid="playback">
      <header>
        <h2>Playback</h2>
        <button type="button" onClick={props.onExit}>
          Back to live
        </button>
      </header>
      <div className="row" role="group" aria-label="Window">
        {WINDOWS.map((w) => (
          <button
            key={w.ms}
            type="button"
            aria-pressed={props.windowMs === w.ms}
            onClick={() => props.onWindow(w.ms)}
          >
            Last {w.label}
          </button>
        ))}
      </div>
      {props.loading && <p className="muted">Loading tracks…</p>}
      {props.error && <p className="status error">{props.error}</p>}
      {props.range && !props.loading && (
        <>
          <input
            type="range"
            aria-label="Time"
            data-testid="playback-time"
            min={props.range.fromMs}
            max={props.range.toMs}
            step={1000}
            value={props.t}
            onChange={(e) => props.onSeek(Number(e.target.value))}
          />
          <p data-testid="playback-clock">
            {clock(props.t)} · {props.aircraft} aircraft
          </p>
          <div className="row">
            <button type="button" onClick={() => props.onPlay(!props.playing)}>
              {props.playing ? "Pause" : "Play"}
            </button>
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={props.speed === s}
                onClick={() => props.onSpeed(s)}
              >
                {s}×
              </button>
            ))}
          </div>
          {props.truncated && (
            <p className="muted">
              This window holds more points than load at once; showing the first.
            </p>
          )}
        </>
      )}
    </section>
  );
}
