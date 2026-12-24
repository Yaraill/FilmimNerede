const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const puppeteer = require('puppeteer');

const ROOT_DIR = path.resolve(__dirname, '..');
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon'
};

function getCspHeader() {
    const toml = fs.readFileSync(path.join(ROOT_DIR, 'netlify.toml'), 'utf8');
    const match = toml.match(/Content-Security-Policy\s*=\s*"""([\s\S]*?)"""/);
    assert.ok(match, 'netlify.toml CSP policy is required');
    return match[1].replace(/\\[ \t]*\r?\n[ \t\r\n]*/g, '').replace(/^\r?\n/, '').trim();
}

function makeRecMovie(id, title, voteAverage = 8.2, voteCount = 1500) {
    return {
        id,
        title,
        media_type: 'movie',
        poster_path: `/poster-${id}.jpg`,
        vote_average: voteAverage,
        vote_count: voteCount,
        genre_ids: [18]
    };
}

function createRecommendationPayload(seedId) {
    return {
        results: Array.from({ length: 14 }, (_, idx) =>
            makeRecMovie(seedId * 100 + idx + 1, `Rec ${seedId}-${idx + 1}`, 8.5 - idx * 0.1, 2000 - idx * 50)
        )
    };
}

function loadHomeProfileVm(fetchImpl) {
    const storage = new Map();
    const listEl = {
        innerHTML: '',
        dataset: {},
        querySelector(selector) {
            if (selector.includes('.movie-card')) {
                return this.innerHTML.includes('movie-card') && !this.innerHTML.includes('skeleton') ? {} : null;
            }
            return null;
        }
    };
    const sectionEl = { style: { display: 'none' } };
    const elements = {
        'smart-recommendations-list': listEl,
        'smart-recommendations-section': sectionEl
    };

    const context = vm.createContext({
        window: { movieCache: {}, location: { hash: '#profile', origin: 'http://127.0.0.1' } },
        BASE_URL: 'https://api.themoviedb.org/3',
        IMAGE_BASE: 'https://image.tmdb.org/t/p/w500',
        AbortController,
        DOMException,
        URL,
        URLSearchParams,
        Response,
        Date,
        Math,
        Promise,
        Set,
        Map,
        WeakMap,
        Array,
        Number,
        String,
        Object,
        JSON,
        console,
        queueMicrotask,
        setTimeout,
        clearTimeout,
        showSkeletons(id) {
            if (elements[id]) elements[id].innerHTML = '<div class="skeleton"></div>';
        },
        createMovieCard(item) {
            return `<div class="movie-card" data-id="${item.id}">${item.title || item.name || ''}</div>`;
        },
        fetchAndInjectProviders() {},
        isRouteContextCurrent() { return true; },
        localStorage: {
            getItem(key) { return storage.has(key) ? storage.get(key) : null; },
            setItem(key, value) { storage.set(key, String(value)); },
            removeItem(key) { storage.delete(key); }
        },
        document: {
            addEventListener() {},
            querySelectorAll: () => [],
            getElementById(id) { return elements[id] || null; }
        },
        fetch: fetchImpl
    });

    for (const filename of ['security.js', 'home.js', 'profile.js']) {
        const fullPath = path.join(ROOT_DIR, 'js', 'runtime', filename);
        vm.runInContext(fs.readFileSync(fullPath, 'utf8'), context, { filename: fullPath });
    }
    return { runtime: context, storage, listEl, sectionEl };
}

async function runUnitTests() {
    let recRequests = [];
    let failNext = false;
    let networkDown = false;
    let deferredBySeed = new Map();

    const { runtime, storage, listEl } = loadHomeProfileVm(async (url, opts = {}) => {
        if (opts.signal?.aborted) {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            throw err;
        }
        const urlStr = String(url);
        const match = urlStr.match(/\/(movie|tv)\/(\d+)\/recommendations/);
        if (match) {
            const seedId = Number(match[2]);
            recRequests.push(`${match[1]}:${seedId}`);
            if (deferredBySeed.has(seedId)) {
                await deferredBySeed.get(seedId).promise;
            }
            if (opts.signal?.aborted) {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                throw err;
            }
            if (networkDown) throw new TypeError('Failed to fetch');
            if (failNext) {
                return new Response(JSON.stringify({ error: 'boom' }), { status: 500 });
            }
            return Response.json(createRecommendationPayload(seedId));
        }
        return Response.json({ results: [] });
    });

    const seedMovies = [101, 102, 103, 104, 105, 106].map(id => ({
        id,
        media_type: 'movie',
        title: `Film ${id}`,
        poster_path: `/p-${id}.jpg`
    }));
    const initialRatings = {
        'movie:101': 10,
        'movie:102': 9,
        'movie:103': 9,
        'movie:104': 8,
        'movie:105': 8,
        'movie:106': 5
    };
    storage.set('ratedMovies', JSON.stringify(seedMovies));
    storage.set('movieRatings', JSON.stringify(initialRatings));

    // 1. First load fetches 5 seeds; second load with unchanged ratings hits cache (0 requests)
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 5, 'Initial load should fetch 5 top seeds');
    assert.ok(listEl.innerHTML.includes('movie-card'), 'Initial load should render cards');

    recRequests = [];
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 0, 'Repeated load with unchanged ratings must hit cache (0 requests)');

    // 2. Non-seed score change (movie:106 from 5 -> 6) keeps top 5 and rated key set unchanged -> 0 requests
    storage.set('movieRatings', JSON.stringify({ ...initialRatings, 'movie:106': 6 }));
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 0, 'Score change that does not alter top-5 seeds or rated keys must send 0 requests');

    // 3. Seed change (movie:106 -> 10) invalidates fingerprint and fetches once
    storage.set('movieRatings', JSON.stringify({ ...initialRatings, 'movie:106': 10 }));
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 5, 'Promoting a new movie into top-5 seeds must trigger fresh fetch');

    // 4. Concurrent identical calls share one in-flight promise
    runtime.clearSmartRecommendationsCache();
    recRequests = [];
    let releaseSeed;
    deferredBySeed.set(101, { promise: new Promise(resolve => { releaseSeed = resolve; }) });
    const p1 = runtime.loadSmartRecommendations();
    const p2 = runtime.loadSmartRecommendations();
    releaseSeed();
    await Promise.all([p1, p2]);
    deferredBySeed.clear();
    assert.equal(recRequests.length, 5, 'Concurrent identical calls must share one in-flight fetch (5 requests, not 10)');

    // 5. Stale out-of-order response must not overwrite newer result
    runtime.clearSmartRecommendationsCache();
    recRequests = [];
    let releaseSlowA;
    deferredBySeed.set(101, { promise: new Promise(resolve => { releaseSlowA = resolve; }) });
    const slowA = runtime.loadSmartRecommendations();

    // Mutate to a completely different seed set (201..205) so B finishes quickly
    const moviesB = [201, 202, 203, 204, 205].map(id => ({
        id,
        media_type: 'movie',
        title: `Film B ${id}`,
        poster_path: `/p-${id}.jpg`
    }));
    storage.set('ratedMovies', JSON.stringify(moviesB));
    storage.set('movieRatings', JSON.stringify({
        'movie:201': 10, 'movie:202': 9, 'movie:203': 8, 'movie:204': 8, 'movie:205': 7
    }));
    const fastB = runtime.loadSmartRecommendations();
    await fastB;
    const htmlAfterB = listEl.innerHTML;
    assert.ok(htmlAfterB.includes('Rec 201-'), 'Fast newer call B should render its recommendations');

    releaseSlowA();
    await slowA;
    deferredBySeed.clear();
    assert.equal(listEl.innerHTML, htmlAfterB, 'Stale out-of-order response A must not overwrite newer DOM B');

    // 6. Failed HTTP 500 fetch must not be cached
    runtime.clearSmartRecommendationsCache();
    recRequests = [];
    failNext = true;
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 5);
    failNext = false;
    recRequests = [];
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 5, 'Failed recommendation fetch must not be cached');

    // 7. Aborted fetch must not be cached
    runtime.clearSmartRecommendationsCache();
    recRequests = [];
    const abortController = new AbortController();
    abortController.abort();
    await runtime.loadSmartRecommendations({ signal: abortController.signal });
    assert.equal(recRequests.length, 0, 'Pre-aborted call must not fetch');
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 5, 'Aborted call must not poison cache');

    // 8. writeProfileBackupData clears recommendation cache when ratings are written
    recRequests = [];
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 0, 'Cache should be warm before backup write');
    runtime.writeProfileBackupData({
        ratedMovies: moviesB,
        movieRatings: { 'movie:201': 10, 'movie:202': 9, 'movie:203': 8, 'movie:204': 8, 'movie:205': 7 }
    });
    await runtime.loadSmartRecommendations();
    assert.equal(recRequests.length, 5, 'writeProfileBackupData must clear smart recommendation cache');

    // 9. Network failure and mid-flight abort must reach the catch block without an unhandled rejection
    const unhandledRejections = [];
    const onUnhandledRejection = reason => unhandledRejections.push(String(reason));
    const loggedErrors = [];
    const originalConsole = runtime.console;
    process.on('unhandledRejection', onUnhandledRejection);
    runtime.console = { ...console, error: (...args) => loggedErrors.push(args.map(String).join(' ')) };
    try {
        runtime.clearSmartRecommendationsCache();
        networkDown = true;
        await runtime.loadSmartRecommendations();
        networkDown = false;
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(loggedErrors.length, 1, 'Network failure must still reach the existing catch block');
        assert.match(loggedErrors[0], /Smart Recommendation error.*Failed to fetch/);
        assert.deepEqual(unhandledRejections, [], 'Network failure must not cause an unhandled rejection');

        runtime.clearSmartRecommendationsCache();
        recRequests = [];
        let releaseAborted;
        deferredBySeed.set(201, { promise: new Promise(resolve => { releaseAborted = resolve; }) });
        const midFlightController = new AbortController();
        const abortedLoad = runtime.loadSmartRecommendations({ signal: midFlightController.signal });
        // Route-scoped calls wait for the deferred home stage before fetching
        for (let i = 0; i < 150 && recRequests.length === 0; i++) {
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.ok(recRequests.length > 0, 'Mid-flight abort scenario must start fetching first');
        midFlightController.abort();
        releaseAborted();
        await abortedLoad;
        deferredBySeed.clear();
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(loggedErrors.length, 1, 'Aborted fetch must stay silent');
        assert.deepEqual(unhandledRejections, [], 'Aborted fetch must not cause an unhandled rejection');
    } finally {
        runtime.console = originalConsole;
        process.off('unhandledRejection', onUnhandledRejection);
    }
}

function serveRepository(cspHeader, recRequests) {
    return (req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/.netlify/functions/tmdb') {
            const requestPath = url.searchParams.get('path') || '';
            const recMatch = requestPath.match(/\/(movie|tv)\/(\d+)\/recommendations/);
            if (recMatch) {
                const seedId = Number(recMatch[2]);
                recRequests.push(`${recMatch[1]}:${seedId}`);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(createRecommendationPayload(seedId)));
            }
            if (requestPath.includes('/watch/providers')) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ results: { TR: {} } }));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ results: [], total_pages: 1 }));
        }
        if (url.pathname === '/.netlify/functions/omdb') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ Response: 'False' }));
        }
        if (url.pathname === '/favicon.ico') {
            res.writeHead(204);
            return res.end();
        }
        const relative = url.pathname === '/' ? 'index.html' : `.${decodeURIComponent(url.pathname)}`;
        const filename = path.resolve(ROOT_DIR, relative);
        const extension = path.extname(filename).toLowerCase();
        if (!filename.startsWith(ROOT_DIR + path.sep) || !MIME_TYPES[extension] || !fs.existsSync(filename)) {
            res.writeHead(404);
            return res.end();
        }
        res.writeHead(200, {
            ...(extension === '.html' ? { 'Content-Security-Policy': cspHeader } : {}),
            'Content-Type': MIME_TYPES[extension]
        });
        res.end(fs.readFileSync(filename));
    };
}

async function runBrowserTests() {
    const recRequests = [];
    const server = http.createServer(serveRepository(getCspHeader(), recRequests));
    let browser;
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

    try {
        const { port } = server.address();
        const origin = `http://127.0.0.1:${port}`;
        browser = await puppeteer.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 900 });

        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.message));

        await page.evaluateOnNewDocument(() => {
            window.__cspViolations = [];
            document.addEventListener('securitypolicyviolation', event => {
                window.__cspViolations.push(`${event.violatedDirective}:${event.blockedURI}`);
            });

            const ratedMovies = [101, 102, 103, 104, 105, 106].map(id => ({
                id,
                media_type: 'movie',
                title: `Puanlı Film ${id}`,
                poster_path: `/poster-${id}.jpg`,
                vote_average: 8.0,
                exact_runtime_mins_v2: 120,
                genre_ids: [18]
            }));
            const movieRatings = {
                'movie:101': 10,
                'movie:102': 9,
                'movie:103': 9,
                'movie:104': 8,
                'movie:105': 8,
                'movie:106': 5
            };
            const watchlist = [
                { id: 201, media_type: 'movie', title: 'Liste Filmi 1', poster_path: '/w1.jpg', vote_average: 7.5 },
                { id: 202, media_type: 'movie', title: 'Liste Filmi 2', poster_path: '/w2.jpg', vote_average: 7.8 }
            ];
            const recentlyViewed = [
                { id: 301, media_type: 'movie', title: 'Son Bakılan 1', poster_path: '/r1.jpg', vote_average: 7.1 }
            ];
            const favoriteActors = [
                { id: 401, name: 'Oyuncu Bir', profile_path: '/a1.jpg' },
                { id: 402, name: 'Oyuncu İki', profile_path: '/a2.jpg' }
            ];
            const tvProgress = {
                '501': {
                    id: 501,
                    name: 'Takip Dizisi',
                    poster_path: '/t1.jpg',
                    episodeRuntime: 45,
                    totalEpisodes: 10,
                    watched: ['S1E1', 'S1E2'],
                    updatedAt: Date.now()
                }
            };
            localStorage.setItem('ratedMovies', JSON.stringify(ratedMovies));
            localStorage.setItem('movieRatings', JSON.stringify(movieRatings));
            localStorage.setItem('watchlist', JSON.stringify(watchlist));
            localStorage.setItem('recentlyViewed', JSON.stringify(recentlyViewed));
            localStorage.setItem('favoriteActors', JSON.stringify(favoriteActors));
            localStorage.setItem('tvEpisodeProgress', JSON.stringify(tvProgress));
        });

        await page.goto(`${origin}/#profile`, { waitUntil: 'networkidle0' });
        await page.waitForSelector('#profile.active-tab');
        await page.waitForSelector('#watchlist-grid .movie-card');
        await page.waitForSelector('#favorite-actors-grid .fav-actor-card');

        // Requirement 4: Initial #profile load on #profile-watchlist must not fetch /recommendations
        assert.equal(recRequests.length, 0, 'Initial #profile load on #profile-watchlist must send 0 /recommendations requests');

        // Mark unrelated grid child nodes with sentinels to verify no full rebuild
        await page.evaluate(() => {
            window.__sentinels = {};
            for (const gridId of ['recently-viewed-grid', 'rated-grid', 'favorite-actors-grid', 'tv-tracker-grid']) {
                const firstChild = document.getElementById(gridId)?.firstElementChild;
                if (firstChild) {
                    firstChild.dataset.keepSentinel = gridId;
                    window.__sentinels[gridId] = firstChild;
                }
            }
        });

        // AC1: toggleWatchlist on #profile-watchlist updates #watchlist-grid and #profile-stats-container only
        const statsBefore = await page.$eval('#profile-stats-container .stat-card--content .stat-value', el => el.textContent.trim());
        await page.evaluate(() => {
            const newItem = { id: 203, media_type: 'movie', title: 'Yeni Liste Filmi', poster_path: '/w3.jpg', vote_average: 8.1 };
            setCachedMedia(newItem, 'movie');
            toggleWatchlist(null, 203, 'movie');
        });
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 3);
        const statsAfter = await page.$eval('#profile-stats-container .stat-card--content .stat-value', el => el.textContent.trim());
        assert.notEqual(statsAfter, statsBefore, 'toggleWatchlist must update #profile-stats-container');

        const untouchedAfterWatchlist = await page.evaluate(() => {
            return ['recently-viewed-grid', 'rated-grid', 'favorite-actors-grid', 'tv-tracker-grid'].every(gridId => {
                const grid = document.getElementById(gridId);
                return grid?.firstElementChild === window.__sentinels[gridId];
            });
        });
        assert.equal(untouchedAfterWatchlist, true, 'toggleWatchlist must leave unrelated profile grids untouched');
        assert.equal(recRequests.length, 0, 'toggleWatchlist on #profile-watchlist must send 0 /recommendations requests');

        // AC4: toggleActorFavorite on #profile updates only #favorite-actors-grid and sends 0 /recommendations
        await page.evaluate(() => {
            window.__watchlistSentinel = document.getElementById('watchlist-grid')?.firstElementChild;
            toggleActorFavorite(null, 402, 'Oyuncu İki', '/a2.jpg');
        });
        await page.waitForFunction(() => document.querySelectorAll('#favorite-actors-grid .fav-actor-card').length === 1);
        const untouchedAfterActor = await page.evaluate(() => {
            const watchlistSame = document.getElementById('watchlist-grid')?.firstElementChild === window.__watchlistSentinel;
            const othersSame = ['recently-viewed-grid', 'rated-grid', 'tv-tracker-grid'].every(gridId => {
                const grid = document.getElementById(gridId);
                return grid?.firstElementChild === window.__sentinels[gridId];
            });
            return watchlistSame && othersSame;
        });
        assert.equal(untouchedAfterActor, true, 'toggleActorFavorite must only update #favorite-actors-grid');
        assert.equal(recRequests.length, 0, 'toggleActorFavorite must send 0 /recommendations requests');

        // AC5: Switching to #profile-smart-recs twice with unchanged ratings fetches only on first visit
        await page.click('#tab-profile-smart-recs');
        await page.waitForFunction(() => document.querySelectorAll('#smart-recommendations-list .movie-card:not(.skeleton-card)').length > 0);
        assert.equal(recRequests.length, 5, 'First visit to #profile-smart-recs should fetch 5 top seeds');

        await page.click('#tab-profile-watchlist');
        await page.waitForSelector('#profile-watchlist.active-tab');
        recRequests.length = 0;

        await page.click('#tab-profile-smart-recs');
        await page.waitForSelector('#profile-smart-recs.active-tab');
        await new Promise(resolve => setTimeout(resolve, 150));
        assert.equal(recRequests.length, 0, 'Second visit to #profile-smart-recs with unchanged ratings must send 0 /recommendations requests');

        // Spy on loadSmartRecommendations invocation count for AC2 / AC3
        await page.evaluate(() => {
            window.__smartRecCallCount = 0;
            const original = window.loadSmartRecommendations;
            window.loadSmartRecommendations = function (...args) {
                window.__smartRecCallCount += 1;
                return original.apply(this, args);
            };
        });

        // AC3: saveRating with a new score that does not change top 5 seeds or rated key set -> 0 requests
        recRequests.length = 0;
        await page.evaluate(() => {
            const item = { id: 106, media_type: 'movie', title: 'Puanlı Film 106', poster_path: '/poster-106.jpg', vote_average: 8.0, exact_runtime_mins_v2: 120, genre_ids: [18] };
            setCachedMedia(item, 'movie');
            saveRating(106, 6, 'movie');
        });
        await new Promise(resolve => setTimeout(resolve, 150));
        const callCountNonSeed = await page.evaluate(() => window.__smartRecCallCount);
        assert.equal(callCountNonSeed, 1, 'saveRating on #profile-smart-recs must invoke loadSmartRecommendations at most once');
        assert.equal(recRequests.length, 0, 'saveRating that does not change top-5 seeds or rated keys must send 0 /recommendations requests');

        // AC2 (saveRating): Promoting movie 106 into top-5 seeds -> 1 invocation, <= 5 requests (not 10)
        await page.evaluate(() => { window.__smartRecCallCount = 0; });
        recRequests.length = 0;
        await page.evaluate(() => {
            saveRating(106, 10, 'movie');
        });
        await page.waitForFunction(() => document.querySelectorAll('#smart-recommendations-list .movie-card:not(.skeleton-card)').length > 0);
        await new Promise(resolve => setTimeout(resolve, 150));
        const callCountSeedChange = await page.evaluate(() => window.__smartRecCallCount);
        assert.equal(callCountSeedChange, 1, 'saveRating on #profile-smart-recs must invoke loadSmartRecommendations once');
        assert.equal(recRequests.length, 5, 'saveRating on #profile-smart-recs must send at most 5 /recommendations requests (not 10)');

        // AC2 (removeRating): Removing movie 106 -> 1 invocation, <= 5 requests (not 10)
        await page.evaluate(() => { window.__smartRecCallCount = 0; });
        recRequests.length = 0;
        await page.evaluate(() => {
            removeRating(106, 'movie');
        });
        await page.waitForFunction(() => document.querySelectorAll('#smart-recommendations-list .movie-card:not(.skeleton-card)').length > 0);
        await new Promise(resolve => setTimeout(resolve, 150));
        const callCountRemove = await page.evaluate(() => window.__smartRecCallCount);
        assert.equal(callCountRemove, 1, 'removeRating on #profile-smart-recs must invoke loadSmartRecommendations once');
        assert.equal(recRequests.length, 5, 'removeRating on #profile-smart-recs must send at most 5 /recommendations requests (not 10)');

        // Rating changes on #profile update Watchlist / Recently Viewed badges in place, per media type
        await page.click('#tab-profile-watchlist');
        await page.waitForSelector('#profile-watchlist.active-tab');
        await page.evaluate(() => {
            const items = [
                { id: 777, media_type: 'movie', title: 'Rozet Filmi', poster_path: '/b1.jpg', vote_average: 7.5 },
                { id: 777, media_type: 'tv', name: 'Rozet Dizisi', poster_path: '/b2.jpg', vote_average: 7.8 }
            ];
            items.forEach(item => setCachedMedia(item, item.media_type));
            safeWriteStorage('watchlist', items);
            safeWriteStorage('recentlyViewed', items);
            safeWriteStorage('movieRatings', { ...safeReadStorage('movieRatings', {}), 'tv:777': 4 });
            renderProfileCollectionSection('watchlist');
            renderRecentlyViewed();
            window.__badgeGridNodes = ['watchlist-grid', 'recently-viewed-grid']
                .map(gridId => document.getElementById(gridId).firstElementChild);
        });
        const readBadges = () => page.evaluate(() => {
            const describe = card => {
                const wrap = card.querySelector('.movie-poster-wrap');
                return {
                    order: [...wrap.children].map(el => el.classList[0]),
                    badge: wrap.querySelector('.card-user-rating')?.outerHTML ?? null
                };
            };
            const result = { text: {}, matchesFreshCard: true };
            for (const gridId of ['watchlist-grid', 'recently-viewed-grid']) {
                for (const type of ['movie', 'tv']) {
                    const card = document.querySelector(`#${gridId} .movie-card[data-media-id="777"][data-media-type="${type}"]`);
                    const fresh = document.createElement('template');
                    fresh.innerHTML = createMovieCard(getCachedMedia(777, type), type, '');
                    result.text[`${gridId}:${type}`] = [...card.querySelectorAll('.card-user-rating')]
                        .map(el => el.textContent.trim()).join('|');
                    if (JSON.stringify(describe(card)) !== JSON.stringify(describe(fresh.content))) {
                        result.matchesFreshCard = false;
                    }
                }
            }
            result.sameNodes = ['watchlist-grid', 'recently-viewed-grid']
                .every((gridId, idx) => document.getElementById(gridId).firstElementChild === window.__badgeGridNodes[idx]);
            return result;
        });
        const expectBadges = async (movieText, tvText, step) => {
            assert.deepEqual(await readBadges(), {
                text: {
                    'watchlist-grid:movie': movieText,
                    'watchlist-grid:tv': tvText,
                    'recently-viewed-grid:movie': movieText,
                    'recently-viewed-grid:tv': tvText
                },
                matchesFreshCard: true,
                sameNodes: true
            }, `Profile rating badges must be in sync ${step}`);
        };
        await expectBadges('', '4/10', 'before any rating change');
        await page.evaluate(() => saveRating(777, 9, 'movie'));
        await expectBadges('9/10', '4/10', 'after saveRating adds a movie rating');
        await page.evaluate(() => saveRating(777, 7, 'movie'));
        await expectBadges('7/10', '4/10', 'after saveRating changes the movie rating');
        await page.evaluate(() => removeRating(777, 'movie'));
        await expectBadges('', '4/10', 'after removeRating on the movie');
        await page.evaluate(() => saveRating(777, 8, 'tv'));
        await expectBadges('', '8/10', 'after saveRating changes the tv rating');

        assert.deepEqual(pageErrors, [], 'Browser page errors must remain empty');
        assert.deepEqual(await page.evaluate(() => window.__cspViolations), [], 'CSP violations must remain empty');
    } finally {
        if (browser) await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
}

(async () => {
    await runUnitTests();
    console.log('✓ Smart recommendation cache & deduplication unit tests passed.');
    await runBrowserTests();
    console.log('✓ Scoped profile refresh & recommendation cache browser tests passed.');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
