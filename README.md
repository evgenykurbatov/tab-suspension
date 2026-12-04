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

## Installation

The extension isn't in the Chrome Web Store, so you load it unpacked. This
works in Chromium, Chrome, Brave, Vivaldi, Edge and Opera, and the extension
stays installed across browser restarts.

1. Get the code and build it into a folder **outside the repo**. You need
   Node.js 20 or newer.

   ```sh
   git clone https://github.com/evgenykurbatov/tab-suspension.git
   cd tab-suspension
   npm run build:chromium -- --out ~/Extensions/tab-suspension-chromium
   ```

2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select `~/Extensions/tab-suspension-chromium`.
4. Optionally, pin the toolbar icon from the puzzle-piece menu, and change the
   shortcuts at `chrome://extensions/shortcuts`.

The browser runs the extension straight from that folder, so don't move or
delete it.

### Updating

Unpacked extensions don't update automatically. To install a new version:

1. Get the new code, in the folder you cloned:

   ```sh
   cd tab-suspension
   git pull
   ```

2. Rebuild into the **same** install folder:

   ```sh
   npm run build:chromium -- --out ~/Extensions/tab-suspension-chromium
   ```

3. Open `chrome://extensions` and click the reload ↻ button on the Tab
   Suspension card. Restarting the browser also picks up the new version.

The version number on the card shows which version is loaded. Because the
folder path stays the same, the browser treats the update as the same
extension, so you keep your settings, whitelist, shortcuts and pinned toolbar
icon. Suspended tabs stay suspended and tabs marked "Never auto-suspend" keep
that mark: both states belong to the browser, not the extension.

If you load a *different* folder instead, the browser installs a separate
extension with default settings. Remove the old one from `chrome://extensions`.

Why a separate folder: `dist/chromium` is a working folder that gets rebuilt
during development, for example by `npm run test:chromium`, and an extension
installed from there changes whenever that happens. The install folder changes
only when you rebuild it.

> Snap-packaged Chromium cannot read hidden folders directly in your home
> directory (such as `~/.local`), so use a visible folder like
> `~/Extensions`.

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
npm run build:chromium   # -> dist/chromium   (add `-- --out <dir>` for another folder)
npm run pack:chromium    # -> dist/tab-suspension-chromium-<version>.zip
npm run test:chromium    # end-to-end smoke test in headless Chromium (~75 s)
npm run icons            # regenerate src/icons/*.png
```

During development you can load `dist/chromium` unpacked as a second copy of
the extension: rebuild after editing `src/`, then press reload on its card.

The smoke test launches `chromium` (override it with `CHROME_BIN`) with the
built extension loaded. It checks single-tab, group and active-tab suspension,
reload on activation, and automatic suspension with its exemptions, then saves
a popup screenshot to `dist/popup-screenshot.png`.
