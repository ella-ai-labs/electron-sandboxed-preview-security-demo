import { describe, expect, it, vi } from 'vitest';
import {
  attachWindowNavigationGuards,
  type FrameInfo,
  type NavigationEventLike,
  type WebContentsLike,
} from '../src/main/navigation-guard';

interface Recorder {
  windowOpenHandler?: (details: { url: string }) => { action: string };
  willNavigate?: (event: NavigationEventLike, url: string) => void;
  willFrameNavigate?: (
    event: NavigationEventLike,
    url: string,
    isMainFrame: boolean,
    frame: FrameInfo
  ) => void;
}

function makeWebContents(): WebContentsLike & { recorded: Recorder } {
  const recorded: Recorder = {};
  return {
    recorded,
    setWindowOpenHandler(handler) {
      recorded.windowOpenHandler = handler;
    },
    on(channel, listener) {
      if (channel === 'will-navigate') recorded.willNavigate = listener;
      if (channel === 'will-frame-navigate') recorded.willFrameNavigate = listener;
      return undefined;
    },
  } as WebContentsLike & { recorded: Recorder };
}

const preventable = () => ({ preventDefault: vi.fn() } as NavigationEventLike & {
  preventDefault: ReturnType<typeof vi.fn>;
});

function attach(webContents = makeWebContents(), openExternal = vi.fn()) {
  attachWindowNavigationGuards(webContents, {
    openExternal,
    appHosts: ['app.internal'],
  });
  return { wc: webContents, openExternal };
}

describe('attachWindowNavigationGuards', () => {
  it('registers all three handlers', () => {
    const { wc } = attach();
    expect(wc.recorded.windowOpenHandler).toBeTypeOf('function');
    expect(wc.recorded.willNavigate).toBeTypeOf('function');
    expect(wc.recorded.willFrameNavigate).toBeTypeOf('function');
  });

  describe('setWindowOpenHandler', () => {
    it('opens valid external URLs via openExternal and always denies the window', () => {
      const { wc, openExternal } = attach();
      const result = wc.recorded.windowOpenHandler!({ url: 'https://example.com/x' });
      expect(openExternal).toHaveBeenCalledWith('https://example.com/x');
      expect(result).toEqual({ action: 'deny' });
    });

    it('denies without opening for invalid URLs', () => {
      const { wc, openExternal } = attach();
      for (const url of [
        'javascript:alert(1)',
        'file:///etc/passwd',
        'https://user:pass@x.com/',
        'https://app.internal/private',
        'not-a-url',
      ]) {
        const result = wc.recorded.windowOpenHandler!({ url });
        expect(result.action).toBe('deny');
      }
      expect(openExternal).not.toHaveBeenCalled();
    });
  });

  describe('will-navigate (main frame)', () => {
    it('blocks external http(s) main-frame navigation', () => {
      const { wc, openExternal } = attach();
      const ev = preventable();
      wc.recorded.willNavigate!(ev, 'https://evil.example/');
      expect(ev.preventDefault).toHaveBeenCalled();
      expect(openExternal).not.toHaveBeenCalled();
    });

    it('allows in-app (non-http) navigation such as file loads', () => {
      const { wc } = attach();
      const ev = preventable();
      wc.recorded.willNavigate!(ev, 'file:///app/index.html');
      expect(ev.preventDefault).not.toHaveBeenCalled();
    });
  });

  describe('will-frame-navigate (scoped deny-only)', () => {
    const previewFrame = { name: 'preview-sandbox-demo' };
    const otherFrame = { name: 'ads-frame-123' };

    it('deny-only blocks scripted http(s) navigation inside preview subframes', () => {
      const { wc, openExternal } = attach();
      const ev = preventable();
      wc.recorded.willFrameNavigate!(ev, 'https://evil.example/', false, previewFrame);
      expect(ev.preventDefault).toHaveBeenCalled();
      // The permission-escalation trap: never launch the browser from here.
      expect(openExternal).not.toHaveBeenCalled();
    });

    it('also blocks javascript:-scheme and other odd URLs harmlessly', () => {
      const { wc, openExternal } = attach();
      const ev = preventable();
      wc.recorded.willFrameNavigate!(ev, 'javascript:alert(1)', false, previewFrame);
      expect(ev.preventDefault).not.toHaveBeenCalled(); // not http(s): out of scope
      expect(openExternal).not.toHaveBeenCalled();
    });

    it('leaves main-frame navigation to will-navigate', () => {
      const { wc } = attach();
      const ev = preventable();
      wc.recorded.willFrameNavigate!(ev, 'https://evil.example/', true, previewFrame);
      expect(ev.preventDefault).not.toHaveBeenCalled();
    });

    it('does not touch nested remote iframes with other names', () => {
      const { wc, openExternal } = attach();
      const ev = preventable();
      wc.recorded.willFrameNavigate!(ev, 'https://nested-remote.example/', false, otherFrame);
      expect(ev.preventDefault).not.toHaveBeenCalled();
      expect(openExternal).not.toHaveBeenCalled();
    });

    it('treats missing frame names as out of scope', () => {
      const { wc } = attach();
      const ev = preventable();
      wc.recorded.willFrameNavigate!(ev, 'https://x.example/', false, {});
      expect(ev.preventDefault).not.toHaveBeenCalled();
      wc.recorded.willFrameNavigate!(ev, 'https://x.example/', false, undefined as never);
      expect(ev.preventDefault).not.toHaveBeenCalled();
    });

    it('blocks any preview-prefixed frame regardless of suffix', () => {
      const { wc } = attach();
      const ev = preventable();
      wc.recorded.willFrameNavigate!(ev, 'https://x.example/', false, {
        name: 'preview-sandbox-anything-42',
      });
      expect(ev.preventDefault).toHaveBeenCalled();
    });

    it('honors a custom previewFramePrefix', () => {
      const wc = makeWebContents();
      const openExternal = vi.fn();
      attachWindowNavigationGuards(wc, {
        openExternal,
        previewFramePrefix: 'dsh-sidebar-html-',
      });
      const ev = preventable();
      wc.recorded.willFrameNavigate!(ev, 'https://x.example/', false, {
        name: 'dsh-sidebar-html-7',
      });
      expect(ev.preventDefault).toHaveBeenCalled();
      const other = preventable();
      wc.recorded.willFrameNavigate!(other, 'https://x.example/', false, {
        name: 'preview-sandbox-demo',
      });
      expect(other.preventDefault).not.toHaveBeenCalled();
    });
  });
});
