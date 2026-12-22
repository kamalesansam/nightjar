import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { within } from "./paths.ts";

export type Log = (step: string, message: string) => void;

const pad = (value: number, width = 2): string => String(value).padStart(width, "0");

export function localDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** ISO 8601 in local time, with the UTC offset. */
export function timestamp(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const zone = `${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${localDate(date)}T${time}.${pad(date.getMilliseconds(), 3)}${sign}${zone}`;
}

export const nightLog = (root: string, night: string): string =>
  within(root, join("runs", night, "night-shift.log"));

/** A message of several lines as one, its blank lines dropped. */
const oneLine = (message: string): string =>
  message
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" | ");

export function createLogger(file: string): Log {
  mkdirSync(dirname(file), { recursive: true });
  return (step, message) => {
    const line = `${timestamp(new Date())} [${step}] ${oneLine(message)}\n`;
    appendFileSync(file, line);
    process.stdout.write(line);
  };
}
