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

function createLazyRuntimeStub(scriptKeys, fnName, { dedupeInFlight = false } = {}) {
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
    'renderMovie',
    'togglePiP'
].forEach(fnName => createLazyRuntimeStub('movie', fnName));

// Actor modal & common-actor tool entry points
[
    'openActorDetails',
    'renderActor',
    'handleActorAutocomplete',
    'findCommonMovies',
    'toggleActorFavorite',
    'showActorTooltip'
].forEach(fnName => createLazyRuntimeStub('actor', fnName));

// Profile, watchlist, rating & shared-list entry points
[
    'toggleWatchlist',
    'toggleRateMenu',
    'saveRating',
    'removeRating',
    'loadProfile',
    'loadSharedList',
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
    'openBuiltSharedList',
    'renderRecentlyViewed'
].forEach(fnName => createLazyRuntimeStub('profile', fnName));

// Misc: random recommender, advanced search drawer, games & IMAX map entry points
[
    'fetchRandomMovie',
    'executeDiscover',
    'startNewGame',
    'switchGameTab',
    'loadImaxMap'
].forEach(fnName => createLazyRuntimeStub('misc', fnName));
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

// Safe modal close / hover cleanup fallbacks (never fetch deferred scripts on close/mouseleave)
createSafeModalCloseFallback('details-modal', 'closeDetails');
createSafeModalCloseFallback('trailer-modal', 'closeTrailer');
createSafeModalCloseFallback('actor-modal', 'closeActor');
createSafeModalCloseFallback('random-modal', 'closeRandom');
createSafeModalCloseFallback('share-list-modal', 'closeShareListModal');
createSafeModalCloseFallback('external-import-modal', 'closeExternalImportModal');
createSafeModalCloseFallback('profile-sync-modal', 'closeProfileSyncModal');

if (typeof window.hideActorTooltip !== 'function') {
    const hideActorTooltipFallback = function () {};
    hideActorTooltipFallback.__lazyStub = true;
    window.hideActorTooltip = hideActorTooltipFallback;
}

// Fallback listener for external-import file input in case a file is selected before importer.js finishes loading
runWhenDomReady(() => {
    const fileInput = document.getElementById('external-import-file');
    if (fileInput && !fileInput.dataset.lazyImportGuardBound) {
        fileInput.dataset.lazyImportGuardBound = 'true';
        fileInput.addEventListener('change', async (event) => {
            if (isRuntimeScriptLoaded('importer')) return;
            try {
                await Promise.all([
                    loadRuntimeScript('profile'),
                    loadRuntimeScript('importer')
                ]);
                if (typeof window.handleExternalImportFileSelection === 'function') {
                    window.handleExternalImportFileSelection(event);
                }
            } catch (err) {
                console.error('İçe aktarma modülü yüklenemedi:', err);
            }
        });
    }
});
