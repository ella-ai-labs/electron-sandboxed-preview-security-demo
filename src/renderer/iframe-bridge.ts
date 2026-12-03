/**
 * Layer 1: in-frame click bridge.
 *
 * Mounted inside the sandboxed preview iframe (sandbox="allow-scripts",
 * no allow-popups / allow-same-origin). Pure closure state — nothing is
 * exposed on `window`, so previewed scripts cannot call the bridge directly.
 */

export interface BridgeMessagePayload {
  type: 'preview-open-external';
  url: string;
}

export interface BridgeTarget {
  /** Minimal anchor-like surface used for lookup and href reads. */
  closest(selector: string): BridgeAnchor | null;
}

export interface BridgeAnchor {
  getAttribute(name: string): string | null;
}

export interface ClickEventLike {
  isTrusted: boolean;
  defaultPrevented: boolean;
  target: BridgeTarget | null;
  preventDefault(): void;
}

export interface DocumentLike {
  addEventListener(
    type: 'click',
    listener: (event: ClickEventLike) => void,
    options: { capture: true }
  ): void;
  removeEventListener(
    type: 'click',
    listener: (event: ClickEventLike) => void,
    options: { capture: true }
  ): void;
}

export interface WindowLike {
  readonly location: { href: string };
  readonly navigator: { userActivation?: { isActive: boolean } };
  readonly parent: { postMessage(message: BridgeMessagePayload, targetOrigin: string): void };
}

export interface AttachClickBridgeOptions {
  /** Origin of the hosting parent document; message targetOrigin. */
  parentOrigin?: string;
}

function resolveAnchor(event: ClickEventLike): BridgeAnchor | null {
  if (!event.isTrusted) return null;
  const target = event.target;
  if (!target || typeof target.closest !== 'function') return null;
  return target.closest('a[href]');
}

/** Exported for tests; also inlined into buildSandboxBootstrapScript. */
export function extractLinkHref(anchor: BridgeAnchor, currentBase: string): string | null {
  const raw = anchor.getAttribute('href');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('#')) return null; // in-page anchor
  try {
    const resolved = new URL(trimmed, currentBase);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.href;
  } catch {
    return null;
  }
}

/**
 * Install a capture-phase click listener inside the iframe document.
 * Returns a detach function. All state lives in the closure; no globals.
 */
export function attachClickBridge(
  doc: DocumentLike,
  win: WindowLike,
  options: AttachClickBridgeOptions = {}
): () => void {
  const parentOrigin = options.parentOrigin ?? '*';

  function handleClick(event: ClickEventLike): void {
    // Synthetic events dispatched by previewed scripts are rejected, as are
    // events fired outside a live user gesture.
    if (!event.isTrusted) return;
    if (win.navigator.userActivation && !win.navigator.userActivation.isActive) return;
    const anchor = resolveAnchor(event);
    if (!anchor) return;
    const href = extractLinkHref(anchor, win.location.href);
    if (!href) return; // #anchor / non-http(s): keep default semantics
    event.preventDefault();
    win.parent.postMessage({ type: 'preview-open-external', url: href }, parentOrigin);
  }

  doc.addEventListener('click', handleClick, { capture: true });
  return () => doc.removeEventListener('click', handleClick, { capture: true });
}

/**
 * Serialize the bridge as a bootstrap script string to be injected into the
 * iframe (e.g. via a <script> prepended to previewed HTML). Self-contained:
 * no imports, no globals beyond the closure.
 */
export function buildSandboxBootstrapScript(parentOrigin?: string): string {
  const originLiteral = parentOrigin ? JSON.stringify(parentOrigin) : "'*'";
  return `(() => {
  'use strict';
  function extractLinkHref(anchor, currentBase) {
    var raw = anchor.getAttribute('href');
    if (!raw) return null;
    var trimmed = raw.trim();
    if (trimmed.charAt(0) === '#') return null;
    try {
      var resolved = new URL(trimmed, currentBase);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
      return resolved.href;
    } catch (_e) {
      return null;
    }
  }
  function handleClick(event) {
    if (!event.isTrusted) return;
    if (window.navigator.userActivation && !window.navigator.userActivation.isActive) return;
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    var anchor = target.closest('a[href]');
    if (!anchor) return;
    var href = extractLinkHref(anchor, window.location.href);
    if (!href) return;
    event.preventDefault();
    window.parent.postMessage({ type: 'preview-open-external', url: href }, ${originLiteral});
  }
  document.addEventListener('click', handleClick, { capture: true });
})();
`;
}
