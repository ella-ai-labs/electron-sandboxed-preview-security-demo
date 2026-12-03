export const DEFAULT_MAX_URL_LENGTH = 2048;

export type OpenableExternalUrlResult =
  | { ok: true; url: URL }
  | { ok: false; reason: string };

export interface OpenableExternalUrlOptions {
  /** Hosts belonging to the app itself; never opened externally. */
  appHosts?: readonly string[];
  maxLength?: number;
}

function hostMatches(host: string, pattern: string): boolean {
  const h = host.toLowerCase();
  const p = pattern.toLowerCase();
  return h === p || h.endsWith(`.${p}`);
}

/**
 * Single validation chokepoint shared by the parent gate and the Electron
 * main-process navigation handlers. Rejects: malformed URLs, non-http(s)
 * protocols, embedded credentials, oversized URLs, and app-owned hosts.
 */
export function openableExternalUrl(
  rawUrl: unknown,
  options: OpenableExternalUrlOptions = {}
): OpenableExternalUrlResult {
  if (typeof rawUrl !== 'string') {
    return { ok: false, reason: 'url-not-string' };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'url-empty' };
  }
  const maxLength = options.maxLength ?? DEFAULT_MAX_URL_LENGTH;
  if (trimmed.length > maxLength) {
    return { ok: false, reason: 'url-too-long' };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'url-malformed' };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'protocol-not-allowed' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'credentials-embedded' };
  }
  if (options.appHosts) {
    for (const pattern of options.appHosts) {
      if (hostMatches(url.hostname, pattern)) {
        return { ok: false, reason: 'app-host-forbidden' };
      }
    }
  }
  return { ok: true, url };
}
