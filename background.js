const imageStore = new Map();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.action) return;

    if (msg.action === 'captureVisibleTab') {
        const windowId = sender.tab?.windowId;
        chrome.tabs
            .captureVisibleTab(windowId, { format: 'png' })
            .then((dataUrl) => {
                sendResponse({ ok: true, dataUrl });
            })
            .catch((err) => {
                sendResponse({ ok: false, error: err?.message || 'captureVisibleTab failed' });
            });
        return true;
    }

    if (msg.action === 'openViewer') {
        const id = crypto.randomUUID();
        imageStore.set(id, msg.dataUrl);

        // 万一ビューアが開かれる前に閉じられた場合の自動クリーンアップ
        setTimeout(() => imageStore.delete(id), 60000);

        const viewerUrl = chrome.runtime.getURL(`viewer.html?id=${encodeURIComponent(id)}`);
        const createOptions = {
            url: viewerUrl,
            active: true,
        };
        if (typeof sender.tab?.index === 'number') {
            createOptions.index = sender.tab.index + 1;
        }
        if (typeof sender.tab?.windowId === 'number') {
            createOptions.windowId = sender.tab.windowId;
        }

        chrome.tabs.create(createOptions);
        sendResponse({ ok: true });
        return;
    }

    if (msg.action === 'getImage') {
        const dataUrl = imageStore.get(msg.id) || null;
        imageStore.delete(msg.id);
        sendResponse({ dataUrl });
        return;
    }
});

async function triggerActiveTabScreenshot(tab) {
    if (!tab?.id) return;
    try {
        await chrome.tabs.sendMessage(tab.id, { action: 'triggerScreenshot' });
    } catch {
        // chrome:// ページ等のスクリプト非対応ページは無視
    }
}

chrome.commands.onCommand.addListener(async (command) => {
    if (command !== 'take-screenshot') return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await triggerActiveTabScreenshot(tab);
});

chrome.action.onClicked.addListener(async (tab) => {
    await triggerActiveTabScreenshot(tab);
});