// End-to-end smoke test: loads dist/chromium into a headless Chromium and
// drives it through the DevTools protocol (no dependencies; Node 22+).
// Usage: npm run test:chromium   (CHROME_BIN overrides the browser binary)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const extensionDir = join(root, 'dist', 'chromium');
const chromeBin = process.env.CHROME_BIN ?? 'chromium';
const debugPort = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ----------------------------------------------------- local test pages ---
const hits = {};
const server = createServer((req, res) => {
  hits[req.url] = (hits[req.url] ?? 0) + 1;
  res.setHeader('content-type', 'text/html');
  res.setHeader('cache-control', 'no-store');
  res.end(`<title>page ${req.url}</title><h1>${req.url}</h1>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

// ------------------------------------------------------------- browser ---
// Snap-packaged Chromium cannot see the host /tmp, so keep the profile in dist/.
const profile = mkdtempSync(join(root, 'dist', '.profile-'));
const chrome = spawn(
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

function cleanup() {
  chrome.kill();
  server.close();
  setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500);
}

async function devtools(path, method = 'GET') {
  const res = await fetch(`http://127.0.0.1:${debugPort}${path}`, { method });
  return res.json();
}

async function waitFor(fn, what, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // Not ready yet.
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${what}`);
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

// Runs an async function body inside the extension page.
async function run(client, body) {
  const { result, exceptionDetails } = await client.send('Runtime.evaluate', {
    expression: `(async () => { ${body} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

// ---------------------------------------------------------------- tests ---
let failures = 0;
function check(name, condition, detail = '') {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${condition ? '' : `  ${detail}`}`);
  if (!condition) failures++;
}

try {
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
  await waitFor(() => run(client, 'return document.readyState === "complete" && !!globalThis.chrome?.tabs'), 'extension page');

  await run(
    client,
    `
    const origin = ${JSON.stringify(origin)};
    globalThis.send = (type, p = {}) => chrome.runtime.sendMessage({ type, ...p });
    // Discarding may give a tab a new id (tabs.onReplaced); follow the chain.
    globalThis.replaced = new Map();
    chrome.tabs.onReplaced.addListener((added, removed) => replaced.set(removed, added));
    globalThis.cur = (id) => {
      while (replaced.has(id)) id = replaced.get(id);
      return id;
    };
    globalThis.get = (id) => chrome.tabs.get(cur(id));
    globalThis.loaded = async (id) => {
      for (;;) {
        const t = await get(id);
        if (t.status === 'complete' && !t.discarded) return t;
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    globalThis.open = async (path, extra = {}) => {
      const t = await chrome.tabs.create({ url: origin + path, active: false, ...extra });
      await loaded(t.id);
      return t.id;
    };
    globalThis.self_ = (await chrome.tabs.getCurrent()).id;
  `,
  );

  // 1. Discard a specific (background) tab; it stays in the tab strip.
  let r = await run(
    client,
    `
    const a = await open('/a');
    globalThis.A = a;
    const before = (await chrome.tabs.query({})).length;
    const res = await send('suspend-tab', { tabId: a });
    const t = await get(a);
    return { res, discarded: t.discarded, title: t.title, sameCount: before === (await chrome.tabs.query({})).length };
  `,
  );
  check('suspend a background tab', r.res.ok && r.res.result === 1 && r.discarded, JSON.stringify(r));
  check('suspended tab stays in the tab strip with its title', r.sameCount && r.title === 'page /a', JSON.stringify(r));

  // 2. Discard every tab of a group.
  r = await run(
    client,
    `
    const b = await open('/b'), c = await open('/c'), outside = await open('/outside');
    const groupId = await chrome.tabs.group({ tabIds: [b, c] });
    const res = await send('suspend-group', { groupId });
    return { res, b: (await get(b)).discarded, c: (await get(c)).discarded, outside: (await get(outside)).discarded };
  `,
  );
  check('suspend a tab group', r.res.result === 2 && r.b && r.c && !r.outside, JSON.stringify(r));

  // 3. The active tab: focus moves to a neighbour first, then it is discarded.
  r = await run(
    client,
    `
    const d = await open('/d', { active: true });
    const res = await send('suspend-tab', { tabId: d });
    const [active] = await chrome.tabs.query({ active: true, windowId: (await get(d)).windowId });
    return { res, discarded: (await get(d)).discarded, activeId: active.id, activeDiscarded: active.discarded, dFollowed: cur(d) };
  `,
  );
  check(
    'suspend the active tab (switches to a loaded neighbour)',
    r.res.result === 1 && r.discarded && r.dFollowed !== r.activeId && !r.activeDiscarded,
    JSON.stringify(r),
  );

  // 4. Activating a discarded tab reloads it natively.
  const hitsBefore = hits['/a'];
  r = await run(
    client,
    `
    await chrome.tabs.update(cur(A), { active: true });
    const t = await loaded(A);
    await chrome.tabs.update(self_, { active: true });
    return { discarded: t.discarded, status: t.status };
  `,
  );
  check('activating a suspended tab reloads it', !r.discarded && hits['/a'] === hitsBefore + 1, JSON.stringify({ ...r, hits: hits['/a'] }));

  // 5. Idle sweep honours protection and the whitelist.
  console.log('...  waiting 65 s for tabs to become idle (idle period = 1 min)');
  await run(
    client,
    `
    globalThis.E = await open('/e');
    globalThis.F = await open('/f');
    globalThis.G = await chrome.tabs.create({ url: ${JSON.stringify(origin.replace('127.0.0.1', 'localhost') + '/g')}, active: false }).then((t) => loaded(t.id)).then((t) => t.id);
    await send('set-protected', { tabId: self_, value: true });
    await send('set-protected', { tabId: F, value: true });
    await chrome.storage.sync.set({ whitelist: ['localhost'], idleMinutes: 1 });
  `,
  );
  await sleep(65_000);
  r = await run(
    client,
    `
    await send('run-idle-sweep');
    return { e: (await get(E)).discarded, f: (await get(F)).discarded, g: (await get(G)).discarded, a: (await get(A)).discarded };
  `,
  );
  check('idle tab is suspended automatically', r.e, JSON.stringify(r));
  check('"never auto-suspend" tab is kept', !r.f, JSON.stringify(r));
  check('whitelisted site is kept', !r.g, JSON.stringify(r));

  // Screenshot of the popup UI with the resulting state, for a visual check.
  await client.send('Emulation.setDeviceMetricsOverride', { width: 380, height: 580, deviceScaleFactor: 1, mobile: false });
  await client.send('Page.reload');
  await sleep(1000);
  const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(root, 'dist', 'popup-screenshot.png'), Buffer.from(data, 'base64'));
  console.log('...  popup screenshot saved to dist/popup-screenshot.png');

  client.close();
} catch (error) {
  console.error(error);
  failures++;
} finally {
  cleanup();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exitCode = failures ? 1 : 0;
