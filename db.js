const DB_NAME = 'VideoCleanScreenshotDB';
const DB_VERSION = 1;
const STORE_NAME = 'screenshots';
const SETTINGS_KEY = 'vss_settings';

export const DEFAULT_SETTINGS = {
    floatingNotification: false,
    floatingDuration: 3000, // 3000 | 5000 | 10000 | 0 (0 = 操作するまで残る)
    autoCopy: false,
    saveSubfolder: '',
};

export async function getSettings() {
    const res = await chrome.storage.local.get(SETTINGS_KEY);
    return { ...DEFAULT_SETTINGS, ...(res[SETTINGS_KEY] || {}) };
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

export function buildFilename(record, saveSubfolder = '') {
    const rawTitle = sanitizeSegment(record.title || 'screenshot');
    const safeTitle = (rawTitle || 'screenshot').slice(0, 80).replace(/[. ]+$/, '') || 'screenshot';

    const total = Math.max(0, Math.floor(record.currentTime || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const timeLabel =
        h > 0
            ? `${h}h${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`
            : `${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`;

    const baseName = `${safeTitle}_${timeLabel}.png`;

    const folderSegments = String(saveSubfolder || '')
        .replace(/\\/g, '/')
        .split('/')
        .map((seg) => sanitizeSegment(seg))
        .filter((seg) => seg && seg !== '.' && seg !== '..');

    return folderSegments.length > 0 ? `${folderSegments.join('/')}/${baseName}` : baseName;
}