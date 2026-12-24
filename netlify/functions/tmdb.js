const dns = require('dns');
const https = require('https');
const zlib = require('zlib');
const {
    loadIndexBufferAsync,
    lookupImdbRating,
    lookupImdbRatingInBuffer,
    _resetIndexCache,
    _setIndexPathForTests,
    _setIndexBufferForTests
} = require('./lib/imdb-ratings-index');

const TMDB_API_HOST = 'api.themoviedb.org';
const TMDB_IMAGE_HOST = 'image.tmdb.org';
const TMDB_TIMEOUT_MS = 9500;
const DOH_TIMEOUT_MS = 4000;
const DOH_CACHE_TTL_MS = 5 * 60 * 1000;
const DNS_LOOKUP_TIMEOUT_MS = 1500;
const DNS_DECISION_CACHE_TTL_MS = 5 * 60 * 1000;
const DNS_DECISION_FAILURE_TTL_MS = 10 * 1000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const ALLOWED_IMAGE_PATH_PATTERN =
    /^\/t\/p\/(?:original|w45|w92|w154|w185|w300|w342|w500|w780|w1280|h632)\/[A-Za-z0-9._-]+\.(?:jpe?g|png|webp|gif|avif)$/i;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif'
]);

const ENRICHABLE_DETAIL_PATH_PATTERN = /^\/3\/(?:movie|tv)\/\d+(?:\?|$)/;

const ALLOWED_API_PATH_PREFIXES = [
    '/3/movie/',
    '/3/tv/',
    '/3/person/',
    '/3/search/',
    '/3/discover/',
    '/3/trending/',
    '/3/genre/',
    '/3/collection/',
    '/3/watch/providers/',
    '/3/find/'
];

const IPV4_PATTERN =
    /^(?:\d{1,3}\.){3}\d{1,3}$/;

const dohIpCache = new Map();
const dohInFlight = new Map();
const dnsDecisionCache = new Map();
const dnsDecisionInFlight = new Map();

// İstek sınırı tek bir fonksiyon örneğinde geçerli olan en iyi çaba korumasıdır.
const MAX_RATE_LIMIT_CLIENTS = 5000;
const DEFAULT_RATE_LIMIT = {
    windowMs: 60_000,
    now: Date.now,
    limits: { api: 120, image: 300, probe: 30 }
};
const clientWindows = new Map();
let rateLimit = createDefaultRateLimit();

function createDefaultRateLimit(options = {}) {
    return {
        ...DEFAULT_RATE_LIMIT,
        ...options,
        limits: { ...DEFAULT_RATE_LIMIT.limits, ...options?.limits }
    };
}

function _resetRateLimit(options = {}) {
    clientWindows.clear();
    rateLimit = createDefaultRateLimit(options);
}

function getClientKey(headers) {
    const normalizedHeaders = Object.fromEntries(
        Object.entries(headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
    );

    return normalizedHeaders['x-nf-client-connection-ip']?.trim() ||
        normalizedHeaders['x-forwarded-for']?.split(',', 1)[0]?.trim() ||
        'unknown';
}

function getRateLimitBucket(queryParams) {
    if (queryParams?.probe === '1') {
        return 'probe';
    }
    return typeof queryParams?.target === 'string' && queryParams.target.trim().toLowerCase() === 'image'
        ? 'image'
        : 'api';
}

function recordRequest(bucket, clientKey) {
    const now = rateLimit.now();
    const key = `${bucket}:${clientKey}`;
    const limit = rateLimit.limits[bucket];
    let window = clientWindows.get(key);

    if (window && window.expiresAt <= now) {
        clientWindows.delete(key);
        window = undefined;
    }

    if (!window) {
        if (clientWindows.size >= MAX_RATE_LIMIT_CLIENTS) {
            for (const [entryKey, entry] of clientWindows) {
                if (entry.expiresAt <= now) {
                    clientWindows.delete(entryKey);
                }
            }
            if (clientWindows.size >= MAX_RATE_LIMIT_CLIENTS) {
                // Map sırası pencerenin açılış sırasını korur.
                clientWindows.delete(clientWindows.keys().next().value);
            }
        }

        window = { count: 0, expiresAt: now + rateLimit.windowMs };
        clientWindows.set(key, window);
    }

    if (window.count >= limit) {
        return Math.max(1, Math.ceil((window.expiresAt - now) / 1000));
    }

    window.count += 1;
    return 0;
}

function jsonResponse(statusCode, payload, extraHeaders = {}) {
    return {
        statusCode,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            ...extraHeaders
        },
        body: JSON.stringify(payload)
    };
}

function parseIpv4Octets(ipAddress) {
    if (typeof ipAddress !== 'string') {
        return null;
    }

    const trimmed = ipAddress.trim();
    if (!IPV4_PATTERN.test(trimmed)) {
        return null;
    }

    const parts = trimmed.split('.').map(Number);
    if (parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
        return null;
    }

    return parts;
}

function isNonPublicIpv4Octets(parts) {
    const [a, b] = parts;
    return (
        a === 0 || // 0/8
        a === 10 || // 10/8 (RFC 1918)
        (a === 100 && b >= 64 && b <= 127) || // 100.64/10 (CGNAT)
        a === 127 || // 127/8 (Loopback)
        (a === 169 && b === 254) || // 169.254/16 (Link-local)
        (a === 172 && b >= 16 && b <= 31) || // 172.16/12 (RFC 1918)
        (a === 192 && b === 168) || // 192.168/16 (RFC 1918)
        a >= 224 // 224/4 (Multicast) ve 240/4+ (Ayrılmış)
    );
}

function isSinkholeIp(ipAddress) {
    if (typeof ipAddress !== 'string') {
        return true;
    }

    const normalized = ipAddress.trim().toLowerCase();
    if (!normalized) {
        return true;
    }

    if (
        normalized === '::1' ||
        normalized === '::' ||
        /^(?:fc|fd)[0-9a-f]{2}:/.test(normalized) ||
        /^fe[89ab][0-9a-f]:/.test(normalized)
    ) {
        return true;
    }

    const ipv4Candidate = normalized.startsWith('::ffff:')
        ? normalized.slice(7)
        : normalized;

    if (IPV4_PATTERN.test(ipv4Candidate)) {
        const octets = parseIpv4Octets(ipv4Candidate);
        return !octets || isNonPublicIpv4Octets(octets);
    }

    return false;
}

function isValidPublicIpv4(ipAddress) {
    const octets = parseIpv4Octets(ipAddress);
    if (!octets) {
        return false;
    }

    return !isNonPublicIpv4Octets(octets);
}

function validateTmdbTargetAndPath(rawTarget, rawPath) {
    const target =
        typeof rawTarget === 'string' && rawTarget.trim()
            ? rawTarget.trim().toLowerCase()
            : 'api';

    if (target !== 'api' && target !== 'image') {
        return { valid: false, error: 'Geçersiz hedef parametresi.' };
    }

    if (typeof rawPath !== 'string' || !rawPath.trim()) {
        return { valid: false, error: 'Eksik yol parametresi.' };
    }

    const trimmedPath = rawPath.trim();
    if (
        !trimmedPath.startsWith('/') ||
        trimmedPath.startsWith('//') ||
        trimmedPath.includes('\\')
    ) {
        return { valid: false, error: 'Geçersiz TMDB yolu.' };
    }

    const expectedHost = target === 'image' ? TMDB_IMAGE_HOST : TMDB_API_HOST;
    const expectedOrigin = `https://${expectedHost}`;

    let parsed;
    try {
        parsed = new URL(trimmedPath, expectedOrigin);
    } catch (_) {
        return { valid: false, error: 'Geçersiz TMDB URL yapısı.' };
    }

    let decodedPathname;
    try {
        decodedPathname = decodeURIComponent(parsed.pathname);
    } catch (_) {
        return { valid: false, error: 'Geçersiz TMDB yol kodlaması.' };
    }

    if (
        parsed.origin !== expectedOrigin ||
        parsed.username ||
        parsed.password ||
        parsed.pathname.includes('..') ||
        decodedPathname.includes('..') ||
        decodedPathname.includes('\\')
    ) {
        return { valid: false, error: 'Geçersiz TMDB konumu.' };
    }

    if (target === 'api') {
        if (!parsed.pathname.startsWith('/3/') || parsed.pathname.length <= 3) {
            return { valid: false, error: 'Yalnızca TMDB /3/ uç noktaları desteklenir.' };
        }

        const isAllowedApiPath = ALLOWED_API_PATH_PREFIXES.some(
            prefix => parsed.pathname.startsWith(prefix) && parsed.pathname.length > prefix.length
        );
        if (!isAllowedApiPath) {
            return { valid: false, error: 'Desteklenmeyen TMDB uç noktası.' };
        }
        if (
            parsed.pathname.startsWith('/3/find/') &&
            (!/^\/3\/find\/tt\d{7,10}$/.test(parsed.pathname) || parsed.searchParams.get('external_source') !== 'imdb_id')
        ) {
            return { valid: false, error: 'Desteklenmeyen TMDB uç noktası.' };
        }

        return {
            valid: true,
            target: 'api',
            host: TMDB_API_HOST,
            upstreamPath: `${parsed.pathname}${parsed.search}`,
            upstreamUrl: `${expectedOrigin}${parsed.pathname}${parsed.search}`
        };
    }

    if (!ALLOWED_IMAGE_PATH_PATTERN.test(parsed.pathname)) {
        return { valid: false, error: 'Geçersiz TMDB görsel yolu.' };
    }

    return {
        valid: true,
        target: 'image',
        host: TMDB_IMAGE_HOST,
        upstreamPath: parsed.pathname,
        upstreamUrl: `${expectedOrigin}${parsed.pathname}`
    };
}

async function resolveUpstreamIpViaDoh(hostname, fetchImpl = globalThis.fetch) {
    const cached = dohIpCache.get(hostname);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.ip;
    }

    const existingInFlight = dohInFlight.get(hostname);
    if (existingInFlight) {
        return existingInFlight;
    }

    const dohProviders = [
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
        `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`
    ];

    const resolvePromise = (async () => {
        const controllers = dohProviders.map(() => new AbortController());
        const timeoutIds = new Array(dohProviders.length).fill(null);

        const clearProviderTimer = index => {
            if (timeoutIds[index] !== null) {
                clearTimeout(timeoutIds[index]);
                timeoutIds[index] = null;
            }
        };

        const providerPromises = dohProviders.map(async (dohUrl, index) => {
            const controller = controllers[index];
            timeoutIds[index] = setTimeout(() => controller.abort(), DOH_TIMEOUT_MS);

            try {
                const res = await fetchImpl(dohUrl, {
                    method: 'GET',
                    headers: { Accept: 'application/dns-json' },
                    signal: controller.signal
                });

                if (!res || !res.ok) {
                    throw new Error(`DoH provider request failed (${res?.status || 'no-response'})`);
                }

                const payload = await res.json();
                const answers = Array.isArray(payload?.Answer) ? payload.Answer : [];
                const record = answers.find(entry => entry && entry.type === 1 && isValidPublicIpv4(entry.data));

                if (!record) {
                    throw new Error('DoH provider returned no valid public IPv4 answer');
                }

                const ttlSeconds = Number.isFinite(Number(record.TTL))
                    ? Math.max(30, Math.min(300, Number(record.TTL)))
                    : 60;
                return {
                    ip: record.data.trim(),
                    ttlSeconds,
                    winnerIndex: index
                };
            } finally {
                clearProviderTimer(index);
            }
        });

        try {
            const winner = await Promise.any(providerPromises);
            controllers.forEach((ctrl, index) => {
                clearProviderTimer(index);
                if (index !== winner.winnerIndex) {
                    ctrl.abort();
                }
            });
            if (dohInFlight.get(hostname) === resolvePromise) {
                dohIpCache.set(hostname, {
                    ip: winner.ip,
                    expiresAt: Date.now() + winner.ttlSeconds * 1000
                });
            }
            return winner.ip;
        } catch (_) {
            controllers.forEach((_, index) => clearProviderTimer(index));
            return null;
        }
    })().finally(() => {
        if (dohInFlight.get(hostname) === resolvePromise) {
            dohInFlight.delete(hostname);
        }
    });

    dohInFlight.set(hostname, resolvePromise);
    return resolvePromise;
}

async function shouldUseDohFallback(hostname, lookupImpl = dns.promises.lookup, timeoutMs = DNS_LOOKUP_TIMEOUT_MS) {
    const cached = dnsDecisionCache.get(hostname);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.useDoh;
    }

    const existingInFlight = dnsDecisionInFlight.get(hostname);
    if (existingInFlight) {
        return existingInFlight;
    }

    const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
        ? timeoutMs
        : DNS_LOOKUP_TIMEOUT_MS;

    const lookupPromise = (async () => {
        let timeoutId = null;
        let useDoh = true;
        // Başarısız lookup kararı kısa süre saklanır; geçici DNS hatası DoH yolunu 5 dk kilitlemesin.
        let decisionTtlMs = DNS_DECISION_FAILURE_TTL_MS;
        try {
            const timeoutPromise = new Promise((_, reject) => {
                timeoutId = setTimeout(() => {
                    reject(new Error('DNS lookup timed out'));
                }, effectiveTimeoutMs);
            });
            const entries = await Promise.race([
                Promise.resolve().then(() => lookupImpl(hostname, { all: true })),
                timeoutPromise
            ]);
            if (!Array.isArray(entries) || entries.length === 0) {
                useDoh = true;
            } else {
                useDoh = !entries.some(entry => entry && !isSinkholeIp(entry.address));
                decisionTtlMs = DNS_DECISION_CACHE_TTL_MS;
            }
        } catch (_) {
            useDoh = true;
        } finally {
            if (timeoutId !== null) {
                clearTimeout(timeoutId);
            }
        }

        if (dnsDecisionInFlight.get(hostname) === lookupPromise) {
            dnsDecisionCache.set(hostname, {
                useDoh,
                expiresAt: Date.now() + decisionTtlMs
            });
        }
        return useDoh;
    })().finally(() => {
        if (dnsDecisionInFlight.get(hostname) === lookupPromise) {
            dnsDecisionInFlight.delete(hostname);
        }
    });

    dnsDecisionInFlight.set(hostname, lookupPromise);
    return lookupPromise;
}

function createDecompressStream(contentEncoding) {
    const normalized = String(contentEncoding || '').trim().toLowerCase();
    if (normalized === 'gzip' || normalized === 'x-gzip') {
        return zlib.createGunzip();
    }
    if (normalized === 'br') {
        return zlib.createBrotliDecompress();
    }
    if (normalized === 'deflate') {
        return zlib.createInflate();
    }
    return null;
}

function requestViaResolvedIp(
    ipAddress,
    targetHost,
    upstreamPath,
    acceptHeader,
    maxBytes,
    timeoutMs,
    requestImpl = https.request
) {
    return new Promise((resolve, reject) => {
        let settled = false;
        let timerId = null;
        let activeRes = null;
        let activeDecompress = null;
        const isImageRequest = typeof acceptHeader === 'string' && acceptHeader.trim().toLowerCase().startsWith('image/');

        const done = (fn, value) => {
            if (settled) return;
            settled = true;
            if (timerId) {
                clearTimeout(timerId);
                timerId = null;
            }
            fn(value);
        };

        const req = requestImpl(
            {
                hostname: ipAddress,
                port: 443,
                path: upstreamPath,
                method: 'GET',
                servername: targetHost,
                headers: {
                    Host: targetHost,
                    Accept: acceptHeader,
                    'Accept-Encoding': isImageRequest ? 'identity' : 'gzip, deflate, br'
                }
            },
            res => {
                activeRes = res;
                const decompressStream = createDecompressStream(res.headers?.['content-encoding']);
                activeDecompress = decompressStream;
                const stream = decompressStream || res;
                const chunks = [];
                let totalBytes = 0;

                const abortStreams = err => {
                    if (decompressStream && !decompressStream.destroyed) {
                        decompressStream.destroy();
                    }
                    if (!res.destroyed) {
                        res.destroy();
                    }
                    if (!req.destroyed) {
                        req.destroy(err);
                    }
                    done(reject, err);
                };

                stream.on('data', chunk => {
                    if (settled) return;
                    totalBytes += chunk.length;
                    if (totalBytes > maxBytes) {
                        abortStreams(new Error('Upstream response size limit exceeded'));
                        return;
                    }
                    chunks.push(chunk);
                });

                stream.on('end', () => {
                    done(resolve, {
                        statusCode: res.statusCode || 502,
                        contentType: String(res.headers?.['content-type'] || ''),
                        bodyBuffer: Buffer.concat(chunks)
                    });
                });

                stream.on('error', err => abortStreams(err));
                if (decompressStream) {
                    res.on('error', err => abortStreams(err));
                    res.pipe(decompressStream);
                }
            }
        );

        timerId = setTimeout(() => {
            const timeoutErr = new Error('TMDB upstream request timed out');
            timeoutErr.name = 'AbortError';
            if (activeDecompress && !activeDecompress.destroyed) {
                activeDecompress.destroy();
            }
            if (activeRes && !activeRes.destroyed) {
                activeRes.destroy();
            }
            req.destroy(timeoutErr);
        }, timeoutMs);

        req.on('error', err => done(reject, err));
        req.end();
    });
}

async function fetchUpstreamWithFallback(targetSpec, options = {}) {
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    const lookupImpl = options.lookupImpl || dns.promises.lookup;
    const dohResolver = options.dohResolver || ((host) => resolveUpstreamIpViaDoh(host, fetchImpl));
    const directIpRequest = options.directIpRequest || requestViaResolvedIp;

    const acceptHeader = targetSpec.target === 'image' ? 'image/*' : 'application/json';
    const maxBytes = targetSpec.target === 'image' ? MAX_IMAGE_BYTES : 2 * 1024 * 1024;

    const forceDoh = await shouldUseDohFallback(targetSpec.host, lookupImpl);
    if (!forceDoh) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TMDB_TIMEOUT_MS);

        try {
            const response = await fetchImpl(targetSpec.upstreamUrl, {
                method: 'GET',
                headers: { Accept: acceptHeader },
                signal: controller.signal
            });
            const arrayBuffer = await response.arrayBuffer();
            const bodyBuffer = Buffer.from(arrayBuffer);
            if (bodyBuffer.length > maxBytes) {
                throw new Error('Upstream response size limit exceeded');
            }

            return {
                statusCode: response.status,
                contentType: String(response.headers?.get?.('content-type') || ''),
                bodyBuffer
            };
        } catch (error) {
            if (error?.name === 'AbortError') {
                throw error;
            }
            const cachedDecision = dnsDecisionCache.get(targetSpec.host);
            if (cachedDecision && cachedDecision.useDoh === false) {
                dnsDecisionCache.delete(targetSpec.host);
            }
            // Standart bağlantı başarısızsa DoH IP fallback dene.
        } finally {
            clearTimeout(timeoutId);
        }
    }

    const dohIp = await dohResolver(targetSpec.host);
    if (!dohIp || !isValidPublicIpv4(dohIp)) {
        throw new Error(`TMDB DNS resolution failed for ${targetSpec.host}`);
    }

    return directIpRequest(
        dohIp,
        targetSpec.host,
        targetSpec.upstreamPath,
        acceptHeader,
        maxBytes,
        TMDB_TIMEOUT_MS
    );
}

function enrichDetailBodyWithImdbRating(bodyText, upstreamPath, preloadedBuffer) {
    if (typeof bodyText !== 'string' || !bodyText ||
        typeof upstreamPath !== 'string' || !ENRICHABLE_DETAIL_PATH_PATTERN.test(upstreamPath)) {
        return bodyText;
    }

    try {
        const payload = JSON.parse(bodyText);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return bodyText;
        }

        const imdbId = typeof payload.external_ids?.imdb_id === 'string'
            ? payload.external_ids.imdb_id
            : payload.imdb_id;
        const localRating = preloadedBuffer !== undefined
            ? lookupImdbRatingInBuffer(preloadedBuffer, imdbId)
            : lookupImdbRating(imdbId);
        if (!localRating) {
            return bodyText;
        }

        payload.imdb_rating = localRating;
        payload.imdb_rating_source = 'imdb-dataset';
        return JSON.stringify(payload);
    } catch {
        return bodyText;
    }
}

async function handler(event = {}, deps = {}) {
    const queryParams = event.queryStringParameters || {};
    const errorHeaders =
        typeof queryParams.target === 'string' && queryParams.target.trim().toLowerCase() === 'image'
            ? {}
            : { 'Cache-Control': 'no-store' };
    const method = String(event.httpMethod || '').toUpperCase();
    if (method !== 'GET') {
        return jsonResponse(405, { error: 'Method Not Allowed' }, { Allow: 'GET', ...errorHeaders });
    }

    const bucket = getRateLimitBucket(queryParams);
    const retryAfter = recordRequest(bucket, getClientKey(event.headers));
    if (retryAfter > 0) {
        return jsonResponse(
            429,
            { error: 'Çok fazla istek. Lütfen biraz sonra tekrar deneyin.' },
            { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' }
        );
    }

    if (queryParams.probe === '1') {
        return jsonResponse(
            200,
            { ok: true, service: 'tmdb-proxy' },
            { 'Cache-Control': 'no-store' }
        );
    }

    const validation = validateTmdbTargetAndPath(queryParams.target, queryParams.path);
    if (!validation.valid) {
        return jsonResponse(400, { error: validation.error }, errorHeaders);
    }

    if (validation.target === 'api') {
        const rawApiKey = process.env.TMDB_API_KEY;
        const apiKey = typeof rawApiKey === 'string' ? rawApiKey.trim() : '';
        if (!apiKey) {
            console.error('TMDB_API_KEY tanımlı değil.');
            return jsonResponse(500, { error: 'TMDB servisi yapılandırılmamış.' }, errorHeaders);
        }

        const upstreamUrl = new URL(validation.upstreamUrl);
        upstreamUrl.searchParams.delete('api_key');
        upstreamUrl.searchParams.set('api_key', apiKey);
        validation.upstreamPath = `${upstreamUrl.pathname}${upstreamUrl.search}`;
        validation.upstreamUrl = upstreamUrl.href;
    }

    const indexBufferPromise =
        validation.target === 'api' && ENRICHABLE_DETAIL_PATH_PATTERN.test(validation.upstreamPath)
            ? loadIndexBufferAsync()
            : null;

    try {
        const upstream = await fetchUpstreamWithFallback(validation, deps);

        if (validation.target === 'image') {
            if (upstream.statusCode < 200 || upstream.statusCode >= 300) {
                return jsonResponse(
                    upstream.statusCode === 404 ? 404 : 502,
                    { error: 'TMDB görseli alınamadı.' }
                );
            }

            const rawMime = upstream.contentType.split(';')[0].trim().toLowerCase();
            const safeMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
            if (!ALLOWED_IMAGE_MIME_TYPES.has(safeMime)) {
                return jsonResponse(502, { error: 'Geçersiz görsel yanıtı.' });
            }

            return {
                statusCode: 200,
                headers: {
                    'Content-Type': safeMime,
                    'Cache-Control': 'public, max-age=86400, s-maxage=604800',
                    'X-Content-Type-Options': 'nosniff',
                    'Content-Security-Policy': "default-src 'none'; sandbox"
                },
                body: upstream.bodyBuffer.toString('base64'),
                isBase64Encoded: true
            };
        }

        const responseHeaders = {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store'
        };
        if (upstream.statusCode >= 200 && upstream.statusCode < 300) {
            responseHeaders['Cache-Control'] = 'public, max-age=120, s-maxage=300';
            responseHeaders['Netlify-CDN-Cache-Control'] = 'public, s-maxage=600, durable';
        }

        const rawBody = upstream.bodyBuffer.toString('utf8');
        let body = rawBody;
        if (upstream.statusCode >= 200 && upstream.statusCode < 300 && indexBufferPromise) {
            const indexBuffer = await indexBufferPromise;
            body = enrichDetailBodyWithImdbRating(rawBody, validation.upstreamPath, indexBuffer);
        }

        return {
            statusCode: upstream.statusCode,
            headers: responseHeaders,
            body
        };
    } catch (error) {
        if (error?.name === 'AbortError') {
            return jsonResponse(504, { error: 'TMDB isteği zaman aşımına uğradı.' }, errorHeaders);
        }

        console.error('TMDB proxy upstream error.');
        return jsonResponse(502, { error: 'TMDB isteği başarısız oldu.' }, errorHeaders);
    }
}

module.exports = {
    handler,
    validateTmdbTargetAndPath,
    isSinkholeIp,
    isValidPublicIpv4,
    resolveUpstreamIpViaDoh,
    shouldUseDohFallback,
    requestViaResolvedIp,
    enrichDetailBodyWithImdbRating,
    _resetIndexCache,
    _setIndexPathForTests,
    _setIndexBufferForTests,
    _resetRateLimit,
    _resetDohCache: () => {
        dohIpCache.clear();
        dohInFlight.clear();
        dnsDecisionCache.clear();
        dnsDecisionInFlight.clear();
    }
};
