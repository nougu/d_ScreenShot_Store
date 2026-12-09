(function () {
    'use strict';

    const FLOATING_HOST_ID = '__ext_vss_floating_host__';
    const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph']);

    let isCapturing = false;
    let floatingTimer = null;
    let suppressKeySUntil = 0;
    const dAnimeTitleCache = new Map();

    function isShortcutPressed(e) {
        return (
            e.ctrlKey &&
            e.altKey &&
            !e.shiftKey &&
            !e.metaKey &&
            e.code === 'KeyS' &&
            !e.isComposing &&
            !e.repeat
        );
    }

    function isEditableElement(el) {
        if (!el || !(el instanceof Element)) return false;
        const tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (el.isContentEditable) return true;
        if (el.shadowRoot?.activeElement) {
            return isEditableElement(el.shadowRoot.activeElement);
        }
        return false;
    }

    function isFullscreenActive() {
        if (document.fullscreenElement || document.webkitFullscreenElement) {
            return true;
        }
        try {
            if (window.top && window.top !== window) {
                return Boolean(
                    window.top.document.fullscreenElement ||
                        window.top.document.webkitFullscreenElement
                );
            }
        } catch {
            // cross-origin
        }
        return false;
    }

    function shouldSuppressFullscreenKeyEvent(e) {
        try {
            if (!MODIFIER_KEYS.has(e.key)) return false;
            if (!isFullscreenActive()) return false;
            if (isEditableElement(document.activeElement)) return false;
            if (e.target instanceof Element && isEditableElement(e.target)) return false;
            return Boolean(findTargetVideo());
        } catch {
            return false;
        }
    }

    function getExtensionIconUrl(path = 'assets/icons/icon128.png') {
        try {
            return chrome.runtime.getURL(path);
        } catch {
            return '';
        }
    }

    async function getDAnimeTitle() {
        const parts = [
            document.querySelector('.backInfoTxt1')?.textContent,
            document.querySelector('.backInfoTxt2')?.textContent,
            document.querySelector('.backInfoTxt3')?.textContent,
        ]
            .map((s) => s?.replace(/\s+/g, ' ').trim())
            .filter(Boolean);

        // 重複を除いて結合（例: 劇場版などで作品名とサブタイトルが同一の場合）
        const uniqueParts = parts.filter((val, idx, arr) => idx === 0 || val !== arr[idx - 1]);
        if (uniqueParts.length > 0) {
            return uniqueParts.join(' ');
        }

        const partId = new URLSearchParams(location.search).get('partId');
        if (partId) {
            if (dAnimeTitleCache.has(partId)) {
                return dAnimeTitleCache.get(partId);
            }
            try {
                const res = await fetch(
                    `/animestore/rest/WS010105?partId=${encodeURIComponent(partId)}`,
                    { credentials: 'include' }
                );
                if (res.ok) {
                    const json = await res.json();
                    const data = json?.data;
                    if (data?.workTitle) {
                        const rawParts = [data.workTitle, data.partDispNumber, data.partTitle]
                            .map((s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''))
                            .filter(Boolean);
                        const deduped = rawParts.filter(
                            (val, idx, arr) => idx === 0 || val !== arr[idx - 1]
                        );
                        const apiTitle = deduped.join(' ');
                        if (apiTitle) {
                            dAnimeTitleCache.set(partId, apiTitle);
                            return apiTitle;
                        }
                    }
                }
            } catch {
                // ignore
            }
        }

        return null;
    }

    async function resolveVideoTitle() {
        if (location.hostname === 'animestore.docomo.ne.jp') {
            const dAnimeTitle = await getDAnimeTitle();
            if (dAnimeTitle) return dAnimeTitle;
        }

        const docTitle = (document.title || '').trim();
        if (docTitle && docTitle !== '動画再生') {
            return docTitle;
        }

        const mediaTitle = navigator.mediaSession?.metadata?.title?.trim();
        if (mediaTitle) {
            return mediaTitle;
        }

        return docTitle || 'screenshot';
    }

    function removeFloatingNotification() {
        if (floatingTimer) {
            clearTimeout(floatingTimer);
            floatingTimer = null;
        }
        const existing = document.getElementById(FLOATING_HOST_ID);
        if (existing) existing.remove();
    }

    function showSimpleToast(message, isError = false) {
        removeFloatingNotification();

        const host = document.createElement('div');
        host.id = FLOATING_HOST_ID;
        const shadow = host.attachShadow({ mode: 'open' });

        shadow.innerHTML = `
            <style>
                .toast {
                    position: fixed;
                    right: 20px;
                    bottom: 20px;
                    z-index: 2147483647;
                    padding: 10px 16px;
                    border-radius: 10px;
                    background: ${isError ? 'rgba(185, 28, 28, 0.94)' : 'rgba(24, 24, 28, 0.94)'};
                    color: #fff;
                    font-size: 13px;
                    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
                    border: 1px solid rgba(255, 255, 255, 0.14);
                    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
                    pointer-events: none;
                }
            </style>
            <div class="toast"></div>
        `;
        shadow.querySelector('.toast').textContent = message;
        (document.body || document.documentElement).appendChild(host);

        floatingTimer = setTimeout(removeFloatingNotification, 2600);
    }

    function showIconToast({ autoCopied }) {
        removeFloatingNotification();

        const host = document.createElement('div');
        host.id = FLOATING_HOST_ID;
        const shadow = host.attachShadow({ mode: 'open' });

        shadow.innerHTML = `
            <style>
                .icon-toast {
                    position: fixed;
                    right: 22px;
                    bottom: 22px;
                    z-index: 2147483647;
                    width: 40px;
                    height: 40px;
                    pointer-events: none;
                    animation: vss-toast-life 0.95s ease forwards;
                }
                @keyframes vss-toast-life {
                    0% { opacity: 0; transform: scale(0.88) translateY(4px); }
                    15% { opacity: 1; transform: scale(1) translateY(0); }
                    75% { opacity: 1; transform: scale(1) translateY(0); }
                    100% { opacity: 0; transform: scale(0.96) translateY(2px); }
                }
                .icon {
                    width: 100%;
                    height: 100%;
                    display: block;
                    border-radius: 8px;
                    object-fit: contain;
                    filter: drop-shadow(0 4px 12px rgba(0, 0, 0, 0.55));
                }
                .badge {
                    position: absolute;
                    right: -2px;
                    bottom: -2px;
                    width: 13px;
                    height: 13px;
                    border-radius: 50%;
                    background: ${autoCopied ? '#3b61de' : '#22c55e'};
                    border: 2px solid #141418;
                    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
                    box-sizing: border-box;
                }
            </style>
            <div class="icon-toast">
                <img class="icon" alt="" />
                <span class="badge"></span>
            </div>
        `;

        const iconEl = shadow.querySelector('.icon');
        const toastIconUrl = getExtensionIconUrl('assets/icons/toast_icon128.png');
        const fallbackIconUrl = getExtensionIconUrl('assets/icons/icon128.png');
        if (toastIconUrl) {
            let triedFallback = false;
            iconEl.addEventListener('error', () => {
                if (!triedFallback && fallbackIconUrl && iconEl.src !== fallbackIconUrl) {
                    triedFallback = true;
                    iconEl.src = fallbackIconUrl;
                } else {
                    iconEl.style.display = 'none';
                }
            });
            iconEl.src = toastIconUrl;
        } else {
            iconEl.style.display = 'none';
        }

        (document.body || document.documentElement).appendChild(host);
        floatingTimer = setTimeout(removeFloatingNotification, 1000);
    }

    function showFloatingCard({ recordId, width, height, blob, autoCopied, floatingDuration }) {
        removeFloatingNotification();

        const duration = Number(floatingDuration ?? 3000);
        const isManualMode = duration === 0;
        let hasActed = false;

        const host = document.createElement('div');
        host.id = FLOATING_HOST_ID;
        const shadow = host.attachShadow({ mode: 'open' });

        shadow.innerHTML = `
            <style>
                .card {
                    position: fixed;
                    right: 20px;
                    bottom: 20px;
                    z-index: 2147483647;
                    display: flex;
                    flex-direction: column;
                    gap: 8px;
                    min-width: 248px;
                    padding: 10px 12px;
                    border-radius: 12px;
                    background: rgba(24, 24, 28, 0.94);
                    backdrop-filter: blur(10px);
                    color: #f4f4f5;
                    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
                    border: 1px solid rgba(255, 255, 255, 0.14);
                    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
                    animation: vss-in 0.16s ease-out;
                }
                @keyframes vss-in {
                    from { opacity: 0; transform: translateY(8px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                .header {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 10px;
                }
                .header-left {
                    display: flex;
                    align-items: center;
                    gap: 7px;
                    min-width: 0;
                }
                .icon {
                    width: 18px;
                    height: 18px;
                    border-radius: 4px;
                    object-fit: contain;
                    flex-shrink: 0;
                }
                .title {
                    font-size: 12.5px;
                    font-weight: 600;
                    color: #ffffff;
                    white-space: nowrap;
                }
                .res {
                    font-size: 11px;
                    color: #a1a1aa;
                    white-space: nowrap;
                }
                .close-btn {
                    background: transparent;
                    border: none;
                    color: #a1a1aa;
                    cursor: pointer;
                    font-size: 16px;
                    line-height: 1;
                    padding: 2px 4px;
                    border-radius: 4px;
                    flex-shrink: 0;
                }
                .close-btn:hover {
                    color: #ffffff;
                    background: rgba(255, 255, 255, 0.1);
                }
                .actions {
                    display: flex;
                    gap: 8px;
                }
                .btn {
                    flex: 1;
                    border: 1px solid rgba(255, 255, 255, 0.14);
                    border-radius: 7px;
                    padding: 6px 10px;
                    font-size: 12px;
                    font-weight: 600;
                    cursor: pointer;
                    transition: background 0.15s ease, border-color 0.15s ease;
                }
                .btn-primary {
                    background: #3b61de;
                    border-color: #4978e8;
                    color: #ffffff;
                }
                .btn-primary:hover {
                    background: #4978e8;
                }
                .btn-secondary {
                    background: rgba(255, 255, 255, 0.08);
                    color: #f4f4f5;
                }
                .btn-secondary:hover {
                    background: rgba(255, 255, 255, 0.16);
                }
                .btn:disabled {
                    opacity: 0.7;
                    cursor: default;
                }
            </style>
            <div class="card">
                <div class="header">
                    <div class="header-left">
                        <img class="icon" alt="" />
                        <span class="title">撮影完了</span>
                        <span class="res">${width}×${height}</span>
                    </div>
                    <button class="close-btn" title="閉じる" aria-label="閉じる">×</button>
                </div>
                <div class="actions">
                    <button class="btn btn-primary" id="btn-copy">${autoCopied ? 'コピー済み ✓' : 'コピー'}</button>
                    <button class="btn btn-secondary" id="btn-save">保存</button>
                </div>
            </div>
        `;

        const iconEl = shadow.querySelector('.icon');
        const iconUrl = getExtensionIconUrl('assets/icons/icon128.png');
        if (iconUrl) {
            iconEl.addEventListener('error', () => {
                iconEl.style.display = 'none';
            });
            iconEl.src = iconUrl;
        } else {
            iconEl.style.display = 'none';
        }

        const card = shadow.querySelector('.card');
        const btnCopy = shadow.querySelector('#btn-copy');
        const btnSave = shadow.querySelector('#btn-save');
        const btnClose = shadow.querySelector('.close-btn');

        const clearHideTimer = () => {
            if (floatingTimer) {
                clearTimeout(floatingTimer);
                floatingTimer = null;
            }
        };

        const scheduleHide = (ms) => {
            clearHideTimer();
            floatingTimer = setTimeout(removeFloatingNotification, ms);
        };

        card.addEventListener('mouseenter', clearHideTimer);
        card.addEventListener('mouseleave', () => {
            if (isManualMode) {
                if (hasActed) scheduleHide(1000);
            } else {
                scheduleHide(hasActed ? 1000 : Math.min(duration, 1800));
            }
        });

        btnClose.addEventListener('click', removeFloatingNotification);

        btnCopy.addEventListener('click', async () => {
            try {
                if (!blob) throw new Error('no blob');
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                btnCopy.textContent = 'コピー完了 ✓';
            } catch {
                btnCopy.textContent = 'コピー失敗';
            }
            hasActed = true;
            scheduleHide(1200);
        });

        btnSave.addEventListener('click', async () => {
            btnSave.disabled = true;
            btnSave.textContent = '保存中...';
            try {
                const res = await chrome.runtime.sendMessage({
                    action: 'downloadById',
                    id: recordId,
                });
                btnSave.textContent = res?.ok ? '保存完了 ✓' : '保存失敗';
            } catch {
                btnSave.textContent = '保存失敗';
            } finally {
                btnSave.disabled = false;
                hasActed = true;
                scheduleHide(1200);
            }
        });

        (document.body || document.documentElement).appendChild(host);

        if (!isManualMode) {
            scheduleHide(duration);
        }
    }

    function showCaptureNotification({ settings, recordId, width, height, blob, autoCopied }) {
        const mode =
            settings?.notificationMode ??
            (settings?.floatingNotification ? 'card' : 'icon');

        if (mode === 'card') {
            showFloatingCard({
                recordId,
                width,
                height,
                blob,
                autoCopied,
                floatingDuration: settings?.floatingDuration,
            });
        } else if (mode === 'icon') {
            showIconToast({ autoCopied });
        }
    }

    function collectVideos(root, offsetX = 0, offsetY = 0, list = []) {
        if (!root) return list;

        const videos = root.querySelectorAll('video');
        for (const video of videos) {
            list.push({ video, offsetX, offsetY });
        }

        const allElements = root.querySelectorAll('*');
        for (const el of allElements) {
            if (el.shadowRoot) {
                collectVideos(el.shadowRoot, offsetX, offsetY, list);
            }
        }

        if (root instanceof Document) {
            const iframes = root.querySelectorAll('iframe');
            for (const iframe of iframes) {
                try {
                    const doc = iframe.contentDocument;
                    if (doc) {
                        const rect = iframe.getBoundingClientRect();
                        collectVideos(doc, offsetX + rect.left, offsetY + rect.top, list);
                    }
                } catch {
                    // クロスオリジン iframe はスキップ
                }
            }
        }

        return list;
    }

    function findTargetVideo() {
        const candidates = collectVideos(document);
        let best = null;
        let bestScore = -1;

        const vw = window.innerWidth;
        const vh = window.innerHeight;

        for (const item of candidates) {
            const { video, offsetX, offsetY } = item;
            if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
                continue;
            }

            const rect = video.getBoundingClientRect();
            const left = rect.left + offsetX;
            const top = rect.top + offsetY;
            const right = rect.right + offsetX;
            const bottom = rect.bottom + offsetY;

            const visibleW = Math.max(0, Math.min(right, vw) - Math.max(left, 0));
            const visibleH = Math.max(0, Math.min(bottom, vh) - Math.max(top, 0));
            const visibleArea = visibleW * visibleH;

            if (visibleArea <= 0) continue;

            const playingBonus = !video.paused && !video.ended ? 1.5 : 1.0;
            const score = visibleArea * playingBonus;

            if (score > bestScore) {
                bestScore = score;
                best = item;
            }
        }

        return best;
    }

    function isCanvasBlankOrBlack(ctx, width, height) {
        const stepX = Math.max(1, Math.floor(width / 8));
        const stepY = Math.max(1, Math.floor(height / 8));

        for (let y = Math.floor(stepY / 2); y < height; y += stepY) {
            for (let x = Math.floor(stepX / 2); x < width; x += stepX) {
                const pixel = ctx.getImageData(x, y, 1, 1).data;
                if (pixel[3] > 0 && (pixel[0] > 4 || pixel[1] > 4 || pixel[2] > 4)) {
                    return false;
                }
            }
        }
        return true;
    }

    function getRenderedVideoBounds(video, offsetX, offsetY) {
        const rect = video.getBoundingClientRect();
        const elemLeft = rect.left + offsetX;
        const elemTop = rect.top + offsetY;
        const elemW = rect.width;
        const elemH = rect.height;

        if (elemW <= 0 || elemH <= 0 || video.videoWidth <= 0 || video.videoHeight <= 0) {
            return { x: 0, y: 0, width: 0, height: 0 };
        }

        const videoAspect = video.videoWidth / video.videoHeight;
        const elemAspect = elemW / elemH;

        let renderW = elemW;
        let renderH = elemH;
        let renderX = elemLeft;
        let renderY = elemTop;

        const objectFit = getComputedStyle(video).objectFit || 'contain';

        if (objectFit === 'none') {
            renderW = video.videoWidth;
            renderH = video.videoHeight;
            renderX = elemLeft + (elemW - renderW) / 2;
            renderY = elemTop + (elemH - renderH) / 2;
        } else if (objectFit === 'contain' || objectFit === 'scale-down') {
            if (objectFit === 'scale-down' && video.videoWidth <= elemW && video.videoHeight <= elemH) {
                renderW = video.videoWidth;
                renderH = video.videoHeight;
                renderX = elemLeft + (elemW - renderW) / 2;
                renderY = elemTop + (elemH - renderH) / 2;
            } else if (elemAspect > videoAspect) {
                renderW = elemH * videoAspect;
                renderX = elemLeft + (elemW - renderW) / 2;
            } else if (elemAspect < videoAspect) {
                renderH = elemW / videoAspect;
                renderY = elemTop + (elemH - renderH) / 2;
            }
        }

        const clippedLeft = Math.max(0, elemLeft, renderX);
        const clippedTop = Math.max(0, elemTop, renderY);
        const clippedRight = Math.min(window.innerWidth, elemLeft + elemW, renderX + renderW);
        const clippedBottom = Math.min(window.innerHeight, elemTop + elemH, renderY + renderH);

        return {
            x: clippedLeft,
            y: clippedTop,
            width: Math.max(0, clippedRight - clippedLeft),
            height: Math.max(0, clippedBottom - clippedTop),
        };
    }

    function hideAllExceptVideo(video) {
        const cleanups = [];

        removeFloatingNotification();

        if (video.controls) {
            video.controls = false;
            cleanups.push(() => {
                video.controls = true;
            });
        }

        let currentNode = video;
        while (currentNode) {
            const root = currentNode.getRootNode();

            if (currentNode instanceof Element) {
                const el = currentNode;
                const prevVis = el.style.getPropertyValue('visibility');
                const prevPrio = el.style.getPropertyPriority('visibility');

                el.setAttribute('data-ext-vss-keep', '1');
                el.style.setProperty('visibility', 'visible', 'important');

                cleanups.push(() => {
                    el.removeAttribute('data-ext-vss-keep');
                    if (prevVis) {
                        el.style.setProperty('visibility', prevVis, prevPrio);
                    } else {
                        el.style.removeProperty('visibility');
                    }
                });
            }

            if (root instanceof ShadowRoot) {
                const style = document.createElement('style');
                style.textContent = `
                    :host, * {
                        transition: none !important;
                        animation: none !important;
                    }
                    *:not([data-ext-vss-keep="1"]) {
                        visibility: hidden !important;
                    }
                    [data-ext-vss-keep="1"] {
                        visibility: visible !important;
                    }
                `;
                root.appendChild(style);
                cleanups.push(() => style.remove());

                currentNode = root.host;
                continue;
            }

            if (root instanceof Document) {
                const docEl = root.documentElement;
                docEl.setAttribute('data-ext-vss-hiding', '1');

                const style = root.createElement('style');
                style.textContent = `
                    :root[data-ext-vss-hiding="1"],
                    :root[data-ext-vss-hiding="1"] * {
                        transition: none !important;
                        animation: none !important;
                    }
                    :root[data-ext-vss-hiding="1"] *:not([data-ext-vss-keep="1"]) {
                        visibility: hidden !important;
                    }
                    :root[data-ext-vss-hiding="1"] [data-ext-vss-keep="1"] {
                        visibility: visible !important;
                    }
                `;
                (root.head || docEl).appendChild(style);

                cleanups.push(() => {
                    docEl.removeAttribute('data-ext-vss-hiding');
                    style.remove();
                });

                const win = root.defaultView;
                if (win && win !== win.parent) {
                    try {
                        const frameEl = win.frameElement;
                        if (frameEl) {
                            currentNode = frameEl;
                            continue;
                        }
                    } catch {
                        // クロスオリジン親はスキップ
                    }
                }
            }

            break;
        }

        return () => {
            for (let i = cleanups.length - 1; i >= 0; i--) {
                try {
                    cleanups[i]();
                } catch {
                    // ignore
                }
            }
        };
    }

    async function copyBlobInPage(blob) {
        try {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            return true;
        } catch {
            return false;
        }
    }

    async function captureViaExtensionApi(target) {
        const { video, offsetX, offsetY } = target;
        const bounds = getRenderedVideoBounds(video, offsetX, offsetY);

        if (bounds.width <= 0 || bounds.height <= 0) {
            showSimpleToast('映像の表示領域が見つかりませんでした', true);
            return;
        }

        const currentTime = video.currentTime;
        const restoreUI = hideAllExceptVideo(video);
        let rawRes;

        try {
            await new Promise((resolve) => setTimeout(resolve, 100));
            await new Promise((resolve) => requestAnimationFrame(resolve));
            rawRes = await chrome.runtime.sendMessage({ action: 'captureRawTab' });
        } finally {
            restoreUI();
        }

        if (!rawRes?.ok || !rawRes.tempId) {
            showSimpleToast('スクリーンショットの取得に失敗しました', true);
            return;
        }

        const title = await resolveVideoTitle();
        const procRes = await chrome.runtime.sendMessage({
            action: 'processCapturedTab',
            tempId: rawRes.tempId,
            rect: bounds,
            scale: window.devicePixelRatio,
            targetWidth: video.videoWidth,
            targetHeight: video.videoHeight,
            title,
            currentTime,
        });

        if (!procRes?.ok) {
            showSimpleToast('画像の処理に失敗しました', true);
            return;
        }

        let blob = null;
        if (procRes.pngBytes) {
            blob = new Blob([new Uint8Array(procRes.pngBytes)], { type: 'image/png' });
        }

        let autoCopied = procRes.autoCopied;
        if (procRes.settings?.autoCopy && !autoCopied && blob) {
            autoCopied = await copyBlobInPage(blob);
        }

        showCaptureNotification({
            settings: procRes.settings,
            recordId: procRes.recordId,
            width: procRes.width,
            height: procRes.height,
            blob,
            autoCopied,
        });
    }

    async function executeCapture(target) {
        if (isCapturing) return;
        isCapturing = true;

        try {
            const { video } = target;
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;

            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            let needsTabCapture = !ctx;

            if (ctx) {
                try {
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                    const isBlank = isCanvasBlankOrBlack(ctx, canvas.width, canvas.height);
                    if (video.mediaKeys != null && isBlank) {
                        needsTabCapture = true;
                    }
                } catch {
                    needsTabCapture = true;
                }
            }

            if (needsTabCapture) {
                await captureViaExtensionApi(target);
                return;
            }

            const currentTime = video.currentTime;
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
            if (!blob) {
                showSimpleToast('画像の生成に失敗しました', true);
                return;
            }

            const title = await resolveVideoTitle();
            const pngBytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
            const saveRes = await chrome.runtime.sendMessage({
                action: 'saveDirectCapture',
                pngBytes,
                width: canvas.width,
                height: canvas.height,
                title,
                currentTime,
            });

            if (!saveRes?.ok) {
                showSimpleToast('画像の保存に失敗しました', true);
                return;
            }

            let autoCopied = saveRes.autoCopied;
            if (saveRes.settings?.autoCopy && !autoCopied) {
                autoCopied = await copyBlobInPage(blob);
            }

            showCaptureNotification({
                settings: saveRes.settings,
                recordId: saveRes.recordId,
                width: saveRes.width,
                height: saveRes.height,
                blob,
                autoCopied,
            });
        } catch {
            showSimpleToast('スクリーンショットに失敗しました', true);
        } finally {
            isCapturing = false;
        }
    }

    window.addEventListener(
        'keydown',
        (e) => {
            if (isShortcutPressed(e)) {
                const target = findTargetVideo();
                if (!target) return;

                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
                suppressKeySUntil = Date.now() + 1500;

                executeCapture(target);
                return;
            }

            if (shouldSuppressFullscreenKeyEvent(e)) {
                e.stopPropagation();
                e.stopImmediatePropagation();
            }
        },
        true
    );

    window.addEventListener(
        'keypress',
        (e) => {
            if (e.code === 'KeyS' && Date.now() <= suppressKeySUntil) {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
                return;
            }

            if (shouldSuppressFullscreenKeyEvent(e)) {
                e.stopPropagation();
                e.stopImmediatePropagation();
            }
        },
        true
    );

    window.addEventListener(
        'keyup',
        (e) => {
            if (e.code === 'KeyS' && Date.now() <= suppressKeySUntil) {
                suppressKeySUntil = 0;
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
                return;
            }

            if (shouldSuppressFullscreenKeyEvent(e)) {
                e.stopPropagation();
                e.stopImmediatePropagation();
            }
        },
        true
    );

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg?.action !== 'triggerScreenshot') return;

        if (window !== window.top) {
            try {
                void window.parent.document;
                return;
            } catch {
                // クロスオリジン iframe は自身で探索
            }
        }

        const target = findTargetVideo();
        if (target) {
            if (isFullscreenActive()) {
                suppressKeySUntil = Date.now() + 1500;
            }
            executeCapture(target);
        }
    });
})();