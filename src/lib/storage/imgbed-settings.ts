// Safe to pass across the RSC boundary. Never include encrypted or raw tokens.
export type ImgBedSettings = {
  configured: boolean;
  managedEnabled: boolean;
  isEnabled: boolean;
  baseUrl: string;
  hasToken: boolean;
  updatedAt: string | null;
};

// Accept a bare domain or an HTTPS origin only. No URL normalization of paths,
// userinfo, encoded separators or alternate ports. DNS/IP checks happen again
// in the worker at dial time, not by probing a submitted URL during save.
export function normalizeImgBedOrigin(value: string): string | null {
  const input = value.trim();
  if (!input) return "";
  const match = /^(?:https:\/\/)?([a-z0-9.-]+)(?::443)?\/?$/i.exec(input);
  if (!match) return null;
  const host = match[1].toLowerCase();
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2 ||
    labels.some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
    !/^[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(labels[labels.length - 1]) ||
    /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host)) {
    return null;
  }
  return "https://" + host;
}
