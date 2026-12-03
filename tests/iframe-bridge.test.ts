import { describe, expect, it, vi } from 'vitest';
import {
  attachClickBridge,
  buildSandboxBootstrapScript,
  extractLinkHref,
  type BridgeAnchor,
  type ClickEventLike,
  type DocumentLike,
  type WindowLike,
} from '../src/renderer/iframe-bridge';

function makeAnchor(href: string | null): BridgeAnchor {
  return {
    getAttribute: (name: string) => (name === 'href' ? href : null),
  };
}

function makeTarget(anchor: BridgeAnchor | null) {
  return { closest: (selector: string) => (selector === 'a[href]' ? anchor : null) };
}

function makeEvent(opts: {
  isTrusted?: boolean;
  target?: ReturnType<typeof makeTarget> | null;
  userActive?: boolean | undefined;
}): ClickEventLike & { preventDefault: ReturnType<typeof vi.fn> } {
  return {
    isTrusted: opts.isTrusted ?? true,
    defaultPrevented: false,
    target: opts.target ?? null,
    preventDefault: vi.fn(),
  };
}

function makeWin(userActive: boolean | undefined = true): WindowLike & {
  postMessage: ReturnType<typeof vi.fn>;
} {
  const postMessage = vi.fn();
  return {
    location: { href: 'https://preview.host/page.html' },
    navigator: {
      ...(userActive === undefined
        ? {}
        : { userActivation: { isActive: userActive } }),
    } as WindowLike['navigator'],
    parent: { postMessage: postMessage as unknown as WindowLike['parent']['postMessage'] },
    postMessage,
  } as unknown as WindowLike & { postMessage: ReturnType<typeof vi.fn> };
}

function makeDoc(): DocumentLike & {
  listeners: Map<string, (e: ClickEventLike) => void>;
  add: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
} {
  const listeners = new Map<string, (e: ClickEventLike) => void>();
  const add = vi.fn(
    (type: string, listener: (e: ClickEventLike) => void, options: { capture: boolean }) => {
      if (options.capture) listeners.set(type, listener);
    }
  );
  const remove = vi.fn((type: string) => listeners.delete(type));
  const doc = {
    listeners,
    add,
    remove,
    addEventListener: add,
    removeEventListener: remove,
  };
  return doc as unknown as typeof doc & DocumentLike;
}

describe('extractLinkHref', () => {
  it('resolves relative http(s) links against the base', () => {
    expect(extractLinkHref(makeAnchor('/x'), 'https://base.host/')).toBe('https://base.host/x');
    expect(extractLinkHref(makeAnchor('a.html'), 'https://base.host/dir/p.html')).toBe(
      'https://base.host/dir/a.html'
    );
  });

  it('returns absolute http(s) links unchanged (normalized)', () => {
    expect(extractLinkHref(makeAnchor('https://e.com/p'), 'https://base.host/')).toBe(
      'https://e.com/p'
    );
  });

  it('returns null for in-page anchors', () => {
    expect(extractLinkHref(makeAnchor('#bottom'), 'https://x.com/')).toBeNull();
  });

  it('returns null for non-http(s) protocols', () => {
    expect(extractLinkHref(makeAnchor('javascript:alert(1)'), 'https://x.com/')).toBeNull();
    expect(extractLinkHref(makeAnchor('file:///etc/passwd'), 'https://x.com/')).toBeNull();
    expect(extractLinkHref(makeAnchor('data:text/html,x'), 'https://x.com/')).toBeNull();
    expect(extractLinkHref(makeAnchor('ftp://x/y'), 'https://x.com/')).toBeNull();
  });

  it('returns null for malformed hrefs', () => {
    expect(extractLinkHref(makeAnchor('http://'), 'https://x.com/')).toBeNull();
  });

  it('returns null for missing or empty href', () => {
    expect(extractLinkHref(makeAnchor(null), 'https://x.com/')).toBeNull();
    expect(extractLinkHref(makeAnchor(''), 'https://x.com/')).toBeNull();
  });
});

describe('attachClickBridge', () => {
  it('registers a capture-phase click listener and detaches it', () => {
    const doc = makeDoc();
    const win = makeWin();
    const detach = attachClickBridge(doc, win);
    expect(doc.add).toHaveBeenCalledWith('click', expect.any(Function), { capture: true });
    detach();
    expect(doc.remove).toHaveBeenCalledWith('click', expect.any(Function), { capture: true });
    expect(doc.listeners.has('click')).toBe(false);
  });

  it('posts valid http(s) anchor clicks to the parent', () => {
    const doc = makeDoc();
    const win = makeWin();
    attachClickBridge(doc, win, { parentOrigin: 'https://parent.host' });
    const handler = doc.listeners.get('click')!;
    const ev = makeEvent({ target: makeTarget(makeAnchor('https://good.example/x')) });
    handler(ev);
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(win.postMessage).toHaveBeenCalledWith(
      { type: 'preview-open-external', url: 'https://good.example/x' },
      'https://parent.host'
    );
  });

  it('ignores untrusted (synthetic) events', () => {
    const doc = makeDoc();
    const win = makeWin();
    attachClickBridge(doc, win);
    const handler = doc.listeners.get('click')!;
    const ev = makeEvent({ isTrusted: false, target: makeTarget(makeAnchor('https://x.com/')) });
    handler(ev);
    expect(ev.preventDefault).not.toHaveBeenCalled();
    expect(win.postMessage).not.toHaveBeenCalled();
  });

  it('ignores clicks without user activation', () => {
    const doc = makeDoc();
    const win = makeWin(false);
    attachClickBridge(doc, win);
    const handler = doc.listeners.get('click')!;
    const ev = makeEvent({ target: makeTarget(makeAnchor('https://x.com/')) });
    handler(ev);
    expect(ev.preventDefault).not.toHaveBeenCalled();
    expect(win.postMessage).not.toHaveBeenCalled();
  });

  it('proceeds when userActivation is unavailable (older engines)', () => {
    const doc = makeDoc();
    const win = makeWin(undefined);
    attachClickBridge(doc, win);
    const handler = doc.listeners.get('click')!;
    const ev = makeEvent({ target: makeTarget(makeAnchor('https://x.com/')) });
    handler(ev);
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(win.postMessage).toHaveBeenCalled();
  });

  it('ignores clicks not on an anchor', () => {
    const doc = makeDoc();
    const win = makeWin();
    attachClickBridge(doc, win);
    const handler = doc.listeners.get('click')!;
    const ev = makeEvent({ target: makeTarget(null) });
    handler(ev);
    expect(win.postMessage).not.toHaveBeenCalled();
  });

  it('leaves #anchor clicks at default behavior', () => {
    const doc = makeDoc();
    const win = makeWin();
    attachClickBridge(doc, win);
    const handler = doc.listeners.get('click')!;
    const ev = makeEvent({ target: makeTarget(makeAnchor('#bottom')) });
    handler(ev);
    expect(ev.preventDefault).not.toHaveBeenCalled();
    expect(win.postMessage).not.toHaveBeenCalled();
  });

  it('leaves non-http(s) links at default behavior', () => {
    const doc = makeDoc();
    const win = makeWin();
    attachClickBridge(doc, win);
    const handler = doc.listeners.get('click')!;
    for (const href of ['javascript:alert(1)', 'data:text/html,x']) {
      const ev = makeEvent({ target: makeTarget(makeAnchor(href)) });
      handler(ev);
      expect(ev.preventDefault).not.toHaveBeenCalled();
    }
    expect(win.postMessage).not.toHaveBeenCalled();
  });

  it('handles null/unusual targets without throwing', () => {
    const doc = makeDoc();
    const win = makeWin();
    attachClickBridge(doc, win);
    const handler = doc.listeners.get('click')!;
    expect(() => handler(makeEvent({ target: null }))).not.toThrow();
    expect(() => handler(makeEvent({ target: { closest: 'nope' } as never }))).not.toThrow();
  });
});

describe('buildSandboxBootstrapScript', () => {
  it('returns self-contained JS with no imports or global assignments', () => {
    const script = buildSandboxBootstrapScript();
    expect(script).not.toMatch(/\bimport\b/);
    expect(script).not.toMatch(/window\.\w+\s*=/);
    expect(script).not.toMatch(/globalThis/);
    expect(script).toContain('addEventListener');
    expect(script).toContain('isTrusted');
    expect(script).toContain('userActivation');
  });

  it('is valid JavaScript that evaluates without error', () => {
    const script = buildSandboxBootstrapScript('https://parent.host');
    expect(() => {
      // eslint-disable-next-line no-new-func
      new Function(script);
    }).not.toThrow();
    expect(script).toContain('"https://parent.host"');
  });

  it('defaults to wildcard parent origin when omitted', () => {
    expect(buildSandboxBootstrapScript()).toContain("'*'");
  });

  it('executes end-to-end in a simulated DOM: bridge blocks scripted and forwards real clicks', () => {
    const script = buildSandboxBootstrapScript('https://parent.host');
    const posted: unknown[] = [];
    const listeners: Array<((e: unknown) => void) | undefined> = [];
    const anchors: Record<string, string | null> = {
      good: 'https://good.example/x',
      anchor: '#bottom',
    };
    const fakeDoc = {
      addEventListener: (_: string, l: (e: unknown) => void) => listeners.push(l),
    };
    const fakeWin = {
      location: { href: 'https://preview.host/' },
      navigator: { userActivation: { isActive: true } },
      parent: { postMessage: (m: unknown) => posted.push(m) },
    };
    // eslint-disable-next-line no-new-func
    new Function('document', 'window', script)(fakeDoc, fakeWin);
    const handler = listeners[0]!;
    const mkEvent = (isTrusted: boolean, anchorKey: string) => ({
      isTrusted,
      preventDefaultCalls: 0,
      preventDefault() {
        this.preventDefaultCalls++;
      },
      target: { closest: () => ({ getAttribute: () => anchors[anchorKey] }) },
    });

    const real = mkEvent(true, 'good');
    handler(real);
    expect(posted).toEqual([{ type: 'preview-open-external', url: 'https://good.example/x' }]);
    expect(real.preventDefaultCalls).toBe(1);

    const fake = mkEvent(false, 'good');
    handler(fake);
    expect(fake.preventDefaultCalls).toBe(0);
    expect(posted).toHaveLength(1);

    const anchorClick = mkEvent(true, 'anchor');
    handler(anchorClick);
    expect(anchorClick.preventDefaultCalls).toBe(0);
    expect(posted).toHaveLength(1);
  });
});
