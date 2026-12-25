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

function loadProvidersVm(fetchImpl = async () => Response.json({ results: { TR: {} } })) {
    const context = vm.createContext({
        window: { movieCache: {}, location: { hash: '#profile', origin: 'http://127.0.0.1' } },
        BASE_URL: 'https://api.themoviedb.org/3',
        AbortController,
        DOMException,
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
        localStorage: { getItem: () => null, setItem: () => {} },
        document: { querySelectorAll: () => [], getElementById: () => null },
        fetch: fetchImpl
    });
    for (const filename of ['security.js', 'providers.js']) {
        const fullPath = path.join(ROOT_DIR, 'js', 'runtime', filename);
        vm.runInContext(fs.readFileSync(fullPath, 'utf8'), context, { filename: fullPath });
    }
    return context;
}

function getCspHeader() {
    const toml = fs.readFileSync(path.join(ROOT_DIR, 'netlify.toml'), 'utf8');
    const match = toml.match(/Content-Security-Policy\s*=\s*"""([\s\S]*?)"""/);
    assert.ok(match, 'netlify.toml CSP policy is required');
    return match[1].replace(/\\[ \t]*\r?\n[ \t\r\n]*/g, '').replace(/^\r?\n/, '').trim();
}

function providerResponse(itemId) {
    const results = {
        1101: {
            flatrate: [{ provider_id: 8, provider_name: 'Netflix' }],
            rent: [{ provider_id: 119, provider_name: 'Amazon Prime' }]
        },
        1102: {
            free: [{ provider_id: 337, provider_name: 'Disney+' }]
        },
        1103: {
            rent: [{ provider_id: 8, provider_name: 'Netflix' }],
            buy: [{ provider_id: 1899, provider_name: 'HBO Max' }]
        }
    };
    return { results: { TR: results[itemId] || {} } };
}

async function runUnitTests() {
    let calls = [];
    const runtime = loadProvidersVm(async url => {
        calls.push(String(url));
        const id = Number(new URL(url).pathname.match(/\/(\d+)\/watch\/providers/)?.[1]);
        return Response.json(providerResponse(id));
    });

    await runtime.enqueueProviderFetch('movie:101', 'https://api.themoviedb.org/3/movie/101/watch/providers', [], null);
    runtime.setCachedProviderData('movie:102', {
        results: { TR: {
            flatrate: [{ provider_id: '8' }, { provider_id: '8' }],
            free: [{ provider_id: 337 }],
            ads: [{ provider_id: '2235' }],
            rent: [{ provider_id: 119 }],
            buy: [{ provider_id: '11' }]
        } }
    });
    runtime.setCachedProviderData('tv:103', { results: { TR: {} } });

    const ids = runtime.getCachedTrProviderIds(102, 'movie');
    assert.equal(ids.cached, true);
    assert.deepEqual([...ids.streamIds], [8, 337, 2235]);
    assert.deepEqual([...ids.allIds], [8, 337, 2235, 119, 11]);
    assert.equal(runtime.getCachedTrProviderIds(103, 'tv').cached, true);
    assert.deepEqual([...runtime.getCachedTrProviderIds(103, 'tv').streamIds], []);
    assert.equal(runtime.getCachedTrProviderIds(999, 'movie').cached, false);
    assert.equal(runtime.getCachedTrProviderIds('bad', 'unknown').cached, false);

    calls = [];
    const progress = [];
    const scanResult = await runtime.ensureProvidersCachedForItems([
        { item: { id: 101 }, mediaType: 'movie' },
        { item: { id: 102 }, mediaType: 'movie' },
        { item: { id: 101 }, mediaType: 'movie' },
        { item: { id: 201, name: 'Dizi' }, mediaType: 'tv' },
        { item: { id: 202 }, mediaType: 'movie' },
        { item: { id: 203 }, mediaType: 'movie' }
    ], null, { maxFetch: 2, onProgress: update => progress.push(update) });
    assert.equal(calls.length, 2, 'Only uncached unique entries up to maxFetch should be requested');
    assert.equal(scanResult.totalCount, 5);
    assert.equal(scanResult.fetchedCount, 2);
    assert.equal(scanResult.remainingUncached, 1);
    assert.ok(progress.length >= 2, 'Progress should report initialization and completed chunks');
    assert.equal(progress[0].targetCount, 2);
    assert.equal(progress.at(-1).fetchedCount, 2);

    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    const beforeAbortCalls = calls.length;
    const aborted = await runtime.ensureProvidersCachedForItems([
        { item: { id: 301 }, mediaType: 'movie' }
    ], { signal: alreadyAborted.signal });
    assert.equal(aborted.aborted, true);
    assert.equal(calls.length, beforeAbortCalls, 'An already-aborted scan must not fetch');

    const betweenChunks = new AbortController();
    let abortFetchCount = 0;
    const abortRuntime = loadProvidersVm(async () => {
        abortFetchCount += 1;
        if (abortFetchCount === 6) betweenChunks.abort();
        return Response.json({ results: { TR: { flatrate: [{ provider_id: 8 }] } } });
    });
    const abortedBetweenChunks = await abortRuntime.ensureProvidersCachedForItems(
        Array.from({ length: 8 }, (_, index) => ({
            item: { id: 500 + index },
            mediaType: 'movie'
        })),
        { signal: betweenChunks.signal },
        { maxFetch: 8 }
    );
    assert.equal(abortedBetweenChunks.aborted, true);
    assert.equal(abortFetchCount, 6, 'Abort should be checked between bounded batches');

    let retryCalls = 0;
    const retryRuntime = loadProvidersVm(async () => {
        retryCalls += 1;
        if (retryCalls === 1) {
            return new Response(JSON.stringify({ error: 'rate limited' }), {
                status: 429,
                headers: { 'Retry-After': '1' }
            });
        }
        return Response.json({ results: { TR: { flatrate: [{ provider_id: 8 }] } } });
    });
    const retryResult = await retryRuntime.ensureProvidersCachedForItems([
        { item: { id: 777 }, mediaType: 'movie' }
    ]);
    assert.equal(retryCalls, 2, 'HTTP 429 should use the existing Retry-After queue retry');
    assert.equal(retryResult.fetchedCount, 1);
    assert.equal(retryRuntime.getCachedTrProviderIds(777, 'movie').streamIds.has(8), true);
}

function loadProfileSortVm({ localStorageImpl = null, intlImpl = Intl } = {}) {
    const store = new Map();
    const storage = localStorageImpl || {
        getItem: key => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(String(key), String(value))
    };
    const context = vm.createContext({
        window: { movieCache: {}, location: { hash: '#profile', origin: 'http://127.0.0.1' } },
        BASE_URL: 'https://api.themoviedb.org/3',
        Intl: intlImpl,
        AbortController,
        DOMException,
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
        localStorage: storage,
        document: {
            querySelectorAll: () => [],
            querySelector: () => null,
            getElementById: () => null,
            addEventListener: () => {}
        },
        fetch: async () => Response.json({})
    });
    for (const filename of ['security.js', 'profile.js']) {
        const fullPath = path.join(ROOT_DIR, 'js', 'runtime', filename);
        vm.runInContext(fs.readFileSync(fullPath, 'utf8'), context, { filename: fullPath });
    }
    return { context, store };
}

function runProfileSortUnitTests() {
    const { context, store } = loadProfileSortVm();
    const setSort = sort => vm.runInContext(`
        profileListState.watchlist.query = '';
        profileListState.watchlist.media = 'all';
        profileListState.watchlist.provider = 'all';
        profileListState.watchlist.sort = ${JSON.stringify(sort)};
    `, context);

    store.set('imdb_tt0000101', '8.4');
    store.set('imdb_tt0000102', '8.4');

    const items = [
        { id: 1, media_type: 'movie', title: '  Şafak  ', release_date: '2018-05-01', imdb_id: 'tt0000101', vote_average: 6.1 },
        { id: 2, media_type: 'tv', name: 'Çiçek', first_air_date: 'invalid-date', imdb_rating: '9.1', vote_average: 7.0 },
        { id: 3, media_type: 'movie', title: 'Irmak', release_date: '2022-03-15', imdb_id: 'tt0000102', vote_average: 5.0 },
        { id: 4, media_type: 'movie', title: 'İzmir', release_date: '2018-11-20', vote_average: 7.5 },
        { id: 5, media_type: 'tv', name: 'Öykü', first_air_date: '', vote_average: 0 },
        { id: 6, media_type: 'movie', title: 'Ceviz', release_date: '2010-01-01', vote_average: 7.5 }
    ];
    const savedRatings = {
        'movie:1': 8,
        'tv:2': 6,
        'movie:3': 8,
        'movie:4': 10
    };

    // score-desc & tmdb-desc: 9.1 (id 2) > 8.4 tie (id 3 idx 2 > id 1 idx 0) > 7.5 tie (id 6 idx 5 > id 4 idx 3) > 0 (id 5)
    for (const mode of ['score-desc', 'tmdb-desc']) {
        setSort(mode);
        const res = context.filterAndSortProfileItems(items, 'watchlist', savedRatings);
        assert.deepEqual(res.entries.map(e => e.item.id), [2, 3, 1, 6, 4, 5], `${mode} ordering and tie-breaking`);
        assert.equal(res.totalCount, 6);
        assert.equal(res.queryMatchedCount, 6);
        assert.equal(res.movieCount, 4);
        assert.equal(res.tvCount, 2);
        assert.equal(res.uncachedCount, 0);
        assert.equal(res.missingSubscriptions, false);
        assert.deepEqual(Object.keys(res.entries[0]).sort(), ['index', 'item', 'mediaType']);
    }

    // year-desc: 2022 (id 3) > 2018 tie (id 4 idx 3 > id 1 idx 0) > 2010 (id 6) > 0 tie (id 5 idx 4 > id 2 idx 1)
    setSort('year-desc');
    assert.deepEqual(
        context.filterAndSortProfileItems(items, 'watchlist', savedRatings).entries.map(e => e.item.id),
        [3, 4, 1, 6, 5, 2],
        'year-desc must place missing/unparseable dates last (0) and tie-break by descending index'
    );

    // year-asc: 2010 (id 6) < 2018 tie (id 4 idx 3 > id 1 idx 0) < 2022 (id 3) < 9999 tie (id 5 idx 4 > id 2 idx 1)
    setSort('year-asc');
    assert.deepEqual(
        context.filterAndSortProfileItems(items, 'watchlist', savedRatings).entries.map(e => e.item.id),
        [6, 4, 1, 3, 5, 2],
        'year-asc must place missing/unparseable dates last (9999) and tie-break by descending index'
    );

    // rating-desc: 10 (id 4) > 8 tie (id 3 idx 2 > id 1 idx 0) > 6 (id 2) > -1 tie (id 6 idx 5 > id 5 idx 4)
    setSort('rating-desc');
    assert.deepEqual(
        context.filterAndSortProfileItems(items, 'watchlist', savedRatings).entries.map(e => e.item.id),
        [4, 3, 1, 2, 6, 5],
        'rating-desc must place unrated items last (-1) and tie-break by descending index'
    );

    // rating-asc: 6 (id 2) < 8 tie (id 3 idx 2 > id 1 idx 0) < 10 (id 4) < 999 tie (id 6 idx 5 > id 5 idx 4)
    setSort('rating-asc');
    assert.deepEqual(
        context.filterAndSortProfileItems(items, 'watchlist', savedRatings).entries.map(e => e.item.id),
        [2, 3, 1, 4, 6, 5],
        'rating-asc must place unrated items last (999) and tie-break by descending index'
    );

    // title-asc: Turkish alphabet order C < Ç < I < İ < Ö < Ş
    setSort('title-asc');
    const expectedTurkishOrder = [6, 2, 3, 4, 5, 1];
    assert.deepEqual(
        context.filterAndSortProfileItems(items, 'watchlist', savedRatings).entries.map(e => e.item.id),
        expectedTurkishOrder,
        'title-asc must follow Turkish collation order'
    );

    // default ('recent'): descending original index
    setSort('recent');
    assert.deepEqual(
        context.filterAndSortProfileItems(items, 'watchlist', savedRatings).entries.map(e => e.item.id),
        [6, 5, 4, 3, 2, 1],
        'default sort must order by descending original index'
    );

    // Turkish collation fallback when Intl.Collator is unavailable
    const { context: fallbackContext } = loadProfileSortVm({ intlImpl: undefined });
    vm.runInContext(`profileListState.watchlist.sort = 'title-asc';`, fallbackContext);
    assert.deepEqual(
        fallbackContext.filterAndSortProfileItems(items, 'watchlist', savedRatings).entries.map(e => e.item.id),
        expectedTurkishOrder,
        'title-asc must fall back cleanly to localeCompare when Intl.Collator is unavailable'
    );

    // localStorage.getItem throwing inside getProfileItemScore falls back to vote_average / 0
    const { context: throwingContext } = loadProfileSortVm({
        localStorageImpl: {
            getItem: () => { throw new Error('storage blocked'); },
            setItem: () => {}
        }
    });
    vm.runInContext(`profileListState.watchlist.sort = 'score-desc';`, throwingContext);
    const throwingItems = [
        { id: 10, media_type: 'movie', title: 'A', imdb_id: 'tt1111111', vote_average: 6.5 },
        { id: 11, media_type: 'movie', title: 'B', imdb_id: 'tt2222222', vote_average: 8.2 },
        { id: 12, media_type: 'movie', title: 'C', imdb_id: 'tt3333333' }
    ];
    assert.deepEqual(
        throwingContext.filterAndSortProfileItems(throwingItems, 'watchlist', {}).entries.map(e => e.item.id),
        [11, 10, 12],
        'score-desc must fall back to vote_average or 0 when localStorage.getItem throws'
    );

    // O(N) localStorage.getItem call-count assertion on score-desc
    const itemCount = 120;
    const scoreStore = new Map();
    const bulkItems = [];
    for (let i = 0; i < itemCount; i++) {
        const imdbId = `tt${String(1000000 + i).padStart(7, '0')}`;
        const score = (((i * 37) % 85) + 15) / 10;
        scoreStore.set('imdb_' + imdbId, score.toFixed(1));
        bulkItems.push({
            id: i + 1,
            media_type: i % 2 === 0 ? 'movie' : 'tv',
            title: i % 2 === 0 ? `Film ${i}` : undefined,
            name: i % 2 === 1 ? `Dizi ${i}` : undefined,
            imdb_id: imdbId,
            vote_average: 5.0
        });
    }
    let getItemCalls = 0;
    const { context: countingContext } = loadProfileSortVm({
        localStorageImpl: {
            getItem: key => {
                getItemCalls += 1;
                return scoreStore.has(key) ? scoreStore.get(key) : null;
            },
            setItem: (key, value) => scoreStore.set(String(key), String(value))
        }
    });
    vm.runInContext(`profileListState.watchlist.sort = 'score-desc';`, countingContext);
    const bulkResult = countingContext.filterAndSortProfileItems(bulkItems, 'watchlist', {});
    assert.equal(bulkResult.entries.length, itemCount);
    assert.ok(
        getItemCalls <= itemCount,
        `score-desc must perform at most N (${itemCount}) localStorage.getItem calls, got ${getItemCalls}`
    );
    assert.equal(getItemCalls, itemCount, 'score-desc should read each un-inlined IMDb key exactly once');
    for (let i = 1; i < bulkResult.entries.length; i++) {
        const prev = bulkResult.entries[i - 1];
        const curr = bulkResult.entries[i];
        const prevScore = Number(scoreStore.get('imdb_' + prev.item.imdb_id));
        const currScore = Number(scoreStore.get('imdb_' + curr.item.imdb_id));
        assert.ok(
            prevScore > currScore || (prevScore === currScore && prev.index > curr.index),
            'score-desc output must stay strictly sorted with descending index tie-breaking'
        );
    }
}

async function runBrowserTests() {
    const cspHeader = getCspHeader();
    const discoverRequests = [];
    const providerRequests = [];
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/.netlify/functions/tmdb') {
            const requestPath = url.searchParams.get('path') || '';
            if (requestPath.includes('/watch/providers')) {
                const id = Number(requestPath.match(/\/(\d+)\/watch\/providers/)?.[1]);
                providerRequests.push(id);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(providerResponse(id)));
            }
            if (requestPath.includes('/discover/movie')) {
                discoverRequests.push(requestPath);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ total_pages: 1, results: [] }));
            }
            if (/\/(?:movie|tv)\/\d+/.test(requestPath)) {
                const [, mediaType, rawId] = requestPath.match(/\/(movie|tv)\/(\d+)/) || [];
                const id = Number(rawId);
                const titleById = { 1101: 'Netflix Filmi A', 1102: 'Dizi Disney', 1103: 'Netflix Filmi B' };
                const common = {
                    id,
                    media_type: mediaType,
                    overview: 'Test açıklaması',
                    poster_path: null,
                    backdrop_path: null,
                    vote_average: 7.5,
                    genres: [],
                    credits: { cast: [], crew: [] },
                    recommendations: { results: [] },
                    similar: { results: [] },
                    videos: { results: [] }
                };
                const item = mediaType === 'tv'
                    ? { ...common, name: titleById[id] || 'Test Dizi', first_air_date: '2020-01-01', seasons: [] }
                    : { ...common, title: titleById[id] || 'Test Film', release_date: '2020-01-01', runtime: 100 };
                res.writeHead(200, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify(item));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ results: [], total_pages: 1 }));
        }
        if (url.pathname === '/.netlify/functions/omdb') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ imdbRating: '8.0' }));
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
    });

    let browser;
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const origin = `http://127.0.0.1:${server.address().port}`;
        browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 900 });
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        page.on('request', request => {
            const requestUrl = new URL(request.url());
            if (requestUrl.origin === origin || requestUrl.protocol === 'data:' || requestUrl.protocol === 'blob:') {
                return request.continue();
            }
            return request.abort();
        });
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        await page.evaluateOnNewDocument(() => {
            window.__cspViolations = [];
            document.addEventListener('securitypolicyviolation', event => {
                window.__cspViolations.push(event.violatedDirective);
            });
            localStorage.setItem('watchlist', JSON.stringify([
                { id: 1101, media_type: 'movie', title: 'Netflix Filmi A', release_date: '2020-01-01' },
                { id: 1102, media_type: 'tv', name: 'Dizi Disney', first_air_date: '2021-01-01' },
                { id: 1103, media_type: 'movie', title: 'Netflix Filmi B', release_date: '2022-01-01' }
            ]));
            localStorage.setItem('userSubscribedProviders', JSON.stringify([]));
        });
        await page.goto(`${origin}/#profile`, {
            waitUntil: 'load',
            timeout: 30000
        });
        await page.waitForSelector('#watchlist-provider-select', { visible: true, timeout: 15000 });
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 3, {
            timeout: 10000
        });

        assert.equal(await page.$$eval('#watchlist-grid .movie-card', cards => cards.length), 3);
        // The three visible cards request their own providers; count only after those have arrived
        for (let i = 0; i < 100 && providerRequests.length < 3; i += 1) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        const providerRequestCountBeforeSubscribedFilter = providerRequests.length;
        await page.select('#watchlist-provider-select', 'subscribed');
        await page.waitForFunction(() =>
            document.querySelector('#watchlist-provider-scan-status')?.textContent.includes('Abonelik seçilmedi')
        );
        assert.equal(await page.$$eval('#watchlist-grid .movie-card', cards => cards.length), 0);
        assert.equal(
            providerRequests.length,
            providerRequestCountBeforeSubscribedFilter,
            'No provider requests should run without selected subscriptions'
        );

        await page.evaluate(() => localStorage.setItem('userSubscribedProviders', JSON.stringify([8])));
        await page.select('#watchlist-provider-select', 'all');
        await page.select('#watchlist-provider-select', 'subscribed');
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 1, {
            timeout: 8000
        });
        assert.equal(await page.$eval('#watchlist-grid .movie-card', card => card.dataset.mediaId), '1101');

        await page.select('#watchlist-provider-select', 'available');
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 2);
        await page.select('#watchlist-provider-select', '8');
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 2);
        await page.waitForFunction(() =>
            document.querySelector('#watchlist-provider-scan-status')?.textContent.includes('Tüm listedeki platformlar tarandı')
        );
        assert.ok(providerRequests.includes(1102), 'Uncached watchlist entries should be scanned');
        assert.equal(await page.$eval('#watchlist-filter-reset-btn', el => el.hidden), false);
        assert.equal(
            await page.$eval('#watchlist-filter-count', el => el.textContent.trim()),
            '2 / 3 yapım eşleşti'
        );
        assert.deepEqual(
            await page.$$eval('.profile-toolbar-pill[data-profile-section="watchlist"]', buttons =>
                buttons.map(button => button.textContent.trim())
            ),
            ['Tümü (2)', 'Filmler (2)', 'Diziler (0)']
        );

        await page.click('#watchlist-filter-reset-btn');
        assert.equal(await page.$eval('#watchlist-provider-select', el => el.value), 'all');
        assert.equal(await page.$eval('#watchlist-provider-scan-bar', el => el.hidden), true);
        assert.equal(await page.$$eval('#watchlist-grid .movie-card', cards => cards.length), 3);

        await page.select('#watchlist-provider-select', '8');
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 2);
        await page.evaluate(() => {
            window.alert = () => { throw new Error('alert must not be used'); };
            const search = document.getElementById('watchlist-search-input');
            search.value = 'Does not exist';
            search.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 0);
        await page.click('#watchlist-pick-random-btn');
        assert.match(
            await page.$eval('#watchlist-share-status', el => el.textContent),
            /Mevcut filtreye uygun seçilebilecek yapım yok/
        );
        await page.evaluate(() => {
            const search = document.getElementById('watchlist-search-input');
            search.value = '';
            search.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 2);

        await page.setViewport({ width: 390, height: 844 });
        await page.evaluate(() => document.body.classList.add('light-theme'));
        const mobileLayout = await page.evaluate(() => {
            const toolbar = document.querySelector('.profile-list-toolbar');
            const scanBar = document.getElementById('watchlist-provider-scan-bar');
            const box = element => {
                const rect = element.getBoundingClientRect();
                return { left: rect.left, right: rect.right, width: rect.width };
            };
            return {
                documentWidth: document.documentElement.scrollWidth,
                viewportWidth: document.documentElement.clientWidth,
                toolbar: box(toolbar),
                scanBar: box(scanBar),
                lightTheme: document.body.classList.contains('light-theme')
            };
        });
        assert.equal(mobileLayout.lightTheme, true);
        assert.equal(mobileLayout.documentWidth, mobileLayout.viewportWidth, '390px light-theme layout must not overflow');
        assert.ok(mobileLayout.toolbar.left >= 0 && mobileLayout.toolbar.right <= 390);
        assert.ok(mobileLayout.scanBar.left >= 0 && mobileLayout.scanBar.right <= 390);
        await page.setViewport({ width: 1280, height: 900 });

        await page.click('.profile-toolbar-pill[data-profile-section="watchlist"][data-profile-media="movie"]');
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 2);
        await page.evaluate(() => {
            const search = document.getElementById('watchlist-search-input');
            search.value = 'Netflix Filmi B';
            search.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 1);
        // The modal re-centres while details load; click only once the button has stopped moving
        const clickNextRandom = async () => {
            await page.evaluate(async () => {
                const button = document.getElementById('next-random-btn');
                const deadline = performance.now() + 5000;
                let lastTop = null;
                for (let steady = 0; steady < 5 && performance.now() < deadline;) {
                    await new Promise(resolve => setTimeout(resolve, 40));
                    const top = button.getBoundingClientRect().top;
                    steady = top === lastTop ? steady + 1 : 0;
                    lastTop = top;
                }
            });
            await page.click('#next-random-btn');
        };
        const originIndex = await page.evaluate(() => history.state?.filmRehberiRouter?.index ?? 0);
        const waitForPickedDetails = async (selection, previousTitle = null) => {
            const pickedTitle = selection.replace('Seçilen yapım: ', '');
            await page.waitForFunction((expectedTitle, oldTitle) => {
                const title = document.getElementById('details-title')?.textContent || '';
                return document.getElementById('details-modal')?.classList.contains('active') &&
                    title.includes(expectedTitle) &&
                    (!oldTitle || title !== oldTitle);
            }, {}, pickedTitle, previousTitle);
        };
        await page.click('#watchlist-pick-random-btn');
        await page.waitForSelector('#details-modal.active', { timeout: 10000 });
        await page.waitForFunction(() => document.getElementById('random-next-container')?.style.display === 'block');
        const firstPick = await page.$eval('#watchlist-share-status', el => el.textContent);
        assert.equal(firstPick, 'Seçilen yapım: Netflix Filmi B', 'Search and movie filters must constrain random selection');
        await waitForPickedDetails(firstPick);
        await page.evaluate(() => {
            profileListState.watchlist.query = '';
            const search = document.getElementById('watchlist-search-input');
            search.value = '';
            renderProfileCollectionSection('watchlist');
        });
        await clickNextRandom();
        await page.waitForFunction(first => {
            const status = document.getElementById('watchlist-share-status')?.textContent || '';
            return status.startsWith('Seçilen yapım:') && status !== first;
        }, { timeout: 10000 }, firstPick);
        const secondPick = await page.$eval('#watchlist-share-status', el => el.textContent);
        assert.match(secondPick, /^Seçilen yapım: Netflix Filmi [AB]$/);
        assert.notEqual(secondPick, firstPick);
        await waitForPickedDetails(secondPick);
        const secondDetailTitle = await page.$eval('#details-title', el => el.textContent);
        const secondPickIndex = await page.evaluate(() => history.state?.filmRehberiRouter?.index ?? 0);

        await clickNextRandom();
        await page.waitForFunction(previous => {
            const status = document.getElementById('watchlist-share-status')?.textContent || '';
            return status.startsWith('Seçilen yapım:') && status !== previous;
        }, { timeout: 10000 }, secondPick);
        const thirdPick = await page.$eval('#watchlist-share-status', el => el.textContent);
        await waitForPickedDetails(thirdPick, secondDetailTitle);
        assert.ok(
            await page.evaluate(origin => history.state?.filmRehberiRouter?.index >= origin + 2, originIndex),
            'Chained watchlist picks must add movie entries to history'
        );

        await page.goBack({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(previousTitle =>
            /\/(?:film|dizi)\//.test(window.location.pathname) &&
            document.getElementById('details-modal')?.classList.contains('active') &&
            document.getElementById('details-title')?.textContent === previousTitle,
        {}, secondDetailTitle);
        assert.ok(
            await page.evaluate(index => history.state?.filmRehberiRouter?.index === index, secondPickIndex),
            'Browser Back must step back one movie in the chain'
        );

        let currentPick = await page.$eval('#watchlist-share-status', el => el.textContent);
        await clickNextRandom();
        await page.waitForFunction(previous => {
            const status = document.getElementById('watchlist-share-status')?.textContent || '';
            return status.startsWith('Seçilen yapım:') && status !== previous;
        }, { timeout: 10000 }, currentPick);
        currentPick = await page.$eval('#watchlist-share-status', el => el.textContent);
        const indexAfterNext = await page.evaluate(() => history.state?.filmRehberiRouter?.index ?? 0);
        if (indexAfterNext < originIndex + 2) {
            await clickNextRandom();
            await page.waitForFunction((previous, origin) => {
                const status = document.getElementById('watchlist-share-status')?.textContent || '';
                return status.startsWith('Seçilen yapım:') &&
                    status !== previous &&
                    history.state?.filmRehberiRouter?.index >= origin + 2;
            }, { timeout: 10000 }, currentPick, originIndex);
        }
        assert.ok(
            await page.evaluate(origin => history.state?.filmRehberiRouter?.index >= origin + 2, originIndex),
            'The close-button check must be at least two movie entries beyond the origin'
        );
        await page.click('#details-modal .close-btn');
        await page.waitForFunction(() =>
            window.location.pathname === '/profilim' &&
            !document.getElementById('details-modal')?.classList.contains('active'),
        { timeout: 10000 });

        await page.click('#watchlist-pick-random-btn');
        await page.waitForSelector('#details-modal.active', { timeout: 10000 });
        await page.waitForFunction(() => document.getElementById('random-next-container')?.style.display === 'block');
        await clickNextRandom();
        await page.waitForFunction(() =>
            document.getElementById('details-modal')?.classList.contains('active') &&
            /\/(?:film|dizi)\//.test(window.location.pathname)
        );
        const backdrop = await page.$('#details-modal');
        const backdropBounds = await backdrop.boundingBox();
        assert.ok(backdropBounds && backdropBounds.width > 10 && backdropBounds.height > 10);
        await page.mouse.click(backdropBounds.x + 5, backdropBounds.y + 5);
        await page.waitForFunction(() =>
            window.location.pathname === '/profilim' &&
            !document.getElementById('details-modal')?.classList.contains('active'),
        { timeout: 10000 });
        assert.equal(discoverRequests.length, 0, 'Watchlist next-pick must not call TMDB discover');

        await new Promise(resolve => setTimeout(resolve, 100));
        assert.deepEqual(pageErrors, [], 'Browser page errors must remain empty');
        assert.deepEqual(await page.evaluate(() => window.__cspViolations), [], 'CSP violations must remain empty');
    } finally {
        if (browser) await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
}

(async () => {
    await runUnitTests();
    console.log('✓ Provider cache unit tests passed.');
    runProfileSortUnitTests();
    console.log('✓ Profile sort precomputation unit tests passed.');
    await runBrowserTests();
    console.log('✓ Watchlist filter and random-pick browser tests passed.');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
