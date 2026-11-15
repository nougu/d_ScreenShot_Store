(function () {
    'use strict';

    let isCapturing = false;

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

    function showToast(message, isError = false) {
        const existing = document.getElementById('__ext_video_ss_toast__');
        if (existing) existing.remove();

        const toast = document.createElement('div');
        toast.id = '__ext_video_ss_toast__';
        toast.textContent = message;
        Object.assign(toast.style, {
            position: 'fixed',
            top: '20px',
            right: '20px',
            zIndex: '2147483647',
            padding: '10px 16px',
            borderRadius: '8px',
            backgroundColor: isError ? 'rgba(200, 40, 40, 0.92)' : 'rgba(25, 25, 25, 0.9)',
            color: '#fff',
            fontSize: '13px',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
            pointerEvents: 'none',
            transition: 'opacity 0.25s ease',
            opacity: '1',
        });

        (document.body || document.documentElement).appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            setTimeout(() => toast.remove(), 300);
        }, 2600);
    }

    // Shadow DOM と同一オリジン iframe 内を含めて <video> を探索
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

        const videoAspect = video.videoWidth / video.videoHeight;
        const elemAspect = elemW / elemH;

        let renderW = elemW;
        let renderH = elemH;
        let renderX = elemLeft;
        let renderY = elemTop;

        const objectFit = getComputedStyle(video).objectFit || 'contain';

        if (objectFit === 'contain' || objectFit === 'scale-down') {
            if (elemAspect > videoAspect) {
                renderW = elemH * videoAspect;
                renderX = elemLeft + (elemW - renderW) / 2;
            } else if (elemAspect < videoAspect) {
                renderH = elemW / videoAspect;
                renderY = elemTop + (elemH - renderH) / 2;
            }
        }

        const clippedLeft = Math.max(0, renderX);
        const clippedTop = Math.max(0, renderY);
        const clippedRight = Math.min(window.innerWidth, renderX + renderW);
        const clippedBottom = Math.min(window.innerHeight, renderY + renderH);

        return {
            x: clippedLeft,
            y: clippedTop,
            width: Math.max(0, clippedRight - clippedLeft),
            height: Math.max(0, clippedBottom - clippedTop),
        };
    }

    // ターゲットの <video> 以外の全DOM要素（シークバー、タイトル、オーバーレイ等）を一時的に非表示にする
    function hideAllExceptVideo(video) {
        const cleanups = [];

        // ブラウザネイティブの controls が付いている場合は一時的にオフ
        if (video.controls) {
            video.controls = false;
            cleanups.push(() => {
                video.controls = true;
            });
        }

        // トーストが表示中なら消しておく
        const existingToast = document.getElementById('__ext_video_ss_toast__');
        if (existingToast) existingToast.remove();

        // <video> から親フレーム・ShadowRoot を遡って保護対象をマーク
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

                // 同一オリジンの親 iframe を遡る
                const win = root.defaultView;
                if (win && win !== win.parent) {
                    try {
                        const frameEl = win.frameElement;
                        if (frameEl) {
                            currentNode = frameEl;
                            continue;
                        }
                    } catch {
                        // クロスオリジン親にはアクセスできないため終了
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

    function cropDataUrl(dataUrl, bounds) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                const scaleX = img.naturalWidth / window.innerWidth;
                const scaleY = img.naturalHeight / window.innerHeight;

                const sx = Math.max(0, Math.round(bounds.x * scaleX));
                const sy = Math.max(0, Math.round(bounds.y * scaleY));
                const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(bounds.width * scaleX)));
                const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(bounds.height * scaleY)));

                const canvas = document.createElement('canvas');
                canvas.width = sw;
                canvas.height = sh;

                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => reject(new Error('キャプチャ画像の読み込みに失敗しました'));
            img.src = dataUrl;
        });
    }

    async function captureViaExtensionApi(target) {
        const { video, offsetX, offsetY } = target;
        const bounds = getRenderedVideoBounds(video, offsetX, offsetY);

        if (bounds.width <= 0 || bounds.height <= 0) {
            showToast('映像の表示領域が見つかりませんでした', true);
            return;
        }

        const restoreUI = hideAllExceptVideo(video);
        let captureRes;

        try {
            // 隠したUIがブラウザの描画フレームに確実に反映されるまで2フレーム待機
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            captureRes = await chrome.runtime.sendMessage({ action: 'captureVisibleTab' });
        } finally {
            // 撮影直後に即座にUIを復元
            restoreUI();
        }

        if (!captureRes?.ok || !captureRes.dataUrl) {
            showToast('スクリーンショットの取得に失敗しました', true);
            return;
        }

        const croppedDataUrl = await cropDataUrl(captureRes.dataUrl, bounds);
        await chrome.runtime.sendMessage({ action: 'openViewer', dataUrl: croppedDataUrl });
    }

    async function executeCapture(target) {
        if (isCapturing) return;
        isCapturing = true;

        try {
            const { video } = target;
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;

            const ctx = canvas.getContext('2d');
            let needsTabCapture = false;

            try {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const isBlank = isCanvasBlankOrBlack(ctx, canvas.width, canvas.height);
                if (video.mediaKeys != null && isBlank) {
                    needsTabCapture = true;
                }
            } catch {
                // CORS制限など
                needsTabCapture = true;
            }

            if (needsTabCapture) {
                await captureViaExtensionApi(target);
            } else {
                const dataUrl = canvas.toDataURL('image/png');
                await chrome.runtime.sendMessage({ action: 'openViewer', dataUrl });
            }
        } catch (err) {
            showToast('スクリーンショットに失敗しました', true);
        } finally {
            isCapturing = false;
        }
    }

    window.addEventListener(
        'keydown',
        (e) => {
            if (!isShortcutPressed(e)) return;

            const target = findTargetVideo();
            if (!target) return;

            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();

            executeCapture(target);
        },
        true
    );

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg?.action !== 'triggerScreenshot') return;

        // 同一オリジン iframe は親フレームが代表して探索するためスキップ
        if (window !== window.top) {
            try {
                void window.parent.document;
                return;
            } catch {
                // クロスオリジン iframe なら自身で探索
            }
        }

        const target = findTargetVideo();
        if (target) {
            executeCapture(target);
        }
    });
})();