import { osCipher } from "./repository";

/** Reply to the worker's secure-storage request without involving another worker. */
export function replyCareerCipher(message: { state: SharedArrayBuffer; bytes: SharedArrayBuffer; method: string; value: string }) {
  const state = new Int32Array(message.state), bytes = new Uint8Array(message.bytes);
  let result;
  try {
    if (!["seal", "open"].includes(message.method)) throw new Error("Unknown secure-storage operation.");
    result = { value: message.method === "seal" ? osCipher.seal(message.value) : osCipher.open(message.value) };
  } catch (error) { result = { error: (error as Error).message }; }
  let encoded = Buffer.from(JSON.stringify(result));
  if (encoded.length > bytes.length) encoded = Buffer.from(JSON.stringify({ error: "Secure-storage response is too large." }));
  bytes.set(encoded);
  state[1] = encoded.length;
  Atomics.store(state, 0, 1);
  Atomics.notify(state, 0);
}
