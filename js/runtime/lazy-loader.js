const LAZY_RUNTIME_SCRIPTS = {
    movie: '/js/runtime/movie.js?v=22',
    actor: '/js/runtime/actor.js?v=15',
    profile: '/js/runtime/profile.js?v=30',
    importer: '/js/runtime/importer.js?v=7',
    misc: '/js/runtime/misc.js?v=17'
};

window.LAZY_RUNTIME_SCRIPTS = LAZY_RUNTIME_SCRIPTS;

const lazyRuntimeScriptPromises = new Map();
const lazyRuntimeLoadedScripts = new Set();

function isRuntimeScriptLoaded(scriptKey) {
    return lazyRuntimeLoadedScripts.has(scriptKey);
}

function loadRuntimeScript(scriptKey) {
    const src = LAZY_RUNTIME_SCRIPTS[scriptKey];
    if (!src) {
        return Promise.reject(new Error(`Bilinmeyen ertelenmiş script: ${scriptKey}`));
    }
    if (lazyRuntimeLoadedScripts.has(scriptKey)) {
        return Promise.resolve();
    }
    if (lazyRuntimeScriptPromises.has(scriptKey)) {
        return lazyRuntimeScriptPromises.get(scriptKey);
    }

    const promise = new Promise((resolve, reject) => {
        if (typeof document === 'undefined' || !document.head) {
            lazyRuntimeScriptPromises.delete(scriptKey);
            reject(new Error(`Document hazır değil: ${scriptKey}`));
            return;
        }

        const existing = document.querySelector(`script[data-lazy-runtime="${scriptKey}"]`);
        if (existing && existing.dataset.loaded === 'true') {
            lazyRuntimeLoadedScripts.add(scriptKey);
            resolve();
            return;
        }

        const script = document.createElement('script');
        script.src = src;
        script.async = false;
        script.dataset.lazyRuntime = scriptKey;
        script.onload = () => {
            script.dataset.loaded = 'true';
            lazyRuntimeLoadedScripts.add(scriptKey);
            resolve();
        };
        script.onerror = () => {
            script.remove();
            lazyRuntimeScriptPromises.delete(scriptKey);
            reject(new Error(`Script yüklenemedi: ${src}`));
        };
        document.head.appendChild(script);
    });

    lazyRuntimeScriptPromises.set(scriptKey, promise);
    return promise;
}

function runWhenDomReady(fn) {
    if (typeof fn !== 'function') return;
    if (typeof document === 'undefined') return;
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
        fn();
    }
}

function clearRuntimeLoadError() {
    document.getElementById('runtime-load-error')?.remove();
}

function showRuntimeLoadError(message, routeContext, page, id = null) {
    if (routeContext && !isRouteContextCurrent(routeContext, page, id)) return;
    clearRuntimeLoadError();
    const error = document.createElement('div');
    error.id = 'runtime-load-error';
    error.className = 'loading status-text-danger';
    error.setAttribute('role', 'alert');
    error.textContent = `${message} Lütfen bağlantınızı kontrol edip sayfayı yenileyin.`;
    document.getElementById('main-content')?.prepend(error);
}

function createLazyRuntimeStub(scriptKeys, fnName, { dedupeInFlight = false, silent = false } = {}) {
    const keys = Array.isArray(scriptKeys) ? scriptKeys : [scriptKeys];
    let pendingCall = null;
    const stub = async function (...args) {
        if (dedupeInFlight && pendingCall) {
            return pendingCall;
        }
        const run = (async () => {
            try {
                await Promise.all(keys.map(key => loadRuntimeScript(key)));
            } catch (err) {
                console.error(`Ertelenmiş modül yüklenemedi (${fnName}):`, err);
                if (!silent) alert('Bağlantı hatası nedeniyle işlem yapılamadı. Lütfen tekrar deneyin.');
                return;
            }
            const impl = window[fnName];
            if (typeof impl === 'function' && impl !== stub) {
                return impl.apply(this, args);
            }
        })();
        if (dedupeInFlight) {
            pendingCall = run.finally(() => {
                pendingCall = null;
            });
            return pendingCall;
        }
        return run;
    };
    stub.__lazyStub = true;
    stub.__lazyScripts = keys;
    if (typeof window[fnName] !== 'function') {
        window[fnName] = stub;
    }
}

// Hover/focus çağrıları: script yüklenirken iptal edilirse gerçek fonksiyon hiç çağrılmaz
function createCancellableLazyStub(scriptKey, startName, cancelName) {
    let pendingArgs = null;
    const start = function (...args) {
        pendingArgs = args;
        loadRuntimeScript(scriptKey).then(() => {
            if (pendingArgs !== args) return;
            pendingArgs = null;
            const impl = window[startName];
            if (typeof impl === 'function' && impl !== start) impl(...args);
        }).catch(err => {
            console.error(`Ertelenmiş modül yüklenemedi (${startName}):`, err);
        });
    };
    const cancel = function () {
        pendingArgs = null;
    };
    start.__lazyStub = true;
    cancel.__lazyStub = true;
    if (typeof window[startName] !== 'function') window[startName] = start;
    if (typeof window[cancelName] !== 'function') window[cancelName] = cancel;
}

function createSafeModalCloseFallback(modalId, fnName) {
    const fallback = function (event, force = false) {
        const modal = typeof document !== 'undefined' ? document.getElementById(modalId) : null;
        if (!modal) return;
        const isBackdropClick = Boolean(event && event.target === modal);
        if (force || isBackdropClick) {
            if (window.ModalManager && window.ModalManager.isModalOpen(modal)) {
                window.ModalManager.closeModal(modal);
            } else {
                modal.classList.remove('active');
                modal.setAttribute('aria-hidden', 'true');
                modal.inert = true;
            }
        }
    };
    fallback.__lazyStub = true;
    if (typeof window[fnName] !== 'function') {
        window[fnName] = fallback;
    }
}

// Movie modal & details entry points
[
    'openDetails',
    'openTrailer',
    'togglePiP'
].forEach(fnName => createLazyRuntimeStub('movie', fnName));
createLazyRuntimeStub('movie', 'renderMovie', { silent: true });
createCancellableLazyStub('movie', 'scheduleMediaDetailPrefetch', 'cancelMediaDetailPrefetch');

// Actor modal & common-actor tool entry points
[
    'openActorDetails',
    'findCommonMovies',
    'toggleActorFavorite'
].forEach(fnName => createLazyRuntimeStub('actor', fnName));
createLazyRuntimeStub('actor', 'renderActor', { silent: true });
createLazyRuntimeStub('actor', 'handleActorAutocomplete', { silent: true });
createCancellableLazyStub('actor', 'showActorTooltip', 'hideActorTooltip');

// Profile, watchlist, rating & shared-list entry points
[
    'toggleWatchlist',
    'toggleRateMenu',
    'saveRating',
    'removeRating',
    'openProfileSyncModal',
    'switchProfileTab',
    'pickRandomFromWatchlist',
    'saveCurrentSharedListToProfile',
    'addSharedListToWatchlist',
    'pickRandomFromSharedList',
    'copyCurrentSharedListLink',
    'openShareListBuilderFromCurrent',
    'shareWatchlistQuick',
    'openShareListBuilder',
    'clearShareListDraft',
    'saveBuiltSharedList',
    'copyBuiltSharedListLink',
    'openBuiltSharedList'
].forEach(fnName => createLazyRuntimeStub('profile', fnName));
['loadProfile', 'loadSharedList', 'renderRecentlyViewed']
    .forEach(fnName => createLazyRuntimeStub('profile', fnName, { silent: true }));

// Misc: random recommender, advanced search drawer, games & IMAX map entry points
[
    'fetchRandomMovie',
    'executeDiscover',
    'switchGameTab'
].forEach(fnName => createLazyRuntimeStub('misc', fnName));
createLazyRuntimeStub('misc', 'loadImaxMap', { silent: true });
createLazyRuntimeStub('misc', 'startNewGame', { dedupeInFlight: true });
createLazyRuntimeStub('misc', 'toggleAdvancedSearch', { dedupeInFlight: true });
createLazyRuntimeStub('misc', 'surpriseMe', { dedupeInFlight: true });

// External importer entry point (depends on profile helpers)
if (typeof window.openExternalImportModal !== 'function') {
    const openExternalImportModalStub = async function (...args) {
        try {
            await Promise.all([
                loadRuntimeScript('profile'),
                loadRuntimeScript('importer')
            ]);
        } catch (err) {
            console.error('İçe aktarma modülü yüklenemedi:', err);
            return;
        }
        const impl = window.openExternalImportModal;
        if (typeof impl === 'function' && impl !== openExternalImportModalStub) {
            return impl.apply(this, args);
        }
        const fileInput = document.getElementById('external-import-file');
        if (fileInput) {
            fileInput.value = '';
            fileInput.click();
        }
    };
    openExternalImportModalStub.__lazyStub = true;
    window.openExternalImportModal = openExternalImportModalStub;
}

// Safe modal close fallbacks (never fetch deferred scripts on close)
createSafeModalCloseFallback('details-modal', 'closeDetails');
createSafeModalCloseFallback('trailer-modal', 'closeTrailer');
createSafeModalCloseFallback('actor-modal', 'closeActor');
createSafeModalCloseFallback('random-modal', 'closeRandom');
createSafeModalCloseFallback('share-list-modal', 'closeShareListModal');
createSafeModalCloseFallback('external-import-modal', 'closeExternalImportModal');
createSafeModalCloseFallback('profile-sync-modal', 'closeProfileSyncModal');

// Fallback listener for external-import file input in case a file is selected before importer.js finishes loading
runWhenDomReady(() => {
    const fileInput = document.getElementById('external-import-file');
    if (fileInput && !fileInput.dataset.lazyImportGuardBound) {
        fileInput.dataset.lazyImportGuardBound = 'true';
        fileInput.addEventListener('change', async () => {
            if (isRuntimeScriptLoaded('importer')) return;
            try {
                await Promise.all([
                    loadRuntimeScript('profile'),
                    loadRuntimeScript('importer')
                ]);
                if (typeof window.handleExternalImportFileSelection === 'function') {
                    // event.currentTarget bekleme sonrası null olduğundan girdi açıkça verilir
                    window.handleExternalImportFileSelection({ currentTarget: fileInput });
                }
            } catch (err) {
                console.error('İçe aktarma modülü yüklenemedi:', err);
            }
        });
    }
});
