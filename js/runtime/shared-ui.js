function updateCustomOptionVisibility(selectId, value, isVisible) {
    const select = document.getElementById(selectId);
    if (!select) return;
    const option = select.querySelector(`option[value="${value}"]`);
    if (option) {
        option.hidden = !isVisible;
        option.disabled = !isVisible;
    }
    if (select.nextElementSibling && select.nextElementSibling.classList.contains('custom-select-container')) {
        const customOpt = select.nextElementSibling.querySelector(`.custom-option[data-value="${value}"]`);
        if (customOpt) {
            customOpt.style.display = isVisible ? 'block' : 'none';
        }
    }
}


function toggleSelectVisibility(id, show) {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.display = show ? 'inline-block' : 'none';
    const wrapper = el.nextElementSibling;
    if (wrapper && wrapper.classList.contains('custom-select-container')) {
        wrapper.style.display = show ? 'inline-block' : 'none';
    }
}


function resolveSkeletonContainer(containerOrId) {
    if (!containerOrId) return null;
    if (typeof containerOrId === 'string') {
        return document.getElementById(containerOrId);
    }
    return containerOrId;
}

function showSkeletons(containerId, count = 10) {
    const container = resolveSkeletonContainer(containerId);
    if (!container) return;
    const skeletonCard = `
        <div class="movie-card skeleton-card" aria-hidden="true">
            <div class="skeleton skeleton-poster"></div>
            <div class="skeleton-info">
                <div class="skeleton skeleton-line-lg"></div>
                <div class="skeleton skeleton-line-sm"></div>
                <div class="skeleton skeleton-line-btn"></div>
            </div>
        </div>
    `;
    container.innerHTML = skeletonCard.repeat(Math.max(0, count));
}

function showActorSkeletons(containerOrId, count = 10) {
    const container = resolveSkeletonContainer(containerOrId);
    if (!container || container.children.length > 0) return;
    const skeletonItem = `
        <div class="story-skeleton" aria-hidden="true">
            <div class="skeleton story-skeleton-avatar"></div>
            <div class="skeleton story-skeleton-label"></div>
        </div>
    `;
    container.innerHTML = skeletonItem.repeat(Math.max(0, count));
}

function showCollectionSkeletons(containerOrId, count = 6) {
    const container = resolveSkeletonContainer(containerOrId);
    if (!container || container.children.length > 0) return;
    const skeletonCard = `
        <div class="collection-skeleton" aria-hidden="true">
            <div class="skeleton collection-skeleton-media"></div>
            <div class="collection-skeleton-body">
                <div class="skeleton collection-skeleton-title"></div>
                <div class="skeleton collection-skeleton-subtitle"></div>
            </div>
        </div>
    `;
    container.innerHTML = skeletonCard.repeat(Math.max(0, count));
}


function switchViewMode(mode) {
    const container = document.getElementById('search-results');
    const gridBtn = document.getElementById('viewGridBtn');
    const listBtn = document.getElementById('viewListBtn');

    if (gridBtn) {
        gridBtn.classList.remove('active');
        gridBtn.setAttribute('aria-pressed', 'false');
    }
    if (listBtn) {
        listBtn.classList.remove('active');
        listBtn.setAttribute('aria-pressed', 'false');
    }

    if (mode === 'list') {
        if (container) container.classList.add('list-view');
        if (listBtn) {
            listBtn.classList.add('active');
            listBtn.setAttribute('aria-pressed', 'true');
        }
    } else {
        if (container) container.classList.remove('list-view');
        if (gridBtn) {
            gridBtn.classList.add('active');
            gridBtn.setAttribute('aria-pressed', 'true');
        }
    }
    if (typeof announceA11y === 'function') {
        announceA11y(mode === 'list' ? 'Liste görünümüne geçildi.' : 'Izgara görünümüne geçildi.');
    }
}


function syncThemeState(isLight) {
    const lightTheme = Boolean(isLight);
    document.body.classList.toggle('light-theme', lightTheme);

    const themeBtn = document.getElementById('themeToggleBtn');
    if (themeBtn) {
        const icon = document.createElement('i');
        icon.className = lightTheme ? 'fas fa-moon' : 'fas fa-sun';
        icon.setAttribute('aria-hidden', 'true');
        themeBtn.replaceChildren(icon);
        themeBtn.setAttribute('aria-pressed', lightTheme ? 'true' : 'false');
        const label = lightTheme ? 'Koyu Temaya Geç' : 'Açık Temaya Geç';
        themeBtn.setAttribute('aria-label', label);
        themeBtn.title = label;
    }

    return lightTheme;
}

function toggleTheme() {
    const isLight = syncThemeState(!document.body.classList.contains('light-theme'));
    localStorage.setItem('theme', isLight ? 'light' : 'dark');
    window.dispatchEvent(new Event('scroll'));
}


function updateCity() {
    currentCity = document.getElementById('citySelect').value;
}


function buyTicket(movieId) {
    if (!currentCity) {
        alert("Lütfen önce yukarıdan şehrinizi seçin!");
        document.getElementById('citySelect').focus();
        return;
    }
    const movie = (typeof getCachedMedia === "function" ? getCachedMedia(movieId, "movie") : null) || window.movieCache[movieId];
    if (!movie) return;

    // Biletinial yönlendirme
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(currentCity + ' ' + movie.title + ' bilet al')}`;
    window.open(searchUrl, '_blank');
}


function getSizedTmdbImageBase(size, fallbackBase) {
    const defaultBase =
        typeof IMAGE_BASE === 'string' && IMAGE_BASE
            ? IMAGE_BASE
            : 'https://image.tmdb.org/t/p/w500';
    const base =
        typeof fallbackBase === 'string' && fallbackBase
            ? fallbackBase
            : defaultBase;
    return base.replace(/\/t\/p\/[^/]+$/, `/t/p/${size}`);
}

let cachedWatchlistRaw = undefined;
let cachedWatchlistKeys = new Set();
let cachedWatchlistLegacyIds = new Set();

/**
 * Memoizes parsed watchlist entries by raw storage string so batch card renders
 * avoid repeated JSON.parse and O(N) scans while remaining immediately fresh after mutations.
 */
function getWatchlistLookupSnapshot() {
    let raw = null;
    try {
        if (typeof localStorage !== 'undefined') {
            raw = localStorage.getItem('watchlist');
        }
    } catch (error) {
        console.warn('Watchlist okunamadı:', error);
        return { keys: new Set(), legacyIds: new Set() };
    }

    const normalizedRaw = raw || '[]';
    if (normalizedRaw === cachedWatchlistRaw) {
        return { keys: cachedWatchlistKeys, legacyIds: cachedWatchlistLegacyIds };
    }

    const keys = new Set();
    const legacyIds = new Set();
    try {
        const parsed = JSON.parse(normalizedRaw);
        if (Array.isArray(parsed)) {
            for (let i = 0; i < parsed.length; i++) {
                const entry = parsed[i];
                const entryId = normalizeTmdbId(entry?.id);
                if (!entryId) continue;
                const entryType = typeof inferItemMediaType === 'function'
                    ? inferItemMediaType(entry, null)
                    : normalizeMediaType(entry?.media_type, null);
                if (entryType) {
                    keys.add(`${entryType}:${entryId}`);
                } else {
                    legacyIds.add(entryId);
                }
            }
        }
    } catch (error) {
        console.warn('Watchlist okunamadı:', error);
    }

    cachedWatchlistRaw = normalizedRaw;
    cachedWatchlistKeys = keys;
    cachedWatchlistLegacyIds = legacyIds;
    return { keys, legacyIds };
}

let cachedMovieRatingsRaw = undefined;
let cachedMovieRatingsMap = {};

/**
 * Memoizes parsed movieRatings by raw storage string so card batches do not
 * re-parse JSON per card while immediately reflecting any localStorage mutation.
 */
function getMovieRatingsSnapshot() {
    let raw = null;
    try {
        if (typeof localStorage !== 'undefined') {
            raw = localStorage.getItem('movieRatings');
        }
    } catch (error) {
        console.warn('Storage okunamadı (movieRatings):', error);
        return {};
    }

    const normalizedRaw = raw || '{}';
    if (normalizedRaw === cachedMovieRatingsRaw) {
        return cachedMovieRatingsMap;
    }

    let ratings = {};
    try {
        const parsed = JSON.parse(normalizedRaw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            ratings = parsed;
        }
    } catch (error) {
        console.warn('Storage okunamadı (movieRatings):', error);
    }

    cachedMovieRatingsRaw = normalizedRaw;
    cachedMovieRatingsMap = ratings;
    return ratings;
}

const TV_EPISODE_PROGRESS_KEY = 'tvEpisodeProgress';
let cachedTvProgressRaw;
let cachedTvProgressMap = {};

function formatEpisodeKey(seasonNumber, episodeNumber) {
    const season = normalizeTmdbId(seasonNumber);
    const episode = normalizeTmdbId(episodeNumber);
    return season && episode ? `S${season}E${episode}` : null;
}

function parseEpisodeKey(key) {
    const match = typeof key === 'string' && /^S([1-9]\d*)E([1-9]\d*)$/.exec(key);
    if (!match) return null;
    const seasonNumber = normalizeTmdbId(match[1]);
    const episodeNumber = normalizeTmdbId(match[2]);
    return seasonNumber && episodeNumber ? { seasonNumber, episodeNumber } : null;
}

function normalizePositiveMinutes(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

function normalizeTvProgressRecord(id, meta, watchedKeys, updatedAt) {
    if (!Array.isArray(watchedKeys)) return null;
    const episodes = [...new Set(watchedKeys)].map(parseEpisodeKey).filter(Boolean);
    if (!episodes.length) return null;
    episodes.sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
    const last = episodes[episodes.length - 1];
    const watched = episodes.map(({ seasonNumber, episodeNumber }) => formatEpisodeKey(seasonNumber, episodeNumber));
    const episodeRuntimes = {};
    for (const key of watched) {
        const minutes = normalizePositiveMinutes(meta?.episodeRuntimes?.[key]);
        if (minutes) episodeRuntimes[key] = minutes;
    }

    return {
        id,
        media_type: 'tv',
        name: typeof meta.name === 'string' && meta.name.trim() ? meta.name : 'Bilinmiyor',
        poster_path: isValidTmdbImagePath(meta.poster_path) ? meta.poster_path : null,
        first_air_date: typeof meta.first_air_date === 'string' ? meta.first_air_date : '',
        vote_average: Number.isFinite(meta.vote_average) ? meta.vote_average : null,
        genre_ids: Array.isArray(meta.genre_ids) ? meta.genre_ids.map(normalizeTmdbId).filter(Boolean) : [],
        totalSeasons: normalizeTmdbId(meta.totalSeasons) || null,
        totalEpisodes: normalizeTmdbId(meta.totalEpisodes) || null,
        watched,
        avgEpisodeRuntime: normalizePositiveMinutes(meta?.avgEpisodeRuntime),
        episodeRuntimes,
        lastSeason: last.seasonNumber,
        lastEpisode: last.episodeNumber,
        updatedAt: Number.isFinite(updatedAt) && updatedAt >= 0 ? updatedAt : 0
    };
}

function getTvProgressSnapshot() {
    let raw;
    try {
        raw = localStorage.getItem(TV_EPISODE_PROGRESS_KEY);
    } catch (error) {
        console.warn('Storage okunamadı (tvEpisodeProgress):', error);
        return {};
    }
    if (raw === cachedTvProgressRaw) return cachedTvProgressMap;

    const progressMap = {};
    const stored = safeReadStorage(TV_EPISODE_PROGRESS_KEY, {});
    for (const [key, record] of Object.entries(stored)) {
        const id = normalizeTmdbId(record?.id);
        if (!id || key !== `tv:${id}` || record.media_type !== 'tv') continue;
        const progress = normalizeTvProgressRecord(id, record, record.watched, record.updatedAt);
        if (progress) progressMap[key] = progress;
    }
    cachedTvProgressRaw = raw;
    cachedTvProgressMap = progressMap;
    return progressMap;
}

function getTvShowProgress(tvId) {
    const id = normalizeTmdbId(tvId);
    return id ? getTvProgressSnapshot()[`tv:${id}`] || null : null;
}

function isEpisodeWatched(tvId, seasonNumber, episodeNumber) {
    const key = formatEpisodeKey(seasonNumber, episodeNumber);
    return Boolean(key && getTvShowProgress(tvId)?.watched.includes(key));
}

function getWatchedEpisodesForSeason(tvId, seasonNumber) {
    const season = normalizeTmdbId(seasonNumber);
    const watched = new Set();
    for (const key of getTvShowProgress(tvId)?.watched || []) {
        const episode = parseEpisodeKey(key);
        if (episode && episode.seasonNumber === season) watched.add(episode.episodeNumber);
    }
    return watched;
}

function saveTvProgressMap(tvId, progressMap) {
    if (!safeWriteStorage(TV_EPISODE_PROGRESS_KEY, progressMap)) return false;
    cachedTvProgressRaw = undefined;
    cachedTvProgressMap = {};
    refreshTvProgressBadgesOnPage(tvId);
    if (typeof renderTvTrackerSection === 'function' &&
        document.querySelector('#profile.active-tab, #tv-tracker-grid')) {
        renderTvTrackerSection();
    }
    const profileTab = typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('profile')
        : null;
    const isProfileActive = Boolean(profileTab && profileTab.classList && profileTab.classList.contains('active-tab'));
    if (isProfileActive &&
        typeof refreshProfileWatchStats === 'function' &&
        document.getElementById('profile-stats-container')) {
        const activeRouteContext = typeof getActiveProfileRouteContext === 'function'
            ? getActiveProfileRouteContext()
            : null;
        refreshProfileWatchStats(activeRouteContext);
    }
    return true;
}

function setEpisodesWatchedState(tvId, episodeKeys, isWatched, showMeta = null) {
    const id = normalizeTmdbId(tvId);
    if (!id || !Array.isArray(episodeKeys)) return false;
    const validKeys = episodeKeys.filter(parseEpisodeKey);
    if (!validKeys.length) return false;

    const key = `tv:${id}`;
    const progressMap = { ...getTvProgressSnapshot() };
    const previous = progressMap[key];
    const watched = new Set(previous?.watched);
    for (const episodeKey of validKeys) {
        if (isWatched) watched.add(episodeKey);
        else watched.delete(episodeKey);
    }

    if (watched.size) {
        const meta = {
            ...previous,
            ...showMeta,
            avgEpisodeRuntime: normalizePositiveMinutes(showMeta?.avgEpisodeRuntime) ??
                normalizePositiveMinutes(previous?.avgEpisodeRuntime),
            episodeRuntimes: { ...previous?.episodeRuntimes, ...showMeta?.episodeRuntimes }
        };
        progressMap[key] = normalizeTvProgressRecord(id, meta, [...watched], Date.now());
    } else {
        delete progressMap[key];
    }
    return saveTvProgressMap(id, progressMap);
}

function toggleEpisodeWatched(tvId, seasonNumber, episodeNumber, showMeta = null) {
    return setEpisodesWatchedState(tvId, [formatEpisodeKey(seasonNumber, episodeNumber)],
        !isEpisodeWatched(tvId, seasonNumber, episodeNumber), showMeta);
}

function markEpisodesUpTo(tvId, seasonNumber, upToEpisodeNumber, seasonEpisodeNumbers, showMeta = null) {
    const limit = normalizeTmdbId(upToEpisodeNumber);
    if (!limit || !Array.isArray(seasonEpisodeNumbers)) return false;
    const keys = seasonEpisodeNumbers.filter(number => number <= limit)
        .map(number => formatEpisodeKey(seasonNumber, number));
    return setEpisodesWatchedState(tvId, keys, true, showMeta);
}

function toggleSeasonWatched(tvId, seasonNumber, seasonEpisodeNumbers, showMeta = null) {
    if (!Array.isArray(seasonEpisodeNumbers)) return false;
    const keys = seasonEpisodeNumbers.map(number => formatEpisodeKey(seasonNumber, number)).filter(Boolean);
    const watched = new Set(getTvShowProgress(tvId)?.watched);
    return setEpisodesWatchedState(tvId, keys, !keys.every(key => watched.has(key)), showMeta);
}

function clearTvShowProgress(tvId) {
    const id = normalizeTmdbId(tvId);
    if (!id) return false;
    const key = `tv:${id}`;
    const progressMap = { ...getTvProgressSnapshot() };
    if (!progressMap[key]) return false;
    delete progressMap[key];
    return saveTvProgressMap(id, progressMap);
}

function getAllTrackedTvShows() {
    return Object.values(getTvProgressSnapshot()).sort((a, b) => b.updatedAt - a.updatedAt);
}

function updateTvShowAvgRuntime(tvId, avgRuntimeMinutes) {
    const id = normalizeTmdbId(tvId);
    const minutes = normalizePositiveMinutes(avgRuntimeMinutes);
    if (!id || !minutes) return false;

    const key = `tv:${id}`;
    const progressMap = getTvProgressSnapshot();
    const show = progressMap[key];
    if (!show || show.avgEpisodeRuntime === minutes) return false;

    if (!safeWriteStorage(TV_EPISODE_PROGRESS_KEY, {
        ...progressMap,
        [key]: { ...show, avgEpisodeRuntime: minutes }
    })) return false;

    cachedTvProgressRaw = undefined;
    cachedTvProgressMap = {};
    return true;
}

function hasKnownTvWatchMinutes(progress) {
    return Boolean(progress?.avgEpisodeRuntime) ||
        (progress?.watched || []).every(key => Boolean(progress.episodeRuntimes?.[key]));
}

function getTvShowWatchedMinutes(progress, fallbackEpisodeRuntime = 45) {
    return (progress?.watched || []).reduce((total, key) => total +
        (progress.episodeRuntimes?.[key] || progress.avgEpisodeRuntime || fallbackEpisodeRuntime), 0);
}

function formatTvProgressSummary(progress) {
    const watchedCount = progress?.watched?.length || 0;
    const totalEpisodes = normalizeTmdbId(progress?.totalEpisodes);
    const percent = totalEpisodes ? Math.min(100, Math.round(watchedCount * 100 / totalEpisodes)) : null;
    return {
        watchedCount,
        totalEpisodes,
        percent,
        positionLabel: watchedCount ? `S${progress.lastSeason} • B${progress.lastEpisode}` : '',
        countLabel: totalEpisodes ? `${watchedCount} / ${totalEpisodes} bölüm (%${percent})` : `${watchedCount} bölüm izlendi`
    };
}

function createTvProgressBar(value, max, label) {
    const progress = document.createElement('progress');
    progress.className = 'tv-progress-bar-el';
    progress.max = max;
    progress.value = value;
    progress.setAttribute('aria-label', label);
    return progress;
}

function buildCardUserRatingHtml(userRating) {
    if (userRating === null) return '';
    const label = escapeAttr(`Puanınız: ${userRating}/10`);
    return `
            <div class="card-user-rating" title="${label}" aria-label="${label}">
                <i class="fas fa-star" aria-hidden="true"></i> ${escapeHtml(userRating)}/10
            </div>
        `;
}

function buildCardTvProgressHtml(tvId, progress, variant = 'card') {
    const summary = formatTvProgressSummary(progress);
    if (!normalizeTmdbId(tvId) || !summary.watchedCount) return '';
    const tooltipText = `Kaldığın Yer: ${summary.positionLabel} • ${summary.countLabel}`;
    const progressBar = summary.totalEpisodes > 0
        ? `<progress class="tv-progress-bar-el" value="${escapeAttr(summary.watchedCount)}" max="${escapeAttr(summary.totalEpisodes)}" aria-label="İzleme ilerlemesi %${escapeAttr(summary.percent)}"></progress>`
        : '';
    if (variant === 'top10') {
        return `
            <div class="card-tv-progress card-tv-progress--top10" title="${escapeAttr(tooltipText)}">
                <span class="card-tv-progress-pos">${escapeHtml(summary.positionLabel)}</span>
                ${progressBar}
            </div>
        `;
    }
    return `
        <div class="card-tv-progress card-tv-progress--overlay" title="${escapeAttr(tooltipText)}">
            <div class="card-tv-progress-top">
                <span class="card-tv-progress-pos"><i class="fas fa-tv" aria-hidden="true"></i> ${escapeHtml(summary.positionLabel)}</span>
                <span class="card-tv-progress-count">${escapeHtml(summary.percent !== null ? `%${summary.percent}` : `${summary.watchedCount} blm`)}</span>
            </div>
            ${progressBar}
        </div>
    `;
}

function refreshTvProgressBadgesOnPage(tvId) {
    const id = normalizeTmdbId(tvId);
    if (!id) return;
    const progress = getTvShowProgress(id);
    document.querySelectorAll(`.card-tv-progress-slot[data-tv-progress-id="${id}"]`).forEach(slot => {
        const variant = slot.dataset.progressVariant || 'card';
        slot.innerHTML = buildCardTvProgressHtml(id, progress, variant);
    });
}

function getMoviePosterLoadAttrs(tabContext, cardOptions) {
    const cardIndex = Number.isInteger(cardOptions?.cardIndex) ? cardOptions.cardIndex : -1;
    const isPrioritizedTab = tabContext === 'now-playing' || tabContext === 'upcoming';
    if (isPrioritizedTab && cardIndex >= 0 && cardIndex < 4) {
        if (tabContext === 'now-playing' && cardIndex === 0) {
            return 'loading="eager" fetchpriority="high"';
        }
        return 'loading="eager"';
    }
    return 'loading="lazy"';
}

function createMovieCardsBatch(items, defaultMediaType = "movie", tabContext = "") {
    if (!Array.isArray(items) || items.length === 0) {
        return '';
    }
    const renderOptions = {
        watchlistSnapshot: getWatchlistLookupSnapshot(),
        savedRatings: getMovieRatingsSnapshot(),
        tvProgressMap: getTvProgressSnapshot()
    };
    let html = '';
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const resolvedType = defaultMediaType || (
            typeof inferItemMediaType === 'function'
                ? inferItemMediaType(item, 'movie')
                : normalizeMediaType(item?.media_type, 'movie')
        );
        html += createMovieCard(item, resolvedType, tabContext, {
            ...renderOptions,
            cardIndex: i
        });
    }
    return html;
}

function buildGoogleCalendarUrl(title, releaseDate, overview = '') {
    if (typeof releaseDate !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(releaseDate)) {
        return null;
    }

    const date = new Date(`${releaseDate}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== releaseDate) {
        return null;
    }

    date.setUTCDate(date.getUTCDate() + 1);
    if (date.getUTCFullYear() > 9999) return null;
    const endDate = date.toISOString().slice(0, 10);
    const params = new URLSearchParams({
        action: 'TEMPLATE',
        text: title,
        dates: `${releaseDate.replaceAll('-', '')}/${endDate.replaceAll('-', '')}`,
        details: overview
    });
    const url = getSafeHttpUrl(`https://calendar.google.com/calendar/render?${params}`);
    return url === '#' ? null : url;
}

function handleMovieLinkClick(event, movieId, mediaType) {
    if (typeof shouldHandleLinkClickInSpa === 'function' && !shouldHandleLinkClickInSpa(event)) {
        return true;
    }
    if (event) event.preventDefault();
    openDetails(movieId, mediaType);
    return false;
}

function createMovieCard(item, mediaType = "movie", tabContext = "", renderOptions = null) {
    if (!item || typeof item !== 'object') {
        return '';
    }

    const itemId =
        normalizeTmdbId(item.id);

    if (!itemId) {
        return '';
    }

    const normalizedMediaType =
        normalizeMediaType(
            mediaType,
            normalizeMediaType(
                item.media_type,
                'movie'
            )
        );

    const title = String(
        item.title ||
        item.name ||
        'Bilinmiyor'
    );

    const releaseDate = String(
        item.release_date ||
        item.first_air_date ||
        ''
    );

    const year =
        releaseDate.split('-')[0];

    const titleWithYear =
        year
            ? `${title} (${year})`
            : title;

    const posterBase =
        getSizedTmdbImageBase('w342', IMAGE_BASE);

    const poster =
        getSafeTmdbImageUrl(
            item.poster_path,
            posterBase,
            '/assets/placeholder.svg'
        );

    const normalizedGenreIds = Array.isArray(item.genre_ids) && item.genre_ids.length > 0
        ? item.genre_ids.map(id => normalizeTmdbId(id)).filter(Boolean)
        : (Array.isArray(item.genres)
            ? item.genres.map(g => normalizeTmdbId(g?.id)).filter(Boolean)
            : []);

    const allGenres = normalizedGenreIds
        .map(id => genreMap[id])
        .filter(Boolean)
        .map(name => String(name));

    const allGenresText = allGenres.join(', ');
    const genres =
        allGenres.slice(0, 3).join(', ') +
        (
            allGenres.length > 3
                ? '...'
                : ''
        );

    const watchlistSnapshot =
        renderOptions?.watchlistSnapshot ||
        getWatchlistLookupSnapshot();

    const isSaved =
        (
            watchlistSnapshot.keys.has(`${normalizedMediaType}:${itemId}`) ||
            watchlistSnapshot.legacyIds.has(itemId)
        )
            ? 'active'
            : '';

    const cachedItemObj = {
        id: itemId,
        title: title,
        name: title,
        release_date:
            item.release_date ||
            item.first_air_date,
        first_air_date:
            item.first_air_date || '',
        poster_path:
            item.poster_path,
        backdrop_path:
            item.backdrop_path,
        overview:
            item.overview,
        vote_average:
            item.vote_average,
        genre_ids:
            normalizedGenreIds,
        media_type:
            normalizedMediaType
    };
    if (typeof setCachedMedia === 'function') {
        setCachedMedia(cachedItemObj, normalizedMediaType);
    } else {
        window.movieCache[itemId] = cachedItemObj;
        window.movieCache[`${normalizedMediaType}:${itemId}`] = cachedItemObj;
    }

    let dateOrProviderHtml = '';

    if (
        tabContext === 'upcoming' &&
        item.release_date
    ) {
        const date =
            new Date(item.release_date);

        const formattedDate =
            date.toLocaleDateString(
                'tr-TR',
                {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric'
                }
            );

        dateOrProviderHtml = `
            <div class="movie-date">
                Vizyon: ${escapeHtml(formattedDate)}
            </div>
        `;
    } else {
        const syncProviderHtml = typeof getSyncCachedProvidersHtml === 'function'
            ? getSyncCachedProvidersHtml(itemId, normalizedMediaType)
            : null;
        const syncProviderState =
            syncProviderHtml !== null && typeof getProviderDisplayStateSignature === 'function'
                ? getProviderDisplayStateSignature()
                : null;
        const hydratedAttr = syncProviderState
            ? ` data-providers-hydrated="${escapeAttr(syncProviderState)}"`
            : '';
        dateOrProviderHtml = `
            <div
                class="movie-date providers-container providers-${normalizedMediaType}-${itemId} providers-${itemId}" data-media-type="${normalizedMediaType}"${hydratedAttr}
            >${syncProviderHtml !== null ? syncProviderHtml : `
                <span class="provider-loading-shimmer" role="status">
                    <span class="provider-shimmer-dot" aria-hidden="true"></span>
                    <span class="provider-shimmer-dot" aria-hidden="true"></span>
                    <span class="sr-only">Platformlar aranıyor...</span>
                </span>`}</div>
        `;
    }

    let buyTicketHtml = '';

    if (
        tabContext === 'now-playing' &&
        normalizedMediaType === 'movie'
    ) {
        buyTicketHtml = `
            <button
                type="button"
                class="action-btn btn-buy-ticket-card"
                data-action="buy-ticket"
                data-id="${itemId}"
                aria-label="${escapeHtml(title)} bilet al"
            >
                <i class="fas fa-ticket-alt" aria-hidden="true"></i>
                Bilet Al
            </button>
        `;
    }

    const mediaBadgeLabel =
        normalizedMediaType === 'tv'
            ? 'Dizi'
            : 'Film';

    const overview =
        typeof item.overview === 'string' &&
        item.overview.trim().length > 0
            ? item.overview
            : 'Konu özeti bulunmuyor.';

    const calendarUrl = tabContext === 'upcoming' && normalizedMediaType === 'movie' && item.release_date
        ? buildGoogleCalendarUrl(title, item.release_date, overview)
        : null;
    const calendarHtml = calendarUrl ? `
        <a class="action-btn btn-calendar-card" href="${escapeAttr(calendarUrl)}"
            target="_blank" rel="noopener noreferrer" data-stop-propagation="true"
            aria-label="${escapeAttr(title)} için Google Takvime ekle">
            <i class="fas fa-calendar-plus" aria-hidden="true"></i> Takvime Ekle
        </a>
    ` : '';

    const savedRatings =
        renderOptions?.savedRatings ||
        getMovieRatingsSnapshot();
    const userRating = (savedRatings && typeof getUserRatingForMedia === 'function')
        ? getUserRatingForMedia(savedRatings, itemId, normalizedMediaType)
        : null;

    const userRatingBadgeHtml = buildCardUserRatingHtml(userRating);

    let tvProgressSlot = '';
    if (normalizedMediaType === 'tv') {
        const progressMap = renderOptions?.tvProgressMap || getTvProgressSnapshot();
        const tvProgressHtml = buildCardTvProgressHtml(itemId, progressMap[`tv:${itemId}`]);
        tvProgressSlot = `<div class="card-tv-progress-slot" data-tv-progress-id="${escapeAttr(itemId)}" data-progress-variant="card">${tvProgressHtml}</div>`;
    }

    return `
        <div
            class="movie-card"
            data-media-id="${itemId}" data-media-type="${normalizedMediaType}"
        >
            <div class="media-type-badge">
                ${mediaBadgeLabel}
            </div>

            <button
                type="button"
                class="btn-heart ${isSaved}"
                data-action="toggle-watchlist"
                data-media-id="${itemId}" data-media-type="${normalizedMediaType}"
                title="Listeme Ekle/Çıkar"
                aria-label="${isSaved ? 'Listeden çıkar' : 'Listeme ekle'}"
                aria-pressed="${isSaved ? 'true' : 'false'}"
            >
                <i class="fas fa-heart" aria-hidden="true"></i>
            </button>

            <div class="movie-poster-wrap">
                <img
                    src="${escapeAttr(poster)}"
                    alt="${escapeAttr(title)}"
                    class="movie-poster"
                    width="342"
                    height="513"
                    ${getMoviePosterLoadAttrs(tabContext, arguments[3])}
                    decoding="async"
                    style="cursor:pointer"
                    data-action="open-details"
                    data-hover-prefetch="true"
                    data-id="${escapeAttr(itemId)}"
                    data-type="${escapeAttr(normalizedMediaType)}"
                >
                ${userRatingBadgeHtml}
                ${tvProgressSlot}
            </div>

            <div class="movie-info">
                <div class="movie-meta">
                    <span class="genre-list" title="${escapeAttr(allGenresText)}">${escapeHtml(genres)}</span>
                </div>

                <div class="movie-title">
                    <a
                        href="/${normalizedMediaType === 'tv' ? 'dizi' : 'film'}/${itemId}"
                        class="movie-title-btn"
                        data-action="movie-link"
                        data-focus-prefetch="true"
                        data-id="${escapeAttr(itemId)}"
                        data-type="${escapeAttr(normalizedMediaType)}"
                        aria-label="${escapeHtml(titleWithYear)} detayları"
                    >
                        ${escapeHtml(titleWithYear)}
                    </a>
                </div>

                <div class="list-view-overview">
                    ${escapeHtml(overview)}
                </div>

                <div class="bottom-group">
                    ${dateOrProviderHtml}

                    <div class="card-actions">
                        <button
                            type="button"
                            class="action-btn btn-trailer"
                            data-action="open-trailer"
                            data-id="${itemId}"
                            data-type="${normalizedMediaType}"
                            aria-label="${escapeAttr(buildContextualAriaLabel('Fragman', title))}"
                        >
                            <i class="fas fa-play" aria-hidden="true"></i>
                            Fragman
                        </button>

                        ${calendarHtml}
                        ${buyTicketHtml}
                    </div>
                </div>
            </div>
        </div>
    `;
}


let hoverSlideshowTimer = null;
let hoverSlideshowInterval = null;
async function startHoverSlideshow(imgElement, movieId, mediaType = null) {
    const safeMovieId =
        normalizeTmdbId(movieId);

    if (!imgElement || !safeMovieId) {
        return;
    }

    if (typeof prefersReducedMotion === 'function' && prefersReducedMotion()) {
        return;
    }

    if (!imgElement.dataset.originalSrc) {
        imgElement.dataset.originalSrc =
            imgElement.src;
    }

    if (hoverSlideshowTimer) {
        clearTimeout(hoverSlideshowTimer);
        hoverSlideshowTimer = null;
    }
    if (hoverSlideshowInterval) {
        clearInterval(hoverSlideshowInterval);
        hoverSlideshowInterval = null;
    }

    const hoverToken = String((Number(imgElement.dataset.hoverToken) || 0) + 1);
    imgElement.dataset.hoverToken = hoverToken;
    imgElement.dataset.isHovered = 'true';
    movieId = safeMovieId;

    const isHoverCurrent = () =>
        imgElement.dataset.isHovered === 'true' &&
        imgElement.dataset.hoverToken === hoverToken;

    hoverSlideshowTimer = setTimeout(async () => {
        if (!isHoverCurrent()) return;
        imgElement.style.transition = "none";

        let images = [imgElement.src];

        if (movieId) {
            if (!window.movieImagesCache) window.movieImagesCache = {};
            const item = typeof getCachedMedia === 'function'
                ? getCachedMedia(movieId, mediaType)
                : window.movieCache[movieId];
            const type = normalizeMediaType(mediaType) || normalizeMediaType(item?.media_type, 'movie');
            const imageCacheKey = `${type}:${movieId}`;
            if (!window.movieImagesCache[imageCacheKey]) {
                try {
                    const res = await fetch(`${BASE_URL}/${type}/${movieId}/images`);
                    if (!isHoverCurrent()) return;
                    if (!res.ok) return;
                    const data = await res.json();
                    if (!isHoverCurrent()) return;
                    const hoverBackdropBase = getSizedTmdbImageBase('w780', BACKDROP_BASE);
                    const extraImages =
                        (data.backdrops || [])
                            .slice(0, 5)
                            .map(backdrop =>
                                getSafeTmdbImageUrl(
                                    backdrop?.file_path,
                                    hoverBackdropBase,
                                    null
                                )
                            )
                            .filter(Boolean);
                    if (extraImages.length > 0) {
                        images = extraImages;
                    }
                    window.movieImagesCache[imageCacheKey] = images;
                } catch (e) {}
            } else {
                images = window.movieImagesCache[imageCacheKey];
            }
        }

        if (!isHoverCurrent()) return;

        if (images.length > 0) {
            imgElement.style.objectFit = 'contain';
            imgElement.style.backgroundColor = 'black';
            let index = 0;
            imgElement.src = images[index];
            if (images.length > 1) {
                if (!isHoverCurrent()) return;
                if (hoverSlideshowInterval) {
                    clearInterval(hoverSlideshowInterval);
                    hoverSlideshowInterval = null;
                }
                const intervalId = setInterval(() => {
                    if (!isHoverCurrent()) {
                        clearInterval(intervalId);
                        if (hoverSlideshowInterval === intervalId) {
                            hoverSlideshowInterval = null;
                        }
                        return;
                    }
                    index = (index + 1) % images.length;
                    imgElement.src = images[index];
                }, 1500);
                hoverSlideshowInterval = intervalId;
            }
        }
    }, 600); // 600ms hover delay
}


function stopHoverSlideshow(imgElement) {
    if (!imgElement) return;

    imgElement.dataset.isHovered =
        'false';
    imgElement.dataset.hoverToken =
        String((Number(imgElement.dataset.hoverToken) || 0) + 1);

    if (hoverSlideshowTimer) {
        clearTimeout(
            hoverSlideshowTimer
        );

        hoverSlideshowTimer = null;
    }

    if (hoverSlideshowInterval) {
        clearInterval(
            hoverSlideshowInterval
        );

        hoverSlideshowInterval = null;
    }

    const originalSrc =
        imgElement.dataset.originalSrc;

    if (originalSrc) {
        imgElement.src =
            originalSrc;
    }

    imgElement.style.transition =
        'transform 0.3s ease';

    imgElement.style.objectFit =
        'cover';

    imgElement.style.backgroundColor =
        'transparent';
}


// =========================================
// MOBILE HAMBURGER MENU
// =========================================
function syncMobileMenuA11y() {
    const menuToggle = document.getElementById('mobile-menu');
    const navLinks = document.querySelector('.nav-links');
    if (!navLinks) return;
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth <= 768;
    const isActive = Boolean(menuToggle && menuToggle.classList.contains('active') && navLinks.classList.contains('active'));
    if (isMobileViewport && !isActive) {
        navLinks.inert = true;
        navLinks.setAttribute('aria-hidden', 'true');
    } else {
        navLinks.inert = false;
        navLinks.removeAttribute('aria-hidden');
    }
}

function toggleMobileMenu() {
    const menuToggle = document.getElementById('mobile-menu');
    const navLinks = document.querySelector('.nav-links');
    if (menuToggle && navLinks) {
        const isActive = menuToggle.classList.toggle('active');
        navLinks.classList.toggle('active', isActive);
        menuToggle.setAttribute('aria-expanded', isActive ? 'true' : 'false');
        syncMobileMenuA11y();
    }
}

function closeMobileMenu(restoreFocus = true) {
    const menuToggle = document.getElementById('mobile-menu');
    const navLinks = document.querySelector('.nav-links');
    if (menuToggle && menuToggle.classList.contains('active')) {
        menuToggle.classList.remove('active');
        menuToggle.setAttribute('aria-expanded', 'false');
        if (navLinks) navLinks.classList.remove('active');
        syncMobileMenuA11y();
        if (restoreFocus) menuToggle.focus();
    } else {
        syncMobileMenuA11y();
    }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', syncMobileMenuA11y);
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', syncMobileMenuA11y);
    } else {
        syncMobileMenuA11y();
    }
}

// Close mobile menu when a nav link is clicked
document.querySelectorAll('.nav-links li a, .nav-links li button').forEach(link => {
    link.addEventListener('click', () => {
        closeMobileMenu(false);
    });
});

// =========================================
// CUSTOM SELECTS INITIALIZATION
// =========================================
function closeCustomSelectDropdown(wrapperElem, focusTrigger = false) {
    if (!wrapperElem) return;
    wrapperElem.classList.remove('open');
    const trigger = wrapperElem.querySelector('.custom-select-trigger');
    if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
        trigger.removeAttribute('aria-activedescendant');
        if (focusTrigger) {
            trigger.focus();
        }
    }
    wrapperElem.querySelectorAll('.custom-option').forEach(o => o.classList.remove('active-focus'));
}

document.addEventListener('DOMContentLoaded', () => {
    const selects = document.querySelectorAll('select.premium-dropdown, select.premium-city-select, select.modern-select');
    selects.forEach((select, selectIdx) => {
        if (select.classList.contains('custom-select-hidden')) return;

        select.classList.add('custom-select-hidden');
        select.setAttribute('aria-hidden', 'true');
        select.setAttribute('tabindex', '-1');

        const wrapper = document.createElement('div');
        wrapper.className = 'custom-select-container';
        if (select.style.width === '100%' || select.classList.contains('modern-select')) wrapper.classList.add('full-width');

        const selectId = select.id || ('select-auto-' + selectIdx);
        const labelId = 'custom-label-' + selectId;
        const valId = 'custom-val-' + selectId;
        const listboxId = 'custom-listbox-' + selectId;
        const triggerId = 'custom-trigger-' + selectId;

        const selectLabel = select.getAttribute('aria-label') || (select.labels && select.labels[0]?.textContent) || select.title || 'Filtre';

        const trigger = document.createElement('div');
        trigger.className = 'custom-select-trigger';
        trigger.id = triggerId;
        trigger.setAttribute('role', 'combobox');
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-controls', listboxId);
        trigger.setAttribute('tabindex', '0');

        const srLabel = document.createElement('span');
        srLabel.id = labelId;
        srLabel.className = 'sr-only';
        srLabel.textContent = selectLabel;

        const selectedOption = select.options[select.selectedIndex];
        let triggerText = selectedOption ? selectedOption.text : 'Seçiniz...';

        const valSpan = document.createElement('span');
        valSpan.id = valId;
        valSpan.className = 'custom-select-value';
        valSpan.textContent = String(triggerText ?? '');

        trigger.setAttribute('aria-labelledby', `${labelId} ${valId}`);
        trigger.setAttribute('aria-label', `${selectLabel}: ${valSpan.textContent}`);

        const triggerIcon = document.createElement('i');
        triggerIcon.className = 'fas fa-chevron-down';
        triggerIcon.setAttribute('aria-hidden', 'true');

        trigger.append(
            srLabel,
            valSpan,
            document.createTextNode(' '),
            triggerIcon
        );

        const optionsWrapper = document.createElement('div');
        optionsWrapper.className = 'custom-options-wrapper';
        optionsWrapper.id = listboxId;
        optionsWrapper.setAttribute('role', 'listbox');
        optionsWrapper.setAttribute('aria-label', selectLabel);
        optionsWrapper.setAttribute('tabindex', '-1');

        const customOptionList = [];

        function getVisibleOptions() {
            return customOptionList.filter(opt => opt.style.display !== 'none' && !opt.classList.contains('disabled'));
        }

        function highlightOption(opt) {
            optionsWrapper.querySelectorAll('.custom-option').forEach(o => o.classList.remove('active-focus'));
            if (opt) {
                opt.classList.add('active-focus');
                opt.scrollIntoView({ block: 'nearest' });
                trigger.setAttribute('aria-activedescendant', opt.id);
            } else {
                trigger.removeAttribute('aria-activedescendant');
            }
        }

        function openDropdown() {
            document.querySelectorAll('.custom-select-container').forEach(c => {
                if (c !== wrapper) closeCustomSelectDropdown(c);
            });
            wrapper.classList.add('open');
            trigger.setAttribute('aria-expanded', 'true');
            const sel = optionsWrapper.querySelector('.custom-option.selected');
            const visible = getVisibleOptions();
            const target = (sel && visible.includes(sel)) ? sel : visible[0];
            highlightOption(target);
        }

        function closeDropdown(focusTrigger = false) {
            closeCustomSelectDropdown(wrapper, focusTrigger);
        }

        function selectOption(customOption, shouldFocusTrigger = true) {
            const val = customOption.dataset.value;
            if (select.value !== val) {
                select.value = val;
                // EXACTLY ONCE change dispatch!
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }
            valSpan.textContent = customOption.textContent;
            trigger.setAttribute('aria-label', `${selectLabel}: ${customOption.textContent}`);
            optionsWrapper.querySelectorAll('.custom-option').forEach(opt => {
                opt.classList.remove('selected', 'active-focus');
                opt.setAttribute('aria-selected', 'false');
            });
            customOption.classList.add('selected');
            customOption.setAttribute('aria-selected', 'true');
            closeDropdown(shouldFocusTrigger);
        }

        Array.from(select.options).forEach((option, index) => {
            if (option.disabled && option.value === '') return;

            const customOption = document.createElement('div');
            customOption.className = 'custom-option';
            customOption.id = `${selectId}-opt-${index}`;
            customOption.setAttribute('role', 'option');
            customOption.setAttribute('tabindex', '-1');

            const isSelected = (index === select.selectedIndex);
            if (isSelected) customOption.classList.add('selected');
            customOption.setAttribute('aria-selected', isSelected ? 'true' : 'false');

            customOption.textContent = option.text;
            customOption.dataset.value = option.value;
            if (option.hidden) customOption.style.display = 'none';

            customOption.addEventListener('click', function(e) {
                e.stopPropagation();
                selectOption(this, false);
            });

            optionsWrapper.appendChild(customOption);
            customOptionList.push(customOption);
        });

        trigger.addEventListener('click', function(e) {
            e.stopPropagation();
            if (wrapper.classList.contains('open')) {
                closeDropdown(false);
            } else {
                openDropdown();
            }
        });

        trigger.addEventListener('keydown', function(e) {
            const isOpen = wrapper.classList.contains('open');
            const visible = getVisibleOptions();
            const currentFocus = optionsWrapper.querySelector('.custom-option.active-focus');
            let currentIndex = visible.indexOf(currentFocus);

            if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                if (isOpen) {
                    if (currentFocus) {
                        selectOption(currentFocus, true);
                    } else {
                        closeDropdown(true);
                    }
                } else {
                    openDropdown();
                }
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!isOpen) {
                    openDropdown();
                } else {
                    const nextIdx = (currentIndex + 1 < visible.length) ? currentIndex + 1 : 0;
                    highlightOption(visible[nextIdx]);
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (!isOpen) {
                    openDropdown();
                } else {
                    const prevIdx = (currentIndex - 1 >= 0) ? currentIndex - 1 : visible.length - 1;
                    highlightOption(visible[prevIdx]);
                }
            } else if (e.key === 'Home') {
                if (isOpen) {
                    e.preventDefault();
                    if (visible.length > 0) highlightOption(visible[0]);
                }
            } else if (e.key === 'End') {
                if (isOpen) {
                    e.preventDefault();
                    if (visible.length > 0) highlightOption(visible[visible.length - 1]);
                }
            } else if (e.key === 'Escape') {
                if (isOpen) {
                    e.preventDefault();
                    e.stopPropagation();
                    closeDropdown(true);
                }
            } else if (e.key === 'Tab') {
                if (isOpen) {
                    // Allow natural tab progression, just close popup
                    closeDropdown(false);
                }
            }
        });

        select.addEventListener('change', () => {
            const currentOpt = select.options[select.selectedIndex];
            if (currentOpt) {
                valSpan.textContent = currentOpt.text;
                trigger.setAttribute('aria-label', `${selectLabel}: ${currentOpt.text}`);
                optionsWrapper.querySelectorAll('.custom-option').forEach(opt => {
                    const isMatch = (opt.dataset.value === currentOpt.value);
                    opt.classList.toggle('selected', isMatch);
                    opt.setAttribute('aria-selected', isMatch ? 'true' : 'false');
                });
            }
        });

        wrapper.appendChild(trigger);
        wrapper.appendChild(optionsWrapper);
        select.parentNode.insertBefore(wrapper, select.nextSibling);
    });

    document.addEventListener('click', (e) => {
        document.querySelectorAll('.custom-select-container').forEach(c => {
            if (!c.contains(e.target)) {
                closeCustomSelectDropdown(c);
            }
        });
    });
});

// =========================================
// ACCESSIBILITY HELPERS (REDUCED MOTION & ANNOUNCER)
// =========================================
function prefersReducedMotion() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
window.prefersReducedMotion = prefersReducedMotion;

function setActiveNavCurrent(activeLink) {
    document.querySelectorAll('.nav-links a').forEach(link => {
        const isCurrent = Boolean(activeLink && link === activeLink);
        link.classList.toggle('active', isCurrent);
        if (isCurrent) {
            link.setAttribute('aria-current', 'page');
        } else {
            link.removeAttribute('aria-current');
        }
    });
}
window.setActiveNavCurrent = setActiveNavCurrent;

function syncPressedState(button, isPressed) {
    if (!button) return;
    const pressed = Boolean(isPressed);
    button.classList.toggle('active', pressed);
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
}
window.syncPressedState = syncPressedState;

let announceA11yTimer = null;
function announceA11y(message) {
    const liveRegion = document.getElementById('a11y-live-region');
    const text = message == null ? '' : String(message).trim();
    if (liveRegion && text) {
        if (announceA11yTimer) clearTimeout(announceA11yTimer);
        liveRegion.textContent = '';
        announceA11yTimer = setTimeout(() => {
            announceA11yTimer = null;
            liveRegion.textContent = text;
        }, 100);
    }
}
window.announceA11y = announceA11y;
window.announceToScreenReader = announceA11y;

const FormValidationAria = {
    _normalizeElements(inputs) {
        if (!inputs) return [];
        const list = Array.isArray(inputs) ? inputs : [inputs];
        return list
            .map(item => (typeof item === 'string' && typeof document !== 'undefined'
                ? document.getElementById(item)
                : item))
            .filter(el => el && typeof el.getAttribute === 'function' && typeof el.setAttribute === 'function');
    },

    _resolveMessageEl(messageEl) {
        if (!messageEl) return null;
        if (typeof messageEl === 'string' && typeof document !== 'undefined') {
            return document.getElementById(messageEl);
        }
        return messageEl;
    },

    addDescribedByToken(input, tokenId) {
        if (!input || !tokenId) return;
        const id = String(tokenId).trim();
        if (!id) return;
        const current = String(input.getAttribute('aria-describedby') || '').trim();
        const tokens = current ? current.split(/\s+/).filter(Boolean) : [];
        if (!tokens.includes(id)) {
            tokens.push(id);
            input.setAttribute('aria-describedby', tokens.join(' '));
        }
    },

    removeDescribedByToken(input, tokenId) {
        if (!input || !tokenId) return;
        const id = String(tokenId).trim();
        if (!id) return;
        const current = String(input.getAttribute('aria-describedby') || '').trim();
        if (!current) return;
        const tokens = current.split(/\s+/).filter(token => token && token !== id);
        if (tokens.length > 0) {
            input.setAttribute('aria-describedby', tokens.join(' '));
        } else {
            input.removeAttribute('aria-describedby');
        }
    },

    setMessage(messageEl, message = '', options = {}) {
        const el = this._resolveMessageEl(messageEl);
        if (!el) return null;
        el.textContent = String(message ?? '');
        if (typeof options.hidden === 'boolean') {
            el.hidden = options.hidden;
        }
        if (options.state !== undefined && el.dataset) {
            el.dataset.state = options.state;
        }
        return el;
    },

    setInvalid(inputs, messageEl, message, options = {}) {
        const elements = this._normalizeElements(inputs);
        const resolvedMessageEl = this._resolveMessageEl(messageEl);
        const errorId = options.errorId || resolvedMessageEl?.id || (typeof messageEl === 'string' ? messageEl : '');

        if (resolvedMessageEl && message !== undefined) {
            const msgOptions = {};
            if (typeof options.hidden === 'boolean') {
                msgOptions.hidden = options.hidden;
            } else if (options.toggleHidden) {
                msgOptions.hidden = false;
            }
            if (options.state !== undefined) {
                msgOptions.state = options.state;
            }
            this.setMessage(resolvedMessageEl, message, msgOptions);
        }

        elements.forEach(input => {
            input.setAttribute('aria-invalid', 'true');
            if (errorId) {
                this.addDescribedByToken(input, errorId);
            }
        });
    },

    clearInvalid(inputs, messageEl, options = {}) {
        const elements = this._normalizeElements(inputs);
        const resolvedMessageEl = this._resolveMessageEl(messageEl);
        const errorId = options.errorId || resolvedMessageEl?.id || (typeof messageEl === 'string' ? messageEl : '');

        elements.forEach(input => {
            input.removeAttribute('aria-invalid');
            if (errorId) {
                this.removeDescribedByToken(input, errorId);
            }
        });

        if (resolvedMessageEl && options.clearMessage) {
            const msgOptions = {};
            if (typeof options.hidden === 'boolean') {
                msgOptions.hidden = options.hidden;
            } else if (options.toggleHidden) {
                msgOptions.hidden = true;
            }
            if (options.state !== undefined) {
                msgOptions.state = options.state;
            }
            this.setMessage(resolvedMessageEl, options.message ?? '', msgOptions);
        }
    }
};
window.FormValidationAria = FormValidationAria;

function buildContextualAriaLabel(visibleLabel, context) {
    const label = String(visibleLabel ?? '').trim();
    const detail = String(context ?? '').trim();
    if (!label) return detail;
    if (!detail) return label;
    return `${label}: ${detail}`;
}
if (typeof window !== 'undefined') {
    window.buildContextualAriaLabel = buildContextualAriaLabel;
}

// =========================================
// MODAL MANAGER & LIFECYCLE (SPRINT 4)
// =========================================
const ModalManager = {
    stack: [],
    externalOriginTrigger: null,
    FOCUSABLE_SELECTOR: 'button:not([disabled]), [href]:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe:not([tabindex="-1"]), summary, [tabindex]:not([tabindex="-1"])',

    hasActiveModal() {
        return this.stack.length > 0;
    },

    getTopModal() {
        return this.stack.length > 0 ? this.stack[this.stack.length - 1] : null;
    },

    isModalOpen(modalElem) {
        if (!modalElem) return false;
        return this.stack.some(entry => entry.element === modalElem || entry.id === modalElem.id || entry.id === modalElem);
    },

    openModal(modalElem, triggerElem = null, options = null) {
        if (!modalElem) return;

        const trigger = triggerElem || document.activeElement;
        const onClose = typeof options?.onClose === 'function' ? options.onClose : null;

        if (modalElem.id === 'details-modal') {
            if (!this.externalOriginTrigger || (trigger && !modalElem.contains(trigger))) {
                this.externalOriginTrigger = trigger;
            }
        }

        const previousTop = this.getTopModal();
        if (previousTop && previousTop.element !== modalElem) {
            if (previousTop.element.contains(document.activeElement)) {
                document.activeElement.blur();
            }
            previousTop.element.setAttribute('aria-hidden', 'true');
            previousTop.element.classList.add('modal-underlay');
            if (!(modalElem.id === 'trailer-modal' && modalElem.classList.contains('pip-mode'))) {
                previousTop.element.inert = true;
            }
        }

        const existingIdx = this.stack.findIndex(entry => entry.element === modalElem);
        if (existingIdx !== -1) {
            this.stack.splice(existingIdx, 1);
        }

        this.stack.push({
            id: modalElem.id,
            element: modalElem,
            trigger: trigger,
            onClose: onClose
        });

        modalElem.style.removeProperty('display');
        modalElem.classList.add('active');
        modalElem.classList.remove('modal-underlay');
        modalElem.removeAttribute('aria-hidden');
        modalElem.inert = false;

        if (this.stack.length === 1) {
            const main = document.getElementById('main-content');
            if (main) main.inert = true;
            const navbar = document.querySelector('.navbar');
            if (navbar) navbar.inert = true;
            const footer = document.querySelector('.site-footer');
            if (footer) footer.inert = true;
            const advancedPanel = document.getElementById('advanced-search-panel');
            if (advancedPanel) advancedPanel.inert = true;
            document.body.style.overflow = 'hidden';
        }

        setTimeout(() => {
            if (modalElem.contains(document.activeElement) && document.activeElement !== modalElem) {
                return;
            }
            const closeBtn = modalElem.querySelector('.close-btn');
            if (closeBtn && typeof closeBtn.focus === 'function') {
                closeBtn.focus({ preventScroll: true });
            } else {
                const focusable = Array.from(modalElem.querySelectorAll(
                    this.FOCUSABLE_SELECTOR
                )).filter(el => !el.closest('[inert]'));
                if (focusable.length > 0) {
                    focusable[0].focus({ preventScroll: true });
                }
            }
        }, 50);
    },

    closeModal(modalElem, options = false) {
        if (!modalElem) return;

        const skipFocusRestore = (typeof options === 'boolean') ? options : Boolean(options?.skipFocusRestore);

        const index = this.stack.findIndex(entry => entry.element === modalElem);
        const entry = (index !== -1) ? this.stack.splice(index, 1)[0] : null;

        modalElem.classList.remove('active');
        modalElem.classList.remove('modal-underlay');
        modalElem.setAttribute('aria-hidden', 'true');
        modalElem.inert = true;
        modalElem.style.removeProperty('display');

        const top = this.getTopModal();
        if (top) {
            top.element.classList.remove('modal-underlay');
            top.element.removeAttribute('aria-hidden');
            if (modalElem.contains(document.activeElement)) { document.activeElement.blur(); }
            top.element.inert = false;
            if (!skipFocusRestore) {
                if (entry && entry.trigger && top.element.contains(entry.trigger)) {
                    entry.trigger.focus();
                } else {
                    const closeBtn = top.element.querySelector('.close-btn');
                    if (closeBtn) closeBtn.focus();
                }
            }
        } else {
            const main = document.getElementById('main-content');
            if (main) main.inert = false;
            const navbar = document.querySelector('.navbar');
            if (navbar) navbar.inert = false;
            const footer = document.querySelector('.site-footer');
            if (footer) footer.inert = false;
            const advancedPanel = document.getElementById('advanced-search-panel');
            if (advancedPanel) advancedPanel.inert = false;
            document.body.style.overflow = 'auto';

            if (modalElem.contains(document.activeElement)) { document.activeElement.blur(); }

            if (!skipFocusRestore) {
                let targetTrigger = this.externalOriginTrigger || entry?.trigger;
                if (targetTrigger && !document.contains(targetTrigger)) {
                    const activeSection = document.querySelector('.tab-content.active-tab') || document.getElementById('main-content') || document;
                    if (targetTrigger.id) {
                        targetTrigger = document.getElementById(targetTrigger.id) || targetTrigger;
                    } else if (targetTrigger.getAttribute && targetTrigger.getAttribute('aria-label')) {
                        try {
                            targetTrigger = activeSection.querySelector(`[aria-label="${CSS.escape(targetTrigger.getAttribute('aria-label'))}"]`) || targetTrigger;
                        } catch(e) {}
                    } else if (targetTrigger.className) {
                        try {
                            const sel = '.' + targetTrigger.className.trim().split(/\s+/).join('.');
                            targetTrigger = activeSection.querySelector(sel) || targetTrigger;
                        } catch(e) {}
                    }
                }
                if (targetTrigger && typeof targetTrigger.focus === 'function' && document.contains(targetTrigger)) {
                    if (targetTrigger.offsetParent !== null || targetTrigger.getClientRects().length > 0) {
                        targetTrigger.focus();
                    } else {
                        setTimeout(() => {
                            if (document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement) {
                                return;
                            }
                            if (targetTrigger && document.contains(targetTrigger) && typeof targetTrigger.focus === 'function') {
                                targetTrigger.focus();
                            }
                        }, 50);
                    }
                }
            }
            this.externalOriginTrigger = null;
        }
    },

    closeAll({ except = [], skipFocusRestore = true } = {}) {
        const exceptList = Array.isArray(except)
            ? except
            : (except && typeof except[Symbol.iterator] === 'function' ? Array.from(except) : [except]);
        const exceptIds = new Set();
        const exceptElements = new Set();

        for (const item of exceptList) {
            if (!item) continue;
            if (typeof item === 'string') {
                exceptIds.add(item);
            } else {
                exceptElements.add(item);
                if (item.id) exceptIds.add(item.id);
            }
        }

        const isPreserved = (entryOrEl) => {
            if (!entryOrEl) return false;
            const el = entryOrEl.element || entryOrEl;
            const id = entryOrEl.id || el?.id || '';
            return exceptElements.has(el) || (id && exceptIds.has(id));
        };

        const snapshot = [...this.stack].reverse();
        for (const entry of snapshot) {
            if (isPreserved(entry)) continue;
            if (typeof entry.onClose === 'function') {
                try {
                    entry.onClose(entry.element);
                } catch (e) {}
            }
            this.closeModal(entry.element, { skipFocusRestore });
        }

        if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
            document.querySelectorAll('.modal.active').forEach(modalEl => {
                if (isPreserved(modalEl)) return;
                modalEl.classList.remove('active');
                modalEl.classList.remove('modal-underlay');
                modalEl.setAttribute('aria-hidden', 'true');
                modalEl.inert = true;
                modalEl.style.removeProperty('display');
            });
        }

        if (!this.hasActiveModal() && typeof document !== 'undefined') {
            const main = document.getElementById('main-content');
            if (main) main.inert = false;
            const navbar = document.querySelector('.navbar');
            if (navbar) navbar.inert = false;
            const footer = document.querySelector('.site-footer');
            if (footer) footer.inert = false;
            const advancedPanel = document.getElementById('advanced-search-panel');
            if (advancedPanel) advancedPanel.inert = false;
            if (document.body) document.body.style.overflow = 'auto';
        }
    },

    handleKeydown(e) {
        if (e.key === 'Tab') {
            const top = this.getTopModal();
            if (!top) return;

            if (top.id === 'trailer-modal' && top.element.classList.contains('pip-mode')) {
                return;
            }

            const focusable = Array.from(top.element.querySelectorAll(
                this.FOCUSABLE_SELECTOR
            )).filter(el => !el.closest('[inert]') && (el.offsetParent !== null || el === document.activeElement));

            if (focusable.length === 0) {
                e.preventDefault();
                return;
            }

            const firstEl = focusable[0];
            const lastEl = focusable[focusable.length - 1];

            if (e.shiftKey) {
                if (document.activeElement === firstEl || !top.element.contains(document.activeElement)) {
                    e.preventDefault();
                    lastEl.focus();
                }
            } else {
                if (document.activeElement === lastEl || !top.element.contains(document.activeElement)) {
                    e.preventDefault();
                    firstEl.focus();
                }
            }
        }
    }
};

function makeScrollable(container) {
    if (!container || container.dataset.isScrollable) return;
    container.dataset.isScrollable = "true";

    let isDown = false;
    let startX;
    let scrollLeft;
    let isDragging = false;

    container.addEventListener('mousedown', (e) => {
        isDown = true;
        isDragging = false;
        container.classList.add('active');
        startX = e.pageX - container.offsetLeft;
        scrollLeft = container.scrollLeft;
    });
    container.addEventListener('mouseleave', () => {
        isDown = false;
        container.classList.remove('active');
    });
    container.addEventListener('mouseup', () => {
        isDown = false;
        container.classList.remove('active');
    });
    container.addEventListener('mousemove', (e) => {
        if (!isDown) return;
        e.preventDefault();
        const x = e.pageX - container.offsetLeft;
        const walk = (x - startX) * 2;
        if (Math.abs(walk) > 5) isDragging = true;
        container.scrollLeft = scrollLeft - walk;
    });
    container.addEventListener('click', (e) => {
        if (isDragging) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);
}

// =========================================
// Sürükle Bırak Kaydırma (Drag to Scroll)
// =========================================
let isDown = false;
let startX;
let scrollLeft;
let slider = null;

document.addEventListener('mousedown', (e) => {
    const target = e.target.closest('.cast-list') || e.target.closest('.collection-list') || e.target.closest('#recently-viewed-grid');
    if (!target || target.dataset.isScrollable === "true") return;
    
    isDown = true;
    slider = target;
    slider.classList.add('active');
    startX = e.pageX - slider.offsetLeft;
    scrollLeft = slider.scrollLeft;
});

document.addEventListener('mouseleave', () => {
    isDown = false;
    if(slider) slider.classList.remove('active');
});

document.addEventListener('mouseup', () => {
    isDown = false;
    if(slider) slider.classList.remove('active');
});

document.addEventListener('mousemove', (e) => {
    if (!isDown || !slider) return;
    e.preventDefault();
    const x = e.pageX - slider.offsetLeft;
    const walk = (x - startX) * 2; // Scroll-fast
    slider.scrollLeft = scrollLeft - walk;
});

function createMovieAbortError() {
    const err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    return err;
}

function runWithSharedInflight(inflightMap, key, signal, fetcher) {
    if (signal?.aborted) {
        return Promise.reject(createMovieAbortError());
    }

    let entry = inflightMap.get(key);
    if (!entry || entry.controller?.signal?.aborted) {
        const controller =
            typeof AbortController === 'function'
                ? new AbortController()
                : null;
        entry = {
            subscribers: 0,
            controller,
            promise: null
        };
        entry.promise = Promise.resolve()
            .then(() => fetcher(controller ? controller.signal : undefined))
            .finally(() => {
                if (inflightMap.get(key) === entry) {
                    inflightMap.delete(key);
                }
            });
        inflightMap.set(key, entry);
    }

    entry.subscribers += 1;

    if (!signal) {
        return entry.promise.finally(() => {
            entry.subscribers = Math.max(0, entry.subscribers - 1);
        });
    }

    return new Promise((resolve, reject) => {
        let settled = false;

        const onAbort = () => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', onAbort);
            entry.subscribers = Math.max(0, entry.subscribers - 1);
            if (entry.subscribers === 0 && entry.controller) {
                if (inflightMap.get(key) === entry) {
                    inflightMap.delete(key);
                }
                entry.controller.abort();
            }
            reject(createMovieAbortError());
        };

        signal.addEventListener('abort', onAbort, { once: true });

        entry.promise.then(
            result => {
                if (settled) return;
                settled = true;
                signal.removeEventListener('abort', onAbort);
                entry.subscribers = Math.max(0, entry.subscribers - 1);
                resolve(result);
            },
            error => {
                if (settled) return;
                settled = true;
                signal.removeEventListener('abort', onAbort);
                entry.subscribers = Math.max(0, entry.subscribers - 1);
                reject(error);
            }
        );
    });
}

if (typeof window !== 'undefined') {
    window.ModalManager = ModalManager;
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', (e) => ModalManager.handleKeydown(e));
}
