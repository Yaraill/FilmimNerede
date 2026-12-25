const http = require('http');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const { toTmdbApiUrl } = require('./helpers/tmdb-proxy-shim');

const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

function buildSearchMovies(startId, count = 20, mediaType = 'movie') {
    const items = [];
    for (let i = 0; i < count; i++) {
        const id = startId + i;
        items.push({
            id,
            media_type: mediaType,
            title: `Search Test Film ${id}`,
            poster_path: `/poster-${id}.jpg`,
            popularity: 1000 - i,
            vote_average: 7.4,
            vote_count: 500 + i,
            release_date: '2024-05-10',
            genre_ids: [18, 28]
        });
    }
    return items;
}

async function runTest() {
    let server;
    let browser;

    const warmProviderMovies = buildSearchMovies(71001, 20);
    const coldProviderMovies = buildSearchMovies(72001, 20);
    const runtimeMovies = buildSearchMovies(73001, 20);
    const toggleMovies = buildSearchMovies(74001, 20);
    const routeAbortMovies = buildSearchMovies(75001, 20);
    const retry429RuntimeMovies = buildSearchMovies(76001, 4);

    let providerRequests = 0;
    let providerActive = 0;
    let providerMaxActive = 0;
    let providerDelayMs = 0;
    let injectProvider429Id = null;
    let provider429Injected = false;
    const activeProviderRequestCleanups = new WeakMap();

    let movieDetailRequests = 0;
    let movieDetailActive = 0;
    let movieDetailMaxActive = 0;
    let movieDetailDelayMs = 0;
    let injectRuntime429Id = null;
    let runtime429Injected = false;
    const movieDetailRequestCounts = new Map();

    const resetCounters = () => {
        providerRequests = 0;
        providerActive = 0;
        providerMaxActive = 0;
        movieDetailRequests = 0;
        movieDetailActive = 0;
        movieDetailMaxActive = 0;
        movieDetailRequestCounts.clear();
    };

    try {
        server = http.createServer((req, res) => {
            const urlPath = req.url.split('?')[0].split('#')[0];
            const isSpaRoute =
                urlPath === '/' ||
                urlPath === '/nerede-izlerim' ||
                urlPath.startsWith('/arama');
            const filePath = path.join(ROOT_DIR, isSpaRoute ? 'index.html' : urlPath);

            if (!filePath.startsWith(ROOT_DIR)) {
                res.writeHead(403);
                res.end('Forbidden');
                return;
            }

            fs.readFile(filePath, (error, content) => {
                if (error) {
                    res.writeHead(404);
                    res.end('Not found');
                    return;
                }
                const ext = path.extname(filePath).toLowerCase();
                res.writeHead(200, {
                    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
                });
                res.end(content);
            });
        });

        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const port = server.address().port;
        const localOrigin = `http://127.0.0.1:${port}`;

        browser = await puppeteer.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });

        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 900 });

        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(String(err)));

        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);

        page.on('requestfailed', request => {
            const cleanup = activeProviderRequestCleanups.get(request);
            if (typeof cleanup === 'function') {
                cleanup();
            }
        });

        page.on('request', request => {
            const rawUrl = request.url();
            const url = toTmdbApiUrl(rawUrl);

            const respondJson = (body, status = 200, headers = {}) => {
                request.respond({
                    status,
                    contentType: 'application/json',
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        ...headers
                    },
                    body: JSON.stringify(body)
                }).catch(() => {});
            };

            if (rawUrl.includes('cdnjs.cloudflare.com') || rawUrl.includes('image.tmdb.org')) {
                request.respond({ status: 200, contentType: 'text/plain', body: '' }).catch(() => {});
                return;
            }

            if (url.includes('api.themoviedb.org/3/genre/')) {
                respondJson({ genres: [{ id: 18, name: 'Dram' }, { id: 28, name: 'Aksiyon' }] });
                return;
            }

            if (url.includes('api.themoviedb.org/3/search/multi')) {
                const parsed = new URL(url);
                const query = parsed.searchParams.get('query') || '';
                const pageNum = Number(parsed.searchParams.get('page') || 1);

                let results = [];
                if (pageNum === 1) {
                    if (query === 'warm-provider-query') results = warmProviderMovies;
                    else if (query === 'cold-provider-query') results = coldProviderMovies;
                    else if (query === 'runtime-query') results = runtimeMovies;
                    else if (query === 'toggle-query') results = toggleMovies;
                    else if (query === 'route-abort-query') results = routeAbortMovies;
                    else if (query === 'retry-runtime-query') results = retry429RuntimeMovies;
                }

                respondJson({ page: pageNum, total_pages: 1, results });
                return;
            }

            const providerMatch = url.match(/api\.themoviedb\.org\/3\/(movie|tv)\/(\d+)\/watch\/providers/);
            if (providerMatch) {
                const movieId = Number(providerMatch[2]);
                providerRequests += 1;
                providerActive += 1;
                if (providerActive > providerMaxActive) providerMaxActive = providerActive;

                let settled = false;
                let timer = null;
                const markDone = () => {
                    if (settled) return false;
                    settled = true;
                    if (timer !== null) {
                        clearTimeout(timer);
                        timer = null;
                    }
                    activeProviderRequestCleanups.delete(request);
                    providerActive = Math.max(0, providerActive - 1);
                    return true;
                };
                activeProviderRequestCleanups.set(request, markDone);

                const finish = () => {
                    if (!markDone()) return;
                    if (injectProvider429Id === movieId && !provider429Injected) {
                        provider429Injected = true;
                        respondJson(
                            { status_message: 'Too many requests' },
                            429,
                            { 'Retry-After': '1' }
                        );
                        return;
                    }

                    const isEven = movieId % 2 === 0;
                    const providerEntry = isEven
                        ? { provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.png' }
                        : { provider_id: 119, provider_name: 'Amazon Prime Video', logo_path: '/prime.png' };

                    respondJson({
                        id: movieId,
                        results: {
                            TR: { flatrate: [providerEntry] },
                            US: { flatrate: [{ provider_id: 999, provider_name: 'US-Only', logo_path: '/us.png' }] }
                        }
                    });
                };

                if (providerDelayMs > 0) {
                    timer = setTimeout(finish, providerDelayMs);
                } else {
                    finish();
                }
                return;
            }

            const detailMatch = url.match(/api\.themoviedb\.org\/3\/movie\/(\d+)(?:\?|$)/);
            if (detailMatch && !url.includes('/watch/providers')) {
                const movieId = Number(detailMatch[1]);
                movieDetailRequests += 1;
                movieDetailActive += 1;
                if (movieDetailActive > movieDetailMaxActive) movieDetailMaxActive = movieDetailActive;
                movieDetailRequestCounts.set(movieId, (movieDetailRequestCounts.get(movieId) || 0) + 1);

                const finish = () => {
                    movieDetailActive = Math.max(0, movieDetailActive - 1);
                    if (injectRuntime429Id === movieId && !runtime429Injected) {
                        runtime429Injected = true;
                        respondJson(
                            { status_message: 'Too many requests' },
                            429,
                            { 'Retry-After': '1' }
                        );
                        return;
                    }

                    // Even IDs -> 100 min (bucket '120': >90 && <=105), Odd IDs -> 125 min (bucket '150': >105 && <=135)
                    const runtime = movieId % 2 === 0 ? 100 : 125;
                    respondJson({
                        id: movieId,
                        title: `Search Test Film ${movieId}`,
                        runtime
                    });
                };

                if (movieDetailDelayMs > 0) {
                    setTimeout(finish, movieDetailDelayMs);
                } else {
                    finish();
                }
                return;
            }

            if (url.includes('api.themoviedb.org/3/')) {
                respondJson({ page: 1, total_pages: 1, results: [] });
                return;
            }

            request.continue().catch(() => {});
        });

        // --- TEST 1: Warm localStorage provider cache reuse (0 network requests) ---
        await page.goto(`${localOrigin}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => typeof window.searchMovie === 'function', { timeout: 10000 });

        await page.evaluate(ids => {
            const now = Date.now();
            const entries = ids.map(id => [
                `movie:${id}`,
                now,
                {
                    flatrate: [
                        id % 2 === 0
                            ? { provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.png' }
                            : { provider_id: 119, provider_name: 'Amazon Prime Video', logo_path: '/prime.png' }
                    ]
                }
            ]);
            localStorage.setItem('filmimnerede_provider_cache_v1', JSON.stringify({ v: 1, entries }));
        }, warmProviderMovies.map(m => m.id));

        // Reload so providerDataCache in memory is empty and must hydrate from localStorage
        await page.goto(`${localOrigin}/nerede-izlerim?q=warm-provider-query&provider=8`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 10,
            { timeout: 10000 }
        );

        assert(
            providerRequests === 0,
            `Expected 0 /watch/providers requests with 20 warm localStorage entries, got ${providerRequests}`
        );

        // --- TEST 2: Uncached provider lookup capped at 6 concurrent, compacted TR cache, 429 Retry-After ---
        resetCounters();
        providerDelayMs = 35;
        injectProvider429Id = coldProviderMovies[1].id; // even ID (72002) -> Netflix (8)
        provider429Injected = false;

        await page.evaluate(() => {
            localStorage.removeItem('filmimnerede_provider_cache_v1');
            if (typeof providerDataCache !== 'undefined') providerDataCache.clear();
            if (typeof providerDataCacheTimestamps !== 'undefined') providerDataCacheTimestamps.clear();
            const input = document.getElementById('searchInput');
            input.value = 'cold-provider-query';
            document.getElementById('providerFilter').value = '8';
            currentProvider = 8;
        });

        await page.evaluate(() => {
            return searchMovie(true, true);
        });

        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 10,
            { timeout: 10000 }
        );

        assert(provider429Injected, 'Expected 429 to be injected for provider retry test');
        assert(
            providerMaxActive <= 6,
            `Expected provider concurrency <= 6, got ${providerMaxActive}`
        );

        const providerCacheAudit = await page.evaluate(sampleId => {
            const key = `movie:${sampleId}`;
            const entry = providerDataCache.get(key);
            const ts = providerDataCacheTimestamps.get(key);
            return {
                hasEntry: Boolean(entry),
                hasTr: Boolean(entry?.results?.TR),
                hasUs: Boolean(entry?.results?.US),
                hasTimestamp: typeof ts === 'number' && ts > 0
            };
        }, coldProviderMovies[1].id);

        assert(providerCacheAudit.hasEntry && providerCacheAudit.hasTr, 'Expected TR provider payload cached');
        assert(!providerCacheAudit.hasUs, 'Expected non-TR provider payload to be stripped via setCachedProviderData');
        assert(providerCacheAudit.hasTimestamp, 'Expected provider cache timestamp recorded');

        // --- TEST 3: Consecutive runtime-filtered searches (20 total requests across 2 runs, max 5 concurrent) ---
        resetCounters();
        providerDelayMs = 0;
        movieDetailDelayMs = 30;
        injectProvider429Id = null;
        injectRuntime429Id = null;

        await page.evaluate(() => {
            if (typeof platformMovieRuntimeCache !== 'undefined') platformMovieRuntimeCache.clear();
            document.getElementById('providerFilter').value = '0';
            currentProvider = 0;
            document.getElementById('runtimeFilter').value = '120';
            document.getElementById('searchInput').value = 'runtime-query';
        });

        await page.evaluate(() => searchMovie(true, true));
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 10,
            { timeout: 10000 }
        );

        const firstRunDetailRequests = movieDetailRequests;
        assert(
            firstRunDetailRequests === 20,
            `Expected 20 /movie/{id} requests on first runtime search, got ${firstRunDetailRequests}`
        );
        assert(
            movieDetailMaxActive <= 5,
            `Expected runtime concurrency <= 5, got ${movieDetailMaxActive}`
        );

        // Second consecutive runtime search (switch bucket '120' -> '150') on the same 20 movies
        await page.evaluate(() => {
            document.getElementById('runtimeFilter').value = '150';
            return searchMovie(true, true);
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 10,
            { timeout: 10000 }
        );

        assert(
            movieDetailRequests === 20,
            `Expected 20 total /movie/{id} requests across two consecutive runtime searches, got ${movieDetailRequests}`
        );

        // --- TEST 4: Runtime in-flight deduplication, 429 retry, and getCachedExtendedMediaDetail reuse ---
        resetCounters();
        movieDetailDelayMs = 40;
        const dedupMovieId = 76999;

        const dedupResults = await page.evaluate(async id => {
            const [r1, r2] = await Promise.all([
                fetchSearchMovieRuntime(id, null),
                fetchSearchMovieRuntime(id, null)
            ]);
            return [r1, r2];
        }, dedupMovieId);

        assert(dedupResults[0] === 125 && dedupResults[1] === 125, `Unexpected dedup runtimes: ${JSON.stringify(dedupResults)}`);
        assert(
            movieDetailRequestCounts.get(dedupMovieId) === 1,
            `Expected 1 deduplicated /movie/${dedupMovieId} request, got ${movieDetailRequestCounts.get(dedupMovieId)}`
        );

        // 429 retry for runtime fetch
        resetCounters();
        movieDetailDelayMs = 0;
        injectRuntime429Id = retry429RuntimeMovies[0].id;
        runtime429Injected = false;

        const retriedRuntime = await page.evaluate(async id => {
            if (typeof platformMovieRuntimeCache !== 'undefined') platformMovieRuntimeCache.delete(`movie:${id}`);
            return await fetchSearchMovieRuntime(id, null);
        }, retry429RuntimeMovies[0].id);

        assert(runtime429Injected, 'Expected 429 to be injected for runtime retry test');
        assert(retriedRuntime === 125, `Expected retried runtime 125, got ${retriedRuntime}`);

        // Extended media detail cache reuse
        resetCounters();
        const extendedMovieId = 77777;
        const extendedRuntimeHit = await page.evaluate(async id => {
            if (typeof loadRuntimeScript === 'function') {
                await loadRuntimeScript('movie');
            }
            if (typeof platformMovieRuntimeCache !== 'undefined') platformMovieRuntimeCache.delete(`movie:${id}`);
            if (typeof setShortLivedCacheEntry === 'function' && typeof movieDetailCache !== 'undefined') {
                setShortLivedCacheEntry(movieDetailCache, `movie:${id}`, { id, runtime: 142 }, 50);
            }
            return await fetchSearchMovieRuntime(id, null);
        }, extendedMovieId);

        assert(extendedRuntimeHit === 142, `Expected runtime 142 from extended detail cache, got ${extendedRuntimeHit}`);
        assert(movieDetailRequests === 0, `Expected 0 network requests on extended detail cache hit, got ${movieDetailRequests}`);

        // --- TEST 5: refreshMyPlatformsResults mid-search aborts previous search immediately ---
        providerDelayMs = 0;
        injectProvider429Id = null;

        await page.evaluate(() => {
            localStorage.setItem('myPlatformsFilterActive', JSON.stringify(false));
        });

        await page.goto(`${localOrigin}/nerede-izlerim?q=toggle-query`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
            () => typeof window.refreshMyPlatformsResults === 'function' &&
                document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20,
            { timeout: 10000 }
        );

        resetCounters();
        providerDelayMs = 200;

        await page.evaluate(() => {
            localStorage.removeItem('filmimnerede_provider_cache_v1');
            if (typeof providerDataCache !== 'undefined') providerDataCache.clear();
            if (typeof providerDataCacheTimestamps !== 'undefined') providerDataCacheTimestamps.clear();
            localStorage.setItem('userSubscribedProviders', JSON.stringify([8]));
            localStorage.setItem('myPlatformsFilterActive', JSON.stringify(true));
            document.getElementById('providerFilter').value = '0';
            document.getElementById('runtimeFilter').value = '';
            currentProvider = 0;
            document.getElementById('searchInput').value = 'toggle-query';

            window.__searchAbortEvents = 0;
            const origFetch = window.fetch;
            window.fetch = function(input, init) {
                if (init?.signal && String(input).includes('/watch/providers')) {
                    init.signal.addEventListener('abort', () => {
                        window.__searchAbortEvents += 1;
                    }, { once: true });
                }
                return origFetch.apply(this, arguments);
            };

            // Start first My Platforms filtered search
            refreshMyPlatformsResults();
        });

        // Wait until first wave of provider requests is in flight
        await page.waitForFunction(() => true);
        await new Promise(resolve => setTimeout(resolve, 75));

        const activeBeforeToggle = providerActive;
        assert(activeBeforeToggle > 0 && activeBeforeToggle <= 6, `Expected 1..6 active provider requests before toggle, got ${activeBeforeToggle}`);

        // Trigger in-place My Platforms toggle mid-search
        providerDelayMs = 25;
        await page.evaluate(() => {
            localStorage.setItem('userSubscribedProviders', JSON.stringify([119]));
            refreshMyPlatformsResults();
        });

        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 10,
            { timeout: 10000 }
        );

        const abortStats = await page.evaluate(() => ({
            abortedCount: window.__searchAbortEvents,
            renderedTitles: Array.from(document.querySelectorAll('#search-results .movie-card:not(.skeleton-card) .movie-title'))
                .map(el => el.textContent.trim())
        }));

        assert(
            abortStats.abortedCount > 0,
            `Expected active provider fetches to be aborted on refreshMyPlatformsResults, got ${abortStats.abortedCount}`
        );
        assert(
            providerMaxActive <= 6,
            `Expected peak concurrent provider requests <= 6 across overlapping toggle, got ${providerMaxActive}`
        );
        // Provider 119 matches odd IDs (74001, 74003, ...)
        assert(
            abortStats.renderedTitles.every(t => Number(t.match(/Film (\d+)/)?.[1]) % 2 === 1),
            `Expected only provider 119 (odd ID) movies rendered after toggle, got ${JSON.stringify(abortStats.renderedTitles)}`
        );

        // --- TEST 6: Route transition aborts active search fetches ---
        resetCounters();
        providerDelayMs = 250;
        await page.evaluate(() => {
            localStorage.removeItem('filmimnerede_provider_cache_v1');
            if (typeof providerDataCache !== 'undefined') providerDataCache.clear();
            if (typeof providerDataCacheTimestamps !== 'undefined') providerDataCacheTimestamps.clear();
            window.__routeAbortEvents = 0;
            const currentFetch = window.fetch;
            window.fetch = function(input, init) {
                if (init?.signal && String(input).includes('/watch/providers')) {
                    init.signal.addEventListener('abort', () => {
                        window.__routeAbortEvents += 1;
                    }, { once: true });
                }
                return currentFetch.apply(this, arguments);
            };
            document.getElementById('searchInput').value = 'route-abort-query';
            searchMovie(true, true);
        });

        await new Promise(resolve => setTimeout(resolve, 75));
        await page.evaluate(() => {
            navigate('now-playing');
        });
        await new Promise(resolve => setTimeout(resolve, 100));

        const routeAbortEvents = await page.evaluate(() => window.__routeAbortEvents);
        assert(
            routeAbortEvents > 0,
            `Expected route transition to abort active search fetches, got ${routeAbortEvents}`
        );

        assert(pageErrors.length === 0, `Unexpected page errors: ${pageErrors.join(' | ')}`);
        console.log('PASS: search-filter-performance-regression (all 6 scenarios verified)');
    } finally {
        if (browser) await browser.close();
        if (server) server.close();
    }
}

runTest().catch(err => {
    console.error('FAIL:', err);
    process.exit(1);
});
