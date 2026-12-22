/** Keeps every path that comes from outside Nightjar inside the folder it belongs to. */
import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, parse, resolve, sep } from "node:path";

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

/**
 * `text` with this machine's folders written as paths relative to `root`, the config's folder: what
 * is in it as `state/...`, what is beside it as `../...`, and the rest of the home folder as `~`.
 */
export function relativePaths(text: string, root: string): string {
  const folders = [[root, ""], [dirname(root), "../"], [homedir(), "~/"]] as const;
  return folders.reduce((result, [folder, shown]) => {
    // The root of the file system is not a folder of this machine, and every path starts with it.
    if (folder === parse(folder).root) return result;
    const literal = folder.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Not `nightjar` in `nightjar-sample-shop`.
    const alone = new RegExp(String.raw`${literal}(?![\w-]|\.\w)`, "g");
    return result.replaceAll(folder + sep, shown).replaceAll(alone, shown.slice(0, -1) || ".");
  }, text);
}

/** Letters, digits, dot, underscore and hyphen, starting with none of the last three but underscore. */
export const isFileName = (name: string): boolean => /^\w[\w.-]*$/.test(name);

export function fileName(name: string): string {
  if (!isFileName(name)) throw new Error(`path: "${name}" is not a safe file name`);
  return name;
}
