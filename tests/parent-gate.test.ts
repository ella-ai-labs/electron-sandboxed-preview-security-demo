import { describe, expect, it, vi } from 'vitest';
import { createParentMessageGate } from '../src/renderer/parent-gate';

const FRAME_SOURCE = { frame: 'contentWindow' };

function makeGate(overrides: Partial<Parameters<typeof createParentMessageGate>[0]> = {}) {
  const openExternalLink = vi.fn();
  const gate = createParentMessageGate({
    expectedSource: FRAME_SOURCE,
    openExternalLink,
    ...overrides,
  });
  return { gate, openExternalLink };
}

const msg = (url: unknown, type = 'preview-open-external') => ({
  source: FRAME_SOURCE,
  data: { type, url },
});

describe('createParentMessageGate', () => {
  it('accepts a valid message and calls openExternalLink', () => {
    const { gate, openExternalLink } = makeGate();
    const r = gate.handleMessage(msg('https://example.com/a'));
    expect(r).toEqual({ accepted: true, url: 'https://example.com/a' });
    expect(openExternalLink).toHaveBeenCalledWith('https://example.com/a');
  });

  it('rejects messages from a different source window', () => {
    const { gate, openExternalLink } = makeGate();
    const r = gate.handleMessage({ source: { impostor: true }, data: msg('https://x.com/').data });
    expect(r).toEqual({ accepted: false, reason: 'source-mismatch' });
    expect(openExternalLink).not.toHaveBeenCalled();
  });

  it.each([
    ['null data', { source: FRAME_SOURCE, data: null }],
    ['non-object data', { source: FRAME_SOURCE, data: 'https://x.com/' }],
    ['wrong type field', { source: FRAME_SOURCE, data: { type: 'other', url: 'https://x.com/' } }],
    ['missing type', { source: FRAME_SOURCE, data: { url: 'https://x.com/' } }],
    ['missing url', { source: FRAME_SOURCE, data: { type: 'preview-open-external' } }],
  ])('rejects bad payload: %s', (_name, event) => {
    const { gate, openExternalLink } = makeGate();
    const r = gate.handleMessage(event as never);
    expect(r.accepted).toBe(false);
    expect(['bad-payload', 'url-not-string']).toContain(
      r.accepted ? '' : (r as { reason: string }).reason
    );
    expect(openExternalLink).not.toHaveBeenCalled();
  });

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,x',
    'not-a-url',
    'https://user:pass@example.com/',
    'https://preview.local/private',
  ])('rejects policy-violating URL: %s', (url) => {
    const { gate, openExternalLink } = makeGate({ appHosts: ['preview.local'] });
    const r = gate.handleMessage(msg(url));
    expect(r.accepted).toBe(false);
    expect(openExternalLink).not.toHaveBeenCalled();
  });

  it('rejects URLs over the custom maxLength', () => {
    const { gate } = makeGate({ maxLength: 10 });
    expect(gate.handleMessage(msg('https://example.com/')).accepted).toBe(false);
  });

  it('enforces the default sliding-window rate limit of 5 opens / 5s', () => {
    let t = 0;
    const { gate, openExternalLink } = makeGate({ now: () => t });
    for (let i = 0; i < 5; i++) {
      expect(gate.handleMessage(msg(`https://example.com/${i}`)).accepted).toBe(true);
    }
    expect(gate.handleMessage(msg('https://example.com/5')).accepted).toBe(false);
    expect(openExternalLink).toHaveBeenCalledTimes(5);
    // Window slides past the earliest opens -> allowed again.
    t = 5001;
    expect(gate.handleMessage(msg('https://example.com/6')).accepted).toBe(true);
    expect(openExternalLink).toHaveBeenCalledTimes(6);
  });

  it('honors custom rate-limit window and max opens', () => {
    let t = 0;
    const { gate } = makeGate({ now: () => t, maxOpensPerWindow: 2, windowMs: 1000 });
    expect(gate.handleMessage(msg('https://a.com/1')).accepted).toBe(true);
    expect(gate.handleMessage(msg('https://a.com/2')).accepted).toBe(true);
    expect(gate.handleMessage(msg('https://a.com/3')).accepted).toBe(false);
    t = 1000; // exactly windowMs later: first record expired
    expect(gate.handleMessage(msg('https://a.com/4')).accepted).toBe(true);
  });

  it('deduplicates the same URL within the dedup window', () => {
    let t = 0;
    const { gate, openExternalLink } = makeGate({ now: () => t });
    expect(gate.handleMessage(msg('https://same.com/')).accepted).toBe(true);
    const r = gate.handleMessage(msg('https://same.com/'));
    expect(r).toEqual({ accepted: false, reason: 'deduplicated' });
    expect(openExternalLink).toHaveBeenCalledTimes(1);
    t = 1000; // dedup window elapsed -> accepted again
    expect(gate.handleMessage(msg('https://same.com/')).accepted).toBe(true);
    expect(openExternalLink).toHaveBeenCalledTimes(2);
  });

  it('allows a different URL immediately (dedup is per-URL, not global)', () => {
    const { gate } = makeGate({ now: () => 0 });
    expect(gate.handleMessage(msg('https://a.com/')).accepted).toBe(true);
    expect(gate.handleMessage(msg('https://b.com/')).accepted).toBe(true);
  });

  it('normalizes equivalent URL spellings for dedup', () => {
    const { gate } = makeGate({ now: () => 0 });
    expect(gate.handleMessage(msg('https://EXAMPLE.com:443/')).accepted).toBe(true);
    expect(gate.handleMessage(msg('https://example.com/')).accepted).toBe(false);
  });

  it('never calls openExternalLink on any rejection path', () => {
    let t = 0;
    const { gate, openExternalLink } = makeGate({ now: () => t });
    for (let i = 0; i < 6; i++) {
      gate.handleMessage(msg(`https://example.com/${i}`));
    }
    gate.handleMessage({ source: 'wrong', data: { type: 'preview-open-external', url: 'https://y.com/' } });
    gate.handleMessage(msg('javascript:x'));
    gate.handleMessage(msg('https://example.com/9'));
    expect(openExternalLink).toHaveBeenCalledTimes(5);
    expect(t).toBe(0);
  });
});
