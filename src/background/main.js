import {
  NO_GROUP,
  setProtected,
  suspendGroup,
  suspendIdleTabs,
  suspendOtherTabs,
  suspendTab,
} from './suspender.js';

const SWEEP_ALARM = 'idle-sweep';
const SWEEP_PERIOD_MINUTES = 1;

const MENU = {
  tab: 'suspend-tab',
  group: 'suspend-group',
  others: 'suspend-others',
};

// ---------------------------------------------------------------- setup ---

async function ensureAlarm() {
  const existing = await chrome.alarms.get(SWEEP_ALARM);
  if (!existing) {
    await chrome.alarms.create(SWEEP_ALARM, { periodInMinutes: SWEEP_PERIOD_MINUTES });
  }
}

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    const contexts = ['page', 'action'];
    chrome.contextMenus.create({ id: MENU.tab, title: 'Suspend this tab', contexts });
    chrome.contextMenus.create({ id: MENU.group, title: "Suspend this tab's group", contexts });
    chrome.contextMenus.create({ id: MENU.others, title: 'Suspend other tabs in window', contexts });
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

async function runAction(action, tab) {
  if (!tab?.id) return 0;
  switch (action) {
    case MENU.tab:
      return suspendTab(tab.id);
    case MENU.group:
      return suspendGroup(tab.groupId);
    case MENU.others:
      return suspendOtherTabs(tab.id);
    default:
      return 0;
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  runAction(info.menuItemId, tab);
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  runAction(command, tab);
});

// Grey out "Suspend this tab's group" when the current tab is not grouped.
async function refreshGroupMenu(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    await chrome.contextMenus.update(MENU.group, { enabled: tab.groupId !== NO_GROUP });
  } catch {
    // Tab closed or menu not created yet.
  }
}

chrome.tabs.onActivated.addListener(({ tabId }) => refreshGroupMenu(tabId));
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if ('groupId' in changeInfo && tab.active) refreshGroupMenu(tabId);
});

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
