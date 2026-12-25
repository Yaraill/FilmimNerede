const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const puppeteer = require('puppeteer');

const ROOT_DIR = path.resolve(__dirname, '..');
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png'
};
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const MOVIE = {
    id: 550, media_type: 'movie', title: 'Lazy Film', overview: 'Test', release_date: '1999-10-15',
    poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg', vote_average: 8.4, vote_count: 1000, genre_ids: [18]
};

function createServer(state) {
    return http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        const sendJson = body => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        if (url.pathname === '/.netlify/functions/omdb') return sendJson({ imdbRating: '8.8' });
        if (url.pathname === '/.netlify/functions/tmdb') {
            if (url.searchParams.get('target') === 'image') {
                res.writeHead(200, { 'Content-Type': 'image/png' });
                return res.end(PIXEL);
            }
            const upstream = new URL(url.searchParams.get('path') || '/', 'https://api.themoviedb.org');
            if (upstream.pathname === '/3/movie/550') {
                state.detailRequests++;
                return sendJson({
                    ...MOVIE, imdb_id: 'tt0137523', external_ids: { imdb_id: 'tt0137523' }, runtime: 139,
                    genres: [{ id: 18, name: 'Dram' }], videos: { results: [] }, recommendations: { results: [] },
                    credits: { cast: [], crew: [] }
                });
            }
            if (upstream.pathname.startsWith('/3/genre/')) return sendJson({ genres: [{ id: 18, name: 'Dram' }] });
            if (upstream.pathname === '/3/movie/now_playing') {
                return sendJson({ page: 1, total_pages: 1, results: [MOVIE] });
            }
            return sendJson({ page: 1, total_pages: 1, results: [] });
        }

        const script = path.basename(url.pathname, '.js');
        if (url.pathname.startsWith('/js/runtime/')) {
            if (state.held[script]) await state.held[script];
            if (state.failing.has(script)) {
                res.writeHead(503);
                return res.end();
            }
        }
        const file = path.join(ROOT_DIR, path.extname(url.pathname) ? url.pathname : 'index.html');
        fs.readFile(file, (error, data) => {
            const type = MIME_TYPES[path.extname(file).toLowerCase()];
            if (error || !type || !file.startsWith(ROOT_DIR + path.sep)) {
                res.writeHead(404);
                return res.end();
            }
            res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
            res.end(data);
        });
    });
}

async function withPage(browser, origin, state, run) {
    Object.assign(state, { detailRequests: 0, held: {}, failing: new Set() });
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.stack || error.message));
    await page.setViewport({ width: 1280, height: 900 });
    page.setDefaultTimeout(10000);
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', request => {
        const url = request.url();
        if (url.startsWith(origin) || url.startsWith('data:')) return request.continue();
        if (url.startsWith('https://image.tmdb.org')) {
            return request.respond({
                status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'image/png', body: PIXEL
            });
        }
        return request.abort();
    });
    try {
        await run(page);
        assert.deepEqual(pageErrors, []);
    } finally {
        await context.close();
    }
}

const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
const isLoaded = (page, key) => page.waitForFunction(name => isRuntimeScriptLoaded(name), {}, key);

async function openHome(page, origin) {
    await page.goto(`${origin}/`, { waitUntil: 'load' });
    const poster = await page.waitForSelector('#now-playing-grid img[data-hover-prefetch="true"]', { visible: true });
    await poster.evaluate(img => img.scrollIntoView({ block: 'center', behavior: 'instant' }));
    return poster;
}

async function testHoverPrefetch(browser, origin, state) {
    await withPage(browser, origin, state, async page => {
        const poster = await openHome(page, origin);
        assert.equal(await page.$('script[data-lazy-runtime="movie"]'), null, 'movie.js must stay deferred on the home page');

        // Imleç movie.js yüklenmeden ayrılırsa ön yükleme yapılmaz
        let release;
        state.held.movie = new Promise(resolve => { release = resolve; });
        await poster.hover();
        await page.waitForFunction(() => document.querySelector('script[data-lazy-runtime="movie"]'));
        await page.mouse.move(0, 0);
        release();
        await isLoaded(page, 'movie');
        await settle(400);
        assert.equal(state.detailRequests, 0, 'A hover cancelled while movie.js loads must not prefetch details');
    });

    await withPage(browser, origin, state, async page => {
        const poster = await openHome(page, origin);
        await poster.hover();
        await isLoaded(page, 'movie');
        await page.waitForFunction(() => getCachedExtendedMediaDetail('movie', 550) !== null);
        assert.equal(state.detailRequests, 1, 'The very first hover must load movie.js and prefetch the details once');
        assert.equal(new URL(page.url()).pathname, '/');
    });

    await withPage(browser, origin, state, async page => {
        await openHome(page, origin);
        await page.focus('#now-playing-grid a[data-focus-prefetch="true"]');
        await isLoaded(page, 'movie');
        await page.waitForFunction(() => getCachedExtendedMediaDetail('movie', 550) !== null);
        assert.equal(state.detailRequests, 1, 'The very first focus must load movie.js and prefetch the details once');
    });
    console.log('[PASS] First hover/focus loads movie.js, prefetches once and honours cancellation');
}

async function testImdbRatingSync(browser, origin, state) {
    await withPage(browser, origin, state, async page => {
        let release;
        state.held.profile = new Promise(resolve => { release = resolve; });
        await page.evaluateOnNewDocument(movie => {
            localStorage.setItem('watchlist', JSON.stringify([movie]));
        }, MOVIE);
        await page.goto(`${origin}/film/550`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() =>
            document.querySelector('#details-modal.active #details-title')?.textContent.includes('Lazy Film') &&
            document.querySelector('#details-meta')?.textContent.includes('8.8'));
        assert.equal(await page.evaluate(() => isRuntimeScriptLoaded('profile')), false,
            'The IMDb rating must render without waiting for profile.js');
        release();
        await page.waitForFunction(() => JSON.parse(localStorage.getItem('watchlist'))[0].imdb_rating === '8.8');
        const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('watchlist')));
        assert.equal(stored.length, 1);
        assert.equal(stored[0].imdb_id, 'tt0137523');
    });
    console.log('[PASS] IMDb rating reaches the stored watchlist although profile.js was not loaded');
}

async function testLoadErrors(browser, origin, state) {
    for (const [route, script, text] of [
        ['/film/550', 'movie', 'Yapım detayları yüklenemedi'],
        ['/profilim', 'profile', 'Profil yüklenemedi']
    ]) {
        await withPage(browser, origin, state, async page => {
            state.failing.add(script);
            await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' });
            const error = await page.waitForSelector('#runtime-load-error[role="alert"]', { visible: true });
            assert.ok((await error.evaluate(el => el.textContent)).includes(text));
            await page.click('.nav-links a[data-tab="vizyon"]');
            await page.waitForFunction(() => !document.getElementById('runtime-load-error'));
        });
    }
    console.log('[PASS] Failed detail/profile scripts show a visible error that disappears on navigation');
}

async function run() {
    const state = {};
    const server = createServer(state);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    let browser;
    try {
        browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
        await testHoverPrefetch(browser, origin, state);
        await testImdbRatingSync(browser, origin, state);
        await testLoadErrors(browser, origin, state);
    } finally {
        if (browser) await browser.close();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
}

run().catch(error => {
    console.error('[FAIL]', error);
    process.exitCode = 1;
});
