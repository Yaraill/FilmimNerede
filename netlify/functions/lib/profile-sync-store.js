const { randomInt } = require('node:crypto');

const PROFILE_SYNC_STORE_NAME = 'filmimnerede-profile-sync';
const PROFILE_SYNC_TTL_MS = 10 * 60 * 1000;
const PROFILE_SYNC_MAX_BODY_BYTES = 1_500_000;
const PROFILE_SYNC_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const PROFILE_SYNC_CODE_LENGTH = 6;
const PROFILE_SYNC_CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
const PROFILE_SYNC_MAX_LIST_LENGTH = 5000;
const PROFILE_SYNC_CLEANUP_SCAN_LIMIT = 50;
const PROFILE_SYNC_CLEANUP_DELETE_LIMIT = 20;
const PROFILE_SYNC_CLEANUP_TIME_BUDGET_MS = 1000;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const BACKUP_TOP_LEVEL_KEYS = new Set(['app', 'version', 'exportedAt', 'data']);
const BACKUP_ARRAY_KEYS = [
    'watchlist',
    'ratedMovies',
    'favoriteActors',
    'recentlyViewed',
    'userSubscribedProviders',
    'savedSharedLists'
];
const BACKUP_MAP_KEYS = ['movieRatings', 'tvEpisodeProgress'];
const BACKUP_DATA_KEYS = new Set([...BACKUP_ARRAY_KEYS, ...BACKUP_MAP_KEYS]);

let testStore = null;

function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function isValidIsoDateString(value) {
    return typeof value === 'string' &&
        ISO_DATE_PATTERN.test(value) &&
        !Number.isNaN(Date.parse(value));
}

function normalizeSyncCode(raw) {
    if (typeof raw !== 'string') return null;
    const code = raw.trim().toUpperCase().replace(/[\s-]+/g, '');
    return PROFILE_SYNC_CODE_PATTERN.test(code) ? code : null;
}

function formatSyncCode(code) {
    const normalized = normalizeSyncCode(code);
    return normalized ? `${normalized.slice(0, 3)}-${normalized.slice(3)}` : '';
}

function generateSyncCode() {
    let code = '';
    for (let index = 0; index < PROFILE_SYNC_CODE_LENGTH; index += 1) {
        code += PROFILE_SYNC_ALPHABET[randomInt(0, PROFILE_SYNC_ALPHABET.length)];
    }
    return code;
}

function validateProfileSyncBackup(rawBackup) {
    if (!isPlainObject(rawBackup)) {
        return { ok: false, statusCode: 400, error: 'Geçersiz profil yedeği.' };
    }
    for (const key of Object.keys(rawBackup)) {
        if (!BACKUP_TOP_LEVEL_KEYS.has(key)) {
            return { ok: false, statusCode: 400, error: 'Desteklenmeyen profil yedeği.' };
        }
    }
    if (rawBackup.app !== 'FilmimNerede' || ![1, 2].includes(rawBackup.version) ||
        !isPlainObject(rawBackup.data)) {
        return { ok: false, statusCode: 400, error: 'Desteklenmeyen profil yedeği.' };
    }
    if (Object.hasOwn(rawBackup, 'exportedAt') && !isValidIsoDateString(rawBackup.exportedAt)) {
        return { ok: false, statusCode: 400, error: 'Geçersiz profil yedeği.' };
    }
    for (const key of Object.keys(rawBackup.data)) {
        if (!BACKUP_DATA_KEYS.has(key)) {
            return { ok: false, statusCode: 400, error: 'Desteklenmeyen profil yedeği.' };
        }
    }

    const cleanData = {};
    for (const key of BACKUP_ARRAY_KEYS) {
        if (Object.hasOwn(rawBackup.data, key)) {
            if (!Array.isArray(rawBackup.data[key]) || rawBackup.data[key].length > PROFILE_SYNC_MAX_LIST_LENGTH) {
                return { ok: false, statusCode: 400, error: `Profil yedeğindeki ${key} verisi geçersiz.` };
            }
            cleanData[key] = rawBackup.data[key];
        }
    }
    for (const key of BACKUP_MAP_KEYS) {
        if (Object.hasOwn(rawBackup.data, key)) {
            if (!isPlainObject(rawBackup.data[key]) ||
                Object.keys(rawBackup.data[key]).length > PROFILE_SYNC_MAX_LIST_LENGTH) {
                return { ok: false, statusCode: 400, error: `Profil yedeğindeki ${key} verisi geçersiz.` };
            }
            cleanData[key] = rawBackup.data[key];
        }
    }

    const cleanBackup = {
        app: rawBackup.app,
        version: rawBackup.version
    };
    if (Object.hasOwn(rawBackup, 'exportedAt')) {
        cleanBackup.exportedAt = rawBackup.exportedAt;
    }
    cleanBackup.data = cleanData;
    return { ok: true, backup: cleanBackup };
}

function createMemoryProfileSyncStore() {
    const entries = new Map();
    return {
        async get(code) {
            return entries.has(code) ? structuredClone(entries.get(code).record) : null;
        },
        async getMetadata(code) {
            if (!entries.has(code)) return null;
            return { metadata: structuredClone(entries.get(code).metadata ?? {}) };
        },
        async setIfAbsent(code, record, metadata) {
            if (entries.has(code)) return { modified: false };
            entries.set(code, {
                record: structuredClone(record),
                metadata: metadata ? structuredClone(metadata) : {}
            });
            return { modified: true };
        },
        async list(options = {}) {
            const prefix = typeof options?.prefix === 'string' ? options.prefix : '';
            const blobs = [];
            for (const key of entries.keys()) {
                if (!prefix || key.startsWith(prefix)) {
                    blobs.push({ key });
                }
            }
            return { blobs };
        },
        async delete(code) {
            entries.delete(code);
        }
    };
}

function createNetlifyProfileSyncStore(event) {
    const blobs = require('@netlify/blobs');
    if (typeof blobs.connectLambda === 'function' && event?.blobs) {
        blobs.connectLambda(event);
    }
    const store = blobs.getStore(PROFILE_SYNC_STORE_NAME);
    return {
        get: code => store.get(code, { type: 'json' }),
        getMetadata: typeof store.getMetadata === 'function' ? code => store.getMetadata(code) : undefined,
        setIfAbsent: (code, record, metadata) => store.setJSON(
            code,
            record,
            metadata ? { onlyIfNew: true, metadata } : { onlyIfNew: true }
        ),
        list: typeof store.list === 'function' ? options => store.list(options) : undefined,
        delete: code => store.delete(code)
    };
}

function _setStoreForTests(customStore) {
    testStore = customStore;
}

function getProfileSyncStore(event) {
    return testStore ?? createNetlifyProfileSyncStore(event);
}

function resolveRecordExpiry(key, record) {
    if (!record || typeof record !== 'object') return null;
    if (typeof record.expiresAt === 'number') return record.expiresAt;
    if (key.startsWith('redeemed:') && typeof record.redeemedAt === 'number') {
        return record.redeemedAt + PROFILE_SYNC_TTL_MS;
    }
    return null;
}

async function cleanupExpiredSyncRecords(store, nowFn = Date.now, options = {}) {
    if (!store || typeof store.list !== 'function' || typeof store.delete !== 'function') {
        return { scanned: 0, deleted: 0 };
    }
    const maxScan = Number.isInteger(options.maxScan) && options.maxScan > 0
        ? options.maxScan
        : PROFILE_SYNC_CLEANUP_SCAN_LIMIT;
    const maxDelete = Number.isInteger(options.maxDelete) && options.maxDelete > 0
        ? options.maxDelete
        : PROFILE_SYNC_CLEANUP_DELETE_LIMIT;
    const timeBudgetMs = Number.isInteger(options.timeBudgetMs) && options.timeBudgetMs > 0
        ? options.timeBudgetMs
        : PROFILE_SYNC_CLEANUP_TIME_BUDGET_MS;
    const excludeKey = typeof options.excludeKey === 'string' ? options.excludeKey : null;

    let scanned = 0;
    let deleted = 0;
    // Real elapsed time; nowFn is the record clock and must not drive the budget.
    const deadline = performance.now() + timeBudgetMs;
    let timedOut = false;
    const isOverBudget = () => timedOut || performance.now() >= deadline;

    const sweep = async () => {
        const listed = await store.list();
        const blobs = Array.isArray(listed?.blobs) ? listed.blobs : [];
        const now = nowFn();

        for (const entry of blobs) {
            if (scanned >= maxScan || deleted >= maxDelete || isOverBudget()) break;
            const key = entry?.key;
            if (typeof key !== 'string' || !key || key === excludeKey) continue;
            scanned += 1;

            try {
                let expiresAt = null;
                if (typeof store.getMetadata === 'function') {
                    const metaResult = await store.getMetadata(key);
                    if (typeof metaResult?.metadata?.expiresAt === 'number') {
                        expiresAt = metaResult.metadata.expiresAt;
                    }
                }
                if (isOverBudget()) break;
                if (expiresAt === null && typeof store.get === 'function') {
                    const record = await store.get(key);
                    expiresAt = resolveRecordExpiry(key, record);
                }
                if (isOverBudget()) break;
                if (typeof expiresAt === 'number' && expiresAt <= now) {
                    await store.delete(key);
                    deleted += 1;
                }
            } catch {
                // Non-fatal per-key cleanup error; continue sweeping other keys.
            }
        }
    };

    let timer;
    const budget = new Promise(resolve => {
        timer = setTimeout(() => {
            timedOut = true;
            resolve();
        }, timeBudgetMs);
    });
    // Non-fatal cleanup errors, early or late, never break legitimate sync operations.
    await Promise.race([sweep().catch(() => {}), budget]);
    clearTimeout(timer);
    return { scanned, deleted };
}

async function saveOneTimeSyncRecord(store, backup, nowFn = Date.now) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = generateSyncCode();
        const createdAt = nowFn();
        const expiresAt = createdAt + PROFILE_SYNC_TTL_MS;
        const result = await store.setIfAbsent(code, {
            v: 1,
            createdAt,
            expiresAt,
            backup
        }, { expiresAt });
        if (result?.modified) {
            await cleanupExpiredSyncRecords(store, nowFn, { excludeKey: code });
            return {
                code,
                formattedCode: formatSyncCode(code),
                createdAt,
                expiresAt,
                ttlSeconds: Math.floor(PROFILE_SYNC_TTL_MS / 1000)
            };
        }
    }
    throw new Error('No profile sync code was available.');
}

async function redeemOneTimeSyncRecord(store, rawCode, nowFn = Date.now) {
    const code = normalizeSyncCode(rawCode);
    if (!code) {
        return { ok: false, statusCode: 400, error: 'Geçersiz aktarım kodu biçimi.' };
    }

    const record = await store.get(code);
    if (!record || typeof record !== 'object') {
        return { ok: false, statusCode: 404, error: 'Kod geçersiz, kullanılmış veya süresi dolmuş.' };
    }

    const now = nowFn();
    const tombstoneExpiresAt = Math.max(
        typeof record.expiresAt === 'number' ? record.expiresAt : 0,
        now + PROFILE_SYNC_TTL_MS
    );
    const claim = await store.setIfAbsent(
        `redeemed:${code}`,
        { redeemedAt: now, expiresAt: tombstoneExpiresAt },
        { expiresAt: tombstoneExpiresAt }
    );
    if (!claim?.modified) {
        return { ok: false, statusCode: 404, error: 'Kod geçersiz, kullanılmış veya süresi dolmuş.' };
    }
    await store.delete(code);
    if (record.v !== 1 || typeof record.expiresAt !== 'number' ||
        record.expiresAt <= now || !record.backup) {
        return { ok: false, statusCode: 404, error: 'Kod geçersiz, kullanılmış veya süresi dolmuş.' };
    }

    const validation = validateProfileSyncBackup(record.backup);
    if (!validation.ok) {
        return { ok: false, statusCode: 404, error: 'Kod geçersiz, kullanılmış veya süresi dolmuş.' };
    }
    return { ok: true, backup: validation.backup };
}

module.exports = {
    PROFILE_SYNC_STORE_NAME,
    PROFILE_SYNC_TTL_MS,
    PROFILE_SYNC_MAX_BODY_BYTES,
    PROFILE_SYNC_ALPHABET,
    PROFILE_SYNC_CODE_LENGTH,
    PROFILE_SYNC_CODE_PATTERN,
    PROFILE_SYNC_MAX_LIST_LENGTH,
    PROFILE_SYNC_CLEANUP_SCAN_LIMIT,
    PROFILE_SYNC_CLEANUP_DELETE_LIMIT,
    PROFILE_SYNC_CLEANUP_TIME_BUDGET_MS,
    normalizeSyncCode,
    formatSyncCode,
    generateSyncCode,
    validateProfileSyncBackup,
    createMemoryProfileSyncStore,
    createNetlifyProfileSyncStore,
    getProfileSyncStore,
    cleanupExpiredSyncRecords,
    saveOneTimeSyncRecord,
    redeemOneTimeSyncRecord,
    _setStoreForTests
};
