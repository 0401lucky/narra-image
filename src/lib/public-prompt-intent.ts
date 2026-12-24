// Carry only an opaque public source identifier across authentication.
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export type PublicPromptIntent = { source: "work" | "library"; id: string };

export function readPublicPromptIntent(value: unknown): PublicPromptIntent | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("library.")) {
    const id = value.slice("library.".length);
    return idPattern.test(id) ? { source: "library", id } : null;
  }
  return idPattern.test(value) ? { source: "work", id: value } : null;
}

export function publicPromptIntentToken(intent: PublicPromptIntent): string | null {
  if (!idPattern.test(intent.id)) return null;
  return intent.source === "library" ? `library.${intent.id}` : intent.id;
}

export function publicPromptIntentHref(intent: PublicPromptIntent, authenticated: boolean): string {
  const base = authenticated ? "/create" : "/login";
  const token = publicPromptIntentToken(intent);
  return token ? `${base}?remix=${encodeURIComponent(token)}` : base;
}
