import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_URL_LENGTH, openableExternalUrl } from '../src/shared/external-url';

const ok = (v: unknown) => openableExternalUrl(v);

describe('openableExternalUrl', () => {
  it('accepts plain https URLs', () => {
    const r = ok('https://example.com/page?q=1');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.url.href).toBe('https://example.com/page?q=1');
  });

  it('accepts plain http URLs', () => {
    expect(ok('http://example.com/').ok).toBe(true);
  });

  it('trims surrounding whitespace', () => {
    expect(ok('  https://example.com  ').ok).toBe(true);
  });

  it('rejects non-string input', () => {
    expect(ok(undefined).ok).toBe(false);
    expect(ok(123).ok).toBe(false);
    expect(ok(null).ok).toBe(false);
    expect(ok({ url: 'https://x.com' }).ok).toBe(false);
  });

  it('rejects empty and whitespace-only strings', () => {
    expect(ok('').ok).toBe(false);
    expect(ok('   ').ok).toBe(false);
  });

  it('rejects malformed URLs', () => {
    expect(ok('not-a-url').ok).toBe(false);
    expect(ok('http://').ok).toBe(false);
    expect(ok('https://exa mple.com').ok).toBe(false);
  });

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,<h1>hi</h1>',
    'vbscript:msgbox',
    'ftp://example.com/file',
    'chrome://settings',
    'about:blank',
  ])('rejects dangerous protocol: %s', (url) => {
    const r = ok(url);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('protocol-not-allowed');
  });

  it.each([
    'https://user@example.com/',
    'https://user:pass@example.com/',
    'http://admin:p@ssw0rd@example.com/x',
  ])('rejects embedded credentials: %s', (url) => {
    const r = ok(url);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('credentials-embedded');
  });

  it('rejects URLs longer than maxLength (default 2048)', () => {
    const justRight = `https://example.com/?q=${'a'.repeat(2048 - 'https://example.com/?q='.length)}`;
    expect(justRight.length).toBe(DEFAULT_MAX_URL_LENGTH);
    expect(ok(justRight).ok).toBe(true);
    expect(ok(`${justRight}x`).ok).toBe(false);
    const r = ok(`https://example.com/?q=${'a'.repeat(3000)}`);
    if (!r.ok) expect(r.reason).toBe('url-too-long');
  });

  it('honors a custom maxLength', () => {
    expect(openableExternalUrl('https://example.com/', { maxLength: 5 }).ok).toBe(false);
    expect(openableExternalUrl('https://example.com/', { maxLength: 100 }).ok).toBe(true);
  });

  describe('appHosts', () => {
    const opts = { appHosts: ['preview.local', 'app.internal'] };

    it('rejects exact app hosts', () => {
      const r = openableExternalUrl('https://preview.local/x', opts);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe('app-host-forbidden');
    });

    it('rejects subdomains of app hosts', () => {
      expect(openableExternalUrl('https://evil.app.internal/x', opts).ok).toBe(false);
      expect(openableExternalUrl('https://a.b.preview.local/x', opts).ok).toBe(false);
    });

    it('matches case-insensitively', () => {
      expect(openableExternalUrl('https://PREVIEW.LOCAL/x', opts).ok).toBe(false);
    });

    it('does not allow substring tricks to match', () => {
      expect(openableExternalUrl('https://notpreview.local/x', opts).ok).toBe(true);
      expect(openableExternalUrl('https://preview.local.evil.com/x', opts).ok).toBe(true);
    });

    it('allows unrelated hosts', () => {
      expect(openableExternalUrl('https://example.com/', opts).ok).toBe(true);
    });
  });

  it('keeps query/hash/path intact on accepted URLs', () => {
    const r = ok('https://example.com/a/b?x=1#frag');
    if (r.ok) {
      expect(r.url.pathname).toBe('/a/b');
      expect(r.url.search).toBe('?x=1');
      expect(r.url.hash).toBe('#frag');
    } else {
      expect.unreachable();
    }
  });
});
