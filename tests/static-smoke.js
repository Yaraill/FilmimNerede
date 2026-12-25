const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { JSDOM } = require('jsdom');

const ROOT_DIR = path.resolve(__dirname, '..');

const eagerAppScripts = [
    'js/runtime/config.js',
    'js/runtime/security.js',
    'js/runtime/state.js',
    'js/runtime/lazy-loader.js',
    'js/runtime/router.js',
    'js/runtime/shared-ui.js',
    'js/runtime/providers.js',
    'js/runtime/platform.js',
    'js/runtime/search.js',
    'js/runtime/home.js',
    'app.js'
];

const deferredAppScripts = [
    'js/runtime/movie.js',
    'js/runtime/actor.js',
    'js/runtime/profile.js',
    'js/runtime/importer.js',
    'js/runtime/misc.js'
];

const activeScripts = [
    ...eagerAppScripts,
    ...deferredAppScripts,
    'service-worker.js'
];

const inactiveScripts = [
    'js/api.js',
    'js/main.js',
    'js/state.js',
    'js/ui.js'
];

function assert(condition, message) {
    if (!condition) {
        console.error(`[FAIL] ${message}`);
        process.exit(1);
    }
}

try {
    console.log('Running D12A static integrity tests...');

    // 1. Syntax-check all active scripts
    for (const script of activeScripts) {
        const fullPath = path.join(ROOT_DIR, script);
        try {
            execSync(`node --check "${fullPath}"`, { stdio: 'ignore' });
            console.log(`[PASS] Syntax check: ${script}`);
        } catch (e) {
            assert(false, `Syntax check failed for ${script}`);
        }
    }

    // 2. Parse index.html
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    const dom = new JSDOM(indexHtml);
    const document = dom.window.document;

    const detailsModals = document.querySelectorAll('#details-modal');
    assert(detailsModals.length === 1, `Expected exactly 1 #details-modal, found ${detailsModals.length}`);
    console.log('[PASS] #details-modal count is 1');

    const randomModals = document.querySelectorAll('#random-modal');
    assert(randomModals.length === 1, `Expected exactly 1 #random-modal, found ${randomModals.length}`);
    console.log('[PASS] #random-modal count is 1');

    // 3. Assert inactive scripts are not referenced
    const scriptTags = Array.from(document.querySelectorAll('script')).map(s => s.getAttribute('src')).filter(Boolean).filter(src => !src.startsWith('http'));
    const normalizedScriptTags = scriptTags.map(src => src.replace(/^\/+/, ''));
    for (const script of inactiveScripts) {
        const isReferenced = normalizedScriptTags.some(src => src === script || src.startsWith(script + '?'));
        assert(!isReferenced, `Inactive script ${script} should not be referenced in index.html`);
        console.log(`[PASS] Inactive script ${script} is not referenced`);
    }

    // 4. Assert eager app scripts are referenced exactly once in index.html,
    //    and deferred scripts + ColorThief are not eagerly loaded in index.html
    const allExternalScripts = Array.from(document.querySelectorAll('script')).map(s => s.getAttribute('src')).filter(Boolean);
    assert(
        !allExternalScripts.some(src => src.includes('color-thief')),
        'color-thief.umd.js should not be eagerly loaded in index.html'
    );
    console.log('[PASS] color-thief.umd.js is not eagerly loaded in index.html');

    const scriptSrcWithoutVersion = normalizedScriptTags.map(src => src.split('?')[0]);

    for (const script of eagerAppScripts) {
        const count = scriptSrcWithoutVersion.filter(src => src === script).length;
        assert(count === 1, `Eager script ${script} should be referenced exactly once in index.html, found ${count}`);
        console.log(`[PASS] Eager script ${script} is referenced exactly once`);
    }

    for (const script of deferredAppScripts) {
        const count = scriptSrcWithoutVersion.filter(src => src === script).length;
        assert(count === 0, `Deferred script ${script} should not be eagerly referenced in index.html, found ${count}`);
        console.log(`[PASS] Deferred script ${script} is not eagerly referenced in index.html`);
    }

    // 4b. Parse LAZY_RUNTIME_SCRIPTS from js/runtime/lazy-loader.js
    const lazyLoaderSrc = fs.readFileSync(path.join(ROOT_DIR, 'js/runtime/lazy-loader.js'), 'utf8');
    const manifestMatch = lazyLoaderSrc.match(/const LAZY_RUNTIME_SCRIPTS = \{([\s\S]*?)\};/);
    assert(manifestMatch && manifestMatch[1], 'js/runtime/lazy-loader.js must define LAZY_RUNTIME_SCRIPTS');
    const lazyManifestUrls = Array.from(manifestMatch[1].matchAll(/['"]([^'"]+)['"]/g)).map(m => m[1]);
    const normalizedLazyUrls = lazyManifestUrls.map(src => src.replace(/^\/+/, ''));
    const lazyUrlsWithoutVersion = normalizedLazyUrls.map(src => src.split('?')[0]);

    for (const script of deferredAppScripts) {
        const count = lazyUrlsWithoutVersion.filter(src => src === script).length;
        assert(count === 1, `Deferred script ${script} should be declared exactly once in LAZY_RUNTIME_SCRIPTS, found ${count}`);
        console.log(`[PASS] Deferred script ${script} is declared in LAZY_RUNTIME_SCRIPTS`);
    }

    // 5. Read service-worker.js and assert cache matching for both eager and lazy scripts
    const swContent = fs.readFileSync(path.join(ROOT_DIR, 'service-worker.js'), 'utf8');

    for (const tag of [...normalizedScriptTags, ...normalizedLazyUrls]) {
        // Tag is normalized without leading slash, e.g. "js/runtime/actor.js?v=15"
        // In SW, it is "/js/runtime/actor.js?v=15"
        const expectedInSW = `/${tag}`;
        assert(swContent.includes(expectedInSW), `Service worker is missing cache entry for ${expectedInSW}`);
        console.log(`[PASS] SW contains entry for ${expectedInSW}`);
    }

    // 6. Assert service-worker cache name matches filmimnerede-v<integer>
    const cacheNameMatch = swContent.match(/const CACHE_NAME = 'filmimnerede-v(\d+)';/);
    assert(cacheNameMatch && cacheNameMatch[1], `Service worker CACHE_NAME must match filmimnerede-v<integer>`);
    console.log(`[PASS] SW CACHE_NAME format is correct: filmimnerede-v${cacheNameMatch[1]}`);

    // 7. Keep TMDB credentials out of every browser runtime script.
    const runtimeScripts = fs.readdirSync(path.join(ROOT_DIR, 'js/runtime'))
        .filter(name => name.endsWith('.js'))
        .map(name => `js/runtime/${name}`);
    for (const script of [...runtimeScripts, 'app.js']) {
        const source = fs.readFileSync(path.join(ROOT_DIR, script), 'utf8');
        assert(!/\bapi_key=/i.test(source), `${script} istemci URL veya şablon dizelerinde api_key= bulunmamalı`);
        assert(!/\bAPI_KEY\b/.test(source), `${script} istemci kodunda API_KEY tanımlayıcısı bulunmamalı`);
        assert(!/(['"`])[a-f\d]{32}\1/i.test(source), `${script} içinde 32 haneli onaltılık anahtar bulunmamalı`);
    }
    console.log('[PASS] İstemci kodunda TMDB anahtarı bulunmuyor');

    console.log('All static smoke tests PASSED!');
    process.exit(0);

} catch (e) {
    console.error(`[FAIL] Unexpected error during static test: ${e.message}`);
    process.exit(1);
}
