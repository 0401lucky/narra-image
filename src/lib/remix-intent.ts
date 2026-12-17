// Only carry a public work identifier. The destination must recheck visibility.
export function readRemixWorkId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
    ? value
    : null;
}

export function loginRemixHref(value: unknown): string {
  const id = readRemixWorkId(value);
  return id ? `/login?remix=${id}` : "/login";
}

export function postLoginHref(role: string | undefined, value: unknown): string {
  const id = readRemixWorkId(value);
  if (id) return `/create?remix=${id}`;
  return role === "admin" ? "/admin" : "/create";
}
