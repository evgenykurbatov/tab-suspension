import { getSettings } from '../common/settings.js';
import { NO_GROUP, autoSuspendBlocker, isProtected } from '../background/suspender.js';

const GROUP_COLORS = {
  grey: '#5f6368',
  blue: '#1a73e8',
  red: '#d93025',
  yellow: '#f9ab00',
  green: '#188038',
  pink: '#d01884',
  purple: '#a142f4',
  cyan: '#007b83',
  orange: '#fa903e',
};

// Why a tab is exempt from automatic suspension.
const BLOCKER_TEXT = {
  protected: 'protected',
  pinned: 'pinned',
  audible: 'playing audio',
  whitelisted: 'whitelisted',
};

const $ = (id) => document.getElementById(id);

// Actions run in the background worker: activating another tab (needed to
// discard the active one) may close the popup before the work is finished.
async function send(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) console.warn(type, response?.error);
  return response?.result;
}

function formatIdle(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

function actionButton(text, onClick, disabled = false) {
  return el('button', {
    textContent: text,
    disabled,
    onclick: async (event) => {
      event.stopPropagation();
      await onClick();
      render();
    },
  });
}

function tabMeta(tab, settings) {
  if (tab.discarded) return 'suspended';
  if (tab.active) return 'active';
  const blocker = autoSuspendBlocker(tab, settings);
  if (blocker && BLOCKER_TEXT[blocker]) return BLOCKER_TEXT[blocker];
  if (typeof tab.lastAccessed === 'number') return formatIdle(Date.now() - tab.lastAccessed);
  return '';
}

function renderCurrent(tab, settings) {
  $('current-title').textContent = tab.title || tab.url || 'Untitled';
  $('current-title').title = tab.url || '';
  $('suspend-group').disabled = tab.groupId === NO_GROUP;
  $('protect-current').checked = isProtected(tab);

  let status;
  if (!settings.autoSuspendEnabled) {
    status = 'Automatic suspension is off.';
  } else {
    status = `Idle tabs are suspended after ${settings.idleMinutes} min.`;
    const blocker = autoSuspendBlocker({ ...tab, active: false }, settings);
    if (blocker && BLOCKER_TEXT[blocker]) status += ` This tab is exempt (${BLOCKER_TEXT[blocker]}).`;
  }
  $('auto-status').textContent = status;
}

function renderGroups(groups, tabs) {
  const list = $('groups');
  list.replaceChildren();
  $('groups-section').hidden = groups.length === 0;

  for (const group of groups) {
    const members = tabs.filter((t) => t.groupId === group.id);
    const suspended = members.filter((t) => t.discarded).length;
    list.append(
      el(
        'li',
        {},
        el('span', { className: 'dot', style: `background:${GROUP_COLORS[group.color] ?? '#888'}` }),
        el('span', { className: 'label', textContent: group.title || 'Unnamed group' }),
        el('span', { className: 'meta', textContent: `${suspended}/${members.length} suspended` }),
        actionButton('Suspend', () => send('suspend-group', { groupId: group.id }), suspended === members.length),
      ),
    );
  }
}

function renderTabs(tabs, settings) {
  const list = $('tabs');
  list.replaceChildren();

  for (const tab of tabs) {
    const icon = el('img', { className: 'favicon', alt: '' });
    if (tab.favIconUrl && !tab.favIconUrl.startsWith('chrome://')) icon.src = tab.favIconUrl;
    icon.onerror = () => icon.removeAttribute('src');

    const item = el(
      'li',
      { className: [tab.discarded && 'suspended', tab.active && 'active'].filter(Boolean).join(' ') },
      icon,
      el('span', {
        className: 'label',
        textContent: tab.title || tab.url,
        title: `${tab.title}\n${tab.url}\nClick to switch to this tab`,
        onclick: () => chrome.tabs.update(tab.id, { active: true }),
      }),
      el('span', { className: 'meta', textContent: tabMeta(tab, settings) }),
      actionButton('Suspend', () => send('suspend-tab', { tabId: tab.id }), tab.discarded),
    );
    list.append(item);
  }
}

async function render() {
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!current) return;
  const [settings, tabs, groups] = await Promise.all([
    getSettings(),
    chrome.tabs.query({ windowId: current.windowId }),
    chrome.tabGroups ? chrome.tabGroups.query({ windowId: current.windowId }) : [],
  ]);

  renderCurrent(current, settings);
  renderGroups(groups, tabs);
  renderTabs(tabs, settings);
}

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

$('suspend-current').onclick = async () => send('suspend-tab', { tabId: (await currentTab()).id });
$('suspend-group').onclick = async () => send('suspend-group', { groupId: (await currentTab()).groupId });
$('suspend-others').onclick = async () => {
  await send('suspend-others', { tabId: (await currentTab()).id });
  render();
};
$('protect-current').onchange = async (event) => {
  await send('set-protected', { tabId: (await currentTab()).id, value: event.target.checked });
  render();
};
$('open-options').onclick = () => chrome.runtime.openOptionsPage();

// Keep the lists fresh while the popup is open.
let pending = 0;
function scheduleRender() {
  clearTimeout(pending);
  pending = setTimeout(render, 100);
}
chrome.tabs.onUpdated.addListener(scheduleRender);
chrome.tabs.onRemoved.addListener(scheduleRender);
chrome.tabs.onActivated.addListener(scheduleRender);
chrome.tabs.onReplaced?.addListener(scheduleRender);
chrome.tabGroups?.onUpdated.addListener(scheduleRender);

render();
