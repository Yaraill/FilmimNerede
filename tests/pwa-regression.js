const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const ROOT_DIR = path.resolve(__dirname, '..');

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

async function checkServiceWorker(swContent, swPath, expectedCacheName) {
    const origin = 'https://filmimnerede.netlify.app';
    const listeners = new Map();

    class MockResponse {
        constructor(body, options = {}) {
            this.body = body;
            this.status = options.status ?? 200;
            this.type = options.type ?? 'basic';
            Object.assign(this, options);
        }

        clone() {
            return new MockResponse(this.body, {
                status: this.status,
                statusText: this.statusText,
                type: this.type,
                headers: this.headers
            });
        }
    }

    function normalizeCacheKey(key) {
        if (typeof key === 'string') {
            return key.startsWith(origin) ? key.slice(origin.length) : key;
        }
        if (key && typeof key.url === 'string') {
            const parsed = new URL(key.url);
            return parsed.pathname + parsed.search;
        }
        return key;
    }

    const imaxPage = new MockResponse('IMAX');
    const indexPage = new MockResponse('FilmimNerede');
    const cachedCss = new MockResponse('body { color: #fff; }');
    const cachedAppJs = new MockResponse('console.log("app");');
    const cachedPlaceholder = new MockResponse('<svg>old</svg>');
    const cachedResponses = new Map([
        ['/imax.html', imaxPage],
        ['/index.html', indexPage],
        ['/style.css?v=83', cachedCss],
        ['/app.js?v=84', cachedAppJs],
        ['/assets/placeholder.svg', cachedPlaceholder]
    ]);
    let precachedAssets = [];
    let fetchCalls = [];
    let cachePutCalls = [];
    let fetchHandler = async () => { throw new Error('Offline'); };

    vm.runInNewContext(swContent, {
        self: {
            addEventListener: (type, listener) => listeners.set(type, listener),
            location: { origin },
            skipWaiting: () => {},
            clients: { claim: () => Promise.resolve() }
        },
        caches: {
            match: async key => cachedResponses.get(normalizeCacheKey(key)),
            open: async name => {
                assert(name === expectedCacheName && /^filmimnerede-v\d+$/.test(name), `Service worker cache name must match ${expectedCacheName}`);
                return {
                    addAll: async assets => { precachedAssets = assets; },
                    put: async (req, res) => {
                        const normalizedKey = normalizeCacheKey(req);
                        cachePutCalls.push(normalizedKey);
                        cachedResponses.set(normalizedKey, res);
                    }
                };
            }
        },
        fetch: async req => {
            fetchCalls.push(normalizeCacheKey(req));
            return fetchHandler(req);
        },
        Response: MockResponse,
        URL
    }, { filename: swPath });

    let installPromise;
    listeners.get('install')({
        waitUntil: promise => { installPromise = promise; }
    });
    assert(installPromise, 'Service worker install must wait for precaching');
    await installPromise;
    assert(!precachedAssets.includes('/'), 'Service worker must not precache duplicate / entry');
    assert(precachedAssets.includes('/index.html'), 'Service worker must precache /index.html');
    assert(precachedAssets.includes('/imax.html'), 'Service worker must precache /imax.html');
    assert(precachedAssets.includes('/assets/placeholder.svg'), 'Service worker must precache /assets/placeholder.svg');
    assert(new Set(precachedAssets).size === precachedAssets.length, 'Service worker ASSETS_TO_CACHE must not contain duplicate entries');

    function dispatchFetch(pathname, { method = 'GET', mode = 'cors', withWaitUntil = false, fullUrl = null } = {}) {
        let responsePromise;
        const waitUntilPromises = [];
        const event = {
            request: { method, mode, url: fullUrl || (origin + pathname) },
            respondWith: promise => { responsePromise = promise; }
        };
        if (withWaitUntil) {
            event.waitUntil = promise => { waitUntilPromises.push(promise); };
        }
        listeners.get('fetch')(event);
        return { responsePromise, waitUntilPromises };
    }

    function navigate(pathname) {
        return dispatchFetch(pathname, { mode: 'navigate' }).responsePromise;
    }

    // Offline navigation fallback checks
    const imaxPaths = ['/imax', '/imax/', '/imax.html'];
    for (const pathname of imaxPaths) {
        assert(await navigate(pathname) === imaxPage, `Offline ${pathname} must serve cached /imax.html`);
    }
    cachedResponses.delete('/imax.html');
    for (const pathname of imaxPaths) {
        assert(await navigate(pathname) === indexPage, `Offline ${pathname} must fall back to /index.html when /imax.html is missing`);
    }
    assert(await navigate('/nerede-izlerim') === indexPage, 'Offline /nerede-izlerim must serve cached /index.html');

    // Online navigation uses network-first and updates cache
    fetchCalls = [];
    cachePutCalls = [];
    const freshHome = new MockResponse('Fresh FilmimNerede');
    fetchHandler = async () => freshHome;
    const navResult = dispatchFetch('/', { mode: 'navigate', withWaitUntil: true });
    assert(await navResult.responsePromise === freshHome, 'Online navigation must return fresh network response');
    await Promise.all(navResult.waitUntilPromises);
    assert(fetchCalls.length === 1 && fetchCalls[0] === '/', 'Online navigation must fetch from network');
    assert(cachePutCalls.includes('/'), 'Online navigation must update cache on HTTP 200 basic response');

    // Cache-first for versioned (?v=) JS and CSS assets on cache hit: 0 fetch, 0 cache.put
    fetchCalls = [];
    cachePutCalls = [];
    fetchHandler = async () => { throw new Error('Versioned asset cache hit must not call fetch'); };
    const cssHit = dispatchFetch('/style.css?v=83', { withWaitUntil: true });
    assert(await cssHit.responsePromise === cachedCss, 'Versioned CSS cache hit must return cached response');
    const jsHit = dispatchFetch('/app.js?v=84', { withWaitUntil: true });
    assert(await jsHit.responsePromise === cachedAppJs, 'Versioned JS cache hit must return cached response');
    assert(fetchCalls.length === 0, `Versioned asset cache hits must make 0 fetch calls, got ${fetchCalls.length}`);
    assert(cachePutCalls.length === 0, `Versioned asset cache hits must make 0 cache.put calls, got ${cachePutCalls.length}`);

    // Cache-first for versioned (?v=) asset on cache miss: fetches once and caches HTTP 200 basic response
    fetchCalls = [];
    cachePutCalls = [];
    const freshVersionedJs = new MockResponse('console.log("v999");');
    fetchHandler = async () => freshVersionedJs;
    const jsMiss = dispatchFetch('/app.js?v=999', { withWaitUntil: true });
    assert(await jsMiss.responsePromise === freshVersionedJs, 'Versioned JS cache miss must return network response');
    await Promise.all(jsMiss.waitUntilPromises);
    assert(fetchCalls.length === 1 && fetchCalls[0] === '/app.js?v=999', 'Versioned JS cache miss must fetch once');
    assert(cachePutCalls.length === 1 && cachePutCalls[0] === '/app.js?v=999', 'Versioned JS cache miss must store response in cache');

    // Cache-first for versioned (?v=) asset on cache miss while offline: returns 503
    fetchCalls = [];
    cachePutCalls = [];
    fetchHandler = async () => { throw new Error('Offline'); };
    const offlineVersionedMiss = await dispatchFetch('/style.css?v=999').responsePromise;
    assert(offlineVersionedMiss.status === 503, 'Offline uncached versioned asset must return 503');

    // Stale-while-revalidate for unversioned static assets: returns cached immediately and refreshes in background
    fetchCalls = [];
    cachePutCalls = [];
    const updatedPlaceholder = new MockResponse('<svg>new</svg>');
    fetchHandler = async () => updatedPlaceholder;
    const swrHit = dispatchFetch('/assets/placeholder.svg', { withWaitUntil: true });
    assert(await swrHit.responsePromise === cachedPlaceholder, 'Unversioned static asset cache hit must return cached response immediately');
    assert(swrHit.waitUntilPromises.length === 1, 'Stale-while-revalidate must register background refresh with waitUntil');
    await Promise.all(swrHit.waitUntilPromises);
    assert(fetchCalls.length === 1 && fetchCalls[0] === '/assets/placeholder.svg', 'Stale-while-revalidate must revalidate in background');
    assert(cachePutCalls.includes('/assets/placeholder.svg'), 'Stale-while-revalidate must refresh Cache Storage on HTTP 200 basic response');
    assert(cachedResponses.get('/assets/placeholder.svg').body === '<svg>new</svg>', 'Cache Storage must hold refreshed unversioned asset');

    // Stale-while-revalidate works when fetch event has no waitUntil method
    fetchCalls = [];
    cachePutCalls = [];
    const swrNoWaitUntil = dispatchFetch('/assets/placeholder.svg', { withWaitUntil: false });
    const swrNoWaitUntilResp = await swrNoWaitUntil.responsePromise;
    assert(swrNoWaitUntilResp.body === '<svg>new</svg>', 'Stale-while-revalidate must work without event.waitUntil');

    // Bypass rules: /.netlify/*, non-GET, and cross-origin
    listeners.get('fetch')({
        request: { method: 'GET', mode: 'cors', url: origin + '/.netlify/functions/omdb' },
        respondWith: () => { throw new Error('Netlify function requests must bypass respondWith'); }
    });
    listeners.get('fetch')({
        request: { method: 'POST', mode: 'cors', url: origin + '/index.html' },
        respondWith: () => { throw new Error('Non-GET requests must bypass respondWith'); }
    });
    listeners.get('fetch')({
        request: { method: 'GET', mode: 'cors', url: 'https://cdn.example.com/script.js?v=1' },
        respondWith: () => { throw new Error('Cross-origin requests must bypass respondWith'); }
    });
}

async function runTest() {
    console.log('Running PWA regression tests...');

    // 1. Manifest
    const manifestPath = path.join(ROOT_DIR, 'manifest.json');
    assert(fs.existsSync(manifestPath), 'manifest.json must exist');
    const manifestStr = fs.readFileSync(manifestPath, 'utf8');
    
    let manifest;
    try {
        manifest = JSON.parse(manifestStr);
    } catch (e) {
        assert(false, 'manifest.json must be valid JSON');
    }

    assert(manifest.name, 'manifest must have name');
    assert(manifest.short_name, 'manifest must have short_name');
    assert(manifest.start_url === '/', 'manifest start_url must be /');
    assert(manifest.display === 'standalone', 'manifest display must be standalone');
    assert(manifest.theme_color, 'manifest must have theme_color');
    assert(manifest.background_color, 'manifest must have background_color');
    assert(Array.isArray(manifest.icons) && manifest.icons.length >= 2, 'manifest must have at least 2 icons');

    // 2. Icons
    const icon192 = manifest.icons.find(i => i.sizes === '192x192' && i.purpose === 'any');
    const icon512 = manifest.icons.find(i => i.sizes === '512x512' && i.purpose === 'any');
    const maskable192 = manifest.icons.find(i => i.sizes === '192x192' && i.purpose === 'maskable');
    const maskable512 = manifest.icons.find(i => i.sizes === '512x512' && i.purpose === 'maskable');

    assert(icon192, 'manifest must declare 192x192 any icon');
    assert(icon512, 'manifest must declare 512x512 any icon');
    assert(maskable192, 'manifest must declare 192x192 maskable icon');
    assert(maskable512, 'manifest must declare 512x512 maskable icon');

    const checkIcon = (iconObj) => {
        const fullPath = path.join(ROOT_DIR, iconObj.src);
        assert(fs.existsSync(fullPath), `Icon asset must exist at ${iconObj.src}`);
        
        // Simple PNG header check for dimensions (IHDR chunk)
        const buffer = fs.readFileSync(fullPath);
        assert(buffer.toString('hex', 0, 8) === '89504e470d0a1a0a', 'Icon must be a valid PNG');
        
        const width = buffer.readUInt32BE(16);
        const height = buffer.readUInt32BE(20);
        const sizeStr = `${width}x${height}`;
        assert(sizeStr === iconObj.sizes, `Icon actual size ${sizeStr} must match declared size ${iconObj.sizes}`);
    };

    checkIcon(icon192);
    checkIcon(icon512);
    checkIcon(maskable192);
    checkIcon(maskable512);

    // 3. index.html
    const indexPath = path.join(ROOT_DIR, 'index.html');
    const indexContent = fs.readFileSync(indexPath, 'utf8');
    assert(indexContent.includes('<link rel="manifest" href="/manifest.json">'), 'index.html must have correct manifest link');
    assert(indexContent.includes('<meta name="theme-color"'), 'index.html must have theme-color meta tag');

    // 4. service-worker.js
    const swPath = path.join(ROOT_DIR, 'service-worker.js');
    const swContent = fs.readFileSync(swPath, 'utf8');
    
    const swVersionMatch = swContent.match(/filmimnerede-v(\d+)/);
    assert(swVersionMatch && Number(swVersionMatch[1]) >= 92, 'Service worker cache version must be at least v92');
    
    for (const icon of manifest.icons) {
        assert(swContent.includes(`/${icon.src}`), `Service worker must precache /${icon.src}`);
    }

    await checkServiceWorker(swContent, swPath, swVersionMatch[0]);

    console.log('[PASS] PWA regression tests passed.');
}

runTest().catch(err => {
    console.error(err);
    process.exit(1);
});
