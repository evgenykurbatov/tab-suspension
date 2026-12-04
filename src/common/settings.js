// Settings shared by the background worker, the popup and the options page.

export const DEFAULT_SETTINGS = Object.freeze({
  autoSuspendEnabled: true,
  idleMinutes: 30,
  skipPinned: true,
  skipAudible: true,
  // Hostnames that are never suspended automatically. An entry also
  // matches its subdomains: "example.com" covers "mail.example.com".
  whitelist: [],
});

export const MIN_IDLE_MINUTES = 1;
export const MAX_IDLE_MINUTES = 7 * 24 * 60;

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(patch) {
  await chrome.storage.sync.set(patch);
}

export function clampIdleMinutes(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_SETTINGS.idleMinutes;
  return Math.min(MAX_IDLE_MINUTES, Math.max(MIN_IDLE_MINUTES, n));
}

// Turns free-form text (one entry per line, or separated by commas/spaces)
// into a list of normalized hostnames. Accepts "*.example.com" and full URLs.
export function parseWhitelist(text) {
  const entries = String(text)
    .split(/[\s,]+/)
    .map((entry) => normalizeHost(entry))
    .filter(Boolean);
  return [...new Set(entries)];
}

function normalizeHost(entry) {
  let value = entry.trim().toLowerCase();
  if (!value) return '';
  if (value.includes('://')) {
    try {
      value = new URL(value).hostname;
    } catch {
      return '';
    }
  }
  return value.replace(/^\*\./, '').replace(/^\.+|\.+$/g, '').split('/')[0];
}

export function isWhitelisted(url, whitelist) {
  if (!url || !whitelist?.length) return false;
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host) return false;
  return whitelist.some((entry) => host === entry || host.endsWith('.' + entry));
}
