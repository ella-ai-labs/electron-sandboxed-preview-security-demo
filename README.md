# electron-sandboxed-preview-security-demo

A minimal, standalone Electron demo of **3-layer defense-in-depth for external link handling inside sandboxed HTML previews**, inspired by [deepseek-ai/deepseek-harness Discussion #14304](https://github.com/deepseek-ai/deepseek-harness/discussions/14304).

The preview iframe runs with the strictest sandbox: `sandbox="allow-scripts"` — no `allow-popups`, no `allow-same-origin`. The demo shows how to still open legitimate external links safely, without ever letting previewed script content launch the system browser or hijack the panel.

## The 4 repro cases

Inside the previewed HTML:

| # | Scenario | Without the fix | With the fix |
| :-- | :--- | :--- | :--- |
| 1 | `<a target="_blank">` | Silently dropped by Chromium (no `allow-popups`) | Bridge → Gate → system browser |
| 2 | Same-frame `<a href="https://...">` | Hijacks the preview panel | Bridge → Gate → system browser |
| 3 | `<a href="#anchor">` | — | Default in-page scroll preserved |
| 4 | `onclick="location.href=..."` | Hijacks panel or launches browser | Deny-only blocked, browser never opens |

## Architecture

```mermaid
flowchart TD
    A["User click inside previewed HTML<br/>(iframe: sandbox=allow-scripts)"] --> B{"Layer 1: In-Frame Click Bridge<br/>(iframe-bridge.ts)"}
    B -->|"untrusted event / no userActivation /<br/>#anchor / non-http(s)"| C["Ignore or default behavior"]
    B -->|"real user click on valid http(s) <a>"| D["parent.postMessage(payload)"]
    D --> E{"Layer 2: Parent Gate<br/>(parent-gate.ts)"}
    E -->|"event.source mismatch / bad payload /<br/>credentials / app host / rate limit (5 per 5s) /<br/>dedup (1s)"| F["Silently dropped"]
    E -->|"all checks pass"| G["window.open(url, noopener, noreferrer)"]
    G --> H{"Layer 3a: setWindowOpenHandler<br/>(navigation-guard.ts + external-url.ts)"}
    H -->|"valid"| I["shell.openExternal — system browser"]
    H -->|"invalid"| J["action: deny"]

    K["Scripted location.href navigation"] --> L{"Layer 3b: will-frame-navigate<br/>(!isMainFrame && frame.name starts with 'preview-sandbox-')"}
    L -->|"http(s) nav in preview subframe"| M["preventDefault() — DENY-ONLY,<br/>never calls openExternal"]
    L -->|"nested remote iframes"| N["Untouched, normal behavior"]
```

### Layers

1. **Layer 1 — In-frame click bridge** (`src/renderer/iframe-bridge.ts`): capture-phase click listener, pure closure (no globals exposed to previewed scripts). Requires `event.isTrusted && navigator.userActivation.isActive`, so synthetic `dispatchEvent(new MouseEvent(...))` clicks are rejected. Only valid `http:`/`https:` `<a>` hrefs are forwarded; `#fragment` anchors and other protocols keep default semantics.
2. **Layer 2 — Parent gate** (`src/renderer/parent-gate.ts`): verifies `event.source === frame.contentWindow`, validates payload shape, re-validates the URL via the shared checker, and applies a sliding-window rate limit (5 opens / 5 s) plus 1 s dedup to stop popup spam.
3. **Layer 3 — Electron main process** (`src/main/navigation-guard.ts` + `src/shared/external-url.ts`): a single `openableExternalUrl` validator (rejects malformed URLs, non-http(s) protocols, embedded credentials, >2048 chars, app-owned hosts) backs `setWindowOpenHandler` (validate → `shell.openExternal`, always deny the window) and `will-navigate` (block main-frame external nav). `will-frame-navigate` is **scoped deny-only** for preview subframes — it never calls `openExternal`, because it cannot tell a user click from a scripted `location.href`. Nested remote iframes are unaffected.

**Why not just add `allow-popups`?** It breaks the least-privilege boundary: previewed scripts could spam `window.open` around the audit path, and it still wouldn't stop same-frame `location.href` hijacking. See the [case study](docs/case-study.md).

## Threat model

| Threat | Vector | Mitigated by |
| :--- | :--- | :--- |
| Scripted popup spam | `window.open()` loops in previewed JS | No `allow-popups`; rate limit + dedup in gate; deny in `setWindowOpenHandler` |
| Forged messages | Previewed JS calls `parent.postMessage` directly | `event.source` binding, payload shape, URL policy re-validation |
| Synthetic click forgery | `dispatchEvent(new MouseEvent(...))` | `isTrusted` + `userActivation.isActive` checks |
| Protocol abuse | `javascript:`, `file:`, `data:` hrefs | Protocol whitelist at every layer |
| Credential exfil URLs | `https://user:pass@host/` | Credential rejection in shared validator |
| SSRF-ish self-targeting | Links to the app's own hosts | `appHosts` rejection |
| Browser launch without user intent | Scripted `location.href` in preview iframe | Deny-only scoped `will-frame-navigate` |
| URL-length abuse | Megabyte-long hrefs | 2048-char cap |
| Breaking nested remote iframes | Over-broad frame guards | Guard scoped to `preview-sandbox-` name prefix |

## Quickstart

```bash
pnpm install
pnpm run typecheck   # tsc --noEmit
pnpm run build       # tsc -> dist/
pnpm test            # vitest + coverage
pnpm start           # launch the Electron demo
```

Click the 4 repro cases in the preview panel and watch the security event log on the right.

## Tests

Unit tests (Vitest + coverage) cover all layers:

- `tests/external-url.test.ts` — protocol whitelist, credentials, length caps, app-host matching (incl. subdomain and case handling)
- `tests/iframe-bridge.test.ts` — `isTrusted`/`userActivation` gating, anchor/protocol filtering, closure isolation, and an end-to-end bootstrap-script simulation
- `tests/parent-gate.test.ts` — source binding, payload shape, sliding-window rate limit, dedup, rejection-path invariants
- `tests/navigation-guard.test.ts` — window-open validate-and-deny, main-frame blocking, deny-only frame guard scope, nested-iframe passthrough

## Attribution

Root-cause analysis and design adapted from
[deepseek-ai/deepseek-harness Discussion #14304](https://github.com/deepseek-ai/deepseek-harness/discussions/14304).
Details in [docs/case-study.md](docs/case-study.md). MIT licensed.
