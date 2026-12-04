// End-to-end smoke test in headless Firefox, driven over WebDriver BiDi.
// The extension is installed temporarily (no signing needed).
// Usage: npm run test:firefox
//
// Firefox is taken from FIREFOX_BIN if set; otherwise the latest official
// release is downloaded from Mozilla into dist/firefox-bin/ on first run.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { report, runSuite, startPageServer, waitFor } from './suite.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const extensionDir = join(root, 'dist', 'firefox');
const debugPort = 9334;
const DOWNLOAD_URL = 'https://download.mozilla.org/?product=firefox-latest-ssl&os=linux64&lang=en-US';

async function ensureFirefox() {
  if (process.env.FIREFOX_BIN) return process.env.FIREFOX_BIN;
  const dir = join(root, 'dist', 'firefox-bin');
  const bin = join(dir, 'firefox', 'firefox');
  if (existsSync(bin)) return bin;

  console.log('...  downloading Firefox (first run only)');
  const res = await fetch(DOWNLOAD_URL);
  if (!res.ok) throw new Error(`Firefox download failed: HTTP ${res.status}`);
  const archiveName = new URL(res.url).pathname.split('/').pop();
  if (!/^firefox-[\d.]+\.tar\.(xz|bz2)$/.test(archiveName)) {
    throw new Error(`Unexpected Firefox download: ${res.url}`);
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const archive = join(dir, archiveName);
  writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
  execFileSync('tar', ['-xf', archive, '-C', dir]);
  rmSync(archive);
  console.log(`...  installed ${archiveName.replace(/\.tar\..*$/, '')} into dist/firefox-bin`);
  return bin;
}

const addonId = JSON.parse(readFileSync(join(extensionDir, 'manifest.json'), 'utf8')).browser_specific_settings.gecko.id;
// Fixing the extension's internal UUID lets the test open its pages by URL.
const extensionUuid = randomUUID();

const firefoxBin = await ensureFirefox();
const pages = await startPageServer();

const profile = mkdtempSync(join(root, 'dist', '.profile-firefox-'));
const prefs = {
  'extensions.webextensions.uuids': JSON.stringify({ [addonId]: extensionUuid }),
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'app.update.disabledForTesting': true,
};
writeFileSync(
  join(profile, 'user.js'),
  Object.entries(prefs)
    .map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`)
    .join('\n'),
);

const browser = spawn(firefoxBin, ['-headless', '-no-remote', '-profile', profile, '--remote-debugging-port', String(debugPort)], {
  // Test-only: lets the driver run code in the browser UI (see below).
  env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
  stdio: 'ignore',
});

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let nextId = 0;
    const pending = new Map();
    ws.onerror = () => reject(new Error(`Cannot connect to ${url}`));
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      const entry = pending.get(msg.id);
      if (!entry) return; // Events.
      pending.delete(msg.id);
      msg.type === 'error' ? entry.reject(new Error(`${msg.error}: ${msg.message}`)) : entry.resolve(msg.result);
    };
    const send = (method, params = {}) =>
      new Promise((res, rej) => {
        const id = ++nextId;
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
    ws.onopen = () => resolve({ send, close: () => ws.close() });
  });
}

let failures = 0;
try {
  const bidi = await waitFor(() => connect(`ws://127.0.0.1:${debugPort}/session`), 'Firefox WebDriver BiDi');
  await bidi.send('session.new', { capabilities: {} });
  await bidi.send('webExtension.install', { extensionData: { type: 'path', path: extensionDir } });

  // WebDriver may not navigate a content tab to a moz-extension:// page, so
  // open it from the browser UI (chrome) context like a user would.
  const pageUrl = `moz-extension://${extensionUuid}/popup/popup.html`;
  const { contexts: chromeContexts } = await bidi.send('browsingContext.getTree', { 'moz:scope': 'chrome' });
  await bidi.send('script.evaluate', {
    expression: `openTrustedLinkIn(${JSON.stringify(pageUrl)}, 'tab')`,
    target: { context: chromeContexts[0].context },
    awaitPromise: false,
  });
  const context = await waitFor(async () => {
    const { contexts } = await bidi.send('browsingContext.getTree', {});
    return contexts.find((c) => c.url === pageUrl)?.context;
  }, 'extension page tab');

  const run = async (body) => {
    const response = await bidi.send('script.evaluate', {
      expression: `(async () => JSON.stringify(await (async () => { ${body} })()))()`,
      target: { context },
      awaitPromise: true,
    });
    if (response.type === 'exception') throw new Error(response.exceptionDetails.text);
    return response.result.type === 'string' ? JSON.parse(response.result.value) : undefined;
  };
  await waitFor(() => run('return !!globalThis.chrome?.tabs'), 'extension page');
  const version = await run('return (await browser.runtime.getBrowserInfo()).version');
  console.log(`...  Firefox ${version}`);

  failures += await runSuite(run, pages);

  // No popup screenshot here: WebDriver BiDi cannot capture extension pages.

  await bidi.send('session.end').catch(() => {});
  bidi.close();
} catch (error) {
  console.error(error);
  failures++;
} finally {
  browser.kill();
  pages.close();
  setTimeout(() => rmSync(profile, { recursive: true, force: true }), 1000);
}
report(failures);
