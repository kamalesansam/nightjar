/** Strict patterns for values that reach other programs as arguments. None may start with a hyphen. */

/** A count with its noun, such as "1 run" or "2 runs". */
export const many = (count: number, one: string, more = `${one}s`): string => `${count} ${count === 1 ? one : more}`;

/** `text` without the `char`s at its end. A pattern such as `x+$` takes quadratic time to say this. */
export function withoutTrailing(text: string, char: string): string {
  let end = text.length;
  while (text[end - 1] === char) end -= 1;
  return text.slice(0, end);
}

/** A subset of what git allows: no spaces or revision syntax. */
export function isBranch(value: string): boolean {
  if (!/^\w[\w./-]*$/.test(value)) return false;
  if (value.includes("..") || value.includes("//")) return false;
  return !["/", ".", ".lock"].some((end) => value.endsWith(end));
}

/** A GitHub "owner/name". */
export function isRepoSlug(value: string): boolean {
  const [owner = "", name = "", ...rest] = value.split("/");
  const named = /^[\w.][\w.-]*$/.test(name) && name !== "." && name !== "..";
  return rest.length === 0 && /^[A-Za-z0-9][\w-]*$/.test(owner) && named;
}

/** `<file>::<name>`, on one line, neither part starting with a hyphen. */
export function checkTestId(id: string): { id: string; file: string; name: string } {
  const at = id.indexOf("::");
  const file = id.slice(0, Math.max(at, 0));
  const name = id.slice(at + 2);
  const bad = at < 0 || [file, name].some((part) => part === "" || part.startsWith("-")) || /[\x00-\x1f\x7f]/.test(id);
  if (bad) throw new Error(`"${id}" is not a test id such as "test/a.test.ts::suite > name"`);
  return { id, file, name };
}
