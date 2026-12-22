/** Keeps every path that comes from outside Nightjar inside the folder it belongs to. */
import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

/** As many links as the system itself follows. */
const MAX_LINKS = 40;

function linkTarget(path: string): string | undefined {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : undefined;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}

/** `path` with its symbolic links followed as far as it exists, a link to nothing included. */
function follow(path: string, links = 0): string {
  try {
    return realpathSync(path);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
  }
  const parent = dirname(path);
  if (parent === path) return path;
  const target = linkTarget(path);
  if (target === undefined) return join(follow(parent, links), basename(path));
  if (links >= MAX_LINKS) throw new Error(`path: too many symbolic links at ${path}`);
  return follow(resolve(follow(parent, links), target), links + 1);
}

/** The real path of `candidate` under `base`. Throws unless it is the base or inside it. */
export function within(base: string, candidate: string): string {
  const root = follow(resolve(base));
  const path = follow(resolve(root, candidate));
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (path !== root && !path.startsWith(prefix)) throw new Error(`path: "${candidate}" is outside ${root}`);
  return path;
}

/** Letters, digits, dot, underscore and hyphen, starting with none of the last three but underscore. */
export const isFileName = (name: string): boolean => /^\w[\w.-]*$/.test(name);

export function fileName(name: string): string {
  if (!isFileName(name)) throw new Error(`path: "${name}" is not a safe file name`);
  return name;
}
