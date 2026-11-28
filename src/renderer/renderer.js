const textInput = document.getElementById('text-input');
const btnSpeak = document.getElementById('btn-speak');
const btnSpeakLabel = document.getElementById('btn-speak-label');
const btnStop = document.getElementById('btn-stop');
const btnClear = document.getElementById('btn-clear');
const ipaDisplay = document.getElementById('ipa-display');
const banglaDisplay = document.getElementById('bangla-display');
const btnCopyIpa = document.getElementById('btn-copy-ipa');
const btnCopyBangla = document.getElementById('btn-copy-bangla');
const btnSettings = document.getElementById('btn-settings');
const btnAnsnew = document.getElementById('btn-ansnew');
const btnTheme = document.getElementById('btn-theme');
const menubarLensPill = document.getElementById('menubar-lens-pill');
const menubarLensLabel = document.getElementById('menubar-lens-label');
const quickLensTitle = document.getElementById('quick-lens-title');
const quickLensDesc = document.getElementById('quick-lens-desc');
const settingLensTab = document.getElementById('setting-lens-tab');
const settingLensTitle = document.getElementById('setting-lens-title');
const settingLensDesc = document.getElementById('setting-lens-desc');
const settingSpeakSelectionTitle = document.getElementById('setting-speak-selection-title');
const settingSpeakSelectionDesc = document.getElementById('setting-speak-selection-desc');
const settingsModal = document.getElementById('settings-modal');
const closeModal = document.querySelector('#settings-modal .close');
const btnSaveSettings = document.getElementById('btn-save-settings');
const btnResetSettings = document.getElementById('btn-reset-settings');

// Quick Home Toggles
const quickLens = document.getElementById('quick-lens');
const quickAutostart = document.getElementById('quick-autostart');
const startupStatusBadge = document.getElementById('startup-status-badge');
const historyList = document.getElementById('history-list');
const btnClearHistory = document.getElementById('btn-clear-history');

// Settings Elements
const settingTtsEnabled = document.getElementById('setting-tts-enabled');
const settingAutoSpeak = document.getElementById('setting-auto-speak');
const settingSpeakSelection = document.getElementById('setting-speak-selection');
const settingSpeakCopy = document.getElementById('setting-speak-copy');
const settingRate = document.getElementById('setting-rate');
const settingRateValue = document.getElementById('rate-value');
const settingVolume = document.getElementById('setting-volume');
const settingVolumeValue = document.getElementById('volume-value');
const settingVoice = document.getElementById('setting-voice');
const settingClipboard = document.getElementById('setting-clipboard');
const settingShowIpa = document.getElementById('setting-show-ipa');
const settingShowBangla = document.getElementById('setting-show-bangla');
const settingMinimizeTray = document.getElementById('setting-minimize-tray');
const settingLaunchLogin = document.getElementById('setting-launch-login');
const settingStartMinimized = document.getElementById('setting-start-minimized');
const settingAppTheme = document.getElementById('setting-app-theme');
const settingPracticeSensitivity = document.getElementById('setting-practice-sensitivity');
const settingPracticeModel = document.getElementById('setting-practice-model');
const settingPracticePrompt = document.getElementById('setting-practice-prompt');
const settingLens = document.getElementById('setting-lens');
const settingLensModifier = document.getElementById('setting-lens-modifier');
const settingLensTriggerMode = document.getElementById('setting-lens-trigger-mode');
const btnHotkeyNone = document.getElementById('btn-hotkey-none');
const btnHotkeyReset = document.getElementById('btn-hotkey-reset');
const settingLensCopy = document.getElementById('setting-lens-copy');
const settingLensDict = document.getElementById('setting-lens-dict');
const settingLensSpeakTarget = document.getElementById('setting-lens-speaktarget');
const settingLensTheme = document.getElementById('setting-lens-theme');
const settingLensMax = document.getElementById('setting-lens-max');
const settingLensAutoHide = document.getElementById('setting-lens-autohide');
const settingLensPosition = document.getElementById('setting-lens-position');

const RECENT_STORAGE_KEY = 'll_recent_lookups';
const STARTER_WORDS = ['pronunciation', 'serendipity', 'ubiquitous', 'eloquent'];

let settings = {};
let ipaDict = new Map();
let banglaDict = new Map();
let voices = [];
let dictionarySize = 0;
let banglaDictSize = 0;
let previewTimer = null;

const CUSTOM_IPA = {
    "yamin": "jɑːˈmiːn",
    "million": "ˈmɪl.jən",
    "billion": "ˈbɪl.jən"
};

async function init() {
    settings = await window.electronAPI.getSettings();
    updateSettingsUI();

    try {
        const ver = await window.electronAPI.getAppVersion?.();
        const verEl = document.getElementById('about-version');
        if (ver && verEl) verEl.textContent = `v${ver}`;
    } catch (_) {}

    const dictContent = await window.electronAPI.getIpaDict();
    if (dictContent) parseIpaDict(dictContent);
    const banglaContent = await window.electronAPI.getBanglaDict();
    if (banglaContent) parseBanglaDict(banglaContent);

    updateSettingsUI();
    renderHistory();

    populateVoices();
    if (speechSynthesis.onvoiceschanged !== undefined) {
        speechSynthesis.onvoiceschanged = populateVoices;
    }

    setupEventListeners();
}

function applyAppTheme(theme) {
    const valid = ['auto', 'light', 'dark'].includes(theme) ? theme : 'auto';
    document.documentElement.dataset.theme = valid;
    if (btnTheme) {
        const label = valid === 'auto' ? 'Auto' : valid === 'dark' ? 'Dark' : 'Light';
        btnTheme.title = `Theme: ${label} (click to switch)`;
    }
}

function parseIpaDict(content) {
    const lines = content.split('\n');
    for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith(';;;')) {
            const match = trimmed.match(/^(\S+)\s+(.+)$/);
            if (match) {
                ipaDict.set(match[1].toLowerCase(), match[2]);
            }
        }
    }
    dictionarySize = ipaDict.size;
}

function addBanglaMeaning(word, meaning) {
    const key = String(word || '').toLowerCase().trim();
    const value = String(meaning || '').trim();
    if (!key || !value) return;
    if (!banglaDict.has(key)) banglaDict.set(key, []);
    const arr = banglaDict.get(key);
    if (!arr.includes(value)) arr.push(value);
}

function parseBanglaDict(content) {
    const trimmed = String(content || '').trim();
    if (!trimmed) return;

    if (trimmed.startsWith('[')) {
        try {
            const rows = JSON.parse(trimmed);
            if (Array.isArray(rows)) {
                for (const row of rows) {
                    addBanglaMeaning(row && row.en, row && row.bn);
                }
                banglaDictSize = banglaDict.size;
                return;
            }
        } catch (e) {
            console.error('Failed to parse E2B JSON dictionary', e);
        }
    }

    const lines = trimmed.split('\n');
    for (const line of lines) {
        const parts = line.trim().split('|').filter(Boolean);
        if (parts.length >= 2) addBanglaMeaning(parts[0], parts[1]);
    }
    banglaDictSize = banglaDict.size;
}

function populateVoices() {
    voices = speechSynthesis.getVoices();
    settingVoice.innerHTML = '';

    let selectedIndex = 0;
    voices.forEach((voice, index) => {
        const option = document.createElement('option');
        option.textContent = `${voice.name} (${voice.lang})`;
        option.value = voice.name;

        if (voice.default) {
            option.textContent += ' -- DEFAULT';
        }

        settingVoice.appendChild(option);

        if (settings.voiceName && voice.name === settings.voiceName) {
            selectedIndex = index;
        }
    });

    settingVoice.selectedIndex = selectedIndex;
}

function syncStartupBadge(enabled) {
    if (!startupStatusBadge) return;
    startupStatusBadge.textContent = enabled ? 'Enabled' : 'Off';
    startupStatusBadge.classList.toggle('is-on', Boolean(enabled));
}

const LENS_MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'win'];
const LENS_NAMED_TOKENS = new Set([
    'space', 'tab', 'capslock', 'enter', 'backspace', 'backquote',
    'minus', 'equal', 'bracketleft', 'bracketright', 'backslash',
    'semicolon', 'quote', 'comma', 'period', 'slash',
    'insert', 'delete', 'home', 'end', 'pageup', 'pagedown',
    'left', 'up', 'right', 'down', 'scrolllock', 'pause', 'contextmenu'
]);
const LENS_TOKEN_DISPLAY = {
    ctrl: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift',
    win: 'Win',
    space: 'Space',
    tab: 'Tab',
    capslock: 'CapsLock',
    enter: 'Enter',
    backspace: 'Backspace',
    backquote: '`',
    minus: '-',
    equal: '=',
    bracketleft: '[',
    bracketright: ']',
    backslash: '\\',
    semicolon: ';',
    quote: "'",
    comma: ',',
    period: '.',
    slash: '/',
    insert: 'Ins',
    delete: 'Del',
    home: 'Home',
    end: 'End',
    pageup: 'PgUp',
    pagedown: 'PgDn',
    left: 'Left',
    up: 'Up',
    right: 'Right',
    down: 'Down',
    scrolllock: 'ScrLk',
    pause: 'Pause',
    contextmenu: 'Menu'
};
const CODE_TO_LENS_TOKEN = {
    Space: 'space',
    Tab: 'tab',
    CapsLock: 'capslock',
    Enter: 'enter',
    NumpadEnter: 'enter',
    Backspace: 'backspace',
    Backquote: 'backquote',
    Minus: 'minus',
    Equal: 'equal',
    BracketLeft: 'bracketleft',
    BracketRight: 'bracketright',
    Backslash: 'backslash',
    Semicolon: 'semicolon',
    Quote: 'quote',
    Comma: 'comma',
    Period: 'period',
    Slash: 'slash',
    Insert: 'insert',
    Delete: 'delete',
    Home: 'home',
    End: 'end',
    PageUp: 'pageup',
    PageDown: 'pagedown',
    ArrowLeft: 'left',
    ArrowUp: 'up',
    ArrowRight: 'right',
    ArrowDown: 'down',
    ScrollLock: 'scrolllock',
    Pause: 'pause',
    ContextMenu: 'contextmenu'
};

const VALID_LENS_TRIGGER_MODES = ['both', 'hold', 'after'];

let draftLensModifier = 'ctrl';
let recordingHotkey = false;
let heldRecordKeys = new Set();
let peakRecordKeys = [];

function normalizeLensTriggerMode(value) {
    const v = String(value || 'both').trim().toLowerCase();
    return VALID_LENS_TRIGGER_MODES.includes(v) ? v : 'both';
}

function isValidLensKeyToken(tok) {
    if (!tok) return false;
    if (/^[a-z0-9]$/.test(tok)) return true;
    if (/^f([1-9]|1[0-9]|2[0-4])$/.test(tok)) return true;
    if (/^num[0-9]$/.test(tok)) return true;
    if (/^vk:([1-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])$/.test(tok)) return true;
    return LENS_NAMED_TOKENS.has(tok);
}

function normalizeLensModifier(value) {
    const raw = String(value == null ? 'ctrl' : value).trim().toLowerCase();
    if (!raw || raw === 'none') return 'none';
    const mods = new Set();
    const extras = [];
    let total = 0;
    for (const part of raw.split('+')) {
        if (total >= 3) break;
        const tok = part.trim();
        if (!tok) continue;
        if ((tok === 'ctrl' || tok === 'control') && !mods.has('ctrl')) { mods.add('ctrl'); total += 1; }
        else if ((tok === 'alt' || tok === 'option') && !mods.has('alt')) { mods.add('alt'); total += 1; }
        else if (tok === 'shift' && !mods.has('shift')) { mods.add('shift'); total += 1; }
        else if ((tok === 'win' || tok === 'meta' || tok === 'super') && !mods.has('win')) { mods.add('win'); total += 1; }
        else if (isValidLensKeyToken(tok) && !extras.includes(tok)) {
            extras.push(tok);
            total += 1;
        }
    }
    const ordered = LENS_MODIFIER_ORDER.filter((m) => mods.has(m)).concat(extras);
    return ordered.length ? ordered.join('+') : 'ctrl';
}

function formatLensToken(tok) {
    if (LENS_TOKEN_DISPLAY[tok]) return LENS_TOKEN_DISPLAY[tok];
    if (/^f\d+$/.test(tok)) return tok.toUpperCase();
    if (/^num\d$/.test(tok)) return 'Num' + tok.slice(3);
    if (tok.startsWith('vk:')) return 'Key' + tok.slice(3);
    return tok.length === 1 ? tok.toUpperCase() : tok;
}

function formatLensModifier(value, compact = false) {
    const norm = normalizeLensModifier(value);
    if (norm === 'none') return 'None';
    return norm.split('+').map(formatLensToken).join(compact ? '+' : ' + ');
}

function keyEventToLensToken(event) {
    const key = String(event.key || '');
    const code = String(event.code || '');
    if (key === 'Control' || code === 'ControlLeft' || code === 'ControlRight') return 'ctrl';
    if (key === 'Alt' || code === 'AltLeft' || code === 'AltRight') return 'alt';
    if (key === 'Shift' || code === 'ShiftLeft' || code === 'ShiftRight') return 'shift';
    if (key === 'Meta' || code === 'MetaLeft' || code === 'MetaRight' || code === 'OSLeft' || code === 'OSRight') return 'win';
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return 'num' + code.slice(6);
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code.toLowerCase();
    if (CODE_TO_LENS_TOKEN[code]) return CODE_TO_LENS_TOKEN[code];
    if (/^[a-zA-Z0-9]$/.test(key)) return key.toLowerCase();
    if (Number.isInteger(event.keyCode) && event.keyCode > 0 && event.keyCode < 256) {
        return 'vk:' + event.keyCode;
    }
    return '';
}

function applyLensModifierNow(value) {
    const norm = normalizeLensModifier(value);
    draftLensModifier = norm;
    settings.lensModifier = norm;
    updateHotkeyButtonUI();
    syncLensLabels(settingLens.checked, norm);
    window.electronAPI.setSetting('lensModifier', norm);
}

function updateHotkeyButtonUI() {
    if (!settingLensModifier) return;
    settingLensModifier.classList.toggle('is-recording', recordingHotkey);
    if (recordingHotkey) {
        settingLensModifier.textContent = peakRecordKeys.length
            ? `${peakRecordKeys.map(formatLensToken).join(' + ')}${peakRecordKeys.length < 3 ? ' …' : ''}`
            : 'Press 1–3 keys…';
    } else {
        const norm = normalizeLensModifier(draftLensModifier);
        settingLensModifier.textContent = norm === 'none'
            ? 'None (Any)'
            : formatLensModifier(norm, false);
    }
}

function onRecordKeyDown(event) {
    if (!recordingHotkey) return;
    event.preventDefault();
    event.stopPropagation();

    if (event.key === 'Escape') {
        stopHotkeyRecording(false);
        return;
    }

    const tok = keyEventToLensToken(event);
    if (!tok) return;
    heldRecordKeys.add(tok);
    if (!peakRecordKeys.includes(tok) && peakRecordKeys.length < 3) {
        peakRecordKeys.push(tok);
    }
    updateHotkeyButtonUI();
    if (peakRecordKeys.length >= 3) {
        stopHotkeyRecording(true);
    }
}

function onRecordKeyUp(event) {
    if (!recordingHotkey) return;
    event.preventDefault();
    event.stopPropagation();

    const tok = keyEventToLensToken(event);
    if (tok) heldRecordKeys.delete(tok);
    if (heldRecordKeys.size === 0 && peakRecordKeys.length > 0) {
        stopHotkeyRecording(true);
    }
}

function onRecordPointerDown(event) {
    if (!recordingHotkey) return;
    if (event.target === settingLensModifier) return;
    stopHotkeyRecording(peakRecordKeys.length > 0);
}

function startHotkeyRecording() {
    if (recordingHotkey) return;
    recordingHotkey = true;
    heldRecordKeys.clear();
    peakRecordKeys = [];
    window.addEventListener('keydown', onRecordKeyDown, true);
    window.addEventListener('keyup', onRecordKeyUp, true);
    window.addEventListener('mousedown', onRecordPointerDown, true);
    updateHotkeyButtonUI();
}

function stopHotkeyRecording(commit = false) {
    if (!recordingHotkey) return;
    recordingHotkey = false;
    window.removeEventListener('keydown', onRecordKeyDown, true);
    window.removeEventListener('keyup', onRecordKeyUp, true);
    window.removeEventListener('mousedown', onRecordPointerDown, true);
    const captured = peakRecordKeys.slice();
    heldRecordKeys.clear();
    peakRecordKeys = [];
    if (commit && captured.length > 0) {
        applyLensModifierNow(captured.join('+'));
    } else {
        updateHotkeyButtonUI();
    }
}

function syncLensLabels(enabled, modifier) {
    const mod = normalizeLensModifier(modifier != null ? modifier : settings.lensModifier);
    const shortKey = formatLensModifier(mod, true);
    const spacedKey = formatLensModifier(mod, false);
    const isNone = mod === 'none';

    if (menubarLensPill) {
        menubarLensPill.classList.toggle('is-off', !enabled);
        menubarLensPill.title = enabled
            ? (isNone
                ? 'Auto Select active: select text anywhere to translate & speak'
                : `${spacedKey} + Select active: hold ${spacedKey} and select text anywhere`)
            : (isNone ? 'Auto Select paused' : `${spacedKey} + Select paused`);
    }
    if (menubarLensLabel) {
        menubarLensLabel.textContent = isNone ? 'Auto Select' : `${shortKey}+Select`;
    }
    if (quickLensTitle) {
        quickLensTitle.textContent = isNone ? 'Auto Select Popup' : `${spacedKey} + Select Popup`;
    }
    if (quickLensDesc) {
        quickLensDesc.textContent = isNone
            ? 'Select text or paragraph anywhere to translate'
            : `Hold ${spacedKey} & select text or paragraph anywhere`;
    }
    if (settingLensTab) {
        settingLensTab.textContent = isNone ? 'Auto Select' : `${spacedKey} + Select`;
    }
    if (settingLensTitle) {
        settingLensTitle.textContent = isNone
            ? 'Popup on text selection'
            : `Popup on ${spacedKey} + text selection`;
    }
    if (settingLensDesc) {
        settingLensDesc.textContent = isNone
            ? 'Select any text or paragraph to show the translate screen'
            : `Hold ${spacedKey} while selecting text or a paragraph to show the translate screen`;
    }
    if (settingSpeakSelectionTitle) {
        settingSpeakSelectionTitle.textContent = isNone
            ? 'Speak on selection popup'
            : `Speak on ${spacedKey} + selection popup`;
    }
    if (settingSpeakSelectionDesc) {
        settingSpeakSelectionDesc.textContent = isNone
            ? 'Auto-speak when the popup opens on text selection'
            : `Auto-speak when the popup opens via ${spacedKey} + selection`;
    }
}

function updateSettingsUI() {
    settingTtsEnabled.checked = settings.ttsEnabled !== false;
    settingAutoSpeak.checked = settings.autoSpeak !== false;
    settingSpeakSelection.checked = settings.speakOnSelection !== false;
    settingSpeakCopy.checked = settings.speakOnCopy === true;
    settingRate.value = settings.speechRate || 1.0;
    settingRateValue.textContent = settings.speechRate || 1.0;
    settingVolume.value = settings.volume != null ? settings.volume : 1.0;
    settingVolumeValue.textContent = settings.volume != null ? settings.volume : 1.0;
    settingVoice.value = settings.voiceName || '';
    settingClipboard.checked = settings.clipboardMonitoring === true;
    settingShowIpa.checked = settings.showIpa !== false;
    settingShowBangla.checked = settings.showBangla !== false;
    settingMinimizeTray.checked = settings.minimizeToTray !== false;
    settingLaunchLogin.checked = settings.launchAtLogin !== false;
    settingStartMinimized.checked = settings.startMinimized !== false;
    if (settingAppTheme) {
        settingAppTheme.value = ['auto', 'light', 'dark'].includes(settings.appTheme) ? settings.appTheme : 'auto';
    }
    settingPracticeSensitivity.value = ['lenient', 'normal', 'strict'].includes(settings.practiceSensitivity)
        ? settings.practiceSensitivity : 'normal';
    settingPracticeModel.value = ['small', 'base', 'tiny'].includes(settings.practiceModel)
        ? settings.practiceModel : 'small';
    settingPracticePrompt.checked = settings.practiceUsePrompt !== false;
    settingLens.checked = settings.lensEnabled !== false;
    draftLensModifier = normalizeLensModifier(settings.lensModifier);
    if (recordingHotkey) stopHotkeyRecording(false);
    updateHotkeyButtonUI();
    if (settingLensTriggerMode) {
        settingLensTriggerMode.value = normalizeLensTriggerMode(settings.lensTriggerMode);
    }
    settingLensCopy.checked = settings.lensOnCopy === true;
    settingLensDict.checked = settings.lensShowDictionary !== false;
    settingLensSpeakTarget.value = settings.lensSpeakTarget === 'translation' ? 'translation' : 'source';
    settingLensTheme.value = ['auto', 'light', 'dark'].includes(settings.lensTheme) ? settings.lensTheme : 'auto';
    settingLensMax.value = settings.lensMaxSelection || 600;
    settingLensAutoHide.value = settings.lensAutoHideSeconds != null ? settings.lensAutoHideSeconds : 20;
    settingLensPosition.value = settings.lensPosition === 'center' ? 'center' : 'cursor';

    if (quickLens) quickLens.checked = settings.lensEnabled !== false;
    if (quickAutostart) quickAutostart.checked = settings.launchAtLogin !== false;
    syncStartupBadge(settings.launchAtLogin !== false);
    syncLensLabels(settings.lensEnabled !== false, settings.lensModifier);
    applyAppTheme(settings.appTheme || 'auto');

    applyDisplaySettings();

    const statEl = document.getElementById('dict-stat');
    if (statEl) statEl.textContent = `IPA: ${dictionarySize.toLocaleString()} · Bangla: ${banglaDictSize.toLocaleString()}`;
}

function applyDisplaySettings() {
    const ipaContainer = document.querySelector('.ipa-container');
    const banglaContainer = document.querySelector('.bangla-container');
    if (ipaContainer) ipaContainer.style.display = settings.showIpa === false ? 'none' : '';
    if (banglaContainer) banglaContainer.style.display = settings.showBangla === false ? 'none' : '';
}

function collectSettingsFromUI() {
    return {
        ttsEnabled: settingTtsEnabled.checked,
        autoSpeak: settingAutoSpeak.checked,
        speakOnSelection: settingSpeakSelection.checked,
        speakOnCopy: settingSpeakCopy.checked,
        speechRate: parseFloat(settingRate.value) || 1.0,
        voiceName: settingVoice.value || null,
        volume: parseFloat(settingVolume.value),
        clipboardMonitoring: settingClipboard.checked,
        showIpa: settingShowIpa.checked,
        showBangla: settingShowBangla.checked,
        minimizeToTray: settingMinimizeTray.checked,
        launchAtLogin: settingLaunchLogin.checked,
        startMinimized: settingStartMinimized.checked,
        appTheme: settingAppTheme && ['auto', 'light', 'dark'].includes(settingAppTheme.value) ? settingAppTheme.value : 'auto',
        practiceSensitivity: settingPracticeSensitivity.value,
        practiceModel: settingPracticeModel.value,
        practiceUsePrompt: settingPracticePrompt.checked,
        lensEnabled: settingLens.checked,
        lensModifier: normalizeLensModifier(draftLensModifier),
        lensTriggerMode: settingLensTriggerMode ? normalizeLensTriggerMode(settingLensTriggerMode.value) : 'both',
        lensOnCopy: settingLensCopy.checked,
        lensShowDictionary: settingLensDict.checked,
        lensSpeakTarget: settingLensSpeakTarget.value === 'translation' ? 'translation' : 'source',
        lensTheme: ['auto', 'light', 'dark'].includes(settingLensTheme.value) ? settingLensTheme.value : 'auto',
        lensMaxSelection: Math.max(50, Math.min(1500, parseInt(settingLensMax.value, 10) || 600)),
        lensAutoHideSeconds: Math.max(0, Math.min(120, parseInt(settingLensAutoHide.value, 10) || 0)),
        lensPosition: settingLensPosition.value === 'center' ? 'center' : 'cursor'
    };
}

function saveSettingsFromUI() {
    const newSettings = collectSettingsFromUI();

    for (const [key, value] of Object.entries(newSettings)) {
        settings[key] = value;
        window.electronAPI.setSetting(key, value);
    }

    updateSettingsUI();
    settingsModal.style.display = 'none';
}

function speak(text) {
    if (!settings.ttsEnabled) return;

    speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);

    const voice = voices.find(v => v.name === settings.voiceName);
    if (voice) {
        utterance.voice = voice;
    }

    utterance.rate = settings.speechRate || 1.0;
    utterance.volume = settings.volume != null ? settings.volume : 1.0;

    if (btnSpeakLabel) btnSpeakLabel.textContent = 'Speaking…';
    btnSpeak.classList.add('speaking');
    btnStop.style.display = 'inline-flex';

    utterance.onend = () => resetSpeakButton();
    utterance.onerror = (e) => {
        console.error('Speech error', e);
        resetSpeakButton();
    };

    speechSynthesis.speak(utterance);
}

function resetSpeakButton() {
    if (btnSpeakLabel) btnSpeakLabel.textContent = 'Speak';
    btnSpeak.classList.remove('speaking');
    btnStop.style.display = 'none';
}

function getIpa(text) {
    if (settings.showIpa === false) return '';

    const lower = text.toLowerCase().trim();
    if (!lower) return '';
    if (CUSTOM_IPA[lower]) return CUSTOM_IPA[lower];

    if (ipaDict.has(lower)) return ipaDict.get(lower);
    const cleanWord = (w) => w.toLowerCase().replace(/[^a-z']/g, '');

    if (lower.includes(' ')) {
        const words = lower.split(/\s+/);
        const ipas = words.map(w => {
            if (CUSTOM_IPA[w]) return CUSTOM_IPA[w];
            if (ipaDict.has(w)) return ipaDict.get(w);
            const cleaned = cleanWord(w);
            if (cleaned && cleaned !== w) {
                if (CUSTOM_IPA[cleaned]) return CUSTOM_IPA[cleaned];
                if (ipaDict.has(cleaned)) return ipaDict.get(cleaned);
            }
            return w;
        });
        return ipas.join('   ');
    }

    const cleaned = cleanWord(lower);
    if (cleaned && cleaned !== lower && ipaDict.has(cleaned)) return ipaDict.get(cleaned);

    return '(Not found)';
}

function getBangla(text) {
    const lower = text.toLowerCase().trim();
    if (!lower) return '';
    const cleanWord = (w) => w.toLowerCase().replace(/[^a-z']/g, '');
    if (lower.includes(' ')) {
        const words = lower.split(/\s+/);
        const parts = words.map(w => {
            const key = banglaDict.has(w) ? w : cleanWord(w);
            const arr = banglaDict.get(key);
            return arr && arr.length ? arr.join(', ') : '';
        });
        return parts.join('   ').trim() || '';
    }
    const arr = banglaDict.get(lower) || banglaDict.get(cleanWord(lower));
    return arr && arr.length ? arr.join(', ') : '';
}

function renderResults(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) {
        ipaDisplay.textContent = '';
        ipaDisplay.classList.remove('ipa-error');
        banglaDisplay.textContent = '';
        return;
    }

    const ipa = getIpa(trimmed);
    ipaDisplay.textContent = ipa;
    ipaDisplay.classList.toggle('ipa-error', ipa === '(Not found)');
    banglaDisplay.textContent = getBangla(trimmed);
}

function loadHistory() {
    try {
        const raw = localStorage.getItem(RECENT_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((w) => typeof w === 'string' && w.trim()) : [];
    } catch (_) {
        return [];
    }
}

function saveHistory(list) {
    try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {}
}

function pushHistory(word) {
    const clean = String(word || '').replace(/\s+/g, ' ').trim();
    if (!clean || clean.length > 80) return;
    const max = Number(settings.maxHistory) || 20;
    const list = loadHistory().filter((item) => item.toLowerCase() !== clean.toLowerCase());
    list.unshift(clean);
    saveHistory(list.slice(0, Math.min(20, max)));
    renderHistory();
}

function renderHistory() {
    if (!historyList) return;
    historyList.textContent = '';
    const items = loadHistory();
    const isStarter = items.length === 0;
    const displayList = isStarter ? STARTER_WORDS : items;

    for (const word of displayList) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'history-chip' + (isStarter ? ' is-starter' : '');
        const label = document.createElement('span');
        label.textContent = word;
        btn.appendChild(label);

        const ipa = getIpa(word);
        if (ipa && ipa !== '(Not found)' && !word.includes(' ')) {
            const ipaSpan = document.createElement('span');
            ipaSpan.className = 'history-chip-ipa';
            ipaSpan.textContent = `/${ipa}/`;
            btn.appendChild(ipaSpan);
        }

        btn.addEventListener('click', () => {
            textInput.value = word;
            handleInput(word);
        });
        historyList.appendChild(btn);
    }
}

function handleInput(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return;
    renderResults(trimmed);
    pushHistory(trimmed);
    speak(trimmed);
}

function copyWithFeedback(button, value) {
    const text = String(value || '').trim();
    if (!text || text === '(Not found)') return;
    navigator.clipboard.writeText(text).then(() => {
        const label = button.querySelector('span');
        const prev = label ? label.textContent : '';
        button.classList.add('is-copied');
        if (label) label.textContent = 'Copied';
        setTimeout(() => {
            button.classList.remove('is-copied');
            if (label) label.textContent = prev || 'Copy';
        }, 1200);
    }).catch(() => {});
}

function setupSettingsTabs() {
    const tabs = [...document.querySelectorAll('.settings-tab')];
    const panes = [...document.querySelectorAll('.settings-pane')];
    tabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            const target = tab.dataset.tab;
            tabs.forEach((t) => t.classList.toggle('is-active', t === tab));
            panes.forEach((p) => p.classList.toggle('is-active', p.dataset.pane === target));
        });
    });
}

function setupEventListeners() {
    setupSettingsTabs();

    btnSpeak.onclick = () => handleInput(textInput.value);

    textInput.addEventListener('input', () => {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(() => renderResults(textInput.value), 140);
    });

    textInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            clearTimeout(previewTimer);
            handleInput(textInput.value);
        }
    });

    btnStop.onclick = () => {
        speechSynthesis.cancel();
        resetSpeakButton();
    };

    btnClear.onclick = () => {
        textInput.value = '';
        renderResults('');
        textInput.focus();
    };

    if (btnCopyIpa) {
        btnCopyIpa.addEventListener('click', () => copyWithFeedback(btnCopyIpa, ipaDisplay.textContent));
    }
    if (btnCopyBangla) {
        btnCopyBangla.addEventListener('click', () => copyWithFeedback(btnCopyBangla, banglaDisplay.textContent));
    }

    if (quickLens) {
        quickLens.addEventListener('change', () => {
            const val = quickLens.checked;
            settings.lensEnabled = val;
            settingLens.checked = val;
            syncLensLabels(val, settings.lensModifier);
            window.electronAPI.setSetting('lensEnabled', val);
        });
    }

    if (settingLensModifier) {
        settingLensModifier.addEventListener('click', (event) => {
            event.preventDefault();
            if (recordingHotkey) {
                stopHotkeyRecording(false);
                return;
            }
            startHotkeyRecording();
        });
    }

    if (btnHotkeyNone) {
        btnHotkeyNone.addEventListener('click', () => {
            stopHotkeyRecording(false);
            applyLensModifierNow('none');
        });
    }

    if (btnHotkeyReset) {
        btnHotkeyReset.addEventListener('click', () => {
            stopHotkeyRecording(false);
            applyLensModifierNow('ctrl');
        });
    }

    if (settingLensTriggerMode) {
        settingLensTriggerMode.addEventListener('change', () => {
            const mode = normalizeLensTriggerMode(settingLensTriggerMode.value);
            settings.lensTriggerMode = mode;
            window.electronAPI.setSetting('lensTriggerMode', mode);
        });
    }

    if (quickAutostart) {
        quickAutostart.addEventListener('change', () => {
            const val = quickAutostart.checked;
            settings.launchAtLogin = val;
            settingLaunchLogin.checked = val;
            syncStartupBadge(val);
            window.electronAPI.setSetting('launchAtLogin', val);
        });
    }

    if (settingLaunchLogin) {
        settingLaunchLogin.addEventListener('change', () => {
            syncStartupBadge(settingLaunchLogin.checked);
        });
    }

    if (btnTheme) {
        btnTheme.addEventListener('click', () => {
            const order = ['auto', 'light', 'dark'];
            const current = order.includes(settings.appTheme) ? settings.appTheme : 'auto';
            const next = order[(order.indexOf(current) + 1) % order.length];
            settings.appTheme = next;
            if (settingAppTheme) settingAppTheme.value = next;
            applyAppTheme(next);
            window.electronAPI.setSetting('appTheme', next);
        });
    }

    if (btnClearHistory) {
        btnClearHistory.addEventListener('click', () => {
            saveHistory([]);
            renderHistory();
        });
    }

    const btnPractice = document.getElementById('btn-practice');
    if (btnPractice) btnPractice.onclick = () => window.electronAPI.openPractice();

    if (btnAnsnew) {
        btnAnsnew.onclick = (event) => {
            event.preventDefault();
            window.electronAPI.openExternal('https://inside.ansnew.com/');
        };
    }

    btnSettings.onclick = () => {
        updateSettingsUI();
        settingsModal.style.display = 'block';
    };
    closeModal.onclick = () => {
        settingsModal.style.display = 'none';
        updateSettingsUI();
    };

    btnSaveSettings.onclick = saveSettingsFromUI;
    if (btnResetSettings) {
        btnResetSettings.onclick = async () => {
            const defaults = {
                ttsEnabled: true, autoSpeak: true, speakOnSelection: true, speakOnCopy: false,
                speechRate: 1.0, voiceName: null, volume: 1.0,
                clipboardMonitoring: false, showIpa: true, showBangla: true, minimizeToTray: true,
                launchAtLogin: true, startMinimized: true, appTheme: 'auto',
                lensEnabled: true, lensModifier: 'ctrl', lensTriggerMode: 'both', lensOnCopy: false, lensShowDictionary: true,
                lensSpeakTarget: 'source', lensTheme: 'auto', lensMaxSelection: 600,
                lensAutoHideSeconds: 20, lensPosition: 'cursor',
                practiceSensitivity: 'normal', practiceModel: 'small', practiceUsePrompt: true,
                settingsVersion: 2
            };
            for (const [key, value] of Object.entries(defaults)) {
                settings[key] = value;
                await window.electronAPI.setSetting(key, value);
            }
            updateSettingsUI();
        };
    }

    settingRate.oninput = () => settingRateValue.textContent = settingRate.value;
    settingVolume.oninput = () => settingVolumeValue.textContent = settingVolume.value;

    window.electronAPI.onSettingsChanged?.((fresh) => {
        if (!fresh) return;
        settings = { ...settings, ...fresh };
        updateSettingsUI();
    });

    window.electronAPI.onClipboardUpdate((text) => {
        if (settings.clipboardMonitoring) {
            textInput.value = text;
            renderResults(text);

            if (settings.autoSpeak && settings.speakOnCopy === true && settings.lensOnCopy !== true) {
                speak(text);
            }
        }
    });

    window.electronAPI.onClearHistory?.(() => {
        saveHistory([]);
        renderHistory();
    });

    window.electronAPI.onClearEntry(() => {
        textInput.value = '';
        renderResults('');
    });

    window.electronAPI.onCopyIpa(() => {
        if (ipaDisplay.textContent) {
            navigator.clipboard.writeText(ipaDisplay.textContent);
        }
    });

    window.electronAPI.onCopyBangla?.(() => {
        if (banglaDisplay.textContent) navigator.clipboard.writeText(banglaDisplay.textContent);
    });

    window.electronAPI.onShowSettings?.(() => {
        updateSettingsUI();
        settingsModal.style.display = 'block';
    });

    const aboutModal = document.getElementById('about-modal');
    const closeAbout = document.querySelector('.close-about');

    function closeAboutModal() {
        aboutModal.style.display = 'none';
    }

    if (closeAbout) closeAbout.onclick = closeAboutModal;
    aboutModal.querySelectorAll('[data-url]').forEach((link) => {
        link.addEventListener('click', (event) => {
            event.preventDefault();
            window.electronAPI.openExternal(link.dataset.url);
        });
    });

    window.onclick = (event) => {
        if (event.target == settingsModal) {
            settingsModal.style.display = 'none';
        }
        if (event.target == aboutModal) {
            aboutModal.style.display = 'none';
        }
    };

    window.electronAPI.onShowAbout(() => {
        aboutModal.style.display = 'block';
    });

    window.electronAPI.onDictsUpdated?.(async () => {
        setTimeout(async () => {
            ipaDict.clear();
            banglaDict.clear();
            const dictContent = await window.electronAPI.getIpaDict();
            if (dictContent) parseIpaDict(dictContent);
            const banglaContent = await window.electronAPI.getBanglaDict();
            if (banglaContent) parseBanglaDict(banglaContent);
            updateSettingsUI();
            renderHistory();
        }, 250);
    });

    setupUpdateBanner();
    setupAppMenu();
}

function setupAppMenu() {
    const bar = document.getElementById('app-menubar');
    if (!bar) return;
    const roots = [...bar.querySelectorAll('.menu-root')];
    const closeAll = () => roots.forEach((el) => el.classList.remove('is-open'));

    bar.querySelectorAll('.menu-btn').forEach((btn) => {
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            if (btn.dataset.action) {
                closeAll();
                runMenuAction(btn.dataset.action);
                return;
            }
            const root = btn.closest('.menu-root');
            const open = root.classList.contains('is-open');
            closeAll();
            if (!open) root.classList.add('is-open');
        });
    });

    roots.forEach((root) => {
        root.addEventListener('mouseenter', () => {
            if (!roots.some((item) => item.classList.contains('is-open'))) return;
            if (!root.querySelector('.menu-panel')) return;
            closeAll();
            root.classList.add('is-open');
        });
    });

    document.addEventListener('click', closeAll);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeAll();
    });

    bar.addEventListener('click', (event) => {
        const item = event.target.closest('[data-action]');
        if (!item) return;
        closeAll();
        runMenuAction(item.dataset.action);
    });
}

function runMenuAction(action) {
    if (action === 'clear') btnClear.click();
    else if (action === 'practice') window.electronAPI.openPractice();
    else if (action === 'settings') {
        updateSettingsUI();
        settingsModal.style.display = 'block';
    }
    else if (action === 'exit') window.electronAPI.quitApp();
    else if (action === 'zoomIn') window.electronAPI.setZoom('in');
    else if (action === 'zoomOut') window.electronAPI.setZoom('out');
    else if (action === 'zoomReset') window.electronAPI.setZoom('reset');
    else if (action === 'fullscreen') window.electronAPI.toggleFullScreen();
    else if (action === 'updates') window.electronAPI.checkAppUpdate().catch(() => {});
    else if (action === 'privacy') window.electronAPI.openExternal('https://github.com/needyamin/lingoLearn-phonetics/blob/main/PRIVACY.md');
    else if (action === 'issue') window.electronAPI.openExternal('https://github.com/needyamin/lingoLearn-phonetics/issues');
    else if (action === 'about') {
        const aboutModal = document.getElementById('about-modal');
        if (aboutModal) aboutModal.style.display = 'block';
    }
}

function setupUpdateBanner() {
    const banner = document.getElementById('update-banner');
    const text = document.getElementById('update-banner-text');
    const action = document.getElementById('update-banner-action');
    const closeBtn = document.getElementById('update-banner-close');
    if (!banner || !text) return;

    let hideTimer = null;
    const showBanner = (message, { ready = false, materials = false, current = false, error = false, actionLabel = '' } = {}) => {
        banner.hidden = false;
        banner.classList.toggle('is-ready', ready);
        banner.classList.toggle('is-materials', materials && !ready);
        banner.classList.toggle('is-current', current);
        banner.classList.toggle('is-error', error);
        text.textContent = message;
        if (action) {
            action.hidden = !actionLabel;
            action.textContent = actionLabel || 'Restart';
        }
    };
    const hideBanner = () => {
        banner.hidden = true;
        if (action) action.hidden = true;
    };

    if (action) action.onclick = () => window.electronAPI.installAppUpdate();
    if (closeBtn) closeBtn.onclick = hideBanner;

    window.electronAPI.onAppUpdate?.((event) => {
        if (!event) return;
        clearTimeout(hideTimer);
        if (event.kind === 'checking') showBanner('Checking for updates…');
        if (event.kind === 'available') showBanner(`Downloading version ${event.version || ''}…`);
        if (event.kind === 'downloading') showBanner(`Updating in the background… ${event.percent || 0}%`);
        if (event.kind === 'ready') showBanner(`Version ${event.version || ''} is ready.`, { ready: true, actionLabel: 'Restart' });
        if (event.kind === 'current') {
            const version = event.version ? ` v${event.version}` : '';
            showBanner(`You're up to date.${version}`, { current: true });
            hideTimer = setTimeout(hideBanner, 4000);
        }
        if (event.kind === 'materials') {
            showBanner('Dictionaries and practice lessons updated.', { materials: true });
            hideTimer = setTimeout(hideBanner, 4000);
        }
        if (event.kind === 'error') {
            showBanner(event.message || 'Could not check for updates.', { error: true });
            hideTimer = setTimeout(hideBanner, 5000);
        }
        if (event.kind === 'idle' && !banner.classList.contains('is-ready')) hideBanner();
    });

    window.electronAPI.onMaterialsUpdated?.(() => {
        if (banner.classList.contains('is-ready')) return;
        showBanner('Dictionaries and practice lessons updated.', { materials: true });
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
            if (banner.classList.contains('is-materials')) hideBanner();
        }, 4000);
    });
}

init();
