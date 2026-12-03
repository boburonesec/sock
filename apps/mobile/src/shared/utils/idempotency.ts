/**
 * Idempotency for writes the API de-duplicates by key (machine output intake).
 *
 * On factory Wi-Fi a request can reach the server and still time out on the
 * phone. If the operator then taps again, the same key must be sent so the
 * API returns the first result instead of recording the output twice. A new
 * key is only minted when what is being submitted actually changes.
 */

export function createIdempotencyKey(
  now: () => number = Date.now,
  random: () => number = Math.random,
): string {
  // Fixed-width segments: the API rejects keys shorter than 8 characters.
  const entropy = Array.from({ length: 3 }, () =>
    Math.floor(random() * 0xffffffff)
      .toString(36)
      .padStart(7, "0"),
  ).join("");
  return `m-${now().toString(36)}-${entropy}`;
}

export interface AttemptKey {
  /** What is being submitted, e.g. `${runId}:${quantity}`. */
  signature: string;
  key: string;
}

/** Reuses the previous key while the same submission is being retried. */
export function resolveAttemptKey(
  previous: AttemptKey | null,
  signature: string,
  generate: () => string = createIdempotencyKey,
): AttemptKey {
  if (previous && previous.signature === signature) {
    return previous;
  }

  return { signature, key: generate() };
}

/**
 * UUID v4-shaped key for endpoints that require one (supplier payments). It is
 * a de-duplication token, not a secret, so `Math.random` entropy is enough and
 * no native crypto module is needed.
 */
export function createUuidV4Key(random: () => number = Math.random): string {
  const nibbles = Array.from({ length: 32 }, () => Math.floor(random() * 16) & 0xf);
  nibbles[12] = 4; // version 4
  nibbles[16] = ((nibbles[16] ?? 0) & 0x3) | 0x8; // RFC 4122 variant
  const hex = nibbles.map((nibble) => nibble.toString(16));
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
