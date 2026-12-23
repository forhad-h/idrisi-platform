/**
 * BullMQ queue + scheduler for the source fetchers.
 *
 * One queue per source. A job scheduler (`upsertJobScheduler`) adds a fetch
 * job every interval; a worker with concurrency 1 runs it, so two fetches of
 * the same source never overlap, even across replicas (a job goes to one
 * worker). Upserting on every start keeps the schedule in step with
 * `OPENSKY_INTERVAL_MS`.
 */
import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";

import type { Logger } from "@idrisi/db";

/** Prefix for every BullMQ key, keeping them apart from other Redis users. */
export const QUEUE_PREFIX = "idrisi";
export const OPENSKY_QUEUE = "opensky";
export const OPENSKY_SCHEDULER_ID = "opensky-fetch";
export const ALERTS_QUEUE = "alerts";
export const USGS_QUEUE = "usgs";
export const USGS_SCHEDULER_ID = "usgs-fetch";
export const ALERTS_SCHEDULER_ID = "alert-evaluate";

export interface ScheduleOptions<Result> {
  readonly connection: Redis;
  readonly queueName: string;
  readonly schedulerId: string;
  readonly everyMs: number;
  /** False removes the schedule (the worker still starts, idle). */
  readonly enabled: boolean;
  readonly run: () => Promise<Result>;
  readonly log: Logger;
}

export interface RunningSchedule {
  readonly queue: Queue;
  readonly worker: Worker;
  close(): Promise<void>;
}

export async function startSchedule<Result>(
  options: ScheduleOptions<Result>,
): Promise<RunningSchedule> {
  const { connection, queueName, schedulerId, log } = options;
  const queue = new Queue(queueName, { connection, prefix: QUEUE_PREFIX });

  if (options.enabled) {
    await queue.upsertJobScheduler(
      schedulerId,
      { every: options.everyMs },
      {
        name: "fetch",
        // Keep a short history for inspection; never let it grow unbounded.
        opts: { removeOnComplete: { count: 100 }, removeOnFail: { count: 500 } },
      },
    );
    log({ level: "info", msg: "schedule started", queue: queueName, every_ms: options.everyMs });
  } else {
    await queue.removeJobScheduler(schedulerId);
    log({ level: "info", msg: "schedule disabled", queue: queueName });
  }

  const worker = new Worker(queueName, async () => options.run(), {
    connection,
    prefix: QUEUE_PREFIX,
    concurrency: 1,
  });
  worker.on("failed", (job, error) => {
    log({
      level: "warn",
      msg: "job failed",
      queue: queueName,
      job_id: job?.id ?? null,
      error: error.name,
      detail: error.message,
    });
  });
  worker.on("error", (error) => {
    log({ level: "error", msg: "queue worker error", queue: queueName, detail: error.message });
  });

  return {
    queue,
    worker,
    async close() {
      await worker.close();
      await queue.close();
    },
  };
}
