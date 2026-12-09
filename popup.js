import {
    buildFilename,
    clearAllScreenshots,
    deleteScreenshot,
    deleteScreenshots,
    formatTime,
    getAllScreenshotsDesc,
    getSettings,
    saveSettings,
} from './db.js';

const leftHeaderEl = document.getElementById('left-header');
const chkSelectAll = document.getElementById('chk-select-all');
const selectionCountEl = document.getElementById('selection-count');
const btnClearSelection = document.getElementById('btn-clear-selection');

const thumbListEl = document.getElementById('thumb-list');
const emptyStateEl = document.getElementById('empty-state');
const countBadgeEl = document.getElementById('count-badge');
const headerLabelEl = document.getElementById('header-label');

const actionsViewEl = document.getElementById('actions-view');
const settingsViewEl = document.getElementById('settings-view');
const btnToggleSettings = document.getElementById('btn-toggle-settings');
const btnBack = document.getElementById('btn-back');

const metaTitleEl = document.getElementById('meta-title');
const metaSubEl = document.getElementById('meta-sub');
const btnCopy = document.getElementById('btn-copy');
const btnSave = document.getElementById('btn-save');
const btnDelete = document.getElementById('btn-delete');
const btnSaveAll = document.getElementById('btn-save-all');
const btnClearAll = document.getElementById('btn-clear-all');
const actionStatusEl = document.getElementById('action-status');

const optNotificationMode = document.getElementById('opt-notification-mode');
const floatingDurationBlock = document.getElementById('floating-duration-block');
const optFloatingDuration = document.getElementById('opt-floating-duration');
const optAutoCopy = document.getElementById('opt-autocopy');
const optSubfolder = document.getElementById('opt-subfolder');
const btnShortcuts = document.getElementById('btn-shortcuts');

const zoomModal = document.getElementById('zoom-modal');
const zoomImg = document.getElementById('zoom-img');

let screenshots = [];
let selectedId = null;
const checkedIds = new Set();
let lastCheckedId = null;
const thumbObjectUrls = new Map();
let zoomObjectUrl = null;
let statusTimer = null;
let clearAllConfirmTimer = null;
let isSettingsOpen = false;
let isSavingAll = false;

function setStatus(text, isError = false) {
    if (statusTimer) clearTimeout(statusTimer);
    actionStatusEl.textContent = text;
    actionStatusEl.classList.toggle('error', isError);
    if (text) {
        statusTimer = setTimeout(() => {
            actionStatusEl.textContent = '';
        }, 2500);
    }
}

function getThumbObjectUrl(record) {
    let url = thumbObjectUrls.get(record.id);
    if (!url) {
        url = URL.createObjectURL(record.thumbBlob || record.blob);
        thumbObjectUrls.set(record.id, url);
    }
    return url;
}

function revokeUnusedThumbUrls(currentList) {
    const validIds = new Set(currentList.map((r) => r.id));
    for (const [id, url] of thumbObjectUrls.entries()) {
        if (!validIds.has(id)) {
            URL.revokeObjectURL(url);
            thumbObjectUrls.delete(id);
        }
    }
}

function pruneCheckedIds() {
    const validIds = new Set(screenshots.map((r) => r.id));
    for (const id of checkedIds) {
        if (!validIds.has(id)) {
            checkedIds.delete(id);
        }
    }
    if (lastCheckedId && !validIds.has(lastCheckedId)) {
        lastCheckedId = null;
    }
}

function revokeZoomUrl() {
    if (zoomObjectUrl) {
        URL.revokeObjectURL(zoomObjectUrl);
        zoomObjectUrl = null;
    }
}

function getSelectedRecord() {
    return screenshots.find((r) => r.id === selectedId) || null;
}

function getBatchButtonLabels() {
    const checkedCount = checkedIds.size;
    if (checkedCount > 0) {
        return {
            saveLabel: `選択した${checkedCount}枚をフォルダに保存`,
            deleteLabel: `選択した${checkedCount}枚を削除`,
        };
    }
    return {
        saveLabel: 'すべてフォルダに保存',
        deleteLabel: 'すべて削除',
    };
}

function resetClearAllConfirm() {
    if (clearAllConfirmTimer) {
        clearTimeout(clearAllConfirmTimer);
        clearAllConfirmTimer = null;
    }
    btnClearAll.classList.remove('confirming');
    btnClearAll.textContent = getBatchButtonLabels().deleteLabel;
}

function syncSelectionUI() {
    const totalCount = screenshots.length;
    const checkedCount = checkedIds.size;

    leftHeaderEl.classList.toggle('hidden', totalCount === 0);

    chkSelectAll.checked = totalCount > 0 && checkedCount === totalCount;
    chkSelectAll.indeterminate = checkedCount > 0 && checkedCount < totalCount;

    if (checkedCount > 0) {
        selectionCountEl.textContent = `${checkedCount}枚選択中`;
        selectionCountEl.classList.add('is-active');
        btnClearSelection.classList.remove('hidden');
    } else {
        selectionCountEl.textContent = `全 ${totalCount} 枚`;
        selectionCountEl.classList.remove('is-active');
        btnClearSelection.classList.add('hidden');
    }

    const cards = thumbListEl.querySelectorAll('.thumb-card');
    cards.forEach((card) => {
        const isChecked = checkedIds.has(card.dataset.id);
        card.classList.toggle('checked', isChecked);
        const input = card.querySelector('.thumb-check-input');
        if (input) input.checked = isChecked;
    });
}

function updateRightPane() {
    const record = getSelectedRecord();
    const hasSelection = !!record;
    const hasAny = screenshots.length > 0;
    const checkedCount = checkedIds.size;
    const targetCount = checkedCount > 0 ? checkedCount : screenshots.length;
    const { saveLabel, deleteLabel } = getBatchButtonLabels();

    countBadgeEl.textContent = String(screenshots.length);
    btnCopy.disabled = !hasSelection;
    btnSave.disabled = !hasSelection;
    btnDelete.disabled = !hasSelection;
    btnSaveAll.disabled = !hasAny || isSavingAll;
    btnClearAll.disabled = !hasAny || isSavingAll;

    btnSaveAll.textContent = isSavingAll ? `保存中 (${targetCount}枚)...` : saveLabel;
    if (!btnClearAll.classList.contains('confirming')) {
        btnClearAll.textContent = deleteLabel;
    }

    if (record) {
        metaTitleEl.textContent = record.title || '無題の動画';
        metaSubEl.textContent = `${record.width}×${record.height} ・ 再生位置 ${formatTime(record.currentTime)}`;
    } else {
        metaTitleEl.textContent = '画像未選択';
        metaSubEl.textContent = '-';
    }
}

function selectById(id, scrollIntoView = false) {
    selectedId = id;
    const cards = thumbListEl.querySelectorAll('.thumb-card');
    cards.forEach((card) => {
        const isTarget = card.dataset.id === id;
        card.classList.toggle('selected', isTarget);
        if (isTarget && scrollIntoView) {
            card.scrollIntoView({ block: 'nearest' });
        }
    });
    updateRightPane();
}

function openZoom(record) {
    if (!record) return;
    revokeZoomUrl();
    zoomObjectUrl = URL.createObjectURL(record.blob);
    zoomImg.src = zoomObjectUrl;
    zoomModal.classList.remove('hidden');
}

function closeZoom() {
    zoomModal.classList.add('hidden');
    zoomImg.removeAttribute('src');
    revokeZoomUrl();
}

function handleCardCheckboxClick(recordId, nextChecked, isShiftKey) {
    if (isShiftKey && lastCheckedId && lastCheckedId !== recordId) {
        const anchorIdx = screenshots.findIndex((r) => r.id === lastCheckedId);
        const currentIdx = screenshots.findIndex((r) => r.id === recordId);
        if (anchorIdx !== -1 && currentIdx !== -1) {
            const start = Math.min(anchorIdx, currentIdx);
            const end = Math.max(anchorIdx, currentIdx);
            for (let i = start; i <= end; i++) {
                if (nextChecked) {
                    checkedIds.add(screenshots[i].id);
                } else {
                    checkedIds.delete(screenshots[i].id);
                }
            }
        }
    } else {
        if (nextChecked) {
            checkedIds.add(recordId);
        } else {
            checkedIds.delete(recordId);
        }
    }

    lastCheckedId = recordId;
    resetClearAllConfirm();
    syncSelectionUI();
    updateRightPane();
}

function renderList() {
    pruneCheckedIds();
    revokeUnusedThumbUrls(screenshots);
    thumbListEl.innerHTML = '';

    if (screenshots.length === 0) {
        emptyStateEl.classList.remove('hidden');
        selectedId = null;
        syncSelectionUI();
        updateRightPane();
        return;
    }

    emptyStateEl.classList.add('hidden');

    if (!screenshots.some((r) => r.id === selectedId)) {
        selectedId = screenshots[0].id;
    }

    const fragment = document.createDocumentFragment();

    for (const record of screenshots) {
        const isChecked = checkedIds.has(record.id);

        const card = document.createElement('div');
        card.className =
            'thumb-card' +
            (record.id === selectedId ? ' selected' : '') +
            (isChecked ? ' checked' : '');
        card.dataset.id = record.id;

        const imgWrap = document.createElement('div');
        imgWrap.className = 'thumb-img-wrap';

        const img = document.createElement('img');
        img.src = getThumbObjectUrl(record);
        img.alt = record.title || 'Screenshot';
        img.loading = 'lazy';

        const checkLabel = document.createElement('label');
        checkLabel.className = 'thumb-check-label';
        checkLabel.title = '複数選択（Shift+クリックで範囲選択）';

        const checkInput = document.createElement('input');
        checkInput.type = 'checkbox';
        checkInput.className = 'custom-check thumb-check-input';
        checkInput.checked = isChecked;

        checkLabel.addEventListener('click', (e) => e.stopPropagation());
        checkLabel.addEventListener('dblclick', (e) => e.stopPropagation());
        checkInput.addEventListener('click', (e) => {
            e.stopPropagation();
            handleCardCheckboxClick(record.id, checkInput.checked, e.shiftKey);
        });

        checkLabel.appendChild(checkInput);

        const zoomBtn = document.createElement('button');
        zoomBtn.className = 'thumb-zoom-btn';
        zoomBtn.textContent = '拡大';
        zoomBtn.title = '拡大表示';
        zoomBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            selectById(record.id);
            openZoom(record);
        });

        imgWrap.appendChild(img);
        imgWrap.appendChild(checkLabel);
        imgWrap.appendChild(zoomBtn);

        const footer = document.createElement('div');
        footer.className = 'thumb-footer';

        const titleEl = document.createElement('div');
        titleEl.className = 'thumb-title';
        titleEl.textContent = record.title || '無題の動画';

        const metaEl = document.createElement('div');
        metaEl.className = 'thumb-meta';
        metaEl.textContent = `${formatTime(record.currentTime)} | ${record.width}×${record.height}`;

        footer.appendChild(titleEl);
        footer.appendChild(metaEl);

        card.appendChild(imgWrap);
        card.appendChild(footer);

        card.addEventListener('click', () => selectById(record.id));
        card.addEventListener('dblclick', () => {
            selectById(record.id);
            openZoom(record);
        });

        fragment.appendChild(card);
    }

    thumbListEl.appendChild(fragment);
    syncSelectionUI();
    updateRightPane();
}

async function reloadScreenshots() {
    screenshots = await getAllScreenshotsDesc();
    renderList();
}

function toggleSettingsView(open) {
    isSettingsOpen = open;
    actionsViewEl.classList.toggle('hidden', open);
    settingsViewEl.classList.toggle('hidden', !open);
    btnToggleSettings.classList.toggle('active', open);
    headerLabelEl.textContent = open ? '設定' : '操作';
}

function syncFloatingDurationState() {
    const isCard = optNotificationMode.value === 'card';
    optFloatingDuration.disabled = !isCard;
    floatingDurationBlock.classList.toggle('is-disabled', !isCard);
}

// 複数選択ヘッダーイベント
chkSelectAll.addEventListener('change', () => {
    if (chkSelectAll.checked) {
        for (const r of screenshots) checkedIds.add(r.id);
    } else {
        checkedIds.clear();
    }
    lastCheckedId = null;
    resetClearAllConfirm();
    syncSelectionUI();
    updateRightPane();
});

btnClearSelection.addEventListener('click', () => {
    checkedIds.clear();
    lastCheckedId = null;
    resetClearAllConfirm();
    syncSelectionUI();
    updateRightPane();
});

// ボタンイベント
btnToggleSettings.addEventListener('click', () => toggleSettingsView(!isSettingsOpen));
btnBack.addEventListener('click', () => toggleSettingsView(false));

btnCopy.addEventListener('click', async () => {
    const record = getSelectedRecord();
    if (!record) return;
    try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': record.blob })]);
        setStatus('クリップボードにコピーしました');
    } catch {
        setStatus('コピーに失敗しました', true);
    }
});

btnSave.addEventListener('click', async () => {
    const record = getSelectedRecord();
    if (!record) return;

    const settings = await getSettings();
    const url = URL.createObjectURL(record.blob);
    const filename = buildFilename(record, settings.saveSubfolder);

    try {
        await chrome.downloads.download({
            url,
            filename,
            saveAs: false,
            conflictAction: 'uniquify',
        });
        setStatus('PCに保存しました');
    } catch {
        try {
            await chrome.downloads.download({
                url,
                filename: buildFilename(record, ''),
                saveAs: false,
                conflictAction: 'uniquify',
            });
            setStatus('ダウンロードフォルダ直下に保存しました');
        } catch {
            setStatus('保存に失敗しました', true);
        }
    } finally {
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
});

btnSaveAll.addEventListener('click', async () => {
    if (screenshots.length === 0 || isSavingAll) return;

    const targetIds = checkedIds.size > 0 ? Array.from(checkedIds) : null;

    isSavingAll = true;
    updateRightPane();

    try {
        const res = await chrome.runtime.sendMessage({
            action: 'downloadAll',
            ids: targetIds,
        });
        if (res?.ok) {
            setStatus(`${res.count}枚をフォルダに保存しました`);
        } else {
            setStatus('一括保存に失敗しました', true);
        }
    } catch {
        setStatus('一括保存に失敗しました', true);
    } finally {
        isSavingAll = false;
        updateRightPane();
    }
});

btnDelete.addEventListener('click', async () => {
    const record = getSelectedRecord();
    if (!record) return;

    const currentIdx = screenshots.findIndex((r) => r.id === record.id);
    await deleteScreenshot(record.id);
    screenshots = screenshots.filter((r) => r.id !== record.id);
    checkedIds.delete(record.id);

    if (screenshots.length > 0) {
        const nextIdx = Math.min(currentIdx, screenshots.length - 1);
        selectedId = screenshots[nextIdx].id;
    } else {
        selectedId = null;
    }

    resetClearAllConfirm();
    renderList();
    await chrome.runtime.sendMessage({ action: 'updateBadge' });
    setStatus('削除しました');
});

btnClearAll.addEventListener('click', async () => {
    if (screenshots.length === 0) return;

    if (!btnClearAll.classList.contains('confirming')) {
        btnClearAll.classList.add('confirming');
        btnClearAll.textContent = 'もう一度押して確定';
        clearAllConfirmTimer = setTimeout(resetClearAllConfirm, 2500);
        return;
    }

    resetClearAllConfirm();

    if (checkedIds.size > 0) {
        const targetIds = Array.from(checkedIds);
        await deleteScreenshots(targetIds);
        screenshots = screenshots.filter((r) => !checkedIds.has(r.id));
        checkedIds.clear();
        lastCheckedId = null;
        if (screenshots.length > 0 && !screenshots.some((r) => r.id === selectedId)) {
            selectedId = screenshots[0].id;
        } else if (screenshots.length === 0) {
            selectedId = null;
        }
        renderList();
        await chrome.runtime.sendMessage({ action: 'updateBadge' });
        setStatus(`${targetIds.length}枚を削除しました`);
        return;
    }

    await clearAllScreenshots();
    screenshots = [];
    checkedIds.clear();
    lastCheckedId = null;
    selectedId = null;
    renderList();
    await chrome.runtime.sendMessage({ action: 'updateBadge' });
    setStatus('すべて削除しました');
});

// 設定の読み込みと保存
async function initSettings() {
    const settings = await getSettings();
    optNotificationMode.value = settings.notificationMode || 'icon';
    optFloatingDuration.value = String(settings.floatingDuration ?? 3000);
    optAutoCopy.checked = !!settings.autoCopy;
    optSubfolder.value = settings.saveSubfolder || '';
    syncFloatingDurationState();
}

optNotificationMode.addEventListener('change', () => {
    syncFloatingDurationState();
    saveSettings({ notificationMode: optNotificationMode.value });
});

optFloatingDuration.addEventListener('change', () => {
    saveSettings({ floatingDuration: Number(optFloatingDuration.value) });
});

optAutoCopy.addEventListener('change', () => {
    saveSettings({ autoCopy: optAutoCopy.checked });
});

optSubfolder.addEventListener('input', () => {
    saveSettings({ saveSubfolder: optSubfolder.value });
});

btnShortcuts.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'openShortcutsPage' });
});

// 拡大モーダル
zoomModal.addEventListener('click', closeZoom);

// ↑↓キーでの画像選択移動 & Escで拡大終了
window.addEventListener('keydown', (e) => {
    if (!zoomModal.classList.contains('hidden')) {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeZoom();
        }
        return;
    }

    if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'SELECT') {
        return;
    }
    if (screenshots.length === 0) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const idx = screenshots.findIndex((r) => r.id === selectedId);
        let nextIdx = idx === -1 ? 0 : idx;
        if (e.key === 'ArrowDown') {
            nextIdx = Math.min(screenshots.length - 1, nextIdx + 1);
        } else {
            nextIdx = Math.max(0, nextIdx - 1);
        }
        selectById(screenshots[nextIdx].id, true);
    }
});

window.addEventListener('unload', () => {
    for (const url of thumbObjectUrls.values()) {
        URL.revokeObjectURL(url);
    }
    thumbObjectUrls.clear();
    revokeZoomUrl();
});

// 初期化
await initSettings();
await reloadScreenshots();