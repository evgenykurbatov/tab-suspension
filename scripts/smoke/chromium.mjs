// End-to-end smoke test in headless Chromium, driven over the Chrome
// DevTools Protocol. No dependencies (Node 22+ for the WebSocket global).
// Usage: npm run test:chromium   (CHROME_BIN overrides the browser binary)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { report, runSuite, sleep, startPageServer, waitFor } from './suite.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const extensionDir = join(root, 'dist', 'chromium');
const chromeBin = process.env.CHROME_BIN ?? 'chromium';
const debugPort = 9333;

const pages = await startPageServer();

// Snap-packaged Chromium cannot see the host /tmp, so keep the profile in dist/.
const profile = mkdtempSync(join(root, 'dist', '.profile-chromium-'));
const browser = spawn(
  chromeBin,
  [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    `--load-extension=${extensionDir}`,
    `--disable-extensions-except=${extensionDir}`,
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

async function devtools(path, method = 'GET') {
  const res = await fetch(`http://127.0.0.1:${debugPort}${path}`, { method });
  return res.json();
}

function connect(url) {
  const ws = new WebSocket(url);
  let nextId = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    msg.error ? entry.reject(new Error(msg.error.message)) : entry.resolve(msg.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return new Promise((resolve) => (ws.onopen = () => resolve({ send, close: () => ws.close() })));
}

let failures = 0;
try {
  // Headless Chromium also runs built-in component extensions; pick ours.
  const worker = await waitFor(
    async () =>
      (await devtools('/json/list')).find(
        (t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension://') && t.url.endsWith('/background/main.js'),
      ),
    'extension service worker',
  );
  const extensionId = new URL(worker.url).host;
  // An extension page has the same chrome.* access as the popup.
  const page = await devtools(`/json/new?chrome-extension://${extensionId}/popup/popup.html`, 'PUT');
  const client = await connect(page.webSocketDebuggerUrl);

  const run = async (body) => {
    const { result, exceptionDetails } = await client.send('Runtime.evaluate', {
      expression: `(async () => { ${body} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await waitFor(() => run('return document.readyState === "complete" && !!globalThis.chrome?.tabs'), 'extension page');

  failures += await runSuite(run, pages);

  // Screenshot of the popup UI with the resulting state, for a visual check.
  await client.send('Emulation.setDeviceMetricsOverride', { width: 380, height: 580, deviceScaleFactor: 1, mobile: false });
  await client.send('Page.reload');
  await sleep(1000);
  const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(root, 'dist', 'popup-chromium.png'), Buffer.from(data, 'base64'));
  console.log('...  popup screenshot saved to dist/popup-chromium.png');
  client.close();
} catch (error) {
  console.error(error);
  failures++;
} finally {
  browser.kill();
  pages.close();
  setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500);
}
report(failures);
