const DB_NAME = 'VideoCleanScreenshotDB';
const DB_VERSION = 1;
const STORE_NAME = 'screenshots';
const SETTINGS_KEY = 'vss_settings';

export const DEFAULT_SETTINGS = {
    notificationMode: 'icon', // 'icon' | 'card' | 'none'
    floatingDuration: 3000,   // 3000 | 5000 | 10000 | 0 (0 = 操作するまで残る)
    autoCopy: false,
    saveSubfolder: '',
};

export async function getSettings() {
    const res = await chrome.storage.local.get(SETTINGS_KEY);
    const raw = res[SETTINGS_KEY] || {};
    const merged = { ...DEFAULT_SETTINGS, ...raw };

    // 旧設定 (floatingNotification: boolean) からの互換移行
    if (raw.notificationMode === undefined && raw.floatingNotification === true) {
        merged.notificationMode = 'card';
    }

    return merged;
}

export async function saveSettings(partial) {
    const current = await getSettings();
    const next = { ...current, ...partial };
    await chrome.storage.local.set({ [SETTINGS_KEY]: next });
    return next;
}

function openDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('createdAt', 'createdAt', { unique: false });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export async function addScreenshot(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => {
            db.close();
            resolve(record);
        };
        tx.onerror = () => {
            db.close();
            reject(tx.error);
        };
    });
}

export async function getAllScreenshotsDesc() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
            db.close();
            const list = req.result || [];
            list.sort((a, b) => b.createdAt - a.createdAt);
            resolve(list);
        };
        req.onerror = () => {
            db.close();
            reject(req.error);
        };
    });
}

export async function getScreenshotById(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => {
            db.close();
            resolve(req.result || null);
        };
        req.onerror = () => {
            db.close();
            reject(req.error);
        };
    });
}

export async function deleteScreenshot(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => {
            db.close();
            resolve();
        };
        tx.onerror = () => {
            db.close();
            reject(tx.error);
        };
    });
}

export async function deleteScreenshots(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const id of ids) {
            store.delete(id);
        }
        tx.oncomplete = () => {
            db.close();
            resolve();
        };
        tx.onerror = () => {
            db.close();
            reject(tx.error);
        };
    });
}

export async function clearAllScreenshots() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => {
            db.close();
            resolve();
        };
        tx.onerror = () => {
            db.close();
            reject(tx.error);
        };
    });
}

export async function countScreenshots() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = () => {
            db.close();
            resolve(req.result || 0);
        };
        req.onerror = () => {
            db.close();
            reject(req.error);
        };
    });
}

export function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
    const total = Math.floor(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function sanitizeSegment(str) {
    return str
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
        .replace(/\s+/g, ' ')
        .trim();
}

function toSafeWindowsSegment(raw, maxLen, fallback = 'screenshot') {
    let safe = sanitizeSegment(raw || '').slice(0, maxLen).replace(/[. ]+$/, '');
    if (!safe || safe === '.' || safe === '..') {
        return fallback;
    }
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(safe)) {
        safe = `_${safe}`;
    }
    return safe;
}

function getFolderSegments(saveSubfolder = '') {
    return String(saveSubfolder || '')
        .replace(/\\/g, '/')
        .split('/')
        .map((seg) => sanitizeSegment(seg).replace(/[. ]+$/, ''))
        .filter((seg) => seg && seg !== '.' && seg !== '..');
}

function getBaseTitleAndTime(record, maxTitleLen = 80) {
    const safeTitle = toSafeWindowsSegment(record.title || 'screenshot', maxTitleLen, 'screenshot');

    const total = Math.max(0, Math.floor(record.currentTime || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const timeLabel =
        h > 0
            ? `${h}h${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`
            : `${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`;

    return { safeTitle, timeLabel };
}

export function buildFilename(record, saveSubfolder = '') {
    const { safeTitle, timeLabel } = getBaseTitleAndTime(record, 80);
    const baseName = `${safeTitle}_${timeLabel}.png`;
    const folderSegments = getFolderSegments(saveSubfolder);

    return folderSegments.length > 0 ? `${folderSegments.join('/')}/${baseName}` : baseName;
}

export function buildBatchFolderName(records = [], date = new Date()) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const mi = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    const timestamp = `${yyyy}${mm}${dd}_${hh}${mi}${ss}`;

    const titles = new Set(
        records
            .map((r) => sanitizeSegment(r?.title || ''))
            .filter((t) => t && t !== 'screenshot' && t !== '動画再生')
    );

    if (titles.size === 1) {
        const singleTitle = [...titles][0];
        const safeFolderTitle = toSafeWindowsSegment(singleTitle, 50, '');
        if (safeFolderTitle) {
            return `${safeFolderTitle}_${timestamp}`;
        }
    }

    return `Screenshots_${timestamp}`;
}

export function buildBatchFilename(record, saveSubfolder, batchFolderName, index, totalCount) {
    const { safeTitle, timeLabel } = getBaseTitleAndTime(record, 50);
    const padLen = Math.max(2, String(totalCount).length);
    const seq = String(index + 1).padStart(padLen, '0');
    const baseName = `${seq}_${safeTitle}_${timeLabel}.png`;

    const folderSegments = [...getFolderSegments(saveSubfolder), batchFolderName];
    return `${folderSegments.join('/')}/${baseName}`;
}