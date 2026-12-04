# Tab Suspension

Browser extension that suspends tabs using the browser's **native** tab
discarding API (`chrome.tabs.discard()`). A discarded tab frees its memory but
stays in the tab bar with its title and favicon, and the browser reloads it
automatically when you switch to it. No placeholder pages are used.

Status: Chromium version is done; Firefox is next.

## Features

| Feature | How |
| --- | --- |
| Suspend a specific tab | Popup (button per tab), page / toolbar-icon context menu, `Alt+Shift+S` |
| Suspend all tabs in a group | Popup (button per group), context menu, `Alt+Shift+G` |
| Suspend all other tabs in the window | Popup, context menu, optional shortcut |
| Automatic suspension after an idle period | Options page; checked every minute against the native `tab.lastAccessed` |
| Keep tabs in the tab bar | Native discard behaviour |
| Reload a suspended tab when activated | Native discard behaviour |

Details:

- **Active tab.** The browser cannot discard the active tab, so the extension
  first switches to the nearest tab that isn't being suspended, preferring tabs
  that are still loaded. If no such tab exists, the active tab stays loaded.
- **Bulk actions** (suspend a group, suspend other tabs) skip tabs marked
  "Never auto-suspend" and tabs playing audio.
- **Never auto-suspend this tab** (popup checkbox) sets the native
  `autoDiscardable: false` flag, so the browser's own Memory Saver also leaves
  the tab alone.
- **Automatic suspension** also skips pinned tabs, tabs playing audio (both
  configurable) and whitelisted sites. A whitelist entry covers its subdomains.
- In current Chromium, discarding a tab gives it a new tab ID
  (`tabs.onReplaced`).

## Layout

```
src/                 shared extension code (background, popup, options, icons)
platforms/<browser>/ per-browser manifest.json
scripts/             build, checks, icon generator, smoke test
dist/                build output (git-ignored)
```

## Development

Requires Node.js 20 or newer (`.nvmrc` pins 26). There are no npm dependencies.

```sh
npm run check            # syntax-check scripts, verify referenced files exist
npm run build:chromium   # -> dist/chromium
npm run pack:chromium    # -> dist/tab-suspension-chromium-<version>.zip
npm run test:chromium    # end-to-end smoke test in headless Chromium (~75 s)
npm run icons            # regenerate src/icons/*.png
```

To try it, open `chrome://extensions`, enable *Developer mode*, then use *Load
unpacked* and select `dist/chromium`. Run the build again after editing `src/`,
then press reload on the extension card.

The smoke test launches `chromium` (override it with `CHROME_BIN`) with the
built extension loaded. It checks single-tab, group and active-tab suspension,
reload on activation, and automatic suspension with its exemptions, then saves
a popup screenshot to `dist/popup-screenshot.png`.
