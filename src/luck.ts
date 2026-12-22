/**
 * How much a row of green runs proves. A test that still fails on a share `rate` of its runs passes
 * `n` in a row with chance `(1 - rate) ^ n`.
 */

export interface RunLimits {
  /** The floor. */
  testRuns: number;
  /** The cap. */
  maxTestRuns: number;
  /** The chance of passing by luck that verification has to get under. */
  maxLuck: number;
}

export interface Plan {
  /** The runs that bring the chance under `maxLuck`. */
  needed: number;
  /** The runs to do: `needed`, no fewer than the floor and no more than the cap. */
  runs: number;
  /** The cap bit: passing `runs` leaves a chance above `maxLuck`. */
  capped: boolean;
}

export function runsNeeded(rate: number, maxLuck: number): number {
  if (rate >= 1) return 1;
  if (rate <= 0) return Number.POSITIVE_INFINITY;
  return Math.ceil(Math.log(maxLuck) / Math.log1p(-rate));
}

export function planRuns(rate: number, { testRuns, maxTestRuns, maxLuck }: RunLimits): Plan {
  const needed = runsNeeded(rate, maxLuck);
  return { needed, runs: Math.min(Math.max(needed, testRuns), maxTestRuns), capped: needed > maxTestRuns };
}

export function chancePassing(rate: number, runs: number): number {
  return (1 - Math.min(Math.max(rate, 0), 1)) ** runs;
}

/** A share of 0 to 1 as a percentage of two significant digits, such as "2.1%". */
export const percent = (share: number): string => `${Number((share * 100).toPrecision(2))}%`;

function howOften(chance: number): string {
  if (chance === 0) return "that could not happen";
  if (chance < 1e-6) return "that would happen less than 1 time in a million";
  if (chance > 0.1) return `that would happen about ${percent(chance)} of the time`;
  return `that would happen about 1 time in ${Math.round(1 / chance)}`;
}

/** What `passed` green runs in a row say about a test that failed at `rate`, in plain words. */
export function luckSentence(rate: number, passed: number, maxLuck: number): string {
  const sentence =
    `The test used to fail on ${percent(rate)} of runs. It passed ${passed} runs in a row. ` +
    `If nothing had changed, ${howOften(chancePassing(rate, passed))}.`;
  const needed = runsNeeded(rate, maxLuck);
  if (passed >= needed) return sentence;
  return `${sentence} Bringing that chance under ${percent(maxLuck)} takes ${needed} runs in a row.`;
}
