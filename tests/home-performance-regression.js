const http =
    require('http');

const fs =
    require('fs');

const path =
    require('path');

const puppeteer =
    require('puppeteer');
const { toTmdbApiUrl } = require('./helpers/tmdb-proxy-shim');

const ROOT_DIR =
    path.resolve(
        __dirname,
        '..'
    );

const MIME_TYPES = {
    '.html':
        'text/html',
    '.js':
        'text/javascript',
    '.css':
        'text/css',
    '.json':
        'application/json',
    '.png':
        'image/png',
    '.jpg':
        'image/jpeg',
    '.jpeg':
        'image/jpeg',
    '.webp':
        'image/webp',
    '.svg':
        'image/svg+xml',
    '.ico':
        'image/x-icon'
};

function assert(
    condition,
    message
) {
    if (!condition) {
        throw new Error(
            message
        );
    }
}

async function runTest() {
    let server;
    let browser;

    let actorRequestCount = 0;
    let actorActive = 0;
    let actorMaxActive = 0;

    let collectionRequestCount = 0;
    let collectionActive = 0;
    let collectionMaxActive = 0;

    try {
        server =
            http.createServer(
                (req, res) => {
                    const urlPath =
                        req.url
                            .split('?')[0]
                            .split('#')[0];

                    const filePath =
                        path.join(
                            ROOT_DIR,
                            urlPath === '/'
                                ? 'index.html'
                                : urlPath
                        );

                    if (
                        !filePath.startsWith(
                            ROOT_DIR
                        )
                    ) {
                        res.writeHead(
                            403
                        );

                        res.end(
                            'Forbidden'
                        );

                        return;
                    }

                    fs.readFile(
                        filePath,
                        (
                            error,
                            content
                        ) => {
                            if (error) {
                                res.writeHead(
                                    404
                                );

                                res.end(
                                    'Not found'
                                );

                                return;
                            }

                            const ext =
                                path
                                    .extname(
                                        filePath
                                    )
                                    .toLowerCase();

                            res.writeHead(
                                200,
                                {
                                    'Content-Type':
                                        MIME_TYPES[
                                            ext
                                        ] ||
                                        'application/octet-stream'
                                }
                            );

                            res.end(
                                content
                            );
                        }
                    );
                }
            );

        await new Promise(
            resolve => {
                server.listen(
                    0,
                    '127.0.0.1',
                    resolve
                );
            }
        );

        const port =
            server.address()
                .port;

        const localOrigin =
            `http://127.0.0.1:${port}`;

        browser =
            await puppeteer.launch({
                headless: true,
                args: [
                    '--no-sandbox',
                    '--disable-setuid-sandbox'
                ]
            });

        const page =
            await browser.newPage();

        const pageErrors = [];

        page.on(
            'pageerror',
            error => {
                pageErrors.push(
                    String(error)
                );
            }
        );

        await page
            .setBypassServiceWorker(
                true
            );

        await page
            .setRequestInterception(
                true
            );

        page.on(
            'request',
            request => {
                const url =
                    toTmdbApiUrl(request.url());

                const respondJson =
                    body =>
                        request.respond({
                            status: 200,
                            headers: {
                                'Access-Control-Allow-Origin':
                                    '*'
                            },
                            contentType:
                                'application/json',
                            body:
                                JSON.stringify(
                                    body
                                )
                        });

                if (
                    request.method() ===
                    'OPTIONS'
                ) {
                    request.respond({
                        status: 200,
                        headers: {
                            'Access-Control-Allow-Origin':
                                '*',
                            'Access-Control-Allow-Methods':
                                'GET, POST, OPTIONS',
                            'Access-Control-Allow-Headers':
                                '*'
                        }
                    });

                    return;
                }

                if (
                    url.includes(
                        'api.themoviedb.org'
                    )
                ) {
                    if (
                        url.includes(
                            '/genre/movie/list'
                        ) ||
                        url.includes(
                            '/genre/tv/list'
                        )
                    ) {
                        respondJson({
                            genres: []
                        }).catch(
                            () => {}
                        );

                        return;
                    }

                    if (
                        url.includes(
                            '/person/popular'
                        )
                    ) {
                        actorRequestCount++;
                        actorActive++;

                        actorMaxActive =
                            Math.max(
                                actorMaxActive,
                                actorActive
                            );

                        const parsedUrl =
                            new URL(url);

                        const pageNumber =
                            Number(
                                parsedUrl
                                    .searchParams
                                    .get(
                                        'page'
                                    )
                            );

                        const results =
                            [0, 1, 2]
                                .map(index => ({
                                    id:
                                        pageNumber *
                                            100 +
                                        index +
                                        1,
                                    name:
                                        [
                                            'Actor Alpha',
                                            'Actor Beta',
                                            'Actor Gamma'
                                        ][index],
                                    adult:
                                        false,
                                    known_for_department:
                                        'Acting',
                                    popularity:
                                        100 -
                                        index,
                                    profile_path:
                                        '/actor.jpg',
                                    known_for: [
                                        {
                                            id:
                                                pageNumber *
                                                    1000 +
                                                index,
                                            adult:
                                                false,
                                            vote_count:
                                                1000,
                                            original_language:
                                                index === 0
                                                    ? 'ko'
                                                    : 'en'
                                        }
                                    ]
                                }));

                        setTimeout(
                            async () => {
                                try {
                                    await respondJson({
                                        results
                                    });
                                } catch (
                                    error
                                ) {
                                    // Route değişiminde
                                    // request abort edilmiş olabilir.
                                } finally {
                                    actorActive =
                                        Math.max(
                                            0,
                                            actorActive -
                                                1
                                        );
                                }
                            },
                            120
                        );

                        return;
                    }

                    const collectionMatch =
                        url.match(
                            /\/collection\/(\d+)/
                        );

                    if (
                        collectionMatch
                    ) {
                        collectionRequestCount++;
                        collectionActive++;

                        collectionMaxActive =
                            Math.max(
                                collectionMaxActive,
                                collectionActive
                            );

                        const collectionId =
                            Number(
                                collectionMatch[
                                    1
                                ]
                            );

                        setTimeout(
                            async () => {
                                try {
                                    await respondJson({
                                        id:
                                            collectionId,
                                        name:
                                            `Collection ${collectionId}`,
                                        backdrop_path:
                                            null,
                                        poster_path:
                                            null,
                                        parts: [
                                            {
                                                id:
                                                    1000000 +
                                                    collectionId,
                                                title:
                                                    `Movie ${collectionId}`,
                                                poster_path:
                                                    null,
                                                backdrop_path:
                                                    null,
                                                overview:
                                                    '',
                                                release_date:
                                                    '2020-01-01',
                                                vote_average:
                                                    7,
                                                genre_ids:
                                                    []
                                            }
                                        ]
                                    });
                                } catch (
                                    error
                                ) {
                                    // Abort edilmiş request.
                                } finally {
                                    collectionActive =
                                        Math.max(
                                            0,
                                            collectionActive -
                                                1
                                        );
                                }
                            },
                            120
                        );

                        return;
                    }

                    respondJson({
                        results: [],
                        genres: []
                    }).catch(
                        () => {}
                    );

                    return;
                }

                if (
                    url.startsWith(
                        localOrigin
                    )
                ) {
                    request.continue();

                    return;
                }

                request
                    .abort()
                    .catch(
                        () => {}
                    );
            }
        );

        await page.goto(
            `${localOrigin}/#profile`,
            {
                waitUntil:
                    'domcontentloaded',
                timeout: 30000
            }
        );

        await page.waitForFunction(
            () =>
                typeof window
                    .loadTrendingActors ===
                    'function' &&
                typeof window
                    .loadCuratedCollections ===
                    'function' &&
                typeof window
                    .navigate ===
                    'function'
        );

        actorRequestCount = 0;
        actorActive = 0;
        actorMaxActive = 0;

        collectionRequestCount = 0;
        collectionActive = 0;
        collectionMaxActive = 0;

        // -------------------------------------------------
        // Actor concurrency + in-flight dedup
        // -------------------------------------------------
        const actorResult =
            await page.evaluate(
                async () => {
                    await Promise.all([
                        window
                            .loadTrendingActors(),
                        window
                            .loadTrendingActors()
                    ]);

                    return {
                        cards:
                            document
                                .querySelectorAll(
                                    '#trending-actors-list .story-item'
                                )
                                .length
                    };
                }
            );

        assert(
            actorRequestCount ===
                8,
            `Actor in-flight dedup failed: expected 8 requests, got ${actorRequestCount}`
        );

        assert(
            actorMaxActive <=
                3,
            `Actor concurrency exceeded limit: ${actorMaxActive}`
        );

        assert(
            actorResult.cards > 0 &&
                actorResult.cards <=
                    20,
            `Unexpected actor card count: ${actorResult.cards}`
        );

        // -------------------------------------------------
        // Actor TTL cache
        // -------------------------------------------------
        const actorRequestsAfterFirstLoad =
            actorRequestCount;

        await page.evaluate(
            async () => {
                await window
                    .loadTrendingActors();
            }
        );

        assert(
            actorRequestCount ===
                actorRequestsAfterFirstLoad,
            'Actor TTL cache triggered new network requests'
        );

        // -------------------------------------------------
        // Collection concurrency + per-ID in-flight dedup
        // -------------------------------------------------
        const collectionResult =
            await page.evaluate(
                async () => {
                    await Promise.all([
                        window
                            .loadCuratedCollections(),
                        window
                            .loadCuratedCollections()
                    ]);

                    return {
                        cards:
                            document
                                .querySelectorAll(
                                    '#curated-collections-list .movie-card'
                                )
                                .length
                    };
                }
            );

        assert(
            collectionRequestCount ===
                31,
            `Collection in-flight dedup failed: expected 31 requests, got ${collectionRequestCount}`
        );

        assert(
            collectionMaxActive <=
                4,
            `Collection concurrency exceeded limit: ${collectionMaxActive}`
        );

        assert(
            collectionResult.cards ===
                31,
            `Unexpected collection card count: ${collectionResult.cards}`
        );

        // -------------------------------------------------
        // Collection TTL cache
        // -------------------------------------------------
        const collectionRequestsAfterFirstLoad =
            collectionRequestCount;

        await page.evaluate(
            async () => {
                await window
                    .loadCuratedCollections();
            }
        );

        assert(
            collectionRequestCount ===
                collectionRequestsAfterFirstLoad,
            'Collection TTL cache triggered new network requests'
        );

        // -------------------------------------------------
        // Stale route regression:
        // Hem actor hem collection container korunmalı.
        //
        // Date.now ileri alınarak iki cache de TTL dışına
        // çıkarılıyor. Home açıldıktan hemen sonra games'e
        // geçiliyor. Eski home async sonuçları iki container'ı
        // da overwrite etmemeli.
        // -------------------------------------------------
        const staleResult =
            await page.evaluate(
                async () => {
                    const actorContainer =
                        document.getElementById(
                            'trending-actors-list'
                        );

                    actorContainer
                        .replaceChildren();

                    const actorMarker =
                        document
                            .createElement(
                                'div'
                            );

                    actorMarker.id =
                        'stale-route-marker';

                    actorMarker.textContent =
                        'KEEP';

                    actorContainer
                        .appendChild(
                            actorMarker
                        );

                    const collectionContainer =
                        document.getElementById(
                            'curated-collections-list'
                        );

                    collectionContainer
                        .replaceChildren();

                    const collectionMarker =
                        document.createElement(
                            'div'
                        );

                    collectionMarker.id =
                        'stale-collection-marker';

                    collectionMarker.textContent =
                        'KEEP';

                    collectionContainer
                        .appendChild(
                            collectionMarker
                        );

                    const originalDateNow =
                        Date.now;

                    const baseNow =
                        originalDateNow();

                    Date.now =
                        () =>
                            baseNow +
                            11 *
                                60 *
                                1000;

                    try {
                        window.navigate(
                            'home'
                        );

                        await new Promise(
                            resolve =>
                                setTimeout(
                                    resolve,
                                    30
                                )
                        );

                        window.navigate(
                            'games'
                        );

                        await new Promise(
                            resolve =>
                                setTimeout(
                                    resolve,
                                    350
                                )
                        );

                        return {
                            actorMarkerStillExists:
                                Boolean(
                                    document
                                        .getElementById(
                                            'stale-route-marker'
                                        )
                                ),

                            staleActorCards:
                                actorContainer
                                    .querySelectorAll(
                                        '.story-item'
                                    )
                                    .length,

                            collectionMarkerStillExists:
                                Boolean(
                                    document
                                        .getElementById(
                                            'stale-collection-marker'
                                        )
                                ),

                            staleCollectionCards:
                                collectionContainer
                                    .querySelectorAll(
                                        '.movie-card'
                                    )
                                    .length,

                            pathname:
                                window
                                    .location
                                    .pathname
                        };
                    } finally {
                        Date.now =
                            originalDateNow;
                    }
                }
            );

        assert(
            staleResult.pathname ===
                '/oyunlar',
            `Expected /oyunlar route, got ${staleResult.pathname}`
        );

        assert(
            staleResult
                .actorMarkerStillExists ===
                true,
            'Stale home request overwrote actor DOM after route change'
        );

        assert(
            staleResult
                .staleActorCards ===
                0,
            'Stale actor cards rendered after route change'
        );

        assert(
            staleResult
                .collectionMarkerStillExists ===
                true,
            'Stale home request overwrote collection DOM after route change'
        );

        assert(
            staleResult
                .staleCollectionCards ===
                0,
            'Stale collection cards rendered after route change'
        );

        assert(
            actorMaxActive <=
                3,
            `Actor concurrency exceeded limit during stale-route test: ${actorMaxActive}`
        );

        assert(
            collectionMaxActive <=
                4,
            `Collection concurrency exceeded limit during stale-route test: ${collectionMaxActive}`
        );

        assert(
            pageErrors.length ===
                0,
            `Uncaught page errors:\n${pageErrors.join('\n')}`
        );

        // -------------------------------------------------
        // Cold / load at 1440x900:
        // - <= 12 TMDB requests on empty cache before scroll
        // - 0 /watch/providers requests before scroll
        // - 0 /trending/all/week requests on /
        // - 3 /person/popular requests (early-stop at 20 actors)
        // - 6 /collection/{id} requests until user interaction
        // - Repeat / visit within 24h: 0 /genre/*/list and <= 10 requests
        // -------------------------------------------------
        const coldContext = await browser.createBrowserContext();
        const coldPage = await coldContext.newPage();
        await coldPage.setViewport({ width: 1440, height: 900 });

        const coldPageErrors = [];
        coldPage.on('pageerror', error => {
            coldPageErrors.push(String(error));
        });

        await coldPage.setBypassServiceWorker(true);
        await coldPage.setRequestInterception(true);

        const coldCounts = {
            totalTmdb: 0,
            genres: 0,
            nowPlaying: 0,
            providers: 0,
            top10: 0,
            actors: 0,
            collections: 0
        };

        const resetColdCounts = () => {
            Object.keys(coldCounts).forEach(key => {
                coldCounts[key] = 0;
            });
        };

        coldPage.on('request', request => {
            const url = toTmdbApiUrl(request.url());

            const respondJson = body =>
                request.respond({
                    status: 200,
                    headers: { 'Access-Control-Allow-Origin': '*' },
                    contentType: 'application/json',
                    body: JSON.stringify(body)
                });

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

            if (url.includes('api.themoviedb.org')) {
                coldCounts.totalTmdb++;

                if (url.includes('/genre/movie/list')) {
                    coldCounts.genres++;
                    respondJson({
                        genres: [
                            { id: 28, name: 'Aksiyon' },
                            { id: 18, name: 'Dram' }
                        ]
                    }).catch(() => {});
                    return;
                }

                if (url.includes('/genre/tv/list')) {
                    coldCounts.genres++;
                    respondJson({
                        genres: [
                            { id: 10765, name: 'Bilim Kurgu & Fantazi' },
                            { id: 18, name: 'Dram' }
                        ]
                    }).catch(() => {});
                    return;
                }

                if (url.includes('/movie/now_playing')) {
                    coldCounts.nowPlaying++;
                    const results = Array.from({ length: 20 }, (_, i) => ({
                        id: 5001 + i,
                        title: `Vizyon Film ${i + 1}`,
                        poster_path: null,
                        backdrop_path: null,
                        overview: 'Test film özeti',
                        release_date: '2026-01-15',
                        vote_average: 7.5,
                        genre_ids: [28]
                    }));
                    respondJson({ page: 1, total_pages: 1, results }).catch(() => {});
                    return;
                }

                if (/\/movie\/\d+\/watch\/providers/.test(url)) {
                    coldCounts.providers++;
                    respondJson({
                        results: {
                            TR: {
                                flatrate: [
                                    {
                                        provider_id: 8,
                                        provider_name: 'Netflix',
                                        logo_path: '/netflix.jpg'
                                    }
                                ]
                            }
                        }
                    }).catch(() => {});
                    return;
                }

                if (url.includes('/trending/all/week')) {
                    coldCounts.top10++;
                    const results = Array.from({ length: 10 }, (_, i) => ({
                        id: 7001 + i,
                        media_type: 'movie',
                        title: `Top 10 Film ${i + 1}`,
                        poster_path: null,
                        backdrop_path: null,
                        overview: 'Top 10 test özeti',
                        release_date: '2026-01-10',
                        vote_average: 8.1,
                        genre_ids: [18]
                    }));
                    respondJson({ page: 1, total_pages: 1, results }).catch(() => {});
                    return;
                }

                if (url.includes('/person/popular')) {
                    coldCounts.actors++;
                    const parsedUrl = new URL(url);
                    const pageNumber = Number(parsedUrl.searchParams.get('page')) || 1;
                    const labels = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta'];
                    const pageLabel = labels[pageNumber - 1] || 'Extra';
                    const results = Array.from({ length: 8 }, (_, index) => ({
                        id: pageNumber * 100 + index + 1,
                        name: `Actor ${pageLabel} ${labels[index] || 'One'}`,
                        adult: false,
                        known_for_department: 'Acting',
                        popularity: 100 - index,
                        profile_path: '/actor.jpg',
                        known_for: [
                            {
                                id: pageNumber * 1000 + index,
                                adult: false,
                                vote_count: 1000,
                                original_language: 'en'
                            }
                        ]
                    }));
                    respondJson({ results }).catch(() => {});
                    return;
                }

                const collectionMatch = url.match(/\/collection\/(\d+)/);
                if (collectionMatch) {
                    coldCounts.collections++;
                    const collectionId = Number(collectionMatch[1]);
                    respondJson({
                        id: collectionId,
                        name: `Collection ${collectionId}`,
                        backdrop_path: null,
                        poster_path: null,
                        parts: [
                            {
                                id: 2000000 + collectionId,
                                title: `Movie ${collectionId}`,
                                poster_path: null,
                                backdrop_path: null,
                                overview: '',
                                release_date: '2020-01-01',
                                vote_average: 7.4,
                                genre_ids: []
                            }
                        ]
                    }).catch(() => {});
                    return;
                }

                respondJson({ results: [], genres: [] }).catch(() => {});
                return;
            }

            if (url.startsWith(localOrigin)) {
                request.continue();
                return;
            }

            request.abort().catch(() => {});
        });

        await coldPage.goto(`${localOrigin}/`, {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        });

        await coldPage.waitForFunction(
            () =>
                document.querySelectorAll('#now-playing-grid .movie-card:not(.skeleton-card)').length === 20 &&
                document.querySelectorAll('#trending-actors-list .story-item').length === 20 &&
                document.querySelectorAll('#curated-collections-list .movie-card').length === 6,
            { timeout: 10000 }
        );

        // Wait past the old 500ms idle timer and several horizontal auto-scroll ticks
        await new Promise(resolve => setTimeout(resolve, 800));

        assert(
            coldCounts.totalTmdb <= 12,
            `Cold / load exceeded 12 TMDB requests: got ${coldCounts.totalTmdb} (${JSON.stringify(coldCounts)})`
        );
        assert(
            coldCounts.genres === 2,
            `Expected 2 genre requests on empty cache, got ${coldCounts.genres}`
        );
        assert(
            coldCounts.nowPlaying === 1,
            `Expected 1 now_playing request, got ${coldCounts.nowPlaying}`
        );
        assert(
            coldCounts.providers === 0,
            `Expected 0 offscreen watch/providers requests before scroll, got ${coldCounts.providers}`
        );
        assert(
            coldCounts.top10 === 0,
            `Expected 0 /trending/all/week requests on /, got ${coldCounts.top10}`
        );
        assert(
            coldCounts.actors === 3,
            `Expected actor pagination to early-stop at 3 pages when 20 valid actors are found, got ${coldCounts.actors}`
        );
        assert(
            coldCounts.collections === 6,
            `Expected only 6 stage-1 collections before user interaction, got ${coldCounts.collections}`
        );

        // Trigger genuine user interaction on #curated-collections-list to load stage 2
        await coldPage.evaluate(() => {
            const list = document.getElementById('curated-collections-list');
            list.dispatchEvent(new Event('pointerenter', { bubbles: false }));
        });

        await coldPage.waitForFunction(
            () => document.querySelectorAll('#curated-collections-list .movie-card').length === 31,
            { timeout: 10000 }
        );

        const uniqueCollectionCount = await coldPage.evaluate(() => {
            const ids = Array.from(
                document.querySelectorAll('#curated-collections-list [data-collection-id]')
            ).map(el => el.dataset.collectionId);
            return new Set(ids).size;
        });

        assert(
            coldCounts.collections === 31,
            `Expected 31 collection requests after user interaction, got ${coldCounts.collections}`
        );
        assert(
            uniqueCollectionCount === 31,
            `Expected 31 unique collection cards without duplicates, got ${uniqueCollectionCount}`
        );

        // Scroll to #now-playing-grid and verify deferred providers now load
        await coldPage.evaluate(() => {
            const grid = document.getElementById('now-playing-grid');
            if (grid) {
                grid.scrollIntoView({ behavior: 'instant', block: 'start' });
            }
        });

        await coldPage.waitForFunction(
            () => document.querySelectorAll('#now-playing-grid .provider-logo, #now-playing-grid .no-provider').length > 0,
            { timeout: 10000 }
        );

        assert(
            coldCounts.providers > 0,
            'Expected deferred watch/providers requests after scrolling to #now-playing-grid'
        );

        // Switch to #platform and verify Top 10 loads lazily with 10 cards
        await coldPage.evaluate(() => {
            window.switchTab(null, 'platform');
        });

        await coldPage.waitForFunction(
            () => document.querySelectorAll('#top10-grid .top10-card').length === 10,
            { timeout: 10000 }
        );

        assert(
            coldCounts.top10 === 1,
            `Expected 1 /trending/all/week request after switching to #platform, got ${coldCounts.top10}`
        );

        // Second cold reload within 24h: genres must hydrate from storage with 0 genre fetches
        resetColdCounts();

        await coldPage.goto(`${localOrigin}/`, {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        });

        await coldPage.waitForFunction(
            () =>
                document.querySelectorAll('#now-playing-grid .movie-card:not(.skeleton-card)').length === 20 &&
                document.querySelectorAll('#trending-actors-list .story-item').length === 20 &&
                document.querySelectorAll('#curated-collections-list .movie-card').length === 6,
            { timeout: 10000 }
        );

        await new Promise(resolve => setTimeout(resolve, 800));

        const cachedGenresState = await coldPage.evaluate(async () => {
            let discoverGenres = document.getElementById('discover-genres');
            if (!discoverGenres) {
                discoverGenres = document.createElement('div');
                discoverGenres.id = 'discover-genres';
                document.body.appendChild(discoverGenres);
                await window.loadGenres();
            }
            return {
                movieCount: Array.isArray(window.genresCache?.movie) ? window.genresCache.movie.length : 0,
                tvCount: Array.isArray(window.genresCache?.tv) ? window.genresCache.tv.length : 0,
                actionName: typeof genreMap === 'object' ? genreMap[28] : null,
                scifiName: typeof genreMap === 'object' ? genreMap[10765] : null,
                discoverCheckboxes: discoverGenres.querySelectorAll('.discover-genre-cb').length
            };
        });

        assert(
            coldCounts.genres === 0,
            `Expected 0 genre requests on repeat visit within 24h, got ${coldCounts.genres}`
        );
        assert(
            coldCounts.totalTmdb <= 10,
            `Repeat / load exceeded 10 TMDB requests: got ${coldCounts.totalTmdb} (${JSON.stringify(coldCounts)})`
        );
        assert(
            cachedGenresState.movieCount === 2 && cachedGenresState.tvCount === 2,
            `Expected hydrated genresCache (2 movie, 2 tv), got ${JSON.stringify(cachedGenresState)}`
        );
        assert(
            cachedGenresState.actionName === 'Aksiyon' && cachedGenresState.scifiName === 'Bilim Kurgu & Fantazi',
            `Expected hydrated genreMap entries, got ${JSON.stringify(cachedGenresState)}`
        );
        assert(
            cachedGenresState.discoverCheckboxes === 3,
            `Expected 3 hydrated #discover-genres checkboxes, got ${cachedGenresState.discoverCheckboxes}`
        );
        assert(
            coldPageErrors.length === 0,
            `Uncaught page errors during cold-load test:\n${coldPageErrors.join('\n')}`
        );

        await coldContext.close();

        // -------------------------------------------------
        // Home carousel visibility-gated rAF & route teardown
        // -------------------------------------------------
        const carouselPage =
            await browser.newPage();

        await carouselPage.setViewport({
            width: 1280,
            height: 900
        });

        const carouselPageErrors = [];

        carouselPage.on(
            'pageerror',
            error => {
                carouselPageErrors.push(
                    String(error)
                );
            }
        );

        await carouselPage.setBypassServiceWorker(
            true
        );

        await carouselPage.setRequestInterception(
            true
        );

        carouselPage.on(
            'request',
            request => {
                const url =
                    toTmdbApiUrl(request.url());

                const respondJson =
                    body =>
                        request.respond({
                            status: 200,
                            headers: {
                                'Access-Control-Allow-Origin':
                                    '*'
                            },
                            contentType:
                                'application/json',
                            body:
                                JSON.stringify(
                                    body
                                )
                        });

                if (
                    request.method() ===
                    'OPTIONS'
                ) {
                    request.respond({
                        status: 200,
                        headers: {
                            'Access-Control-Allow-Origin':
                                '*',
                            'Access-Control-Allow-Methods':
                                'GET, POST, OPTIONS',
                            'Access-Control-Allow-Headers':
                                '*'
                        }
                    });

                    return;
                }

                if (
                    url.includes(
                        'api.themoviedb.org'
                    )
                ) {
                    if (
                        url.includes(
                            '/person/popular'
                        )
                    ) {
                        const parsedUrl =
                            new URL(url);

                        const pageNumber =
                            Number(
                                parsedUrl
                                    .searchParams
                                    .get(
                                        'page'
                                    )
                            ) || 1;

                        const letters = [
                            'Alpha',
                            'Beta',
                            'Gamma',
                            'Delta',
                            'Epsilon',
                            'Zeta',
                            'Eta',
                            'Theta',
                            'Iota',
                            'Kappa'
                        ];

                        const results =
                            letters.map(
                                (label, index) => ({
                                    id:
                                        pageNumber *
                                            100 +
                                        index +
                                        1,
                                    name:
                                        `Carousel Actor ${label}`,
                                    adult: false,
                                    known_for_department:
                                        'Acting',
                                    popularity:
                                        100 - index,
                                    profile_path:
                                        '/actor.jpg',
                                    known_for: [
                                        {
                                            id:
                                                pageNumber *
                                                    1000 +
                                                index,
                                            adult: false,
                                            vote_count: 1000,
                                            original_language:
                                                'en'
                                        }
                                    ]
                                })
                            );

                        respondJson({
                            results
                        }).catch(() => {});

                        return;
                    }

                    const collectionMatch =
                        url.match(
                            /\/collection\/(\d+)/
                        );

                    if (collectionMatch) {
                        const collectionId =
                            Number(
                                collectionMatch[1]
                            );

                        respondJson({
                            id: collectionId,
                            name:
                                `Collection ${collectionId}`,
                            backdrop_path: null,
                            poster_path: null,
                            parts: [
                                {
                                    id:
                                        1000000 +
                                        collectionId,
                                    title:
                                        `Movie ${collectionId}`,
                                    poster_path: null,
                                    backdrop_path: null,
                                    overview: '',
                                    release_date:
                                        '2020-01-01',
                                    vote_average: 7,
                                    genre_ids: []
                                }
                            ]
                        }).catch(() => {});

                        return;
                    }

                    respondJson({
                        results: [],
                        genres: []
                    }).catch(() => {});

                    return;
                }

                if (
                    url.startsWith(
                        localOrigin
                    )
                ) {
                    request.continue();

                    return;
                }

                request
                    .abort()
                    .catch(() => {});
            }
        );

        await carouselPage.evaluateOnNewDocument(() => {
            const CAROUSEL_IDS = new Set([
                'trending-actors-list',
                'curated-collections-list'
            ]);

            let inTickDepth = 0;

            const metrics = {
                activeIntervals: new Set(),
                pendingRafs: new Set(),
                intervalCallbacks: 0,
                rafCallbacks: 0,
                scrollLeftWritesInTick: 0,
                layoutReadsInTick: {
                    offsetParent: 0,
                    scrollWidth: 0,
                    clientWidth: 0,
                    scrollLeft: 0
                }
            };

            window.__carouselMetrics = {
                reset() {
                    metrics.intervalCallbacks = 0;
                    metrics.rafCallbacks = 0;
                    metrics.scrollLeftWritesInTick = 0;
                    metrics.layoutReadsInTick.offsetParent = 0;
                    metrics.layoutReadsInTick.scrollWidth = 0;
                    metrics.layoutReadsInTick.clientWidth = 0;
                    metrics.layoutReadsInTick.scrollLeft = 0;
                },
                snapshot() {
                    return {
                        activeIntervalCount: metrics.activeIntervals.size,
                        pendingRafCount: metrics.pendingRafs.size,
                        intervalCallbacks: metrics.intervalCallbacks,
                        rafCallbacks: metrics.rafCallbacks,
                        scrollLeftWritesInTick: metrics.scrollLeftWritesInTick,
                        layoutReadsInTick: { ...metrics.layoutReadsInTick }
                    };
                },
                // Slow machines draw few frames right after load; wait for the expected movement instead of a fixed window
                async until(condition, timeout = 5000) {
                    const deadline = performance.now() + timeout;
                    while (!condition() && performance.now() < deadline) {
                        await new Promise(resolve => setTimeout(resolve, 25));
                    }
                }
            };

            const origSetInterval = window.setInterval.bind(window);
            const origClearInterval = window.clearInterval.bind(window);
            const origRaf = window.requestAnimationFrame.bind(window);
            const origCancelRaf = window.cancelAnimationFrame.bind(window);

            window.setInterval = function (fn, delay, ...args) {
                const wrapped = function (...cbArgs) {
                    metrics.intervalCallbacks += 1;
                    inTickDepth += 1;
                    try {
                        return typeof fn === 'function' ? fn.apply(this, cbArgs) : undefined;
                    } finally {
                        inTickDepth -= 1;
                    }
                };
                const id = origSetInterval(wrapped, delay, ...args);
                metrics.activeIntervals.add(id);
                return id;
            };

            window.clearInterval = function (id) {
                metrics.activeIntervals.delete(id);
                return origClearInterval(id);
            };

            window.requestAnimationFrame = function (fn) {
                let id = null;
                id = origRaf(ts => {
                    metrics.pendingRafs.delete(id);
                    metrics.rafCallbacks += 1;
                    inTickDepth += 1;
                    try {
                        return fn(ts);
                    } finally {
                        inTickDepth -= 1;
                    }
                });
                metrics.pendingRafs.add(id);
                return id;
            };

            window.cancelAnimationFrame = function (id) {
                metrics.pendingRafs.delete(id);
                return origCancelRaf(id);
            };

            const offsetParentDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
            if (offsetParentDesc && offsetParentDesc.get) {
                Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
                    configurable: true,
                    get() {
                        if (inTickDepth > 0 && CAROUSEL_IDS.has(this.id)) {
                            metrics.layoutReadsInTick.offsetParent += 1;
                        }
                        return offsetParentDesc.get.call(this);
                    }
                });
            }

            ['scrollWidth', 'clientWidth'].forEach(prop => {
                const desc = Object.getOwnPropertyDescriptor(Element.prototype, prop);
                if (desc && desc.get) {
                    Object.defineProperty(Element.prototype, prop, {
                        configurable: true,
                        get() {
                            if (inTickDepth > 0 && CAROUSEL_IDS.has(this.id)) {
                                metrics.layoutReadsInTick[prop] += 1;
                            }
                            return desc.get.call(this);
                        }
                    });
                }
            });

            const scrollLeftDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');
            if (scrollLeftDesc && scrollLeftDesc.get && scrollLeftDesc.set) {
                Object.defineProperty(Element.prototype, 'scrollLeft', {
                    configurable: true,
                    get() {
                        if (inTickDepth > 0 && CAROUSEL_IDS.has(this.id)) {
                            metrics.layoutReadsInTick.scrollLeft += 1;
                        }
                        return scrollLeftDesc.get.call(this);
                    },
                    set(value) {
                        if (inTickDepth > 0 && CAROUSEL_IDS.has(this.id)) {
                            metrics.scrollLeftWritesInTick += 1;
                        }
                        return scrollLeftDesc.set.call(this, value);
                    }
                });
            }
        });

        await carouselPage.goto(
            `${localOrigin}/`,
            {
                waitUntil: 'domcontentloaded',
                timeout: 30000
            }
        );

        await carouselPage.waitForFunction(
            () =>
                document.querySelectorAll('#trending-actors-list .story-item').length >= 10,
            { timeout: 15000 }
        );

        const homeVisibleMetrics = await carouselPage.evaluate(async () => {
            const actorsEl = document.getElementById('trending-actors-list');
            actorsEl.scrollIntoView({ behavior: 'instant', block: 'center' });
            await new Promise(resolve => setTimeout(resolve, 120));

            window.__carouselMetrics.reset();
            const startScroll = actorsEl.scrollLeft;
            await new Promise(resolve => setTimeout(resolve, 350));
            await window.__carouselMetrics.until(() => actorsEl.scrollLeft > startScroll);

            return {
                ...window.__carouselMetrics.snapshot(),
                startScroll,
                endScroll: actorsEl.scrollLeft
            };
        });

        assert(
            homeVisibleMetrics.intervalCallbacks === 0,
            `Expected 0 setInterval callbacks on Home, got ${homeVisibleMetrics.intervalCallbacks}`
        );

        assert(
            homeVisibleMetrics.rafCallbacks > 0,
            `Expected active rAF callbacks on visible Home carousel, got ${homeVisibleMetrics.rafCallbacks}`
        );

        assert(
            homeVisibleMetrics.scrollLeftWritesInTick > 0 &&
                homeVisibleMetrics.endScroll > homeVisibleMetrics.startScroll,
            `Expected visible Home carousel to advance scrollLeft (start=${homeVisibleMetrics.startScroll}, end=${homeVisibleMetrics.endScroll}, writes=${homeVisibleMetrics.scrollLeftWritesInTick})`
        );

        assert(
            homeVisibleMetrics.layoutReadsInTick.offsetParent === 0 &&
                homeVisibleMetrics.layoutReadsInTick.scrollWidth === 0 &&
                homeVisibleMetrics.layoutReadsInTick.clientWidth === 0 &&
                homeVisibleMetrics.layoutReadsInTick.scrollLeft === 0,
            `Expected 0 per-tick layout reads on Home carousel, got ${JSON.stringify(homeVisibleMetrics.layoutReadsInTick)}`
        );

        // Verify visibility hidden pauses rAF and visible resumes it
        const visibilityMetrics = await carouselPage.evaluate(async () => {
            let mockedState = 'hidden';
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => mockedState
            });
            document.dispatchEvent(new Event('visibilitychange'));
            await new Promise(resolve => setTimeout(resolve, 60));

            window.__carouselMetrics.reset();
            await new Promise(resolve => setTimeout(resolve, 250));
            const hiddenSnapshot = window.__carouselMetrics.snapshot();

            mockedState = 'visible';
            document.dispatchEvent(new Event('visibilitychange'));
            await new Promise(resolve => setTimeout(resolve, 250));
            await window.__carouselMetrics.until(() => window.__carouselMetrics.snapshot().rafCallbacks > 0);
            const resumedSnapshot = window.__carouselMetrics.snapshot();

            delete document.visibilityState;
            return { hiddenSnapshot, resumedSnapshot };
        });

        assert(
            visibilityMetrics.hiddenSnapshot.rafCallbacks === 0 &&
                visibilityMetrics.hiddenSnapshot.pendingRafCount === 0 &&
                visibilityMetrics.hiddenSnapshot.intervalCallbacks === 0,
            `Expected carousel rAF to pause when document is hidden, got ${JSON.stringify(visibilityMetrics.hiddenSnapshot)}`
        );

        assert(
            visibilityMetrics.resumedSnapshot.rafCallbacks > 0,
            `Expected carousel rAF to resume when document becomes visible, got ${JSON.stringify(visibilityMetrics.resumedSnapshot)}`
        );

        // Releasing a mouse drag must resume auto-scroll while the pointer still rests on the carousel
        const dragPoint = await carouselPage.evaluate(() => {
            const rect = document.getElementById('trending-actors-list').getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        });
        await carouselPage.mouse.move(dragPoint.x, dragPoint.y);
        await carouselPage.mouse.down();
        await carouselPage.mouse.move(dragPoint.x - 40, dragPoint.y, { steps: 4 });
        // Measured on this carousel only: the other one keeps scrolling on its own
        const measureActorsScroll = expectMovement => carouselPage.evaluate(async expectMovement => {
            const actorsEl = document.getElementById('trending-actors-list');
            await new Promise(resolve => setTimeout(resolve, 100));
            const start = actorsEl.scrollLeft;
            await new Promise(resolve => setTimeout(resolve, 350));
            if (expectMovement) {
                await window.__carouselMetrics.until(() => actorsEl.scrollLeft !== start);
            }
            return {
                moved: Math.abs(actorsEl.scrollLeft - start),
                dragging: actorsEl.classList.contains('active'),
                hovered: actorsEl.matches(':hover')
            };
        }, expectMovement);
        const draggingState = await measureActorsScroll(false);
        await carouselPage.mouse.up();
        const releasedState = await measureActorsScroll(true);

        assert(
            draggingState.dragging && draggingState.moved === 0,
            `Expected auto-scroll to stay paused while dragging, got ${JSON.stringify(draggingState)}`
        );

        assert(
            releasedState.hovered && !releasedState.dragging && releasedState.moved > 0,
            `Expected auto-scroll to resume after releasing a drag over the carousel, got ${JSON.stringify(releasedState)}`
        );

        // Verify navigation from / to /profilim tears down all carousel work
        const profileMetrics = await carouselPage.evaluate(async () => {
            window.navigate('profile');
            await new Promise(resolve => setTimeout(resolve, 80));
            window.__carouselMetrics.reset();
            await new Promise(resolve => setTimeout(resolve, 300));
            return {
                pathname: window.location.pathname,
                ...window.__carouselMetrics.snapshot()
            };
        });

        assert(
            profileMetrics.pathname === '/profilim',
            `Expected /profilim route, got ${profileMetrics.pathname}`
        );

        assert(
            profileMetrics.intervalCallbacks === 0 &&
                profileMetrics.rafCallbacks === 0 &&
                profileMetrics.pendingRafCount === 0,
            `Expected 0 active carousel timers/rAF on /profilim, got ${JSON.stringify(profileMetrics)}`
        );

        // Verify returning to / restarts carousels without duplicate loops or per-tick layout reads
        const returnedHomeMetrics = await carouselPage.evaluate(async () => {
            window.navigate('home');
            await new Promise(resolve => setTimeout(resolve, 150));
            const collectionsEl = document.getElementById('curated-collections-list');
            collectionsEl.scrollIntoView({ behavior: 'instant', block: 'center' });
            const deadline = Date.now() + 5000;
            while (
                collectionsEl.querySelectorAll('.movie-card').length < 6 &&
                Date.now() < deadline
            ) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            await new Promise(resolve => setTimeout(resolve, 120));

            window.__carouselMetrics.reset();
            await new Promise(resolve => setTimeout(resolve, 300));
            await window.__carouselMetrics.until(() => window.__carouselMetrics.snapshot().scrollLeftWritesInTick > 0);
            return {
                pathname: window.location.pathname,
                collectionCardCount: collectionsEl.querySelectorAll('.movie-card').length,
                ...window.__carouselMetrics.snapshot()
            };
        });

        assert(
            returnedHomeMetrics.pathname === '/',
            `Expected / route on return to Home, got ${returnedHomeMetrics.pathname}`
        );

        assert(
            returnedHomeMetrics.rafCallbacks > 0 &&
                returnedHomeMetrics.scrollLeftWritesInTick > 0 &&
                returnedHomeMetrics.pendingRafCount <= 2,
            `Expected Home carousel to restart cleanly without duplicate loops, got ${JSON.stringify(returnedHomeMetrics)}`
        );

        assert(
            returnedHomeMetrics.layoutReadsInTick.offsetParent === 0 &&
                returnedHomeMetrics.layoutReadsInTick.scrollWidth === 0 &&
                returnedHomeMetrics.layoutReadsInTick.clientWidth === 0,
            `Expected 0 per-tick layout reads after returning to Home, got ${JSON.stringify(returnedHomeMetrics.layoutReadsInTick)}`
        );

        // Verify navigation from / to /nerede-izlerim?q=test (search branch) tears down all carousel work
        const searchMetrics = await carouselPage.evaluate(async () => {
            window.navigate('/nerede-izlerim?q=test');
            await new Promise(resolve => setTimeout(resolve, 80));
            window.__carouselMetrics.reset();
            await new Promise(resolve => setTimeout(resolve, 300));
            return {
                pathname: window.location.pathname,
                search: window.location.search,
                ...window.__carouselMetrics.snapshot()
            };
        });

        assert(
            searchMetrics.pathname === '/nerede-izlerim' &&
                searchMetrics.search.includes('q=test'),
            `Expected /nerede-izlerim?q=test route, got ${searchMetrics.pathname}${searchMetrics.search}`
        );

        assert(
            searchMetrics.intervalCallbacks === 0 &&
                searchMetrics.rafCallbacks === 0 &&
                searchMetrics.pendingRafCount === 0,
            `Expected 0 active carousel timers/rAF on /nerede-izlerim?q=test, got ${JSON.stringify(searchMetrics)}`
        );

        assert(
            carouselPageErrors.length === 0,
            `Uncaught page errors during carousel test:\n${carouselPageErrors.join('\n')}`
        );

        await carouselPage.close();

        console.log(
            '[PASS] Home performance regression tests passed'
        );

        console.log(
            `[INFO] actor max concurrency: ${actorMaxActive}`
        );

        console.log(
            `[INFO] collection max concurrency: ${collectionMaxActive}`
        );

        console.log(
            `[INFO] Home carousel rAF callbacks (350ms): ${homeVisibleMetrics.rafCallbacks}, layout reads in tick: 0, /profilim rAF: ${profileMetrics.rafCallbacks}, /nerede-izlerim?q=test rAF: ${searchMetrics.rafCallbacks}`
        );
    } finally {
        if (browser) {
            await browser.close();
        }

        if (server) {
            await new Promise(
                resolve =>
                    server.close(
                        resolve
                    )
            );
        }
    }
}

runTest()
    .then(
        () =>
            process.exit(0)
    )
    .catch(error => {
        console.error(
            '[FAIL] Home performance regression:',
            error
        );

        process.exit(1);
    });
