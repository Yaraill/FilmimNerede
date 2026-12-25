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

function makeDiscoverItems(prefix, startId, count, mediaType) {
    return Array.from({ length: count }, (_, idx) => {
        const id = startId + idx;
        if (mediaType === 'tv') {
            return {
                id,
                name: `${prefix} TV ${idx + 1}`,
                first_air_date: '2024-03-10',
                vote_average: 7.9,
                vote_count: 1500,
                popularity: 120 - idx,
                poster_path: null,
                genre_ids: [18]
            };
        }
        return {
            id,
            title: `${prefix} Movie ${idx + 1}`,
            release_date: '2024-03-10',
            vote_average: 8.1,
            vote_count: 1800,
            popularity: 120 - idx,
            poster_path: null,
            genre_ids: [28]
        };
    });
}

function makeSearchItems(startId, count) {
    return Array.from({ length: count }, (_, idx) => ({
        id: startId + idx,
        media_type: 'movie',
        title: `Matrix Result ${idx + 1}`,
        release_date: '1999-03-31',
        vote_average: 8.7,
        vote_count: 25000,
        popularity: 100 - idx,
        poster_path: null,
        genre_ids: [28, 878]
    }));
}

async function runTest() {
    let server;
    let browser;

    try {
        server = http.createServer((req, res) => {
            const urlPath = req.url.split('?')[0].split('#')[0];
            const filePath = path.join(ROOT_DIR, urlPath === '/' ? 'index.html' : urlPath);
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
        await page.setViewport({ width: 1440, height: 900 });
        await page.setBypassServiceWorker(true);

        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(String(err)));

        const tmdbRequests = [];
        const providerRequests = [];

        const resetCounters = () => {
            tmdbRequests.length = 0;
            providerRequests.length = 0;
        };

        await page.setRequestInterception(true);
        page.on('request', request => {
            const rawUrl = request.url();
            const url = toTmdbApiUrl(rawUrl);

            if (request.method() === 'OPTIONS') {
                request.respond({
                    status: 200,
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                        'Access-Control-Allow-Headers': '*'
                    }
                });
                return;
            }

            if (url.startsWith('https://api.themoviedb.org/')) {
                tmdbRequests.push(url);
                const respondJson = body =>
                    request.respond({
                        status: 200,
                        headers: { 'Access-Control-Allow-Origin': '*' },
                        contentType: 'application/json',
                        body: JSON.stringify(body)
                    });

                const providerMatch = url.match(/\/3\/(movie|tv)\/(\d+)\/watch\/providers/);
                if (providerMatch) {
                    providerRequests.push(`${providerMatch[1]}:${providerMatch[2]}`);
                    respondJson({
                        id: Number(providerMatch[2]),
                        results: {
                            TR: {
                                flatrate: [
                                    {
                                        provider_id: 8,
                                        provider_name: 'Netflix',
                                        logo_path: '/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg'
                                    }
                                ]
                            }
                        }
                    });
                    return;
                }

                if (url.includes('/3/discover/movie')) {
                    respondJson({
                        page: 1,
                        total_pages: 1,
                        results: makeDiscoverItems('Platform', 21000, 20, 'movie')
                    });
                    return;
                }

                if (url.includes('/3/discover/tv')) {
                    respondJson({
                        page: 1,
                        total_pages: 1,
                        results: makeDiscoverItems('Platform', 31000, 20, 'tv')
                    });
                    return;
                }

                if (url.includes('/3/search/multi')) {
                    respondJson({
                        page: 1,
                        total_pages: 1,
                        results: makeSearchItems(41000, 20)
                    });
                    return;
                }

                if (url.includes('/3/watch/providers/')) {
                    respondJson({
                        results: [
                            {
                                provider_id: 8,
                                provider_name: 'Netflix',
                                logo_path: '/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg'
                            }
                        ]
                    });
                    return;
                }

                respondJson({ page: 1, total_pages: 1, results: [] });
                return;
            }

            if (
                url.startsWith('https://image.tmdb.org/') ||
                url.startsWith('https://fonts.googleapis.com/') ||
                url.startsWith('https://fonts.gstatic.com/') ||
                url.startsWith('https://cdnjs.cloudflare.com/')
            ) {
                request.respond({
                    status: 200,
                    contentType: url.includes('image.tmdb.org') ? 'image/svg+xml' : 'text/css',
                    body: url.includes('image.tmdb.org')
                        ? '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#e50914"/></svg>'
                        : ''
                });
                return;
            }

            request.continue();
        });

        // ------------------------------------------------------------
        // 1. Cold #platform at 1440x900 with zero scrolling
        // ------------------------------------------------------------
        resetCounters();
        await page.goto(`${localOrigin}/#platform`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card').length === 40,
            { timeout: 10000 }
        );
        await new Promise(resolve => setTimeout(resolve, 600));

        const coldPlatformProviders = providerRequests.length;
        const coldPlatformTotalTmdb = tmdbRequests.length;
        assert(
            coldPlatformProviders === 4,
            `Expected 4 /watch/providers requests on cold #platform at 1440x900, got ${coldPlatformProviders}`
        );
        assert(
            coldPlatformTotalTmdb <= 10,
            `Expected <= 10 total TMDB API requests on cold #platform, got ${coldPlatformTotalTmdb}`
        );
        console.log(
            `[PASS] 1. Cold #platform fired ${coldPlatformProviders}/40 /watch/providers requests (${coldPlatformTotalTmdb} total TMDB calls)`
        );

        // Scroll down to bottom of #platform grid and verify deferred hydration
        await page.evaluate(async () => {
            const cards = document.querySelectorAll('#search-results .movie-card');
            for (let i = 0; i < cards.length; i += 4) {
                cards[i].scrollIntoView({ behavior: 'instant', block: 'center' });
                await new Promise(r => setTimeout(r, 80));
            }
        });
        await page.waitForFunction(
            () => {
                const cards = Array.from(document.querySelectorAll('#search-results .movie-card'));
                return cards.length >= 40 && cards.slice(0, 40).every(card => card.querySelector('.provider-logo'));
            },
            { timeout: 10000 }
        );
        assert(
            providerRequests.length === 40,
            `Expected all 40 /watch/providers requests after scrolling #platform, got ${providerRequests.length}`
        );
        console.log('[PASS] 2. Scrolling #platform hydrated all 40 cards with provider badges');

        // ------------------------------------------------------------
        // 2. Cold #search?q=matrix at 1440x900 with zero scrolling
        // ------------------------------------------------------------
        const searchPage = await browser.newPage();
        await searchPage.setViewport({ width: 1440, height: 900 });
        await searchPage.setBypassServiceWorker(true);
        searchPage.on('pageerror', err => pageErrors.push(String(err)));

        const searchProviderRequests = [];
        await searchPage.setRequestInterception(true);
        searchPage.on('request', request => {
            const url = toTmdbApiUrl(request.url());
            if (request.method() === 'OPTIONS') {
                request.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' } });
                return;
            }
            if (url.startsWith('https://api.themoviedb.org/')) {
                const respondJson = body =>
                    request.respond({
                        status: 200,
                        headers: { 'Access-Control-Allow-Origin': '*' },
                        contentType: 'application/json',
                        body: JSON.stringify(body)
                    });
                const providerMatch = url.match(/\/3\/(movie|tv)\/(\d+)\/watch\/providers/);
                if (providerMatch) {
                    searchProviderRequests.push(`${providerMatch[1]}:${providerMatch[2]}`);
                    respondJson({
                        id: Number(providerMatch[2]),
                        results: {
                            TR: {
                                flatrate: [
                                    {
                                        provider_id: 8,
                                        provider_name: 'Netflix',
                                        logo_path: '/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg'
                                    }
                                ]
                            }
                        }
                    });
                    return;
                }
                if (url.includes('/3/search/multi')) {
                    respondJson({
                        page: 1,
                        total_pages: 1,
                        results: makeSearchItems(51000, 20)
                    });
                    return;
                }
                respondJson({ page: 1, total_pages: 1, results: [] });
                return;
            }
            if (
                url.startsWith('https://image.tmdb.org/') ||
                url.startsWith('https://fonts.googleapis.com/') ||
                url.startsWith('https://fonts.gstatic.com/') ||
                url.startsWith('https://cdnjs.cloudflare.com/')
            ) {
                request.respond({
                    status: 200,
                    contentType: url.includes('image.tmdb.org') ? 'image/svg+xml' : 'text/css',
                    body: url.includes('image.tmdb.org')
                        ? '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#e50914"/></svg>'
                        : ''
                });
                return;
            }
            request.continue();
        });

        await searchPage.goto(`${localOrigin}/#search?q=matrix`, { waitUntil: 'domcontentloaded' });
        await searchPage.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card').length === 20,
            { timeout: 10000 }
        );
        await new Promise(resolve => setTimeout(resolve, 600));

        assert(
            searchProviderRequests.length === 4,
            `Expected 4 /watch/providers requests on cold #search?q=matrix at 1440x900, got ${searchProviderRequests.length}`
        );
        console.log(
            `[PASS] 3. Cold #search?q=matrix fired ${searchProviderRequests.length}/20 /watch/providers requests`
        );

        // ------------------------------------------------------------
        // 3. Unit-level checks in page context:
        //    - Default deferral vs { eager: true } and { deferUntilVisible: false }
        //    - Synchronous cache hit bypasses observer
        //    - routeContext.signal abort unobserves & prevents deferred callback
        //    - Intersection cleans up abort listener so listeners do not leak
        // ------------------------------------------------------------
        const unitResult = await searchPage.evaluate(async () => {
            const origObserve = IntersectionObserver.prototype.observe;
            const origUnobserve = IntersectionObserver.prototype.unobserve;
            const observed = [];
            const unobserved = [];

            IntersectionObserver.prototype.observe = function (el) {
                if (String(this.rootMargin || '').startsWith('500px')) {
                    observed.push(el);
                }
                return origObserve.call(this, el);
            };
            IntersectionObserver.prototype.unobserve = function (el) {
                if (String(this.rootMargin || '').startsWith('500px')) {
                    unobserved.push(el);
                }
                return origUnobserve.call(this, el);
            };

            const sandbox = document.createElement('div');
            sandbox.style.position = 'absolute';
            sandbox.style.top = '15000px';
            sandbox.style.left = '0px';
            sandbox.style.width = '200px';
            sandbox.style.height = '100px';
            document.body.appendChild(sandbox);

            const makeOffscreenContainer = id => {
                const el = document.createElement('div');
                el.className = `providers-movie-${id}`;
                el.style.width = '180px';
                el.style.height = '32px';
                sandbox.appendChild(el);
                return el;
            };

            const origFetch = window.fetch;
            const fetchedIds = [];
            window.fetch = async (input, init) => {
                const url = typeof input === 'string' ? input : input?.url || '';
                const decoded = decodeURIComponent(url);
                const m = decoded.match(/\/movie\/(\d+)\/watch\/providers/);
                if (m) {
                    fetchedIds.push(Number(m[1]));
                    return new Response(
                        JSON.stringify({
                            id: Number(m[1]),
                            results: {
                                TR: {
                                    flatrate: [
                                        {
                                            provider_id: 8,
                                            provider_name: 'Netflix',
                                            logo_path: '/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg'
                                        }
                                    ]
                                }
                            }
                        }),
                        { status: 200, headers: { 'Content-Type': 'application/json' } }
                    );
                }
                return origFetch(input, init);
            };

            try {
                // (a) Default deferral with routeContext.signal -> abort cleans up observer & prevents fetch
                const abortContainer = makeOffscreenContainer(990001);
                const abortController = new AbortController();
                let abortAddCount = 0;
                let abortRemoveCount = 0;
                const origAdd = abortController.signal.addEventListener.bind(abortController.signal);
                const origRemove = abortController.signal.removeEventListener.bind(abortController.signal);
                abortController.signal.addEventListener = (type, fn, opts) => {
                    if (type === 'abort') abortAddCount += 1;
                    return origAdd(type, fn, opts);
                };
                abortController.signal.removeEventListener = (type, fn, opts) => {
                    if (type === 'abort') abortRemoveCount += 1;
                    return origRemove(type, fn, opts);
                };

                await fetchAndInjectProviders(990001, 'movie', null, { signal: abortController.signal });
                const wasObservedBeforeAbort = observed.includes(abortContainer);
                const fetchedBeforeAbort = fetchedIds.includes(990001);

                abortController.abort();
                const wasUnobservedOnAbort = unobserved.includes(abortContainer);
                // Move into viewport after abort — should NOT fetch
                abortContainer.style.position = 'fixed';
                abortContainer.style.top = '10px';
                await new Promise(r => setTimeout(r, 150));
                const fetchedAfterAbort = fetchedIds.includes(990001);

                // (b) Intersection cleans up abort listener so it does not leak
                const intersectContainer = makeOffscreenContainer(990002);
                const intersectController = new AbortController();
                let intersectAddCount = 0;
                let intersectRemoveCount = 0;
                const origIAdd = intersectController.signal.addEventListener.bind(intersectController.signal);
                const origIRemove = intersectController.signal.removeEventListener.bind(intersectController.signal);
                intersectController.signal.addEventListener = (type, fn, opts) => {
                    if (type === 'abort') intersectAddCount += 1;
                    return origIAdd(type, fn, opts);
                };
                intersectController.signal.removeEventListener = (type, fn, opts) => {
                    if (type === 'abort') intersectRemoveCount += 1;
                    return origIRemove(type, fn, opts);
                };

                await fetchAndInjectProviders(990002, 'movie', null, { signal: intersectController.signal });
                const intersectAddBeforeVisible = intersectAddCount;
                const intersectRemoveBeforeVisible = intersectRemoveCount;
                // Move into viewport so IntersectionObserver fires
                intersectContainer.style.position = 'fixed';
                intersectContainer.style.top = '20px';
                await new Promise(r => setTimeout(r, 250));
                const fetchedOnIntersect = fetchedIds.includes(990002);

                // (c) { eager: true } bypasses deferral immediately
                const eagerContainer = makeOffscreenContainer(990003);
                await fetchAndInjectProviders(990003, 'movie', null, null, { eager: true });
                const eagerObserved = observed.includes(eagerContainer);
                const eagerFetched = fetchedIds.includes(990003);

                // (d) { deferUntilVisible: false } bypasses deferral immediately
                const noDeferContainer = makeOffscreenContainer(990004);
                await fetchAndInjectProviders(990004, 'movie', null, null, { deferUntilVisible: false });
                const noDeferObserved = observed.includes(noDeferContainer);
                const noDeferFetched = fetchedIds.includes(990004);

                // (e) Cached item renders synchronously without observing or fetching
                const cachedContainer = makeOffscreenContainer(990003); // already cached from (c)
                const fetchedCountBeforeCacheHit = fetchedIds.length;
                await fetchAndInjectProviders(990003, 'movie', null, null);
                const cachedObserved = observed.includes(cachedContainer);
                const cachedRenderedLogo = Boolean(cachedContainer.querySelector('.provider-logo'));
                const fetchedCountAfterCacheHit = fetchedIds.length;

                return {
                    wasObservedBeforeAbort,
                    fetchedBeforeAbort,
                    abortAddCount,
                    wasUnobservedOnAbort,
                    fetchedAfterAbort,
                    intersectAddBeforeVisible,
                    intersectRemoveBeforeVisible,
                    intersectAddCount,
                    intersectRemoveCount,
                    fetchedOnIntersect,
                    eagerObserved,
                    eagerFetched,
                    noDeferObserved,
                    noDeferFetched,
                    cachedObserved,
                    cachedRenderedLogo,
                    cachedExtraFetches: fetchedCountAfterCacheHit - fetchedCountBeforeCacheHit
                };
            } finally {
                window.fetch = origFetch;
                IntersectionObserver.prototype.observe = origObserve;
                IntersectionObserver.prototype.unobserve = origUnobserve;
                sandbox.remove();
            }
        });

        assert(unitResult.wasObservedBeforeAbort, 'Expected off-screen default call to observe container');
        assert(!unitResult.fetchedBeforeAbort, 'Expected off-screen default call not to fetch before intersection');
        assert(unitResult.abortAddCount === 1, `Expected 1 abort listener registered, got ${unitResult.abortAddCount}`);
        assert(unitResult.wasUnobservedOnAbort, 'Expected aborting routeContext.signal to unobserve deferred container');
        assert(!unitResult.fetchedAfterAbort, 'Expected aborted deferred container not to fetch later');
        assert(
            unitResult.intersectAddBeforeVisible === 1 && unitResult.intersectRemoveBeforeVisible === 0,
            `Expected 1 active abort listener while deferred (add=${unitResult.intersectAddBeforeVisible}, remove=${unitResult.intersectRemoveBeforeVisible})`
        );
        assert(
            unitResult.intersectAddCount >= 1 && unitResult.intersectRemoveCount === unitResult.intersectAddCount,
            `Expected all abort listeners to be cleaned up after intersection (add=${unitResult.intersectAddCount}, remove=${unitResult.intersectRemoveCount})`
        );
        assert(unitResult.fetchedOnIntersect, 'Expected deferred container to fetch upon intersection');
        assert(!unitResult.eagerObserved && unitResult.eagerFetched, 'Expected { eager: true } to bypass deferral and fetch immediately');
        assert(!unitResult.noDeferObserved && unitResult.noDeferFetched, 'Expected { deferUntilVisible: false } to bypass deferral and fetch immediately');
        assert(
            !unitResult.cachedObserved && unitResult.cachedRenderedLogo && unitResult.cachedExtraFetches === 0,
            'Expected cache hit to render synchronously without observing or fetching'
        );
        console.log('[PASS] 4. Abort cleanup, intersection listener cleanup, eager opt-out, and cache hits verified');

        await searchPage.close();

        assert(pageErrors.length === 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
        console.log('[PASS] Provider deferral regression tests PASSED!');
    } finally {
        if (browser) {
            await browser.close();
        }
        if (server) {
            await new Promise(resolve => server.close(resolve));
        }
    }
}

runTest().catch(error => {
    console.error('[FAIL] Provider deferral regression failed:', error);
    process.exit(1);
});
