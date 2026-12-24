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

function buildActorCredits(count = 60) {
    const cast = [];
    for (let i = 1; i <= count; i++) {
        cast.push({
            id: 50000 + i,
            media_type: 'movie',
            title: `Test Filmi ${i}`,
            poster_path: `/poster-${i}.jpg`,
            popularity: 1000 - i,
            vote_average: 7.5 + (i % 10) * 0.1,
            vote_count: 500 + i,
            release_date: `202${i % 5}-05-10`,
            genre_ids: [18, i % 2 === 0 ? 28 : 35],
            order: i - 1
        });
    }
    return cast;
}

async function runTest() {
    let server;
    let browser;

    const actor999Credits = buildActorCredits(60);
    const actor998Credits = buildActorCredits(4);

    let personCombinedRequests = 0;
    let personSeparateCreditsRequests = 0;
    let personBaseRequests = 0;

    let providerRequests = 0;
    let providerActive = 0;
    let providerMaxActive = 0;
    const providerRequestCountsByMovie = new Map();
    let injectSingle429 = false;
    let didInject429 = false;

    let movieDetailRequests = 0;
    let movieDetailActive = 0;
    let movieDetailMaxActive = 0;
    const movieDetailRequestedIds = [];

    try {
        server = http.createServer((req, res) => {
            const urlPath = req.url.split('?')[0].split('#')[0];
            const isSpaRoute = urlPath === '/' || urlPath.startsWith('/oyuncu/') || urlPath.startsWith('/actor/');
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

        page.on('request', request => {
            const rawUrl = request.url();
            const url = toTmdbApiUrl(rawUrl);

            const respondJson = (body, status = 200, headers = {}) => {
                request.respond({
                    status,
                    contentType: 'application/json',
                    headers,
                    body: JSON.stringify(body)
                }).catch(() => {});
            };

            if (url.startsWith(localOrigin)) {
                request.continue();
                return;
            }

            if (url.includes('image.tmdb.org') || url.includes('cdnjs.cloudflare.com')) {
                request.respond({ status: 200, contentType: 'text/plain', body: '' }).catch(() => {});
                return;
            }

            // Combined person fetch for actor 999
            if (url.includes('/3/person/999/combined_credits')) {
                personSeparateCreditsRequests++;
                respondJson({ cast: actor999Credits, crew: [] });
                return;
            }
            if (url.includes('/3/person/999')) {
                if (url.includes('append_to_response=combined_credits')) {
                    personCombinedRequests++;
                    respondJson({
                        id: 999,
                        name: 'Deneme Oyuncu',
                        biography: 'Kapsamlı filmografi performans testi oyuncusu.',
                        birthday: '1980-04-12',
                        place_of_birth: 'İstanbul, Türkiye',
                        profile_path: '/actor-999.jpg',
                        known_for_department: 'Acting',
                        combined_credits: {
                            cast: actor999Credits,
                            crew: []
                        }
                    });
                } else {
                    personBaseRequests++;
                    respondJson({
                        id: 999,
                        name: 'Deneme Oyuncu',
                        biography: 'Kapsamlı filmografi performans testi oyuncusu.',
                        profile_path: '/actor-999.jpg',
                        known_for_department: 'Acting'
                    });
                }
                return;
            }

            // Fallback test actor 998 (omits combined_credits from /person/998)
            if (url.includes('/3/person/998/combined_credits')) {
                personSeparateCreditsRequests++;
                respondJson({ cast: actor998Credits, crew: [] });
                return;
            }
            if (url.includes('/3/person/998')) {
                respondJson({
                    id: 998,
                    name: 'Yedek Oyuncu',
                    biography: 'Fallback testi.',
                    profile_path: '/actor-998.jpg',
                    known_for_department: 'Acting'
                });
                return;
            }

            // Watch providers
            const providerMatch = url.match(/\/3\/(movie|tv)\/(\d+)\/watch\/providers/);
            if (providerMatch) {
                const movieId = Number(providerMatch[2]);
                providerRequests++;
                providerActive++;
                if (providerActive > providerMaxActive) {
                    providerMaxActive = providerActive;
                }
                providerRequestCountsByMovie.set(
                    movieId,
                    (providerRequestCountsByMovie.get(movieId) || 0) + 1
                );

                // Inject a single 429 with Retry-After: 1 on first cold-cache provider fetch
                const should429 = injectSingle429 && !didInject429 && movieId === 50002;
                if (should429) {
                    didInject429 = true;
                }

                setTimeout(() => {
                    providerActive--;
                    if (should429) {
                        respondJson(
                            { status_code: 25, status_message: 'Rate limit exceeded' },
                            429,
                            { 'Retry-After': '1' }
                        );
                        return;
                    }

                    // First 35 movies (50001..50035) have Netflix (provider_id: 8) on even/most IDs so 21+ match early
                    const hasNetflix = movieId >= 50001 && movieId <= 50035 && (movieId % 5 !== 0);
                    respondJson({
                        id: movieId,
                        results: {
                            TR: hasNetflix
                                ? {
                                    flatrate: [
                                        {
                                            provider_id: 8,
                                            provider_name: 'Netflix',
                                            logo_path: '/netflix.jpg'
                                        }
                                    ]
                                }
                                : {}
                        }
                    });
                }, 40);
                return;
            }

            // Movie detail (runtime fetch)
            const movieDetailMatch = url.match(/\/3\/movie\/(\d+)(?:\?|$)/);
            if (movieDetailMatch) {
                const movieId = Number(movieDetailMatch[1]);
                movieDetailRequests++;
                movieDetailActive++;
                if (movieDetailActive > movieDetailMaxActive) {
                    movieDetailMaxActive = movieDetailActive;
                }
                movieDetailRequestedIds.push(movieId);

                setTimeout(() => {
                    movieDetailActive--;
                    // Movies 50051..50060 have runtime 98 (matches '120' bracket: 90 < rt <= 105)
                    respondJson({
                        id: movieId,
                        title: `Test Filmi ${movieId - 50000}`,
                        runtime: 98
                    });
                }, 45);
                return;
            }

            // Default empty mock for any background requests
            respondJson({ results: [], page: 1, total_pages: 1, total_results: 0 });
        });

        // ------------------------------------------------------------------
        // 1. Initial load of /oyuncu/999 -> 1 combined person request
        // ------------------------------------------------------------------
        await page.goto(`${localOrigin}/oyuncu/999`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20,
            { timeout: 10000 }
        );

        assert(
            personCombinedRequests === 1,
            `Expected 1 combined /person/999 request on initial load, got ${personCombinedRequests}`
        );
        assert(
            personSeparateCreditsRequests === 0 && personBaseRequests === 0,
            `Expected 0 separate person/credits requests on initial load, got base=${personBaseRequests}, credits=${personSeparateCreditsRequests}`
        );
        console.log('[PASS] 1. Initial /oyuncu/999 load issued 1 combined person+credits request');

        // ------------------------------------------------------------------
        // 2. Filter changes and Load More -> 0 person/credits requests
        // ------------------------------------------------------------------
        await page.evaluate(() => {
            const sortSelect = document.getElementById('sortByFilter');
            sortSelect.value = 'vote_average.desc';
            applyPlatformFilters();
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20 &&
                document.querySelectorAll('#search-results .skeleton-card').length === 0,
            { timeout: 10000 }
        );

        await page.evaluate(() => {
            document.getElementById('loadMoreBtn').click();
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 40,
            { timeout: 10000 }
        );

        assert(
            personCombinedRequests === 1 && personSeparateCreditsRequests === 0 && personBaseRequests === 0,
            `Expected 0 extra person/credits requests after filter change + Load More, got combined=${personCombinedRequests}, credits=${personSeparateCreditsRequests}, base=${personBaseRequests}`
        );
        console.log('[PASS] 2. Filter change and Load More reused cached actor payload (0 person/credits requests)');

        // Reset sort back to popularity.desc
        await page.evaluate(() => {
            const sortSelect = document.getElementById('sortByFilter');
            sortSelect.value = 'popularity.desc';
            applyPlatformFilters();
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20 &&
                document.querySelectorAll('#search-results .skeleton-card').length === 0,
            { timeout: 10000 }
        );

        // ------------------------------------------------------------------
        // 3. Warm-cache provider filtering (60/60 pre-cached -> 0 requests)
        // ------------------------------------------------------------------
        await page.waitForFunction(
            () => activeProviderRequestCount === 0 && providerRequestQueue.length === 0,
            { timeout: 10000 }
        );
        providerRequests = 0;
        providerActive = 0;
        providerMaxActive = 0;
        providerRequestCountsByMovie.clear();

        await page.evaluate(() => {
            for (let i = 1; i <= 60; i++) {
                const movieId = 50000 + i;
                const hasNetflix = i <= 30;
                setCachedProviderData(`movie:${movieId}`, {
                    id: movieId,
                    results: {
                        TR: hasNetflix
                            ? {
                                flatrate: [
                                    {
                                        provider_id: 8,
                                        provider_name: 'Netflix',
                                        logo_path: '/netflix.jpg'
                                    }
                                ]
                            }
                            : {}
                    }
                });
            }
            const provSelect = document.getElementById('providerFilter');
            provSelect.value = '8';
            applyPlatformFilters();
        });

        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20 &&
                document.querySelectorAll('#search-results .skeleton-card').length === 0,
            { timeout: 10000 }
        );
        // Wait briefly for any stray provider badge fetches
        await new Promise(resolve => setTimeout(resolve, 200));

        const warmProviderState = await page.evaluate(() => ({
            cards: document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length,
            badges: document.querySelectorAll('#search-results .provider-logo').length,
            loadMoreVisible: document.getElementById('loadMoreBtn').style.display !== 'none'
        }));

        assert(
            providerRequests === 0,
            `Expected 0 /watch/providers requests on warm cache, got ${providerRequests}`
        );
        assert(
            warmProviderState.cards === 20 && warmProviderState.badges === 20 && warmProviderState.loadMoreVisible,
            `Expected 20 cards, 20 Netflix badges, and visible Load More button, got ${JSON.stringify(warmProviderState)}`
        );
        console.log('[PASS] 3. Warm-cache provider filter issued 0 /watch/providers requests and rendered cached badges');

        // ------------------------------------------------------------------
        // 4. Cold-cache provider filtering: max concurrency <= 6, 429 Retry-After,
        //    early stop (< 60 requests), and 0 duplicate badge fetches
        // ------------------------------------------------------------------
        providerRequests = 0;
        providerActive = 0;
        providerMaxActive = 0;
        providerRequestCountsByMovie.clear();
        injectSingle429 = true;
        didInject429 = false;

        await page.evaluate(() => {
            providerDataCache.clear();
            providerDataCacheTimestamps.clear();
            localStorage.removeItem(PROVIDER_PERSIST_STORAGE_KEY);
            const provSelect = document.getElementById('providerFilter');
            provSelect.value = '8';
            applyPlatformFilters();
        });

        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20 &&
                document.querySelectorAll('#search-results .skeleton-card').length === 0,
            { timeout: 15000 }
        );
        // Wait briefly to confirm fetchAndInjectProviders does not trigger duplicate network requests
        await new Promise(resolve => setTimeout(resolve, 250));

        assert(
            providerMaxActive <= 6,
            `Expected peak /watch/providers concurrency <= 6, got ${providerMaxActive}`
        );
        assert(
            didInject429,
            'Expected 429 Retry-After scenario to trigger during cold-cache provider filtering'
        );
        assert(
            providerRequests < 60,
            `Expected early-stop to scan fewer than 60 credits, got ${providerRequests} requests`
        );

        // Every movie except the 429-retried movie (50002) should be requested at most once (0 duplicate badge fetches)
        for (const [movieId, count] of providerRequestCountsByMovie.entries()) {
            const maxAllowed = movieId === 50002 ? 2 : 1;
            assert(
                count <= maxAllowed,
                `Expected movie ${movieId} to be fetched at most ${maxAllowed} time(s), got ${count}`
            );
        }

        const coldProviderBadges = await page.evaluate(() =>
            document.querySelectorAll('#search-results .provider-logo').length
        );
        assert(
            coldProviderBadges === 20,
            `Expected 20 rendered provider badges from shared cache, got ${coldProviderBadges}`
        );

        if (process.env.CAPTURE_ACTOR_SCREENSHOT) {
            await page.screenshot({ path: process.env.CAPTURE_ACTOR_SCREENSHOT, fullPage: false });
        }

        console.log(
            `[PASS] 4. Cold-cache provider filter: peakConcurrency=${providerMaxActive} (<=6), totalRequests=${providerRequests} (<60), 429 retried, 0 duplicate badge fetches`
        );

        // ------------------------------------------------------------------
        // 5. Runtime filter with 50/60 movies pre-cached in movieDetailCache
        //    -> <= 10 /movie/{id} requests, peak concurrency <= 5, writes to platformMovieRuntimeCache
        // ------------------------------------------------------------------
        movieDetailRequests = 0;
        movieDetailActive = 0;
        movieDetailMaxActive = 0;
        movieDetailRequestedIds.length = 0;

        await page.evaluate(async () => {
            // movie.js is lazily loaded on non-movie routes; load it to simulate
            // a session where movie details were previously viewed and cached.
            if (typeof loadRuntimeScript === 'function') {
                await loadRuntimeScript('movie');
            }
            // Clear provider filter so we test runtime filter cleanly
            document.getElementById('providerFilter').value = '';
            platformMovieRuntimeCache.clear();
            movieDetailCache.clear();
            // Pre-cache movies 1..50 (50001..50050) in movieDetailCache
            // Give 12 of them runtime=98 (matching '120' bracket: 90 < rt <= 105)
            // and 38 of them runtime=140 (non-matching), so the filter MUST scan the 10 uncached movies (50051..50060)
            for (let i = 1; i <= 50; i++) {
                const movieId = 50000 + i;
                setShortLivedCacheEntry(
                    movieDetailCache,
                    `movie:${movieId}`,
                    { id: movieId, runtime: i <= 12 ? 98 : 140 },
                    MOVIE_DETAIL_CACHE_MAX_ENTRIES
                );
            }
            const runtimeSelect = document.getElementById('runtimeFilter');
            runtimeSelect.value = '120';
            applyPlatformFilters();
        });

        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20 &&
                document.querySelectorAll('#search-results .skeleton-card').length === 0,
            { timeout: 10000 }
        );

        assert(
            movieDetailRequests <= 10,
            `Expected <= 10 /movie/{id} requests with 50/60 pre-cached in movieDetailCache, got ${movieDetailRequests}`
        );
        assert(
            movieDetailMaxActive <= 5,
            `Expected peak /movie/{id} concurrency <= 5, got ${movieDetailMaxActive}`
        );
        assert(
            movieDetailRequestedIds.every(id => id > 50050),
            `Expected only uncached movie IDs (>50050) to be fetched, got ${JSON.stringify(movieDetailRequestedIds)}`
        );

        const cachedPlatformRuntimes = await page.evaluate(() => {
            let hits = 0;
            for (let id = 50051; id <= 50060; id++) {
                if (getCachedPlatformMovieRuntime(id) === 98) hits++;
            }
            return hits;
        });
        assert(
            cachedPlatformRuntimes === movieDetailRequests,
            `Expected all ${movieDetailRequests} fetched runtimes to be written to platformMovieRuntimeCache, found ${cachedPlatformRuntimes}`
        );

        // Re-running runtime filter should now issue 0 /movie/{id} requests
        const beforeSecondRuntimeCount = movieDetailRequests;
        await page.evaluate(() => {
            applyPlatformFilters();
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20 &&
                document.querySelectorAll('#search-results .skeleton-card').length === 0,
            { timeout: 10000 }
        );
        assert(
            movieDetailRequests === beforeSecondRuntimeCount,
            `Expected 0 /movie/{id} requests on repeat runtime filter, got ${movieDetailRequests - beforeSecondRuntimeCount}`
        );

        console.log(
            `[PASS] 5. Runtime filter (50/60 pre-cached): requests=${movieDetailRequests} (<=10), peakConcurrency=${movieDetailMaxActive} (<=5), shared cache populated`
        );

        // ------------------------------------------------------------------
        // 6. Fallback when combined_credits is omitted from /person/{id}
        // ------------------------------------------------------------------
        const separateBefore998 = personSeparateCreditsRequests;
        await page.goto(`${localOrigin}/oyuncu/998`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 4,
            { timeout: 10000 }
        );
        assert(
            personSeparateCreditsRequests === separateBefore998 + 1,
            'Expected fallback to /person/998/combined_credits when combined_credits is missing'
        );
        console.log('[PASS] 6. Missing combined_credits fallback works cleanly');

        assert(
            pageErrors.length === 0,
            `Unexpected page errors: ${pageErrors.join('; ')}`
        );

        console.log('All actor filter performance regression tests PASSED!');
    } finally {
        if (browser) await browser.close();
        if (server) server.close();
    }
}

runTest().catch(err => {
    console.error('[FAIL]', err);
    process.exit(1);
});
