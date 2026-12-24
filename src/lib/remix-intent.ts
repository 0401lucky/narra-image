import { readPublicPromptIntent, publicPromptIntentToken, publicPromptIntentHref } from "@/lib/public-prompt-intent";

// Kept for compatibility with the existing login and OAuth flows. The
// validated token can identify a featured work or an enabled library item.
export function readRemixWorkId(value: unknown): string | null {
  const intent = readPublicPromptIntent(value);
  return intent ? publicPromptIntentToken(intent) : null;
}

export function loginRemixHref(value: unknown): string {
  const intent = readPublicPromptIntent(value);
  return intent ? publicPromptIntentHref(intent, false) : "/login";
}

export function postLoginHref(role: string | undefined, value: unknown): string {
  const intent = readPublicPromptIntent(value);
  if (intent) return publicPromptIntentHref(intent, true);
  return role === "admin" ? "/admin" : "/create";
}
