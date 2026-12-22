/**
 * The nightly schedule, after Omega's cookbook recipe 41: a schedule file remembers the last night
 * that ran, and `nightjar tick` starts tonight's when it is due. A repeated or late tick is safe.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { omegaDurableTaskScheduleDueState, type OmegaDurableTaskSchedule } from "@future-agi/omega-core";
import type { Config } from "./config.ts";
import { timestamp } from "./logger.ts";
import { readNight, runShift, startNight, withNightLock, writeNight, type NightState } from "./night.ts";
import { within } from "./paths.ts";

/** A daily cadence that a clock put forward an hour does not push back: a shift lasts at most this long. */
export const INTERVAL_HOURS = 23;

const HOUR_MS = 3_600_000;

export const scheduleFile = (root: string): string => within(root, join("state", "nightly.schedule.json"));

function readSchedule(root: string): OmegaDurableTaskSchedule {
  const fresh = { scheduleId: "nightjar-night", taskId: "night", cadence: "daily" } as const;
  try {
    return { ...fresh, ...(JSON.parse(readFileSync(scheduleFile(root), "utf8")) as object) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fresh;
    throw error;
  }
}

function writeSchedule(root: string, schedule: OmegaDurableTaskSchedule): void {
  const file = scheduleFile(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(schedule, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/** The last time the clock showed `at`, local time. */
export function latestSlot(at: string, now: Date): Date {
  const [hours, minutes] = at.split(":").map(Number);
  const slot = new Date(now);
  slot.setHours(hours!, minutes, 0, 0);
  if (slot > now) slot.setDate(slot.getDate() - 1);
  return slot;
}

/** The night a tick should run, or why it should do nothing. */
export function dueNight(config: Config, now: Date): NightState | string {
  const { root, schedule } = config;
  const saved = readNight(root);
  if (saved && !saved.finished && Date.parse(saved.deadline) > now.getTime()) {
    if (!saved.slot) return "a night started by hand has not ended: `nightjar night` resumes it";
    return startNight(root, schedule.hours, now);
  }
  const slot = latestSlot(schedule.at, now);
  const left = slot.getTime() + schedule.hours * HOUR_MS - now.getTime();
  if (left <= 0) return `not due: the next shift starts at ${schedule.at}`;
  const ran = "tonight's shift has already run";
  if (saved && Date.parse(saved.startedAt) >= slot.getTime()) return ran;
  const file = readSchedule(root);
  const due = omegaDurableTaskScheduleDueState({ ...file, intervalMs: INTERVAL_HOURS * HOUR_MS }, now.toISOString());
  if (!due.due) return ran;
  // A late tick gets what is left, so that the shift still ends on time.
  const night = { ...startNight(root, left / HOUR_MS, now), slot: slot.toISOString() };
  // The night first: if the process dies between the two, the next tick resumes it.
  writeNight(root, night);
  writeSchedule(root, { ...file, lastRunAt: night.slot });
  return night;
}

export async function tick(config: Config, now = new Date()): Promise<void> {
  const say = (message: string): void => console.log(`${timestamp(now)} tick: ${message}`);
  try {
    await withNightLock(config, async (takenFrom) => {
      const night = dueNight(config, now);
      if (typeof night === "string") return say(night);
      await runShift(config, night, takenFrom);
    });
  } catch (error) {
    if (!(error as Error).message.startsWith("a night is already running")) throw error;
    say((error as Error).message);
  }
}
