const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const puppeteer = require('puppeteer');
const { toTmdbApiUrl } = require('./helpers/tmdb-proxy-shim');

const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

const PIXEL = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
);

function buildMovies(baseId, count, prefix = 'Film') {
    const list = [];
    for (let i = 1; i <= count; i++) {
        list.push({
            id: baseId + i,
            media_type: 'movie',
            title: `${prefix} ${i}`,
            poster_path: `/poster-${baseId + i}.jpg`,
            popularity: 1000 - i,
            vote_average: 7.4 + (i % 10) * 0.1,
            vote_count: 400 + i,
            release_date: `202${i % 5}-06-15`,
            genre_ids: [18, 28],
            order: i - 1
        });
    }
    return list;
}

async function runNoIntersectionObserverFallbackUnitTest() {
    const requestedUrls = [];
    let getBoundingClientRectCalls = 0;
    const provFilename = require.resolve('../js/runtime/providers.js');

    const ctx = vm.createContext({
        window: { innerHeight: 900, innerWidth: 1440 },
        document: {
            documentElement: { clientHeight: 900, clientWidth: 1440 },
            querySelectorAll: () => [],
            getElementById: () => null
        },
        BASE_URL: 'https://api.themoviedb.org/3',
        IMAGE_BASE: 'https://image.tmdb.org/t/p/w500',
        AbortController,
        DOMException,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        queueMicrotask,
        normalizeTmdbId: v => Number(v) || null,
        normalizeMediaType: (v, f) => (v === 'movie' || v === 'tv' ? v : f || null),
        inferItemMediaType: (_it, f) => f || 'movie',
        getSafeTmdbImageUrl: p => p || '/assets/placeholder.svg',
        isRouteContextCurrent: () => true,
        parseRoute: () => ({ page: 'search' }),
        isMyPlatformsModeActive: () => false,
        getSubscribedProviderIds: () => [],
        escapeHtml: v => String(v ?? ''),
        escapeAttr: v => String(v ?? ''),
        localStorage: { getItem: () => null, setItem: () => {} },
        fetch: async url => {
            requestedUrls.push(url);
            return {
                ok: true,
                status: 200,
                headers: { get: () => null },
                json: async () => ({
                    results: { TR: { flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/nf.png' }] } }
                })
            };
        }
    });

    vm.runInContext(fs.readFileSync(provFilename, 'utf8'), ctx, { filename: provFilename });

    const offscreenEl = {
        isConnected: true,
        getBoundingClientRect() {
            getBoundingClientRectCalls++;
            return { top: 4000, bottom: 4200, left: 0, right: 200, width: 200, height: 200 };
        }
    };
    const visibleEl = {
        isConnected: true,
        getBoundingClientRect() {
            getBoundingClientRectCalls++;
            return { top: 100, bottom: 300, left: 0, right: 200, width: 200, height: 200 };
        }
    };

    const p1 = ctx.enqueueProviderFetch(
        'movie:901',
        'https://api.themoviedb.org/3/movie/901/watch/providers',
        [offscreenEl],
        null
    );
    const p2 = ctx.enqueueProviderFetch(
        'movie:902',
        'https://api.themoviedb.org/3/movie/902/watch/providers',
        [visibleEl],
        null
    );

    await Promise.all([p1, p2]);
    assert.ok(
        getBoundingClientRectCalls >= 2,
        `Expected synchronous getBoundingClientRect fallback when IntersectionObserver is unavailable, got ${getBoundingClientRectCalls}`
    );
    assert.equal(
        requestedUrls[0],
        'https://api.themoviedb.org/3/movie/902/watch/providers',
        `Expected visible card (902) to be fetched before offscreen card (901) in fallback mode, got order: ${requestedUrls.join(', ')}`
    );
    console.log('[PASS] 7. No-IntersectionObserver fallback preserves synchronous visibility prioritization');
}

async function getCdpLayoutCount(cdp) {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const metric = metrics.find(m => m.name === 'LayoutCount');
    return metric ? metric.value : 0;
}

async function runBrowserTests() {
    let server;
    let browser;

    const actorCredits = buildMovies(60000, 40, 'Oyuncu Filmi');
    const searchMovies = buildMovies(70000, 20, 'Arama Filmi');
    const homeMovies = buildMovies(80000, 20, 'Ana Sayfa Filmi');
    const providerRequestOrder = [];

    try {
        server = http.createServer((req, res) => {
            const urlPath = req.url.split('?')[0].split('#')[0];
            const isSpaRoute =
                urlPath === '/' ||
                urlPath.startsWith('/oyuncu/') ||
                urlPath.startsWith('/actor/') ||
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
        const cdp = await page.createCDPSession();
        await cdp.send('Performance.enable');

        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(String(err)));

        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);

        page.on('request', request => {
            const rawUrl = request.url();
            const url = toTmdbApiUrl(rawUrl);

            const respondJson = body => {
                request.respond({
                    status: 200,
                    headers: { 'Access-Control-Allow-Origin': '*' },
                    contentType: 'application/json',
                    body: JSON.stringify(body)
                }).catch(() => {});
            };

            if (rawUrl.startsWith(localOrigin) && !rawUrl.includes('/.netlify/functions/')) {
                request.continue();
                return;
            }

            if (rawUrl.includes('target=image') || url.includes('image.tmdb.org')) {
                request.respond({
                    status: 200,
                    headers: { 'Access-Control-Allow-Origin': '*' },
                    contentType: 'image/png',
                    body: PIXEL
                }).catch(() => {});
                return;
            }

            if (url.includes('cdnjs.cloudflare.com') || url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
                request.respond({ status: 200, contentType: 'text/css', body: '' }).catch(() => {});
                return;
            }

            if (url.includes('/3/genre/')) {
                respondJson({ genres: [{ id: 18, name: 'Dram' }, { id: 28, name: 'Aksiyon' }] });
                return;
            }

            if (url.includes('/3/person/999')) {
                respondJson({
                    id: 999,
                    name: 'Reflow Test Oyuncusu',
                    biography: 'Reflow testi biyografi.',
                    birthday: '1982-03-10',
                    place_of_birth: 'İstanbul',
                    profile_path: '/actor-999.jpg',
                    known_for_department: 'Acting',
                    combined_credits: { cast: actorCredits, crew: [] }
                });
                return;
            }

            if (url.includes('/3/search/multi') || url.includes('/3/search/movie')) {
                respondJson({ page: 1, total_pages: 1, results: searchMovies });
                return;
            }

            if (
                url.includes('/3/trending/') ||
                url.includes('/3/movie/now_playing') ||
                url.includes('/3/movie/upcoming') ||
                url.includes('/3/discover/')
            ) {
                respondJson({ page: 1, total_pages: 1, results: homeMovies });
                return;
            }

            const providerMatch = url.match(/\/3\/(movie|tv)\/(\d+)\/watch\/providers/);
            if (providerMatch) {
                const movieId = Number(providerMatch[2]);
                providerRequestOrder.push(movieId);
                setTimeout(() => {
                    respondJson({
                        id: movieId,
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
                    });
                }, 15);
                return;
            }

            respondJson({ page: 1, total_pages: 1, results: [] });
        });

        await page.evaluateOnNewDocument(() => {
            window.__reflowProbe = {
                active: false,
                dirtyDom: false,
                insertAdjacentCallsOnSearchResults: 0,
                replaceChildrenOnPreHydrated: 0,
                replaceChildrenTotal: 0,
                syncRectCalls: 0,
                forcedReflows: 0,
                ioObserved: 0,
                ioUnobserved: 0,
                reset() {
                    this.dirtyDom = false;
                    this.insertAdjacentCallsOnSearchResults = 0;
                    this.replaceChildrenOnPreHydrated = 0;
                    this.replaceChildrenTotal = 0;
                    this.syncRectCalls = 0;
                    this.forcedReflows = 0;
                    this.ioObserved = 0;
                    this.ioUnobserved = 0;
                }
            };

            const origInsertAdjacentHTML = Element.prototype.insertAdjacentHTML;
            Element.prototype.insertAdjacentHTML = function (position, text) {
                if (window.__reflowProbe.active) {
                    window.__reflowProbe.dirtyDom = true;
                    if (this.id === 'search-results') {
                        window.__reflowProbe.insertAdjacentCallsOnSearchResults++;
                    }
                }
                return origInsertAdjacentHTML.call(this, position, text);
            };

            const origInnerHtmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
            if (origInnerHtmlDesc && origInnerHtmlDesc.set) {
                Object.defineProperty(Element.prototype, 'innerHTML', {
                    configurable: true,
                    get() {
                        return origInnerHtmlDesc.get.call(this);
                    },
                    set(val) {
                        if (window.__reflowProbe.active) {
                            window.__reflowProbe.dirtyDom = true;
                        }
                        return origInnerHtmlDesc.set.call(this, val);
                    }
                });
            }

            const origReplaceChildren = Element.prototype.replaceChildren;
            Element.prototype.replaceChildren = function (...nodes) {
                if (window.__reflowProbe.active && this.classList && this.classList.contains('providers-container')) {
                    window.__reflowProbe.dirtyDom = true;
                    window.__reflowProbe.replaceChildrenTotal++;
                    if (this.hasAttribute('data-providers-hydrated')) {
                        window.__reflowProbe.replaceChildrenOnPreHydrated++;
                    }
                }
                return origReplaceChildren.apply(this, nodes);
            };

            const origGetRect = Element.prototype.getBoundingClientRect;
            Element.prototype.getBoundingClientRect = function () {
                if (window.__reflowProbe.active && this.classList && this.classList.contains('providers-container')) {
                    window.__reflowProbe.syncRectCalls++;
                    if (window.__reflowProbe.dirtyDom) {
                        window.__reflowProbe.forcedReflows++;
                        window.__reflowProbe.dirtyDom = false;
                    }
                }
                return origGetRect.call(this);
            };

            const origObserve = IntersectionObserver.prototype.observe;
            IntersectionObserver.prototype.observe = function (target) {
                if (window.__reflowProbe.active && target?.classList?.contains('providers-container')) {
                    window.__reflowProbe.ioObserved++;
                }
                return origObserve.call(this, target);
            };

            const origUnobserve = IntersectionObserver.prototype.unobserve;
            IntersectionObserver.prototype.unobserve = function (target) {
                if (window.__reflowProbe.active && target?.classList?.contains('providers-container')) {
                    window.__reflowProbe.ioUnobserved++;
                }
                return origUnobserve.call(this, target);
            };
        });

        // ------------------------------------------------------------------
        // 1. #actor initial render (20 cards) & Load More (20 cards)
        // ------------------------------------------------------------------
        await page.goto(`${localOrigin}/`, { waitUntil: 'load' });
        await page.evaluate(() => loadRuntimeScript('actor'));

        await page.evaluate(() => {
            providerDataCache.clear();
            providerDataCacheTimestamps.clear();
            localStorage.removeItem(PROVIDER_PERSIST_STORAGE_KEY);
            window.__reflowProbe.reset();
            window.__reflowProbe.active = true;
        });
        const actorLayoutBefore = await getCdpLayoutCount(cdp);

        await page.evaluate(() => {
            navigate('actor/999');
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20,
            { timeout: 10000 }
        );
        const actorInitialMetrics = await page.evaluate(() => ({ ...window.__reflowProbe }));
        const actorLayoutAfter = await getCdpLayoutCount(cdp);
        const actorLayoutDelta = actorLayoutAfter - actorLayoutBefore;

        assert.equal(
            actorInitialMetrics.insertAdjacentCallsOnSearchResults,
            1,
            `Expected 1 batched insertAdjacentHTML call on #actor initial render, got ${actorInitialMetrics.insertAdjacentCallsOnSearchResults}`
        );
        assert.equal(
            actorInitialMetrics.syncRectCalls,
            0,
            `Expected 0 synchronous getBoundingClientRect calls on #actor initial render, got ${actorInitialMetrics.syncRectCalls}`
        );
        assert.equal(
            actorInitialMetrics.forcedReflows,
            0,
            `Expected 0 write-to-read forced reflows on #actor initial render, got ${actorInitialMetrics.forcedReflows}`
        );

        // Wait for above-the-fold provider logos to finish loading on actor page
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .provider-logo').length >= 4,
            { timeout: 10000 }
        );
        if (process.env.CAPTURE_REFLOW_SCREENSHOTS) {
            await page.screenshot({ path: '/tmp/actor-grid-verified.png', fullPage: false });
        }

        // Load More (next 20 cards) — run before scrolling so infinite scroll does not pre-trigger page 2
        await page.evaluate(() => {
            window.__reflowProbe.reset();
            window.__reflowProbe.active = true;
        });
        const loadMoreLayoutBefore = await getCdpLayoutCount(cdp);
        await page.evaluate(() => {
            document.getElementById('loadMoreBtn').click();
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 40,
            { timeout: 10000 }
        );
        const loadMoreMetrics = await page.evaluate(() => ({ ...window.__reflowProbe }));
        const loadMoreLayoutDelta = (await getCdpLayoutCount(cdp)) - loadMoreLayoutBefore;

        assert.equal(
            loadMoreMetrics.insertAdjacentCallsOnSearchResults,
            1,
            `Expected 1 batched insertAdjacentHTML call on #actor Load More, got ${loadMoreMetrics.insertAdjacentCallsOnSearchResults}`
        );
        assert.equal(
            loadMoreMetrics.syncRectCalls,
            0,
            `Expected 0 synchronous getBoundingClientRect calls on #actor Load More, got ${loadMoreMetrics.syncRectCalls}`
        );
        assert.equal(
            loadMoreMetrics.forcedReflows,
            0,
            `Expected 0 write-to-read forced reflows on #actor Load More, got ${loadMoreMetrics.forcedReflows}`
        );
        assert.ok(
            loadMoreLayoutDelta <= 2,
            `Expected CDP LayoutCount delta <= 2 on #actor Load More, got ${loadMoreLayoutDelta}`
        );

        // Scroll through all 40 actor cards to confirm deferred provider hydration completes
        await page.evaluate(async () => {
            window.__reflowProbe.active = false;
            const cards = document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)');
            for (let i = 0; i < cards.length; i += 4) {
                cards[i].scrollIntoView({ behavior: 'instant', block: 'center' });
                await new Promise(r => setTimeout(r, 40));
            }
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .provider-logo').length >= 40,
            { timeout: 10000 }
        );
        console.log(
            `[PASS] 1. #actor initial & Load More: insertAdjacentHTML=1/page, syncRect=0, forcedReflows=0, LayoutCountDelta=${actorLayoutDelta}/${loadMoreLayoutDelta}`
        );

        // ------------------------------------------------------------------
        // 2. #search mixed 20-card grid (10 cached, 10 uncached)
        // ------------------------------------------------------------------
        await page.evaluate(() => {
            providerDataCache.clear();
            providerDataCacheTimestamps.clear();
            localStorage.removeItem(PROVIDER_PERSIST_STORAGE_KEY);
            // Pre-cache first 10 search movies (70001..70010)
            for (let id = 70001; id <= 70010; id++) {
                setCachedProviderData(`movie:${id}`, {
                    results: {
                        TR: {
                            flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg' }]
                        }
                    }
                });
            }
            window.__reflowProbe.reset();
            window.__reflowProbe.active = true;
        });

        const searchLayoutBefore = await getCdpLayoutCount(cdp);
        await page.evaluate(() => {
            const input = document.getElementById('searchInput');
            input.value = 'reflowtest';
            searchMovie();
        });
        await page.waitForFunction(
            () => document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)').length === 20,
            { timeout: 10000 }
        );
        const searchMetrics = await page.evaluate(() => ({
            ...window.__reflowProbe,
            preHydratedCount: document.querySelectorAll('#search-results .providers-container[data-providers-hydrated="all"]').length,
            immediateLogoCount: document.querySelectorAll('#search-results .provider-logo').length
        }));
        const searchLayoutDelta = (await getCdpLayoutCount(cdp)) - searchLayoutBefore;

        assert.equal(
            searchMetrics.preHydratedCount,
            10,
            `Expected 10 pre-hydrated containers on mixed #search grid, got ${searchMetrics.preHydratedCount}`
        );
        assert.equal(
            searchMetrics.replaceChildrenOnPreHydrated,
            0,
            `Expected 0 redundant replaceChildren writes on pre-hydrated #search cards, got ${searchMetrics.replaceChildrenOnPreHydrated}`
        );
        assert.equal(
            searchMetrics.syncRectCalls,
            0,
            `Expected 0 synchronous getBoundingClientRect calls on #search, got ${searchMetrics.syncRectCalls}`
        );
        assert.equal(
            searchMetrics.forcedReflows,
            0,
            `Expected 0 write-to-read forced reflows on #search, got ${searchMetrics.forcedReflows}`
        );

        // Scroll through cards so default viewport deferral hydrates offscreen uncached search cards
        await page.evaluate(async () => {
            const cards = document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)');
            for (let i = 0; i < cards.length; i += 4) {
                cards[i].scrollIntoView({ behavior: 'instant', block: 'center' });
                await new Promise(r => setTimeout(r, 40));
            }
        });

        await page.waitForFunction(
            () => {
                const cards = Array.from(document.querySelectorAll('#search-results .movie-card:not(.skeleton-card)'));
                return cards.length >= 20 && cards.slice(0, 20).every(card => Boolean(card.querySelector('.provider-logo')));
            },
            { timeout: 10000 }
        );
        if (process.env.CAPTURE_REFLOW_SCREENSHOTS) {
            await page.screenshot({ path: '/tmp/search-grid-verified.png', fullPage: false });
        }
        console.log(
            `[PASS] 2. #search mixed 20-card grid: preHydrated=${searchMetrics.preHydratedCount}, redundantWrites=0, syncRect=0, forcedReflows=0, fullNavLayoutDelta=${searchLayoutDelta}`
        );

        // ------------------------------------------------------------------
        // 3. #home / mixed 20-card hydration & deferUntilVisible (#profile path)
        // ------------------------------------------------------------------
        const mixedLayoutBefore = await getCdpLayoutCount(cdp);
        const homeAndDeferredMetrics = await page.evaluate(async () => {
            providerDataCache.clear();
            providerDataCacheTimestamps.clear();
            for (let id = 80001; id <= 80010; id++) {
                setCachedProviderData(`movie:${id}`, {
                    results: {
                        TR: {
                            flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg' }]
                        }
                    }
                });
            }

            const host = document.createElement('div');
            host.id = 'reflow-test-mixed-grid';
            host.className = 'movie-grid';
            document.body.appendChild(host);

            const items = [];
            for (let i = 1; i <= 20; i++) {
                items.push({
                    id: 80000 + i,
                    media_type: 'movie',
                    title: `Mixed ${i}`,
                    poster_path: `/p${i}.jpg`,
                    vote_average: 7.5
                });
            }

            window.__reflowProbe.reset();
            window.__reflowProbe.active = true;

            let html = '';
            for (const item of items) {
                html += createMovieCard(item, 'movie', '');
            }
            host.innerHTML = html;
            for (const item of items) {
                fetchAndInjectProviders(item.id, 'movie', item, null, { deferUntilVisible: true });
            }

            const snapshot = {
                ...window.__reflowProbe,
                preHydratedCount: host.querySelectorAll('.providers-container[data-providers-hydrated="all"]').length
            };
            host.remove();
            return snapshot;
        });
        const mixedLayoutDelta = (await getCdpLayoutCount(cdp)) - mixedLayoutBefore;

        assert.equal(homeAndDeferredMetrics.preHydratedCount, 10, 'Expected 10 pre-hydrated cards in mixed deferred grid');
        assert.equal(homeAndDeferredMetrics.replaceChildrenOnPreHydrated, 0, 'Expected 0 redundant replaceChildren writes in mixed deferred grid');
        assert.equal(homeAndDeferredMetrics.syncRectCalls, 0, 'Expected 0 sync getBoundingClientRect calls in deferUntilVisible path');
        assert.equal(homeAndDeferredMetrics.forcedReflows, 0, 'Expected 0 forced reflows in mixed deferred grid');
        assert.ok(
            mixedLayoutDelta <= 2,
            `Expected CDP LayoutCount delta <= 2 on mixed 20-card grid hydration, got ${mixedLayoutDelta}`
        );
        console.log(`[PASS] 3. Mixed 20-card grid & deferUntilVisible: redundantWrites=0, syncRect=0, forcedReflows=0, LayoutCountDelta=${mixedLayoutDelta}`);

        // ------------------------------------------------------------------
        // 4. Visible cards receive priority 1 before offscreen cards on drain
        // ------------------------------------------------------------------
        providerRequestOrder.length = 0;
        await page.evaluate(async () => {
            providerDataCache.clear();
            providerDataCacheTimestamps.clear();

            const wrapper = document.createElement('div');
            wrapper.id = 'priority-test-wrapper';
            wrapper.style.position = 'relative';
            document.body.appendChild(wrapper);

            const promises = [];
            // Enqueue 8 offscreen cards FIRST (positioned at y=6000px)
            for (let i = 1; i <= 8; i++) {
                const id = 91000 + i;
                const el = document.createElement('div');
                el.className = `providers-container providers-movie-${id} providers-${id}`;
                el.dataset.mediaType = 'movie';
                el.style.position = 'absolute';
                el.style.top = `${6000 + i * 100}px`;
                el.style.width = '100px';
                el.style.height = '24px';
                wrapper.appendChild(el);
                promises.push(fetchAndInjectProviders(id, 'movie', null, null, { deferUntilVisible: false }));
            }
            // Enqueue 2 visible cards LAST (positioned at top of viewport)
            for (let i = 1; i <= 2; i++) {
                const id = 92000 + i;
                const el = document.createElement('div');
                el.className = `providers-container providers-movie-${id} providers-${id}`;
                el.dataset.mediaType = 'movie';
                el.style.position = 'fixed';
                el.style.top = `${20 + i * 30}px`;
                el.style.left = '20px';
                el.style.width = '100px';
                el.style.height = '24px';
                wrapper.appendChild(el);
                promises.push(fetchAndInjectProviders(id, 'movie', null, null, { deferUntilVisible: false }));
            }

            await Promise.all(promises);
            wrapper.remove();
        });

        const firstTwoRequested = providerRequestOrder.slice(0, 2);
        assert.ok(
            firstTwoRequested.includes(92001) && firstTwoRequested.includes(92002),
            `Expected visible cards [92001, 92002] to be dispatched first ahead of offscreen cards, got order: ${providerRequestOrder.join(', ')}`
        );
        console.log(`[PASS] 4. Above-the-fold priority preserved: first requests = [${firstTwoRequested.join(', ')}]`);

        // ------------------------------------------------------------------
        // 5. Filter & subscription changes refresh pre-hydrated containers
        // ------------------------------------------------------------------
        const filterRefreshResult = await page.evaluate(async () => {
            const id = 93001;
            setCachedProviderData(`movie:${id}`, {
                results: {
                    TR: {
                        flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg' }]
                    }
                }
            });

            const provSelect = document.getElementById('providerFilter');
            provSelect.value = '0';

            const host = document.createElement('div');
            host.innerHTML = createMovieCard({ id, media_type: 'movie', title: 'Filter Test' }, 'movie', '');
            document.body.appendChild(host);
            const container = host.querySelector('.providers-container');
            const initialAttr = container.getAttribute('data-providers-hydrated');
            const initialLogos = container.querySelectorAll('.provider-logo').length;

            // Change providerFilter to Prime Video (119) — card only has Netflix (8)
            provSelect.value = '119';
            await fetchAndInjectProviders(id, 'movie', null, null);
            const afterPrimeAttr = container.getAttribute('data-providers-hydrated');
            const afterPrimeText = container.textContent.trim();

            // Reset filter back to 0 — should re-render Netflix logo
            provSelect.value = '0';
            await fetchAndInjectProviders(id, 'movie', null, null);
            const afterResetAttr = container.getAttribute('data-providers-hydrated');
            const afterResetLogos = container.querySelectorAll('.provider-logo').length;

            host.remove();
            return { initialAttr, initialLogos, afterPrimeAttr, afterPrimeText, afterResetAttr, afterResetLogos };
        });

        assert.equal(filterRefreshResult.initialAttr, 'all');
        assert.equal(filterRefreshResult.initialLogos, 1);
        assert.equal(filterRefreshResult.afterPrimeAttr, 'f:119');
        assert.equal(filterRefreshResult.afterPrimeText, 'Seçili platformda yayını yok');
        assert.equal(filterRefreshResult.afterResetAttr, 'all');
        assert.equal(filterRefreshResult.afterResetLogos, 1);
        console.log('[PASS] 5. Filter changes accurately refresh pre-hydrated provider containers');

        // ------------------------------------------------------------------
        // 6. Route abort cleans up IntersectionObserver registrations
        // ------------------------------------------------------------------
        const abortCleanupResult = await page.evaluate(() => {
            providerDataCache.clear();
            providerDataCacheTimestamps.clear();

            const host = document.createElement('div');
            host.style.position = 'relative';
            document.body.appendChild(host);

            window.__reflowProbe.reset();
            window.__reflowProbe.active = true;

            const controller = new AbortController();
            const routeContext = { signal: controller.signal };

            for (let i = 1; i <= 4; i++) {
                const id = 94000 + i;
                const el = document.createElement('div');
                el.className = `providers-container providers-movie-${id} providers-${id}`;
                el.dataset.mediaType = 'movie';
                el.style.position = 'absolute';
                el.style.top = '8000px';
                el.style.width = '100px';
                el.style.height = '24px';
                host.appendChild(el);

                // Mix normal and deferUntilVisible registrations
                fetchAndInjectProviders(id, 'movie', null, routeContext, i <= 2 ? { deferUntilVisible: true } : null);
            }

            const observedBeforeAbort = window.__reflowProbe.ioObserved;
            controller.abort();
            const unobservedAfterAbort = window.__reflowProbe.ioUnobserved;

            host.remove();
            return { observedBeforeAbort, unobservedAfterAbort };
        });

        assert.equal(
            abortCleanupResult.observedBeforeAbort,
            4,
            `Expected 4 IntersectionObserver registrations before abort, got ${abortCleanupResult.observedBeforeAbort}`
        );
        assert.equal(
            abortCleanupResult.unobservedAfterAbort,
            4,
            `Expected all 4 IntersectionObserver registrations to be unobserved on route abort, got ${abortCleanupResult.unobservedAfterAbort}`
        );
        console.log('[PASS] 6. Route abort cleans up all IntersectionObserver registrations (0 leaks)');

        assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join(' | ')}`);
    } finally {
        if (browser) await browser.close();
        if (server) server.close();
    }
}

(async () => {
    try {
        await runBrowserTests();
        await runNoIntersectionObserverFallbackUnitTest();
        console.log('All provider hydration reflow regression tests PASSED!');
        process.exit(0);
    } catch (err) {
        console.error('[FAIL]', err);
        process.exit(1);
    }
})();
