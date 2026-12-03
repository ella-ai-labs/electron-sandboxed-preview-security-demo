import { createParentMessageGate } from './parent-gate';
import { buildSandboxBootstrapScript } from './iframe-bridge';

const APP_HOSTS = ['preview.local'];

const DEMO_HTML_BODY = `<!DOCTYPE html>
<html>
<head>
<style>
  body { font-family: -apple-system, "Segoe UI", sans-serif; padding: 24px; color: #222; }
  li { margin: 14px 0; }
  #bottom-anchor-target { margin-top: 600px; color: #0a7d32; }
</style>
</head>
<body>
  <h2>Untrusted preview content (4 repro cases)</h2>
  <ol>
    <li><a href="https://example.com/target-blank" target="_blank">Case 1: target="_blank" external link</a></li>
    <li><a href="https://example.com/same-frame">Case 2: same-frame external link</a></li>
    <li><a href="#bottom-anchor-target">Case 3: in-page #anchor</a></li>
    <li><button onclick="location.href='https://example.com/scripted'">Case 4: scripted location.href</button></li>
  </ol>
  <div id="bottom-anchor-target">Bottom anchor target — Case 3 lands here.</div>
</body>
</html>`;

function logEvent(kind: 'ok' | 'blocked' | 'info', message: string): void {
  const panel = document.getElementById('event-log');
  if (!panel) return;
  const row = document.createElement('div');
  row.className = `evt ${kind}`;
  const time = document.createElement('span');
  time.className = 't';
  time.textContent = new Date().toLocaleTimeString();
  row.appendChild(time);
  row.appendChild(document.createTextNode(message));
  panel.appendChild(row);
  panel.scrollTop = panel.scrollHeight;
}

function bootstrap(): void {
  const frame = document.getElementById('preview-frame') as HTMLIFrameElement | null;
  if (!frame) return;

  const gate = createParentMessageGate({
    expectedSource: frame.contentWindow,
    openExternalLink: (url) => {
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    appHosts: APP_HOSTS,
  });

  window.addEventListener('message', (event) => {
    const decision = gate.handleMessage(event);
    if (decision.accepted) {
      logEvent('ok', `OPEN  ${decision.url}`);
    } else {
      logEvent('blocked', `BLOCK ${decision.reason} :: ${String(
        (event.data as Record<string, unknown> | null)?.url ?? '(no url)'
      )}`);
    }
  });

  logEvent('info', 'Parent gate armed (rate limit 5/5s, dedup 1s).');
  const html = buildSandboxBootstrapScript('*') + DEMO_HTML_BODY;
  frame.srcdoc = html;
  logEvent('info', 'Preview iframe loaded with click bridge (sandbox="allow-scripts").');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
