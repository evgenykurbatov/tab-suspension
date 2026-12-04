import {
  NO_GROUP,
  setProtected,
  suspendGroup,
  suspendIdleTabs,
  suspendOtherTabs,
  suspendTab,
  suspendTabs,
} from './suspender.js';

const SWEEP_ALARM = 'idle-sweep';
const SWEEP_PERIOD_MINUTES = 1;

const MENU = {
  tab: 'suspend-tab',
  group: 'suspend-group',
  others: 'suspend-others',
};

// Firefox exposes its richer `menus` API (tab strip context, onShown);
// Chromium only has `contextMenus`.
const menus = globalThis.browser?.menus ?? chrome.contextMenus;
const TAB_CONTEXT = menus.ContextType?.TAB; // Firefox only: the tab strip menu.

// ---------------------------------------------------------------- setup ---

async function ensureAlarm() {
  const existing = await chrome.alarms.get(SWEEP_ALARM);
  if (!existing) {
    await chrome.alarms.create(SWEEP_ALARM, { periodInMinutes: SWEEP_PERIOD_MINUTES });
  }
}

function createMenus() {
  menus.removeAll(() => {
    const contexts = ['page', 'action', ...(TAB_CONTEXT ? [TAB_CONTEXT] : [])];
    menus.create({ id: MENU.tab, title: 'Suspend tab', contexts });
    menus.create({ id: MENU.group, title: "Suspend tab's group", contexts });
    menus.create({ id: MENU.others, title: 'Suspend other tabs in window', contexts });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  createMenus();
  ensureAlarm();
});

chrome.runtime.onStartup.addListener(ensureAlarm);

// ------------------------------------------------------------- triggers ---

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SWEEP_ALARM) suspendIdleTabs();
});

// If the tab is part of a multi-tab selection (Ctrl/Shift+click in the tab
// strip), act on the whole selection.
async function selectionOf(tab) {
  if (!tab.highlighted) return [tab.id];
  const selected = await chrome.tabs.query({ windowId: tab.windowId, highlighted: true });
  return selected.length > 1 ? selected.map((t) => t.id) : [tab.id];
}

async function runAction(action, tab) {
  if (!tab?.id) return 0;
  switch (action) {
    case MENU.tab:
      return suspendTabs(await selectionOf(tab));
    case MENU.group:
      return suspendGroup(tab.groupId);
    case MENU.others:
      return suspendOtherTabs(tab.id);
    default:
      return 0;
  }
}

menus.onClicked.addListener((info, tab) => {
  runAction(info.menuItemId, tab);
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  runAction(command, tab);
});

// Grey out "Suspend tab's group" when the tab is not grouped.
function setGroupItemEnabled(tab) {
  return menus.update(MENU.group, { enabled: tab.groupId !== NO_GROUP });
}

if (menus.onShown) {
  // Firefox: decide when the menu opens, for the tab that was right-clicked
  // (which is not necessarily the active one).
  menus.onShown.addListener(async (info, tab) => {
    if (!tab) return;
    await setGroupItemEnabled(tab);
    menus.refresh();
  });
} else {
  // Chromium: the menu always refers to the active tab; track it.
  const refresh = async (tabId) => {
    try {
      await setGroupItemEnabled(await chrome.tabs.get(tabId));
    } catch {
      // Tab closed or menu not created yet.
    }
  };
  chrome.tabs.onActivated.addListener(({ tabId }) => refresh(tabId));
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if ('groupId' in changeInfo && tab.active) refresh(tabId);
  });
}

// ------------------------------------------------ messages from the popup ---

const handlers = {
  'suspend-tab': ({ tabId }) => suspendTab(tabId),
  'suspend-group': ({ groupId }) => suspendGroup(groupId),
  'suspend-others': ({ tabId }) => suspendOtherTabs(tabId),
  'set-protected': ({ tabId, value }) => setProtected(tabId, value),
  'run-idle-sweep': () => suspendIdleTabs(),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message?.type];
  if (!handler) return false;
  Promise.resolve(handler(message))
    .then((result) => sendResponse({ ok: true, result }))
    .catch((error) => sendResponse({ ok: false, error: String(error?.message ?? error) }));
  return true; // Keep the channel open for the async response.
});
