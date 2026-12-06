import {
    addScreenshot,
    buildBatchFilename,
    buildBatchFolderName,
    buildFilename,
    clearAllScreenshots,
    countScreenshots,
    getAllScreenshotsDesc,
    getScreenshotById,
    getSettings,
} from './db.js';

const tempRawCaptures = new Map();

async function updateBadge() {
    try {
        const count = await countScreenshots();
        await chrome.action.setBadgeBackgroundColor({ color: '#3b61de' });
        await chrome.action.setBadgeTextColor({ color: '#ffffff' });
        await chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
    } catch {
        // ignore
    }
}

async function clearSessionData() {
    try {
        await clearAllScreenshots();
    } catch {
        // ignore
    }
    await updateBadge();
}

chrome.runtime.onStartup.addListener(clearSessionData);
chrome.runtime.onInstalled.addListener(clearSessionData);
chrome.windows.onRemoved.addListener(async () => {
    try {
        const windows = await chrome.windows.getAll();
        if (windows.length === 0) {
            await clearSessionData();
        }
    } catch {
        // ignore
    }
});

async function blobToDataUrl(blob) {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
}

async function tryServiceWorkerCopy(blob) {
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.write) {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            return true;
        }
    } catch {
        // fallback to page context
    }
    return false;
}

async function downloadBlobWithFallback(blob, filename, fallbackName) {
    const dataUrl = await blobToDataUrl(blob);
    try {
        await chrome.downloads.download({
            url: dataUrl,
            filename,
            saveAs: false,
            conflictAction: 'uniquify',
        });
    } catch {
        await chrome.downloads.download({
            url: dataUrl,
            filename: fallbackName,
            saveAs: false,
            conflictAction: 'uniquify',
        });
    }
}

async function cropRawCapture(rawDataUrl, rect, scale, targetWidth, targetHeight) {
    const res = await fetch(rawDataUrl);
    const rawBlob = await res.blob();
    const bitmap = await createImageBitmap(rawBlob);

    try {
        const sx = Math.max(0, Math.min(bitmap.width - 1, Math.floor(rect.x * scale)));
        const sy = Math.max(0, Math.min(bitmap.height - 1, Math.floor(rect.y * scale)));
        const sw = Math.max(1, Math.min(bitmap.width - sx, Math.floor(rect.width * scale)));
        const sh = Math.max(1, Math.min(bitmap.height - sy, Math.floor(rect.height * scale)));

        const outW = Math.max(1, Math.round(targetWidth || sw));
        const outH = Math.max(1, Math.round(targetHeight || sh));

        const canvas = new OffscreenCanvas(outW, outH);
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outW, outH);

        const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
        return { pngBlob, width: outW, height: outH };
    } finally {
        bitmap.close();
    }
}

async function saveAndPrepareResponse(pngBlob, width, height, title, currentTime, includeBytesIfNeeded) {
    const record = {
        id: crypto.randomUUID(),
        blob: pngBlob,
        width,
        height,
        title: title || '',
        currentTime: currentTime || 0,
        createdAt: Date.now(),
    };

    await addScreenshot(record);
    await updateBadge();

    const settings = await getSettings();
    let autoCopied = false;
    let pngBytes = null;

    if (settings.autoCopy) {
        autoCopied = await tryServiceWorkerCopy(pngBlob);
    }

    const needsBytesInPage =
        includeBytesIfNeeded && ((settings.autoCopy && !autoCopied) || settings.floatingNotification);

    if (needsBytesInPage) {
        pngBytes = Array.from(new Uint8Array(await pngBlob.arrayBuffer()));
    }

    return {
        ok: true,
        recordId: record.id,
        width,
        height,
        settings,
        autoCopied,
        pngBytes,
    };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.action) return;

    if (msg.action === 'captureRawTab') {
        const windowId = sender.tab?.windowId;
        chrome.tabs
            .captureVisibleTab(windowId, { format: 'png' })
            .then((dataUrl) => {
                const tempId = crypto.randomUUID();
                tempRawCaptures.set(tempId, dataUrl);
                setTimeout(() => tempRawCaptures.delete(tempId), 30000);
                sendResponse({ ok: true, tempId });
            })
            .catch((err) => {
                sendResponse({ ok: false, error: err?.message || 'captureVisibleTab failed' });
            });
        return true;
    }

    if (msg.action === 'processCapturedTab') {
        const rawDataUrl = tempRawCaptures.get(msg.tempId);
        tempRawCaptures.delete(msg.tempId);

        if (!rawDataUrl) {
            sendResponse({ ok: false, error: 'raw capture expired' });
            return;
        }

        cropRawCapture(rawDataUrl, msg.rect, msg.scale, msg.targetWidth, msg.targetHeight)
            .then(({ pngBlob, width, height }) =>
                saveAndPrepareResponse(pngBlob, width, height, msg.title, msg.currentTime, true)
            )
            .then(sendResponse)
            .catch((err) => sendResponse({ ok: false, error: err?.message || 'process failed' }));
        return true;
    }

    if (msg.action === 'saveDirectCapture') {
        const pngBlob = new Blob([new Uint8Array(msg.pngBytes)], { type: 'image/png' });
        saveAndPrepareResponse(
            pngBlob,
            msg.width,
            msg.height,
            msg.title,
            msg.currentTime,
            false
        )
            .then(sendResponse)
            .catch((err) => sendResponse({ ok: false, error: err?.message || 'save failed' }));
        return true;
    }

    if (msg.action === 'downloadById') {
        (async () => {
            const record = await getScreenshotById(msg.id);
            if (!record) {
                sendResponse({ ok: false, error: 'not found' });
                return;
            }
            const settings = await getSettings();
            await downloadBlobWithFallback(
                record.blob,
                buildFilename(record, settings.saveSubfolder),
                buildFilename(record, '')
            );
            sendResponse({ ok: true });
        })().catch((err) => {
            sendResponse({ ok: false, error: err?.message || 'download failed' });
        });
        return true;
    }

    if (msg.action === 'downloadAll') {
        (async () => {
            const list = await getAllScreenshotsDesc();
            if (list.length === 0) {
                sendResponse({ ok: false, error: 'empty' });
                return;
            }

            // 時系列順（古い順 = 01, 02...）で1つのフォルダへ保存
            const ordered = [...list].reverse();
            const settings = await getSettings();
            const batchFolder = buildBatchFolderName(new Date());

            let savedCount = 0;
            for (let i = 0; i < ordered.length; i++) {
                const record = ordered[i];
                const filename = buildBatchFilename(
                    record,
                    settings.saveSubfolder,
                    batchFolder,
                    i,
                    ordered.length
                );
                const fallbackName = buildBatchFilename(
                    record,
                    '',
                    batchFolder,
                    i,
                    ordered.length
                );
                await downloadBlobWithFallback(record.blob, filename, fallbackName);
                savedCount++;

                if (i < ordered.length - 1) {
                    await new Promise((r) => setTimeout(r, 40));
                }
            }

            sendResponse({ ok: true, count: savedCount, folder: batchFolder });
        })().catch((err) => {
            sendResponse({ ok: false, error: err?.message || 'downloadAll failed' });
        });
        return true;
    }

    if (msg.action === 'getSettings') {
        getSettings()
            .then((settings) => sendResponse({ ok: true, settings }))
            .catch(() => sendResponse({ ok: false }));
        return true;
    }

    if (msg.action === 'updateBadge') {
        updateBadge().then(() => sendResponse({ ok: true }));
        return true;
    }

    if (msg.action === 'openShortcutsPage') {
        chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
        sendResponse({ ok: true });
        return;
    }
});

chrome.commands.onCommand.addListener(async (command) => {
    if (command !== 'take-screenshot') return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
        chrome.tabs.sendMessage(tab.id, { action: 'triggerScreenshot' }).catch(() => {});
    }
});