// Suspension logic built on the native tab discarding API.
//
// A discarded tab stays in the tab strip (title and favicon are kept) and the
// browser reloads it automatically when it is activated, so the extension
// only has to decide *which* tabs to discard and *when*.

import { getSettings, isWhitelisted } from '../common/settings.js';

export const NO_GROUP = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;

// A tab the user marked "never auto-suspend". The native `autoDiscardable`
// flag is used for this, so the browser's own memory saver leaves it alone too.
export function isProtected(tab) {
  return tab.autoDiscardable === false;
}

async function getTab(tabId) {
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    return null; // Tab was closed in the meantime.
  }
}

async function discard(tab) {
  if (tab.discarded) return false;
  try {
    await chrome.tabs.discard(tab.id);
    return true;
  } catch (error) {
    // E.g. some internal pages cannot be discarded.
    console.warn(`Cannot discard tab ${tab.id} (${tab.url}):`, error);
    return false;
  }
}

// The active tab of a window cannot be discarded. Move focus to the nearest
// tab that is not about to be discarded, preferring tabs that are still
// loaded (activating a discarded tab would reload it) and the right neighbour.
async function activateNeighbour(activeTab, excludedIds) {
  const tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
  const candidates = tabs.filter((t) => t.id !== activeTab.id && !excludedIds.has(t.id));
  if (!candidates.length) return false;

  const distance = (t) => Math.abs(t.index - activeTab.index);
  const isLeft = (t) => (t.index < activeTab.index ? 1 : 0);
  candidates.sort(
    (a, b) =>
      Number(a.discarded) - Number(b.discarded) ||
      distance(a) - distance(b) ||
      isLeft(a) - isLeft(b),
  );

  try {
    await chrome.tabs.update(candidates[0].id, { active: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Discards the given tabs. If one of them is the active tab of its window,
 * another tab outside the set is activated first; if there is none, that tab
 * is left loaded.
 * @returns {Promise<number>} number of tabs actually discarded.
 */
export async function suspendTabs(tabIds) {
  const ids = new Set(tabIds);
  let count = 0;
  for (const tabId of ids) {
    const tab = await getTab(tabId);
    if (!tab || tab.discarded) continue;
    if (tab.active && !(await activateNeighbour(tab, ids))) continue;
    if (await discard(tab)) count++;
  }
  return count;
}

// Tabs skipped by bulk operations (group / other tabs): tabs marked
// "never suspend" and tabs currently playing audio.
function isBulkCandidate(tab) {
  return !tab.discarded && !isProtected(tab) && !tab.audible;
}

export async function suspendTab(tabId) {
  return suspendTabs([tabId]);
}

export async function suspendGroup(groupId) {
  if (groupId === NO_GROUP || groupId == null) return 0;
  const tabs = await chrome.tabs.query({ groupId });
  return suspendTabs(tabs.filter(isBulkCandidate).map((t) => t.id));
}

export async function suspendOtherTabs(tabId) {
  const tab = await getTab(tabId);
  if (!tab) return 0;
  const tabs = await chrome.tabs.query({ windowId: tab.windowId });
  return suspendTabs(tabs.filter((t) => t.id !== tab.id && isBulkCandidate(t)).map((t) => t.id));
}

export async function setProtected(tabId, value) {
  await chrome.tabs.update(tabId, { autoDiscardable: !value });
}

// Why a tab would not be suspended automatically, or null if it would be.
export function autoSuspendBlocker(tab, settings) {
  if (tab.active) return 'active';
  if (tab.discarded) return 'suspended';
  if (isProtected(tab)) return 'protected';
  if (settings.skipPinned && tab.pinned) return 'pinned';
  if (settings.skipAudible && tab.audible) return 'audible';
  if (isWhitelisted(tab.url, settings.whitelist)) return 'whitelisted';
  return null;
}

/**
 * Discards every tab that has not been used for `idleMinutes`.
 * Relies on the native `tab.lastAccessed` timestamp (Chrome 121+, Firefox).
 */
export async function suspendIdleTabs() {
  const settings = await getSettings();
  if (!settings.autoSuspendEnabled) return 0;

  const cutoff = Date.now() - settings.idleMinutes * 60_000;
  const tabs = await chrome.tabs.query({ active: false, discarded: false });
  const idle = tabs.filter(
    (tab) =>
      typeof tab.lastAccessed === 'number' &&
      tab.lastAccessed <= cutoff &&
      tab.status !== 'loading' &&
      !autoSuspendBlocker(tab, settings),
  );

  let count = 0;
  for (const tab of idle) {
    if (await discard(tab)) count++;
  }
  return count;
}
