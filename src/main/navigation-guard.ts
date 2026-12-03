import { openableExternalUrl } from '../shared/external-url';

export interface FrameInfo {
  name?: string;
}

export interface NavigationEventLike {
  preventDefault(): void;
}

export interface WebContentsLike {
  on(channel: 'will-navigate', listener: (event: NavigationEventLike, url: string) => void): unknown;
  on(
    channel: 'will-frame-navigate',
    listener: (
      event: NavigationEventLike,
      url: string,
      isMainFrame: boolean,
      frame: FrameInfo
    ) => void
  ): unknown;
  setWindowOpenHandler(
    handler: (details: { url: string }) => { action: 'deny' | 'allow' }
  ): void;
}

export interface NavigationGuardOptions {
  openExternal: (url: string) => void;
  appHosts?: readonly string[];
  /** Subframe name prefix identifying our sandboxed preview frames. */
  previewFramePrefix?: string;
}

/**
 * Layer 3: Electron main-process navigation guards.
 *
 * - setWindowOpenHandler: validate then openExternal, always deny the window.
 * - will-navigate: block external main-frame navigation away from the app.
 * - will-frame-navigate: scoped deny-only guard for preview subframes.
 *   NEVER calls openExternal here — a scripted location.href must never be
 *   able to launch the system browser without a real user click. Nested
 *   remote iframes that don't match the prefix are left untouched.
 */
export function attachWindowNavigationGuards(
  webContents: WebContentsLike,
  options: NavigationGuardOptions
): void {
  const previewFramePrefix = options.previewFramePrefix ?? 'preview-sandbox-';
  const appHosts = options.appHosts;

  webContents.setWindowOpenHandler((details) => {
    const verdict = openableExternalUrl(details.url, { appHosts });
    if (verdict.ok) {
      options.openExternal(verdict.url.href);
    }
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, url) => {
    const verdict = openableExternalUrl(url, { appHosts });
    // Only remote http(s) URLs count as "leaving the app"; the app itself
    // loads file:/app: URLs which openableExternalUrl rejects, so they pass.
    if (verdict.ok) {
      event.preventDefault();
    }
  });

  webContents.on('will-frame-navigate', (event, url, isMainFrame, frame) => {
    if (isMainFrame) return;
    const frameName = frame?.name ?? '';
    if (!frameName.startsWith(previewFramePrefix)) return; // nested remote iframes: untouched
    const verdict = openableExternalUrl(url, { appHosts });
    if (!verdict.ok) return;
    // Deny-only. Deliberately no openExternal call.
    event.preventDefault();
  });
}
