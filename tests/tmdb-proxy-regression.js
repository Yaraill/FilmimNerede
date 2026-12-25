const { EventEmitter } = require('events');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const vm = require('vm');
const zlib = require('zlib');
const puppeteer = require('puppeteer');
const { toTmdbApiUrl } = require('./helpers/tmdb-proxy-shim');

const tmdbFunction = require('../netlify/functions/tmdb');
const { parseRatingsTsvToBinaryBuffer } = require('../netlify/functions/lib/imdb-ratings-index');

const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

// Geçerli 1x1 şeffaf PNG baytları
const VALID_1X1_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
);

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

function getBrowserExecutablePath() {
    if (process.env.PUPPETEER_EXECUTABLE_PATH) {
        return process.env.PUPPETEER_EXECUTABLE_PATH;
    }
    if (process.platform === 'win32') {
        const defaultChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
        if (fs.existsSync(defaultChrome)) {
            return defaultChrome;
        }
    }
    return undefined;
}

function createMockTmdbApiPayload(upstreamPath) {
    if (upstreamPath.includes('/genre/movie/list')) {
        return {
            genres: [
                { id: 28, name: 'Aksiyon' },
                { id: 18, name: 'Dram' }
            ]
        };
    }

    if (upstreamPath.includes('/genre/tv/list')) {
        return {
            genres: [
                { id: 18, name: 'Dram' },
                { id: 80, name: 'Suç' }
            ]
        };
    }

    if (upstreamPath.includes('/watch/providers')) {
        return {
            id: 550,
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
        };
    }

    if (upstreamPath.includes('/person/popular')) {
        return {
            page: 1,
            results: [
                {
                    id: 819,
                    name: 'Edward Norton',
                    known_for_department: 'Acting',
                    profile_path: '/8nytsqL59SFJTVYVrN72k6qkGgJ.jpg',
                    known_for: []
                }
            ]
        };
    }

    if (upstreamPath.includes('/collection/')) {
        return {
            id: 10,
            name: 'Örnek Koleksiyon',
            overview: 'Test koleksiyonu',
            poster_path: '/testPoster.jpg',
            backdrop_path: '/testBackdrop.jpg',
            parts: [
                {
                    id: 550,
                    title: 'Dövüş Kulübü',
                    media_type: 'movie',
                    poster_path: '/testPoster.jpg',
                    release_date: '1999-10-15',
                    vote_average: 8.4,
                    genre_ids: [18]
                }
            ]
        };
    }

    return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
            {
                id: 550,
                title: 'Dövüş Kulübü',
                original_title: 'Fight Club',
                media_type: 'movie',
                poster_path: '/testPoster.jpg',
                backdrop_path: '/testBackdrop.jpg',
                release_date: '1999-10-15',
                vote_average: 8.4,
                genre_ids: [18]
            },
            {
                id: 1396,
                name: 'Breaking Bad',
                original_name: 'Breaking Bad',
                media_type: 'tv',
                poster_path: '/testPosterTv.jpg',
                backdrop_path: '/testBackdrop.jpg',
                first_air_date: '2008-01-20',
                vote_average: 8.9,
                genre_ids: [18, 80]
            }
        ]
    };
}

async function runHandlerUnitTests() {
    tmdbFunction._setIndexBufferForTests(null);
    tmdbFunction._resetRateLimit();
    tmdbFunction._resetDohCache();
    console.log('1) Running netlify/functions/tmdb.js unit & security tests...');

    try {
        await runExistingHandlerChecks();
        await runDnsCacheParallelDohAndCompressionTests();
        await runImdbEnrichmentUnitTests();
        await runAsyncIndexPreloadUnitTests();
        await runRateLimitUnitTests();
        console.log('✓ Unit & handler tests passed.');
    } finally {
        tmdbFunction._resetIndexCache();
        tmdbFunction._resetRateLimit();
        tmdbFunction._resetDohCache();
    }
}

async function runExistingHandlerChecks() {
    const securityContext = vm.createContext({ URL });
    vm.runInContext(
        fs.readFileSync(path.join(ROOT_DIR, 'js/runtime/security.js'), 'utf8'),
        securityContext
    );
    for (const [query, expectedPath] of [
        ['?language=tr-TR', '/3/movie/1?language=tr-TR'],
        ['?page=2&language=tr-TR&page=3', '/3/movie/1?page=2&language=tr-TR&page=3'],
        ['?query=D%C3%B6v%C3%BC%C5%9F%20Kul%C3%BCb%C3%BC', '/3/movie/1?query=D%C3%B6v%C3%BC%C5%9F%20Kul%C3%BCb%C3%BC'],
        ['', '/3/movie/1']
    ]) {
        const proxyUrl = new URL(
            securityContext.buildTmdbProxyUrl('api', `https://api.themoviedb.org/3/movie/1${query}`),
            'https://example.com'
        );
        assert(proxyUrl.pathname === '/.netlify/functions/tmdb' && proxyUrl.searchParams.get('target') === 'api', 'API URL hedefi TMDB proxy olmalı');
        assert(proxyUrl.searchParams.get('path') === expectedPath, 'Proxy yolu sorgu parametrelerinin sırasını ve kodlamasını korumalı');
        assert(!proxyUrl.href.includes('api_key'), 'İstemci anahtarı proxy URL içinde bulunmamalı');
    }

    // Sinkhole ve IPv4 doğrulama
    assert(tmdbFunction.isSinkholeIp('127.0.0.1'), '127.0.0.1 sinkhole olarak işaretlenmeli');
    assert(tmdbFunction.isSinkholeIp('::1'), '::1 sinkhole olarak işaretlenmeli');
    assert(tmdbFunction.isSinkholeIp('0.0.0.0'), '0.0.0.0 sinkhole olarak işaretlenmeli');
    assert(tmdbFunction.isSinkholeIp('10.0.0.1'), '10/8 özel IP sinkhole olarak işaretlenmeli');
    assert(tmdbFunction.isSinkholeIp('192.168.1.1'), '192.168/16 özel IP sinkhole olarak işaretlenmeli');
    assert(tmdbFunction.isSinkholeIp('::ffff:10.0.0.1'), '::ffff:10/8 sinkhole olarak işaretlenmeli');
    assert(!tmdbFunction.isSinkholeIp('3.160.57.74'), 'Genel IP sinkhole olmamalı');
    assert(tmdbFunction.isValidPublicIpv4('79.127.134.129'), 'Genel IPv4 geçerli olmalı');
    assert(!tmdbFunction.isValidPublicIpv4('127.0.0.1'), 'Loopback IPv4 reddedilmeli');
    assert(!tmdbFunction.isValidPublicIpv4('999.1.1.1'), 'Bozuk IPv4 reddedilmeli');

    const nonPublicIpv4List = [
        '0.0.0.0',
        '0.10.0.1',
        '10.0.0.1',
        '10.255.255.254',
        '100.64.0.1',
        '100.127.255.254',
        '127.0.0.1',
        '127.12.34.56',
        '169.254.0.1',
        '169.254.169.254',
        '172.16.0.1',
        '172.31.255.254',
        '192.168.0.1',
        '192.168.255.254',
        '224.0.0.1',
        '240.0.0.1',
        '255.255.255.255'
    ];
    for (const ip of nonPublicIpv4List) {
        assert(!tmdbFunction.isValidPublicIpv4(ip), `Özel/ayrılmış IPv4 reddedilmeliydi: ${ip}`);
    }

    const boundaryPublicIpv4List = [
        '100.63.255.254',
        '100.128.0.1',
        '172.15.255.254',
        '172.32.0.1',
        '192.167.1.1',
        '223.255.255.254'
    ];
    for (const ip of boundaryPublicIpv4List) {
        assert(tmdbFunction.isValidPublicIpv4(ip), `Sınır genel IPv4 kabul edilmeliydi: ${ip}`);
    }

    // Path ve target whitelist doğrulama
    const allowedApiPaths = [
        '/3/movie/popular?language=tr-TR',
        '/3/movie/550/watch/providers',
        '/3/tv/1396/season/1?language=tr-TR',
        '/3/person/819/combined_credits?language=tr-TR',
        '/3/search/multi?query=matrix',
        '/3/discover/movie?sort_by=popularity.desc',
        '/3/trending/all/week?language=tr-TR',
        '/3/genre/movie/list?language=tr-TR',
        '/3/collection/10?language=tr-TR',
        '/3/watch/providers/movie?language=tr-TR',
        '/3/find/tt0137523?external_source=imdb_id&language=tr-TR'
    ];
    for (const apiPath of allowedApiPaths) {
        const validApi = tmdbFunction.validateTmdbTargetAndPath('api', apiPath);
        assert(
            validApi.valid && validApi.host === 'api.themoviedb.org',
            `İzin verilen /3/ API yolu onaylanmalıydı: ${apiPath}`
        );
    }

    for (const allowedImagePath of [
        '/t/p/w500/abc_123.jpg',
        '/t/p/w500/abc_123.jpeg',
        '/t/p/w500/ABC_123.JPG',
        '/t/p/original/poster.png',
        '/t/p/original/POSTER.PNG',
        '/t/p/w780/backdrop.webp',
        '/t/p/w300/anim.gif',
        '/t/p/w185/still.avif'
    ]) {
        const validImage = tmdbFunction.validateTmdbTargetAndPath('image', allowedImagePath);
        assert(
            validImage.valid && validImage.host === 'image.tmdb.org',
            `Geçerli raster görsel yolu onaylanmalıydı: ${allowedImagePath}`
        );
    }

    const invalidCases = [
        ['other', '/3/movie/1'],
        ['api', ''],
        ['api', '//evil.com/3/movie/1'],
        ['api', '/3/../secret'],
        ['api', '/3/movie/../account'],
        ['api', '/3/movie/%2e%2e/account'],
        ['api', '/3/account'],
        ['api', '/3/authentication/token/new'],
        ['api', '/3/configuration'],
        ['api', '/3/list/1'],
        ['api', '/3/movie/'],
        ['api', '/4/movie/1'],
        ['api', '/3/find/tt0137523'],
        ['api', '/3/find/nm0000093?external_source=imdb_id'],
        ['api', '/3/find/tt123?external_source=imdb_id'],
        ['image', '/t/p/w999/a.jpg'],
        ['image', '/t/p/w500/bad path.jpg'],
        ['image', '/t/p/original/logo-marker.svg'],
        ['image', '/t/p/original/logo-marker.SVG'],
        ['image', '/t/p/w500/poster.jpg.svg'],
        ['image', '/t/p/w500/favicon.ico'],
        ['image', '/t/p/w500/page.html'],
        ['image', '/t/p/w500/noextension'],
        ['image', '/t/p/w500/.jpg']
    ];
    for (const [target, rawPath] of invalidCases) {
        const res = tmdbFunction.validateTmdbTargetAndPath(target, rawPath);
        assert(!res.valid, `Geçersiz yol reddedilmeliydi: target=${target}, path=${rawPath}`);
    }

    for (const disallowedPath of ['/3/account', '/3/authentication/token/new', '/3/movie/../account']) {
        const disallowedRes = await tmdbFunction.handler({
            httpMethod: 'GET',
            queryStringParameters: { target: 'api', path: disallowedPath }
        });
        assert(
            disallowedRes.statusCode === 400,
            `İzin verilmeyen TMDB yolu 400 dönmeli (${disallowedPath}), gelen: ${disallowedRes.statusCode}`
        );
    }

    // HTTP method ve probe kontrolleri
    const postRes = await tmdbFunction.handler({ httpMethod: 'POST', queryStringParameters: {} });
    assert(postRes.statusCode === 405, `POST isteği 405 dönmeli, gelen: ${postRes.statusCode}`);
    assert(postRes.headers?.Allow === 'GET', '405 yanıtında Allow: GET başlığı olmalı');

    const probeRes = await tmdbFunction.handler({
        httpMethod: 'GET',
        queryStringParameters: { probe: '1' }
    });
    assert(probeRes.statusCode === 200, `Probe 200 dönmeli, gelen: ${probeRes.statusCode}`);
    const probeJson = JSON.parse(probeRes.body);
    assert(probeJson.ok === true && probeJson.service === 'tmdb-proxy', 'Probe JSON beklenen yapıda değil');

    // Eksik veya boş sunucu anahtarı API'yi durdurmalı; görseller anahtarsız çalışmalı.
    const configuredApiKey = process.env.TMDB_API_KEY;
    const originalConsoleError = console.error;
    const configurationErrors = [];
    try {
        console.error = (...args) => configurationErrors.push(args);
        for (const missingKey of [undefined, '   ']) {
            if (missingKey === undefined) delete process.env.TMDB_API_KEY;
            else process.env.TMDB_API_KEY = missingKey;
            const missingKeyRes = await tmdbFunction.handler({
                httpMethod: 'GET',
                queryStringParameters: { target: 'api', path: '/3/movie/1?api_key=CLIENT' }
            }, {
                lookupImpl: async () => { throw new Error('Anahtarsız upstream çağrılmamalı'); }
            });
            assert(missingKeyRes.statusCode === 500, 'Eksik TMDB_API_KEY için API 500 dönmeli');
            assert(JSON.parse(missingKeyRes.body).error === 'TMDB servisi yapılandırılmamış.', 'Yapılandırma hatası güvenli Türkçe mesaj içermeli');
        }
        assert(configurationErrors.length === 2 && configurationErrors.every(
            args => args.length === 1 && args[0] === 'TMDB_API_KEY tanımlı değil.'
        ), 'Eksik anahtar için yalnızca sabit yapılandırma hatası günlüğe yazılmalı');

        delete process.env.TMDB_API_KEY;
        const imageWithoutKeyRes = await tmdbFunction.handler({
            httpMethod: 'GET',
            queryStringParameters: { target: 'image', path: '/t/p/w500/poster.png' }
        }, {
            lookupImpl: async () => [{ address: '79.127.134.129', family: 4 }],
            fetchImpl: async requestedUrl => {
                assert(requestedUrl === 'https://image.tmdb.org/t/p/w500/poster.png', 'Görsel upstream URL değişmemeli');
                return {
                    status: 200,
                    headers: { get: () => 'image/png' },
                    arrayBuffer: async () => VALID_1X1_PNG
                };
            }
        });
        assert(imageWithoutKeyRes.statusCode === 200 && imageWithoutKeyRes.isBase64Encoded, 'Görsel proxy TMDB_API_KEY olmadan çalışmalı');
        assert(Buffer.from(imageWithoutKeyRes.body, 'base64').equals(VALID_1X1_PNG), 'Anahtarsız görsel baytları korunmalı');
    } finally {
        process.env.TMDB_API_KEY = configuredApiKey;
        console.error = originalConsoleError;
    }

    const badReqRes = await tmdbFunction.handler({
        httpMethod: 'GET',
        queryStringParameters: { target: 'image', path: '/t/p/w999/a.jpg' }
    });
    assert(badReqRes.statusCode === 400, `Geçersiz görsel boyutu 400 dönmeli, gelen: ${badReqRes.statusCode}`);

    // Normal DNS üzerinden JSON passthrough
    let directFetchUrl = null;
    const jsonRes = await tmdbFunction.handler(
        {
            httpMethod: 'GET',
            queryStringParameters: {
                target: 'api',
                path: '/3/genre/movie/list?api_key=CLIENT&language=tr-TR&api_key=OTHER'
            }
        },
        {
            lookupImpl: async () => [{ address: '3.160.57.74', family: 4 }],
            fetchImpl: async (requestedUrl) => {
                directFetchUrl = requestedUrl;
                return {
                    status: 200,
                    headers: { get: () => 'application/json; charset=utf-8' },
                    arrayBuffer: async () => Buffer.from('{"genres":[{"id":28,"name":"Aksiyon"}]}')
                };
            }
        }
    );
    assert(jsonRes.statusCode === 200, `API passthrough 200 dönmeli, gelen: ${jsonRes.statusCode}`);
    assert(
        directFetchUrl === 'https://api.themoviedb.org/3/genre/movie/list?language=tr-TR&api_key=SERVER_TEST_KEY',
        'Normal upstream URL yalnızca kırpılmış sunucu anahtarını ve diğer parametreleri içermeli'
    );
    assert(JSON.parse(jsonRes.body).genres?.[0]?.id === 28, 'API JSON gövdesi korunmalı');

    // AbortError -> 504
    const timeoutRes = await tmdbFunction.handler(
        {
            httpMethod: 'GET',
            queryStringParameters: { target: 'api', path: '/3/movie/550' }
        },
        {
            lookupImpl: async () => [{ address: '3.160.57.74', family: 4 }],
            fetchImpl: async () => {
                const err = new Error('TMDB timed out');
                err.name = 'AbortError';
                throw err;
            }
        }
    );
    assert(timeoutRes.statusCode === 504, `AbortError 504 dönmeli, gelen: ${timeoutRes.statusCode}`);

    // Image binary base64 + non-image MIME rejection
    const imgRes = await tmdbFunction.handler(
        {
            httpMethod: 'GET',
            queryStringParameters: { target: 'image', path: '/t/p/w500/poster.png' }
        },
        {
            lookupImpl: async () => [{ address: '79.127.134.129', family: 4 }],
            fetchImpl: async () => ({
                status: 200,
                headers: { get: () => 'image/png; charset=binary' },
                arrayBuffer: async () => VALID_1X1_PNG
            })
        }
    );
    assert(imgRes.statusCode === 200 && imgRes.isBase64Encoded === true, 'Görsel yanıtı base64 kodlu 200 dönmeli');
    assert(imgRes.headers['Content-Type'] === 'image/png', 'Görsel Content-Type korunmalı');
    assert(imgRes.headers['Cache-Control'] === 'public, max-age=86400, s-maxage=604800', 'Görsel Cache-Control korunmalı');
    assert(imgRes.headers['X-Content-Type-Options'] === 'nosniff', 'Görsel yanıtında X-Content-Type-Options: nosniff bulunmalı');
    assert(
        imgRes.headers['Content-Security-Policy'] === "default-src 'none'; sandbox",
        'Görsel yanıtında sandbox Content-Security-Policy bulunmalı'
    );
    assert(Buffer.from(imgRes.body, 'base64').equals(VALID_1X1_PNG), 'Görsel baytları birebir korunmalı');

    const jpgMimeRes = await tmdbFunction.handler(
        {
            httpMethod: 'GET',
            queryStringParameters: { target: 'image', path: '/t/p/w500/POSTER.JPG' }
        },
        {
            lookupImpl: async () => [{ address: '79.127.134.129', family: 4 }],
            fetchImpl: async () => ({
                status: 200,
                headers: { get: () => 'image/jpg' },
                arrayBuffer: async () => VALID_1X1_PNG
            })
        }
    );
    assert(jpgMimeRes.statusCode === 200 && jpgMimeRes.isBase64Encoded === true, 'image/jpg yanıtı 200 dönmeli');
    assert(jpgMimeRes.headers['Content-Type'] === 'image/jpeg', 'image/jpg Content-Type image/jpeg olarak normalize edilmeli');
    assert(jpgMimeRes.headers['X-Content-Type-Options'] === 'nosniff', 'Normalize edilen JPEG yanıtında nosniff bulunmalı');
    assert(
        jpgMimeRes.headers['Content-Security-Policy'] === "default-src 'none'; sandbox",
        'Normalize edilen JPEG yanıtında sandbox CSP bulunmalı'
    );

    const svgPathRes = await tmdbFunction.handler(
        {
            httpMethod: 'GET',
            queryStringParameters: { target: 'image', path: '/t/p/original/logo-marker.svg' }
        },
        {
            lookupImpl: async () => { throw new Error('SVG yolu upstream çağrısı yapmamalı'); },
            fetchImpl: async () => { throw new Error('SVG yolu upstream fetch yapmamalı'); }
        }
    );
    assert(svgPathRes.statusCode === 400, `SVG görsel yolu 400 dönmeli, gelen: ${svgPathRes.statusCode}`);

    for (const disallowedMime of ['text/html', 'image/svg+xml; charset=utf-8', 'image/x-icon']) {
        const badMimeImgRes = await tmdbFunction.handler(
            {
                httpMethod: 'GET',
                queryStringParameters: { target: 'image', path: '/t/p/w500/poster.png' }
            },
            {
                lookupImpl: async () => [{ address: '79.127.134.129', family: 4 }],
                fetchImpl: async () => ({
                    status: 200,
                    headers: { get: () => disallowedMime },
                    arrayBuffer: async () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><desc>inert-svg-marker</desc></svg>')
                })
            }
        );
        assert(
            badMimeImgRes.statusCode === 502,
            `İzin verilmeyen görsel MIME (${disallowedMime}) 502 dönmeli, gelen: ${badMimeImgRes.statusCode}`
        );
        assert(
            JSON.parse(badMimeImgRes.body).error === 'Geçersiz görsel yanıtı.',
            `İzin verilmeyen görsel MIME (${disallowedMime}) beklenen hata mesajını dönmeli`
        );
    }

    // Loopback DNS sinkhole (127.0.0.1) -> DoH + directIpRequest fallback
    tmdbFunction._resetDohCache();
    let dohCalls = 0;
    let directIpCalls = 0;
    const sinkholeRes = await tmdbFunction.handler(
        {
            httpMethod: 'GET',
            queryStringParameters: { target: 'api', path: '/3/movie/popular?api_key=CLIENT&language=tr-TR&api_key=OTHER' }
        },
        {
            lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }],
            fetchImpl: async () => {
                throw new Error('Sinkholed DNS durumunda doğrudan fetchImpl çağrılmamalıydı');
            },
            dohResolver: async (hostname) => {
                dohCalls += 1;
                assert(hostname === 'api.themoviedb.org', `DoH beklenmeyen host aldı: ${hostname}`);
                return '3.160.57.74';
            },
            directIpRequest: async (ip, host, upstreamPath, acceptHeader) => {
                directIpCalls += 1;
                assert(ip === '3.160.57.74', `Beklenen DoH IP 3.160.57.74, gelen: ${ip}`);
                assert(host === 'api.themoviedb.org', `Beklenen Host header api.themoviedb.org, gelen: ${host}`);
                assert(upstreamPath === '/3/movie/popular?language=tr-TR&api_key=SERVER_TEST_KEY', 'DoH upstream yolu istemci anahtarlarını kaldırıp sunucu anahtarını içermeli');
                assert(acceptHeader === 'application/json', `Beklenen Accept application/json, gelen: ${acceptHeader}`);
                return {
                    statusCode: 200,
                    contentType: 'application/json',
                    bodyBuffer: Buffer.from('{"results":[{"id":550}]}')
                };
            }
        }
    );
    assert(sinkholeRes.statusCode === 200, `Sinkhole fallback 200 dönmeli, gelen: ${sinkholeRes.statusCode}`);
    assert(dohCalls === 1 && directIpCalls === 1, 'Sinkhole durumunda DoH ve SNI directIpRequest 1 kez çalışmalı');
    assert(JSON.parse(sinkholeRes.body).results?.[0]?.id === 550, 'Sinkhole fallback verisi dönmeli');

    // DoH önbelleği ve sinkhole Answer kaydını atlama testi
    tmdbFunction._resetDohCache();
    let dohFetchCount = 0;
    const dohMockFetch = async () => {
        dohFetchCount += 1;
        return {
            ok: true,
            json: async () => ({
                Answer: [
                    { type: 1, TTL: 120, data: '127.0.0.1' },
                    { type: 1, TTL: 120, data: '10.0.0.5' },
                    { type: 1, TTL: 120, data: '169.254.169.254' },
                    { type: 1, TTL: 120, data: '192.168.1.10' },
                    { type: 1, TTL: 120, data: '100.64.0.1' },
                    { type: 1, TTL: 120, data: '3.160.57.74' }
                ]
            })
        };
    };
    const resolved1 = await tmdbFunction.resolveUpstreamIpViaDoh('api.themoviedb.org', dohMockFetch);
    assert(dohFetchCount === 2, `İlk soğuk DoH çağrısı 2 sağlayıcıyı paralel sorgulamalı, gelen: ${dohFetchCount}`);
    const resolved2 = await tmdbFunction.resolveUpstreamIpViaDoh('api.themoviedb.org', dohMockFetch);
    assert(resolved1 === '3.160.57.74' && resolved2 === '3.160.57.74', 'DoH genel IP döndürmeli');
    assert(dohFetchCount === 2, 'İkinci DoH çağrısı bellek içi önbellekten dönmeli');
}

function createMockHttpsRequest(responseConfig) {
    const state = {
        capturedOptions: null,
        reqDestroyed: false,
        resDestroyed: false
    };

    const requestImpl = (options, onResponse) => {
        state.capturedOptions = options;
        const req = new EventEmitter();
        req.destroyed = false;
        req.destroy = err => {
            if (req.destroyed) return;
            req.destroyed = true;
            state.reqDestroyed = true;
            if (err) {
                process.nextTick(() => req.emit('error', err));
            }
        };
        req.end = () => {
            process.nextTick(() => {
                const res = new PassThrough();
                res.statusCode = responseConfig.statusCode ?? 200;
                res.headers = responseConfig.headers ?? {};
                const origDestroy = res.destroy.bind(res);
                res.destroy = (...args) => {
                    state.resDestroyed = true;
                    return origDestroy(...args);
                };
                onResponse(res);
                if (Array.isArray(responseConfig.chunks)) {
                    for (const chunk of responseConfig.chunks) {
                        res.write(chunk);
                    }
                    res.end();
                } else {
                    res.end(responseConfig.body ?? Buffer.alloc(0));
                }
            });
        };
        return req;
    };

    return { requestImpl, state };
}

async function runDnsCacheParallelDohAndCompressionTests() {
    // 1) Warm DNS decision cache reuse + concurrent lookup deduplication
    tmdbFunction._resetDohCache();
    let warmLookupCalls = 0;
    const slowValidLookup = async () => {
        warmLookupCalls += 1;
        await new Promise(resolve => setTimeout(resolve, 15));
        return [{ address: '3.160.57.74', family: 4 }];
    };

    const concurrentDecisions = await Promise.all(
        Array.from({ length: 5 }, () => tmdbFunction.shouldUseDohFallback('api.themoviedb.org', slowValidLookup))
    );
    assert(
        concurrentDecisions.every(v => v === false),
        'Genel IP için eşzamanlı shouldUseDohFallback çağrıları false dönmeli'
    );
    assert(
        warmLookupCalls === 1,
        `Eşzamanlı DNS kararları tek lookup paylaşmalı, gelen: ${warmLookupCalls}`
    );

    const warmFetchDeps = {
        lookupImpl: slowValidLookup,
        fetchImpl: async () => ({
            status: 200,
            headers: { get: () => 'application/json' },
            arrayBuffer: async () => Buffer.from('{"ok":true}')
        })
    };
    for (let i = 0; i < 5; i += 1) {
        const res = await tmdbFunction.handler(
            { httpMethod: 'GET', queryStringParameters: { target: 'api', path: '/3/movie/550' } },
            warmFetchDeps
        );
        assert(res.statusCode === 200, 'Önbellekli DNS kararında API 200 dönmeli');
    }
    assert(
        warmLookupCalls === 1,
        `Sıcak istekler DNS karar önbelleğini yeniden kullanmalı, gelen lookup sayısı: ${warmLookupCalls}`
    );

    // 2) Stale cached `false` decision invalidation on non-AbortError network failure
    let networkFailLookupCalls = 0;
    let networkFailDohCalls = 0;
    tmdbFunction._resetDohCache();
    const firstOkRes = await tmdbFunction.handler(
        { httpMethod: 'GET', queryStringParameters: { target: 'api', path: '/3/movie/550' } },
        {
            lookupImpl: async () => {
                networkFailLookupCalls += 1;
                return [{ address: '3.160.57.74', family: 4 }];
            },
            fetchImpl: async () => ({
                status: 200,
                headers: { get: () => 'application/json' },
                arrayBuffer: async () => Buffer.from('{"step":1}')
            })
        }
    );
    assert(firstOkRes.statusCode === 200 && networkFailLookupCalls === 1, 'İlk istek DNS kararını önbelleğe almalı');

    const fallbackAfterNetErrRes = await tmdbFunction.handler(
        { httpMethod: 'GET', queryStringParameters: { target: 'api', path: '/3/movie/550' } },
        {
            lookupImpl: async () => {
                networkFailLookupCalls += 1;
                return [{ address: '3.160.57.74', family: 4 }];
            },
            fetchImpl: async () => {
                throw new Error('ECONNRESET');
            },
            dohResolver: async () => {
                networkFailDohCalls += 1;
                return '3.160.57.74';
            },
            directIpRequest: async () => ({
                statusCode: 200,
                contentType: 'application/json',
                bodyBuffer: Buffer.from('{"step":2}')
            })
        }
    );
    assert(fallbackAfterNetErrRes.statusCode === 200, 'Ağ hatasında DoH fallback 200 dönmeli');
    assert(networkFailDohCalls === 1, 'Ağ hatasında DoH fallback tetiklenmeli');
    assert(networkFailLookupCalls === 1, 'İkinci istek önce önbellekli false kararını kullanmış olmalı');

    // Stale false kararının temizlendiğini doğrula (sonraki istek lookupImpl'ı tekrar çağırmalı)
    const afterInvalidationDecision = await tmdbFunction.shouldUseDohFallback('api.themoviedb.org', async () => {
        networkFailLookupCalls += 1;
        return [{ address: '127.0.0.1', family: 4 }];
    });
    assert(
        afterInvalidationDecision === true && networkFailLookupCalls === 2,
        'Ağ hatası sonrası eski false DNS kararı geçersiz kılınmalı ve yeni lookup yapılmalı'
    );

    // 3) DNS lookup timeout fallback
    tmdbFunction._resetDohCache();
    let hangingTimer = null;
    const timedOutDecision = await tmdbFunction.shouldUseDohFallback(
        'api.themoviedb.org',
        () => new Promise(resolve => {
            hangingTimer = setTimeout(() => resolve([{ address: '3.160.57.74', family: 4 }]), 5000);
            hangingTimer.unref?.();
        }),
        30
    );
    if (hangingTimer) clearTimeout(hangingTimer);
    assert(timedOutDecision === true, 'Zaman aşımına uğrayan sistem DNS sorgusu DoH fallback (true) dönmeli');

    // 3b) Başarısız lookup kararı 10 sn, gerçek DNS yanıtı (sinkhole/genel IP) 5 dk önbellekte kalmalı
    const originalDateNow = Date.now;
    let fakeNow = originalDateNow();
    Date.now = () => fakeNow;
    try {
        const publicLookup = async () => [{ address: '3.160.57.74', family: 4 }];
        for (const [label, failingLookup, timeoutMs] of [
            ['zaman aşımı', () => new Promise(() => {}), 10],
            ['hata', async () => { throw new Error('EAI_AGAIN'); }],
            ['boş dizi', async () => []],
            ['dizi olmayan yanıt', async () => null]
        ]) {
            tmdbFunction._resetDohCache();
            let failureLookupCalls = 0;
            const decide = (lookup, lookupTimeoutMs) => tmdbFunction.shouldUseDohFallback('api.themoviedb.org', (...args) => {
                failureLookupCalls += 1;
                return lookup(...args);
            }, lookupTimeoutMs);

            assert(await decide(failingLookup, timeoutMs) === true, `Başarısız lookup (${label}) true dönmeli`);
            fakeNow += 9_999;
            assert(
                await decide(publicLookup) === true && failureLookupCalls === 1,
                `Başarısız lookup (${label}) kararı 10 sn içinde önbellekten dönmeli`
            );
            fakeNow += 2;
            assert(
                await decide(publicLookup) === false && failureLookupCalls === 2,
                `Başarısız lookup (${label}) kararı 10 sn sonra yeni lookup ile yenilenmeli`
            );
        }

        for (const [label, address, expected] of [
            ['sinkhole', '127.0.0.1', true],
            ['genel IP', '3.160.57.74', false]
        ]) {
            tmdbFunction._resetDohCache();
            let answeredLookupCalls = 0;
            const answeredLookup = async () => {
                answeredLookupCalls += 1;
                return [{ address, family: 4 }];
            };
            const decide = () => tmdbFunction.shouldUseDohFallback('api.themoviedb.org', answeredLookup);

            assert(await decide() === expected, `${label} yanıtı ${expected} dönmeli`);
            for (const elapsedMs of [10_001, 5 * 60 * 1000 - 10_002]) {
                fakeNow += elapsedMs;
                assert(
                    await decide() === expected && answeredLookupCalls === 1,
                    `${label} kararı 5 dk boyunca önbellekten dönmeli`
                );
            }
            fakeNow += 2;
            assert(
                await decide() === expected && answeredLookupCalls === 2,
                `${label} kararı 5 dk sonra yeni lookup ile yenilenmeli`
            );
        }
    } finally {
        Date.now = originalDateNow;
        tmdbFunction._resetDohCache();
    }

    // 4) Concurrent cold DoH deduplication (5 callers -> 1 parallel race = 2 provider fetches)
    tmdbFunction._resetDohCache();
    let concurrentDohFetchCalls = 0;
    const concurrentDohFetch = async url => {
        concurrentDohFetchCalls += 1;
        await new Promise(resolve => setTimeout(resolve, 20));
        return {
            ok: true,
            json: async () => ({
                Answer: [{ type: 1, TTL: 120, data: url.includes('cloudflare') ? '3.160.57.74' : '3.160.57.75' }]
            })
        };
    };
    const concurrentIps = await Promise.all(
        Array.from({ length: 5 }, () => tmdbFunction.resolveUpstreamIpViaDoh('api.themoviedb.org', concurrentDohFetch))
    );
    assert(
        concurrentDohFetchCalls === 2,
        `5 eşzamanlı soğuk DoH çağrısı tek paralel yarış (2 istek) başlatmalı, gelen: ${concurrentDohFetchCalls}`
    );
    assert(
        concurrentIps.every(ip => ip === concurrentIps[0] && tmdbFunction.isValidPublicIpv4(ip)),
        'Tüm eşzamanlı DoH çağrıları aynı geçerli genel IPv4 adresini almalı'
    );

    // 5) Parallel DoH provider failover & aborting losing provider + all-fail without caching
    tmdbFunction._resetDohCache();
    let cloudflareAborted = false;
    const failoverDohFetch = (url, init) => {
        if (url.includes('cloudflare-dns.com')) {
            return new Promise((_, reject) => {
                init.signal.addEventListener('abort', () => {
                    cloudflareAborted = true;
                    const abortErr = new Error('Aborted');
                    abortErr.name = 'AbortError';
                    reject(abortErr);
                });
            });
        }
        return new Promise(resolve => {
            setTimeout(() => {
                resolve({
                    ok: true,
                    json: async () => ({
                        Answer: [{ type: 1, TTL: 90, data: '79.127.134.129' }]
                    })
                });
            }, 15);
        });
    };
    const failoverIp = await tmdbFunction.resolveUpstreamIpViaDoh('image.tmdb.org', failoverDohFetch);
    assert(failoverIp === '79.127.134.129', `Paralel DoH hızlı Google yanıtını döndürmeli, gelen: ${failoverIp}`);
    assert(cloudflareAborted === true, 'Kazanan DoH sağlayıcısından sonra kaybeden sağlayıcı iptal edilmeli');

    tmdbFunction._resetDohCache();
    let failThenRetryCount = 0;
    const failAllDoh = async () => {
        failThenRetryCount += 1;
        return { ok: false, status: 503 };
    };
    const failedIp = await tmdbFunction.resolveUpstreamIpViaDoh('api.themoviedb.org', failAllDoh);
    assert(failedIp === null && failThenRetryCount === 2, 'Tüm DoH sağlayıcıları başarısız olursa null dönmeli');
    const retryIp = await tmdbFunction.resolveUpstreamIpViaDoh('api.themoviedb.org', async () => {
        failThenRetryCount += 1;
        return {
            ok: true,
            json: async () => ({ Answer: [{ type: 1, TTL: 60, data: '3.160.57.74' }] })
        };
    });
    assert(retryIp === '3.160.57.74' && failThenRetryCount === 4, 'Başarısız DoH sonucu önbelleklenmemeli');

    // 6) requestViaResolvedIp: gzip, br, deflate decompression, Accept-Encoding, and maxBytes enforcement
    const sampleJson = JSON.stringify({ id: 550, title: 'Dövüş Kulübü', items: Array.from({ length: 50 }, (_, i) => i) });
    for (const [encoding, compressedBody] of [
        ['gzip', zlib.gzipSync(Buffer.from(sampleJson))],
        ['br', zlib.brotliCompressSync(Buffer.from(sampleJson))],
        ['deflate', zlib.deflateSync(Buffer.from(sampleJson))]
    ]) {
        const { requestImpl, state } = createMockHttpsRequest({
            statusCode: 200,
            headers: {
                'content-type': 'application/json; charset=utf-8',
                'content-encoding': encoding
            },
            body: compressedBody
        });
        const out = await tmdbFunction.requestViaResolvedIp(
            '3.160.57.74',
            'api.themoviedb.org',
            '/3/movie/550',
            'application/json',
            2 * 1024 * 1024,
            5000,
            requestImpl
        );
        assert(
            state.capturedOptions.headers['Accept-Encoding'] === 'gzip, deflate, br',
            'JSON direct-IP isteği Accept-Encoding: gzip, deflate, br göndermeli'
        );
        assert(
            out.statusCode === 200 && out.bodyBuffer.toString('utf8') === sampleJson,
            `${encoding} sıkıştırmalı yanıt doğru açılmalı`
        );
    }

    // Image request must keep Accept-Encoding: identity
    {
        const { requestImpl, state } = createMockHttpsRequest({
            statusCode: 200,
            headers: { 'content-type': 'image/png' },
            body: VALID_1X1_PNG
        });
        const imgOut = await tmdbFunction.requestViaResolvedIp(
            '79.127.134.129',
            'image.tmdb.org',
            '/t/p/w500/poster.png',
            'image/*',
            5 * 1024 * 1024,
            5000,
            requestImpl
        );
        assert(
            state.capturedOptions.headers['Accept-Encoding'] === 'identity',
            'Görsel direct-IP isteği Accept-Encoding: identity göndermeli'
        );
        assert(imgOut.bodyBuffer.equals(VALID_1X1_PNG), 'Görsel direct-IP baytları korunmalı');
    }

    // Decompressed size exceeding maxBytes (compression bomb protection) -> destroys res & req, rejects, handler returns 502
    {
        const expandedPayload = Buffer.from('A'.repeat(20_000));
        const gzipBomb = zlib.gzipSync(expandedPayload);
        assert(gzipBomb.length < 1024, 'Test sıkıştırılmış yükü maxBytes sınırından küçük olmalı');
        const { requestImpl, state } = createMockHttpsRequest({
            statusCode: 200,
            headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
            body: gzipBomb
        });

        let limitError = null;
        try {
            await tmdbFunction.requestViaResolvedIp(
                '3.160.57.74',
                'api.themoviedb.org',
                '/3/movie/550',
                'application/json',
                1024,
                5000,
                requestImpl
            );
        } catch (err) {
            limitError = err;
        }
        assert(
            limitError && limitError.message.includes('size limit exceeded'),
            'Açılmış boyutu maxBytes aşan sıkıştırılmış yanıt reddedilmeli'
        );
        assert(state.resDestroyed && state.reqDestroyed, 'Limit aşımında hem yanıt akışı hem istek sonlandırılmalı');

        // Verify handler maps this error to 502
        tmdbFunction._resetDohCache();
        const originalConsoleError = console.error;
        try {
            console.error = () => {};
            const bombHandlerRes = await tmdbFunction.handler(
                { httpMethod: 'GET', queryStringParameters: { target: 'api', path: '/3/movie/550' } },
                {
                    lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }],
                    dohResolver: async () => '3.160.57.74',
                    directIpRequest: (ip, host, p, accept, _max, timeout) => {
                        const mock = createMockHttpsRequest({
                            statusCode: 200,
                            headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
                            body: gzipBomb
                        });
                        return tmdbFunction.requestViaResolvedIp(ip, host, p, accept, 1024, timeout, mock.requestImpl);
                    }
                }
            );
            assert(bombHandlerRes.statusCode === 502, `maxBytes aşımı handler tarafında 502 dönmeli, gelen: ${bombHandlerRes.statusCode}`);
        } finally {
            console.error = originalConsoleError;
        }
    }

    // Corrupted gzip stream -> destroys res & req and rejects
    {
        const { requestImpl, state } = createMockHttpsRequest({
            statusCode: 200,
            headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
            body: Buffer.from('not-valid-gzip-data')
        });
        let corruptErr = null;
        try {
            await tmdbFunction.requestViaResolvedIp(
                '3.160.57.74',
                'api.themoviedb.org',
                '/3/movie/550',
                'application/json',
                2 * 1024 * 1024,
                5000,
                requestImpl
            );
        } catch (err) {
            corruptErr = err;
        }
        assert(Boolean(corruptErr), 'Bozuk gzip akışı hata vermeli');
        assert(state.resDestroyed && state.reqDestroyed, 'Bozuk gzip akışında hem yanıt hem istek sonlandırılmalı');
    }

    tmdbFunction._resetDohCache();
}

async function runImdbEnrichmentUnitTests() {
    const index = parseRatingsTsvToBinaryBuffer(
        'tconst\taverageRating\tnumVotes\ntt0137523\t8.8\t1000\ntt0903747\t9.5\t1000\n'
    );
    const requestApi = (upstreamPath, body, statusCode = 200) => tmdbFunction.handler({
        httpMethod: 'GET',
        queryStringParameters: { target: 'api', path: upstreamPath }
    }, {
        lookupImpl: async () => [{ address: '3.160.57.74', family: 4 }],
        fetchImpl: async () => ({
            status: statusCode,
            headers: { get: () => 'application/json' },
            arrayBuffer: async () => Buffer.from(body)
        })
    });

    tmdbFunction._setIndexBufferForTests(index);
    try {
        const moviePath = '/3/movie/550?language=tr-TR&append_to_response=videos,credits,recommendations,external_ids';
        const movieBody = '{ "id": 550, "external_ids": { "imdb_id": "tt0137523" } }';
        const movieResponse = await requestApi(moviePath, movieBody);
        const movie = JSON.parse(movieResponse.body);
        assert(movieResponse.statusCode === 200 && movie.id === 550, 'Film detay yanıtı korunmalı');
        assert(movie.imdb_rating === '8.8' && movie.imdb_rating_source === 'imdb-dataset',
            'Film detayına yerel IMDb puanı ve kaynak eklenmeli');

        const tvResponse = await requestApi(
            '/3/tv/1396?append_to_response=external_ids',
            '{"id":1396,"imdb_id":"tt0137523","external_ids":{"imdb_id":"tt0903747"}}'
        );
        const tv = JSON.parse(tvResponse.body);
        assert(tvResponse.statusCode === 200 && tv.imdb_rating === '9.5' && tv.imdb_rating_source === 'imdb-dataset',
            'Dizi detayında external_ids.imdb_id öncelikli olmalı');

        const topLevelResponse = await requestApi('/3/movie/550', '{"imdb_id":"tt0137523"}');
        assert(topLevelResponse.statusCode === 200 && JSON.parse(topLevelResponse.body).imdb_rating === '8.8',
            'Üst düzey imdb_id kullanılarak IMDb puanı bulunabilmeli');

        const passthroughBody = '{ "imdb_id": "tt0137523", "imdb_rating": "7.0" }\n';
        for (const upstreamPath of [
            '/3/movie/popular',
            '/3/search/multi?query=test',
            '/3/discover/movie',
            '/3/movie/550/credits',
            '/3/movie/550/watch/providers',
            '/3/collection/10'
        ]) {
            const response = await requestApi(upstreamPath, passthroughBody);
            assert(response.statusCode === 200 && response.body === passthroughBody,
                'Detay dışı yanıtın özgün gövdesi ve puanı korunmalı: ' + upstreamPath);
        }

        for (const [body, statusCode] of [
            ['{ "imdb_id": "tt9999999" }', 200],
            ['{broken', 200],
            [' null ', 200],
            [' [{"imdb_id":"tt0137523"}] ', 200],
            [movieBody, 404]
        ]) {
            const response = await requestApi(moviePath, body, statusCode);
            assert(response.statusCode === statusCode && response.body === body,
                'IMDb puanı eklenemediğinde özgün durum kodu ve gövde korunmalı: ' + statusCode + ', ' + body);
        }
    } finally {
        tmdbFunction._setIndexBufferForTests(null);
    }
}

async function runAsyncIndexPreloadUnitTests() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'filmimnerede-tmdb-preload-'));
    const indexPath = path.join(directory, 'imdb-ratings.bin.gz');
    const missingPath = path.join(directory, 'missing.bin.gz');
    const gzippedIndex = zlib.gzipSync(parseRatingsTsvToBinaryBuffer(
        'tconst\taverageRating\tnumVotes\ntt0137523\t8.8\t1000\n'
    ));
    fs.writeFileSync(indexPath, gzippedIndex);

    const originalStatSync = fs.statSync;
    const originalReadFile = fs.promises.readFile;
    let statSyncCalls = 0;
    let readFileCalls = 0;

    fs.statSync = (...args) => {
        if (args[0] === indexPath || args[0] === missingPath) {
            statSyncCalls += 1;
        }
        return originalStatSync(...args);
    };
    fs.promises.readFile = async (...args) => {
        if (args[0] === indexPath || args[0] === missingPath) {
            readFileCalls += 1;
        }
        return originalReadFile(...args);
    };

    try {
        // 1) Detail path starts index preloading before upstream fetch completes
        tmdbFunction._resetIndexCache();
        tmdbFunction._setIndexPathForTests(indexPath);

        let readFileCallsDuringFetch = -1;
        const detailRes = await tmdbFunction.handler({
            httpMethod: 'GET',
            queryStringParameters: {
                target: 'api',
                path: '/3/movie/550?append_to_response=external_ids'
            }
        }, {
            lookupImpl: async () => [{ address: '3.160.57.74', family: 4 }],
            fetchImpl: async () => {
                readFileCallsDuringFetch = readFileCalls;
                return {
                    status: 200,
                    headers: { get: () => 'application/json' },
                    arrayBuffer: async () => Buffer.from('{"id":550,"external_ids":{"imdb_id":"tt0137523"}}')
                };
            }
        });
        assert(detailRes.statusCode === 200, 'Detay isteği 200 dönmeli');
        assert(readFileCallsDuringFetch === 1,
            `IMDb indeksi upstream fetch tamamlanmadan önce ön yüklenmeliydi, readFileCalls=${readFileCallsDuringFetch}`);
        const detailJson = JSON.parse(detailRes.body);
        assert(detailJson.imdb_rating === '8.8' && detailJson.imdb_rating_source === 'imdb-dataset',
            'Ön yüklenen indeksle detay yanıtı zenginleştirilmeli');
        assert(statSyncCalls === 0, `Asenkron ön yükleme fs.statSync çağırmamalı, gelen: ${statSyncCalls}`);

        // 2) Warm detail request uses cached buffer with zero readFile and zero statSync calls
        const warmRes = await tmdbFunction.handler({
            httpMethod: 'GET',
            queryStringParameters: { target: 'api', path: '/3/movie/550' }
        }, {
            lookupImpl: async () => [{ address: '3.160.57.74', family: 4 }],
            fetchImpl: async () => ({
                status: 200,
                headers: { get: () => 'application/json' },
                arrayBuffer: async () => Buffer.from('{"id":550,"imdb_id":"tt0137523"}')
            })
        });
        assert(warmRes.statusCode === 200 && JSON.parse(warmRes.body).imdb_rating === '8.8',
            'Sıcak detay isteği önbellekteki indeksi kullanmalı');
        assert(readFileCalls === 1, `Sıcak detay isteği dosyayı tekrar okumamalı, gelen: ${readFileCalls}`);
        assert(statSyncCalls === 0, `Sıcak detay isteği fs.statSync çağırmamalı, gelen: ${statSyncCalls}`);

        // 3) Non-detail API path does not trigger index preloading
        tmdbFunction._resetIndexCache();
        tmdbFunction._setIndexPathForTests(indexPath);
        readFileCalls = 0;
        const popularRes = await tmdbFunction.handler({
            httpMethod: 'GET',
            queryStringParameters: { target: 'api', path: '/3/movie/popular?language=tr-TR' }
        }, {
            lookupImpl: async () => [{ address: '3.160.57.74', family: 4 }],
            fetchImpl: async () => ({
                status: 200,
                headers: { get: () => 'application/json' },
                arrayBuffer: async () => Buffer.from('{"results":[]}')
            })
        });
        assert(popularRes.statusCode === 200, 'Detay dışı istek 200 dönmeli');
        assert(readFileCalls === 0, `Detay dışı istek IMDb indeksini yüklememeli, gelen: ${readFileCalls}`);

        // 4) Failed upstream fetch with missing index never triggers unhandledRejection
        const unhandled = [];
        const onUnhandled = reason => unhandled.push(reason);
        process.on('unhandledRejection', onUnhandled);
        try {
            tmdbFunction._resetIndexCache();
            tmdbFunction._setIndexPathForTests(missingPath);
            const failedRes = await tmdbFunction.handler({
                httpMethod: 'GET',
                queryStringParameters: { target: 'api', path: '/3/movie/550' }
            }, {
                lookupImpl: async () => [{ address: '3.160.57.74', family: 4 }],
                fetchImpl: async () => {
                    throw new Error('upstream down');
                },
                dohResolver: async () => null
            });
            await new Promise(resolve => setImmediate(resolve));
            assert(failedRes.statusCode === 502, `Başarısız upstream 502 dönmeli, gelen: ${failedRes.statusCode}`);
            assert(unhandled.length === 0, 'Eksik indeks ve başarısız upstream unhandledRejection üretmemeli');
        } finally {
            process.off('unhandledRejection', onUnhandled);
        }
    } finally {
        fs.statSync = originalStatSync;
        fs.promises.readFile = originalReadFile;
        tmdbFunction._resetIndexCache();
        tmdbFunction._setIndexBufferForTests(null);
        fs.rmSync(indexPath, { force: true });
        fs.rmdirSync(directory);
    }
}

async function runRateLimitUnitTests() {
    let now = 0;
    tmdbFunction._resetRateLimit({ now: () => now });
    tmdbFunction._resetDohCache();

    let lookupCalls = 0;
    let fetchCalls = 0;
    const deps = {
        lookupImpl: async () => {
            lookupCalls += 1;
            return [{ address: '3.160.57.74', family: 4 }];
        },
        fetchImpl: async url => {
            fetchCalls += 1;
            const isImage = new URL(url).hostname === 'image.tmdb.org';
            return {
                status: 200,
                headers: { get: () => isImage ? 'image/png' : 'application/json' },
                arrayBuffer: async () => isImage ? VALID_1X1_PNG : Buffer.from('{}')
            };
        }
    };

    const clientHeaders = { 'X-Nf-Client-Connection-Ip': '203.0.113.10' };
    const apiQuery = { path: '/3/movie/550' };
    const imageQuery = { target: '  ImAgE  ', path: '/t/p/w500/poster.png' };
    const probeQuery = { probe: '1', target: 'image' };
    const sendRequest = (queryStringParameters, headers = clientHeaders, httpMethod = 'GET') =>
        tmdbFunction.handler({ httpMethod, queryStringParameters, headers }, deps);

    for (let request = 1; request <= 120; request += 1) {
        const response = await sendRequest(apiQuery);
        assert(response.statusCode === 200, `API isteği ${request} için 200 dönmeli`);
    }

    now = 1_250;
    const limitedApi = await sendRequest(apiQuery);
    assert(limitedApi.statusCode === 429, '121. API isteği 429 dönmeli');
    assert(limitedApi.headers['Retry-After'] === '59', 'Retry-After kalan süreyi 59 saniyeye yuvarlamalı');
    assert(limitedApi.headers['Cache-Control'] === 'no-store', '429 yanıtı önbelleklenmemeli');
    assert(
        JSON.parse(limitedApi.body).error === 'Çok fazla istek. Lütfen biraz sonra tekrar deneyin.',
        '429 yanıtı beklenen Türkçe hata mesajını içermeli'
    );
    assert(lookupCalls === 1 && fetchCalls === 120, 'DNS kararı önbellekten dönmeli ve 429 isteği upstream çağrısı yapmamalı');
    assert((await sendRequest({ target: 'other' })).statusCode === 429, 'Kota, hedef ve yol doğrulamasından önce uygulanmalı');

    for (let request = 1; request <= 300; request += 1) {
        const response = await sendRequest(imageQuery);
        assert(response.statusCode === 200, `API kotası doluyken görsel isteği ${request} için 200 dönmeli`);
    }
    assert((await sendRequest(imageQuery)).statusCode === 429, '301. görsel isteği 429 dönmeli');

    for (let request = 1; request <= 30; request += 1) {
        const response = await sendRequest(probeQuery);
        assert(response.statusCode === 200, `API ve görsel kotaları doluyken probe isteği ${request} için 200 dönmeli`);
    }
    assert((await sendRequest({ probe: '1' })).statusCode === 429, '31. probe isteği 429 dönmeli');

    now = 0;
    tmdbFunction._resetRateLimit({ now: () => now, limits: { api: 1 } });
    const netlifyHeaders = {
        'X-Nf-Client-Connection-Ip': ' 203.0.113.10 ',
        'X-Forwarded-For': '192.0.2.10'
    };
    assert((await sendRequest(apiQuery, netlifyHeaders, 'POST')).statusCode === 405, 'POST isteği 405 dönmeli');
    assert((await sendRequest(apiQuery, netlifyHeaders)).statusCode === 200, 'POST isteği GET kotasını tüketmemeli');
    assert(
        (await sendRequest(apiQuery, { ...clientHeaders, 'X-Forwarded-For': '192.0.2.20' })).statusCode === 429,
        'Netlify IP başlığı varken X-Forwarded-For değişikliği kotayı aşamamalı'
    );
    assert((await sendRequest(apiQuery, netlifyHeaders, 'POST')).statusCode === 405, 'Kota doluyken de POST isteği 405 dönmeli');

    const forwardedHeaders = { 'X-Forwarded-For': ' 192.0.2.10 , 192.0.2.20 ' };
    assert((await sendRequest(apiQuery, forwardedHeaders)).statusCode === 200, 'Farklı bir IP için API isteğine izin verilmeli');
    assert(
        (await sendRequest(apiQuery, { 'x-forwarded-for': '192.0.2.10' })).statusCode === 429,
        'X-Forwarded-For listesindeki ilk IP kırpılıp kota anahtarı olarak kullanılmalı'
    );
    assert(
        (await sendRequest(apiQuery, { 'X-Forwarded-For': '192.0.2.20' })).statusCode === 200,
        'X-Forwarded-For listesindeki ikinci IP kendi kotasını korumalı'
    );

    now = 59_999;
    const lastMillisecond = await sendRequest(apiQuery, netlifyHeaders);
    assert(lastMillisecond.statusCode === 429 && lastMillisecond.headers['Retry-After'] === '1', 'Pencerenin son milisaniyesinde Retry-After 1 olmalı');
    now = 60_000;
    assert((await sendRequest(apiQuery, netlifyHeaders)).statusCode === 200, 'Pencere süresi dolduğunda aynı IP yeni kotasını kullanabilmeli');

    assert((await sendRequest({}, {})).statusCode === 400, 'İlk geçersiz GET isteği 400 dönmeli');
    assert(
        (await sendRequest(apiQuery, { 'X-Nf-Client-Connection-Ip': ' ', 'X-Forwarded-For': ' ' })).statusCode === 429,
        'Başlıksız ve boş IP başlıklı istekler aynı kotayı kullanmalı'
    );

    await runRateLimitCapacityTests();
}

async function runRateLimitCapacityTests() {
    let now = 0;
    tmdbFunction._resetRateLimit({ now: () => now, limits: { probe: 1 } });
    const sendProbe = client => tmdbFunction.handler({
        httpMethod: 'GET',
        headers: { 'X-Nf-Client-Connection-Ip': `2001:db8::${client.toString(16)}` },
        queryStringParameters: { probe: '1' }
    });

    for (let client = 1; client <= 5_000; client += 1) {
        if (client === 3) now = 1;
        assert((await sendProbe(client)).statusCode === 200, `Yeni istemci ${client} için probe 200 dönmeli`);
    }

    now = 60_000;
    assert((await sendProbe(5_001)).statusCode === 200, 'Süresi dolmuş kayıtlar yeni istemciye yer açmalı');
    assert((await sendProbe(5_002)).statusCode === 200, 'Süresi dolmuş tüm kayıtlar temizlenmeli');
    assert((await sendProbe(3)).statusCode === 429, 'Süresi dolmamış en eski kayıt temizlikten sonra korunmalı');
    assert((await sendProbe(5_003)).statusCode === 200, 'Dolu kayıt tablosu yeni istemciye yer açmalı');
    assert((await sendProbe(4)).statusCode === 429, 'En eski kayıt çıkarılırken sonraki aktif kayıt korunmalı');
    assert((await sendProbe(3)).statusCode === 200, 'Kapasite dolunca en eski aktif kayıt çıkarılmalı');
}

async function createTestServer() {
    const trackedProxyRequests = [];

    const mockDeps = {
        lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }],
        dohResolver: async (hostname) =>
            hostname === 'image.tmdb.org' ? '79.127.134.129' : '3.160.57.74',
        directIpRequest: async (_ip, host, upstreamPath) => {
            if (host === 'image.tmdb.org') {
                return {
                    statusCode: 200,
                    contentType: 'image/png',
                    bodyBuffer: VALID_1X1_PNG
                };
            }
            return {
                statusCode: 200,
                contentType: 'application/json; charset=utf-8',
                bodyBuffer: Buffer.from(JSON.stringify(createMockTmdbApiPayload(upstreamPath)))
            };
        }
    };

    const server = http.createServer(async (req, res) => {
        const parsed = new URL(req.url, 'http://127.0.0.1');
        const query = Object.fromEntries(parsed.searchParams.entries());

        if (parsed.pathname === '/.netlify/functions/tmdb') {
            trackedProxyRequests.push({
                path: parsed.pathname,
                query
            });
            const out = await tmdbFunction.handler(
                {
                    httpMethod: req.method,
                    queryStringParameters: query,
                    headers: req.headers
                },
                mockDeps
            );
            res.writeHead(out.statusCode || 200, out.headers || { 'Content-Type': 'application/json' });
            if (out.isBase64Encoded) {
                res.end(Buffer.from(out.body || '', 'base64'));
            } else {
                res.end(out.body || '');
            }
            return;
        }

        if (parsed.pathname === '/.netlify/functions/omdb') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ Response: 'False', Error: 'Test stub' }));
            return;
        }

        const cleanPath = parsed.pathname === '/' ? '/index.html' : parsed.pathname;
        const filePath = path.join(ROOT_DIR, decodeURIComponent(cleanPath));
        if (!filePath.startsWith(ROOT_DIR)) {
            res.writeHead(403);
            res.end('Forbidden');
            return;
        }

        fs.readFile(filePath, (err, content) => {
            if (err) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            const ext = path.extname(filePath).toLowerCase();
            res.writeHead(200, {
                'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
                'Cache-Control': 'no-cache'
            });
            res.end(content);
        });
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return {
        server,
        port: server.address().port,
        trackedProxyRequests
    };
}

async function createIsolatedPage(browser) {
    const context =
        typeof browser.createBrowserContext === 'function'
            ? await browser.createBrowserContext()
            : await browser.createIncognitoBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    return { context, page };
}

async function runBrowserIntegrationTests() {
    tmdbFunction._setIndexBufferForTests(null);
    tmdbFunction._resetRateLimit();
    tmdbFunction._resetDohCache();
    console.log('2) TMDB API proxy ve görsel fallback entegrasyon testleri çalıştırılıyor...');
    let testServer;
    let browser;

    try {
        testServer = await createTestServer();
        const { port, trackedProxyRequests } = testServer;

        const assertApiProxyRequests = requests => {
            assert(requests.length > 0, 'Tarayıcı en az bir TMDB API isteği göndermeli');
            assert(requests.every(rawUrl => {
                const url = new URL(rawUrl);
                return url.origin === `http://127.0.0.1:${port}` &&
                    url.pathname === '/.netlify/functions/tmdb' &&
                    url.searchParams.get('target') === 'api' &&
                    !url.searchParams.has('api_key') &&
                    !new URL(toTmdbApiUrl(rawUrl)).searchParams.has('api_key');
            }), 'Tüm TMDB API istekleri anahtarsız ve aynı origin proxy üzerinden yapılmalı; doğrudan API isteği olmamalı');
        };

        browser = await puppeteer.launch({
            headless: 'new',
            executablePath: getBrowserExecutablePath(),
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });

        // (a) API her zaman proxy üzerinden, sağlıklı görseller doğrudan yüklenmeli.
        {
            trackedProxyRequests.length = 0;
            const apiRequests = [];
            const directImageRequests = [];
            const { context, page } = await createIsolatedPage(browser);
            await page.setRequestInterception(true);
            page.on('request', req => {
                const rawUrl = req.url();
                const reqUrl = toTmdbApiUrl(rawUrl);
                if (reqUrl.startsWith('https://api.themoviedb.org/')) {
                    apiRequests.push(rawUrl);
                    // Proxy isteklerini aynı mock verisini sunan yerel sunucu yanıtlar.
                    if (rawUrl === reqUrl) req.abort();
                    else req.continue();
                    return;
                }
                if (reqUrl.startsWith('https://image.tmdb.org/')) {
                    directImageRequests.push(rawUrl);
                    req.respond({
                        status: 200,
                        headers: { 'Access-Control-Allow-Origin': '*' },
                        contentType: 'image/png',
                        body: VALID_1X1_PNG
                    });
                    return;
                }
                if (reqUrl.startsWith(`http://127.0.0.1:${port}/`)) {
                    req.continue();
                    return;
                }
                req.abort();
            });

            await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle2' });
            await page.waitForSelector('.movie-card', { timeout: 10000 });

            const state = await page.evaluate(() => window.getTmdbFallbackState());
            assert(!state.imageActive, 'Normal ağda görsel fallback kapalı kalmalı');
            assertApiProxyRequests(apiRequests);
            assert(directImageRequests.length > 0, 'Sağlıklı TMDB görselleri doğrudan yüklenmeli');
            assert(trackedProxyRequests.some(r => r.query?.target === 'api'), 'API proxy istekleri yerel mock sunucusuna ulaşmalı');
            assert(
                !trackedProxyRequests.some(r => r.query?.target === 'image' || r.query?.probe === '1'),
                'Normal ağda görsel proxy veya probe isteği olmamalı'
            );

            // (c) Kullanıcı/UI kaynaklı AbortError fallback tetiklememeli
            const abortName = await page.evaluate(async () => {
                const controller = new AbortController();
                const req = fetch(window.buildTmdbProxyUrl('api', 'https://api.themoviedb.org/3/movie/550'), {
                    signal: controller.signal
                });
                controller.abort();
                try {
                    await req;
                    return null;
                } catch (err) {
                    return err.name;
                }
            });
            assert(abortName === 'AbortError', `AbortController testi AbortError üretmeli, gelen: ${abortName}`);
            const stateAfterAbort = await page.evaluate(() => window.getTmdbFallbackState());
            assert(!stateAfterAbort.imageActive, 'AbortError görsel fallback modunu açmamalı');
            assert(!trackedProxyRequests.some(r => r.query?.probe === '1'), 'AbortError probe isteği atmamalı');
            assertApiProxyRequests(apiRequests);

            await context.close();
            console.log('✓ API proxy, doğrudan görseller ve AbortError yalıtımı kontrolleri geçti.');
        }

        // (b) Görsel bağlantısı reddedilince tek probe ve görsel proxy fallback çalışmalı.
        {
            trackedProxyRequests.length = 0;
            const apiRequests = [];
            const { context, page } = await createIsolatedPage(browser);
            await page.setRequestInterception(true);
            page.on('request', req => {
                const rawUrl = req.url();
                const reqUrl = toTmdbApiUrl(rawUrl);
                if (reqUrl.startsWith('https://api.themoviedb.org/')) {
                    apiRequests.push(rawUrl);
                    if (rawUrl === reqUrl) req.abort();
                    else req.continue();
                    return;
                }
                if (reqUrl.startsWith('https://image.tmdb.org/')) {
                    req.abort('connectionrefused');
                    return;
                }
                if (reqUrl.startsWith(`http://127.0.0.1:${port}/`)) {
                    req.continue();
                    return;
                }
                req.abort();
            });

            await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(
                () => {
                    const state = window.getTmdbFallbackState?.();
                    const cards = document.querySelectorAll('.movie-card');
                    const poster = cards[0]?.querySelector('img');
                    return (
                        state?.imageActive === true &&
                        cards.length > 0 &&
                        poster &&
                        poster.src.includes('/.netlify/functions/tmdb') &&
                        poster.complete &&
                        poster.naturalWidth > 0
                    );
                },
                { timeout: 15000 }
            );

            // Platform sekmesine geçildiğinde lazy statik platform logolarının da fallback proxy üzerinden yüklendiğini doğrula
            await page.evaluate(() => navigate('platform'));
            await page.waitForFunction(
                () => {
                    const logos = Array.from(document.querySelectorAll('#btn-prov-8 img, #btn-prov-119 img, #btn-prov-337 img')).filter(img => {
                        const raw = img.getAttribute('src') || '';
                        return decodeURIComponent(raw).includes('/t/p/w154/');
                    });
                    return (
                        logos.length >= 3 &&
                        logos.every(
                            img =>
                                img.src.includes('/.netlify/functions/tmdb?target=image') &&
                                img.complete &&
                                img.naturalWidth > 0
                        )
                    );
                },
                { timeout: 15000 }
            );

            // Statik platform logolarının da yeniden yazıldığını ve yüklendiğini doğrula
            const staticLogoCheck = await page.evaluate(() => {
                const logos = Array.from(document.querySelectorAll('#btn-prov-8 img, #btn-prov-119 img, #btn-prov-337 img')).filter(img => {
                    const raw = img.getAttribute('src') || '';
                    return decodeURIComponent(raw).includes('/t/p/w154/');
                });
                return {
                    count: logos.length,
                    allProxiedAndLoaded:
                        logos.length >= 3 &&
                        logos.every(
                            img =>
                                img.src.includes('/.netlify/functions/tmdb?target=image') &&
                                img.complete &&
                                img.naturalWidth > 0
                        )
                };
            });
            assert(staticLogoCheck.count >= 3, 'Statik platform logo görselleri bulunmalı');
            assert(
                staticLogoCheck.allProxiedAndLoaded,
                'Statik platform logoları da fallback proxy üzerinden yüklenmiş olmalı'
            );

            const probeCalls = trackedProxyRequests.filter(r => r.query?.probe === '1');
            const apiCalls = trackedProxyRequests.filter(r => r.query?.target === 'api');
            const imageCalls = trackedProxyRequests.filter(r => r.query?.target === 'image');

            assert(probeCalls.length === 1, `Probe tam olarak 1 kez çağrılmalıydı, gelen: ${probeCalls.length}`);
            assertApiProxyRequests(apiRequests);
            assert(apiCalls.length > 0, 'API çağrıları /.netlify/functions/tmdb üzerinden yapılmalıydı');
            assert(apiCalls.every(r => !new URL(r.query.path, 'https://api.themoviedb.org').searchParams.has('api_key')), 'Tarayıcı proxy isteklerinde api_key bulunmamalı');
            assert(imageCalls.length > 0, 'Görsel çağrıları /.netlify/functions/tmdb üzerinden yapılmalıydı');

            await context.close();
            console.log('✓ API proxy, tek probe ve görsel proxy fallback kontrolleri geçti.');
        }
    } finally {
        try {
            if (browser) {
                await browser.close();
            }
        } finally {
            tmdbFunction._resetIndexCache();
            testServer?.server.close();
            tmdbFunction._resetRateLimit();
            tmdbFunction._resetDohCache();
        }
    }
}

(async () => {
    const originalApiKey = process.env.TMDB_API_KEY;
    try {
        process.env.TMDB_API_KEY = '  SERVER_TEST_KEY  ';
        await runHandlerUnitTests();
        await runBrowserIntegrationTests();
        console.log('ALL TMDB PROXY REGRESSION TESTS PASSED.');
    } catch (error) {
        console.error('TMDB PROXY REGRESSION TEST FAILED:', error);
        process.exitCode = 1;
    } finally {
        if (originalApiKey === undefined) delete process.env.TMDB_API_KEY;
        else process.env.TMDB_API_KEY = originalApiKey;
    }
})();
