/** Field names that must never reach a response, compared without case, `_` or `-`. */
const SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  "password",
  "passwordhash",
  "hash",
  "salt",
  "token",
  "secret",
  "apikey",
  "keyhash",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessiontoken",
  "clientsecret",
  "publickey",
  "credentialid",
  "counter",
  "email",
  "emailverified",
  "ipaddress",
  "useragent",
  "referenceid",
  "module",
]);

const SENSITIVE_SUFFIXES = ["secret", "token", "password", "passwordhash"];

export function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replaceAll(/[_-]/g, "");
  return SENSITIVE_KEYS.has(normalized) || SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/** Throws when any object anywhere in the payload has a sensitive field name. */
export function assertNoSensitiveFields(payload: unknown): void {
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`));
      return;
    }
    if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (isSensitiveKey(key)) throw new Error(`sensitive field leaked: "${key}" at ${path}.${key}`);
        walk(child, `${path}.${key}`);
      }
    }
  };
  walk(payload, "$");
}

/** Throws unless the object has exactly these keys. */
export function expectExactKeys(received: Record<string, unknown>, allowed: readonly string[]): void {
  const actualKeys = Object.keys(received).toSorted();
  const allowedKeys = [...allowed].toSorted();
  const same = actualKeys.length === allowedKeys.length && actualKeys.every((key, index) => key === allowedKeys[index]);
  if (!same) {
    throw new Error(`unexpected keys: got [${actualKeys.join(", ")}], allowed [${allowedKeys.join(", ")}]`);
  }
}

export function requireResponseRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("expected a JSON object");
  }
  return value as Record<string, unknown>;
}
