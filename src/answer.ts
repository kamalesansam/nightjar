/** Reading a worker's answer. The worker's model may not enforce the schema, so it is checked here. */

export interface Schema {
  type: "object" | "array" | "string" | "number";
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: string[];
  minimum?: number;
  maximum?: number;
}

function mismatch(value: unknown, schema: Schema, key: string): string | undefined {
  const type = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (type !== schema.type) return `${key} must be of type ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value as string)) return `${key} must be one of ${schema.enum.join(", ")}`;
  if ((value as number) < (schema.minimum ?? -Infinity)) return `${key} is below ${schema.minimum}`;
  if ((value as number) > (schema.maximum ?? Infinity)) return `${key} is above ${schema.maximum}`;
  if (schema.items) {
    return (value as unknown[]).map((item, at) => mismatch(item, schema.items!, `${key}[${at}]`)).find(Boolean);
  }
  for (const name of schema.required ?? []) {
    const found = mismatch((value as Record<string, unknown>)[name], schema.properties![name]!, name);
    if (found) return found;
  }
  return undefined;
}

/**
 * The last JSON object in the text. There may be a code fence or a sentence around it, and a worker
 * that answered again after background work leaves more than one.
 */
function lastObject(text: string): unknown {
  const end = text.lastIndexOf("}") + 1;
  for (let start = text.indexOf("{"); start >= 0 && start < end; start = text.indexOf("{", start + 1)) {
    try {
      return JSON.parse(text.slice(start, end));
    } catch {
      // Not the start of the last object.
    }
  }
  throw new Error("the answer is not JSON");
}

export function parseAnswer(text: string, schema: Schema): Record<string, unknown> {
  const value = lastObject(text);
  const found = mismatch(value, schema, "the answer");
  if (found) throw new Error(found);
  return value as Record<string, unknown>;
}
