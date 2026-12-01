// 8-4-4-4-12 hex characters, e.g. 3f2b8c1e-9a4d-4e7f-b2c1-0d5e6f7a8b9c
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
