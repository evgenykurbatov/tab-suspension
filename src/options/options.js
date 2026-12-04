import { clampIdleMinutes, getSettings, parseWhitelist, saveSettings } from '../common/settings.js';

const $ = (id) => document.getElementById(id);
const checkboxes = ['autoSuspendEnabled', 'skipPinned', 'skipAudible'];

function updateEnabledState() {
  const enabled = $('autoSuspendEnabled').checked;
  for (const id of ['idleMinutes', 'skipPinned', 'skipAudible']) {
    $(id).disabled = !enabled;
    $(id).closest('label').classList.toggle('disabled', !enabled);
  }
}

let savedTimer = 0;
async function save(patch) {
  await saveSettings(patch);
  $('saved').textContent = 'Saved.';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($('saved').textContent = ''), 1500);
}

async function load() {
  const settings = await getSettings();
  for (const id of checkboxes) $(id).checked = settings[id];
  $('idleMinutes').value = settings.idleMinutes;
  $('whitelist').value = settings.whitelist.join('\n');
  updateEnabledState();
}

for (const id of checkboxes) {
  $(id).addEventListener('change', () => {
    save({ [id]: $(id).checked });
    updateEnabledState();
  });
}

$('idleMinutes').addEventListener('change', () => {
  const minutes = clampIdleMinutes($('idleMinutes').value);
  $('idleMinutes').value = minutes;
  save({ idleMinutes: minutes });
});

$('whitelist').addEventListener('change', () => {
  const whitelist = parseWhitelist($('whitelist').value);
  $('whitelist').value = whitelist.join('\n');
  save({ whitelist });
});

$('shortcuts').addEventListener('click', () => {
  // Firefox has an API for its shortcut settings; Chromium has a page.
  const commands = globalThis.browser?.commands ?? chrome.commands;
  if (commands.openShortcutSettings) commands.openShortcutSettings();
  else chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

load();
