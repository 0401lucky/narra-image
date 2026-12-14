// Safe to pass across the RSC boundary. Never include encrypted or raw tokens.
export type ImgBedConfiguration = {
  source: "DATABASE" | "ENV";
  effectiveStatus: "ACTIVE" | "DISABLED" | "INVALID" | "UNCONFIRMED";
  reportedAt: string | null;
  managedEnabled: boolean;
  isEnabled: boolean;
  baseUrl: string;
  // Only a saved, origin-bound token is reusable. Never import the worker's env secret.
  hasToken: boolean;
  updatedAt: string | null;
};

export type ImgBedProbe = {
  state: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "UNCERTAIN";
  reason: string | null;
  updatedAt: string;
};

export type ImgBedRetryItem = {
  imageId: string;
  state: "PENDING" | "RUNNING" | "FAILED" | "UNCERTAIN";
  reason: string | null;
  attempts: number;
  updatedAt: string;
  action: "retry" | "reconcile" | null;
};

export type ImgBedSettings = ImgBedConfiguration & {
  counts: { stored: number; pending: number; failed: number; uncertain: number };
  probe: ImgBedProbe | null;
  jobs: ImgBedRetryItem[];
  page: number;
  hasMore: boolean;
};

export function canProbeImgBed(settings: ImgBedConfiguration) {
  if (!settings.managedEnabled) return false;
  return settings.effectiveStatus === "ACTIVE" ||
    (settings.effectiveStatus === "DISABLED" && settings.source === "DATABASE" &&
      settings.hasToken && Boolean(settings.baseUrl));
}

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
  if (host === "home.arpa" || host.length > 253 || labels.length < 2 ||
    labels.some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
    !/^[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(labels[labels.length - 1]) ||
    /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host)) {
    return null;
  }
  return "https://" + host;
}
