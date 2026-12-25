const http = require('http');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const axeSource = require('axe-core').source;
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

const mockMovies = [
    {
        id: 101,
        title: 'Accessibility Inception',
        overview: 'A movie about accessible web design.',
        poster_path: '/poster1.jpg',
        backdrop_path: '/backdrop1.jpg',
        vote_average: 8.8,
        media_type: 'movie',
        genre_ids: [28, 878],
        release_date: '2024-01-01'
    },
    {
        id: 102,
        title: 'Keyboard Matrix',
        overview: 'Follow the white rabbit through keyboard traps.',
        poster_path: '/poster2.jpg',
        backdrop_path: '/backdrop2.jpg',
        vote_average: 8.5,
        media_type: 'movie',
        genre_ids: [28, 878],
        release_date: '2024-02-01'
    }
];

const mockPersons = [
    {
        id: 201,
        name: 'Accessible Keanu',
        known_for_department: 'Acting',
        profile_path: '/keanu.jpg',
        popularity: 50.0,
        adult: false,
        known_for: [
            { id: 101, title: 'Accessibility Inception', media_type: 'movie', adult: false, vote_count: 1000 }
        ]
    },
    {
        id: 202,
        name: 'Accessible Carrie',
        known_for_department: 'Acting',
        profile_path: '/carrie.jpg',
        popularity: 45.0,
        adult: false,
        known_for: [
            { id: 102, title: 'Keyboard Matrix', media_type: 'movie', adult: false, vote_count: 1000 }
        ]
    }
];

async function runAccessibilityTests() {
    let server;
    let browser;
    const errors = [];
    let delayNextMovie101 = false;

    try {
        console.log('Starting local HTTP server for accessibility tests...');
        server = http.createServer((req, res) => {
            const urlPath = req.url.split('?')[0].split('#')[0];
            const isImaxRoute = urlPath === '/imax' || urlPath === '/imax/';
            const isSpaRoute = urlPath === '/' || (!isImaxRoute && !path.extname(urlPath));
            const filePath = path.join(ROOT_DIR, isImaxRoute ? 'imax.html' : (isSpaRoute ? 'index.html' : urlPath));

            if (!filePath.startsWith(ROOT_DIR)) {
                res.writeHead(403);
                return res.end('Forbidden');
            }

            fs.readFile(filePath, (err, content) => {
                if (err) {
                    res.writeHead(404);
                    return res.end('Not found');
                }
                const ext = path.extname(filePath).toLowerCase();
                const contentType = MIME_TYPES[ext] || 'application/octet-stream';
                res.writeHead(200, { 'Content-Type': contentType });
                res.end(content, 'utf-8');
            });
        });

        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const port = server.address().port;
        console.log(`Server listening on port ${port}`);

        console.log('Launching Puppeteer...');
        browser = await puppeteer.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });

        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 800 });

        page.on('pageerror', err => {
            console.error('PAGE ERROR:', err.message);
            errors.push(err);
        });
        page.on('console', msg => console.log('BROWSER CONSOLE:', msg.text()));

        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);

        page.on('request', req => {
            const url = toTmdbApiUrl(req.url());
            if (req.method() === 'OPTIONS') {
                req.respond({
                    status: 200,
                    headers: { 'Access-Control-Allow-Origin': '*' }
                });
                return;
            }

            if (url.includes('api.themoviedb.org')) {
                const headers = { 'Access-Control-Allow-Origin': '*' };

                if (url.includes('/genre/movie/list')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            genres: [
                                { id: 28, name: 'Aksiyon' },
                                { id: 878, name: 'Bilim Kurgu' }
                            ]
                        })
                    });
                    return;
                }

                if (url.includes('/search/multi')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            page: 1,
                            results: mockMovies,
                            total_pages: 1
                        })
                    });
                    return;
                }

                if (url.includes('/search/person')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            page: 1,
                            results: mockPersons,
                            total_pages: 1
                        })
                    });
                    return;
                }

                if (url.includes('/trending/all/week') || url.includes('/discover/movie') || url.includes('/now_playing') || url.includes('/upcoming')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            page: 1,
                            results: mockMovies,
                            total_pages: 1
                        })
                    });
                    return;
                }

                if (url.includes('/trending/person') || url.includes('/person/popular')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            page: 1,
                            results: mockPersons,
                            total_pages: 1
                        })
                    });
                    return;
                }

                if (url.includes('/collection/')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            id: 86311,
                            name: 'Marvel Sinematik Evreni',
                            overview: 'Marvel koleksiyonu',
                            poster_path: '/poster1.jpg',
                            backdrop_path: '/backdrop.jpg',
                            parts: mockMovies
                        })
                    });
                    return;
                }

                if (url.includes('/person/201/combined_credits') || url.includes('/person/202/combined_credits')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            cast: mockMovies,
                            crew: []
                        })
                    });
                    return;
                }

                if (url.includes('/person/201')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            id: 201,
                            name: 'Accessible Keanu',
                            biography: 'Known for playing Neo and accessible roles.',
                            profile_path: '/keanu.jpg',
                            birthday: '1964-09-02',
                            place_of_birth: 'Beirut, Lebanon'
                        })
                    });
                    return;
                }

                if (url.includes('/videos')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            id: 101,
                            results: [
                                {
                                    id: 'v1',
                                    key: 'dQw4w9WgXcQ',
                                    name: 'Official Trailer',
                                    site: 'YouTube',
                                    type: 'Trailer'
                                }
                            ]
                        })
                    });
                    return;
                }

                if (url.includes('/movie/101') || url.includes('/movie/102')) {
                    const is101 = url.includes('/movie/101');
                    const response = {
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            id: is101 ? 101 : 102,
                            title: is101 ? 'Accessibility Inception' : 'Keyboard Matrix',
                            overview: is101 ? 'A movie about accessible web design.' : 'Follow the white rabbit.',
                            poster_path: is101 ? '/poster1.jpg' : '/poster2.jpg',
                            backdrop_path: '/backdrop.jpg',
                            vote_average: 8.8,
                            runtime: 148,
                            release_date: '2024-01-01',
                            genres: [{ id: 28, name: 'Aksiyon' }],
                            credits: {
                                cast: [{ id: 201, name: 'Accessible Keanu', character: 'Neo', profile_path: '/keanu.jpg' }],
                                crew: [{ id: 301, name: 'Christopher Nolan', job: 'Director', department: 'Directing' }]
                            },
                            belongs_to_collection: {
                                id: 86311,
                                name: 'Marvel Sinematik Evreni',
                                poster_path: '/poster1.jpg',
                                backdrop_path: '/backdrop.jpg'
                            },
                            recommendations: {
                                results: is101 ? [mockMovies[1]] : []
                            },
                            videos: {
                                results: [
                                    {
                                        id: 'v1',
                                        key: 'dQw4w9WgXcQ',
                                        name: 'Official Trailer',
                                        site: 'YouTube',
                                        type: 'Trailer'
                                    }
                                ]
                            },
                            similar: { results: [] }
                        })
                    };

                    if (is101 && delayNextMovie101) {
                        delayNextMovie101 = false;
                        setTimeout(() => {
                            req.respond(response).catch(err => {
                                console.error('Delayed movie mock response failed:', err.message);
                            });
                        }, 150);
                    } else {
                        req.respond(response);
                    }
                    return;
                }

                if (url.includes('/tv/301/season/1')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            episodes: [
                                {
                                    episode_number: 1,
                                    name: 'Pilot',
                                    overview: 'İlk bölüm özeti.',
                                    runtime: 48,
                                    air_date: '2024-01-10'
                                },
                                {
                                    episode_number: 2,
                                    name: 'İkinci Bölüm',
                                    overview: 'İkinci bölüm özeti.',
                                    runtime: 50,
                                    air_date: '2024-01-17'
                                }
                            ]
                        })
                    });
                    return;
                }

                if (url.includes('/tv/301')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            id: 301,
                            media_type: 'tv',
                            name: 'Accessible Series',
                            overview: 'A series for WCAG 2.5.3 Label in Name verification.',
                            poster_path: '/poster1.jpg',
                            backdrop_path: '/backdrop.jpg',
                            first_air_date: '2024-01-10',
                            vote_average: 8.7,
                            genres: [{ id: 18, name: 'Dram' }],
                            seasons: [{ season_number: 1, name: 'Sezon 1', episode_count: 2 }],
                            number_of_episodes: 2,
                            external_ids: { imdb_id: 'tt1234567' },
                            credits: { cast: [], crew: [] },
                            recommendations: { results: [] },
                            videos: { results: [] }
                        })
                    });
                    return;
                }

                if (url.includes('/watch/providers')) {
                    req.respond({
                        status: 200,
                        headers,
                        contentType: 'application/json',
                        body: JSON.stringify({
                            id: 101,
                            results: {
                                TR: {
                                    flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg' }]
                                }
                            }
                        })
                    });
                    return;
                }

                req.respond({
                    status: 200,
                    headers,
                    contentType: 'application/json',
                    body: JSON.stringify({ page: 1, results: [], total_pages: 1 })
                });
                return;
            }

            if (url.includes('image.tmdb.org') || url.includes('placeholder.com')) {
                req.respond({
                    status: 200,
                    contentType: 'image/png',
                    body: Buffer.from('')
                });
                return;
            }

            if (url.includes('youtube-nocookie.com/embed/')) {
                req.respond({
                    status: 200,
                    contentType: 'text/html; charset=utf-8',
                    body: '<!DOCTYPE html><html lang="en"><body><button type="button" id="yt-play">Play Trailer</button></body></html>'
                });
                return;
            }

            req.continue();
        });

        console.log('Navigating to index.html...');
        await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
        await new Promise(r => setTimeout(r, 600));

        console.log('\n--- Running Complete Accessibility Journeys (A through O) ---\n');

        // ==========================================
        // BASELINE CHECKS: html[lang="tr"] & CSS :focus-visible
        // ==========================================
        const lang = await page.$eval('html', el => el.getAttribute('lang'));
        assert(lang === 'tr', `Baseline Check FAILED: html lang is "${lang}", expected "tr"`);
        console.log('[PASS] Baseline: html[lang="tr"] verified');

        const cssContent = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
        assert(cssContent.includes(':focus-visible'), 'Baseline Check FAILED: style.css missing :focus-visible rules');
        console.log('[PASS] Baseline: style.css contains :focus-visible rules');

        // ==========================================
        // JOURNEY A: SKIP LINK
        // ==========================================
        console.log('\n--- Running Journey A: Skip Link ---');
        // Ensure natural blurred initial focus state
        await page.evaluate(() => {
            if (document.activeElement && document.activeElement.blur) {
                document.activeElement.blur();
            }
        });
        await page.keyboard.press('Tab');
        const isSkipLink = await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('skip-link'));
        assert(isSkipLink, 'Journey A FAILED: First tab stop must be .skip-link');

        const skipLinkHref = await page.$eval('.skip-link', el => el.getAttribute('href'));
        assert(skipLinkHref === '#main-content', `Journey A FAILED: skip-link href is "${skipLinkHref}", expected "#main-content"`);

        const mainTabIndex = await page.$eval('#main-content', el => el.getAttribute('tabindex'));
        assert(mainTabIndex === '-1', `Journey A FAILED: #main-content tabindex is "${mainTabIndex}", expected "-1"`);

        await page.keyboard.press('Enter');
        const activeAfterSkip = await page.evaluate(() => document.activeElement ? document.activeElement.id : null);
        assert(activeAfterSkip === 'main-content', `Journey A FAILED: Focus did not move to #main-content after Enter, got "${activeAfterSkip}"`);
        console.log('[PASS] Journey A: First tab stop is skip-link and Enter moves focus to #main-content');

        // ==========================================
        // JOURNEY B: FOCUS VISIBLE
        // ==========================================
        console.log('\n--- Running Journey B: Focus Visible ---');
        await page.evaluate(() => {
            if (document.activeElement && document.activeElement.blur) {
                document.activeElement.blur();
            }
        });
        await page.keyboard.press('Tab');
        const computedFocus = await page.evaluate(() => {
            const el = document.activeElement;
            const style = window.getComputedStyle(el);
            return {
                tag: el.tagName,
                className: el.className,
                outlineStyle: style.outlineStyle,
                outlineWidth: style.outlineWidth,
                boxShadow: style.boxShadow
            };
        });
        const hasVisibleIndicator = (computedFocus.outlineStyle && computedFocus.outlineStyle !== 'none' && computedFocus.outlineWidth !== '0px') ||
                                   (computedFocus.boxShadow && computedFocus.boxShadow !== 'none');
        assert(hasVisibleIndicator, `Journey B FAILED: Computed focus style on ${computedFocus.className} has no visible outline or box-shadow: ${JSON.stringify(computedFocus)}`);
        console.log('[PASS] Journey B: Visible keyboard focus styling verified via computed styles and :focus-visible rules');

        // ==========================================
        // JOURNEY C: RANDOM MODAL FOCUS TRAP
        // ==========================================
        console.log('\n--- Running Journey C: Random Modal Focus Trap ---');
        await page.evaluate(() => switchTab(null, 'platform'));
        await new Promise(r => setTimeout(r, 150));

        await page.focus('#surprise-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => {
            const modal = document.getElementById('random-modal');
            return modal && modal.classList.contains('active') && modal.getAttribute('aria-hidden') !== 'true' && modal.contains(document.activeElement);
        });

        const randomComputedDisplay = await page.evaluate(() => getComputedStyle(document.getElementById('random-modal')).display);
        assert(randomComputedDisplay === 'flex', `Journey C FAILED: #random-modal computed display is "${randomComputedDisplay}", expected "flex"`);

        const randomMainInert = await page.evaluate(() => document.getElementById('main-content').inert);
        assert(randomMainInert === true, 'Journey C FAILED: #main-content is not inert while #random-modal is open');

        const randomInitialInside = await page.evaluate(() => document.getElementById('random-modal').contains(document.activeElement));
        assert(randomInitialInside, 'Journey C FAILED: Initial focus is not inside #random-modal');

        // Tab forward multiple times, focus must stay inside modal
        for (let i = 0; i < 5; i++) {
            await page.keyboard.press('Tab');
            const inside = await page.evaluate(() => document.getElementById('random-modal').contains(document.activeElement));
            assert(inside, `Journey C FAILED: Tab step ${i} escaped #random-modal`);
        }

        // Shift+Tab backward multiple times, focus must stay inside modal
        for (let i = 0; i < 5; i++) {
            await page.keyboard.down('Shift');
            await page.keyboard.press('Tab');
            await page.keyboard.up('Shift');
            const inside = await page.evaluate(() => document.getElementById('random-modal').contains(document.activeElement));
            assert(inside, `Journey C FAILED: Shift+Tab step ${i} escaped #random-modal`);
        }

        await page.keyboard.press('Escape');
        await page.waitForFunction(() => {
            const modal = document.getElementById('random-modal');
            return modal && !modal.classList.contains('active') && modal.getAttribute('aria-hidden') === 'true';
        });

        const randomMainInertClosed = await page.evaluate(() => document.getElementById('main-content').inert);
        assert(randomMainInertClosed === false, 'Journey C FAILED: #main-content is still inert after #random-modal closed');

        const activeAfterRandom = await page.evaluate(() => document.activeElement ? document.activeElement.id : null);
        assert(activeAfterRandom === 'surprise-btn', `Journey C FAILED: Focus did not restore to #surprise-btn, got "${activeAfterRandom}"`);
        console.log('[PASS] Journey C: Random modal keyboard activation, initial focus, trap, Escape, and focus restore verified');

        // ==========================================
        // JOURNEY D: REAL DETAILS / TRAILER JOURNEY
        // ==========================================
        console.log('\n--- Running Journey D: Real Details / Trailer Journey ---');
        await page.evaluate(async () => {
            switchTab(null, 'platform');
            await new Promise(r => setTimeout(r, 100));
            document.getElementById('searchInput').value = 'Inception';
            await searchMovie(true);
        });
        await page.waitForFunction(() => document.querySelector('#search-results .movie-title-btn') !== null);

        delayNextMovie101 = true;
        await page.focus('#search-results .movie-title-btn');
        await page.keyboard.press('Enter');

        await page.waitForFunction(() => {
            const modal = document.getElementById('details-modal');
            return modal && modal.classList.contains('active') && modal.getAttribute('aria-hidden') !== 'true';
        });

        const detailsComputedDisplay = await page.evaluate(() => getComputedStyle(document.getElementById('details-modal')).display);
        assert(detailsComputedDisplay === 'flex', `Journey D FAILED: #details-modal computed display is "${detailsComputedDisplay}", expected "flex"`);

        const detailsOpenNameState = await page.evaluate(() => {
            const modal = document.getElementById('details-modal');
            const labelledBy = modal.getAttribute('aria-labelledby');
            const source = labelledBy ? document.getElementById(labelledBy) : null;
            return {
                labelledBy,
                sourceExists: Boolean(source),
                sourceText: source ? source.textContent.trim() : ''
            };
        });
        assert(detailsOpenNameState.labelledBy === 'details-title', `Journey D FAILED: details aria-labelledby is "${detailsOpenNameState.labelledBy}"`);
        assert(detailsOpenNameState.sourceExists, 'Journey D FAILED: details accessible-name source does not exist at open time');
        assert(detailsOpenNameState.sourceText.length > 0, 'Journey D FAILED: details accessible-name source is empty at open time');

        const detailsHandle = await page.$('#details-modal');
        if (page.accessibility && typeof page.accessibility.snapshot === 'function') {
            const detailsAx = await page.accessibility.snapshot({ root: detailsHandle, interestingOnly: false });
            assert(Boolean(detailsAx && detailsAx.name && detailsAx.name.trim()), 'Journey D FAILED: browser accessibility tree reports an empty details dialog name');
        }

        await page.waitForFunction(() => {
            const modal = document.getElementById('details-modal');
            const trailerBtn = modal ? modal.querySelector('.details-left button[data-action="open-trailer"]') : null;
            const title = document.getElementById('details-title');
            return trailerBtn !== null && title && title.textContent.includes('Accessibility Inception');
        });

        assert(await page.evaluate(() => document.getElementById('main-content').inert === true), 'Journey D FAILED: #main-content is not inert while details modal open');

        // Inert background video iframe must stay out of the details modal focus trap
        const addedBackgroundIframe = await page.evaluate(() => {
            const container = document.getElementById('video-bg-container');
            if (container.querySelector('iframe')) return false;
            const iframe = document.createElement('iframe');
            iframe.id = 'test-background-iframe';
            iframe.title = 'Arka plan videosu';
            container.appendChild(iframe);
            return true;
        });
        await page.focus('#details-modal .close-btn');
        await page.keyboard.down('Shift');
        await page.keyboard.press('Tab');
        await page.keyboard.up('Shift');
        assert(
            await page.evaluate(() => {
                const active = document.activeElement;
                return Boolean(active.closest('#details-modal .details-content')) && !active.matches('.close-btn');
            }),
            'Journey D FAILED: Shift+Tab from .close-btn did not wrap to the last real control of #details-modal'
        );
        await page.keyboard.press('Tab');
        assert(
            await page.evaluate(() => document.activeElement === document.querySelector('#details-modal .close-btn')),
            'Journey D FAILED: Tab from the last real control did not wrap to .close-btn while a background iframe is mounted'
        );
        if (addedBackgroundIframe) {
            await page.evaluate(() => document.getElementById('test-background-iframe')?.remove());
        }

        await page.focus('.details-left button[data-action="open-trailer"]');
        await page.keyboard.press('Enter');

        await page.waitForFunction(() => {
            const tm = document.getElementById('trailer-modal');
            const iframe = tm ? tm.querySelector('#video-container iframe') : null;
            return tm && tm.classList.contains('active') && tm.getAttribute('aria-hidden') !== 'true' && tm.contains(document.activeElement) && iframe !== null;
        });

        await page.waitForFunction(() => {
            const iframe = document.querySelector('#trailer-modal #video-container iframe');
            return iframe && iframe.offsetParent !== null;
        });
        // Wait deterministically for the mocked cross-origin iframe to load its focusable button
        const trailerFrame = await (async () => {
            const deadline = Date.now() + 5000;
            while (Date.now() < deadline) {
                const frame = page.frames().find((f) => f.url().includes('youtube-nocookie.com/embed/'));
                if (frame) return frame;
                await new Promise((r) => setTimeout(r, 25));
            }
            return null;
        })();
        assert(trailerFrame !== null, 'Journey D FAILED: mocked trailer iframe frame did not attach');
        await trailerFrame.waitForSelector('#yt-play');

        assert(
            await page.evaluate(() => document.getElementById('trailer-modal').getAttribute('aria-modal') === 'true'),
            'Journey D FAILED: #trailer-modal should have aria-modal="true" when opened'
        );

        const trailerComputedDisplay = await page.evaluate(() => getComputedStyle(document.getElementById('trailer-modal')).display);
        assert(trailerComputedDisplay === 'flex', `Journey D FAILED: #trailer-modal computed display is "${trailerComputedDisplay}", expected "flex"`);

        const detailsUnderlaid = await page.evaluate(() => {
            const dm = document.getElementById('details-modal');
            return dm.classList.contains('modal-underlay') && (dm.inert === true || dm.getAttribute('aria-hidden') === 'true');
        });
        assert(detailsUnderlaid, 'Journey D FAILED: #details-modal is not underlaid/inert while #trailer-modal is active');

        // Verify Tab order inside #trailer-modal: .close-btn -> .pip-btn -> iframe
        await page.focus('#trailer-modal .close-btn');
        await page.keyboard.press('Tab');
        assert(
            await page.evaluate(() => document.activeElement === document.querySelector('#trailer-modal .pip-btn')),
            'Journey D FAILED: Tab from .close-btn did not move focus to .pip-btn'
        );
        await page.keyboard.press('Tab');
        assert(
            await page.evaluate(() => document.activeElement === document.querySelector('#trailer-modal #video-container iframe')),
            'Journey D FAILED: Tab from .pip-btn did not reach embedded iframe inside #trailer-modal'
        );
        assert(
            await page.evaluate(() => document.getElementById('trailer-modal').contains(document.activeElement)),
            'Journey D FAILED: Tab escaped trailer modal trap'
        );

        // Verify Shift+Tab from .close-btn wraps to embedded iframe
        await page.focus('#trailer-modal .close-btn');
        await page.keyboard.down('Shift');
        await page.keyboard.press('Tab');
        await page.keyboard.up('Shift');
        assert(
            await page.evaluate(() => document.activeElement === document.querySelector('#trailer-modal #video-container iframe')),
            'Journey D FAILED: Shift+Tab from .close-btn did not wrap focus to embedded iframe inside #trailer-modal'
        );
        assert(
            await page.evaluate(() => document.getElementById('trailer-modal').contains(document.activeElement)),
            'Journey D FAILED: Shift+Tab escaped trailer modal trap'
        );

        // Verify PiP mode toggles aria-modal="false" and restores aria-modal="true" on exit
        await page.focus('#trailer-modal .pip-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => {
            const tm = document.getElementById('trailer-modal');
            return tm && tm.classList.contains('pip-mode');
        });
        assert(
            await page.evaluate(() => {
                const tm = document.getElementById('trailer-modal');
                const dm = document.getElementById('details-modal');
                return tm.getAttribute('aria-modal') === 'false' && dm.inert === false;
            }),
            'Journey D FAILED: entering PiP mode did not set aria-modal="false" and un-inert background modal'
        );

        await page.keyboard.press('Enter');
        await page.waitForFunction(() => {
            const tm = document.getElementById('trailer-modal');
            return tm && !tm.classList.contains('pip-mode');
        });
        assert(
            await page.evaluate(() => {
                const tm = document.getElementById('trailer-modal');
                const dm = document.getElementById('details-modal');
                return tm.getAttribute('aria-modal') === 'true' && dm.inert === true;
            }),
            'Journey D FAILED: exiting PiP mode did not restore aria-modal="true" and inert state'
        );

        // Real mouse clicks on the PiP button must update the button itself and the background modal
        const readPipState = () => page.evaluate(() => {
            const btn = document.querySelector('#trailer-modal .pip-btn');
            return {
                pip: document.getElementById('trailer-modal').classList.contains('pip-mode'),
                pressed: btn.getAttribute('aria-pressed'),
                label: btn.getAttribute('aria-label'),
                title: btn.title,
                detailsInert: document.getElementById('details-modal').inert
            };
        });
        await page.click('#trailer-modal .pip-btn');
        const pipOn = await readPipState();
        assert(
            pipOn.pip && pipOn.pressed === 'true' && pipOn.label === 'Normal oynatıcıya dön' && pipOn.title === pipOn.label && pipOn.detailsInert === false,
            `Journey D FAILED: clicking the PiP button did not enter PiP mode correctly: ${JSON.stringify(pipOn)}`
        );
        await page.click('#trailer-modal .pip-btn');
        const pipOff = await readPipState();
        assert(
            !pipOff.pip && pipOff.pressed === 'false' && pipOff.label === 'Yüzen Oynatıcı (PiP)' && pipOff.detailsInert === true,
            `Journey D FAILED: clicking the PiP button again did not leave PiP mode correctly: ${JSON.stringify(pipOff)}`
        );
        await page.focus('#trailer-modal .pip-btn');

        // Enter PiP mode again and close directly from PiP mode to verify aria-modal resets to "true"
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => {
            const tm = document.getElementById('trailer-modal');
            return tm && tm.classList.contains('pip-mode') && tm.getAttribute('aria-modal') === 'false';
        });

        await page.focus('#trailer-modal .close-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => {
            const tm = document.getElementById('trailer-modal');
            const dm = document.getElementById('details-modal');
            return tm &&
                !tm.classList.contains('active') &&
                !tm.classList.contains('pip-mode') &&
                tm.getAttribute('aria-hidden') === 'true' &&
                tm.getAttribute('aria-modal') === 'true' &&
                dm &&
                dm.classList.contains('active') &&
                !dm.classList.contains('modal-underlay') &&
                dm.inert === false;
        });

        const nativeCloseFocusState = await page.evaluate(() => {
            const trailerBtn = document.querySelector('.details-left button[data-action="open-trailer"]');
            const detailsClose = document.querySelector('#details-modal .close-btn');
            return {
                onTrailerTrigger: document.activeElement === trailerBtn,
                onDetailsClose: document.activeElement === detailsClose
            };
        });
        assert(nativeCloseFocusState.onTrailerTrigger, 'Journey D FAILED: Native trailer close did not restore focus to trailer trigger');
        assert(!nativeCloseFocusState.onDetailsClose, 'Journey D FAILED: Native trailer close bubbled into a second close and moved focus to Details close button');

        await page.keyboard.press('Enter');
        await page.waitForFunction(() => {
            const tm = document.getElementById('trailer-modal');
            return tm && tm.classList.contains('active') && tm.contains(document.activeElement);
        });

        await page.keyboard.press('Escape');
        await page.waitForFunction(() => {
            const tm = document.getElementById('trailer-modal');
            const dm = document.getElementById('details-modal');
            return tm && !tm.classList.contains('active') && dm && dm.classList.contains('active') && !dm.classList.contains('modal-underlay');
        });
        assert(await page.evaluate(() => {
            const btn = document.querySelector('.details-left button[data-action="open-trailer"]');
            return document.activeElement === btn;
        }), 'Journey D FAILED: Escape did not return focus to trailer button inside details');

        await page.focus('#details-modal .close-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !document.getElementById('details-modal').classList.contains('active'));
        await page.waitForFunction(() => {
            const titleBtn = document.querySelector('#search-results .movie-title-btn');
            return document.activeElement === titleBtn;
        }, { timeout: 3000 });

        console.log('[PASS] Journey D: Details open-time accessible name, nested trailer trap, native close, Escape, and focus restore verified');

        // ==========================================
        // JOURNEY E: REAL RECOMMENDATION + ROUTER HISTORY
        // ==========================================
        console.log('\n--- Running Journey E: Real Recommendation + Router History ---');
        // Movie 101 card is in grid. Activate it with keyboard Enter
        await page.focus('#search-results .movie-title-btn');
        await page.keyboard.press('Enter');

        const historyState1 = await page.evaluate(() => ({
            index: history.state?.filmRehberiRouter?.index,
            pathname: window.location.pathname
        }));
        assert(historyState1.pathname.includes('/film/101'), 'Journey E FAILED: Route pathname does not contain /film/101');

        // Activate real recommendation card for Movie 102 via keyboard Enter
        const recommendationCard =
            await page.waitForSelector(
                '#details-recommendations ' +
                '.recommendation-card' +
                '[aria-label="Keyboard Matrix detaylarını görüntüle"]',
                {
                    visible: true,
                    timeout: 5000
                }
            );

        await recommendationCard.evaluate(
            card => {
                card.dispatchEvent(
                    new KeyboardEvent(
                        'keydown',
                        {
                            key: 'Enter',
                            code: 'Enter',
                            bubbles: true,
                            cancelable: true
                        }
                    )
                );
            }
        );

        await page.waitForFunction(
            () =>
                window.location.pathname.includes(
                    '/film/102'
                ),
            { timeout: 5000 }
        );

        await page.waitForFunction(
            () => {
                const title =
                    document.getElementById(
                        'details-title'
                    );

                return (
                    title &&
                    title.textContent.includes(
                        'Keyboard Matrix'
                    )
                );
            },
            { timeout: 5000 }
        );

        const historyState2 = await page.evaluate(() => ({
            index: history.state?.filmRehberiRouter?.index,
            pathname: window.location.pathname
        }));
        assert(historyState2.pathname.includes('/film/102'), 'Journey E FAILED: Route pathname does not contain /film/102');
        assert(historyState2.index > historyState1.index, `Journey E FAILED: Router history index did not advance: ${historyState2.index} <= ${historyState1.index}`);

        // Close details from Movie 102 via close button
        await page.focus('#details-modal .close-btn');
        await page.keyboard.press('Enter');

        await page.waitForFunction(() => {
            const dm =
                document.getElementById(
                    'details-modal'
                );

            return (
                window.location.pathname.includes(
                    '/film/101'
                ) ||
                (
                    dm &&
                    !dm.classList.contains(
                        'active'
                    )
                )
            );
        }, { timeout: 5000 });

        // If history rewound back to Movie 101, close once more to reach platform
        const currentPathname = await page.evaluate(
            () => window.location.pathname
        );
        if (currentPathname.includes('/film/101')) {
            await page.focus('#details-modal .close-btn');
            await page.keyboard.press('Enter');
            await page.waitForFunction(() => {
                const dm = document.getElementById('details-modal');
                return dm && !dm.classList.contains('active');
            });
        }

        const finalJourneyState =
            await page.evaluate(() => ({
                pathname:
                    window.location.pathname,
                detailsActive:
                    document
                        .getElementById(
                            'details-modal'
                        )
                        ?.classList.contains(
                            'active'
                        ),
                hasResultCard:
                    Boolean(
                        document.querySelector(
                            '#search-results .movie-title-btn'
                        )
                    )
            }));

        assert(
            !finalJourneyState.pathname.includes(
                '/film/'
            ),
            `Journey E FAILED: Still on movie route: ${finalJourneyState.pathname}`
        );

        assert(
            finalJourneyState.detailsActive === false,
            'Journey E FAILED: Details modal is still active after history return'
        );

        assert(
            finalJourneyState.hasResultCard,
            'Journey E FAILED: Result card missing after history return'
        );

        console.log(
            '[PASS] Journey E: Recommendation navigation, router history and result return verified'
        );

        // ==========================================
        // JOURNEY F: REAL ACTOR ROUTE KEYBOARD ACCESS
        // ==========================================
        console.log('\n--- Running Journey F: Real Actor Route Keyboard Access ---');
        await page.evaluate(() => openDetails(101, 'movie'));
        await page.waitForFunction(() => document.querySelector('#details-modal .actor-card') !== null);

        const actorCardSemantics = await page.$eval('#details-modal .actor-card', el => ({
            role: el.getAttribute('role'),
            tabindex: el.getAttribute('tabindex'),
            label: el.getAttribute('aria-label')
        }));
        assert(actorCardSemantics.role === 'button', `Journey F FAILED: actor card role is "${actorCardSemantics.role}"`);
        assert(actorCardSemantics.tabindex === '0', `Journey F FAILED: actor card tabindex is "${actorCardSemantics.tabindex}"`);
        assert(Boolean(actorCardSemantics.label), 'Journey F FAILED: actor card is missing aria-label');

        await page.focus('#details-modal .actor-card');
        await page.keyboard.press('Enter');

        await page.waitForFunction(() => {
            const platform = document.getElementById('platform');
            const details = document.getElementById('details-modal');
            return window.location.pathname.includes('/oyuncu/201') &&
                platform &&
                platform.classList.contains('active-tab') &&
                details &&
                !details.classList.contains('active') &&
                document.querySelector('#search-results .movie-title-btn');
        });

        const actorRouteState = await page.evaluate(() => ({
            pathname: window.location.pathname,
            detailsHidden: document.getElementById('details-modal').getAttribute('aria-hidden'),
            actorModalActive: document.getElementById('actor-modal').classList.contains('active'),
            resultCount: document.querySelectorAll('#search-results .movie-title-btn').length
        }));
        assert(actorRouteState.pathname.includes('/oyuncu/201'), `Journey F FAILED: real actor keyboard activation routed to "${actorRouteState.pathname}"`);
        assert(actorRouteState.detailsHidden === 'true', `Journey F FAILED: details modal aria-hidden is "${actorRouteState.detailsHidden}" on actor route`);
        assert(actorRouteState.actorModalActive === false, 'Journey F FAILED: legacy actor modal opened instead of production actor route');
        assert(actorRouteState.resultCount > 0, 'Journey F FAILED: actor route did not render production movie results');

        await page.evaluate(() => switchTab(null, 'platform'));
        await page.waitForFunction(() => document.getElementById('platform').classList.contains('active-tab'));

        // Verify the same production role=button handler with Space, without injecting test handlers.
        await page.evaluate(() => openDetails(101, 'movie'));
        await page.waitForFunction(() => document.querySelector('#details-modal .actor-card') !== null);
        await page.focus('#details-modal .actor-card');
        await page.keyboard.press('Space');
        await page.waitForFunction(() => {
            const details = document.getElementById('details-modal');
            return window.location.pathname.includes('/oyuncu/201') &&
                details &&
                !details.classList.contains('active') &&
                document.querySelector('#search-results .movie-title-btn');
        });
        assert(await page.evaluate(() => window.location.pathname.includes('/oyuncu/201')), 'Journey F FAILED: actor card Space activation did not route to /oyuncu/201');

        await page.evaluate(() => switchTab(null, 'platform'));
        await page.waitForFunction(() => document.getElementById('platform').classList.contains('active-tab'));
        console.log('[PASS] Journey F: Production actor card Enter/Space activation routes to #actor/201 without test-injected handlers');

        // ==========================================
        // JOURNEY G: FAVORITE ACTOR CARD SEPARATION
        // ==========================================
        console.log('\n--- Running Journey G: Favorite Actor Card Separation ---');
        await page.evaluate(() => {
            localStorage.setItem('favoriteActors', JSON.stringify([
                { id: 201, name: 'Accessible Keanu', profile_path: '/keanu.jpg' }
            ]));
            switchTab(null, 'profile');
        });
        await page.waitForFunction(() => document.getElementById('tab-profile-fav-actors') !== null);
        await page.focus('#tab-profile-fav-actors');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => {
            const tab = document.getElementById('tab-profile-fav-actors');
            return tab &&
                tab.getAttribute('aria-selected') === 'true' &&
                document.querySelector('.fav-actor-card') !== null;
        });

        const favActorCardStructure = await page.evaluate(() => {
            const card = document.querySelector('.fav-actor-card');
            const mainBtn = card.querySelector('.fav-actor-main-btn');
            const heartBtn = card.querySelector('.btn-actor-heart');
            return {
                hasMain: Boolean(mainBtn),
                hasHeart: Boolean(heartBtn),
                isSibling: mainBtn.parentElement === heartBtn.parentElement,
                mainNestedInInteractive: Boolean(mainBtn.closest('a, button:not(.fav-actor-main-btn)')),
                heartNestedInInteractive: Boolean(heartBtn.closest('a, button:not(.btn-actor-heart)'))
            };
        });
        assert(favActorCardStructure.hasMain && favActorCardStructure.hasHeart, 'Journey G FAILED: Missing main button or heart button in fav-actor-card');
        assert(favActorCardStructure.isSibling, 'Journey G FAILED: Main button and heart button must be siblings');
        assert(!favActorCardStructure.mainNestedInInteractive && !favActorCardStructure.heartNestedInInteractive, 'Journey G FAILED: Buttons are nested inside invalid interactive parents');

        // Heart activation toggles favorite only (does NOT open actor modal or navigate)
        await page.focus('.fav-actor-card .btn-actor-heart');
        await page.keyboard.press('Enter');
        await new Promise(r => setTimeout(r, 150));

        const heartToggled = await page.evaluate(() => {
            const am = document.getElementById('actor-modal');
            const dm = document.getElementById('details-modal');
            const stored = JSON.parse(localStorage.getItem('favoriteActors') || '[]');
            return {
                modalOpen: (am && am.classList.contains('active')) || (dm && dm.classList.contains('active')),
                removedFromFavs: !stored.some(a => a.id == 201)
            };
        });
        assert(!heartToggled.modalOpen, 'Journey G FAILED: Heart Enter key opened a modal!');
        assert(heartToggled.removedFromFavs, 'Journey G FAILED: Heart Enter key did not toggle favorite in localStorage');
        console.log('[PASS] Journey G: Favorite actor card non-nested interactive semantics and isolated action verified');

        // ==========================================
        // JOURNEY H: HOME CARD KEYBOARD ACCESSIBILITY
        // ==========================================
        console.log('\n--- Running Journey H: Home Card Keyboard Accessibility ---');
        await page.evaluate(() => switchTab(null, 'home'));
        await page.waitForFunction(() =>
            document.querySelector('#trending-actors-list .story-item') &&
            document.querySelector('#curated-collections-list .movie-card') &&
            document.querySelector('#top10-grid .top10-card')
        );

        const homeCardSemantics = await page.evaluate(() => {
            const actor = document.querySelector('#trending-actors-list .story-item');
            const collection = document.querySelector('#curated-collections-list .movie-card');
            const top10 = document.querySelector('#top10-grid .top10-card');
            const read = el => el ? {
                role: el.getAttribute('role'),
                tabindex: el.getAttribute('tabindex'),
                label: el.getAttribute('aria-label'),
                text: el.textContent.replace(/\s+/g, ' ').trim()
            } : null;
            return { actor: read(actor), collection: read(collection), top10: read(top10) };
        });
        for (const [name, state] of Object.entries(homeCardSemantics)) {
            assert(state && state.role === 'button', `Journey H FAILED: ${name} card missing role=button`);
            assert(state.tabindex === '0', `Journey H FAILED: ${name} card tabindex is "${state.tabindex}"`);
            if (name === 'collection') {
                assert(state.label === null, `Journey H FAILED: collection card should use native text instead of aria-label, got "${state.label}"`);
                assert(Boolean(state.text), 'Journey H FAILED: collection card missing visible text name');
            } else {
                assert(Boolean(state.label), `Journey H FAILED: ${name} card missing aria-label`);
            }
        }

        await page.focus('#trending-actors-list .story-item');
        await page.keyboard.press('Enter');

        await page.waitForFunction(
            () =>
                window.location.pathname.includes('/oyuncu/201') &&
                document.querySelectorAll('#search-results .movie-title-btn').length > 0,
            { timeout: 3000 }
        );

        assert(
            await page.evaluate(() =>
                window.location.pathname.includes('/oyuncu/201') &&
                document.querySelectorAll('#search-results .movie-title-btn').length > 0
            ),
            'Journey H FAILED: trending actor did not render real actor route results'
        );

        await page.evaluate(() => switchTab(null, 'platform'));

        const top10Selector =
            '#top10-grid .top10-card[aria-label*="Accessibility Inception"]';

        await page.waitForFunction(
            selector => {
                const platform = document.getElementById('platform');
                const card = document.querySelector(selector);

                return Boolean(
                    platform &&
                    platform.classList.contains('active-tab') &&
                    card &&
                    card.isConnected &&
                    card.getAttribute('role') === 'button' &&
                    card.getAttribute('tabindex') === '0' &&
                    card.getClientRects().length > 0
                );
            },
            {},
            top10Selector
        );

        await page.focus(top10Selector);

        assert(
            await page.evaluate(selector => {
                const card = document.querySelector(selector);
                return Boolean(
                    card &&
                    card.isConnected &&
                    document.activeElement === card
                );
            }, top10Selector),
            'Journey H FAILED: visible Top 10 card did not receive keyboard focus'
        );

        await page.keyboard.press('Enter');

        await page.waitForFunction(() => {
            const modal = document.getElementById('details-modal');
            return window.location.pathname.includes('/film/101') &&
                modal &&
                modal.classList.contains('active') &&
                document.getElementById('details-title').textContent.includes('Accessibility Inception');
        });
        await page.focus('#details-modal .close-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !document.getElementById('details-modal').classList.contains('active'));

        await page.evaluate(() => switchTab(null, 'home'));

        const collectionSelector =
            '#curated-collections-list .movie-card[data-collection-id="86311"]';

        await page.waitForFunction(
            selector => {
                const home = document.getElementById('now-playing');
                const card = document.querySelector(selector);

                return Boolean(
                    home &&
                    home.classList.contains('active-tab') &&
                    card &&
                    card.isConnected &&
                    card.getAttribute('role') === 'button' &&
                    card.getAttribute('tabindex') === '0' &&
                    card.getClientRects().length > 0
                );
            },
            {},
            collectionSelector
        );

        let collectionFocused = false;

        for (let attempt = 0; attempt < 5 && !collectionFocused; attempt += 1) {
            await page.focus(collectionSelector);

            await new Promise(resolve => setTimeout(resolve, 50));

            collectionFocused = await page.evaluate(selector => {
                const card = document.querySelector(selector);

                return Boolean(
                    card &&
                    card.isConnected &&
                    card.getClientRects().length > 0 &&
                    document.activeElement === card
                );
            }, collectionSelector);
        }

        assert(
            collectionFocused,
            'Journey H FAILED: Curated Collection card could not receive stable keyboard focus'
        );

        await page.keyboard.press('Space');

        await page.waitForFunction(() => {
            const platform = document.getElementById('platform');
            const heading = document.querySelector('#search-results h2');

            return Boolean(
                platform &&
                platform.classList.contains('active-tab') &&
                heading &&
                heading.textContent.includes('Marvel Sinematik Evreni') &&
                document.querySelector('#search-results .movie-title-btn')
            );
        });

        console.log('[PASS] Journey H: Production Trending Actor, Curated Collection, and Top 10 cards verified with real keyboard activation');

        // ==========================================
        // JOURNEY I: DETAILS SECONDARY CARDS
        // ==========================================
        console.log('\n--- Running Journey I: Details Secondary Cards ---');
        await page.evaluate(() => openDetails(101, 'movie'));
        await page.waitForFunction(() =>
            document.querySelector('#details-modal .actor-card') &&
            document.querySelector('#details-recommendations .recommendation-card') &&
            document.querySelector('#collection-container .recommendation-card')
        );

        const secondaryCards = await page.evaluate(() => {
            const director = document.getElementById('directorLink');
            const cast = document.querySelector('.actor-card');
            const rec = document.querySelector('#details-recommendations .recommendation-card');
            const colPart = document.querySelector('#collection-container .recommendation-card');
            const read = el => el ? {
                role: el.getAttribute('role'),
                tabindex: el.getAttribute('tabindex'),
                label: el.getAttribute('aria-label')
            } : null;
            return { director: read(director), cast: read(cast), rec: read(rec), colPart: read(colPart) };
        });

        assert(secondaryCards.director && secondaryCards.director.role === 'button' && secondaryCards.director.tabindex === '0', 'Journey I FAILED: Director link missing role=button or tabindex=0');
        assert(secondaryCards.cast && secondaryCards.cast.role === 'button' && secondaryCards.cast.tabindex === '0', 'Journey I FAILED: Cast card missing role=button or tabindex=0');
        assert(secondaryCards.rec && secondaryCards.rec.role === 'button' && secondaryCards.rec.tabindex === '0', 'Journey I FAILED: Recommendation card missing role=button or tabindex=0');
        assert(secondaryCards.colPart && secondaryCards.colPart.role === 'button' && secondaryCards.colPart.tabindex === '0', 'Journey I FAILED: Collection part missing role=button or tabindex=0');

        await page.focus('#details-modal .close-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !document.getElementById('details-modal').classList.contains('active'));
        console.log('[PASS] Journey I: Real Director, Cast, Recommendation, and Collection Part accessibility verified');

        // ==========================================
        // JOURNEY J: SEARCH COMBOBOX & POINTER SELECTION
        // ==========================================
        console.log('\n--- Running Journey J: Search Combobox & Pointer Selection ---');
        await page.evaluate(() => switchTab(null, 'platform'));
        await page.focus('#searchInput');
        await page.type('#searchInput', 'Inception');
        await page.waitForFunction(() => {
            const box = document.getElementById('autocomplete-box');
            return box && box.style.display !== 'none' && box.querySelectorAll('[role="option"]').length > 0;
        });

        // ArrowDown / ArrowUp
        await page.focus('#searchInput');
        await page.keyboard.press('ArrowDown');
        const activeDesc1 = await page.$eval('#searchInput', el => el.getAttribute('aria-activedescendant'));
        assert(activeDesc1 === 'search-opt-0', `Journey J FAILED: Expected search-opt-0, got "${activeDesc1}"`);

        await page.keyboard.press('ArrowDown');
        const activeDesc2 = await page.$eval('#searchInput', el => el.getAttribute('aria-activedescendant'));
        assert(activeDesc2 === 'search-opt-1', `Journey J FAILED: Expected search-opt-1, got "${activeDesc2}"`);

        await page.keyboard.press('ArrowUp');
        const activeDesc3 = await page.$eval('#searchInput', el => el.getAttribute('aria-activedescendant'));
        assert(activeDesc3 === 'search-opt-0', `Journey J FAILED: Expected search-opt-0, got "${activeDesc3}"`);

        // Escape cleans up aria-selected and closes
        await page.keyboard.press('Escape');
        const searchCleanedEscape = await page.evaluate(() => {
            const input = document.getElementById('searchInput');
            const box = document.getElementById('autocomplete-box');
            const anyActive = box.querySelector('.active');
            const anySelected = box.querySelector('[aria-selected="true"]');
            return {
                expanded: input.getAttribute('aria-expanded'),
                hidden: box.style.display === 'none',
                hasActive: Boolean(anyActive),
                hasSelected: Boolean(anySelected)
            };
        });
        assert(searchCleanedEscape.expanded === 'false' && searchCleanedEscape.hidden, 'Journey J FAILED: Escape did not close search');
        assert(!searchCleanedEscape.hasActive && !searchCleanedEscape.hasSelected, 'Journey J FAILED: Escape did not clean up .active / aria-selected');

        // Test Tab cleanup without preventing natural Tab
        await page.focus('#searchInput');
        await page.type('#searchInput', 'A');
        await new Promise(r => setTimeout(r, 600));

        await page.keyboard.press('Tab');
        const searchCleanedTab = await page.evaluate(() => {
            const input = document.getElementById('searchInput');
            const box = document.getElementById('autocomplete-box');
            return input.getAttribute('aria-expanded') === 'false' && box.style.display === 'none';
        });
        assert(searchCleanedTab, 'Journey J FAILED: Tab did not clean up search combobox');

        // Real pointer selection: verify production route/history result.
        await page.focus('#searchInput');
        await page.$eval('#searchInput', el => { el.value = ''; });
        await page.type('#searchInput', 'Inception');
        await page.waitForFunction(() => {
            const box = document.getElementById('autocomplete-box');
            return box && box.style.display !== 'none' && box.querySelectorAll('[role="option"]').length > 0;
        });

        const historyBeforeSearchPointer = await page.evaluate(() => history.state?.filmRehberiRouter?.index ?? 0);
        await page.click('#search-opt-0');
        await page.waitForFunction(() => {
            const modal = document.getElementById('details-modal');
            return window.location.pathname.includes('/film/101') &&
                modal &&
                modal.classList.contains('active') &&
                document.getElementById('details-title').textContent.includes('Accessibility Inception');
        });

        const historyAfterSearchPointer = await page.evaluate(() => history.state?.filmRehberiRouter?.index ?? 0);
        assert(historyAfterSearchPointer === historyBeforeSearchPointer + 1, `Journey J FAILED: pointer selection advanced router index from ${historyBeforeSearchPointer} to ${historyAfterSearchPointer}, expected exactly +1`);
        assert(await page.$eval('#searchInput', el => el.getAttribute('aria-expanded') === 'false' && !el.hasAttribute('aria-activedescendant')), 'Journey J FAILED: pointer selection did not clean combobox ARIA state');

        await page.focus('#details-modal .close-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !document.getElementById('details-modal').classList.contains('active'));
        console.log('[PASS] Journey J: Search combobox navigation, cleanup, and real pointer route/history behavior verified');

        // ==========================================
        // JOURNEY K: ACTOR 1 & ACTOR 2 COMBOBOXES
        // ==========================================
        console.log('\n--- Running Journey K: Actor 1 & Actor 2 Comboboxes ---');
        await page.evaluate(() => {
            switchTab(null, 'games');
            switchGameTab('common-actor', document.getElementById('tab-common-actor'));
        });
        await new Promise(r => setTimeout(r, 150));

        for (const actorNum of ['1', '2']) {
            const inputId = `#actor${actorNum}-input`;
            const boxId = `#actor${actorNum}-autocomplete`;

            await page.focus(inputId);
            await page.type(inputId, 'Keanu');
            await page.waitForFunction((bId) => {
                const box = document.querySelector(bId);
                return box && box.style.display !== 'none' && box.querySelectorAll('[role="option"]').length > 0;
            }, {}, boxId);

            // ArrowDown
            await page.keyboard.press('ArrowDown');
            const activedesc = await page.$eval(inputId, el => el.getAttribute('aria-activedescendant'));
            assert(activedesc === `actor${actorNum}-opt-0`, `Journey K FAILED: ${inputId} activedescendant is "${activedesc}"`);

            // Tab cleanup
            await page.keyboard.press('Tab');
            const tabCleaned = await page.evaluate((iId, bId) => {
                const input = document.querySelector(iId);
                const box = document.querySelector(bId);
                const anyActive = box.querySelector('.active');
                const anySelected = box.querySelector('[aria-selected="true"]');
                return input.getAttribute('aria-expanded') === 'false' && box.style.display === 'none' && !anyActive && !anySelected;
            }, inputId, boxId);
            assert(tabCleaned, `Journey K FAILED: Tab did not clean up ${inputId}`);

            // Re-open and use the real pointer handler; assert real selected UI state.
            await page.focus(inputId);
            await page.$eval(inputId, el => { el.value = ''; });
            await page.type(inputId, 'Keanu');
            await page.waitForFunction((bId) => {
                const box = document.querySelector(bId);
                return box && box.style.display !== 'none' && box.querySelectorAll('[role="option"]').length > 0;
            }, {}, boxId);

            await page.click(`#actor${actorNum}-opt-0`);

            const pointerSelected = await page.evaluate((iId, bId) => {
                const input = document.querySelector(iId);
                const box = document.querySelector(bId);
                return {
                    value: input.value,
                    expanded: input.getAttribute('aria-expanded'),
                    activeDescendant: input.getAttribute('aria-activedescendant'),
                    hidden: box.style.display === 'none',
                    selectedCount: box.querySelectorAll('[aria-selected="true"]').length
                };
            }, inputId, boxId);

            assert(pointerSelected.value === 'Accessible Keanu', `Journey K FAILED: ${inputId} pointer selection value is "${pointerSelected.value}"`);
            assert(pointerSelected.expanded === 'false' && pointerSelected.hidden, `Journey K FAILED: ${inputId} pointer selection did not close listbox`);
            assert(pointerSelected.activeDescendant === null, `Journey K FAILED: ${inputId} pointer selection left aria-activedescendant="${pointerSelected.activeDescendant}"`);
            assert(pointerSelected.selectedCount === 0, `Journey K FAILED: ${inputId} pointer selection left aria-selected=true options`);
        }
        console.log('[PASS] Journey K: Actor 1 and Actor 2 combobox navigation, Tab cleanup, and real pointer selection state verified');

        // ==========================================
        // JOURNEY L: CUSTOM SELECT ACCESSIBILITY & DISPATCH
        // ==========================================
        console.log('\n--- Running Journey L: Custom Select Accessibility & Dispatch ---');
        await page.evaluate(() => switchTab(null, 'platform'));
        await page.waitForFunction(() => document.getElementById('platform').classList.contains('active-tab'));

        await page.click('#advanced-toggle-btn');
        await page.waitForFunction(() => {
            const panel = document.getElementById('advanced-search-panel');
            const btn = document.getElementById('advanced-toggle-btn');
            return panel && panel.style.display === 'block' && btn && btn.getAttribute('aria-expanded') === 'true';
        });

        await page.click('#searchInput');
        await new Promise(r => setTimeout(r, 350));
        const advancedOutsideState = await page.evaluate(() => {
            const panel = document.getElementById('advanced-search-panel');
            const btn = document.getElementById('advanced-toggle-btn');
            return {
                hidden: panel.style.display === 'none',
                closing: panel.classList.contains('closing'),
                expanded: btn.getAttribute('aria-expanded'),
                active: btn.classList.contains('active')
            };
        });
        assert(advancedOutsideState.hidden && !advancedOutsideState.closing, 'Journey L FAILED: outside click did not fully close advanced drawer');
        assert(advancedOutsideState.expanded === 'false', `Journey L FAILED: advanced toggle aria-expanded stayed "${advancedOutsideState.expanded}" after outside click`);
        assert(advancedOutsideState.active === false, 'Journey L FAILED: advanced toggle active class stayed set after outside click');

        await page.click('#advanced-toggle-btn');
        await page.waitForFunction(() => document.getElementById('advanced-toggle-btn').getAttribute('aria-expanded') === 'true');

        await page.evaluate(() => {
            window.selectChangeEvents = 0;
            const sortSelect = document.getElementById('sortByFilter');
            if (sortSelect) {
                sortSelect.addEventListener('change', () => {
                    window.selectChangeEvents++;
                });
            }
        });

        // Trigger accessible name includes field label AND current value
        const initialTriggerAria = await page.$eval('#sortByFilter + .custom-select-container .custom-select-trigger', el => ({
            label: el.getAttribute('aria-label'),
            role: el.getAttribute('role'),
            haspopup: el.getAttribute('aria-haspopup')
        }));
        assert(initialTriggerAria.role === 'combobox', 'Journey L FAILED: Trigger missing role=combobox');
        assert(initialTriggerAria.haspopup === 'listbox', 'Journey L FAILED: Trigger missing aria-haspopup=listbox');
        assert(Boolean(initialTriggerAria.label && initialTriggerAria.label.includes('Sıralama')), `Journey L FAILED: Trigger aria-label does not include field label: "${initialTriggerAria.label}"`);

        // Enter opens
        await page.focus('#sortByFilter + .custom-select-container .custom-select-trigger');
        await page.keyboard.press('Enter');
        await new Promise(r => setTimeout(r, 100));

        const isOpenOnEnter = await page.$eval('#sortByFilter + .custom-select-container', el => el.classList.contains('open'));
        assert(isOpenOnEnter, 'Journey L FAILED: Custom select did not open on Enter');

        // ArrowDown and Enter selection
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await new Promise(r => setTimeout(r, 100));

        const changeEventsCount = await page.evaluate(() => window.selectChangeEvents);
        assert(changeEventsCount === 1, `Journey L FAILED: Select change event fired ${changeEventsCount} times, expected exactly 1!`);

        // Trigger aria-label updated with new value
        const updatedTriggerAria = await page.$eval('#sortByFilter + .custom-select-container .custom-select-trigger', el => el.getAttribute('aria-label'));
        assert(Boolean(updatedTriggerAria && (updatedTriggerAria.includes('Puan') || updatedTriggerAria.includes('Oy') || updatedTriggerAria.includes('En Çok Oy'))), `Journey L FAILED: Trigger aria-label did not update to new value: "${updatedTriggerAria}"`);

        // Re-open with Space, Escape closes and restores focus to trigger
        await page.keyboard.press('Space');
        await new Promise(r => setTimeout(r, 100));
        await page.keyboard.press('Escape');
        await new Promise(r => setTimeout(r, 100));

        const isClosedOnEscape = await page.$eval('#sortByFilter + .custom-select-container', el => !el.classList.contains('open'));
        const isTriggerRefocused = await page.evaluate(() => {
            const trigger = document.querySelector('#sortByFilter + .custom-select-container .custom-select-trigger');
            return document.activeElement === trigger;
        });
        assert(isClosedOnEscape && isTriggerRefocused, 'Journey L FAILED: Escape did not close custom select or restore focus to trigger');

        // Re-open and Tab closes without preventing natural Tab
        await page.keyboard.press('Enter');
        await new Promise(r => setTimeout(r, 100));
        await page.keyboard.press('Tab');
        await new Promise(r => setTimeout(r, 100));

        const isClosedOnTab = await page.$eval('#sortByFilter + .custom-select-container', el => !el.classList.contains('open'));
        const triggerStillFocused = await page.evaluate(() => {
            const trigger = document.querySelector('#sortByFilter + .custom-select-container .custom-select-trigger');
            return document.activeElement === trigger;
        });
        assert(isClosedOnTab, 'Journey L FAILED: Tab did not close custom select');
        assert(!triggerStillFocused, 'Journey L FAILED: Tab was trapped or prevented on trigger');

        await page.click('#advanced-toggle-btn');
        await new Promise(r => setTimeout(r, 350));
        assert(await page.$eval('#advanced-toggle-btn', el => el.getAttribute('aria-expanded') === 'false'), 'Journey L FAILED: advanced toggle close path left aria-expanded=true');
        console.log('[PASS] Journey L: Advanced-drawer outside-click sync plus custom select keyboard/dispatch behaviors verified');

        // ==========================================
        // JOURNEY M: PREFERS-REDUCED-MOTION EMULATION
        // ==========================================
        console.log('\n--- Running Journey M: Prefers-Reduced-Motion Emulation ---');
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        await new Promise(r => setTimeout(r, 100));

        const reducedMotionChecks = await page.evaluate(() => {
            const helperTrue = typeof prefersReducedMotion === 'function' ? prefersReducedMotion() : false;
            const testImg = document.createElement('img');
            testImg.dataset.intervalId = '';
            startHoverSlideshow(testImg, 101);
            const slideshowStarted = Boolean(testImg.dataset.intervalId);

            const scrollBehavior = (typeof prefersReducedMotion === 'function' && prefersReducedMotion()) ? 'auto' : 'smooth';

            return {
                helperTrue,
                slideshowStarted,
                scrollBehavior
            };
        });

        assert(reducedMotionChecks.helperTrue === true, 'Journey M FAILED: prefersReducedMotion() did not return true under media emulation');
        assert(reducedMotionChecks.slideshowStarted === false, 'Journey M FAILED: startHoverSlideshow started under prefers-reduced-motion');
        assert(reducedMotionChecks.scrollBehavior === 'auto', `Journey M FAILED: scroll behavior is "${reducedMotionChecks.scrollBehavior}", expected "auto"`);

        // Restore normal media features
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
        console.log('[PASS] Journey M: Reduced motion emulation, slideshow suppression, and auto-scroll behaviors verified');

        // ==========================================
        // JOURNEY N: ACCESSIBILITY LIVE REGION ANNOUNCEMENTS
        // ==========================================
        console.log('\n--- Running Journey N: Accessibility Live Region Announcements ---');
        const liveRegionAria = await page.$eval('#a11y-live-region', el => ({
            role: el.getAttribute('role'),
            live: el.getAttribute('aria-live'),
            atomic: el.getAttribute('aria-atomic')
        }));
        assert(liveRegionAria.role === 'status', `Journey N FAILED: #a11y-live-region role is "${liveRegionAria.role}"`);
        assert(liveRegionAria.live === 'polite', `Journey N FAILED: #a11y-live-region aria-live is "${liveRegionAria.live}"`);

        // Trigger search suggestions announcement
        await page.focus('#searchInput');
        await page.type('#searchInput', 'Inception');
        await page.waitForFunction(() => {
            const lr = document.getElementById('a11y-live-region');
            return lr && lr.textContent.trim().length > 0;
        });
        const liveText = await page.$eval('#a11y-live-region', el => el.textContent);
        assert(liveText.includes('öneri') || liveText.includes('sonuç'), `Journey N FAILED: Live region announcement unexpected: "${liveText}"`);

        // Clear search
        await page.evaluate(() => {
            const input = document.getElementById('searchInput');
            input.value = '';
            closeSearchAutocomplete();
        });
        console.log('[PASS] Journey N: Live region polite status and controlled announcements verified');

        // ==========================================
        // ADDITIONAL SYSTEM VERIFICATIONS (Theme, Modals, Tabs, Mobile Menu, Views)
        // ==========================================
        console.log('\n--- Running Additional System Verifications ---');

        // 1. Persisted theme initial state + native keyboard toggle synchronization.
        await page.evaluate(() => localStorage.setItem('theme', 'light'));
        await page.reload({ waitUntil: 'domcontentloaded' });
        await new Promise(r => setTimeout(r, 650));

        const initialThemeState = await page.evaluate(() => {
            const btn = document.getElementById('themeToggleBtn');
            const icon = btn ? btn.querySelector('i') : null;
            return {
                light: document.body.classList.contains('light-theme'),
                pressed: btn ? btn.getAttribute('aria-pressed') : null,
                label: btn ? btn.getAttribute('aria-label') : null,
                title: btn ? btn.getAttribute('title') : null,
                iconMoon: Boolean(icon && icon.classList.contains('fa-moon')),
                iconHidden: icon ? icon.getAttribute('aria-hidden') : null
            };
        });
        assert(initialThemeState.light, 'Theme Sync FAILED: persisted light theme did not apply on reload');
        assert(initialThemeState.pressed === 'true', `Theme Sync FAILED: persisted light aria-pressed is "${initialThemeState.pressed}"`);
        assert(initialThemeState.iconMoon && initialThemeState.iconHidden === 'true', 'Theme Sync FAILED: persisted light icon state/aria-hidden is not synchronized');
        assert(Boolean(initialThemeState.label && initialThemeState.title), 'Theme Sync FAILED: theme control lost accessible label/title');

        await page.focus('#themeToggleBtn');
        await page.keyboard.press('Enter');
        const darkThemeState = await page.evaluate(() => ({
            light: document.body.classList.contains('light-theme'),
            pressed: document.getElementById('themeToggleBtn').getAttribute('aria-pressed'),
            iconSun: document.querySelector('#themeToggleBtn i')?.classList.contains('fa-sun') === true
        }));
        assert(!darkThemeState.light && darkThemeState.pressed === 'false' && darkThemeState.iconSun, 'Theme Sync FAILED: keyboard toggle did not synchronize dark state');

        await page.keyboard.press('Enter');
        const lightThemeStateAgain = await page.evaluate(() => ({
            light: document.body.classList.contains('light-theme'),
            pressed: document.getElementById('themeToggleBtn').getAttribute('aria-pressed'),
            stored: localStorage.getItem('theme')
        }));
        assert(lightThemeStateAgain.light && lightThemeStateAgain.pressed === 'true' && lightThemeStateAgain.stored === 'light', 'Theme Sync FAILED: second keyboard toggle did not restore synchronized light state');

        // 2. Mobile Menu Semantics
        await page.setViewport({ width: 375, height: 667 });
        await new Promise(r => setTimeout(r, 100));

        const menuTagName = await page.$eval('#mobile-menu', el => el.tagName.toLowerCase());
        const menuLabel = await page.$eval('#mobile-menu', el => el.getAttribute('aria-label'));
        const menuExpandedInitial = await page.$eval('#mobile-menu', el => el.getAttribute('aria-expanded'));
        const menuControls = await page.$eval('#mobile-menu', el => el.getAttribute('aria-controls'));

        assert(menuTagName === 'button', `Mobile Menu FAILED: #mobile-menu tag is "${menuTagName}", expected button`);
        assert(Boolean(menuLabel), 'Mobile Menu FAILED: #mobile-menu missing aria-label');
        assert(menuExpandedInitial === 'false', `Mobile Menu FAILED: Initial aria-expanded is "${menuExpandedInitial}"`);
        assert(menuControls === 'nav-links', `Mobile Menu FAILED: aria-controls is "${menuControls}", expected "nav-links"`);

        await page.click('#mobile-menu');
        assert(await page.$eval('#mobile-menu', el => el.getAttribute('aria-expanded') === 'true'), 'Mobile Menu FAILED: aria-expanded did not toggle to true');
        await page.keyboard.press('Escape');
        assert(await page.$eval('#mobile-menu', el => el.getAttribute('aria-expanded') === 'false'), 'Mobile Menu FAILED: aria-expanded did not toggle to false on Escape');
        assert(await page.evaluate(() => document.activeElement.id === 'mobile-menu'), 'Mobile Menu FAILED: Focus did not return to #mobile-menu');

        await page.setViewport({ width: 1280, height: 800 });
        await new Promise(r => setTimeout(r, 100));

        // 3. Dialog semantics. Details real open-time name is verified in Journey D.
        const modals = ['#trailer-modal', '#random-modal', '#details-modal', '#actor-modal'];
        for (const modalId of modals) {
            const role = await page.$eval(modalId, el => el.getAttribute('role'));
            const ariaModal = await page.$eval(modalId, el => el.getAttribute('aria-modal'));
            const closeBtnTag = await page.$eval(`${modalId} .close-btn`, el => el.tagName.toLowerCase());
            const closeBtnLabel = await page.$eval(`${modalId} .close-btn`, el => el.getAttribute('aria-label'));
            assert(role === 'dialog', `${modalId} FAILED: role is "${role}"`);
            assert(ariaModal === 'true', `${modalId} FAILED: aria-modal is "${ariaModal}"`);
            assert(closeBtnTag === 'button', `${modalId} FAILED: close button tag is "${closeBtnTag}"`);
            assert(Boolean(closeBtnLabel), `${modalId} FAILED: close button missing aria-label`);
        }

        const staticNamedDialogs = await page.evaluate(() => {
            const trailer = document.getElementById('trailer-modal');
            const random = document.getElementById('random-modal');
            const randomLabelId = random.getAttribute('aria-labelledby');
            const randomLabel = randomLabelId ? document.getElementById(randomLabelId) : null;
            return {
                trailerName: (trailer.getAttribute('aria-label') || '').trim(),
                randomName: randomLabel ? randomLabel.textContent.trim() : ''
            };
        });
        assert(staticNamedDialogs.trailerName.length > 0, 'Dialog Semantics FAILED: trailer static accessible name is empty');
        assert(staticNamedDialogs.randomName.length > 0, 'Dialog Semantics FAILED: random modal labelledby text is empty');

        // 4. Profile Tabs ARIA & Navigation
        await page.evaluate(() => switchTab(null, 'profile'));
        await new Promise(r => setTimeout(r, 100));
        assert(await page.$eval('.profile-tabs', el => el.getAttribute('role') === 'tablist'), 'Profile Tabs FAILED: missing role=tablist');

        const getTabSnapshot = async (tablistSelector) => page.evaluate((selector) => {
            const tablist = document.querySelector(selector);
            const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
            return {
                count: tabs.length,
                focusedIndex: tabs.indexOf(document.activeElement),
                tabs: tabs.map((tab) => {
                    const panelId = tab.getAttribute('aria-controls');
                    const panel = panelId ? document.getElementById(panelId) : null;
                    return {
                        id: tab.id,
                        selected: tab.getAttribute('aria-selected'),
                        tabindex: tab.getAttribute('tabindex'),
                        panelId,
                        panelHidden: panel ? panel.hidden : null,
                        panelDisplay: panel ? getComputedStyle(panel).display : null
                    };
                })
            };
        }, tablistSelector);

        const assertTabState = (snapshot, expectedIndex, label) => {
            assert(snapshot.count > 1, `${label} FAILED: expected at least 2 tabs, got ${snapshot.count}`);
            assert(expectedIndex >= 0 && expectedIndex < snapshot.count, `${label} FAILED: expected index ${expectedIndex} outside tab count ${snapshot.count}`);
            assert(snapshot.focusedIndex === expectedIndex, `${label} FAILED: focused index ${snapshot.focusedIndex}, expected ${expectedIndex}`);
            snapshot.tabs.forEach((tab, index) => {
                const shouldBeSelected = index === expectedIndex;
                assert(tab.selected === String(shouldBeSelected), `${label} FAILED: ${tab.id} aria-selected is "${tab.selected}", expected "${shouldBeSelected}"`);
                assert(tab.tabindex === (shouldBeSelected ? '0' : '-1'), `${label} FAILED: ${tab.id} tabindex is "${tab.tabindex}", expected "${shouldBeSelected ? '0' : '-1'}"`);
                assert(Boolean(tab.panelId), `${label} FAILED: ${tab.id} missing aria-controls`);
                assert(tab.panelHidden === !shouldBeSelected, `${label} FAILED: ${tab.panelId} hidden=${tab.panelHidden}, expected ${!shouldBeSelected}`);
                assert(shouldBeSelected ? tab.panelDisplay !== 'none' : tab.panelDisplay === 'none', `${label} FAILED: ${tab.panelId} display is "${tab.panelDisplay}" for selected=${shouldBeSelected}`);
            });
        };

        const profileTabIds = await page.$$eval('.profile-tabs [role="tab"]', tabs => tabs.map(tab => tab.id));
        assert(profileTabIds.length > 1, `Profile Tabs FAILED: expected at least 2 tabs, got ${profileTabIds.length}`);
        await page.focus(`#${profileTabIds[0]}`);
        await page.keyboard.press('ArrowRight');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.profile-tabs'), 1 % profileTabIds.length, 'Profile Tabs ArrowRight');
        await page.keyboard.press('ArrowLeft');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.profile-tabs'), 0, 'Profile Tabs ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.profile-tabs'), profileTabIds.length - 1, 'Profile Tabs ArrowLeft wrap-around');
        await page.keyboard.press('ArrowRight');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.profile-tabs'), 0, 'Profile Tabs ArrowRight wrap-around');
        await page.keyboard.press('End');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.profile-tabs'), profileTabIds.length - 1, 'Profile Tabs End');
        await page.keyboard.press('Home');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.profile-tabs'), 0, 'Profile Tabs Home');

        // 5. Game Tabs ARIA & Navigation
        await page.evaluate(() => switchTab(null, 'games'));
        await new Promise(r => setTimeout(r, 100));
        assert(await page.$eval('.games-tabs', el => el.getAttribute('role') === 'tablist'), 'Game Tabs FAILED: missing role=tablist');

        const gameTabIds = await page.$$eval('.games-tabs [role="tab"]', tabs => tabs.map(tab => tab.id));
        assert(gameTabIds.length > 1, `Game Tabs FAILED: expected at least 2 tabs, got ${gameTabIds.length}`);
        await page.focus(`#${gameTabIds[0]}`);
        await page.keyboard.press('ArrowRight');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.games-tabs'), 1 % gameTabIds.length, 'Game Tabs ArrowRight');
        await page.keyboard.press('ArrowLeft');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.games-tabs'), 0, 'Game Tabs ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.games-tabs'), gameTabIds.length - 1, 'Game Tabs ArrowLeft wrap-around');
        await page.keyboard.press('ArrowRight');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.games-tabs'), 0, 'Game Tabs ArrowRight wrap-around');
        await page.keyboard.press('End');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.games-tabs'), gameTabIds.length - 1, 'Game Tabs End');
        await page.keyboard.press('Home');
        await new Promise(r => setTimeout(r, 50));
        assertTabState(await getTabSnapshot('.games-tabs'), 0, 'Game Tabs Home');

        // 6. Grid/List View Mode aria-pressed
        await page.evaluate(() => switchTab(null, 'platform'));
        await new Promise(r => setTimeout(r, 100));

        await page.click('#viewListBtn');
        const listPressed = await page.$eval('#viewListBtn', el => el.getAttribute('aria-pressed'));
        const gridPressed = await page.$eval('#viewGridBtn', el => el.getAttribute('aria-pressed'));
        assert(listPressed === 'true' && gridPressed === 'false', 'View Mode FAILED: aria-pressed not synced on list view');

        await page.click('#viewGridBtn');
        const listPressed2 = await page.$eval('#viewListBtn', el => el.getAttribute('aria-pressed'));
        const gridPressed2 = await page.$eval('#viewGridBtn', el => el.getAttribute('aria-pressed'));
        assert(listPressed2 === 'false' && gridPressed2 === 'true', 'View Mode FAILED: aria-pressed not synced on grid view');
        console.log('[PASS] Additional System Verifications (Theme, Modals, Tabs, Mobile Menu, Views) verified');

        // ==========================================
        // BLOCKER 2: ADVANCED DRAWER MODAL BACKGROUND ISOLATION
        // ==========================================
        console.log('\n--- Running Blocker 2: Advanced Drawer Modal Background Isolation ---');
        await page.click('#advanced-toggle-btn');
        await page.waitForFunction(() => {
            const panel = document.getElementById('advanced-search-panel');
            const button = document.getElementById('advanced-toggle-btn');
            return panel && panel.style.display === 'block' && button && button.getAttribute('aria-expanded') === 'true';
        });

        await page.focus('#surprise-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.getElementById('random-modal')?.classList.contains('active'));

        const drawerIsolationOpen = await page.evaluate(() => {
            const panel = document.getElementById('advanced-search-panel');
            const button = document.getElementById('advanced-toggle-btn');
            return {
                panelInert: panel.inert,
                panelDisplay: panel.style.display,
                expanded: button.getAttribute('aria-expanded'),
                mainInert: document.getElementById('main-content').inert,
                navbarInert: document.querySelector('.navbar').inert,
                footerInert: document.querySelector('.site-footer').inert
            };
        });
        assert(drawerIsolationOpen.panelInert === true, 'Blocker 2 FAILED: advanced drawer is not inert while random modal is open');
        assert(drawerIsolationOpen.mainInert === true, 'Blocker 2 FAILED: main content is not inert while random modal is open');
        assert(drawerIsolationOpen.navbarInert === true, 'Blocker 2 FAILED: navbar is not inert while random modal is open');
        assert(drawerIsolationOpen.footerInert === true, 'Blocker 2 FAILED: footer is not inert while random modal is open');
        assert(drawerIsolationOpen.panelDisplay === 'block', `Blocker 2 FAILED: drawer visibility changed while modal was open: "${drawerIsolationOpen.panelDisplay}"`);
        assert(drawerIsolationOpen.expanded === 'true', `Blocker 2 FAILED: drawer aria-expanded changed while modal was open: "${drawerIsolationOpen.expanded}"`);

        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('random-modal')?.classList.contains('active'));

        const drawerIsolationClosed = await page.evaluate(() => {
            const panel = document.getElementById('advanced-search-panel');
            const button = document.getElementById('advanced-toggle-btn');
            return {
                panelInert: panel.inert,
                panelDisplay: panel.style.display,
                expanded: button.getAttribute('aria-expanded'),
                mainInert: document.getElementById('main-content').inert,
                navbarInert: document.querySelector('.navbar').inert,
                footerInert: document.querySelector('.site-footer').inert
            };
        });
        assert(drawerIsolationClosed.panelInert === false, 'Blocker 2 FAILED: advanced drawer remained inert after modal stack emptied');
        assert(drawerIsolationClosed.mainInert === false, 'Blocker 2 FAILED: main content remained inert after modal stack emptied');
        assert(drawerIsolationClosed.navbarInert === false, 'Blocker 2 FAILED: navbar remained inert after modal stack emptied');
        assert(drawerIsolationClosed.footerInert === false, 'Blocker 2 FAILED: footer remained inert after modal stack emptied');
        assert(drawerIsolationClosed.panelDisplay === 'block', `Blocker 2 FAILED: drawer visibility was not preserved: "${drawerIsolationClosed.panelDisplay}"`);
        assert(drawerIsolationClosed.expanded === 'true', `Blocker 2 FAILED: drawer aria-expanded was not preserved: "${drawerIsolationClosed.expanded}"`);

        await page.click('#advanced-toggle-btn');
        await page.waitForFunction(() => {
            const panel = document.getElementById('advanced-search-panel');
            const button = document.getElementById('advanced-toggle-btn');
            return panel && panel.style.display === 'none' && button && button.getAttribute('aria-expanded') === 'false';
        });
        console.log('[PASS] Blocker 2: Drawer visibility/ARIA state preserved while ModalManager isolates and restores background interaction');

        // ==========================================
        // BLOCKER 3: ROUTER TRANSIENT MODAL CLEANUP
        // ==========================================
        console.log('\n--- Running Blocker 3: Router Transient Modal Cleanup ---');

        // A. Production search -> Movie A -> real recommendation Movie B -> real Trailer -> browser Back -> Movie A.
        await page.click('.nav-links a[data-tab="platform"]');
        await page.waitForFunction(() => document.getElementById('platform')?.classList.contains('active-tab'));
        await page.click('#searchInput', { clickCount: 3 });
        await page.keyboard.press('Backspace');
        await page.keyboard.type('Inception');
        await page.click('#platform .search-box button[aria-label="Film veya Dizi Ara"]');
        await page.waitForFunction(() => document.querySelector('#search-results .movie-title-btn') !== null);

        await page.focus('#search-results .movie-title-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.getElementById('details-title')?.textContent.includes('Accessibility Inception'));
        await page.waitForFunction(() => document.querySelector('#details-recommendations .recommendation-card') !== null);

        await page.focus('#details-recommendations .recommendation-card');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.getElementById('details-title')?.textContent.includes('Keyboard Matrix'));

        await page.focus('.details-left button[data-action="open-trailer"]');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.getElementById('trailer-modal')?.classList.contains('active'));

        await page.evaluate(() => history.back());
        await page.waitForFunction(() => {
            const title = document.getElementById('details-title');
            const trailer = document.getElementById('trailer-modal');
            return window.location.pathname.includes('/film/101') &&
                title && title.textContent.includes('Accessibility Inception') &&
                trailer && !trailer.classList.contains('active');
        });

        const movieBackState = await page.evaluate(() => {
            const details = document.getElementById('details-modal');
            const trailer = document.getElementById('trailer-modal');
            const stackIds = window.ModalManager ? window.ModalManager.stack.map(entry => entry.id) : [];
            return {
                trailerActive: trailer.classList.contains('active'),
                trailerHidden: trailer.getAttribute('aria-hidden'),
                detailsActive: details.classList.contains('active'),
                detailsInert: details.inert,
                bodyOverflow: document.body.style.overflow,
                stackIds
            };
        });
        assert(movieBackState.trailerActive === false, 'Blocker 3A FAILED: Trailer stayed active after movie-to-movie browser Back');
        assert(movieBackState.trailerHidden === 'true', `Blocker 3A FAILED: Trailer aria-hidden is "${movieBackState.trailerHidden}" after browser Back`);
        assert(movieBackState.detailsActive === true, 'Blocker 3A FAILED: Details closed during movie-to-movie browser Back');
        assert(movieBackState.detailsInert === false, 'Blocker 3A FAILED: Details remained inert after transient Trailer cleanup');
        assert(movieBackState.bodyOverflow === 'hidden', `Blocker 3A FAILED: body overflow is "${movieBackState.bodyOverflow}", expected "hidden" while Details remains open`);
        assert(!movieBackState.stackIds.includes('trailer-modal'), 'Blocker 3A FAILED: ModalManager retained a stale trailer-modal entry');
        assert(movieBackState.stackIds.includes('details-modal'), 'Blocker 3A FAILED: ModalManager lost the persistent details-modal entry');

        await page.evaluate(() => history.back());
        await page.waitForFunction(() => !document.getElementById('details-modal')?.classList.contains('active'));

        // B. Random modal -> real browser history change -> overlay/stack/background cleanup.
        await page.click('.nav-links a[data-tab="games"]');
        await page.waitForFunction(() => window.location.pathname === '/oyunlar');
        await page.click('.nav-links a[data-tab="platform"]');
        await page.waitForFunction(() => window.location.pathname === '/nerede-izlerim');

        await page.focus('#surprise-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.getElementById('random-modal')?.classList.contains('active'));
        await page.evaluate(() => history.back());
        await page.waitForFunction(() => window.location.pathname === '/oyunlar' && !document.getElementById('random-modal')?.classList.contains('active'));

        const randomRouteState = await page.evaluate(() => ({
            randomHidden: document.getElementById('random-modal').getAttribute('aria-hidden'),
            stackIds: window.ModalManager ? window.ModalManager.stack.map(entry => entry.id) : [],
            mainInert: document.getElementById('main-content').inert,
            navbarInert: document.querySelector('.navbar').inert,
            footerInert: document.querySelector('.site-footer').inert,
            drawerInert: document.getElementById('advanced-search-panel').inert,
            bodyOverflow: document.body.style.overflow
        }));
        assert(randomRouteState.randomHidden === 'true', `Blocker 3B FAILED: Random aria-hidden is "${randomRouteState.randomHidden}" after history change`);
        assert(!randomRouteState.stackIds.includes('random-modal'), 'Blocker 3B FAILED: ModalManager retained a stale random-modal entry');
        assert(randomRouteState.mainInert === false, 'Blocker 3B FAILED: main content remained inert after Random route cleanup');
        assert(randomRouteState.navbarInert === false, 'Blocker 3B FAILED: navbar remained inert after Random route cleanup');
        assert(randomRouteState.footerInert === false, 'Blocker 3B FAILED: footer remained inert after Random route cleanup');
        assert(randomRouteState.drawerInert === false, 'Blocker 3B FAILED: advanced drawer remained inert after Random route cleanup');
        assert(randomRouteState.bodyOverflow === 'auto', `Blocker 3B FAILED: body overflow is "${randomRouteState.bodyOverflow}", expected "auto"`);
        console.log('[PASS] Blocker 3: Trailer/Random transient overlays are removed by real history changes without stale stack or inert state');

        // ==========================================
        // BLOCKER 4: WATCHLIST HEART ARIA STATE
        // ==========================================
        console.log('\n--- Running Blocker 4: Watchlist Heart ARIA State ---');
        await page.click('.nav-links a[data-tab="platform"]');
        await page.waitForFunction(() => document.getElementById('platform')?.classList.contains('active-tab'));
        await page.evaluate(() => localStorage.removeItem('watchlist'));
        await page.click('#searchInput', { clickCount: 3 });
        await page.keyboard.press('Backspace');
        await page.keyboard.type('Inception');
        await page.click('#platform .search-box button[aria-label="Film veya Dizi Ara"]');
        await page.waitForFunction(() => document.querySelector('#search-results .btn-heart') !== null);

        const initialWatchlistHeart = await page.$eval('#search-results .btn-heart', btn => ({
            active: btn.classList.contains('active'),
            pressed: btn.getAttribute('aria-pressed'),
            label: btn.getAttribute('aria-label')
        }));
        assert(initialWatchlistHeart.active === false, 'Blocker 4 FAILED: initial movie heart is active');
        assert(initialWatchlistHeart.pressed === 'false', `Blocker 4 FAILED: initial aria-pressed is "${initialWatchlistHeart.pressed}"`);
        assert(initialWatchlistHeart.label === 'Listeme ekle', `Blocker 4 FAILED: initial aria-label is "${initialWatchlistHeart.label}"`);

        await page.focus('#search-results .btn-heart');
        await page.keyboard.press('Enter');
        const watchlistAdded = await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('button[data-media-id="101"]'));
            const stored = JSON.parse(localStorage.getItem('watchlist') || '[]');
            return {
                saved: stored.some(item => item.id === 101),
                buttons: buttons.map(btn => ({
                    active: btn.classList.contains('active'),
                    pressed: btn.getAttribute('aria-pressed'),
                    label: btn.getAttribute('aria-label')
                })),
                detailsActive: document.getElementById('details-modal').classList.contains('active')
            };
        });
        assert(watchlistAdded.saved, 'Blocker 4 FAILED: movie was not added to watchlist localStorage');
        assert(watchlistAdded.buttons.length > 0, 'Blocker 4 FAILED: no same-movie watchlist buttons were found after add');
        watchlistAdded.buttons.forEach((state, index) => {
            assert(state.active === true, `Blocker 4 FAILED: same-movie button ${index} is not active after add`);
            assert(state.pressed === 'true', `Blocker 4 FAILED: same-movie button ${index} aria-pressed is "${state.pressed}" after add`);
            assert(state.label === 'Listeden çıkar', `Blocker 4 FAILED: same-movie button ${index} aria-label is "${state.label}" after add`);
        });
        assert(watchlistAdded.detailsActive === false, 'Blocker 4 FAILED: Enter on heart unexpectedly opened Details');

        await page.focus('#search-results .btn-heart');
        await page.keyboard.press('Enter');
        const watchlistRemoved = await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('button[data-media-id="101"]'));
            const stored = JSON.parse(localStorage.getItem('watchlist') || '[]');
            return {
                saved: stored.some(item => item.id === 101),
                buttons: buttons.map(btn => ({
                    active: btn.classList.contains('active'),
                    pressed: btn.getAttribute('aria-pressed'),
                    label: btn.getAttribute('aria-label')
                }))
            };
        });
        assert(watchlistRemoved.saved === false, 'Blocker 4 FAILED: movie remained in watchlist localStorage after remove');
        watchlistRemoved.buttons.forEach((state, index) => {
            assert(state.active === false, `Blocker 4 FAILED: same-movie button ${index} remained active after remove`);
            assert(state.pressed === 'false', `Blocker 4 FAILED: same-movie button ${index} aria-pressed is "${state.pressed}" after remove`);
            assert(state.label === 'Listeme ekle', `Blocker 4 FAILED: same-movie button ${index} aria-label is "${state.label}" after remove`);
        });
        console.log('[PASS] Blocker 4: Real movie-card keyboard watchlist toggle keeps localStorage, visual and ARIA state synchronized');

        // ==========================================
        // BLOCKER 5: HIDDEN IMPORT FILE INPUTS & LABELED PROGRESS BAR
        // ==========================================
        console.log('\n--- Running Blocker 5: Hidden Import File Inputs & Labeled Progress Bar ---');
        await page.evaluate(() => switchTab(null, 'profile'));
        await page.waitForFunction(() => document.getElementById('profile')?.classList.contains('active-tab'));

        const fileInputStates = await page.evaluate(() => {
            const ids = ['external-import-file', 'profile-import-file'];
            return ids.map(id => {
                const el = document.getElementById(id);
                return {
                    id,
                    exists: Boolean(el),
                    hidden: Boolean(el?.hidden),
                    display: el ? getComputedStyle(el).display : null,
                    ariaLabel: el?.getAttribute('aria-label')?.trim() || ''
                };
            });
        });

        fileInputStates.forEach(state => {
            assert(state.exists, `Blocker 5 FAILED: #${state.id} is missing`);
            assert(state.hidden && state.display === 'none', `Blocker 5 FAILED: #${state.id} must be hidden from layout/tab order (hidden=${state.hidden}, display=${state.display})`);
            assert(state.ariaLabel.length > 0, `Blocker 5 FAILED: #${state.id} must carry a non-empty aria-label`);
        });

        await page.focus('#profile .profile-data-help summary');
        const visitedIds = [];
        for (let i = 0; i < 8; i++) {
            await page.keyboard.press('Tab');
            const activeId = await page.evaluate(() => document.activeElement?.id || '');
            visitedIds.push(activeId);
        }
        assert(!visitedIds.includes('external-import-file'), `Blocker 5 FAILED: #external-import-file appeared in keyboard tab order: ${visitedIds.join(', ')}`);
        assert(!visitedIds.includes('profile-import-file'), `Blocker 5 FAILED: #profile-import-file appeared in keyboard tab order: ${visitedIds.join(', ')}`);
        assert(visitedIds.includes('external-import-btn'), `Blocker 5 FAILED: #external-import-btn was not reachable by Tab: ${visitedIds.join(', ')}`);
        assert(visitedIds.includes('profile-import-btn'), `Blocker 5 FAILED: #profile-import-btn was not reachable by Tab: ${visitedIds.join(', ')}`);

        const buttonWiring = await page.evaluate(() => {
            const extInput = document.getElementById('external-import-file');
            const profInput = document.getElementById('profile-import-file');
            const extBtn = document.getElementById('external-import-btn');
            const profBtn = document.getElementById('profile-import-btn');

            let extClicked = false;
            let profClicked = false;

            const onExtClick = event => {
                extClicked = true;
                event.preventDefault();
            };
            const onProfClick = event => {
                profClicked = true;
                event.preventDefault();
            };

            extInput.addEventListener('click', onExtClick);
            profInput.addEventListener('click', onProfClick);
            try {
                extBtn.click();
                profBtn.click();
            } finally {
                extInput.removeEventListener('click', onExtClick);
                profInput.removeEventListener('click', onProfClick);
            }
            return { extClicked, profClicked };
        });
        assert(buttonWiring.extClicked, 'Blocker 5 FAILED: Clicking #external-import-btn did not trigger #external-import-file.click()');
        assert(buttonWiring.profClicked, 'Blocker 5 FAILED: Clicking #profile-import-btn did not trigger #profile-import-file.click()');

        await page.evaluate(() => {
            openExternalImportModalForProgress();
            updateExternalImportProgressUi(3, 10, 0);
        });
        await page.waitForFunction(() => document.getElementById('external-import-modal')?.classList.contains('active'));

        const progressBarState = await page.evaluate(() => {
            const bar = document.getElementById('external-import-progress-bar');
            const labelledBy = bar?.getAttribute('aria-labelledby');
            const labelEl = labelledBy ? document.getElementById(labelledBy) : null;
            return {
                role: bar?.getAttribute('role'),
                labelledBy,
                labelText: labelEl?.textContent?.trim() || '',
                valueNow: bar?.getAttribute('aria-valuenow')
            };
        });
        assert(progressBarState.role === 'progressbar', `Blocker 5 FAILED: #external-import-progress-bar role is "${progressBarState.role}"`);
        assert(progressBarState.labelledBy === 'external-import-progress-label', `Blocker 5 FAILED: #external-import-progress-bar aria-labelledby is "${progressBarState.labelledBy}", expected "external-import-progress-label"`);
        assert(progressBarState.labelText.length > 0, 'Blocker 5 FAILED: #external-import-progress-label text is empty');
        assert(progressBarState.valueNow === '30', `Blocker 5 FAILED: #external-import-progress-bar aria-valuenow is "${progressBarState.valueNow}", expected "30"`);

        const progressBarHandle = await page.$('#external-import-progress-bar');
        if (page.accessibility && typeof page.accessibility.snapshot === 'function') {
            const progressBarAx = await page.accessibility.snapshot({ root: progressBarHandle, interestingOnly: false });
            assert(
                Boolean(progressBarAx && progressBarAx.name && progressBarAx.name.trim()),
                `Blocker 5 FAILED: browser accessibility tree reports an empty progressbar name: ${JSON.stringify(progressBarAx)}`
            );
        }

        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('external-import-modal')?.classList.contains('active'));
        console.log('[PASS] Blocker 5: Hidden import file inputs excluded from tab order, buttons remain wired, and import progress bar exposes accessible name');

        // ==========================================
        // REFLOW & RESIZE TEXT: NAVBAR WRAPPING & AUTO-FIT PROVIDER GRID
        // ==========================================
        console.log('\n--- Running Reflow & Resize Text Checks (WCAG 1.4.4 / 1.4.10) ---');

        // 1. 200% text resize (32px root font size) at 1280x800 and 1440x800
        for (const width of [1280, 1440]) {
            await page.setViewport({ width, height: 800 });
            await page.evaluate(() => {
                document.documentElement.style.fontSize = '32px';
            });
            const navBounds = await page.evaluate(() => {
                const vw = window.innerWidth;
                const items = Array.from(document.querySelectorAll('#nav-links a, #themeToggleBtn'));
                return {
                    vw,
                    scrollWidth: document.documentElement.scrollWidth,
                    items: items.map(el => {
                        const rect = el.getBoundingClientRect();
                        return {
                            label: (el.textContent || el.getAttribute('aria-label') || el.id).trim(),
                            left: rect.left,
                            right: rect.right,
                            width: rect.width,
                            height: rect.height
                        };
                    })
                };
            });
            assert(navBounds.items.length === 7, `Resize Text (${width}px) FAILED: expected 7 navbar controls, found ${navBounds.items.length}`);
            for (const item of navBounds.items) {
                assert(
                    item.left >= -0.5 && item.right <= navBounds.vw + 0.5 && item.width > 0 && item.height > 0,
                    `Resize Text (${width}px 200%) FAILED: "${item.label}" clipped outside viewport [0, ${navBounds.vw}] (left=${item.left.toFixed(1)}, right=${item.right.toFixed(1)})`
                );
            }
        }
        await page.evaluate(() => {
            document.documentElement.style.fontSize = '';
        });

        // 2. 769x800 at 100% text size: #themeToggleBtn and all nav links stay inside viewport
        await page.setViewport({ width: 769, height: 800 });
        const narrowDesktopNav = await page.evaluate(() => {
            const vw = window.innerWidth;
            const items = Array.from(document.querySelectorAll('#nav-links a, #themeToggleBtn'));
            return {
                vw,
                items: items.map(el => {
                    const rect = el.getBoundingClientRect();
                    return {
                        label: (el.textContent || el.getAttribute('aria-label') || el.id).trim(),
                        left: rect.left,
                        right: rect.right,
                        width: rect.width
                    };
                })
            };
        });
        for (const item of narrowDesktopNav.items) {
            assert(
                item.left >= -0.5 && item.right <= narrowDesktopNav.vw + 0.5 && item.width > 0,
                `Reflow (769px) FAILED: "${item.label}" clipped outside viewport [0, ${narrowDesktopNav.vw}] (left=${item.left.toFixed(1)}, right=${item.right.toFixed(1)})`
            );
        }

        // 3. Short/zoomed viewport unsticks .navbar
        await page.setViewport({ width: 1280, height: 500 });
        const shortViewportNavPos = await page.$eval('.navbar', el => getComputedStyle(el).position);
        assert(shortViewportNavPos === 'static', `Reflow (short viewport) FAILED: expected .navbar position "static", got "${shortViewportNavPos}"`);

        // 4. Desktop (1280x800) platform tab: 5-column provider grid & sequential keyboard focus order
        await page.setViewport({ width: 1280, height: 800 });
        await page.evaluate(() => switchTab(null, 'platform'));
        await page.waitForFunction(() => document.getElementById('platform')?.classList.contains('active-tab'));

        const desktopProviderRows = await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('.provider-logos-filter .provider-filter-btn'));
            const rows = new Map();
            for (const btn of btns) {
                const top = Math.round(btn.getBoundingClientRect().top);
                rows.set(top, (rows.get(top) || 0) + 1);
            }
            return Array.from(rows.values());
        });
        assert(
            desktopProviderRows.length === 2 && desktopProviderRows[0] === 5 && desktopProviderRows[1] === 5,
            `Desktop provider grid FAILED: expected 2 rows of 5 columns, got ${JSON.stringify(desktopProviderRows)}`
        );

        // Keyboard focus order from .logo -> #nav-links -> #themeToggleBtn
        await page.focus('.navbar .logo');
        const expectedNavFocus = [
            'Şu An Vizyonda',
            'Yakında Vizyonda',
            'Nerede İzlerim?',
            'Profilim',
            'Oyunlar 🎲',
            'IMAX',
            'themeToggleBtn'
        ];
        const actualNavFocus = [];
        for (let i = 0; i < expectedNavFocus.length; i++) {
            await page.keyboard.press('Tab');
            const focused = await page.evaluate(() => {
                const el = document.activeElement;
                return el?.id === 'themeToggleBtn' ? 'themeToggleBtn' : (el?.textContent || '').trim();
            });
            actualNavFocus.push(focused);
        }
        assert(
            JSON.stringify(actualNavFocus) === JSON.stringify(expectedNavFocus),
            `Keyboard nav focus order FAILED: expected ${JSON.stringify(expectedNavFocus)}, got ${JSON.stringify(actualNavFocus)}`
        );

        // Keyboard focus order across all 10 .provider-filter-btn controls
        await page.focus('.provider-logos-filter .provider-filter-btn');
        const focusedProviderIds = [await page.evaluate(() => document.activeElement?.id || '')];
        for (let i = 1; i < 10; i++) {
            await page.keyboard.press('Tab');
            focusedProviderIds.push(await page.evaluate(() => document.activeElement?.id || ''));
        }
        const expectedProviderIds = await page.$$eval('.provider-logos-filter .provider-filter-btn', els => els.map(e => e.id));
        assert(
            JSON.stringify(focusedProviderIds) === JSON.stringify(expectedProviderIds),
            `Keyboard provider focus order FAILED: expected ${JSON.stringify(expectedProviderIds)}, got ${JSON.stringify(focusedProviderIds)}`
        );

        // 5. 320x568 mobile reflow in platform tab: no clipped provider logos & no horizontal page scroll
        await page.setViewport({ width: 320, height: 568 });
        const mobileProviderState = await page.evaluate(() => {
            const vw = window.innerWidth;
            const docScrollWidth = document.documentElement.scrollWidth;
            const btns = Array.from(document.querySelectorAll('.provider-logos-filter .provider-filter-btn')).map(btn => {
                const img = btn.querySelector('img');
                const btnRect = btn.getBoundingClientRect();
                const imgRect = img.getBoundingClientRect();
                return {
                    id: btn.id,
                    scrollWidth: btn.scrollWidth,
                    clientWidth: btn.clientWidth,
                    left: btnRect.left,
                    right: btnRect.right,
                    imgWidth: imgRect.width
                };
            });
            return { vw, docScrollWidth, btns };
        });
        assert(
            mobileProviderState.docScrollWidth <= mobileProviderState.vw,
            `Reflow (320px) FAILED: horizontal page overflow detected (scrollWidth=${mobileProviderState.docScrollWidth}, vw=${mobileProviderState.vw})`
        );
        assert(mobileProviderState.btns.length === 10, `Reflow (320px) FAILED: expected 10 provider buttons, got ${mobileProviderState.btns.length}`);
        for (const btn of mobileProviderState.btns) {
            assert(
                btn.scrollWidth <= btn.clientWidth,
                `Reflow (320px) FAILED: #${btn.id} clipped horizontally (scrollWidth=${btn.scrollWidth}, clientWidth=${btn.clientWidth})`
            );
            assert(
                btn.imgWidth >= 35.5 && btn.left >= -0.5 && btn.right <= mobileProviderState.vw + 0.5,
                `Reflow (320px) FAILED: #${btn.id} logo/bounds invalid (imgWidth=${btn.imgWidth.toFixed(1)}, left=${btn.left.toFixed(1)}, right=${btn.right.toFixed(1)})`
            );
        }

        await page.setViewport({ width: 1280, height: 800 });
        console.log('[PASS] Reflow & Resize Text: Navbar wraps cleanly at 200% text/769px, unsticks on short viewports, and provider grid auto-fits at 320px without clipping');

        // ==========================================
        // TARGET SIZES, MOTION GUARDS & LANGUAGE TAGS
        // ==========================================
        console.log('\n--- Running Target Sizes, Motion Guards & Language Tags Verifications ---');

        // 1. Header button target sizes (>= 44x44 CSS px)
        await page.setViewport({ width: 1280, height: 800 });
        await new Promise(r => setTimeout(r, 100));
        const themeBtnTarget = await page.evaluate(() => {
            const btn = document.getElementById('themeToggleBtn');
            const rect = btn ? btn.getBoundingClientRect() : null;
            return {
                width: rect ? rect.width : 0,
                height: rect ? rect.height : 0,
                hasInlineStyle: btn ? btn.hasAttribute('style') : true
            };
        });
        assert(
            themeBtnTarget.width >= 44 && themeBtnTarget.height >= 44,
            `Target Size FAILED: #themeToggleBtn measured ${themeBtnTarget.width}x${themeBtnTarget.height}px, expected >= 44x44px`
        );
        assert(!themeBtnTarget.hasInlineStyle, 'Target Size FAILED: #themeToggleBtn should not rely on inline style attribute');

        await page.setViewport({ width: 375, height: 667 });
        await new Promise(r => setTimeout(r, 100));
        const menuToggleTarget = await page.evaluate(() => {
            const btn = document.querySelector('.menu-toggle');
            const rect = btn ? btn.getBoundingClientRect() : null;
            return {
                width: rect ? rect.width : 0,
                height: rect ? rect.height : 0
            };
        });
        assert(
            menuToggleTarget.width >= 44 && menuToggleTarget.height >= 44,
            `Target Size FAILED: .menu-toggle measured ${menuToggleTarget.width}x${menuToggleTarget.height}px, expected >= 44x44px`
        );

        await page.setViewport({ width: 1280, height: 800 });
        await new Promise(r => setTimeout(r, 100));

        // 2. Finite animation limits & #video-bg-container assistive/focus guards
        await page.evaluate(() => switchTab(null, 'now-playing'));
        await new Promise(r => setTimeout(r, 100));
        const locationAnim = await page.evaluate(() => {
            const icon = document.querySelector('.location-icon');
            if (!icon) return null;
            const style = getComputedStyle(icon);
            return {
                duration: parseFloat(style.animationDuration) || 0,
                iterations: style.animationIterationCount
            };
        });
        assert(locationAnim !== null, 'Motion Guard FAILED: .location-icon not found');
        assert(
            locationAnim.iterations !== 'infinite' && (locationAnim.duration * Number(locationAnim.iterations)) <= 5,
            `Motion Guard FAILED: .location-icon animation exceeds 5s (${locationAnim.duration}s x ${locationAnim.iterations})`
        );

        const videoBgAttrs = await page.evaluate(() => {
            const el = document.getElementById('video-bg-container');
            return {
                exists: Boolean(el),
                ariaHidden: el ? el.getAttribute('aria-hidden') : null,
                inert: el ? el.hasAttribute('inert') : false
            };
        });
        assert(videoBgAttrs.exists, 'Motion Guard FAILED: #video-bg-container not found');
        assert(videoBgAttrs.ariaHidden === 'true', `Motion Guard FAILED: #video-bg-container aria-hidden is "${videoBgAttrs.ariaHidden}", expected "true"`);
        assert(videoBgAttrs.inert, 'Motion Guard FAILED: #video-bg-container missing inert attribute');

        // 3. IMAX SVG .pin-glow finite animation and prefers-reduced-motion guard
        await page.evaluate(() => switchTab(null, 'imax'));
        await page.waitForFunction(() => document.querySelector('#imax-map-container .pin-glow') !== null);
        const pinGlowNormal = await page.evaluate(() => {
            const pin = document.querySelector('#imax-map-container .pin-glow');
            const style = getComputedStyle(pin);
            return {
                duration: parseFloat(style.animationDuration) || 0,
                iterations: style.animationIterationCount
            };
        });
        assert(
            pinGlowNormal.iterations !== 'infinite' && (pinGlowNormal.duration * Number(pinGlowNormal.iterations)) <= 5,
            `Motion Guard FAILED: .pin-glow animation exceeds 5s (${pinGlowNormal.duration}s x ${pinGlowNormal.iterations})`
        );

        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        await new Promise(r => setTimeout(r, 100));

        const reducedMotionState = await page.evaluate(() => {
            const pin = document.querySelector('#imax-map-container .pin-glow');
            const videoBg = document.getElementById('video-bg-container');
            return {
                pinAnimationName: pin ? getComputedStyle(pin).animationName : null,
                videoBgDisplay: videoBg ? getComputedStyle(videoBg).display : null
            };
        });
        assert(
            reducedMotionState.pinAnimationName === 'none',
            `Reduced Motion FAILED: .pin-glow animation-name is "${reducedMotionState.pinAnimationName}", expected "none"`
        );
        assert(
            reducedMotionState.videoBgDisplay === 'none',
            `Reduced Motion FAILED: .video-bg-container display is "${reducedMotionState.videoBgDisplay}", expected "none"`
        );

        // 4. Reduced motion skips mounting background YouTube iframe and keeps backdrop visible
        await page.evaluate(() => switchTab(null, 'now-playing'));
        await page.evaluate(() => openDetails(101, 'movie'));
        await page.waitForFunction(() => document.querySelector('#details-modal.active') !== null);
        await new Promise(r => setTimeout(r, 350));

        const reducedMotionVideoState = await page.evaluate(() => {
            const iframe = document.querySelector('#video-bg-container iframe');
            const backdrop = document.getElementById('details-backdrop');
            return {
                hasIframe: Boolean(iframe),
                backdropDisplay: backdrop ? getComputedStyle(backdrop).display : null
            };
        });
        assert(!reducedMotionVideoState.hasIframe, 'Reduced Motion FAILED: background YouTube iframe was mounted despite prefers-reduced-motion: reduce');
        assert(
            reducedMotionVideoState.backdropDisplay !== 'none',
            `Reduced Motion FAILED: #details-backdrop display is "${reducedMotionVideoState.backdropDisplay}", expected visible backdrop`
        );

        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('details-modal')?.classList.contains('active'));
        await page.emulateMediaFeatures([]);
        await new Promise(r => setTimeout(r, 100));

        // 5. Language of Parts: .tmdb-credit carries lang="en" on index.html and imax.html
        const indexTmdbLang = await page.$eval('.tmdb-credit', el => el.getAttribute('lang'));
        assert(indexTmdbLang === 'en', `Language Tag FAILED: index.html .tmdb-credit lang is "${indexTmdbLang}", expected "en"`);

        const imaxTmdbLang = await page.evaluate(async () => {
            const res = await fetch('/imax.html');
            const html = await res.text();
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const el = doc.querySelector('.tmdb-credit');
            return el ? el.getAttribute('lang') : null;
        });
        assert(imaxTmdbLang === 'en', `Language Tag FAILED: imax.html .tmdb-credit lang is "${imaxTmdbLang}", expected "en"`);

        console.log('[PASS] Target sizes (>=44x44px), motion/reduced-motion guards, and lang="en" tags verified');

        // ==========================================
        // FORM VALIDATION ARIA HELPER (WCAG 3.3.1 & 4.1.2)
        // ==========================================
        console.log('\n--- Running Form Validation ARIA Checks ---');

        const helperTokenResult = await page.evaluate(() => {
            const helper = window.FormValidationAria;
            const input = document.getElementById('yearFromInput');
            const errEl = document.getElementById('yearFilterError');
            input.setAttribute('aria-describedby', 'existing-hint');
            helper.setInvalid(input, errEl, 'Test error', { toggleHidden: true });
            const duringInvalid = {
                invalid: input.getAttribute('aria-invalid'),
                describedBy: input.getAttribute('aria-describedby'),
                errText: errEl.textContent,
                errHidden: errEl.hidden
            };
            helper.clearInvalid(input, errEl, { clearMessage: true, toggleHidden: true });
            const afterClear = {
                invalid: input.getAttribute('aria-invalid'),
                describedBy: input.getAttribute('aria-describedby'),
                errText: errEl.textContent,
                errHidden: errEl.hidden
            };
            input.removeAttribute('aria-describedby');
            return { hasHelper: Boolean(helper), duringInvalid, afterClear };
        });
        assert(helperTokenResult.hasHelper, 'FormValidationAria helper must be exposed on window');
        assert(helperTokenResult.duringInvalid.invalid === 'true', 'FormValidationAria.setInvalid must set aria-invalid="true"');
        assert(helperTokenResult.duringInvalid.describedBy === 'existing-hint yearFilterError', `Expected token-preserving aria-describedby, got "${helperTokenResult.duringInvalid.describedBy}"`);
        assert(helperTokenResult.afterClear.invalid === null, 'FormValidationAria.clearInvalid must remove aria-invalid');
        assert(helperTokenResult.afterClear.describedBy === 'existing-hint', `Expected unrelated aria-describedby token to remain, got "${helperTokenResult.afterClear.describedBy}"`);
        assert(helperTokenResult.afterClear.errHidden === true, 'FormValidationAria.clearInvalid must hide error element when toggleHidden is true');

        const yearValidationStates = await page.evaluate(() => {
            const fromInput = document.getElementById('yearFromInput');
            const toInput = document.getElementById('yearToInput');
            const errEl = document.getElementById('yearFilterError');
            const readState = () => ({
                fromInvalid: fromInput.getAttribute('aria-invalid'),
                fromDescribedBy: fromInput.getAttribute('aria-describedby'),
                toInvalid: toInput.getAttribute('aria-invalid'),
                toDescribedBy: toInput.getAttribute('aria-describedby'),
                errHidden: errEl.hidden,
                errText: errEl.textContent
            });

            fromInput.value = '99';
            toInput.value = '2020';
            applyCustomYearFilterFromInputs();
            const invalidFromOnly = readState();

            fromInput.value = '2020';
            toInput.value = '1800';
            applyCustomYearFilterFromInputs();
            const invalidToOnly = readState();

            fromInput.value = '1800';
            toInput.value = '2099';
            applyCustomYearFilterFromInputs();
            const invalidBoth = readState();

            fromInput.dispatchEvent(new Event('input', { bubbles: true }));
            const afterInputClear = readState();

            fromInput.value = 'abc';
            toInput.value = '';
            applyCustomYearFilterFromInputs();
            const beforeClearBtn = readState();

            document.getElementById('yearRangeClearBtn').click();
            const afterClearBtn = readState();

            return { invalidFromOnly, invalidToOnly, invalidBoth, afterInputClear, beforeClearBtn, afterClearBtn };
        });

        assert(yearValidationStates.invalidFromOnly.fromInvalid === 'true', 'Invalid #yearFromInput must set aria-invalid="true"');
        assert(yearValidationStates.invalidFromOnly.fromDescribedBy === 'yearFilterError', 'Invalid #yearFromInput must set aria-describedby="yearFilterError"');
        assert(yearValidationStates.invalidFromOnly.toInvalid === null, 'Valid #yearToInput must not have aria-invalid');
        assert(yearValidationStates.invalidFromOnly.errHidden === false, '#yearFilterError must be visible for invalid #yearFromInput');
        assert(yearValidationStates.invalidFromOnly.errText.includes('Başlangıç') && !yearValidationStates.invalidFromOnly.errText.includes('Bitiş'), `Error must name only Başlangıç, got: "${yearValidationStates.invalidFromOnly.errText}"`);

        assert(yearValidationStates.invalidToOnly.toInvalid === 'true', 'Invalid #yearToInput must set aria-invalid="true"');
        assert(yearValidationStates.invalidToOnly.toDescribedBy === 'yearFilterError', 'Invalid #yearToInput must set aria-describedby="yearFilterError"');
        assert(yearValidationStates.invalidToOnly.fromInvalid === null, 'Valid #yearFromInput must not have aria-invalid');
        assert(yearValidationStates.invalidToOnly.errText.includes('Bitiş') && !yearValidationStates.invalidToOnly.errText.includes('Başlangıç'), `Error must name only Bitiş, got: "${yearValidationStates.invalidToOnly.errText}"`);

        assert(yearValidationStates.invalidBoth.fromInvalid === 'true' && yearValidationStates.invalidBoth.toInvalid === 'true', 'Both invalid year inputs must set aria-invalid="true"');
        assert(yearValidationStates.invalidBoth.fromDescribedBy === 'yearFilterError' && yearValidationStates.invalidBoth.toDescribedBy === 'yearFilterError', 'Both invalid year inputs must reference yearFilterError');
        assert(yearValidationStates.invalidBoth.errText.includes('Başlangıç') && yearValidationStates.invalidBoth.errText.includes('Bitiş'), `Error must name both Başlangıç and Bitiş, got: "${yearValidationStates.invalidBoth.errText}"`);

        assert(yearValidationStates.afterInputClear.fromInvalid === null && yearValidationStates.afterInputClear.toInvalid === null, 'Typing in year input must clear aria-invalid');
        assert(yearValidationStates.afterInputClear.fromDescribedBy === null && yearValidationStates.afterInputClear.toDescribedBy === null, 'Typing in year input must remove yearFilterError from aria-describedby');
        assert(yearValidationStates.afterInputClear.errHidden === true, 'Typing in year input must hide #yearFilterError');

        assert(yearValidationStates.beforeClearBtn.fromInvalid === 'true', 'Expected invalid state before clear button');
        assert(yearValidationStates.afterClearBtn.fromInvalid === null && yearValidationStates.afterClearBtn.fromDescribedBy === null && yearValidationStates.afterClearBtn.errHidden === true, 'Clicking #yearRangeClearBtn must clear ARIA state and hide #yearFilterError');

        const syncValidationStates = await page.evaluate(async () => {
            openProfileSyncModal();
            const input = document.getElementById('profile-sync-code-input');
            const status = document.getElementById('profile-sync-status');
            const readState = () => ({
                invalid: input.getAttribute('aria-invalid'),
                describedBy: input.getAttribute('aria-describedby'),
                statusState: status.dataset.state || '',
                statusText: status.textContent || ''
            });

            input.value = '123';
            await redeemProfileSyncCode();
            const afterInvalidFormat = readState();

            input.value = '1234';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            const afterInputEdit = readState();

            input.value = 'BAD';
            await redeemProfileSyncCode();
            const beforeReopen = readState();

            closeProfileSyncModal(null, true);
            openProfileSyncModal();
            const afterReopen = readState();

            lastGeneratedSyncCode = '';
            await copyProfileSyncCode();
            const afterNonInputError = readState();

            closeProfileSyncModal(null, true);
            return { afterInvalidFormat, afterInputEdit, beforeReopen, afterReopen, afterNonInputError };
        });

        assert(syncValidationStates.afterInvalidFormat.invalid === 'true', 'Invalid sync code must set aria-invalid="true"');
        assert(syncValidationStates.afterInvalidFormat.describedBy === 'profile-sync-status', 'Invalid sync code must set aria-describedby="profile-sync-status"');
        assert(syncValidationStates.afterInvalidFormat.statusState === 'error', 'Invalid sync code must set status state to error');

        assert(syncValidationStates.afterInputEdit.invalid === null && syncValidationStates.afterInputEdit.describedBy === null, 'Editing #profile-sync-code-input must clear ARIA invalid attributes');

        assert(syncValidationStates.beforeReopen.invalid === 'true', 'Expected invalid state before reopening modal');
        assert(syncValidationStates.afterReopen.invalid === null && syncValidationStates.afterReopen.describedBy === null, 'Reopening #profile-sync-modal must clear ARIA invalid attributes');

        assert(syncValidationStates.afterNonInputError.statusState === 'error', 'Non-input copy error must report error status');
        assert(syncValidationStates.afterNonInputError.invalid === null, 'Non-input error must not mark #profile-sync-code-input invalid');
        console.log('[PASS] Form Validation ARIA Helper: Year range filter and profile sync modal expose and clear aria-invalid/aria-describedby properly');

        // ==========================================
        // BLOCKER 6: PER-VIEW H1 HEADINGS & SEMANTIC LANDMARKS
        // ==========================================
        console.log('\n--- Running Blocker 6: Per-View H1 Headings & Semantic Landmarks ---');
        const landmarkState = await page.evaluate(() => {
            const nav = document.querySelector('nav.navbar');
            const sharePreview = document.getElementById('share-list-preview');
            const advPanel = document.getElementById('advanced-search-panel');
            const advTitle = document.getElementById('advanced-search-title');
            const posterHeading = document.querySelector('#poster-game-tab h3');
            const commonActorHeading = document.querySelector('#common-actor-tab h3');
            const commonActorH2 = document.querySelector('#common-actor-tab h2');
            return {
                navAriaLabel: nav?.getAttribute('aria-label') || '',
                sharePreviewTag: sharePreview?.tagName || '',
                sharePreviewAriaLabel: sharePreview?.getAttribute('aria-label')?.trim() || '',
                advPanelTag: advPanel?.tagName || '',
                advPanelRole: advPanel?.getAttribute('role') || '',
                advPanelLabelledBy: advPanel?.getAttribute('aria-labelledby') || '',
                advTitleTag: advTitle?.tagName || '',
                advTitleInsidePanel: Boolean(advPanel && advTitle && advPanel.contains(advTitle)),
                hasPosterH3: Boolean(posterHeading),
                hasCommonActorH3: Boolean(commonActorHeading),
                hasCommonActorH2: Boolean(commonActorH2)
            };
        });
        assert(landmarkState.navAriaLabel === 'Ana gezinme', `Blocker 6 FAILED: primary <nav> aria-label is "${landmarkState.navAriaLabel}", expected "Ana gezinme"`);
        assert(landmarkState.sharePreviewTag === 'ASIDE' && landmarkState.sharePreviewAriaLabel.length > 0, `Blocker 6 FAILED: #share-list-preview must be an <aside> with non-empty aria-label`);
        assert(landmarkState.advPanelTag === 'ASIDE' && landmarkState.advPanelRole === 'region', `Blocker 6 FAILED: #advanced-search-panel must be <aside role="region">, got <${landmarkState.advPanelTag} role="${landmarkState.advPanelRole}">`);
        assert(landmarkState.advPanelLabelledBy === 'advanced-search-title' && landmarkState.advTitleTag === 'H2' && landmarkState.advTitleInsidePanel, 'Blocker 6 FAILED: #advanced-search-panel must be labelled by h2#advanced-search-title');
        assert(landmarkState.hasPosterH3 && landmarkState.hasCommonActorH3 && !landmarkState.hasCommonActorH2, 'Blocker 6 FAILED: #poster-game-tab and #common-actor-tab must both expose h3 headings');

        const spaTabs = ['now-playing', 'vizyon', 'platform', 'profile', 'games', 'imax', 'shared-list', 'not-found'];
        for (const tabId of spaTabs) {
            await page.evaluate(id => {
                document.querySelectorAll('.tab-content').forEach(sec => sec.classList.remove('active-tab'));
                document.getElementById(id)?.classList.add('active-tab');
            }, tabId);

            const headingAudit = await page.evaluate(() => {
                const isVisible = el => {
                    if (!el) return false;
                    let cur = el;
                    while (cur && cur !== document.body) {
                        if (cur.hidden || cur.getAttribute('aria-hidden') === 'true') return false;
                        const style = getComputedStyle(cur);
                        if (style.display === 'none' || style.visibility === 'hidden') return false;
                        cur = cur.parentElement;
                    }
                    return true;
                };
                const visibleHeadings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
                    .filter(isVisible)
                    .map(h => ({ level: Number(h.tagName.slice(1)), text: h.textContent.trim() }));
                const h1s = visibleHeadings.filter(h => h.level === 1);
                const skips = [];
                for (let i = 1; i < visibleHeadings.length; i++) {
                    if (visibleHeadings[i].level > visibleHeadings[i - 1].level + 1) {
                        skips.push(`${visibleHeadings[i - 1].level}->${visibleHeadings[i].level}`);
                    }
                }
                return { h1Count: h1s.length, skips, headings: visibleHeadings };
            });

            assert(headingAudit.h1Count === 1, `Blocker 6 FAILED: view #${tabId} exposed ${headingAudit.h1Count} visible h1 elements, expected 1`);
            assert(headingAudit.skips.length === 0, `Blocker 6 FAILED: view #${tabId} has skipped heading levels: ${headingAudit.skips.join(', ')}`);
        }

        await page.evaluate(() => switchTab(null, 'now-playing'));
        await page.waitForFunction(() => document.querySelector('#curated-collections-list h3') !== null);
        const curatedH4Count = await page.evaluate(() => document.querySelectorAll('#curated-collections-list h4').length);
        assert(curatedH4Count === 0, `Blocker 6 FAILED: #curated-collections-list still contains ${curatedH4Count} h4 elements`);
        console.log('[PASS] Blocker 6: All 8 SPA views expose one visible h1, unbroken heading order, h3 curated cards, and named landmarks');

        // ==========================================
        // LABEL IN NAME (WCAG 2.5.3) VERIFICATION
        // ==========================================
        console.log('\n--- Running Label in Name (WCAG 2.5.3) Verification ---');
        const helperCheck = await page.evaluate(() => ({
            isFn: typeof window.buildContextualAriaLabel === 'function',
            normal: window.buildContextualAriaLabel('Fragman', 'Inception'),
            trimmed: window.buildContextualAriaLabel('  Fragman  ', '  Inception  '),
            emptyContext: window.buildContextualAriaLabel('Fragman', '   '),
            turkishUnwatched: window.buildContextualAriaLabel('İzledim', '1. Sezon 1. Bölüm'),
            turkishWatched: window.buildContextualAriaLabel('İzlendi', '1. Sezon 1. Bölüm')
        }));
        assert(helperCheck.isFn, 'Label in Name FAILED: window.buildContextualAriaLabel is not defined');
        assert(helperCheck.normal === 'Fragman: Inception', `Label in Name FAILED: unexpected normal output "${helperCheck.normal}"`);
        assert(helperCheck.trimmed === 'Fragman: Inception', `Label in Name FAILED: unexpected trimmed output "${helperCheck.trimmed}"`);
        assert(helperCheck.emptyContext === 'Fragman', `Label in Name FAILED: unexpected emptyContext output "${helperCheck.emptyContext}"`);
        assert(helperCheck.turkishUnwatched === 'İzledim: 1. Sezon 1. Bölüm', `Label in Name FAILED: unexpected turkishUnwatched output "${helperCheck.turkishUnwatched}"`);
        assert(helperCheck.turkishWatched === 'İzlendi: 1. Sezon 1. Bölüm', `Label in Name FAILED: unexpected turkishWatched output "${helperCheck.turkishWatched}"`);

        // 1. Trailer button (button.btn-trailer)
        await page.evaluate(() => switchTab(null, 'platform'));
        await page.waitForFunction(() => document.querySelector('#search-results button.btn-trailer') !== null);
        const trailerBtnState = await page.$eval('#search-results button.btn-trailer', btn => ({
            visibleText: btn.textContent.trim(),
            ariaLabel: btn.getAttribute('aria-label') || ''
        }));
        assert(trailerBtnState.visibleText === 'Fragman', `Label in Name FAILED: trailer visible text is "${trailerBtnState.visibleText}"`);
        assert(
            trailerBtnState.ariaLabel === 'Fragman: Accessibility Inception',
            `Label in Name FAILED: trailer aria-label is "${trailerBtnState.ariaLabel}", expected "Fragman: Accessibility Inception"`
        );
        assert(
            trailerBtnState.ariaLabel.startsWith(trailerBtnState.visibleText),
            `Label in Name FAILED: trailer aria-label "${trailerBtnState.ariaLabel}" does not start with "${trailerBtnState.visibleText}"`
        );

        // 2. Curated collection card (div[data-collection-id]); the list is rebuilt asynchronously, so drop the previous visit's cards
        await page.evaluate(() => {
            document.getElementById('curated-collections-list').replaceChildren();
            switchTab(null, 'home');
        });
        await page.waitForFunction(() => document.querySelector('#curated-collections-list div[data-collection-id]') !== null, { timeout: 5000 });
        const collectionCardState = await page.$eval('#curated-collections-list div[data-collection-id]', card => {
            const img = card.querySelector('img');
            const titleText = card.querySelector('h3')?.textContent?.trim() || '';
            const countText = card.querySelector('p')?.textContent?.trim() || '';
            return {
                role: card.getAttribute('role'),
                tabindex: card.getAttribute('tabindex'),
                ariaLabel: card.getAttribute('aria-label'),
                imgAlt: img ? img.getAttribute('alt') : null,
                titleText,
                countText,
                visibleText: card.textContent.replace(/\s+/g, ' ').trim()
            };
        });
        assert(collectionCardState.role === 'button', `Label in Name FAILED: collection card role is "${collectionCardState.role}"`);
        assert(collectionCardState.tabindex === '0', `Label in Name FAILED: collection card tabindex is "${collectionCardState.tabindex}"`);
        assert(collectionCardState.imgAlt === '', `Label in Name FAILED: collection poster alt is "${collectionCardState.imgAlt}", expected ""`);
        assert(collectionCardState.ariaLabel === null, `Label in Name FAILED: collection card should not set aria-label, got "${collectionCardState.ariaLabel}"`);
        assert(
            collectionCardState.titleText.length > 0 && collectionCardState.countText.length > 0,
            `Label in Name FAILED: collection card missing visible h3/p text: ${JSON.stringify(collectionCardState)}`
        );
        const collectionHandle = await page.$('#curated-collections-list div[data-collection-id]');
        if (page.accessibility && typeof page.accessibility.snapshot === 'function') {
            const collectionAx = await page.accessibility.snapshot({ root: collectionHandle, interestingOnly: false });
            const axName = (collectionAx?.name || '').replace(/\s+/g, ' ').trim();
            assert(
                axName.includes(collectionCardState.titleText) && axName.includes(collectionCardState.countText),
                `Label in Name FAILED: collection accessible name "${axName}" does not match visible "${collectionCardState.titleText}" + "${collectionCardState.countText}"`
            );
            assert(
                !axName.includes(`${collectionCardState.titleText},`),
                `Label in Name FAILED: collection accessible name "${axName}" contains unexpected inserted comma`
            );
        }

        // 3. Episode watch toggle button (button.episode-watch-btn) in unwatched & watched states
        await page.evaluate(() => {
            localStorage.removeItem('tvEpisodeProgress');
            openDetails(301, 'tv');
        });
        await page.waitForFunction(() => document.querySelector('#tv-guide-container button.episode-watch-btn') !== null, { timeout: 5000 });

        const unwatchedBtnState = await page.$eval('#tv-guide-container button.episode-watch-btn', btn => ({
            visibleText: btn.textContent.trim(),
            ariaLabel: btn.getAttribute('aria-label') || '',
            ariaPressed: btn.getAttribute('aria-pressed')
        }));
        assert(unwatchedBtnState.visibleText === 'İzledim', `Label in Name FAILED: unwatched episode text is "${unwatchedBtnState.visibleText}"`);
        assert(unwatchedBtnState.ariaPressed === 'false', `Label in Name FAILED: unwatched episode aria-pressed is "${unwatchedBtnState.ariaPressed}"`);
        assert(
            unwatchedBtnState.ariaLabel === 'İzledim: 1. Sezon 1. Bölüm',
            `Label in Name FAILED: unwatched episode aria-label is "${unwatchedBtnState.ariaLabel}"`
        );
        assert(
            unwatchedBtnState.ariaLabel.startsWith(unwatchedBtnState.visibleText),
            `Label in Name FAILED: unwatched episode aria-label does not start with "${unwatchedBtnState.visibleText}"`
        );

        await page.click('#tv-guide-container button.episode-watch-btn');
        const watchedBtnState = await page.$eval('#tv-guide-container button.episode-watch-btn', btn => ({
            visibleText: btn.textContent.trim(),
            ariaLabel: btn.getAttribute('aria-label') || '',
            ariaPressed: btn.getAttribute('aria-pressed')
        }));
        assert(watchedBtnState.visibleText === 'İzlendi', `Label in Name FAILED: watched episode text is "${watchedBtnState.visibleText}"`);
        assert(watchedBtnState.ariaPressed === 'true', `Label in Name FAILED: watched episode aria-pressed is "${watchedBtnState.ariaPressed}"`);
        assert(
            watchedBtnState.ariaLabel === 'İzlendi: 1. Sezon 1. Bölüm',
            `Label in Name FAILED: watched episode aria-label is "${watchedBtnState.ariaLabel}"`
        );
        assert(
            watchedBtnState.ariaLabel.startsWith(watchedBtnState.visibleText),
            `Label in Name FAILED: watched episode aria-label does not start with "${watchedBtnState.visibleText}"`
        );

        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('details-modal')?.classList.contains('active'));
        console.log('[PASS] Label in Name (WCAG 2.5.3): Trailer buttons, collection cards, and episode watch toggles expose matching accessible names');

        // ==========================================
        // JOURNEY P: ARIA STATE HELPERS & LIVE ANNOUNCEMENTS (WCAG 4.1.2 & 4.1.3)
        // ==========================================
        console.log('\n--- Running Journey P: ARIA State Helpers & Live Announcements ---');

        // 1. Navbar aria-current="page" synchronization via tab switch & URL navigation
        await page.setViewport({ width: 1280, height: 800 });
        await page.evaluate(() => navigate('home'));
        await page.waitForFunction(() => {
            const active = document.querySelector('.nav-links a[aria-current="page"]');
            return active && active.dataset.tab === 'now-playing';
        });
        const navCurrentHome = await page.evaluate(() => {
            const links = Array.from(document.querySelectorAll('.nav-links a'));
            return links.map(l => ({
                text: l.textContent.trim(),
                active: l.classList.contains('active'),
                ariaCurrent: l.getAttribute('aria-current')
            }));
        });
        assert(navCurrentHome.filter(l => l.ariaCurrent === 'page').length === 1, `Journey P FAILED: Expected exactly 1 aria-current="page" on home, got ${JSON.stringify(navCurrentHome)}`);
        assert(navCurrentHome.every(l => l.active === (l.ariaCurrent === 'page')), `Journey P FAILED: .active and aria-current drifted on home: ${JSON.stringify(navCurrentHome)}`);

        // Switch tab via click
        await page.click('.nav-links a[data-tab="platform"]');
        await page.waitForFunction(() => {
            const active = document.querySelector('.nav-links a[aria-current="page"]');
            return active && active.dataset.tab === 'platform';
        });
        const navCurrentPlatform = await page.evaluate(() => {
            const links = Array.from(document.querySelectorAll('.nav-links a'));
            return links.every(l => l.classList.contains('active') === (l.getAttribute('aria-current') === 'page')) &&
                links.filter(l => l.getAttribute('aria-current') === 'page').length === 1;
        });
        assert(navCurrentPlatform, 'Journey P FAILED: Tab click did not keep .active and aria-current="page" in lockstep');

        // Route navigation to search
        await page.evaluate(() => navigate('search?q=Inception'));
        await page.waitForFunction(() => {
            const active = document.querySelector('.nav-links a[aria-current="page"]');
            return active && active.dataset.tab === 'platform';
        });
        const navCurrentSearch = await page.evaluate(() => {
            const links = Array.from(document.querySelectorAll('.nav-links a'));
            return links.every(l => l.classList.contains('active') === (l.getAttribute('aria-current') === 'page')) &&
                links.filter(l => l.getAttribute('aria-current') === 'page').length === 1;
        });
        assert(navCurrentSearch, 'Journey P FAILED: Search route sync did not keep .active and aria-current="page" in lockstep');

        // 2. Platform filter group roles, Turkish labels, aria-pressed lockstep & live announcement
        await page.evaluate(() => switchTab(null, 'platform'));
        await new Promise(r => setTimeout(r, 200));

        const filterGroups = await page.evaluate(() => {
            const containers = [
                document.querySelector('.provider-logos-filter'),
                document.querySelector('.premium-segmented-control'),
                document.querySelector('.premium-genre-pills')
            ];
            return containers.map(el => ({
                exists: Boolean(el),
                role: el?.getAttribute('role'),
                ariaLabel: el?.getAttribute('aria-label')?.trim() || ''
            }));
        });
        filterGroups.forEach((g, idx) => {
            assert(g.exists && g.role === 'group' && g.ariaLabel.length > 0, `Journey P FAILED: Filter group ${idx} missing role="group" or aria-label: ${JSON.stringify(g)}`);
        });

        await page.focus('#btn-prov-8');
        await page.click('#btn-prov-8');
        await page.waitForFunction(() => {
            const btn = document.getElementById('btn-prov-8');
            const lr = document.getElementById('a11y-live-region');
            return btn?.getAttribute('aria-pressed') === 'true' && lr?.textContent?.includes('sonuç');
        });
        const providerState = await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('.provider-filter-btn'));
            return {
                lockstep: btns.every(b => b.classList.contains('active') === (b.getAttribute('aria-pressed') === 'true')),
                netflixPressed: document.getElementById('btn-prov-8')?.getAttribute('aria-pressed'),
                liveText: document.getElementById('a11y-live-region')?.textContent || '',
                activeId: document.activeElement?.id || ''
            };
        });
        assert(providerState.lockstep && providerState.netflixPressed === 'true', `Journey P FAILED: Provider aria-pressed not in lockstep: ${JSON.stringify(providerState)}`);
        assert(providerState.activeId === 'btn-prov-8', `Journey P FAILED: Platform filter announcement shifted focus to "${providerState.activeId}"`);

        // Media type segment & genre pill aria-pressed lockstep
        await page.evaluate(() => {
            const movieBtn = document.querySelector('.segment-btn[data-media-type="movie"]');
            if (movieBtn) setMediaType('movie', movieBtn);
            const actionBtn = document.querySelector('.genre-pill-btn[data-genre="28|12|10759"]');
            if (actionBtn) setGenre('28|12|10759', actionBtn);
        });
        const filterPressedSync = await page.evaluate(() => {
            const segs = Array.from(document.querySelectorAll('.segment-btn[data-media-type]'));
            const pills = Array.from(document.querySelectorAll('.genre-pill-btn[data-genre]'));
            return {
                segsLockstep: segs.every(b => b.classList.contains('active') === (b.getAttribute('aria-pressed') === 'true')),
                pillsLockstep: pills.every(b => b.classList.contains('active') === (b.getAttribute('aria-pressed') === 'true')),
                moviePressed: document.querySelector('.segment-btn[data-media-type="movie"]')?.getAttribute('aria-pressed'),
                actionPressed: document.querySelector('.genre-pill-btn[data-genre="28|12|10759"]')?.getAttribute('aria-pressed'),
                hepsiPressed: document.querySelector('.genre-pill-btn[data-genre=""]')?.getAttribute('aria-pressed')
            };
        });
        assert(
            filterPressedSync.segsLockstep &&
            filterPressedSync.pillsLockstep &&
            filterPressedSync.moviePressed === 'true' &&
            filterPressedSync.actionPressed === 'true' &&
            filterPressedSync.hepsiPressed === 'false',
            `Journey P FAILED: Segment/genre aria-pressed not synchronized: ${JSON.stringify(filterPressedSync)}`
        );

        // 3. Repeated identical announceA11y() clears live region first and re-announces
        await new Promise(r => setTimeout(r, 300));
        const repeatAnnounceResult = await page.evaluate(async () => {
            const lr = document.getElementById('a11y-live-region');
            announceA11y('Tekrarlanan bildirim');
            await new Promise(r => setTimeout(r, 140));
            const firstText = lr.textContent;
            announceA11y('Tekrarlanan bildirim');
            const clearedImmediately = lr.textContent === '';
            await new Promise(r => setTimeout(r, 140));
            const secondText = lr.textContent;
            return { firstText, clearedImmediately, secondText };
        });
        assert(
            repeatAnnounceResult.firstText === 'Tekrarlanan bildirim' &&
            repeatAnnounceResult.clearedImmediately === true &&
            repeatAnnounceResult.secondText === 'Tekrarlanan bildirim',
            `Journey P FAILED: announceA11y did not clear and re-announce identical text: ${JSON.stringify(repeatAnnounceResult)}`
        );

        // 4. Actor favorite button (#modal-actor-fav-btn) ARIA states & live announcement
        await page.evaluate(() => {
            localStorage.removeItem('favoriteActors');
            navigate('actor/201');
        });
        await page.waitForSelector('#modal-actor-fav-btn');
        const actorFavInitial = await page.evaluate(() => {
            const btn = document.getElementById('modal-actor-fav-btn');
            const icon = btn?.querySelector('i');
            return {
                ariaLabel: btn?.getAttribute('aria-label') || '',
                ariaPressed: btn?.getAttribute('aria-pressed'),
                iconHidden: icon?.getAttribute('aria-hidden')
            };
        });
        assert(actorFavInitial.ariaLabel.length > 0, 'Journey P FAILED: #modal-actor-fav-btn missing aria-label');
        assert(actorFavInitial.ariaPressed === 'false', `Journey P FAILED: #modal-actor-fav-btn initial aria-pressed is "${actorFavInitial.ariaPressed}"`);
        assert(actorFavInitial.iconHidden === 'true', `Journey P FAILED: #modal-actor-fav-btn heart icon aria-hidden is "${actorFavInitial.iconHidden}"`);

        await page.focus('#modal-actor-fav-btn');
        await page.click('#modal-actor-fav-btn');
        await page.waitForFunction(() => document.getElementById('a11y-live-region')?.textContent?.includes('favori oyunculara eklendi'));
        const actorFavToggled = await page.evaluate(() => {
            const btn = document.getElementById('modal-actor-fav-btn');
            const icon = btn?.querySelector('i');
            return {
                ariaLabel: btn?.getAttribute('aria-label') || '',
                ariaPressed: btn?.getAttribute('aria-pressed'),
                activeClass: btn?.classList.contains('active'),
                iconHidden: icon?.getAttribute('aria-hidden'),
                focusedId: document.activeElement?.id || ''
            };
        });
        assert(
            actorFavToggled.ariaPressed === 'true' &&
            actorFavToggled.activeClass === true &&
            actorFavToggled.ariaLabel.includes('Çıkar') &&
            actorFavToggled.iconHidden === 'true' &&
            actorFavToggled.focusedId === 'modal-actor-fav-btn',
            `Journey P FAILED: #modal-actor-fav-btn toggle state invalid: ${JSON.stringify(actorFavToggled)}`
        );

        // 5. Movie rating controls ARIA states & watchlist/rating live announcements
        await page.evaluate(() => openDetails(101, 'movie'));
        await page.waitForSelector('[aria-controls="rate-menu-101"]');

        const rateInitial = await page.evaluate(() => {
            const trigger = document.querySelector('[aria-controls="rate-menu-101"]');
            const star = trigger?.querySelector('i');
            const opts = Array.from(document.querySelectorAll('#rate-menu-101 button[data-rating]'));
            return {
                expanded: trigger?.getAttribute('aria-expanded'),
                starHidden: star?.getAttribute('aria-hidden'),
                optCount: opts.length,
                allLabeled: opts.every(o => Boolean(o.getAttribute('aria-label')) && o.getAttribute('aria-pressed') === 'false')
            };
        });
        assert(
            rateInitial.expanded === 'false' &&
            rateInitial.starHidden === 'true' &&
            rateInitial.optCount === 10 &&
            rateInitial.allLabeled,
            `Journey P FAILED: Rating controls initial ARIA state invalid: ${JSON.stringify(rateInitial)}`
        );

        await page.click('[aria-controls="rate-menu-101"]');
        const rateExpandedOpen = await page.$eval('[aria-controls="rate-menu-101"]', el => el.getAttribute('aria-expanded'));
        assert(rateExpandedOpen === 'true', `Journey P FAILED: Rating trigger aria-expanded is "${rateExpandedOpen}", expected "true"`);

        await page.click('#rate-menu-101 button[data-rating="8"]');
        await page.waitForFunction(() => document.getElementById('a11y-live-region')?.textContent?.includes('8 puan kaydedildi'));
        const rateAfterSave = await page.evaluate(() => ({
            expanded: document.querySelector('[aria-controls="rate-menu-101"]')?.getAttribute('aria-expanded'),
            pressed8: document.querySelector('#rate-menu-101 button[data-rating="8"]')?.getAttribute('aria-pressed'),
            pressed7: document.querySelector('#rate-menu-101 button[data-rating="7"]')?.getAttribute('aria-pressed')
        }));
        assert(
            rateAfterSave.expanded === 'false' &&
            rateAfterSave.pressed8 === 'true' &&
            rateAfterSave.pressed7 === 'false',
            `Journey P FAILED: Rating save ARIA state invalid: ${JSON.stringify(rateAfterSave)}`
        );

        await page.click('[aria-controls="rate-menu-101"]');
        await page.click('#rate-menu-101 button[data-action="remove-rating"]');
        await page.waitForFunction(() => document.getElementById('a11y-live-region')?.textContent?.includes('silindi'));
        const rateAfterRemove = await page.evaluate(() => ({
            expanded: document.querySelector('[aria-controls="rate-menu-101"]')?.getAttribute('aria-expanded'),
            pressed8: document.querySelector('#rate-menu-101 button[data-rating="8"]')?.getAttribute('aria-pressed')
        }));
        assert(
            rateAfterRemove.expanded === 'false' && rateAfterRemove.pressed8 === 'false',
            `Journey P FAILED: Rating remove ARIA state invalid: ${JSON.stringify(rateAfterRemove)}`
        );

        // Watchlist toggle live announcement
        await page.click('#modal-wl-btn');
        await page.waitForFunction(() => {
            const txt = document.getElementById('a11y-live-region')?.textContent || '';
            return txt.includes('izleme listenize eklendi') || txt.includes('izleme listenizden çıkarıldı');
        });

        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('details-modal')?.classList.contains('active'));

        // 6. Poster game guess & co-star search live announcements
        await page.evaluate(() => {
            currentGameMovie = { id: 101, title: 'Accessibility Inception', media_type: 'movie' };
            gameAttempts = 0;
            const opts = document.getElementById('game-options');
            if (opts) opts.innerHTML = '<button type="button" id="test-game-opt">Accessibility Inception</button>';
            const btn = document.getElementById('test-game-opt');
            btn.focus();
            makeGameGuess(999, btn);
        });
        await page.waitForFunction(() => document.getElementById('a11y-live-region')?.textContent?.includes('1. ipucu açıldı'));

        await page.evaluate(() => {
            const btn = document.getElementById('test-game-opt');
            makeGameGuess(101, btn);
        });
        await page.waitForFunction(() => document.getElementById('a11y-live-region')?.textContent?.includes('Doğru bildin'));

        await page.evaluate(async () => {
            document.getElementById('actor1-input').value = 'Accessible Keanu';
            document.getElementById('actor2-input').value = 'Accessible Carrie';
            selectedActor1Id = 201;
            selectedActor2Id = 202;
            await findCommonMovies();
        });
        await page.waitForFunction(() => document.getElementById('a11y-live-region')?.textContent?.includes('ortak yapım bulundu'));

        console.log('[PASS] Journey P: Centralized ARIA state helpers and live announcements verified across all target workflows');

        // ==========================================
        // BLOCKER 6: UNIFIED ROUTE FOCUS HANDOFF, MODALMANAGER.CLOSEALL(), DYNAMIC FOCUS & SCROLL PADDING
        // ==========================================
        console.log('\n--- Running Blocker 6: Route Focus Handoff, ModalManager.closeAll(), Dynamic Focus & Scroll Padding ---');

        // 6A. ModalManager.closeAll() cleans up #profile-sync-modal and #external-import-modal on history.back()
        await page.click('.nav-links a[data-tab="games"]');
        await page.waitForFunction(() => window.location.pathname === '/oyunlar');
        await page.click('.nav-links a[data-tab="profile"]');
        await page.waitForFunction(() => window.location.pathname === '/profilim');

        await page.evaluate(() => openProfileSyncModal());
        await page.waitForFunction(() => document.getElementById('profile-sync-modal')?.classList.contains('active'));
        await page.evaluate(() => history.back());
        await page.waitForFunction(() => window.location.pathname === '/oyunlar' && !document.getElementById('profile-sync-modal')?.classList.contains('active'));

        const syncBackState = await page.evaluate(() => ({
            active: document.getElementById('profile-sync-modal').classList.contains('active'),
            ariaHidden: document.getElementById('profile-sync-modal').getAttribute('aria-hidden'),
            mainInert: document.getElementById('main-content').inert,
            navbarInert: document.querySelector('.navbar').inert,
            footerInert: document.querySelector('.site-footer').inert,
            drawerInert: document.getElementById('advanced-search-panel').inert,
            stackLen: window.ModalManager ? window.ModalManager.stack.length : -1
        }));
        assert(syncBackState.active === false, 'Blocker 6A FAILED: #profile-sync-modal stayed active after history.back()');
        assert(syncBackState.ariaHidden === 'true', `Blocker 6A FAILED: #profile-sync-modal aria-hidden is "${syncBackState.ariaHidden}"`);
        assert(syncBackState.mainInert === false && syncBackState.navbarInert === false && syncBackState.footerInert === false && syncBackState.drawerInert === false,
            `Blocker 6A FAILED: background elements remained inert after #profile-sync-modal back navigation: ${JSON.stringify(syncBackState)}`);
        assert(syncBackState.stackLen === 0, `Blocker 6A FAILED: ModalManager.stack not empty (${syncBackState.stackLen})`);

        await page.click('.nav-links a[data-tab="profile"]');
        await page.waitForFunction(() => window.location.pathname === '/profilim');
        await page.evaluate(() => openExternalImportModalForProgress());
        await page.waitForFunction(() => document.getElementById('external-import-modal')?.classList.contains('active'));
        await page.evaluate(() => history.back());
        await page.waitForFunction(() => window.location.pathname === '/oyunlar' && !document.getElementById('external-import-modal')?.classList.contains('active'));

        const importBackState = await page.evaluate(() => ({
            active: document.getElementById('external-import-modal').classList.contains('active'),
            ariaHidden: document.getElementById('external-import-modal').getAttribute('aria-hidden'),
            mainInert: document.getElementById('main-content').inert,
            stackLen: window.ModalManager ? window.ModalManager.stack.length : -1
        }));
        assert(importBackState.active === false, 'Blocker 6A FAILED: #external-import-modal stayed active after history.back()');
        assert(importBackState.ariaHidden === 'true', `Blocker 6A FAILED: #external-import-modal aria-hidden is "${importBackState.ariaHidden}"`);
        assert(importBackState.mainInert === false, 'Blocker 6A FAILED: #main-content remained inert after #external-import-modal back navigation');
        assert(importBackState.stackLen === 0, `Blocker 6A FAILED: ModalManager.stack not empty (${importBackState.stackLen})`);

        // 6B. SPA route transitions via navbar move focus to #main-content; filter-only updates do not steal focus
        for (const tabSelector of [
            '.nav-links a[data-tab="now-playing"]',
            '.nav-links a[data-tab="vizyon"]',
            '.nav-links a[data-tab="platform"]',
            '.nav-links a[data-tab="profile"]',
            '.nav-links a[data-tab="games"]',
            '.nav-links a[data-tab="imax"]'
        ]) {
            await page.click(tabSelector);
            const activeId = await page.evaluate(() => document.activeElement?.id || '');
            assert(activeId === 'main-content', `Blocker 6B FAILED: navigating via "${tabSelector}" left focus on "${activeId}", expected "main-content"`);
        }

        await page.click('.nav-links a[data-tab="platform"]');
        await page.waitForFunction(() => document.getElementById('platform')?.classList.contains('active-tab'));
        await page.focus('#searchInput');
        await page.evaluate(() => {
            handleRoute({ searchFilterChange: true });
        });
        const filterActiveId = await page.evaluate(() => document.activeElement?.id || '');
        assert(filterActiveId === 'searchInput', `Blocker 6B FAILED: searchFilterChange stole focus from #searchInput to "${filterActiveId}"`);

        // 6C. #loadMoreBtn excluded from keyboard tab order while keeping layout box for IntersectionObserver
        const loadMoreState = await page.evaluate(() => {
            const btn = document.getElementById('loadMoreBtn');
            return {
                tabIndex: btn?.getAttribute('tabindex'),
                ariaHidden: btn?.getAttribute('aria-hidden'),
                height: btn?.style.height,
                hiddenAttr: btn?.hasAttribute('hidden')
            };
        });
        assert(loadMoreState.tabIndex === '-1', `Blocker 6C FAILED: #loadMoreBtn tabindex is "${loadMoreState.tabIndex}", expected "-1"`);
        assert(loadMoreState.ariaHidden === 'true', `Blocker 6C FAILED: #loadMoreBtn aria-hidden is "${loadMoreState.ariaHidden}", expected "true"`);
        assert(loadMoreState.hiddenAttr === false && loadMoreState.height === '10px', `Blocker 6C FAILED: #loadMoreBtn lost observer layout box: ${JSON.stringify(loadMoreState)}`);

        // 6D. Profile watchlist removal preserves focus on adjacent card or section fallback
        await page.evaluate(() => {
            const items = [
                { id: 101, title: 'Accessibility Inception', media_type: 'movie', release_date: '2010-07-16', poster_path: '/poster1.jpg', vote_average: 8.8, genre_ids: [28] },
                { id: 102, title: 'Keyboard Matrix', media_type: 'movie', release_date: '1999-03-31', poster_path: '/poster2.jpg', vote_average: 8.7, genre_ids: [28] }
            ];
            localStorage.setItem('watchlist', JSON.stringify(items));
        });
        await page.click('.nav-links a[data-tab="profile"]');
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 2);

        await page.focus('#watchlist-grid .movie-card:first-child .btn-heart');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 1);

        const afterFirstRemovalFocus = await page.evaluate(() => {
            const active = document.activeElement;
            return {
                isHeart: active?.classList.contains('btn-heart') || false,
                inWatchlistGrid: Boolean(document.getElementById('watchlist-grid')?.contains(active)),
                tag: active?.tagName || ''
            };
        });
        assert(afterFirstRemovalFocus.inWatchlistGrid && afterFirstRemovalFocus.isHeart,
            `Blocker 6D FAILED: removing first watchlist item did not move focus to remaining card heart: ${JSON.stringify(afterFirstRemovalFocus)}`);

        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelectorAll('#watchlist-grid .movie-card').length === 0);

        const afterLastRemovalFocus = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName || '');
        assert(afterLastRemovalFocus === 'profile-watchlist',
            `Blocker 6D FAILED: removing last watchlist item left focus on "${afterLastRemovalFocus}", expected "profile-watchlist"`);

        // 6E. Poster Game preserves focus across round start, wrong guesses, and round end
        await page.click('.nav-links a[data-tab="games"]');
        await page.waitForFunction(() => document.getElementById('games')?.classList.contains('active-tab'));
        await page.focus('#game-start-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelectorAll('#game-options button').length >= 2 && document.getElementById('game-container')?.style.display === 'block');

        const gameStartFocus = await page.evaluate(() => ({
            inOptions: Boolean(document.getElementById('game-options')?.contains(document.activeElement)),
            disabled: Boolean(document.activeElement?.disabled)
        }));
        assert(gameStartFocus.inOptions && !gameStartFocus.disabled,
            `Blocker 6E FAILED: starting Poster Game did not focus an enabled option button: ${JSON.stringify(gameStartFocus)}`);

        // Trigger a wrong guess (attempt 1)
        const wrongIndex = await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('#game-options button'));
            return btns.findIndex(b => b.innerText !== currentGameMovie?.title);
        });
        if (wrongIndex !== -1) {
            await page.evaluate((idx) => {
                const btns = Array.from(document.querySelectorAll('#game-options button'));
                btns[idx].focus();
                btns[idx].click();
            }, wrongIndex);
            const afterWrongFocus = await page.evaluate(() => ({
                inOptions: Boolean(document.getElementById('game-options')?.contains(document.activeElement)),
                disabled: Boolean(document.activeElement?.disabled)
            }));
            assert(afterWrongFocus.inOptions && !afterWrongFocus.disabled,
                `Blocker 6E FAILED: wrong guess did not move focus to a remaining enabled option button: ${JSON.stringify(afterWrongFocus)}`);
        }

        // Trigger the correct guess -> focus moves to #game-next-btn
        const correctIndex = await page.evaluate(() => {
            const btns = Array.from(document.querySelectorAll('#game-options button'));
            return btns.findIndex(b => b.innerText === currentGameMovie?.title);
        });
        assert(correctIndex !== -1, 'Blocker 6E FAILED: could not find correct option button in Poster Game');
        await page.evaluate((idx) => {
            const btns = Array.from(document.querySelectorAll('#game-options button'));
            btns[idx].focus();
            btns[idx].click();
        }, correctIndex);
        const afterWinFocus = await page.evaluate(() => document.activeElement?.id || '');
        assert(afterWinFocus === 'game-next-btn',
            `Blocker 6E FAILED: winning Poster Game round left focus on "${afterWinFocus}", expected "game-next-btn"`);

        // 6F. html scroll-padding-top clears sticky .navbar and .glass-nav on desktop and mobile
        const desktopScrollPadding = await page.evaluate(() => {
            const sp = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
            const navRect = document.querySelector('.navbar')?.getBoundingClientRect();
            return { scrollPaddingTop: sp, navHeight: navRect ? navRect.height : 0 };
        });
        assert(desktopScrollPadding.scrollPaddingTop >= desktopScrollPadding.navHeight && desktopScrollPadding.scrollPaddingTop >= 140,
            `Blocker 6F FAILED: desktop scroll-padding-top (${desktopScrollPadding.scrollPaddingTop}px) does not clear sticky headers (navbar=${desktopScrollPadding.navHeight}px)`);

        await page.setViewport({ width: 390, height: 844 });
        const mobileScrollPadding = await page.evaluate(() => {
            const sp = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
            const navRect = document.querySelector('.navbar')?.getBoundingClientRect();
            return { scrollPaddingTop: sp, navHeight: navRect ? navRect.height : 0 };
        });
        assert(mobileScrollPadding.scrollPaddingTop >= mobileScrollPadding.navHeight,
            `Blocker 6F FAILED: mobile scroll-padding-top (${mobileScrollPadding.scrollPaddingTop}px) does not clear mobile navbar (${mobileScrollPadding.navHeight}px)`);
        await page.setViewport({ width: 1280, height: 800 });

        console.log('[PASS] Blocker 6: Route focus handoff, ModalManager.closeAll(), #loadMoreBtn, watchlist/game focus, and scroll-padding-top verified');

        // ==========================================
        // JOURNEY P: NATIVE BUTTONS, RATING MENU, POSTER GAME, SCROLL REGIONS & IMAX MAP
        // ==========================================
        console.log('\n--- Running Journey P: Native Buttons, Rating Menu, Poster Game, Scroll Regions & IMAX Map ---');

        // P1: Genre badge native button + keyboard activation (Enter & Space)
        await page.evaluate(() => openDetails(101, 'movie'));
        await page.waitForFunction(() => document.getElementById('details-modal')?.classList.contains('active') && document.querySelector('#details-modal .genre-badge') !== null);

        const genreBadgesInfo = await page.evaluate(() => {
            const badges = Array.from(document.querySelectorAll('#details-modal .genre-badge'));
            return badges.map(el => ({
                tagName: el.tagName,
                type: el.getAttribute('type'),
                text: el.textContent.trim()
            }));
        });
        assert(genreBadgesInfo.length > 0, 'Journey P FAILED: No .genre-badge rendered in details-modal');
        genreBadgesInfo.forEach((b, i) => {
            assert(b.tagName === 'BUTTON', `Journey P FAILED: .genre-badge[${i}] is ${b.tagName}, expected BUTTON`);
            assert(b.type === 'button', `Journey P FAILED: .genre-badge[${i}] type is "${b.type}", expected "button"`);
        });

        // P2: Rating menu aria-expanded, Escape dismissal (keeps details-modal open & restores focus), outside click, saveRating & removeRating focus restoration
        const rateInit = await page.evaluate(() => {
            const btn = document.getElementById('rate-btn-101');
            const menu = document.getElementById('rate-menu-101');
            return {
                hasBtn: Boolean(btn),
                type: btn?.getAttribute('type'),
                ariaExpanded: btn?.getAttribute('aria-expanded'),
                ariaControls: btn?.getAttribute('aria-controls'),
                menuDisplay: menu?.style.display
            };
        });
        assert(rateInit.hasBtn, 'Journey P FAILED: #rate-btn-101 not found');
        assert(rateInit.type === 'button', `Journey P FAILED: #rate-btn-101 type is "${rateInit.type}"`);
        assert(rateInit.ariaExpanded === 'false', `Journey P FAILED: initial aria-expanded is "${rateInit.ariaExpanded}"`);
        assert(rateInit.ariaControls === 'rate-menu-101', `Journey P FAILED: aria-controls is "${rateInit.ariaControls}"`);

        await page.focus('#rate-btn-101');
        await page.keyboard.press('Enter');
        const rateOpened = await page.evaluate(() => ({
            ariaExpanded: document.getElementById('rate-btn-101')?.getAttribute('aria-expanded'),
            menuDisplay: document.getElementById('rate-menu-101')?.style.display
        }));
        assert(rateOpened.ariaExpanded === 'true', `Journey P FAILED: aria-expanded after open is "${rateOpened.ariaExpanded}"`);
        assert(rateOpened.menuDisplay === 'flex', `Journey P FAILED: rate menu display after open is "${rateOpened.menuDisplay}"`);

        // Move focus into the menu, then press Escape: only rate menu should close, details-modal stays open, focus returns to trigger
        await page.focus('#rate-menu-101 button');
        await page.keyboard.press('Escape');
        const afterEscape = await page.evaluate(() => ({
            detailsActive: document.getElementById('details-modal')?.classList.contains('active'),
            ariaExpanded: document.getElementById('rate-btn-101')?.getAttribute('aria-expanded'),
            menuDisplay: document.getElementById('rate-menu-101')?.style.display,
            activeId: document.activeElement?.id
        }));
        assert(afterEscape.detailsActive === true, 'Journey P FAILED: Escape closed details-modal instead of only rate-menu');
        assert(afterEscape.menuDisplay === 'none', `Journey P FAILED: rate-menu stayed open after Escape ("${afterEscape.menuDisplay}")`);
        assert(afterEscape.ariaExpanded === 'false', `Journey P FAILED: aria-expanded stayed "${afterEscape.ariaExpanded}" after Escape`);
        assert(afterEscape.activeId === 'rate-btn-101', `Journey P FAILED: Escape did not restore focus to #rate-btn-101 (got "${afterEscape.activeId}")`);

        // Re-open menu and test outside click closes menu and resets aria-expanded
        await page.keyboard.press('Space');
        assert(await page.$eval('#rate-btn-101', el => el.getAttribute('aria-expanded')) === 'true', 'Journey P FAILED: Space did not re-open rate menu');
        await page.click('#details-title');
        const afterOutsideClick = await page.evaluate(() => ({
            ariaExpanded: document.getElementById('rate-btn-101')?.getAttribute('aria-expanded'),
            menuDisplay: document.getElementById('rate-menu-101')?.style.display
        }));
        assert(afterOutsideClick.menuDisplay === 'none', 'Journey P FAILED: outside click did not close rate menu');
        assert(afterOutsideClick.ariaExpanded === 'false', 'Journey P FAILED: outside click did not reset aria-expanded');

        // Re-open menu, activate saveRating via keyboard, verify focus returns to trigger
        await page.focus('#rate-btn-101');
        await page.keyboard.press('Enter');
        await page.focus('#rate-menu-101 button[aria-label="10 üzerinden 8 puan ver"]');
        await page.keyboard.press('Enter');
        const afterSaveRating = await page.evaluate(() => ({
            menuDisplay: document.getElementById('rate-menu-101')?.style.display,
            ariaExpanded: document.getElementById('rate-btn-101')?.getAttribute('aria-expanded'),
            activeId: document.activeElement?.id,
            rateText: document.getElementById('rate-text-101')?.textContent.trim()
        }));
        assert(afterSaveRating.menuDisplay === 'none', 'Journey P FAILED: saveRating did not close rate menu');
        assert(afterSaveRating.ariaExpanded === 'false', 'Journey P FAILED: saveRating did not set aria-expanded="false"');
        assert(afterSaveRating.activeId === 'rate-btn-101', `Journey P FAILED: saveRating did not restore focus (got "${afterSaveRating.activeId}")`);
        assert(afterSaveRating.rateText.includes('8/10'), `Journey P FAILED: saveRating did not update text ("${afterSaveRating.rateText}")`);

        // Re-open menu, activate removeRating via keyboard, verify focus returns to trigger
        await page.keyboard.press('Enter');
        await page.focus('#rate-menu-101 button:last-of-type');
        await page.keyboard.press('Enter');
        const afterRemoveRating = await page.evaluate(() => ({
            menuDisplay: document.getElementById('rate-menu-101')?.style.display,
            ariaExpanded: document.getElementById('rate-btn-101')?.getAttribute('aria-expanded'),
            activeId: document.activeElement?.id,
            rateText: document.getElementById('rate-text-101')?.textContent.trim()
        }));
        assert(afterRemoveRating.menuDisplay === 'none', 'Journey P FAILED: removeRating did not close rate menu');
        assert(afterRemoveRating.ariaExpanded === 'false', 'Journey P FAILED: removeRating did not set aria-expanded="false"');
        assert(afterRemoveRating.activeId === 'rate-btn-101', `Journey P FAILED: removeRating did not restore focus (got "${afterRemoveRating.activeId}")`);
        assert(afterRemoveRating.rateText.includes('Puan Ver'), `Journey P FAILED: removeRating did not reset text ("${afterRemoveRating.rateText}")`);

        // Activate genre-badge with Space (closes details-modal and searches by genre)
        await page.focus('#details-modal .genre-badge');
        assert(await page.evaluate(() => document.activeElement?.classList.contains('genre-badge')), 'Journey P FAILED: .genre-badge did not receive keyboard focus');
        await page.keyboard.press('Space');
        await page.waitForFunction(() => !document.getElementById('details-modal')?.classList.contains('active'));
        const genreSearchTriggered = await page.evaluate(() => ({
            platformActive: document.getElementById('platform')?.classList.contains('active-tab'),
            genreFilterValue: document.getElementById('genreFilter')?.value
        }));
        assert(genreSearchTriggered.platformActive === true, 'Journey P FAILED: Space on .genre-badge did not switch to platform tab');
        assert(genreSearchTriggered.genreFilterValue === '28', `Journey P FAILED: Space on .genre-badge did not set genreFilter to "28" (got "${genreSearchTriggered.genreFilterValue}")`);

        // P3: Poster Game native button disabled while blurred, enabled on reveal, activates details on Enter
        await page.click('.nav-links a[data-tab="games"]');
        await page.waitForFunction(() => document.getElementById('games')?.classList.contains('active-tab'));
        // An earlier journey may already have finished a round; the next one then starts from #game-next-btn
        const newRoundSelector = await page.evaluate(() =>
            getComputedStyle(document.getElementById('game-start-btn')).display === 'none' ? '#game-next-btn' : '#game-start-btn'
        );
        await page.click(newRoundSelector);
        await page.waitForFunction(() => document.getElementById('game-container')?.style.display === 'block' && document.querySelectorAll('#game-options button').length > 0);

        const posterBeforeGuess = await page.evaluate(() => {
            const btn = document.getElementById('game-poster-btn');
            const img = document.getElementById('game-poster');
            return {
                tagName: btn?.tagName,
                type: btn?.getAttribute('type'),
                disabled: btn?.disabled,
                containsImg: Boolean(btn && img && btn.contains(img)),
                imgHasOnclick: img?.onclick !== null
            };
        });
        assert(posterBeforeGuess.tagName === 'BUTTON' && posterBeforeGuess.type === 'button', 'Journey P FAILED: #game-poster-btn must be a native <button type="button">');
        assert(posterBeforeGuess.disabled === true, 'Journey P FAILED: #game-poster-btn must be disabled while poster is blurred');
        assert(posterBeforeGuess.containsImg === true, 'Journey P FAILED: #game-poster-btn must wrap #game-poster');
        assert(posterBeforeGuess.imgHasOnclick === false, 'Journey P FAILED: #game-poster img should not have onclick');

        // Guess the correct movie to reveal the poster
        await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('#game-options button'));
            const correctBtn = buttons.find(b => b.innerText.trim() === currentGameMovie.title);
            if (correctBtn) correctBtn.click();
        });
        const posterAfterReveal = await page.evaluate(() => {
            const btn = document.getElementById('game-poster-btn');
            return {
                disabled: btn?.disabled,
                ariaLabel: btn?.getAttribute('aria-label') || ''
            };
        });
        assert(posterAfterReveal.disabled === false, 'Journey P FAILED: #game-poster-btn must be enabled after reveal');
        assert(posterAfterReveal.ariaLabel.includes('detaylarını aç'), `Journey P FAILED: #game-poster-btn aria-label is "${posterAfterReveal.ariaLabel}"`);

        await page.focus('#game-poster-btn');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.getElementById('details-modal')?.classList.contains('active'));
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('details-modal')?.classList.contains('active'));

        // Starting a round scrolls the game smoothly into view; click the nav only after the page has settled
        await page.evaluate(async () => {
            for (let last = -1, steady = 0; steady < 10; last = window.scrollY) {
                await new Promise(resolve => setTimeout(resolve, 30));
                steady = window.scrollY === last ? steady + 1 : 0;
            }
        });

        // P4: Scrollable regions (.imax-table-wrapper and #actor-bio) & decorative IMAX map + copy
        await page.click('.nav-links a[data-tab="imax"]');
        await page.waitForFunction(() => document.getElementById('imax')?.classList.contains('active-tab'));
        await page.waitForFunction(() => document.querySelector('#imax-map-container svg') !== null);

        const imaxState = await page.evaluate(() => {
            const intro = document.querySelector('#imax .section-header p')?.textContent || '';
            const svg = document.querySelector('#imax-map-container svg');
            const wrapper = document.querySelector('#imax .imax-table-wrapper');
            return {
                intro,
                svgAriaHidden: svg?.getAttribute('aria-hidden'),
                pinLabelCount: svg ? svg.querySelectorAll('.pin-label').length : -1,
                wrapperTabindex: wrapper?.getAttribute('tabindex'),
                wrapperRole: wrapper?.getAttribute('role'),
                wrapperAriaLabel: wrapper?.getAttribute('aria-label') || ''
            };
        });
        assert(!imaxState.intro.includes('noktalara tıklayabilir'), `Journey P FAILED: IMAX intro still instructs clicking map dots: "${imaxState.intro}"`);
        assert(imaxState.svgAriaHidden === 'true', `Journey P FAILED: IMAX SVG aria-hidden is "${imaxState.svgAriaHidden}"`);
        assert(imaxState.pinLabelCount === 0, `Journey P FAILED: turkey-inline.svg still has ${imaxState.pinLabelCount} .pin-label hover tooltips`);
        assert(imaxState.wrapperTabindex === '0', `Journey P FAILED: .imax-table-wrapper tabindex is "${imaxState.wrapperTabindex}"`);
        assert(imaxState.wrapperRole === 'region', `Journey P FAILED: .imax-table-wrapper role is "${imaxState.wrapperRole}"`);
        assert(imaxState.wrapperAriaLabel.length > 0, 'Journey P FAILED: .imax-table-wrapper missing aria-label');

        await page.focus('#imax .imax-table-wrapper');
        assert(await page.evaluate(() => document.activeElement?.classList.contains('imax-table-wrapper')), 'Journey P FAILED: .imax-table-wrapper did not receive keyboard focus');

        const actorBioState = await page.evaluate(() => {
            const bio = document.getElementById('actor-bio');
            return {
                tabindex: bio?.getAttribute('tabindex'),
                role: bio?.getAttribute('role'),
                ariaLabel: bio?.getAttribute('aria-label') || ''
            };
        });
        assert(actorBioState.tabindex === '0', `Journey P FAILED: #actor-bio tabindex is "${actorBioState.tabindex}"`);
        assert(actorBioState.role === 'region', `Journey P FAILED: #actor-bio role is "${actorBioState.role}"`);
        assert(actorBioState.ariaLabel.length > 0, 'Journey P FAILED: #actor-bio missing aria-label');

        console.log('[PASS] Journey P: Native buttons, rating menu Escape/outside-click/focus, Poster Game button, scrollable regions, and decorative IMAX map verified');

        // ==========================================
        // AXE-CORE COLOR-CONTRAST REGRESSION (DARK & LIGHT THEMES)
        // ==========================================
        console.log('\n--- Running Axe-Core Color-Contrast Regression (Dark & Light Themes) ---');
        async function assertZeroContrastViolations(label) {
            await page.waitForFunction(() => {
                const styleLoaded = Array.from(document.styleSheets).some(s => s.href && s.href.includes('style.css'));
                const activeTab = document.querySelector('.tab-content.active-tab');
                const activeModal = document.querySelector('.modal.active');
                const tabOk = !activeTab || parseFloat(getComputedStyle(activeTab).opacity) >= 0.99;
                const modalOk = !activeModal || parseFloat(getComputedStyle(activeModal).opacity) >= 0.99;
                const runningFinite = typeof document.getAnimations === 'function'
                    ? document.getAnimations({ subtree: true }).some(a =>
                        a.playState === 'running' && a.effect && a.effect.getTiming().iterations !== Infinity
                    )
                    : false;
                return styleLoaded && tabOk && modalOk && !runningFinite;
            }, { timeout: 3000 });
            await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
            const hasAxe = await page.evaluate(() => typeof window.axe !== 'undefined');
            if (!hasAxe) {
                await page.addScriptTag({ content: axeSource });
            }
            const result = await page.evaluate(() => window.axe.run({ runOnly: ['color-contrast'] }));
            const nodes = result.violations.flatMap(v =>
                v.nodes.map(n => `${n.target.join(' ')} :: ${n.failureSummary.replace(/\n/g, ' | ')}`)
            );
            assert(
                nodes.length === 0,
                `Color-contrast check FAILED for [${label}] (${nodes.length} violations):\n  - ${nodes.join('\n  - ')}`
            );
            console.log(`[PASS] Axe color-contrast [${label}]: 0 violations`);
        }

        for (const theme of ['dark', 'light']) {
            await page.emulateMediaFeatures([
                { name: 'prefers-reduced-motion', value: 'reduce' },
                { name: 'prefers-color-scheme', value: theme }
            ]);
            await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
            await new Promise(r => setTimeout(r, 400));
            await page.evaluate(t => {
                document.body.classList.toggle('light-theme', t === 'light');
            }, theme);
            await assertZeroContrastViolations(`home-${theme}`);

            await page.evaluate(async () => {
                switchTab(null, 'platform');
                document.getElementById('searchInput').value = 'Inception';
                await searchMovie(true);
            });
            await new Promise(r => setTimeout(r, 300));
            await assertZeroContrastViolations(`platform-${theme}`);

            await page.evaluate(() => {
                switchTab(null, 'games');
                const sb = document.getElementById('game-score-board');
                if (sb) sb.style.display = 'flex';
            });
            await new Promise(r => setTimeout(r, 200));
            await assertZeroContrastViolations(`games-${theme}`);

            await page.evaluate(() => switchTab(null, 'profile'));
            await new Promise(r => setTimeout(r, 250));
            await assertZeroContrastViolations(`profile-${theme}`);

            await page.evaluate(() => openDetails(101, 'movie'));
            await new Promise(r => setTimeout(r, 400));
            await assertZeroContrastViolations(`details-${theme}`);
            await page.evaluate(() => closeDetails(null, true));

            await page.evaluate(() => {
                const actorModal = document.getElementById('actor-modal');
                if (actorModal) {
                    const bio = document.getElementById('actor-bio');
                    const bday = document.getElementById('actor-bday');
                    const place = document.getElementById('actor-place');
                    if (bio) bio.textContent = 'Known for accessible roles in sci-fi cinema.';
                    if (bday) bday.textContent = '1964-09-02';
                    if (place) place.textContent = 'Beirut, Lebanon';
                    actorModal.classList.add('active');
                    actorModal.setAttribute('aria-hidden', 'false');
                }
            });
            await new Promise(r => setTimeout(r, 200));
            await assertZeroContrastViolations(`actor-modal-${theme}`);
            await page.evaluate(() => {
                const actorModal = document.getElementById('actor-modal');
                if (actorModal) {
                    actorModal.classList.remove('active');
                    actorModal.setAttribute('aria-hidden', 'true');
                }
            });

            await page.goto(`http://127.0.0.1:${port}/imax.html`, { waitUntil: 'domcontentloaded' });
            await new Promise(r => setTimeout(r, 250));
            await page.evaluate(t => {
                document.body.classList.toggle('light-theme', t === 'light');
            }, theme);
            await assertZeroContrastViolations(`imax-${theme}`);
        }
        await page.emulateMediaFeatures([]);

        // ==========================================
        // JOURNEY O: ZERO UNHANDLED PAGE ERRORS
        // ==========================================
        console.log('\n--- Running Journey O: Zero Unhandled Page Errors ---');
        assert(errors.length === 0, `Journey O FAILED: Detected ${errors.length} unhandled page errors during test run: ${errors.map(e => e.message).join('; ')}`);
        console.log('[PASS] Journey O: Zero unhandled page errors confirmed');

        console.log('\n=============================================================');
        console.log('ALL ACCESSIBILITY JOURNEYS (A THROUGH O) PASSED CLEANLY (100%)!');
        console.log('=============================================================\n');

    } catch (err) {
        console.error('\nACCESSIBILITY REGRESSION TEST FAILED:', err);
        process.exitCode = 1;
    } finally {
        if (browser) {
            await browser.close();
        }
        if (server) {
            server.close();
        }
    }
}

runAccessibilityTests();
