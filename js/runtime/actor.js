function openActorDetails(
    actorId,
    actorName,
    reset = true,
    jobType = 'cast',
    filterGenre = 0,
    isFilterChange = false
) {
    const safeActorId =
        normalizeTmdbId(actorId);

    if (!safeActorId) {
        return;
    }

    navigate(
        'actor/' + safeActorId
    );
}

let actorRequestGeneration = 0;
const ACTOR_DETAIL_CACHE_TTL_MS = 5 * 60 * 1000;
const ACTOR_DETAIL_CACHE_MAX_ENTRIES = 50;
const actorDetailCache = new Map();
const actorDetailInflight = new Map();

function createActorAbortError() {
    if (typeof DOMException === 'function') {
        return new DOMException('The operation was aborted.', 'AbortError');
    }
    const err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    return err;
}

function getCachedActorDetail(actorId) {
    const safeId = normalizeTmdbId(actorId);
    if (!safeId || !actorDetailCache.has(safeId)) return null;
    const entry = actorDetailCache.get(safeId);
    if (!entry || Date.now() - entry.timestamp > ACTOR_DETAIL_CACHE_TTL_MS) {
        actorDetailCache.delete(safeId);
        return null;
    }
    actorDetailCache.delete(safeId);
    actorDetailCache.set(safeId, entry);
    return entry.data;
}

function setCachedActorDetail(actorId, data) {
    const safeId = normalizeTmdbId(actorId);
    if (!safeId || !data || typeof data !== 'object') return;
    if (actorDetailCache.has(safeId)) {
        actorDetailCache.delete(safeId);
    } else if (actorDetailCache.size >= ACTOR_DETAIL_CACHE_MAX_ENTRIES) {
        const oldestKey = actorDetailCache.keys().next().value;
        if (oldestKey !== undefined) {
            actorDetailCache.delete(oldestKey);
        }
    }
    actorDetailCache.set(safeId, { data, timestamp: Date.now() });
}

async function fetchActorDetailWithCredits(actorId, signal) {
    const safeId = normalizeTmdbId(actorId);
    if (!safeId) {
        const err = new Error('Oyuncu bulunamadı');
        err.status = 404;
        throw err;
    }

    if (signal?.aborted) {
        throw createActorAbortError();
    }

    const cached = getCachedActorDetail(safeId);
    if (cached) {
        return cached;
    }

    const fetcher = async fetchSignal => {
        const combinedRes = await fetch(
            `${BASE_URL}/person/${safeId}?language=tr-TR&append_to_response=combined_credits`,
            { signal: fetchSignal }
        );

        let personData = null;
        let creditsData = null;

        if (combinedRes.ok) {
            const combinedPayload = await combinedRes.json();
            const hasValidName = Boolean(
                combinedPayload &&
                typeof combinedPayload.name === 'string' &&
                combinedPayload.name.trim()
            );

            if (hasValidName && combinedPayload.combined_credits && typeof combinedPayload.combined_credits === 'object') {
                personData = combinedPayload;
                creditsData = combinedPayload.combined_credits;
            } else if (hasValidName) {
                personData = combinedPayload;
                const creditsRes = await fetch(
                    `${BASE_URL}/person/${safeId}/combined_credits?language=tr-TR`,
                    { signal: fetchSignal }
                );
                if (!creditsRes.ok) {
                    const err = new Error(`Credits HTTP ${creditsRes.status}`);
                    err.status = creditsRes.status;
                    throw err;
                }
                creditsData = await creditsRes.json();
            } else {
                const [personRes, creditsRes] = await Promise.all([
                    fetch(`${BASE_URL}/person/${safeId}?language=tr-TR`, { signal: fetchSignal }),
                    fetch(`${BASE_URL}/person/${safeId}/combined_credits?language=tr-TR`, { signal: fetchSignal })
                ]);
                if (!personRes.ok) {
                    const err = new Error(`Person HTTP ${personRes.status}`);
                    err.status = personRes.status;
                    throw err;
                }
                if (!creditsRes.ok) {
                    const err = new Error(`Credits HTTP ${creditsRes.status}`);
                    err.status = creditsRes.status;
                    throw err;
                }
                [personData, creditsData] = await Promise.all([
                    personRes.json(),
                    creditsRes.json()
                ]);
                if (!personData || typeof personData.name !== 'string' || !personData.name.trim()) {
                    const err = new Error('Oyuncu bulunamadı');
                    err.status = 404;
                    throw err;
                }
            }
        } else if (combinedRes.status === 404) {
            const err = new Error('Person HTTP 404');
            err.status = 404;
            throw err;
        } else {
            const [personRes, creditsRes] = await Promise.all([
                fetch(`${BASE_URL}/person/${safeId}?language=tr-TR`, { signal: fetchSignal }),
                fetch(`${BASE_URL}/person/${safeId}/combined_credits?language=tr-TR`, { signal: fetchSignal })
            ]);
            if (!personRes.ok) {
                const err = new Error(`Person HTTP ${personRes.status}`);
                err.status = personRes.status;
                throw err;
            }
            if (!creditsRes.ok) {
                const err = new Error(`Credits HTTP ${creditsRes.status}`);
                err.status = creditsRes.status;
                throw err;
            }
            [personData, creditsData] = await Promise.all([
                personRes.json(),
                creditsRes.json()
            ]);
            if (!personData || typeof personData.name !== 'string' || !personData.name.trim()) {
                const err = new Error('Oyuncu bulunamadı');
                err.status = 404;
                throw err;
            }
        }

        const payload = {
            personData,
            creditsData: creditsData && typeof creditsData === 'object' ? creditsData : { cast: [], crew: [] }
        };
        setCachedActorDetail(safeId, payload);
        return payload;
    };

    if (typeof runWithSharedInflight === 'function') {
        return runWithSharedInflight(actorDetailInflight, safeId, signal, fetcher);
    }

    return fetcher(signal);
}

function getCachedActorMovieRuntime(movieId) {
    const safeId = normalizeTmdbId(movieId);
    if (!safeId) return null;

    if (typeof getCachedExtendedMediaDetail === 'function') {
        const extendedDetail = getCachedExtendedMediaDetail('movie', safeId);
        const extendedRuntime = Number(extendedDetail?.runtime);
        if (Number.isFinite(extendedRuntime) && extendedRuntime > 0) {
            return extendedRuntime;
        }
    }

    if (typeof getCachedPlatformMovieRuntime === 'function') {
        const platformRuntime = getCachedPlatformMovieRuntime(safeId);
        if (typeof platformRuntime === 'number' && Number.isFinite(platformRuntime) && platformRuntime > 0) {
            return platformRuntime;
        }
    }

    if (typeof getCachedMedia === 'function') {
        const cachedMedia = getCachedMedia(safeId, 'movie');
        const mediaRuntime = Number(cachedMedia?.runtime);
        if (Number.isFinite(mediaRuntime) && mediaRuntime > 0) {
            return mediaRuntime;
        }
    }

    return null;
}

function matchesActorRuntimeFilter(runtime, runtimeFilter) {
    const rt = Number(runtime);
    if (!Number.isFinite(rt) || rt <= 0) return false;
    if (runtimeFilter == '90') return rt <= 90;
    if (runtimeFilter == '120') return rt > 90 && rt <= 105;
    if (runtimeFilter == '150') return rt > 105 && rt <= 135;
    if (runtimeFilter == '180') return rt > 135;
    return false;
}

function matchesActorFlatrateProvider(providerPayload, filterProviderIds, regionStr = 'TR') {
    const flatRate = providerPayload?.results?.[regionStr]?.flatrate;
    return Array.isArray(flatRate) && flatRate.some(provider =>
        filterProviderIds.includes(normalizeTmdbId(provider?.provider_id))
    );
}

async function filterActorItemsBounded(
    items,
    {
        concurrency,
        targetMatchCount,
        routeContext,
        requestGeneration,
        actorId,
        checkCached,
        fetchAndEvaluate
    }
) {
    if (!Array.isArray(items) || items.length === 0) return [];

    const maxWorkers = Math.max(1, Math.min(concurrency, items.length));
    const results = new Array(items.length);
    let nextIndex = 0;
    let resolvedPrefixIndex = 0;
    let confirmedMatches = 0;
    let stopScanning = false;

    const isStale = () => (
        requestGeneration !== actorRequestGeneration ||
        !isRouteContextCurrent(routeContext, 'actor', actorId) ||
        Boolean(routeContext?.signal?.aborted)
    );

    const recordResult = (idx, matched) => {
        results[idx] = Boolean(matched);
        while (resolvedPrefixIndex < items.length && results[resolvedPrefixIndex] !== undefined) {
            if (results[resolvedPrefixIndex]) {
                confirmedMatches += 1;
            }
            resolvedPrefixIndex += 1;
            if (confirmedMatches >= targetMatchCount) {
                stopScanning = true;
                break;
            }
        }
    };

    async function worker() {
        while (!stopScanning && nextIndex < items.length) {
            if (isStale()) return;

            const idx = nextIndex++;
            const item = items[idx];

            const cachedOutcome = checkCached(item);
            if (cachedOutcome && cachedOutcome.hit) {
                recordResult(idx, cachedOutcome.matched);
                continue;
            }

            let matched = false;
            try {
                matched = await fetchAndEvaluate(item);
            } catch (e) {
                if (e?.name === 'AbortError') {
                    throw e;
                }
                matched = false;
            }

            if (isStale()) return;
            recordResult(idx, matched);
        }
    }

    await Promise.all(Array.from({ length: maxWorkers }, () => worker()));

    if (isStale()) return null;

    const matchedItems = [];
    for (let i = 0; i < items.length; i++) {
        if (results[i]) {
            matchedItems.push(items[i]);
            if (matchedItems.length >= targetMatchCount) {
                break;
            }
        }
    }
    return matchedItems;
}

async function renderActor(
    actorId,
    actorName = "",
    reset = true,
    jobType = 'cast',
    filterGenre = 0,
    isFilterChange = false,
    routeContext = null
) {
    const safeActorId =
        normalizeTmdbId(actorId);

    if (!safeActorId) {
        return;
    }

    actorId = safeActorId;

    const requestGeneration = reset
        ? ++actorRequestGeneration
        : actorRequestGeneration;

    routeContext = routeContext || { generation: routeGeneration, signal: currentAbortController?.signal };
    hideActorTooltip();
    
    if (reset) {
        const detailsModal = document.getElementById('details-modal');
        if (detailsModal) detailsModal.style.display = 'none';

        currentMode = "actor";
        currentActorId = actorId;
        currentJobType = jobType;
        currentPage = 1;
        
        document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active-tab'));
        document.getElementById('platform').classList.add('active-tab');
        const platformLink = document.querySelector('.nav-links a[data-tab="platform"]');
        if (typeof setActiveNavCurrent === 'function') {
            setActiveNavCurrent(platformLink);
        } else {
            document.querySelectorAll('.nav-links a').forEach(link => {
                const isCurrent = Boolean(platformLink && link === platformLink);
                link.classList.toggle('active', isCurrent);
                if (isCurrent) link.setAttribute('aria-current', 'page');
                else link.removeAttribute('aria-current');
            });
        }
        
        toggleSelectVisibility('providerFilter', true);
        
        document.getElementById('searchInput').value = actorName;
        const container = document.getElementById('search-results');
        
        if (!isFilterChange) {
            container.innerHTML = "";
            showSkeletons('search-results', 10);
            document.getElementById('loadMoreBtn').style.display = 'none';
        } else {
            container.style.minHeight = container.offsetHeight + 'px';
            const oldMovies = container.querySelectorAll('.movie-card, .no-provider, .loading, .filter-scope-note');
            oldMovies.forEach(m => m.remove());
            
            let skel = "";
            for(let i=0; i<10; i++) {
                skel += `<div class="movie-card skeleton-card" style="border:none; background:transparent;"><div class="skeleton" style="width:100%; height:300px; border-radius:10px;"></div><div class="skeleton" style="width:80%; height:20px; margin-top:10px;"></div><div class="skeleton" style="width:50%; height:15px; margin-top:5px;"></div></div>`;
            }
            container.insertAdjacentHTML('beforeend', skel);
        }
        
        document.getElementById('top10-section').style.display = 'none';
        const nowPlaying = document.getElementById('now-playing-section');
        if (nowPlaying) nowPlaying.style.display = 'none';
        const vizyon = document.getElementById('vizyon-section');
        if (vizyon) vizyon.style.display = 'none';
        
        const platformFilters = document.querySelector('.platform-filters');
        if (platformFilters) platformFilters.style.display = 'flex';
    }
    
    if (reset && !isFilterChange) {
        const scrollBehavior = (typeof prefersReducedMotion === 'function' && prefersReducedMotion()) ? 'auto' : 'smooth';
        window.scrollTo({ top: 0, behavior: scrollBehavior });
        resetPlatformFilterControls();
    }
    
    if (reset) {
        updateCustomOptionVisibility('sortByFilter', 'order.asc', jobType !== 'Director');
        syncMyPlatformsUi();
    }

    try {
        if (!isRouteContextCurrent(routeContext, "actor", actorId)) return;

        const { personData, creditsData: data } = await fetchActorDetailWithCredits(actorId, routeContext?.signal);
        
        if (requestGeneration !== actorRequestGeneration) return;
        if (!isRouteContextCurrent(routeContext, "actor", actorId)) return;
        if (!personData || typeof personData.name !== 'string' || !personData.name.trim()) {
            const err = new Error('Oyuncu bulunamadı');
            err.status = 404;
            throw err;
        }
        
        if (!actorName) {
            const searchInput = document.getElementById('searchInput');
            if (searchInput) searchInput.value = personData.name;
        }
        if (typeof updateRouteSeoMeta === 'function') {
            const safeActorName = personData.name.trim();
            updateRouteSeoMeta({
                title: `${safeActorName} Filmleri ve Dizileri | FilmimNerede`,
                description: `${safeActorName} rol aldığı film ve diziler ile Türkiye dijital yayın platformu bilgileri.`,
                canonical: `https://filmimnerede.netlify.app/oyuncu/${actorId}`
            });
        }
        
        // EĞER KİŞİ ASLEN BİR YÖNETMENSE VE VARSAYILAN OLARAK 'CAST' GELDİYSE, ONU YÖNETMEN OLARAK DEĞİŞTİR!
        if (jobType === 'cast' && personData.known_for_department === 'Directing') {
            jobType = 'Director';
        }
        
        const filterProvId = normalizeTmdbId(document.getElementById('providerFilter')?.value) || 0;
        const filterProviderIds = filterProvId
            ? [filterProvId]
            : isMyPlatformsModeActive() ? getSubscribedProviderIds() : [];
        
        let movies = [];
        if (jobType === 'Director') {
            movies = data.crew ? data.crew.filter(c => c.job === 'Director') : [];
            // Remove duplicates
            const seen = new Set();
            movies = movies.filter(item => {
                const duplicate = seen.has(item.id);
                seen.add(item.id);
                return !duplicate && item.poster_path;
            });
        } else {
            movies = data.cast || [];
            const seenCast = new Set();
            movies = movies.filter(item => {
                const isDup = seenCast.has(item.id);
                seenCast.add(item.id);
                return !isDup;
            });
            // Exclude talk shows locally
            movies = movies.filter(m => !(m.genre_ids && (m.genre_ids.includes(10767) || m.genre_ids.includes(10763) || m.genre_ids.includes(10764))));
        }
        
        // Exclude documentaries (genre 99) from actor/director filmography
        movies = movies.filter(m => !(m.genre_ids && m.genre_ids.includes(99)));

        // Exclude award shows, ceremonies, making-of, behind-the-scenes
        const blockedWords = ["award", "oscar", "grammy", "emmy", "golden globe", "bafta", "tony", "ceremony", "making of", "behind the scenes", "the making", "assembled", "a film by", "road to", "story of"];
        movies = movies.filter(m => {
            const title = (m.title || m.name || "").toLowerCase();
            return !blockedWords.some(w => title.includes(w));
        });

        // Only keep items with a poster (no poster = likely a minor production)
        movies = movies.filter(m => m.poster_path);
        
        
        const mediaType = document.getElementById('mediaTypeFilter')?.value || "all";
        if (mediaType === "movie") {
            movies = movies.filter(m => m.media_type === "movie");
        } else if (mediaType === "tv") {
            movies = movies.filter(m => m.media_type === "tv");
        }
        
        const genreFilterStr = document.getElementById('genreFilter')?.value || "";
        if (genreFilterStr !== "") {
            const genreGroups = genreFilterStr
                .split(',')
                .map(groupStr =>
                    groupStr
                        .split('|')
                        .map(part => parseInt(part, 10))
                        .filter(g => !isNaN(g))
                )
                .filter(group => group.length > 0);
            if (genreGroups.length > 0) {
                movies = movies.filter(m => {
                    const itemGenres = Array.isArray(m.genre_ids) ? m.genre_ids : [];
                    return genreGroups.every(group => group.some(g => itemGenres.includes(g)));
                });
            }
        } else if (filterGenre > 0) {
            movies = movies.filter(m => m.genre_ids && m.genre_ids.includes(parseInt(filterGenre)));
        }
        
        const yearFilterStr = document.getElementById('yearFilter')?.value || "";
        const parsedYearFilter = typeof parseYearFilterValue === 'function'
            ? parseYearFilterValue(yearFilterStr)
            : null;
        if (parsedYearFilter) {
            movies = movies.filter(m => {
                const yStr = m.release_date ? m.release_date.split('-')[0] : (m.first_air_date ? m.first_air_date.split('-')[0] : "");
                const y = parseInt(yStr, 10);
                if (isNaN(y)) return false;
                return y >= parsedYearFilter.startYear && y <= parsedYearFilter.endYear;
            });
        }
        
        const ratingFilter = parseFloat(document.getElementById('ratingFilter')?.value || "0");
        if (ratingFilter > 0) {
            movies = movies.filter(m => m.vote_average >= ratingFilter);
        }
        
        const sortBy = document.getElementById('sortByFilter') ? document.getElementById('sortByFilter').value : 'popularity.desc';
        if (sortBy === 'order.asc') {
            movies.sort((a, b) => {
                const orderA = a.order !== undefined ? a.order : 999;
                const orderB = b.order !== undefined ? b.order : 999;
                if (orderA === orderB) return b.popularity - a.popularity;
                return orderA - orderB;
            });
        } else if (sortBy.includes("vote_average")) {
            movies.sort((a, b) => b.vote_average - a.vote_average);
        } else if (sortBy.includes("vote_count")) {
            movies.sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));
        } else if (sortBy.includes("primary_release_date")) {
            movies.sort((a, b) => {
                const dA = a.release_date || a.first_air_date;
                const dB = b.release_date || b.first_air_date;
                const dateA = dA ? new Date(dA).getTime() : 0;
                const dateB = dB ? new Date(dB).getTime() : 0;
                return sortBy.includes("desc") ? dateB - dateA : dateA - dateB;
            });
        } else {
            movies.sort((a, b) => b.popularity - a.popularity);
        }

        const startIndex = (currentPage - 1) * 20;
        const endIndex = startIndex + 20;
        const targetMatchCount = endIndex + 1;

        const runtimeFilter = document.getElementById('runtimeFilter')?.value || "";
        let hasRuntimeExcludedTv = false;
        let runtimeExcludedAllTv = false;
        if (runtimeFilter !== "") {
            hasRuntimeExcludedTv = movies.some(m => m.media_type === 'tv');
            movies = movies.filter(m => m.media_type === "movie");
            runtimeExcludedAllTv = hasRuntimeExcludedTv && movies.length === 0;

            const maxToCheck = Math.min(movies.length, Math.max(60, currentPage * 40));
            const runtimeCandidates = movies.slice(0, maxToCheck);
            const runtimeConcurrency = typeof PLATFORM_RUNTIME_CONCURRENCY === 'number'
                ? PLATFORM_RUNTIME_CONCURRENCY
                : 5;
            const runtimeTargetMatches = filterProviderIds.length > 0
                ? runtimeCandidates.length
                : targetMatchCount;

            const filteredByRuntime = await filterActorItemsBounded(runtimeCandidates, {
                concurrency: runtimeConcurrency,
                targetMatchCount: runtimeTargetMatches,
                routeContext,
                requestGeneration,
                actorId,
                checkCached: m => {
                    const movieId = normalizeTmdbId(m?.id);
                    const movieMediaType = normalizeMediaType(m?.media_type);
                    if (!movieId || movieMediaType !== 'movie') {
                        return { hit: true, matched: false };
                    }
                    const cachedRt = getCachedActorMovieRuntime(movieId);
                    if (cachedRt !== null) {
                        return { hit: true, matched: matchesActorRuntimeFilter(cachedRt, runtimeFilter) };
                    }
                    return { hit: false };
                },
                fetchAndEvaluate: async m => {
                    const movieId = normalizeTmdbId(m?.id);
                    if (!movieId) return false;
                    const res = await fetch(
                        `${BASE_URL}/movie/${movieId}?language=tr-TR`,
                        { signal: routeContext?.signal }
                    );
                    if (!res.ok) return false;
                    const detail = await res.json();
                    const rawRuntime = Number(detail?.runtime);
                    const rt = Number.isFinite(rawRuntime) && rawRuntime > 0 ? rawRuntime : 0;
                    if (rt > 0 && typeof setCachedPlatformMovieRuntime === 'function') {
                        setCachedPlatformMovieRuntime(movieId, rt);
                    }
                    return matchesActorRuntimeFilter(rt, runtimeFilter);
                }
            });

            if (filteredByRuntime === null) return;
            movies = filteredByRuntime;
        }

        if (filterProviderIds.length > 0) {
            const regionStr = 'TR';
            const maxToCheck = Math.min(movies.length, Math.max(60, currentPage * 40));
            const providerCandidates = movies.slice(0, maxToCheck);
            const providerConcurrency = typeof PROVIDER_MAX_CONCURRENT_REQUESTS === 'number'
                ? PROVIDER_MAX_CONCURRENT_REQUESTS
                : 6;

            const filteredByProvider = await filterActorItemsBounded(providerCandidates, {
                concurrency: providerConcurrency,
                targetMatchCount,
                routeContext,
                requestGeneration,
                actorId,
                checkCached: m => {
                    const safeId = normalizeTmdbId(m?.id);
                    const safeType = normalizeMediaType(m?.media_type);
                    if (!safeId || !safeType) {
                        return { hit: true, matched: false };
                    }
                    const cacheKey = `${safeType}:${safeId}`;
                    const cachedData = typeof getCachedProviderData === 'function'
                        ? getCachedProviderData(cacheKey)
                        : null;
                    if (cachedData !== null) {
                        return {
                            hit: true,
                            matched: matchesActorFlatrateProvider(cachedData, filterProviderIds, regionStr)
                        };
                    }
                    return { hit: false };
                },
                fetchAndEvaluate: async m => {
                    const safeId = normalizeTmdbId(m?.id);
                    const safeType = normalizeMediaType(m?.media_type);
                    if (!safeId || !safeType) return false;
                    const cacheKey = `${safeType}:${safeId}`;
                    const requestUrl = `${BASE_URL}/${safeType}/${safeId}/watch/providers`;
                    const providerData = typeof enqueueProviderFetch === 'function'
                        ? await enqueueProviderFetch(cacheKey, requestUrl, [], routeContext)
                        : await fetch(requestUrl, { signal: routeContext?.signal }).then(res => (res.ok ? res.json() : null));
                    return matchesActorFlatrateProvider(providerData, filterProviderIds, regionStr);
                }
            });

            if (filteredByProvider === null) return;
            movies = filteredByProvider;
        }
        
        if (requestGeneration !== actorRequestGeneration) return;
        if (!isRouteContextCurrent(routeContext, "actor", actorId)) return;
        const pagedMovies = movies.slice(startIndex, endIndex);
        
        const container = document.getElementById('search-results');
        
        if (
    reset &&
    !isFilterChange
) {
    if (
        !isRouteContextCurrent(
            routeContext,
            'actor',
            actorId
        )
    ) {
        return;
    }

    container.replaceChildren();

    const actorNameText =
        String(
            personData?.name ||
            'Bilinmiyor'
        );

    const biography =
        typeof personData
            ?.biography ===
            'string'
            ? personData.biography
            : '';

    const birthPlace =
        typeof personData
            ?.place_of_birth ===
            'string'
            ? personData
                .place_of_birth
            : '';

    let birthYear = '';

    if (personData?.birthday) {
        const birthDate =
            new Date(
                personData.birthday
            );

        if (
            !Number.isNaN(
                birthDate.getTime()
            )
        ) {
            birthYear =
                String(
                    birthDate
                        .getFullYear()
                );
        }
    }

    const profilePath =
        isValidTmdbImagePath(
            personData
                ?.profile_path
        )
            ? personData
                .profile_path
            : null;

    const profileUrl =
        getSafeTmdbImageUrl(
            profilePath,
            IMAGE_BASE,
            '/assets/placeholder.svg'
        );

    let favoriteActors = [];

    try {
        const parsedFavorites =
            JSON.parse(
                localStorage.getItem(
                    'favoriteActors'
                ) ||
                '[]'
            );

        if (
            Array.isArray(
                parsedFavorites
            )
        ) {
            favoriteActors =
                parsedFavorites;
        }
    } catch (error) {
        console.warn(
            'Favorite actors okunamadı:',
            error
        );
    }

    const isFav =
        favoriteActors.some(
            actor =>
                normalizeTmdbId(
                    actor?.id
                ) === currentActorId
        );

    const favClass =
        isFav
            ? 'active'
            : 'inactive';

    const favText =
        isFav
            ? 'Favorilerden Çıkar'
            : 'Favorilere Ekle';

    const bioCard =
        document.createElement(
            'div'
        );

    bioCard.id =
        'actor-bio-card-container';

    bioCard.className =
        'actor-bio-card';

    bioCard.style.cssText =
        'grid-column:1 / -1;' +
        'width:100%;' +
        'max-width:800px;' +
        'margin:0 auto 20px auto;' +
        'padding:20px;' +
        'background:var(--card-bg);' +
        'border-radius:15px;' +
        'border:1px solid var(--glass-border);' +
        'color:var(--text-muted);' +
        'font-size:0.95rem;';

    const layout =
        document.createElement(
            'div'
        );

    layout.style.cssText =
        'display:flex;' +
        'align-items:flex-start;' +
        'gap:20px;' +
        'margin-bottom:10px;';

    const profileImage =
        document.createElement(
            'img'
        );

    profileImage.src =
        profileUrl;

    profileImage.alt =
        actorNameText;

    profileImage.loading =
        'lazy';

    profileImage.style.cssText =
        'width:80px;' +
        'height:120px;' +
        'border-radius:10px;' +
        'object-fit:cover;' +
        'flex-shrink:0;' +
        'user-select:none;' +
        '-webkit-user-drag:none;';

    const content =
        document.createElement(
            'div'
        );

    content.style.cssText =
        'flex:1;' +
        'min-width:0;';

    const header =
        document.createElement(
            'div'
        );

    header.style.cssText =
        'display:flex;' +
        'justify-content:flex-start;' +
        'align-items:center;' +
        'margin-bottom:10px;' +
        'gap:10px;';

    const title =
        document.createElement(
            'h3'
        );

    title.style.cssText =
        'color:var(--text-color);' +
        'margin:0;' +
        'font-size:1.5rem;' +
        'white-space:nowrap;' +
        'overflow:hidden;' +
        'text-overflow:ellipsis;' +
        'display:inline-block;' +
        'max-width:calc(100% - 60px);';

    title.textContent =
        actorNameText;

    const favoriteButton =
        document.createElement(
            'button'
        );

    favoriteButton.id =
        'modal-actor-fav-btn';

    favoriteButton.type =
        'button';

    favoriteButton.className =
        `btn-watchlist ${favClass}`;

    favoriteButton.title =
        favText;

    favoriteButton.setAttribute(
        'aria-label',
        favText
    );

    if (typeof syncPressedState === 'function') {
        syncPressedState(favoriteButton, isFav);
    } else {
        favoriteButton.classList.toggle('active', isFav);
        favoriteButton.setAttribute('aria-pressed', isFav ? 'true' : 'false');
    }

    favoriteButton.style.cssText =
        'position:relative;' +
        'z-index:10;' +
        'margin-top:0;' +
        'flex-shrink:0;' +
        'border-radius:50%;' +
        'width:35px;' +
        'height:35px;' +
        'padding:0;' +
        'display:flex;' +
        'align-items:center;' +
        'justify-content:center;' +
        'border:none;' +
        'cursor:pointer;';

    const heartIcon =
        document.createElement(
            'i'
        );

    heartIcon.className =
        'fas fa-heart';

    heartIcon.setAttribute(
        'aria-hidden',
        'true'
    );

    heartIcon.style.fontSize =
        '1.2rem';

    favoriteButton.appendChild(
        heartIcon
    );

    favoriteButton
        .addEventListener(
            'click',
            () => {
                toggleActorFavorite(
                    favoriteButton,
                    currentActorId,
                    actorNameText,
                    profilePath
                );
            }
        );

    header.append(
        title,
        favoriteButton
    );

    const biographyContainer =
        document.createElement(
            'div'
        );
    biographyContainer.className = 'actor-bio-container';

    if (
        birthYear ||
        birthPlace
    ) {
        const birthP =
            document.createElement(
                'div'
            );
        birthP.className = 'actor-birth-info';

        const birthLabel =
            document.createElement(
                'strong'
            );
        birthLabel.textContent =
            'Doğum: ';

        birthP.append(
            birthLabel,
            document.createTextNode(
                `${
                    [
                        birthYear,
                        birthPlace
                    ]
                        .filter(Boolean)
                        .join(' ')
                }`
            )
        );
        biographyContainer.appendChild(birthP);
    }

    if (biography) {
        const bioTextEl =
            document.createElement(
                'div'
            );
        const shouldClamp = biography.length > 250;
        bioTextEl.className = 'actor-bio-text' + (shouldClamp ? ' actor-bio-collapsed' : '');
        bioTextEl.textContent = biography;
        biographyContainer.appendChild(bioTextEl);

        if (shouldClamp) {
            const toggleBtn =
                document.createElement(
                    'button'
                );
            toggleBtn.type = 'button';
            toggleBtn.className = 'btn-bio-toggle';
            toggleBtn.setAttribute('aria-expanded', 'false');
            toggleBtn.innerHTML = 'Devamını Oku <i class="fas fa-chevron-down" aria-hidden="true"></i>';
            toggleBtn.addEventListener('click', () => {
                const isCollapsed = bioTextEl.classList.toggle('actor-bio-collapsed');
                toggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
                toggleBtn.innerHTML = isCollapsed
                    ? 'Devamını Oku <i class="fas fa-chevron-down" aria-hidden="true"></i>'
                    : 'Daha Az Göster <i class="fas fa-chevron-up" aria-hidden="true"></i>';
            });
            biographyContainer.appendChild(toggleBtn);
        }
    }

    content.append(
        header,
        biographyContainer
    );

    layout.append(
        profileImage,
        content
    );

    bioCard.appendChild(
        layout
    );

    container.appendChild(
        bioCard
    );
    }

    if (isFilterChange) {
        if (
            !isRouteContextCurrent(
                routeContext,
                'actor',
                actorId
            )
        ) {
            return;
        }

        const skels =
            container.querySelectorAll(
                '.skeleton-card'
            );

        skels.forEach(
            skeleton =>
                skeleton.remove()
        );
    }

    if (reset && hasRuntimeExcludedTv) {
        container.insertAdjacentHTML('beforeend', renderRuntimeFilterNotice(runtimeExcludedAllTv));
    }

    if (
        pagedMovies.length === 0 &&
        reset
    ) {
        const existingMsgs =
            container.querySelectorAll(
                '.loading'
            );

        existingMsgs.forEach(
            message =>
                message.remove()
        );

        if (!runtimeExcludedAllTv) {
            const emptyMsg = filterProvId > 0
                ? (jobType === 'Director'
                    ? 'Yönetmenin bu platformda içeriği yok.'
                    : 'Oyuncunun bu platformda içeriği yok.')
                : 'Seçtiğiniz filtrelere uygun yapım bulunamadı.';
            const emptyElement = document.createElement('div');
            emptyElement.className = 'loading actor-empty-results';
            emptyElement.textContent = emptyMsg;
            container.appendChild(emptyElement);
        }

        container.style.minHeight =
            '';

        document
            .getElementById(
                'loadMoreBtn'
            )
            .style.display =
            'none';

        return;
    }
        
        if (!isRouteContextCurrent(routeContext, "actor", actorId)) return;
        let cardsHtml = '';
        for (let i = 0; i < pagedMovies.length; i++) {
            cardsHtml += createMovieCard(pagedMovies[i], pagedMovies[i].media_type, "");
        }
        if (cardsHtml) {
            container.insertAdjacentHTML('beforeend', cardsHtml);
        }
        for (let i = 0; i < pagedMovies.length; i++) {
            fetchAndInjectProviders(pagedMovies[i].id, pagedMovies[i].media_type, null, routeContext);
        }
        
        if (endIndex < movies.length) {
            document.getElementById('loadMoreBtn').style.display = 'inline-block';
        } else {
            document.getElementById('loadMoreBtn').style.display = 'none';
        }
        
        container.style.minHeight = '';
        
    } catch (e) {
        if (e.name === 'AbortError') return;
        if (requestGeneration !== actorRequestGeneration) return;
        if (!isRouteContextCurrent(routeContext, 'actor', actorId)) return;
        if (!reset) throw e;
        const container = document.getElementById('search-results');
        if (container) {
            container.style.minHeight = '';
            const loadMoreBtn = document.getElementById('loadMoreBtn');
            if (loadMoreBtn) loadMoreBtn.style.display = 'none';
            const errorMessage = e?.status === 404
                ? 'Oyuncu veya yönetmen bulunamadı.'
                : 'Oyuncu bilgileri yüklenirken bir sorun oluştu. Lütfen tekrar deneyin.';
            renderSafeError(container, errorMessage, e);
            const errorBox = container.firstElementChild;
            if (errorBox) {
                const actionWrap = document.createElement('div');
                actionWrap.style.marginTop = '16px';
                const homeLink = document.createElement('a');
                homeLink.href = '#home';
                homeLink.className = 'action-btn btn-trailer';
                homeLink.style.display = 'inline-flex';
                homeLink.style.padding = '10px 20px';
                homeLink.style.textDecoration = 'none';
                homeLink.textContent = 'Ana Sayfaya Dön';
                actionWrap.appendChild(homeLink);
                errorBox.appendChild(actionWrap);
            }
        }
    } finally {
        const spinner = document.getElementById('infinite-spinner');
        if (spinner) spinner.style.display = 'none';
    }
}

let currentTooltipTimer = null;
let currentTooltipActorId = null;
function showActorTooltip(
    element,
    actorId
) {
    const safeActorId =
        normalizeTmdbId(
            actorId
        );

    if (
        !element ||
        typeof element
            .getBoundingClientRect !==
            'function' ||
        !safeActorId
    ) {
        return;
    }

    if (currentTooltipTimer) {
        clearTimeout(
            currentTooltipTimer
        );
    }

    currentTooltipActorId =
        safeActorId;

    currentTooltipTimer =
        setTimeout(
            async () => {
                currentTooltipTimer =
                    null;

                if (
                    currentTooltipActorId !==
                        safeActorId ||
                    !element.isConnected
                ) {
                    return;
                }

                let tooltip =
                    document.getElementById(
                        'global-actor-tooltip'
                    );

                if (!tooltip) {
                    tooltip =
                        document.createElement(
                            'div'
                        );

                    tooltip.id =
                        'global-actor-tooltip';

                    tooltip.className =
                        'actor-tooltip';

                    document.body
                        .appendChild(
                            tooltip
                        );
                }

                tooltip.textContent =
                    'Yükleniyor...';

                const rect =
                    element
                        .getBoundingClientRect();

                tooltip.style.position =
                    'fixed';

                tooltip.style.left =
                    (
                        rect.left +
                        rect.width / 2
                    ) + 'px';

                tooltip.style.bottom =
                    (
                        window.innerHeight -
                        rect.top +
                        10
                    ) + 'px';

                tooltip.style.transform =
                    'translateX(-50%) translateY(0)';

                tooltip.classList.add(
                    'active'
                );

                try {
                    const [
                        personResponse,
                        moviesResponse
                    ] =
                        await Promise.all([
                            fetch(
                                `${BASE_URL}/person/${safeActorId}?language=tr-TR`
                            ),
                            fetch(
                                `${BASE_URL}/person/${safeActorId}/combined_credits?language=tr-TR`
                            )
                        ]);

                    const person =
                        await personResponse
                            .json();

                    const movies =
                        await moviesResponse
                            .json();

                    if (
                        currentTooltipActorId !==
                            safeActorId ||
                        !element.isConnected
                    ) {
                        return;
                    }

                    const personName =
                        String(
                            person?.name ||
                            'Bilinmiyor'
                        );

                    let ageText = '';

                    if (
                        person?.birthday
                    ) {
                        const birth =
                            new Date(
                                person.birthday
                            );

                        let endDate =
                            new Date();

                        let datesValid =
                            !Number.isNaN(
                                birth.getTime()
                            );

                        if (
                            person.deathday
                        ) {
                            const death =
                                new Date(
                                    person
                                        .deathday
                                );

                            if (
                                Number.isNaN(
                                    death
                                        .getTime()
                                )
                            ) {
                                datesValid =
                                    false;
                            } else {
                                endDate =
                                    death;
                            }
                        }

                        if (
                            datesValid &&
                            endDate >= birth
                        ) {
                            const age =
                                Math.floor(
                                    (
                                        endDate -
                                        birth
                                    ) /
                                    (
                                        365.25 *
                                        24 *
                                        60 *
                                        60 *
                                        1000
                                    )
                                );

                            if (
                                Number.isFinite(
                                    age
                                ) &&
                                age >= 0 &&
                                age <= 130
                            ) {
                                ageText =
                                    person
                                        .deathday
                                        ? `Vefat (${age} yaşında)`
                                        : `${age} Yaşında`;
                            }
                        }
                    }

                    let place = '';

                    if (
                        typeof person
                            ?.place_of_birth ===
                            'string'
                    ) {
                        const placeParts =
                            person
                                .place_of_birth
                                .split(',');

                        place =
                            String(
                                placeParts
                                    .pop() ||
                                ''
                            ).trim();
                    }

                    const cast =
                        Array.isArray(
                            movies?.cast
                        )
                            ? [
                                ...movies.cast
                            ]
                            : [];

                    const popularityOf =
                        work =>
                            typeof work
                                ?.popularity ===
                                'number' &&
                            Number.isFinite(
                                work.popularity
                            )
                                ? work.popularity
                                : 0;

                    const bestMovies =
                        cast
                            .sort(
                                (a, b) =>
                                    popularityOf(
                                        b
                                    ) -
                                    popularityOf(
                                        a
                                    )
                            )
                            .slice(0, 3);

                    if (
                        currentTooltipActorId !==
                            safeActorId ||
                        !element.isConnected
                    ) {
                        return;
                    }

                    const title =
                        document.createElement(
                            'h4'
                        );

                    title.textContent =
                        personName;

                    const meta =
                        document.createElement(
                            'div'
                        );

                    meta.className =
                        'tt-meta';

                    if (ageText) {
                        meta.appendChild(
                            document
                                .createTextNode(
                                    ageText
                                )
                        );
                    }

                    if (place) {
                        if (ageText) {
                            meta.appendChild(
                                document
                                    .createElement(
                                        'br'
                                    )
                            );
                        }

                        meta.appendChild(
                            document
                                .createTextNode(
                                    place
                                )
                        );
                    }

                    const nodes = [
                        title,
                        meta
                    ];

                    if (
                        bestMovies.length >
                        0
                    ) {
                        const list =
                            document
                                .createElement(
                                    'ul'
                                );

                        list.style.cssText =
                            'padding:0;' +
                            'list-style:none;';

                        bestMovies.forEach(
                            work => {
                                const workName =
                                    String(
                                        work
                                            ?.title ||
                                        work
                                            ?.name ||
                                        'Bilinmiyor'
                                    );

                                const item =
                                    document
                                        .createElement(
                                            'li'
                                        );

                                item.style.cssText =
                                    'white-space:normal;' +
                                    'overflow:visible;';

                                item.textContent =
                                    `• ${workName}`;

                                list.appendChild(
                                    item
                                );
                            }
                        );

                        nodes.push(
                            list
                        );
                    }

                    tooltip.replaceChildren(
                        ...nodes
                    );
                } catch (error) {
                    if (
                        currentTooltipActorId !==
                            safeActorId ||
                        !element.isConnected
                    ) {
                        return;
                    }

                    tooltip.textContent =
                        'Bilgi alınamadı.';
                }
            },
            400
        );
}

function hideActorTooltip(
    element = null
) {
    if (currentTooltipTimer) {
        clearTimeout(
            currentTooltipTimer
        );

        currentTooltipTimer =
            null;
    }

    currentTooltipActorId =
        null;

    const tooltip =
        document.getElementById(
            'global-actor-tooltip'
        );

    if (tooltip) {
        tooltip.classList.remove(
            'active'
        );
    }
}

function toggleActorFavorite(
    btnElem,
    actorId,
    actorName,
    profilePath
) {
    const safeActorId =
        normalizeTmdbId(
            actorId
        );

    if (!safeActorId) {
        return;
    }

    const safeActorName =
        String(
            actorName ||
            'Bilinmiyor'
        );

    const safeProfilePath =
        isValidTmdbImagePath(
            profilePath
        )
            ? profilePath
            : null;

    let favs = [];

    try {
        const parsedFavorites =
            JSON.parse(
                localStorage.getItem(
                    'favoriteActors'
                ) ||
                '[]'
            );

        if (
            Array.isArray(
                parsedFavorites
            )
        ) {
            favs =
                parsedFavorites;
        }
    } catch (error) {
        console.warn(
            'Favorite actors okunamadı:',
            error
        );
    }

    const isAlreadyFavorite =
        favs.some(
            actor =>
                normalizeTmdbId(
                    actor?.id
                ) ===
                safeActorId
        );

    if (isAlreadyFavorite) {
        favs =
            favs.filter(
                actor =>
                    normalizeTmdbId(
                        actor?.id
                    ) !==
                    safeActorId
            );

        if (btnElem) {
            btnElem.classList.remove(
                'active',
                'inactive'
            );

            btnElem.classList.add(
                'inactive'
            );

            if (typeof syncPressedState === 'function') {
                syncPressedState(btnElem, false);
            } else {
                btnElem.setAttribute('aria-pressed', 'false');
            }

            btnElem.title =
                'Favorilere Ekle';

            btnElem.setAttribute(
                'aria-label',
                'Favorilere Ekle'
            );

            if (
                btnElem.id ===
                'modal-actor-fav-btn'
            ) {
                btnElem.innerHTML =
                    '<i class="fas fa-heart" aria-hidden="true" style="font-size:1.2rem;"></i>';
            }
        }
    } else {
        favs.push({
            id: safeActorId,
            name:
                safeActorName,
            profile_path:
                safeProfilePath
        });

        if (btnElem) {
            btnElem.classList.remove(
                'active',
                'inactive'
            );

            if (typeof syncPressedState === 'function') {
                syncPressedState(btnElem, true);
            } else {
                btnElem.classList.add('active');
                btnElem.setAttribute('aria-pressed', 'true');
            }

            btnElem.title =
                'Favorilerden Çıkar';

            btnElem.setAttribute(
                'aria-label',
                'Favorilerden Çıkar'
            );

            if (
                btnElem.id ===
                'modal-actor-fav-btn'
            ) {
                btnElem.innerHTML =
                    '<i class="fas fa-heart" aria-hidden="true" style="font-size:1.2rem;"></i>';
            }
        }
    }

    localStorage.setItem(
        'favoriteActors',
        JSON.stringify(favs)
    );

    if (typeof announceA11y === 'function') {
        announceA11y(
            isAlreadyFavorite
                ? `${safeActorName} favori oyunculardan çıkarıldı.`
                : `${safeActorName} favori oyunculara eklendi.`
        );
    }

    const profile =
        document.getElementById(
            'profile'
        );

    if (
        profile &&
        profile.classList.contains(
            'active-tab'
        )
    ) {
        if (typeof renderFavoriteActorsSection === 'function') {
            renderFavoriteActorsSection();
        } else if (typeof loadProfile === 'function') {
            loadProfile();
        }
    }
}

// =========================================
// ORTAK OYUNCU ARACI
// =========================================
let selectedActor1Id = null;
let selectedActor2Id = null;
let actor1Timeout = null;
let actor2Timeout = null;
let actor1ActiveIndex = -1;
let actor2ActiveIndex = -1;

async function handleActorAutocomplete(
    event,
    actorNum
) {
    if (
        actorNum !== 1 &&
        actorNum !== 2
    ) {
        return;
    }

    if (event && ['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'].includes(event.key)) {
        return;
    }

    const input =
        document.getElementById(
            `actor${actorNum}-input`
        );

    const box =
        document.getElementById(
            `actor${actorNum}-autocomplete`
        );

    if (!input || !box) {
        return;
    }

    if (actorNum === 1) {
        selectedActor1Id =
            null;
        actor1ActiveIndex = -1;
    } else {
        selectedActor2Id =
            null;
        actor2ActiveIndex = -1;
    }

    const query =
        input.value.trim();

    if (query.length < 2) {
        box.style.display =
            'none';
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');

        return;
    }

    const isCurrentQuery =
        () =>
            input.value.trim() ===
            query;

    if (actorNum === 1) {
        clearTimeout(
            actor1Timeout
        );
    } else {
        clearTimeout(
            actor2Timeout
        );
    }

    const timeout =
        setTimeout(
            async () => {
                try {
                    const res =
                        await fetch(
                            `${BASE_URL}/search/person?query=${encodeURIComponent(query)}&language=tr-TR`
                        );

                    const data =
                        await res.json();

                    if (
                        !isCurrentQuery()
                    ) {
                        return;
                    }

                    let results =
                        Array.isArray(
                            data?.results
                        )
                            ? data.results
                            : [];

                    results =
                        results
                            .filter(
                                item => {
                                    const itemId =
                                        normalizeTmdbId(
                                            item
                                                ?.id
                                        );

                                    const validDepartment =
                                        item
                                            ?.known_for_department ===
                                            'Acting' ||
                                        item
                                            ?.known_for_department ===
                                            'Directing';

                                    const validProfile =
                                        isValidTmdbImagePath(
                                            item
                                                ?.profile_path
                                        );

                                    return (
                                        itemId &&
                                        validDepartment &&
                                        validProfile
                                    );
                                }
                            )
                            .sort(
                                (a, b) => {
                                    const popularityA =
                                        typeof a
                                            ?.popularity ===
                                            'number' &&
                                        Number.isFinite(
                                            a.popularity
                                        )
                                            ? a.popularity
                                            : 0;

                                    const popularityB =
                                        typeof b
                                            ?.popularity ===
                                            'number' &&
                                        Number.isFinite(
                                            b.popularity
                                        )
                                            ? b.popularity
                                            : 0;

                                    return (
                                        popularityB -
                                        popularityA
                                    );
                                }
                            );

                    if (
                        results.length ===
                        0
                    ) {
                        if (
                            isCurrentQuery()
                        ) {
                            box.style.display =
                                'none';
                            input.setAttribute('aria-expanded', 'false');
                            input.removeAttribute('aria-activedescendant');
                            if (actorNum === 1) actor1ActiveIndex = -1;
                            else actor2ActiveIndex = -1;
                        }

                        return;
                    }

                    if (
                        !isCurrentQuery()
                    ) {
                        return;
                    }

                    box.replaceChildren();
                    input.removeAttribute('aria-activedescendant');
                    if (actorNum === 1) actor1ActiveIndex = -1;
                    else actor2ActiveIndex = -1;

                    let appendedCount = 0;

                    results
                        .slice(0, 5)
                        .forEach(
                            (item, index) => {
                                const itemId =
                                    normalizeTmdbId(
                                        item
                                            ?.id
                                    );

                                if (!itemId) {
                                    return;
                                }

                                const name =
                                    String(
                                        item
                                            ?.name ||
                                        'Bilinmiyor'
                                    );

                                const profile =
                                    getSafeTmdbImageUrl(
                                        item
                                            ?.profile_path,
                                        IMAGE_BASE,
                                        '/assets/placeholder.svg'
                                    );

                                const knownFor =
                                    String(
                                        item
                                            ?.known_for_department ||
                                        'Oyuncu'
                                    );

                                const div =
                                    document
                                        .createElement(
                                            'div'
                                        );

                                div.className =
                                    'suggestion-item';
                                div.id = `actor${actorNum}-opt-${index}`;
                                div.setAttribute('role', 'option');
                                div.setAttribute('aria-selected', 'false');

                                const image =
                                    document
                                        .createElement(
                                            'img'
                                        );

                                image.src =
                                    profile;

                                image.alt =
                                    name;

                                image.className =
                                    'suggestion-img';

                                image.loading =
                                    'lazy';

                                const info =
                                    document
                                        .createElement(
                                            'div'
                                        );

                                info.className =
                                    'suggestion-info';

                                const title =
                                    document
                                        .createElement(
                                            'span'
                                        );

                                title.className =
                                    'suggestion-title';

                                title.textContent =
                                    name;

                                const meta =
                                    document
                                        .createElement(
                                            'span'
                                        );

                                meta.className =
                                    'suggestion-meta';

                                meta.textContent =
                                    knownFor;

                                info.append(
                                    title,
                                    meta
                                );

                                div.append(
                                    image,
                                    info
                                );

                                const selectActor = () => {
                                    input.value = name;

                                    if (actorNum === 1) {
                                        selectedActor1Id = itemId;
                                        actor1ActiveIndex = -1;
                                    } else {
                                        selectedActor2Id = itemId;
                                        actor2ActiveIndex = -1;
                                    }

                                    box.querySelectorAll('.suggestion-item').forEach(item => {
                                        item.classList.remove('active');
                                        item.setAttribute('aria-selected', 'false');
                                    });
                                    box.style.display = 'none';
                                    input.setAttribute('aria-expanded', 'false');
                                    input.removeAttribute('aria-activedescendant');
                                };

                                div.addEventListener('mousedown', (e) => {
                                    e.preventDefault();
                                });
                                div.addEventListener('click', selectActor);

                                box.appendChild(
                                    div
                                );

                                appendedCount++;
                            }
                        );

                    if (
                        !isCurrentQuery()
                    ) {
                        return;
                    }

                    if (appendedCount > 0) {
                        box.style.display = 'block';

                        // Prevent clipping by opening upward if necessary
                        const rect = input.getBoundingClientRect();

                        const footerRect =
                            document.querySelector('.site-footer')
                                ?.getBoundingClientRect();

                        const lowerBoundary =
                            footerRect &&
                            footerRect.top > rect.bottom
                                ? Math.min(
                                    window.innerHeight,
                                    footerRect.top
                                )
                                : window.innerHeight;

                        const spaceBelow =
                            lowerBoundary - rect.bottom;

                        const spaceAbove = rect.top;

                        if (spaceBelow < 120 && spaceAbove > spaceBelow) {
                            box.style.top = 'auto';
                            box.style.bottom = '100%';
                            box.style.marginTop = '0';
                            box.style.marginBottom = '5px';
                            box.style.maxHeight = Math.min(spaceAbove - 20, 250) + 'px';
                        } else {
                            box.style.top = '100%';
                            box.style.bottom = 'auto';
                            box.style.marginTop = '5px';
                            box.style.marginBottom = '0';
                            box.style.maxHeight = Math.min(spaceBelow - 20, 250) + 'px';
                        }

                        input.setAttribute('aria-expanded', 'true');
                        if (typeof announceA11y === 'function') {
                            announceA11y(`${appendedCount} oyuncu önerisi bulundu.`);
                        }
                    } else {
                        box.style.display = 'none';
                        input.setAttribute('aria-expanded', 'false');
                        if (typeof announceA11y === 'function') {
                            announceA11y('Öneri bulunamadı.');
                        }
                    }
                } catch (error) {
                    console.error(
                        'Actor Autocomplete Error:',
                        error
                    );
                }
            },
            300
        );

    if (actorNum === 1) {
        actor1Timeout =
            timeout;
    } else {
        actor2Timeout =
            timeout;
    }
}

let actorAutocompleteEventsBound = false;

function initActorAutocompleteEvents() {
    if (actorAutocompleteEventsBound || typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    actorAutocompleteEventsBound = true;

    [1, 2].forEach(num => {
        const input = document.getElementById(`actor${num}-input`);
        const box = document.getElementById(`actor${num}-autocomplete`);
        if (!input || !box) return;

        input.addEventListener('keydown', (e) => {
            const isBoxOpen = box.style.display !== 'none' && box.children.length > 0;

            if (e.key === 'ArrowDown') {
                if (isBoxOpen) {
                    e.preventDefault();
                    const items = Array.from(box.querySelectorAll('.suggestion-item'));
                    if (items.length > 0) {
                        let activeIdx = num === 1 ? actor1ActiveIndex : actor2ActiveIndex;
                        activeIdx = (activeIdx + 1) % items.length;
                        if (num === 1) actor1ActiveIndex = activeIdx;
                        else actor2ActiveIndex = activeIdx;

                        items.forEach((item, i) => {
                            const active = i === activeIdx;
                            item.classList.toggle('active', active);
                            item.setAttribute('aria-selected', active ? 'true' : 'false');
                        });
                        input.setAttribute('aria-activedescendant', items[activeIdx].id);
                        items[activeIdx].scrollIntoView({ block: 'nearest' });
                    }
                }
            } else if (e.key === 'ArrowUp') {
                if (isBoxOpen) {
                    e.preventDefault();
                    const items = Array.from(box.querySelectorAll('.suggestion-item'));
                    if (items.length > 0) {
                        let activeIdx = num === 1 ? actor1ActiveIndex : actor2ActiveIndex;
                        activeIdx = (activeIdx - 1 + items.length) % items.length;
                        if (num === 1) actor1ActiveIndex = activeIdx;
                        else actor2ActiveIndex = activeIdx;

                        items.forEach((item, i) => {
                            const active = i === activeIdx;
                            item.classList.toggle('active', active);
                            item.setAttribute('aria-selected', active ? 'true' : 'false');
                        });
                        input.setAttribute('aria-activedescendant', items[activeIdx].id);
                        items[activeIdx].scrollIntoView({ block: 'nearest' });
                    }
                }
            } else if (e.key === 'Enter') {
                let activeIdx = num === 1 ? actor1ActiveIndex : actor2ActiveIndex;
                if (isBoxOpen && activeIdx >= 0) {
                    const items = Array.from(box.querySelectorAll('.suggestion-item'));
                    if (items[activeIdx]) {
                        e.preventDefault();
                        e.stopPropagation();
                        items[activeIdx].click();
                    }
                }
            } else if (e.key === 'Escape') {
                if (isBoxOpen) {
                    e.preventDefault();
                    e.stopPropagation();
                    box.querySelectorAll('.suggestion-item').forEach(item => {
                        item.classList.remove('active');
                        item.setAttribute('aria-selected', 'false');
                    });
                    box.style.display = 'none';
                    input.setAttribute('aria-expanded', 'false');
                    input.removeAttribute('aria-activedescendant');
                    if (num === 1) actor1ActiveIndex = -1;
                    else actor2ActiveIndex = -1;
                }
            } else if (e.key === 'Tab') {
                if (isBoxOpen) {
                    // Do not preventDefault; close listbox and allow natural focus movement
                    box.querySelectorAll('.suggestion-item').forEach(item => {
                        item.classList.remove('active');
                        item.setAttribute('aria-selected', 'false');
                    });
                    box.style.display = 'none';
                    input.setAttribute('aria-expanded', 'false');
                    input.removeAttribute('aria-activedescendant');
                    if (num === 1) actor1ActiveIndex = -1;
                    else actor2ActiveIndex = -1;
                }
            }
        });
    });

    document.addEventListener('click', (e) => {
        [1, 2].forEach(num => {
            const input = document.getElementById(`actor${num}-input`);
            const box = document.getElementById(`actor${num}-autocomplete`);
            if (box && input && box.style.display !== 'none') {
                if (!box.contains(e.target) && e.target !== input) {
                    box.querySelectorAll('.suggestion-item').forEach(item => {
                        item.classList.remove('active');
                        item.setAttribute('aria-selected', 'false');
                    });
                    box.style.display = 'none';
                    input.setAttribute('aria-expanded', 'false');
                    input.removeAttribute('aria-activedescendant');
                    if (num === 1) actor1ActiveIndex = -1;
                    else actor2ActiveIndex = -1;
                }
            }
        });
    });
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    if (typeof runWhenDomReady === 'function') {
        runWhenDomReady(initActorAutocompleteEvents);
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initActorAutocompleteEvents, { once: true });
    } else {
        initActorAutocompleteEvents();
    }
}

async function findCommonMovies() {
    const actor1 = document
        .getElementById('actor1-input')
        .value
        .trim();

    const actor2 = document
        .getElementById('actor2-input')
        .value
        .trim();

    if (!actor1 || !actor2) {
        alert("Lütfen iki oyuncu adı da giriniz.");
        return;
    }

    const grid =
        document.getElementById('common-movies-grid');

    document
        .getElementById('common-movies-result')
        .style.display = 'block';

    showSkeletons('common-movies-grid', 5);

    try {
        let id1 = selectedActor1Id;

        if (!id1) {
            const res1 = await fetch(
                `${BASE_URL}/search/person?` +
                `query=${encodeURIComponent(actor1)}` +
                `&language=tr-TR`
            );

            const data1 = await res1.json();

            if (
                !data1.results ||
                data1.results.length === 0
            ) {
                renderSafeError(
                    grid,
                    `${actor1} bulunamadı.`,
                    null,
                    'no-provider'
                );
                if (typeof announceA11y === 'function') {
                    announceA11y(`${actor1} bulunamadı.`);
                }
                return;
            }

            id1 = data1.results[0].id;
        }

        let id2 = selectedActor2Id;

        if (!id2) {
            const res2 = await fetch(
                `${BASE_URL}/search/person?` +
                `query=${encodeURIComponent(actor2)}` +
                `&language=tr-TR`
            );

            const data2 = await res2.json();

            if (
                !data2.results ||
                data2.results.length === 0
            ) {
                renderSafeError(
                    grid,
                    `${actor2} bulunamadı.`,
                    null,
                    'no-provider'
                );
                if (typeof announceA11y === 'function') {
                    announceA11y(`${actor2} bulunamadı.`);
                }
                return;
            }

            id2 = data2.results[0].id;
        }

        id1 = Number(id1);
        id2 = Number(id2);

        if (
            !Number.isSafeInteger(id1) ||
            id1 <= 0 ||
            !Number.isSafeInteger(id2) ||
            id2 <= 0
        ) {
            renderSafeError(
                grid,
                'Geçersiz oyuncu bilgisi.',
                null,
                'no-provider'
            );
            if (typeof announceA11y === 'function') {
                announceA11y('Geçersiz oyuncu bilgisi.');
            }
            return;
        }

        const res3 = await fetch(
            `${BASE_URL}/discover/movie?` +
            `with_people=${id1},${id2}` +
            `&sort_by=popularity.desc` +
            `&language=tr-TR`
        );
        if (!res3.ok) throw new Error(`HTTP ${res3.status}`);

        const data3 = await res3.json();

        let html = '';
        const commonResults = Array.isArray(data3.results) ? data3.results : [];

        if (commonResults.length === 0) {
            html = `
                <div class="common-empty-state" style="grid-column: 1 / -1;">
                    <i class="fas fa-film" aria-hidden="true"></i>
                    <h4>Ortak Yapım Bulunamadı</h4>
                    <p>Seçilen iki oyuncunun birlikte rol aldığı herhangi bir film veya yapım bulunmuyor.</p>
                </div>
            `;
        } else {
            commonResults.forEach(item => {
                html += createMovieCard(
                    item,
                    'movie',
                    'common'
                );
            });
        }

        grid.innerHTML = html;
        commonResults.forEach(item => {
            if (item && item.id) {
                fetchAndInjectProviders(item.id, 'movie', item);
            }
        });
        makeScrollable(grid);
        if (typeof announceA11y === 'function') {
            announceA11y(
                commonResults.length === 0
                    ? 'Ortak yapım bulunamadı.'
                    : `${commonResults.length} ortak yapım bulundu.`
            );
        }

    } catch (e) {
        renderSafeError(
            grid,
            'Ortak filmler aranırken bir sorun oluştu. Lütfen tekrar deneyin.',
            e,
            'no-provider'
        );
        if (typeof announceA11y === 'function') {
            announceA11y('Ortak filmler aranırken bir sorun oluştu. Lütfen tekrar deneyin.');
        }
    }
}