// Browser-independent end-to-end checks. A driver (chromium.mjs, firefox.mjs)
// starts the browser with the extension, opens one of the extension's pages
// and passes `run(body)`, which executes an async function body in that page
// and returns its JSON-serializable result.
import { createServer } from 'node:http';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, what, timeout = 20000) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${what}${lastError ? `: ${lastError.message}` : ''}`);
}

// Local HTTP server for the pages that get suspended. Counts requests per
// path, so a reload after activation is observable. No caching, so a reload
// always hits the server.
export async function startPageServer() {
  const hits = {};
  const server = createServer((req, res) => {
    hits[req.url] = (hits[req.url] ?? 0) + 1;
    res.setHeader('content-type', 'text/html');
    res.setHeader('cache-control', 'no-store');
    res.end(`<title>page ${req.url}</title><h1>${req.url}</h1>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, hits, close: () => server.close() };
}

/** @returns {Promise<number>} number of failed checks. */
export async function runSuite(run, { origin, hits }) {
  let failures = 0;
  const check = (name, condition, detail) => {
    console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${condition ? '' : `  ${JSON.stringify(detail)}`}`);
    if (!condition) failures++;
  };

  await run(`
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
        if (t.status === 'complete' && !t.discarded && t.url.startsWith('http')) return t;
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    globalThis.openUrl = async (url, extra = {}) => {
      const t = await chrome.tabs.create({ url, active: false, ...extra });
      await loaded(t.id);
      return t.id;
    };
    globalThis.open = (path, extra) => openUrl(origin + path, extra);
    globalThis.self_ = (await chrome.tabs.getCurrent()).id;
  `);

  // 1. Discard a specific (background) tab; it stays in the tab strip.
  let r = await run(`
    const a = await open('/a');
    globalThis.A = a;
    const before = (await chrome.tabs.query({})).length;
    const res = await send('suspend-tab', { tabId: a });
    const t = await get(a);
    return { res, discarded: t.discarded, title: t.title, sameCount: before === (await chrome.tabs.query({})).length };
  `);
  check('suspend a background tab', r.res.ok && r.res.result === 1 && r.discarded, r);
  check('suspended tab stays in the tab strip with its title', r.sameCount && r.title === 'page /a', r);

  // 2. Discard every tab of a group.
  r = await run(`
    const b = await open('/b'), c = await open('/c'), outside = await open('/outside');
    const groupId = await chrome.tabs.group({ tabIds: [b, c] });
    const res = await send('suspend-group', { groupId });
    return { res, b: (await get(b)).discarded, c: (await get(c)).discarded, outside: (await get(outside)).discarded };
  `);
  check('suspend a tab group', r.res.result === 2 && r.b && r.c && !r.outside, r);

  // 3. The active tab: focus moves to a neighbour first, then it is discarded.
  r = await run(`
    const d = await open('/d', { active: true });
    const res = await send('suspend-tab', { tabId: d });
    const [active] = await chrome.tabs.query({ active: true, windowId: (await get(d)).windowId });
    return { res, discarded: (await get(d)).discarded, activeId: active.id, activeDiscarded: active.discarded, dFollowed: cur(d) };
  `);
  check(
    'suspend the active tab (switches to a loaded neighbour)',
    r.res.result === 1 && r.discarded && r.dFollowed !== r.activeId && !r.activeDiscarded,
    r,
  );

  // 4. Activating a discarded tab reloads it natively.
  const hitsBefore = hits['/a'];
  r = await run(`
    await chrome.tabs.update(cur(A), { active: true });
    const t = await loaded(A);
    await chrome.tabs.update(self_, { active: true });
    return { discarded: t.discarded, status: t.status };
  `);
  check('activating a suspended tab reloads it', !r.discarded && hits['/a'] === hitsBefore + 1, {
    ...r,
    hits: hits['/a'],
  });

  // 5. Idle sweep honours protection and the whitelist, and leaves a tab
  //    that was just opened in the background alone.
  console.log('...  waiting 65 s for tabs to become idle (idle period = 1 min)');
  await run(`
    globalThis.E = await open('/e');
    globalThis.F = await open('/f');
    globalThis.G = await openUrl(${JSON.stringify(origin.replace('127.0.0.1', 'localhost') + '/g')});
    await send('set-protected', { tabId: self_, value: true });
    await send('set-protected', { tabId: F, value: true });
    await chrome.storage.sync.set({ whitelist: ['localhost'], idleMinutes: 1 });
  `);
  await sleep(65_000);
  r = await run(`
    const h = await open('/h');
    await send('run-idle-sweep');
    return { e: (await get(E)).discarded, f: (await get(F)).discarded, g: (await get(G)).discarded, h: (await get(h)).discarded };
  `);
  check('idle tab is suspended automatically', r.e, r);
  check('"never auto-suspend" tab is kept', !r.f, r);
  check('whitelisted site is kept', !r.g, r);
  check('tab just opened in the background is kept', !r.h, r);

  return failures;
}

export function report(failures) {
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exitCode = failures ? 1 : 0;
}
