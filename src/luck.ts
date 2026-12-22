/**
 * How much a row of green runs proves. A test that still fails on a share `rate` of its runs passes
 * `n` in a row with chance `(1 - rate) ^ n`. The rate is taken from the low end of what the runs of
 * the base commit allow: a few failures in a few runs say little.
 */

export interface RunLimits {
  /** The floor. */
  minRuns: number;
  /** The cap. */
  maxRuns: number;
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

/** What the suite runs of the base commit say about one test. */
export interface Sample {
  failures: number;
  runs: number;
}

/** The normal quantile of a one-sided 95% bound. */
const Z = 1.645;

/** The one-sided 95% Wilson lower bound of the failure rate. */
export function assumedRate({ failures, runs }: Sample): number {
  if (failures <= 0 || runs <= 0) return 0;
  const share = failures / runs;
  const spread = (Z * Z) / runs;
  const margin = Z * Math.sqrt((share * (1 - share)) / runs + spread / (4 * runs));
  return Math.min(share, Math.max(0, (share + spread / 2 - margin) / (1 + spread)));
}

export function runsNeeded(rate: number, maxLuck: number): number {
  if (rate >= 1) return 1;
  if (rate <= 0) return Number.POSITIVE_INFINITY;
  return Math.ceil(Math.log(maxLuck) / Math.log1p(-rate));
}

export function planRuns(rate: number, { minRuns, maxRuns, maxLuck }: RunLimits): Plan {
  const needed = runsNeeded(rate, maxLuck);
  return { needed, runs: Math.min(Math.max(needed, minRuns), maxRuns), capped: needed > maxRuns };
}

export function chancePassing(rate: number, runs: number): number {
  return (1 - Math.min(Math.max(rate, 0), 1)) ** runs;
}

/** A share of 0 to 1 as a percentage of two significant digits, such as "2.1%". */
export const percent = (share: number): string => `${Number((share * 100).toPrecision(2))}%`;

function howOften(chance: number): string {
  if (chance < 1e-6) return "less than 1 time in a million";
  if (chance > 0.1) return `about ${percent(chance)} of the time`;
  return `about 1 time in ${Math.round(1 / chance)}`;
}

/** What `passed` green suite runs in a row say about a fix, in plain words. */
export function luckSentence(sample: Sample, passed: number, maxLuck: number): string {
  const { failures, runs } = sample;
  const rate = assumedRate(sample);
  const sentence =
    `Before the fix the test failed in ${failures} of ${runs} suite runs (${percent(failures / runs)}). ` +
    `The true rate could be as low as ${percent(rate)}, so that is the rate this check assumes. ` +
    `After the fix it passed in ${passed} suite runs in a row, under the same mix of time zones, load and test order. ` +
    `If the fix had changed nothing, that would happen ${howOften(chancePassing(rate, passed))}.`;
  const needed = runsNeeded(rate, maxLuck);
  if (passed >= needed) return sentence;
  return `${sentence} Bringing that chance under ${percent(maxLuck)} takes ${needed} runs in a row.`;
}
