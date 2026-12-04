# Tab Suspension

Browser extension for Chromium-based browsers and Firefox that suspends tabs
using the browser's **native** tab discarding API (`tabs.discard()`). A
discarded tab frees its memory but stays in the tab bar with its title and
favicon, and the browser reloads it automatically when you switch to it. No
placeholder pages are used.

Supported: Chromium 121+ (Chrome, Brave, Vivaldi, Edge, Opera) and
Firefox 140+.

## Features

| Feature | How |
| --- | --- |
| Suspend a specific tab | Popup (button per tab), right-click menu, `Alt+Shift+S` |
| Suspend all tabs in a group | Popup (button per group), right-click menu, `Alt+Shift+G` |
| Suspend all other tabs in the window | Popup, right-click menu, optional shortcut |
| Automatic suspension after an idle period | Options page; checked every minute against the native `tab.lastAccessed` |
| Keep tabs in the tab bar | Native discard behaviour |
| Reload a suspended tab when activated | Native discard behaviour |

The right-click menu is on the page and on the toolbar icon. In Firefox it is
also on the **tabs themselves** (Chromium doesn't let extensions add items
there).

Details:

- **Active tab.** The browser cannot discard the active tab, so the extension
  first switches to the nearest tab that isn't being suspended, preferring tabs
  that are still loaded. If no such tab exists, the active tab stays loaded.
- **Several selected tabs.** If you select several tabs (Ctrl/Shift+click in
  the tab bar), "Suspend tab" suspends all of them.
- **Bulk actions** (suspend a group, suspend other tabs) skip tabs marked
  "Never auto-suspend" and tabs playing audio.
- **Never auto-suspend this tab** (popup checkbox) sets the native
  `autoDiscardable: false` flag, so the browser's own memory-saving unloading
  also leaves the tab alone.
- **Automatic suspension** also skips pinned tabs, tabs playing audio (both
  configurable) and whitelisted sites. A whitelist entry covers its subdomains.
- In current Chromium, discarding a tab gives it a new tab ID
  (`tabs.onReplaced`); Firefox keeps the ID.

## Installation

Building needs [Node.js](https://nodejs.org/) 20 or newer and the source code:

```sh
git clone https://github.com/evgenykurbatov/tab-suspension.git
cd tab-suspension
```

Only the commands for your browser download anything browser-specific;
building for Chromium never installs Firefox tools, and vice versa.

### Chromium, Chrome, Brave, Vivaldi, Edge, Opera

The extension isn't in the Chrome Web Store, so you load it unpacked. It stays
installed across browser restarts.

1. Build it into a folder **outside the repo**:

   ```sh
   npm run build:chromium -- --out ~/Extensions/tab-suspension-chromium
   ```

2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select `~/Extensions/tab-suspension-chromium`.
4. Optionally, pin the toolbar icon from the puzzle-piece menu, and change the
   shortcuts at `chrome://extensions/shortcuts`.

The browser runs the extension straight from that folder, so don't move or
delete it.

Why a separate folder: `dist/chromium` is a working folder that gets rebuilt
during development, for example by `npm run test:chromium`, and an extension
installed from there changes whenever that happens. The install folder changes
only when you rebuild it.

> Snap-packaged Chromium cannot read hidden folders directly in your home
> directory (such as `~/.local`), so use a visible folder like
> `~/Extensions`.

### Firefox

Release and Beta Firefox (the standard downloads, and e.g. the Ubuntu snap)
keep only extensions signed by Mozilla installed permanently. Pick one:

- **Signed `.xpi` file (permanent).** Signed builds are attached to the
  project's [GitHub releases](https://github.com/evgenykurbatov/tab-suspension/releases).
  Download the `.xpi`, then in Firefox open `about:addons`, click the gear
  icon, choose **Install Add-on From File…** and select it (or drag the file
  into a Firefox window).
- **Temporary (for trying it out).** Run `npm run build:firefox`, open
  `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and
  select `dist/firefox/manifest.json`. Firefox removes it when it restarts.
- **Unsigned, permanent.** Firefox ESR, Developer Edition, Nightly and
  unbranded builds can install unsigned extensions: set
  `xpinstall.signatures.required` to `false` in `about:config`, run
  `npm run pack:firefox`, and install
  `dist/tab-suspension-firefox-<version>.zip` with **Install Add-on From
  File…**. Release and Beta Firefox ignore that setting.

Change the shortcuts in `about:addons` → gear icon → **Manage Extension
Shortcuts** (or with the button on the extension's settings page).

### Updating

Unpacked and self-installed extensions don't update automatically. Updating
keeps your settings, whitelist, shortcuts and toolbar placement. Suspended tabs
stay suspended and tabs marked "Never auto-suspend" keep that mark: both states
belong to the browser, not the extension.

**Chromium:**

1. Get the new code and rebuild into the **same** install folder:

   ```sh
   cd tab-suspension
   git pull
   npm run build:chromium -- --out ~/Extensions/tab-suspension-chromium
   ```

2. Open `chrome://extensions` and click the reload ↻ button on the Tab
   Suspension card. Restarting the browser also picks up the new version.

The version number on the card shows which version is loaded. Because the
folder path stays the same, the browser treats the update as the same
extension. If you load a *different* folder instead, the browser installs a
separate extension with default settings; remove the old one from
`chrome://extensions`.

**Firefox:** install the new signed `.xpi` the same way as the first one. It
has the same add-on ID, so Firefox replaces the old version in place. A
temporary add-on is simply loaded again after `npm run build:firefox`.

## Layout

```
src/                 shared extension code (background, popup, options, icons)
platforms/<browser>/ per-browser manifest.json (chromium, firefox)
scripts/             build, checks, icon generator
scripts/smoke/       end-to-end tests: shared suite + one driver per browser
dist/                build output (git-ignored)
```

## Development

Requires Node.js 20 or newer (22+ for the smoke tests; `.nvmrc` pins 26). The
project has no npm dependencies; the Firefox tooling is fetched on demand (see
below).

```sh
npm run check            # syntax-check scripts, verify referenced files exist
npm run icons            # regenerate src/icons/*.png

npm run build:chromium   # -> dist/chromium   (add `-- --out <dir>` for another folder)
npm run pack:chromium    # -> dist/tab-suspension-chromium-<version>.zip
npm run test:chromium    # end-to-end smoke test in headless Chromium (~75 s)

npm run build:firefox    # -> dist/firefox    (also accepts `-- --out <dir>`)
npm run pack:firefox     # -> dist/tab-suspension-firefox-<version>.zip
npm run lint:firefox     # validate against addons.mozilla.org rules (web-ext)
npm run test:firefox     # end-to-end smoke test in headless Firefox (~75 s)
npm run sign:firefox     # get a signed .xpi from Mozilla (unlisted), see below
```

During development you can load `dist/chromium` unpacked as a second copy of
the extension: rebuild after editing `src/`, then press reload on its card.

### On-demand Firefox tooling

Nothing Firefox-specific is installed by `npm install` or the Chromium
commands:

- `lint:firefox` and `sign:firefox` run Mozilla's
  [web-ext](https://github.com/mozilla/web-ext) through `npx` at a pinned
  version, downloading it into npm's cache on first use.
- `test:firefox` uses `FIREFOX_BIN` if set; otherwise it downloads the latest
  official Firefox release from Mozilla into `dist/firefox-bin/` on its first
  run (about 90 MB) and reuses it afterwards. Delete that folder to get a newer
  Firefox.

### Smoke tests

Both tests run the same checks (`scripts/smoke/suite.mjs`): single-tab, group
and active-tab suspension, reload on activation, and automatic suspension with
its exemptions (protected, whitelisted, and freshly opened background tabs).

- Chromium is driven over the DevTools protocol. `chromium` is used unless
  `CHROME_BIN` is set, and a popup screenshot is saved to
  `dist/popup-chromium.png`.
- Firefox is driven over WebDriver BiDi, with the extension installed
  temporarily. The test starts Firefox with `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`
  so it can open the extension's page, which WebDriver otherwise refuses.

### Releasing a signed Firefox build

1. Increase `version` in **both** `platforms/*/manifest.json` (Mozilla signs
   each version number only once).
2. Create API credentials at
   <https://addons.mozilla.org/developers/addon/api/key/> and run:

   ```sh
   WEB_EXT_API_KEY=… WEB_EXT_API_SECRET=… npm run sign:firefox
   ```

   The signed `.xpi` is saved to `dist/`. It is signed as *unlisted*: Mozilla
   reviews it automatically but doesn't list it on addons.mozilla.org.
3. Attach the `.xpi` to a GitHub release.

The add-on ID `tab-suspension@evgenykurbatov` belongs to the AMO account that
signs it first. If you sign your own fork, change
`browser_specific_settings.gecko.id` in `platforms/firefox/manifest.json`.
