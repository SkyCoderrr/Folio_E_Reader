/**
 * What is left of command arguments after the way to Rust: JSON text, read by serde_json. A key with
 * `undefined` is gone, NaN is null, and half a surrogate pair makes the app refuse the whole message.
 * Tauri rejects with a plain string then, which `invoke` turns into IPC_ERROR.
 */
export function overTheWire(args: unknown): Record<string, unknown> {
  const json = JSON.stringify(args ?? {}, (key, value: unknown) => {
    if (/\p{Surrogate}/u.test(typeof value === 'string' ? key + value : key))
      throw 'invalid JSON: lone surrogate in hex escape';
    return value;
  });
  return JSON.parse(json) as Record<string, unknown>;
}
