// =========================================
// API Ayarları
// =========================================






// =========================================
// ROUTER SYSTEM (HASH ROUTING)
// =========================================


document.addEventListener('DOMContentLoaded', () => {
    if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: 'auto' });
    }
});

(function initExternalBootstrap() {
    const faLink = document.getElementById('font-awesome-stylesheet');
    if (faLink) {
        const activateFa = () => {
            faLink.media = 'all';
        };
        faLink.addEventListener('load', activateFa, { once: true });
        if (faLink.sheet || document.readyState === 'complete') {
            activateFa();
        } else {
            window.addEventListener('load', activateFa, { once: true });
        }
    }

    if ('serviceWorker' in navigator) {
        const registerSw = () => {
            navigator.serviceWorker.register('/service-worker.js')
                .then(() => console.log('Service Worker registered'))
                .catch(err => console.log('Service Worker error', err));
        };
        if (document.readyState === 'complete') {
            registerSw();
        } else {
            window.addEventListener('load', registerSw, { once: true });
        }
    }
})();

function initDelegatedUiListeners() {
    const parseNumericAttr = (value) => {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : value;
    };

    document.addEventListener('click', (e) => {
        if (!(e.target instanceof Element)) return;

        const stopEl = e.target.closest('[data-stop-propagation="true"]');
        if (stopEl) {
            e.stopPropagation();
        }

        const actionEl = e.target.closest('[data-action]');
        if (actionEl) {
            const action = actionEl.dataset.action;
            switch (action) {
                case 'navigate-home':
                    navigate('home');
                    return;
                case 'navigate-platform':
                    if (typeof navigate === 'function') navigate('platform');
                    return;
                case 'toggle-mobile-menu':
                    toggleMobileMenu();
                    return;
                case 'switch-tab':
                    switchTab(e, actionEl.dataset.tab);
                    return;
                case 'toggle-theme':
                    toggleTheme();
                    return;
                case 'search-movie':
                    searchMovie(true);
                    return;
                case 'surprise-me':
                    surpriseMe();
                    return;
                case 'platform-provider':
                    handlePlatformButtonClick(parseNumericAttr(actionEl.dataset.providerId));
                    return;
                case 'toggle-my-platforms-filter':
                    toggleMyPlatformsFilter();
                    return;
                case 'toggle-my-platforms-picker':
                    toggleMyPlatformsPicker();
                    return;
                case 'toggle-subscribed-provider':
                    toggleSubscribedProvider(parseNumericAttr(actionEl.dataset.providerId));
                    return;
                case 'toggle-advanced-search':
                    toggleAdvancedSearch();
                    return;
                case 'switch-view-mode':
                    switchViewMode(actionEl.dataset.viewMode);
                    return;
                case 'load-more-results':
                    loadMoreResults();
                    return;
                case 'open-profile-sync-modal':
                    openProfileSyncModal();
                    return;
                case 'switch-profile-tab':
                    switchProfileTab(actionEl.dataset.profileTab, actionEl);
                    return;
                case 'share-watchlist-quick':
                    shareWatchlistQuick();
                    return;
                case 'open-share-list-builder':
                    openShareListBuilder();
                    return;
                case 'pick-random-from-watchlist':
                    pickRandomFromWatchlist();
                    return;
                case 'switch-game-tab':
                    switchGameTab(actionEl.dataset.gameTab, actionEl);
                    return;
                case 'start-new-game':
                    startNewGame();
                    return;
                case 'find-common-movies':
                    findCommonMovies();
                    return;
                case 'add-shared-list-to-watchlist':
                    addSharedListToWatchlist();
                    return;
                case 'pick-random-from-shared-list':
                    pickRandomFromSharedList();
                    return;
                case 'copy-current-shared-list-link':
                    copyCurrentSharedListLink();
                    return;
                case 'open-share-list-builder-from-current':
                    openShareListBuilderFromCurrent();
                    return;
                case 'save-current-shared-list-to-profile':
                    saveCurrentSharedListToProfile();
                    return;
                case 'close-trailer':
                    closeTrailer(null, true);
                    return;
                case 'toggle-pip':
                    togglePiP(e);
                    return;
                case 'close-random':
                    closeRandom(null, true);
                    return;
                case 'fetch-random-movie':
                    if (actionEl.dataset.keepOpen === 'true') {
                        fetchRandomMovie(true);
                    } else {
                        fetchRandomMovie();
                    }
                    return;
                case 'close-share-list-modal':
                    closeShareListModal(null, true);
                    return;
                case 'clear-share-list-draft':
                    clearShareListDraft();
                    return;
                case 'save-built-shared-list':
                    saveBuiltSharedList();
                    return;
                case 'copy-built-shared-list-link':
                    copyBuiltSharedListLink();
                    return;
                case 'open-built-shared-list':
                    openBuiltSharedList();
                    return;
                case 'close-profile-sync-modal':
                    closeProfileSyncModal(null, true);
                    return;
                case 'close-details':
                    closeDetails(null, true);
                    return;
                case 'close-actor':
                    closeActor(null, true);
                    return;
                case 'set-media-type':
                    setMediaType(actionEl.dataset.mediaType, actionEl);
                    return;
                case 'set-genre':
                    setGenre(actionEl.dataset.genre ?? '', actionEl);
                    return;
                case 'apply-custom-year-filter':
                    applyCustomYearFilterFromInputs();
                    return;
                case 'clear-custom-year-filter':
                    applyCustomYearFilter('', '');
                    return;
                case 'reset-all-platform-filters':
                    resetAllPlatformFilters();
                    return;
                case 'toggle-watchlist':
                    toggleWatchlist(actionEl, parseNumericAttr(actionEl.dataset.mediaId), actionEl.dataset.mediaType);
                    return;
                case 'toggle-rate-menu':
                    toggleRateMenu(parseNumericAttr(actionEl.dataset.id));
                    return;
                case 'save-rating':
                    saveRating(parseNumericAttr(actionEl.dataset.id), parseNumericAttr(actionEl.dataset.rating), actionEl.dataset.type);
                    return;
                case 'remove-rating':
                    removeRating(parseNumericAttr(actionEl.dataset.id), actionEl.dataset.type);
                    return;
                case 'open-trailer':
                    openTrailer(parseNumericAttr(actionEl.dataset.id), actionEl.dataset.type);
                    return;
                case 'share-movie':
                    shareMovie(parseNumericAttr(actionEl.dataset.id), actionEl.dataset.type);
                    return;
                case 'buy-ticket':
                    buyTicket(parseNumericAttr(actionEl.dataset.id));
                    return;
                case 'open-details':
                    openDetails(parseNumericAttr(actionEl.dataset.id), actionEl.dataset.type);
                    return;
                case 'movie-link':
                    handleMovieLinkClick(e, parseNumericAttr(actionEl.dataset.id), actionEl.dataset.type);
                    return;
                default:
                    return;
            }
        }

        const backdropType = e.target.dataset?.backdropClose;
        if (backdropType) {
            switch (backdropType) {
                case 'trailer':
                    closeTrailer(e);
                    break;
                case 'random':
                    closeRandom(e);
                    break;
                case 'share-list':
                    closeShareListModal(e);
                    break;
                case 'profile-sync':
                    closeProfileSyncModal(e);
                    break;
                case 'details':
                    closeDetails(e);
                    break;
                case 'actor':
                    closeActor(e);
                    break;
                default:
                    break;
            }
        }
    });

    document.addEventListener('change', (e) => {
        if (!(e.target instanceof Element)) return;
        const changeAction = e.target.dataset?.changeAction;
        if (changeAction === 'update-city') {
            updateCity();
        } else if (changeAction === 'apply-platform-filters') {
            applyPlatformFilters();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (!(e.target instanceof Element)) return;
        const homeEl = e.target.closest('[data-action="navigate-home"]');
        if (homeEl && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            navigate('home');
        }
    });

    document.addEventListener('keypress', (e) => {
        if (!(e.target instanceof Element)) return;
        if (e.target.dataset?.enterAction === 'search-movie' && e.key === 'Enter') {
            searchMovie(true);
        }
    });

    document.addEventListener('keyup', (e) => {
        if (!(e.target instanceof Element)) return;
        const keyupAction = e.target.dataset?.keyupAction;
        if (keyupAction === 'search-input') {
            handleSearchInput(e);
        } else if (keyupAction === 'actor-autocomplete') {
            handleActorAutocomplete(e, parseNumericAttr(e.target.dataset.actorSlot));
        }
    });

    document.addEventListener('mouseenter', (e) => {
        if (!(e.target instanceof Element) || !e.target.matches('img[data-hover-prefetch="true"]')) return;
        const id = parseNumericAttr(e.target.dataset.id);
        const type = e.target.dataset.type;
        startHoverSlideshow(e.target, id, type);
        if (typeof scheduleMediaDetailPrefetch === 'function') {
            scheduleMediaDetailPrefetch(id, type);
        }
    }, true);

    document.addEventListener('mouseleave', (e) => {
        if (!(e.target instanceof Element) || !e.target.matches('img[data-hover-prefetch="true"]')) return;
        stopHoverSlideshow(e.target);
        if (typeof cancelMediaDetailPrefetch === 'function') {
            cancelMediaDetailPrefetch();
        }
    }, true);

    document.addEventListener('focusin', (e) => {
        if (!(e.target instanceof Element) || !e.target.matches('a[data-focus-prefetch="true"]')) return;
        if (typeof scheduleMediaDetailPrefetch === 'function') {
            scheduleMediaDetailPrefetch(parseNumericAttr(e.target.dataset.id), e.target.dataset.type);
        }
    });

    document.addEventListener('focusout', (e) => {
        if (!(e.target instanceof Element) || !e.target.matches('a[data-focus-prefetch="true"]')) return;
        if (typeof cancelMediaDetailPrefetch === 'function') {
            cancelMediaDetailPrefetch();
        }
    });
}

initDelegatedUiListeners();



document.addEventListener('DOMContentLoaded', () => {
    // V5 Theme check
    const isLightTheme = localStorage.getItem('theme') === 'light';
    syncThemeState(isLightTheme);
    syncMyPlatformsUi();
    
    // Load default tab
    loadGenres();
    
    // Close autocomplete when clicking outside
    
    // Close advanced search drawer when clicking outside
    document.addEventListener('click', (e) => {
        const drawer = document.getElementById('advanced-search-panel');
        const btn = document.getElementById('advanced-toggle-btn');
        if (drawer && !drawer.classList.contains('closing') && drawer.style.display === 'block' && btn) {
            const modalActive = window.ModalManager && window.ModalManager.hasActiveModal();
            if (!modalActive && !drawer.contains(e.target) && !btn.contains(e.target)) {
                toggleAdvancedSearch();
            }
        }
    });
    
    document.addEventListener('click', (e) => {
        const box = document.getElementById('autocomplete-box');
        const input = document.getElementById('searchInput');
        if (box && input && e.target !== input && e.target !== box && !box.contains(e.target)) {
            box.querySelectorAll('.suggestion-item').forEach(item => {
                item.classList.remove('active');
                item.setAttribute('aria-selected', 'false');
            });
            box.style.display = 'none';
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
        }

        [1, 2].forEach(num => {
            const aBox = document.getElementById(`actor${num}-autocomplete`);
            const aInput = document.getElementById(`actor${num}-input`);
            if (aBox && aInput && e.target !== aInput && e.target !== aBox && !aBox.contains(e.target)) {
                aBox.querySelectorAll('.suggestion-item').forEach(item => {
                    item.classList.remove('active');
                    item.setAttribute('aria-selected', 'false');
                });
                aBox.style.display = 'none';
                aInput.setAttribute('aria-expanded', 'false');
                aInput.removeAttribute('aria-activedescendant');
            }
        });
    });

    // Keyboard shortcuts (Strict Modal-First Precedence)
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            // 1. If an accessible modal is active, top-most modal takes absolute precedence
            if (window.ModalManager && window.ModalManager.hasActiveModal()) {
                const topModal = window.ModalManager.getTopModal();
                if (topModal) {
                    if (topModal.id === 'trailer-modal') {
                        closeTrailer(null, true);
                    } else if (topModal.id === 'details-modal') {
                        if (typeof closeOpenRateMenus === 'function' && closeOpenRateMenus({ container: topModal.element, restoreFocus: true })) {
                            return;
                        }
                        closeDetails(null, true);
                    } else if (topModal.id === 'random-modal') {
                        closeRandom(null, true);
                    } else if (topModal.id === 'share-list-modal') {
                        closeShareListModal(null, true);
                    } else if (topModal.id === 'actor-modal') {
                        closeActor(null, true);
                    } else if (topModal.id === 'external-import-modal') {
                        const posterPreview = document.getElementById('external-import-poster-preview');
                        if (posterPreview && !posterPreview.hidden) {
                            if (typeof dismissExternalImportPosterPreview === 'function') {
                                dismissExternalImportPosterPreview();
                            } else {
                                posterPreview.hidden = true;
                            }
                            return;
                        }
                        closeExternalImportModal(null, true);
                    } else if (topModal.id === 'profile-sync-modal') {
                        closeProfileSyncModal(null, true);
                    } else {
                        window.ModalManager.closeModal(topModal.element);
                    }
                }
                return;
            }

            // 2. Background UI Escape handling (only when NO modal is active)
            // 2a. Any open custom select
            const openCustomSelect = document.querySelector('.custom-select-container.open');
            if (openCustomSelect) {
                if (typeof closeCustomSelectDropdown === 'function') {
                    closeCustomSelectDropdown(openCustomSelect, true);
                } else {
                    openCustomSelect.classList.remove('open');
                    const trigger = openCustomSelect.querySelector('.custom-select-trigger');
                    if (trigger) {
                        trigger.setAttribute('aria-expanded', 'false');
                        trigger.focus();
                    }
                }
                return;
            }

            // 2b. Any open autocomplete suggestions
            let closedAutocomplete = false;
            const searchBox = document.getElementById('autocomplete-box');
            if (searchBox && searchBox.style.display !== 'none') {
                if (typeof closeSearchAutocomplete === 'function') {
                    closeSearchAutocomplete();
                } else {
                    searchBox.style.display = 'none';
                    const sInput = document.getElementById('searchInput');
                    if (sInput) {
                        sInput.setAttribute('aria-expanded', 'false');
                        sInput.removeAttribute('aria-activedescendant');
                    }
                }
                closedAutocomplete = true;
            }
            [1, 2].forEach(num => {
                const aBox = document.getElementById(`actor${num}-autocomplete`);
                if (aBox && aBox.style.display !== 'none') {
                    aBox.querySelectorAll('.suggestion-item').forEach(item => {
                        item.classList.remove('active');
                        item.setAttribute('aria-selected', 'false');
                    });
                    aBox.style.display = 'none';
                    const aInput = document.getElementById(`actor${num}-input`);
                    if (aInput) {
                        aInput.setAttribute('aria-expanded', 'false');
                        aInput.removeAttribute('aria-activedescendant');
                    }
                    closedAutocomplete = true;
                }
            });
            if (closedAutocomplete) return;

            // 2c. Open mobile menu
            const navLinks = document.getElementById('nav-links') || document.querySelector('.nav-links');
            const mobileToggle = document.getElementById('mobile-menu');
            if (navLinks && navLinks.classList.contains('active')) {
                if (typeof closeMobileMenu === 'function') {
                    closeMobileMenu();
                } else {
                    navLinks.classList.remove('active');
                    if (mobileToggle) {
                        mobileToggle.classList.remove('is-active');
                        mobileToggle.setAttribute('aria-expanded', 'false');
                        mobileToggle.focus();
                    }
                }
                return;
            }

            // 2d. Open advanced search drawer
            const advancedPanel = document.getElementById('advanced-search-panel');
            const advancedBtn = document.getElementById('advanced-toggle-btn');
            if (advancedPanel && advancedPanel.style.display === 'block' && !advancedPanel.classList.contains('closing')) {
                if (typeof toggleAdvancedSearch === 'function') {
                    toggleAdvancedSearch();
                } else {
                    advancedPanel.classList.add('closing');
                    if (advancedBtn) {
                        advancedBtn.setAttribute('aria-expanded', 'false');
                        advancedBtn.classList.remove('active');
                        advancedBtn.focus();
                    }
                    setTimeout(() => {
                        advancedPanel.style.display = 'none';
                        advancedPanel.classList.remove('closing');
                    }, 300);
                }
                return;
            }
        }
    });

    // Parallax scroll effect for navbar
    window.addEventListener('scroll', () => {
        const scrolled = window.scrollY;
        const navbar = document.querySelector('.navbar');
        if (navbar) {
            navbar.classList.toggle('scrolled', scrolled > 50);
        }
    });

    // Initialize Router
    window.addEventListener("hashchange", handleRoute);
    window.addEventListener("popstate", handleRoute);
    
    const currentState = history.state || {};
    if (!currentState.filmRehberiRouter) {
        history.replaceState(
            {
                ...currentState,
                filmRehberiRouter: { index: 0 }
            },
            "",
            window.location.href
        );
    }
    
    handleRoute();

    // Infinite Scroll Implementation
    const loadMoreBtn = document.getElementById('loadMoreBtn');
    if (loadMoreBtn) {
        const observer = new IntersectionObserver((entries) => {
            if (entries[0].isIntersecting && loadMoreBtn.style.display !== 'none') {
                loadMoreResults();
            }
        }, { rootMargin: '200px' });
        observer.observe(loadMoreBtn);
        // Hide button visually and remove from keyboard tab order while keeping layout box for observer
        loadMoreBtn.setAttribute('tabindex', '-1');
        loadMoreBtn.setAttribute('aria-hidden', 'true');
        loadMoreBtn.style.opacity = '0';
        loadMoreBtn.style.pointerEvents = 'none';
        loadMoreBtn.style.height = '10px';
    }

});

const GENRES_CACHE_STORAGE_KEY = 'filmimnerede_genres_cache_v1';
const GENRES_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

async function loadGenres() {
    try {
        const normalizeGenres =
            value => {
                const genres =
                    Array.isArray(value)
                        ? value
                        : [];

                return genres
                    .map(genre => {
                        const genreId =
                            normalizeTmdbId(
                                genre?.id
                            );

                        const genreName =
                            String(
                                genre?.name ||
                                ''
                            ).trim();

                        if (
                            !genreId ||
                            !genreName
                        ) {
                            return null;
                        }

                        return {
                            id: genreId,
                            name:
                                genreName
                        };
                    })
                    .filter(Boolean);
            };

        const applyGenres = (movieGenres, tvGenres) => {
            window.genresCache = {
                movie:
                    movieGenres,
                tv:
                    tvGenres
            };

            genreMap = {};

            movieGenres.forEach(
                genre => {
                    genreMap[
                        genre.id
                    ] =
                        genre.name;
                }
            );

            tvGenres.forEach(
                genre => {
                    genreMap[
                        genre.id
                    ] =
                        genre.name;
                }
            );

            const discoverGenres =
                document.getElementById(
                    'discover-genres'
                );

            if (!discoverGenres) {
                return;
            }

            const uniqueGenres =
                new Map();

            [
                ...movieGenres,
                ...tvGenres
            ].forEach(genre => {
                if (
                    !uniqueGenres.has(
                        genre.id
                    )
                ) {
                    uniqueGenres.set(
                        genre.id,
                        genre
                    );
                }
            });

            const sortedGenres =
                Array.from(
                    uniqueGenres.values()
                )
                    .sort(
                        (a, b) =>
                            a.name.localeCompare(
                                b.name,
                                'tr'
                            )
                    );

            const fragment =
                document
                    .createDocumentFragment();

            sortedGenres.forEach(
                genre => {
                    const label =
                        document
                            .createElement(
                                'label'
                            );

                    label.className =
                        'genre-pill-checkbox';

                    const input =
                        document
                            .createElement(
                                'input'
                            );

                    input.type =
                        'checkbox';

                    input.value =
                        String(
                            genre.id
                        );

                    input.className =
                        'discover-genre-cb';

                    const text =
                        document
                            .createElement(
                                'span'
                            );

                    text.className =
                        'genre-pill-text';

                    text.textContent =
                        genre.name;

                    label.append(
                        input,
                        text
                    );

                    fragment.appendChild(
                        label
                    );
                }
            );

            discoverGenres
                .replaceChildren(
                    fragment
                );
        };

        const cachedPayload =
            typeof safeReadStorage === 'function'
                ? safeReadStorage(
                    GENRES_CACHE_STORAGE_KEY,
                    null,
                    value => (
                        Boolean(value) &&
                        typeof value === 'object' &&
                        !Array.isArray(value) &&
                        typeof value.cachedAt === 'number' &&
                        Number.isFinite(value.cachedAt) &&
                        Array.isArray(value.movie) &&
                        Array.isArray(value.tv)
                    )
                )
                : null;

        if (cachedPayload) {
            const cacheAge = Date.now() - cachedPayload.cachedAt;
            if (cacheAge >= 0 && cacheAge < GENRES_CACHE_TTL_MS) {
                const cachedMovieGenres = normalizeGenres(cachedPayload.movie);
                const cachedTvGenres = normalizeGenres(cachedPayload.tv);
                if (cachedMovieGenres.length > 0 || cachedTvGenres.length > 0) {
                    applyGenres(cachedMovieGenres, cachedTvGenres);
                    return;
                }
            }
        }

        const [
            movieRes,
            tvRes
        ] =
            await Promise.all([
                fetch(
                    `${BASE_URL}/genre/movie/list?language=tr-TR`
                ),
                fetch(
                    `${BASE_URL}/genre/tv/list?language=tr-TR`
                )
            ]);

        const movieData =
            await movieRes.json();

        const tvData =
            await tvRes.json();

        const movieGenres =
            normalizeGenres(
                movieData
                    ?.genres
            );

        const tvGenres =
            normalizeGenres(
                tvData
                    ?.genres
            );

        applyGenres(movieGenres, tvGenres);

        if (
            movieRes.ok &&
            tvRes.ok &&
            (movieGenres.length > 0 || tvGenres.length > 0) &&
            typeof safeWriteStorage === 'function'
        ) {
            safeWriteStorage(GENRES_CACHE_STORAGE_KEY, {
                cachedAt: Date.now(),
                movie: movieGenres,
                tv: tvGenres
            });
        }
    } catch (e) {
        console.error(
            'Türler çekilemedi',
            e
        );
    }
}

function switchTab(event, tabId) {
    if (event) {
        if (typeof shouldHandleLinkClickInSpa === 'function' && !shouldHandleLinkClickInSpa(event)) {
            return;
        }
        event.preventDefault();
    }
    navigate(tabId);
}

function renderSection(tabId, routeContext = null) {
    const routePage = tabId;
    if (tabId === 'home') tabId = 'now-playing';
    if (tabId === 'list') tabId = 'shared-list';

    if (tabId !== 'now-playing' && typeof stopHomeAutoScroll === 'function') {
        stopHomeAutoScroll();
    }

    if (tabId !== 'platform') resetPlatformFilterControls();
    toggleSelectVisibility('providerFilter', false);
    
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active-tab'));

    const tabEl = document.getElementById(tabId);
    if(tabEl) tabEl.classList.add('active-tab');
    
    const link = tabId === 'not-found'
        ? null
        : document.querySelector(`.nav-links a[data-tab="${tabId}"]`);
    if (typeof setActiveNavCurrent === 'function') {
        setActiveNavCurrent(link);
    } else {
        document.querySelectorAll('.nav-links a').forEach(nav => {
            const isCurrent = Boolean(link && nav === link);
            nav.classList.toggle('active', isCurrent);
            if (isCurrent) nav.setAttribute('aria-current', 'page');
            else nav.removeAttribute('aria-current');
        });
    }

    if (tabId === 'now-playing') {
        loadNowPlaying(routeContext, routePage);
        loadTrendingActors(routeContext, routePage);
        loadCuratedCollections(routeContext, routePage);
    } else if (tabId === 'vizyon') {
        loadUpcomingMovies(routeContext);
    } else if (tabId === 'platform') {
        const top10Grid =
            document.getElementById(
                'top10-grid'
            );

        if (
            top10Grid &&
            !top10Grid.querySelector(
                '.top10-card'
            )
        ) {
            loadTop10Trending(
                routeContext,
                routePage
            );
        }

        resetPlatformView(
            routeContext
        );
        if (typeof loadRuntimeScript === 'function') {
            loadRuntimeScript('misc').catch(err => {
                console.error('Yardımcı modül yüklenemedi:', err);
            });
        }
    } else if (tabId === 'profile') {
        const runProfile = () => {
            if (routeContext && typeof isRouteContextCurrent === 'function' && !isRouteContextCurrent(routeContext, 'profile')) {
                return;
            }
            if (typeof loadProfile === 'function') {
                loadProfile(routeContext);
            }
        };
        if (typeof isRuntimeScriptLoaded === 'function' && isRuntimeScriptLoaded('profile')) {
            runProfile();
        } else if (typeof loadRuntimeScript === 'function') {
            loadRuntimeScript('profile').then(runProfile).catch(err => {
                console.error('Profil modülü yüklenemedi:', err);
                showRuntimeLoadError('Profil yüklenemedi.', routeContext, 'profile');
            });
        } else {
            runProfile();
        }
        // Sıralı yürütüldüğü için profile.js'ten sonra istenir; profili geciktirmez
        if (typeof loadRuntimeScript === 'function') {
            loadRuntimeScript('importer').catch(err => {
                console.error('İçe aktarma modülü yüklenemedi:', err);
                showRuntimeLoadError('İçe aktarma aracı yüklenemedi.', routeContext, 'profile');
            });
        }
    } else if (tabId === 'shared-list') {
        const runSharedList = () => {
            if (routeContext && typeof isRouteContextCurrent === 'function' && !isRouteContextCurrent(routeContext, 'list')) {
                return;
            }
            if (typeof loadSharedList === 'function') {
                loadSharedList(routeContext);
            }
        };
        if (typeof isRuntimeScriptLoaded === 'function' && isRuntimeScriptLoaded('profile')) {
            runSharedList();
        } else if (typeof loadRuntimeScript === 'function') {
            loadRuntimeScript('profile').then(runSharedList).catch(err => {
                console.error('Paylaşılan liste modülü yüklenemedi:', err);
                showRuntimeLoadError('Seçki yüklenemedi.', routeContext, 'list');
            });
        } else {
            runSharedList();
        }
    } else if (tabId === 'imax') {
        const runImax = () => {
            if (routeContext && typeof isRouteContextCurrent === 'function' && !isRouteContextCurrent(routeContext, 'imax')) {
                return;
            }
            if (typeof loadImaxMap === 'function') {
                loadImaxMap();
            }
        };
        if (typeof isRuntimeScriptLoaded === 'function' && isRuntimeScriptLoaded('misc')) {
            runImax();
        } else if (typeof loadRuntimeScript === 'function') {
            loadRuntimeScript('misc').then(runImax).catch(err => {
                console.error('IMAX harita modülü yüklenemedi:', err);
                showRuntimeLoadError('IMAX haritası yüklenemedi.', routeContext, 'imax');
            });
        } else {
            runImax();
        }
    } else if (tabId === 'games') {
        if (typeof loadRuntimeScript === 'function') {
            Promise.all([loadRuntimeScript('misc'), loadRuntimeScript('actor')]).catch(err => {
                console.error('Oyunlar modülü yüklenemedi:', err);
                showRuntimeLoadError('Oyunlar yüklenemedi.', routeContext, 'games');
            });
        }
    }
}


























// =========================================
// AKILLI NER ALGORTMASI (Puanlananlara Gre)
// =========================================



