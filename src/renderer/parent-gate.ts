import { openableExternalUrl } from '../shared/external-url';
import type { OpenableExternalUrlOptions } from '../shared/external-url';

export interface ParentGateOptions extends OpenableExternalUrlOptions {
  /** The iframe's contentWindow; messages from any other source are dropped. */
  expectedSource: unknown;
  /** Called only after every check passes. */
  openExternalLink: (url: string) => void;
  maxOpensPerWindow?: number;
  windowMs?: number;
  dedupMs?: number;
  now?: () => number;
}

export interface GateMessageEventLike {
  source: unknown;
  data: unknown;
}

export type GateDecision =
  | { accepted: true; url: string }
  | { accepted: false; reason: string };

interface OpenRecord {
  at: number;
  url: string;
}

const MESSAGE_TYPE = 'preview-open-external';

/**
 * Layer 2: parent-side postMessage gate. Verifies origin window, payload
 * shape, URL policy, a sliding-window rate limit, and a dedup window.
 */
export function createParentMessageGate(options: ParentGateOptions) {
  const expectedSource = options.expectedSource;
  const maxOpens = options.maxOpensPerWindow ?? 5;
  const windowMs = options.windowMs ?? 5000;
  const dedupMs = options.dedupMs ?? 1000;
  const now = options.now ?? (() => Date.now());
  const opens: OpenRecord[] = [];
  let lastAcceptedAt = -Infinity;
  let lastAcceptedUrl: string | null = null;

  function handleMessage(event: GateMessageEventLike): GateDecision {
    if (event.source !== expectedSource) {
      return { accepted: false, reason: 'source-mismatch' };
    }
    const data = event.data;
    if (
      typeof data !== 'object' ||
      data === null ||
      (data as Record<string, unknown>).type !== MESSAGE_TYPE
    ) {
      return { accepted: false, reason: 'bad-payload' };
    }
    const url = (data as Record<string, unknown>).url;
    const verdict = openableExternalUrl(url, {
      appHosts: options.appHosts,
      maxLength: options.maxLength,
    });
    if (!verdict.ok) {
      return { accepted: false, reason: verdict.reason };
    }

    const t = now();
    // Sliding-window rate limit.
    while (opens.length > 0 && t - opens[0].at >= windowMs) {
      opens.shift();
    }
    if (opens.length >= maxOpens) {
      return { accepted: false, reason: 'rate-limited' };
    }
    // Dedup: same URL within dedupMs is a repeat, not a new user intent.
    if (
      lastAcceptedUrl === verdict.url.href &&
      t - lastAcceptedAt < dedupMs
    ) {
      return { accepted: false, reason: 'deduplicated' };
    }

    opens.push({ at: t, url: verdict.url.href });
    lastAcceptedAt = t;
    lastAcceptedUrl = verdict.url.href;
    options.openExternalLink(verdict.url.href);
    return { accepted: true, url: verdict.url.href };
  }

  return { handleMessage };
}
