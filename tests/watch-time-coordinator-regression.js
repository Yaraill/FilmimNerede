const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { toTmdbApiUrl } = require('./helpers/tmdb-proxy-shim');

const ROOT_DIR = path.resolve(__dirname, '..');

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function createStorageTracker() {
    const data = new Map();
    const writes = [];
    return {
        data,
        writes,
        clearWrites() {
            writes.length = 0;
        },
        countWrites(key) {
            return writes.filter(entry => entry.key === key).length;
        },
        api: {
            getItem(key) {
                return data.has(key) ? data.get(key) : null;
            },
            setItem(key, value) {
                const str = String(value);
                data.set(key, str);
                writes.push({ key, value: str });
            },
            removeItem(key) {
                data.delete(key);
            }
        }
    };
}

function createHarness() {
    const dom = new JSDOM(`<!DOCTYPE html>
<html>
<body>
    <section id="profile" class="tab-content active-tab">
        <div id="profile-stats-container"></div>
        <div id="tv-tracker-grid"></div>
        <div id="watchlist-grid"></div>
        <div id="rated-grid"></div>
        <div id="favorite-actors-grid"></div>
        <div id="recently-viewed-grid"></div>
    </section>
</body>
</html>`, { url: 'http://localhost/' });

    const storage = createStorageTracker();

    const stats = {
        totalRequests: 0,
        activeRequests: 0,
        peakConcurrency: 0,
        abortedRequests: 0,
        requestKeys: [],
        reset() {
            this.totalRequests = 0;
            this.activeRequests = 0;
            this.peakConcurrency = 0;
            this.abortedRequests = 0;
            this.requestKeys = [];
        }
    };

    let fetchDelayMs = 40;
    const responseByKey = new Map();

    const mockFetch = (url, options = {}) => new Promise((resolve, reject) => {
        const parsed = new URL(toTmdbApiUrl(url));
        const match = parsed.pathname.match(/\/3\/(movie|tv)\/(\d+)$/);
        if (!match) {
            reject(new Error(`Unexpected URL: ${url}`));
            return;
        }

        const mediaType = match[1];
        const id = Number(match[2]);
        const key = `${mediaType}:${id}`;
        stats.totalRequests += 1;
        stats.requestKeys.push(key);
        stats.activeRequests += 1;
        stats.peakConcurrency = Math.max(stats.peakConcurrency, stats.activeRequests);

        let settled = false;
        const finish = fn => {
            if (settled) return;
            settled = true;
            stats.activeRequests = Math.max(0, stats.activeRequests - 1);
            fn();
        };

        const timer = setTimeout(() => {
            finish(() => {
                const payload = responseByKey.get(key) || (
                    mediaType === 'tv'
                        ? { episode_run_time: [50], number_of_episodes: 10 }
                        : { runtime: 100 }
                );
                resolve({
                    ok: true,
                    status: 200,
                    json: async () => payload
                });
            });
        }, fetchDelayMs);

        const signal = options.signal;
        if (signal) {
            const onAbort = () => {
                clearTimeout(timer);
                finish(() => {
                    stats.abortedRequests += 1;
                    const error = new Error('Aborted');
                    error.name = 'AbortError';
                    reject(error);
                });
            };
            if (signal.aborted) {
                onAbort();
            } else {
                signal.addEventListener('abort', onAbort, { once: true });
            }
        }
    });

    let activeRouteGeneration = 1;
    let activeRoutePage = 'profile';

    const context = {
        console,
        URL,
        URLSearchParams,
        AbortController,
        setTimeout,
        clearTimeout,
        Date,
        Math,
        Number,
        String,
        Object,
        Array,
        Set,
        Map,
        Promise,
        BASE_URL: 'https://api.themoviedb.org/3',
        IMAGE_BASE: 'https://image.tmdb.org/t/p/w500',
        document: dom.window.document,
        localStorage: storage.api,
        fetch: mockFetch,
        movieCache: {},
        genresCache: {},
        genreMap: { 18: 'Dram' },
        isRouteContextCurrent(routeContext, expectedPage) {
            if (!routeContext) return true;
            return !routeContext.signal?.aborted &&
                routeContext.generation === activeRouteGeneration &&
                activeRoutePage === expectedPage;
        }
    };
    context.window = context;

    vm.createContext(context);
    for (const file of ['security.js', 'shared-ui.js', 'profile.js']) {
        const fullPath = path.join(ROOT_DIR, 'js', 'runtime', file);
        vm.runInContext(fs.readFileSync(fullPath, 'utf8'), context, { filename: file });
    }

    return {
        context,
        document: dom.window.document,
        storage,
        stats,
        setFetchDelay(ms) { fetchDelayMs = ms; },
        setRouteState(page, generation) {
            activeRoutePage = page;
            activeRouteGeneration = generation;
        },
        responseByKey
    };
}

async function waitUntil(predicate, timeoutMs = 2000, stepMs = 15) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (predicate()) return;
        await sleep(stepMs);
    }
    throw new Error(`Condition not met within ${timeoutMs}ms`);
}

async function testRapidEpisodeToggles() {
    const { context, document, storage, stats, setFetchDelay, setRouteState } = createHarness();
    setFetchDelay(35);

    const ratedMovies = Array.from({ length: 9 }, (_, i) => ({
        id: 1001 + i,
        media_type: 'movie',
        title: `Uncached Movie ${i + 1}`
    }));
    storage.api.setItem('ratedMovies', JSON.stringify(ratedMovies));
    storage.api.setItem('movieRatings', JSON.stringify(
        Object.fromEntries(ratedMovies.map(m => [`movie:${m.id}`, 8]))
    ));

    const routeController = new AbortController();
    setRouteState('profile', 1);
    const routeContext = { generation: 1, signal: routeController.signal };

    context.loadProfile(routeContext);
    storage.clearWrites();

    // Replay 6 rapid TV episode toggles over 10 uncached items (9 uncached movies + 1 uncached tracked TV show).
    for (let ep = 1; ep <= 6; ep += 1) {
        context.toggleEpisodeWatched(2001, 1, ep, { name: 'Rapid Show' });
        const syncText = document.getElementById('profile-watch-time')?.textContent || '';
        assert.ok(syncText.startsWith('~'), `Expected immediate approximate stat update on toggle ${ep}, got "${syncText}"`);
    }

    await waitUntil(() => {
        const text = document.getElementById('profile-watch-time')?.textContent || '';
        return text !== '' && !text.startsWith('~');
    }, 3000);
    await sleep(60);

    // 9 movies * 100m + 6 episodes * 50m = 1200m = 20s
    assert.equal(document.getElementById('profile-watch-time').textContent, '20s');
    assert.ok(stats.totalRequests <= 10, `Expected <= 10 TMDB requests for 6 rapid toggles, got ${stats.totalRequests}`);
    assert.ok(stats.peakConcurrency <= 4, `Expected peak concurrency <= 4, got ${stats.peakConcurrency}`);
    assert.ok(storage.countWrites('ratedMovies') <= 1,
        `Expected <= 1 ratedMovies cache write per settled burst, got ${storage.countWrites('ratedMovies')}`);
    console.log(`[PASS] Rapid TV toggles: ${stats.totalRequests} requests, peak concurrency ${stats.peakConcurrency}, ${storage.countWrites('ratedMovies')} cache write`);
}

async function testLoadProfilePlusRapidRatings() {
    const { context, document, storage, stats, setFetchDelay, setRouteState } = createHarness();
    setFetchDelay(30);

    const initialMovies = Array.from({ length: 6 }, (_, i) => ({
        id: 3001 + i,
        media_type: 'movie',
        title: `Initial Movie ${i + 1}`
    }));
    storage.api.setItem('ratedMovies', JSON.stringify(initialMovies));
    storage.api.setItem('movieRatings', JSON.stringify(
        Object.fromEntries(initialMovies.map(m => [`movie:${m.id}`, 8]))
    ));

    const routeController = new AbortController();
    setRouteState('profile', 2);
    const routeContext = { generation: 2, signal: routeController.signal };

    context.loadProfile(routeContext);

    for (let i = 0; i < 5; i += 1) {
        const id = 3101 + i;
        context.movieCache[`movie:${id}`] = { id, media_type: 'movie', title: `New Rated ${i + 1}` };
        context.saveRating(id, 9, 'movie');
    }

    // Track only background cache writes after the rapid user rating writes settle.
    storage.clearWrites();

    await waitUntil(() => {
        const text = document.getElementById('profile-watch-time')?.textContent || '';
        return text !== '' && !text.startsWith('~');
    }, 3000);
    await sleep(60);

    // 11 movies * 100m = 1100m = 18s 20d
    assert.equal(document.getElementById('profile-watch-time').textContent, '18s 20d');
    assert.ok(stats.totalRequests <= 11, `Expected <= 11 TMDB requests for loadProfile + 5 ratings, got ${stats.totalRequests}`);
    assert.ok(stats.peakConcurrency <= 4, `Expected peak concurrency <= 4, got ${stats.peakConcurrency}`);
    assert.equal(storage.countWrites('ratedMovies'), 1,
        `Expected exactly 1 final ratedMovies cache write, got ${storage.countWrites('ratedMovies')}`);
    console.log(`[PASS] loadProfile + 5 rapid ratings: ${stats.totalRequests} requests, peak concurrency ${stats.peakConcurrency}, ${storage.countWrites('ratedMovies')} cache write`);
}

async function testRouteLeaveAbortsImmediately() {
    const { context, document, storage, stats, setFetchDelay, setRouteState } = createHarness();
    setFetchDelay(120);

    const ratedMovies = Array.from({ length: 10 }, (_, i) => ({
        id: 4001 + i,
        media_type: 'movie',
        title: `Route Leave Movie ${i + 1}`
    }));
    storage.api.setItem('ratedMovies', JSON.stringify(ratedMovies));

    const routeController = new AbortController();
    setRouteState('profile', 3);
    const routeContext = { generation: 3, signal: routeController.signal };
    context.loadProfile(routeContext);

    // Trigger an episode toggle so saveTvProgressMap binds to the active profile routeContext.
    context.toggleEpisodeWatched(4501, 1, 1, { name: 'Route Leave Show' });
    storage.clearWrites();

    // Wait until the first wave of concurrent fetches is actively in-flight.
    await waitUntil(() => stats.activeRequests > 0, 1000, 10);
    const requestsAtRouteLeave = stats.totalRequests;
    assert.ok(stats.activeRequests <= 4, `Active requests exceeded 4: ${stats.activeRequests}`);

    // Simulate navigating away from profile.
    setRouteState('home', 4);
    document.getElementById('profile').classList.remove('active-tab');
    routeController.abort();

    // Active fetches must abort immediately, and 0 new requests may spawn after route leave.
    assert.equal(stats.activeRequests, 0, `Expected 0 active requests right after abort, got ${stats.activeRequests}`);
    assert.ok(stats.abortedRequests >= 1, `Expected at least 1 aborted request, got ${stats.abortedRequests}`);

    const textAfterAbort = document.getElementById('profile-watch-time').textContent;
    await sleep(220);

    assert.equal(stats.totalRequests, requestsAtRouteLeave,
        `Expected 0 new requests after route leave, got ${stats.totalRequests - requestsAtRouteLeave}`);
    assert.equal(storage.countWrites('ratedMovies'), 0,
        `Expected 0 ratedMovies cache writes after abort, got ${storage.countWrites('ratedMovies')}`);
    assert.equal(document.getElementById('profile-watch-time').textContent, textAfterAbort,
        'Stale DOM update occurred after route leave');

    // Also verify aborting during debounce window spawns 0 requests.
    stats.reset();
    document.getElementById('profile').classList.add('active-tab');
    const secondRouteController = new AbortController();
    setRouteState('profile', 5);
    context.loadProfile({ generation: 5, signal: secondRouteController.signal });
    context.toggleEpisodeWatched(4501, 1, 2, { name: 'Route Leave Show' });
    setRouteState('platform', 6);
    document.getElementById('profile').classList.remove('active-tab');
    secondRouteController.abort();

    await sleep(220);
    assert.equal(stats.totalRequests, 0, `Expected 0 requests when leaving during debounce, got ${stats.totalRequests}`);
    console.log('[PASS] Route leave aborts in-flight and debounced watch-time refreshes immediately');
}

async function testInactiveProfileSkipsBackgroundFetch() {
    const { context, document, storage, stats, setFetchDelay, setRouteState } = createHarness();
    setFetchDelay(25);

    const ratedMovies = Array.from({ length: 5 }, (_, i) => ({
        id: 5001 + i,
        media_type: 'movie',
        title: `Inactive Profile Movie ${i + 1}`
    }));
    storage.api.setItem('ratedMovies', JSON.stringify(ratedMovies));

    // Profile is NOT active, though #profile-stats-container remains in the DOM.
    setRouteState('movie', 7);
    document.getElementById('profile').classList.remove('active-tab');

    const saved = context.toggleEpisodeWatched(5501, 1, 1, { name: 'Modal Show' });
    assert.equal(saved, true, 'Episode toggle should still persist locally on non-profile route');
    assert.deepEqual(Array.from(context.getTvShowProgress(5501)?.watched || []), ['S1E1']);

    await sleep(220);
    assert.equal(stats.totalRequests, 0,
        `Expected 0 background watch-time fetches when #profile lacks active-tab, got ${stats.totalRequests}`);
    console.log('[PASS] Inactive profile route skips background watch-time fetches');
}

async function testSharedInFlightAndAbortedEviction() {
    const { context, stats, setFetchDelay } = createHarness();
    setFetchDelay(60);

    // 1. Overlapping calls share the same in-flight TMDB detail promise.
    const c1 = new AbortController();
    const c2 = new AbortController();
    const [m1, m2] = await Promise.all([
        context.calculateExactWatchTime([{ id: 6001, media_type: 'movie' }], c1.signal),
        context.calculateExactWatchTime([{ id: 6001, media_type: 'movie' }], c2.signal)
    ]);
    assert.equal(m1, 100);
    assert.equal(m2, 100);
    assert.equal(stats.totalRequests, 1, `Expected 1 shared in-flight request, got ${stats.totalRequests}`);

    // 2. Aborted in-flight entry is evicted before reuse.
    stats.reset();
    const c3 = new AbortController();
    const abortedRun = context.calculateExactWatchTime([{ id: 6002, media_type: 'movie' }], c3.signal);
    await waitUntil(() => stats.activeRequests === 1, 500, 5);
    c3.abort();

    let abortError = null;
    try {
        await abortedRun;
    } catch (error) {
        abortError = error;
    }
    assert.equal(abortError?.name, 'AbortError', 'Aborted call must reject with AbortError');

    const c4 = new AbortController();
    const freshMinutes = await context.calculateExactWatchTime([{ id: 6002, media_type: 'movie' }], c4.signal);
    assert.equal(freshMinutes, 100);
    assert.equal(stats.totalRequests, 2, `Expected evicted aborted entry to trigger fresh fetch, got ${stats.totalRequests}`);
    console.log('[PASS] Shared in-flight detail deduplication and aborted-entry eviction verified');
}

async function run() {
    await testRapidEpisodeToggles();
    await testLoadProfilePlusRapidRatings();
    await testRouteLeaveAbortsImmediately();
    await testInactiveProfileSkipsBackgroundFetch();
    await testSharedInFlightAndAbortedEviction();
    console.log('[PASS] Watch-time coordinator regression tests passed');
}

run().catch(error => {
    console.error('[FAIL] Watch-time coordinator regression:', error);
    process.exit(1);
});
