let imaxMapLoadPromise = null;

async function loadImaxMap() {
    const container = document.getElementById('imax-map-container');
    if (!container || container.dataset.loaded === 'true') return;
    if (imaxMapLoadPromise) return imaxMapLoadPromise;

    imaxMapLoadPromise = (async () => {
        try {
            const response = await fetch('/turkey-inline.svg');
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const svgText = await response.text();
            const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
            const svgEl = doc?.documentElement;
            if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
                throw new Error('Geçersiz SVG içeriği');
            }

            svgEl.querySelectorAll('script, foreignObject').forEach(node => node.remove());
            for (const node of [svgEl, ...svgEl.querySelectorAll('*')]) {
                for (const attr of [...node.attributes]) {
                    if (attr.name.toLowerCase().startsWith('on')) {
                        node.removeAttribute(attr.name);
                    }
                }
            }

            svgEl.classList.add('turkey-svg-obj');
            svgEl.setAttribute('aria-hidden', 'true');
            const imported = document.importNode(svgEl, true);
            container.replaceChildren(imported);
            container.dataset.loaded = 'true';
        } catch (err) {
            imaxMapLoadPromise = null;
            console.warn('IMAX haritası yüklenemedi:', err);
            if (container.dataset.loaded !== 'true') {
                container.textContent = 'Harita yüklenemedi.';
            }
        }
    })();
    return imaxMapLoadPromise;
}

function surpriseMe() {
    const modal = document.getElementById('random-modal');
    if (modal) {
        const trigger = document.getElementById('surprise-btn') || document.activeElement;
        if (window.ModalManager) {
            window.ModalManager.openModal(modal, trigger);
        } else {
            modal.classList.add('active');
            modal.setAttribute('aria-hidden', 'false');
            document.body.style.overflow = "hidden";
        }
    }
}

function closeRandom(event, force = false) {
    const modal = document.getElementById('random-modal');
    if (!modal) return;

    const isBackdropClick = Boolean(event && event.target === modal);
    if (force || isBackdropClick) {
        if (window.ModalManager) {
            window.ModalManager.closeModal(modal);
        } else {
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
            if (!document.getElementById('details-modal')?.classList.contains('active')) {
                document.body.style.overflow = "auto";
            }
        }
    }
}

function closeActor(event, force = false) {
    const modal = document.getElementById('actor-modal');
    if (!modal) return;

    const isBackdropClick = Boolean(event && event.target === modal);
    if (force || isBackdropClick) {
        if (window.ModalManager) {
            window.ModalManager.closeModal(modal);
        } else {
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
            modal.style.display = 'none';
        }
    }
}

window.lastRandomGenre = null;
async function fetchRandomMovie(isNext = false) {
    if (!isNext) window.randomModeSource = 'discover';
    if (isNext && window.randomModeSource === 'watchlist' &&
        typeof pickRandomFromWatchlist === 'function') {
        pickRandomFromWatchlist({ excludeLast: true });
        return;
    }

    let genre = "";
    if (isNext) {
        genre = window.lastRandomGenre;
    } else {
        genre = document.getElementById('randomGenreSelect').value;
        window.lastRandomGenre = genre;
    }
    
    const btn = document.querySelector(isNext ? '#next-random-btn' : '#random-modal .btn-buy-ticket');
    if (btn) {
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Aranıyor...';
        btn.disabled = true;
    }

    try {
        let maxPage = 50;
        const genreQuery = genre ? `&with_genres=${genre}` : '';
        
        try {
            const initialRes = await fetch(`${BASE_URL}/discover/movie?language=tr-TR&page=1&vote_count.gte=500&sort_by=popularity.desc${genreQuery}`);
            const initialData = await initialRes.json();
            if (initialData.total_pages) {
                maxPage = Math.min(50, initialData.total_pages);
            }
        } catch(e) {}
        
        const randomPage = Math.floor(Math.random() * maxPage) + 1; 
        const res = await fetch(`${BASE_URL}/discover/movie?language=tr-TR&page=${randomPage}&vote_count.gte=500&sort_by=popularity.desc${genreQuery}`);
        const data = await res.json();
        let validMovies = data.results.filter(m => !['hi','ja','ko','zh','th','cn','te','ta'].includes(m.original_language) && !m.title.toLowerCase().includes('making of'));
        if(validMovies.length === 0) validMovies = data.results;
        const randomMovie = validMovies[Math.floor(Math.random() * validMovies.length)];
        
        if (randomMovie) {
            randomMovie.media_type = "movie";
            if (typeof setCachedMedia === 'function') {
                setCachedMedia(randomMovie, 'movie');
            } else {
                window.movieCache[`movie:${randomMovie.id}`] = randomMovie;
            }
            if (!isNext) closeRandom(null, true);
            
            window.isRandomMode = true;
            openDetails(randomMovie.id, 'movie');
            
            const nextContainer = document.getElementById('random-next-container');
            if (nextContainer) nextContainer.style.display = 'block';
        } else {
            alert('Bu kritere uygun film bulunamadı, lütfen tekrar deneyin!');
        }
    } catch (e) {
        console.error(e);
        alert('Rastgele film seçilirken hata oluştu.');
    } finally {
        if (btn) {
            if (isNext) {
                btn.innerHTML = '<i class="fas fa-random"></i> Başka Öner';
            } else {
                btn.innerHTML = '<i class="fas fa-magic"></i> Bana Öner!';
            }
            btn.disabled = false;
        }
    }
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

// V19 Mega Update Functions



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

// Discover Modal Events (Replaced with Inline Panel)
document.addEventListener('DOMContentLoaded', () => {
    // Legacy support if needed
});

function toggleAdvancedSearch() {
    const panel = document.getElementById('advanced-search-panel');
    const btn = document.getElementById('advanced-toggle-btn');
    if (panel) {
        if (panel.style.display === 'none' || panel.style.display === '') {
            panel.style.display = 'block';
            panel.classList.remove('closing');
            if (btn) {
                btn.classList.add('active');
                btn.setAttribute('aria-expanded', 'true');
            }
            const focusable = panel.querySelectorAll('button, select, input');
            if (focusable.length > 0) {
                focusable[0].focus();
            }
        } else if (!panel.classList.contains('closing')) {
            panel.classList.add('closing');
            if (btn) {
                btn.setAttribute('aria-expanded', 'false');
                btn.classList.remove('active');
                if (document.activeElement && panel.contains(document.activeElement)) {
                    btn.focus();
                }
            }
            setTimeout(() => {
                panel.style.display = 'none';
                panel.classList.remove('closing');
            }, 300);
        }
    }
}

async function executeDiscover() {
    if (typeof toggleAdvancedSearch === 'function') toggleAdvancedSearch();
    if (typeof applyPlatformFilters === 'function') await applyPlatformFilters();
}

function setGameIconText(
    elementId,
    iconClass,
    text
) {
    const element =
        document.getElementById(
            elementId
        );

    if (!element) {
        return;
    }

    const icon =
        document.createElement('i');

    icon.className =
        iconClass;

    element.replaceChildren(
        icon,
        document.createTextNode(
            ` ${String(text ?? '')}`
        )
    );
}

// --- MINI OYUN (AFİŞTEN TAHMİN) ---
let currentGameMovie = null;
let currentGameOptions = [];
let gameAttempts = 0;
let gameScoreCorrect = 0;
let gameScoreWrong = 0;

let playedGameMovies = [];

async function startNewGame() {
    document.getElementById('game-start-btn').style.display = 'none';
    const nextBtn = document.getElementById('game-next-btn');
    if(nextBtn) nextBtn.style.display = 'none';
    document.getElementById('game-container').style.display = 'none';
    const loadingEl = document.getElementById('game-loading');
    if (loadingEl) {
        if (loadingEl.dataset.defaultHtml === undefined) {
            loadingEl.dataset.defaultHtml = loadingEl.innerHTML;
        } else {
            loadingEl.innerHTML = loadingEl.dataset.defaultHtml;
        }
        loadingEl.style.display = 'block';
    }
    document.getElementById('game-result').innerHTML = '';
    document.getElementById('clue-1').style.display = 'none';
    document.getElementById('clue-2').style.display = 'none';
    document.getElementById('game-poster').style.filter = 'blur(25px)';
    const initialPosterBtn = document.getElementById('game-poster-btn');
    if (initialPosterBtn) {
        initialPosterBtn.disabled = true;
        initialPosterBtn.onclick = null;
        initialPosterBtn.setAttribute('aria-label', 'Film afişi tahmin edilene kadar kilitli');
    }
    
    const overlayText = document.getElementById('game-overlay-text');
    if (overlayText) overlayText.style.display = 'none';
    gameAttempts = 0;

    document.getElementById('game-score-board').style.display = 'flex';
    document.getElementById('game-score-correct').innerText = gameScoreCorrect;
    document.getElementById('game-score-wrong').innerText = gameScoreWrong;

    try {
        // Rastgele 1-10 arası popüler film sayfası
        const randomPage = Math.floor(Math.random() * 20) + 1;
        const res = await fetch(`${BASE_URL}/discover/movie?language=tr-TR&page=${randomPage}&vote_count.gte=500&with_original_language=en|tr&sort_by=popularity.desc`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!Array.isArray(data?.results) || data.results.length === 0) {
            throw new Error('Film verisi alınamadı');
        }
        
        let shuffled = data.results.filter(m => !playedGameMovies.includes(m.id)).sort(() => 0.5 - Math.random());
        
        if (shuffled.length === 0) {
            // Eğer o sayfadaki tüm filmler oynanmışsa listeyi sıfırla
            playedGameMovies = [];
            shuffled = data.results.sort(() => 0.5 - Math.random());
        }
        
        currentGameMovie = shuffled[0];
        currentGameMovie.media_type = 'movie';
        if (typeof setCachedMedia === 'function') {
            setCachedMedia(currentGameMovie, 'movie');
        } else {
            window.movieCache[`movie:${currentGameMovie.id}`] = currentGameMovie;
        }
        playedGameMovies.push(currentGameMovie.id);
        
        const normalizeGameTitle = title => String(title || '').trim().toLocaleLowerCase('tr-TR');
        const usedTitles = new Set([normalizeGameTitle(currentGameMovie.title)]);
        const distractorCandidates = data.results
            .filter(m => m && m.id !== currentGameMovie.id && String(m.title || '').trim() !== '')
            .sort(() => 0.5 - Math.random());
        const allOptions = [];
        const usedIds = new Set([normalizeTmdbId(currentGameMovie.id)]);
        for (const candidate of distractorCandidates) {
            const id = normalizeTmdbId(candidate.id);
            const normalizedTitle = normalizeGameTitle(candidate.title);
            if (!id || usedIds.has(id) || usedTitles.has(normalizedTitle)) {
                continue;
            }
            usedTitles.add(normalizedTitle);
            usedIds.add(id);
            allOptions.push(candidate);
            if (allOptions.length === 3) {
                break;
            }
        }
        if (allOptions.length < 3) {
            for (const candidate of distractorCandidates) {
                const id = normalizeTmdbId(candidate.id);
                if (!id || usedIds.has(id)) continue;
                usedIds.add(id);
                allOptions.push(candidate);
                if (allOptions.length === 3) break;
            }
        }
        allOptions.push(currentGameMovie);
        currentGameOptions = allOptions.sort(() => 0.5 - Math.random());

        // Posteri yükle (Dikey afiş tercih et)
        const posterUrl =
            isValidTmdbImagePath(
                currentGameMovie.poster_path
            )
                ? getSafeTmdbImageUrl(
                    currentGameMovie.poster_path,
                    IMAGE_BASE,
                    ''
                )
                : getSafeTmdbImageUrl(
                    currentGameMovie.backdrop_path,
                    BACKDROP_BASE,
                    ''
                );

        const posterEl =
            document.getElementById(
                'game-poster'
            );

        posterEl.src =
            posterUrl;
        posterEl.onclick = null;
        posterEl.style.cursor = 'default';
        const posterBtn = document.getElementById('game-poster-btn');
        if (posterBtn) {
            posterBtn.disabled = true;
            posterBtn.onclick = null;
            posterBtn.setAttribute('aria-label', 'Film afişi tahmin edilene kadar kilitli');
        }

        // İpuçlarını hazırla
        const releaseYear = currentGameMovie.release_date ? currentGameMovie.release_date.split('-')[0] : 'Bilinmiyor';
        setGameIconText(
            'clue-1',
            'far fa-calendar-alt',
            `Yıl: ${releaseYear}`
        );
        
        // Oyuncu ipucunu çek
        let castName = '';
        try {
            const castRes = await fetch(`${BASE_URL}/movie/${currentGameMovie.id}/credits?language=tr-TR`);
            if (castRes.ok) {
                const castData = await castRes.json();
                if (
                    Array.isArray(castData?.cast) &&
                    castData.cast.length > 0
                ) {
                    castName = String(castData.cast[0]?.name || '').trim();
                }
            }
        } catch (clueErr) {
            console.warn('Afiş oyunu oyuncu ipucu alınamadı:', clueErr);
        }

        if (castName) {
            setGameIconText(
                'clue-2',
                'fas fa-user',
                `Oyuncu: ${castName}`
            );
        } else {
            const genreIds = Array.isArray(currentGameMovie.genre_ids) ? currentGameMovie.genre_ids : [];
            const genreName = genreIds
                .map(genreId => genreMap[normalizeTmdbId(genreId)])
                .find(Boolean);
            setGameIconText('clue-2', 'fas fa-film', `Tür: ${genreName || 'Film'}`);
        }

        // Seçenekleri ekrana bas
        const optionsContainer = document.getElementById('game-options');
        optionsContainer.innerHTML = '';
        currentGameOptions.forEach(opt => {
            const btn = document.createElement('button');
            btn.className = 'game-option-btn';
            btn.innerText = opt.title;
            btn.onclick = () => makeGameGuess(opt.id, btn);
            optionsContainer.appendChild(btn);
        });

        document.getElementById('game-loading').style.display = 'none';
        document.getElementById('game-container').style.display = 'block';

        const firstOption = optionsContainer.querySelector('button:not([disabled])');
        if (firstOption && typeof firstOption.focus === 'function') {
            firstOption.focus({ preventScroll: true });
        }

        // Oyun yüklendikten sonra kaydırma yap (Başlığı gizle, afişe odakla)
        setTimeout(() => {
            const container = document.getElementById('game-container');
            if(container) {
                const scrollBehavior = (typeof prefersReducedMotion === 'function' && prefersReducedMotion()) ? 'auto' : 'smooth';
                container.scrollIntoView({ behavior: scrollBehavior, block: 'start' });
            }
        }, 100);
    } catch (err) {
        console.error(err);
        const loadingEl = document.getElementById('game-loading');
        if (loadingEl) {
            loadingEl.innerHTML = 'Oyun yüklenirken hata oluştu. Lütfen tekrar deneyin.';
        }
        const startBtn = document.getElementById('game-start-btn');
        if (startBtn) {
            startBtn.style.display = 'inline-block';
            startBtn.innerHTML = '<i class="fas fa-redo"></i> Tekrar Dene';
            if (!document.activeElement || document.activeElement === document.body || document.activeElement === document.documentElement) {
                startBtn.focus({ preventScroll: true });
            }
        }
    }
}

function makeGameGuess(guessedId, btn) {
    if(guessedId === currentGameMovie.id) {
        // Doğru Bildi!
        btn.style.background = '#4CAF50';
        btn.style.borderColor = '#4CAF50';
        document.getElementById('game-result').innerHTML = '<span style="color:#4CAF50"><i class="fas fa-check-circle"></i> Doğru Bildin!</span>';
        const posterEl = document.getElementById('game-poster');
        posterEl.style.filter = 'blur(0px)';
        posterEl.onclick = null;
        const posterBtn = document.getElementById('game-poster-btn');
        if (posterBtn) {
            const movieTitle = String(currentGameMovie.title || 'Film').trim();
            posterBtn.disabled = false;
            posterBtn.setAttribute('aria-label', `${movieTitle} detaylarını aç`);
            posterBtn.onclick = () => openDetails(currentGameMovie.id, currentGameMovie.media_type || 'movie');
        }
        
        document.getElementById('clue-1').style.display = 'inline-block';
        document.getElementById('clue-2').style.display = 'inline-block';
        const overlayText = document.getElementById('game-overlay-text');
        if (overlayText) {
            overlayText.textContent =
                String(
                    currentGameMovie.title ||
                    'Bilinmiyor'
                );
            overlayText.style.display = 'block';
            overlayText.style.fontSize = '1.2rem';
            overlayText.style.background = 'rgba(0,0,0,0.7)';
            overlayText.style.padding = '8px 15px';
            overlayText.style.borderRadius = '10px';
            overlayText.style.top = '85%';
            overlayText.style.textShadow = 'none';
            overlayText.style.width = 'max-content';
            overlayText.style.maxWidth = '90%';
            overlayText.style.textAlign = 'center';
        }
        
        gameScoreCorrect++;
        document.getElementById('game-score-correct').innerText = gameScoreCorrect;

        // Diğer butonları devre dışı bırak
        Array.from(document.getElementById('game-options').children).forEach(b => b.disabled = true);
        
        const nextBtn = document.getElementById('game-next-btn');
        if(nextBtn) {
            nextBtn.style.display = 'inline-flex';
            if (typeof nextBtn.focus === 'function') {
                nextBtn.focus({ preventScroll: true });
            }
        }
        if (typeof announceA11y === 'function') {
            announceA11y(`Doğru bildin! ${String(currentGameMovie.title || 'Bilinmiyor')}.`);
        }
    } else {
        // Yanlış Bildi
        btn.style.background = '#f44336';
        btn.style.borderColor = '#f44336';
        btn.disabled = true;
        gameAttempts++;
        
        if(gameAttempts === 1) {
            document.getElementById('game-result').innerHTML = '<span style="color:#f44336"><i class="fas fa-times-circle"></i> Yanlış! 1. İpucu açıldı.</span>';
            document.getElementById('clue-1').style.display = 'inline-block';
            const nextEnabledOption = document.querySelector('#game-options button:not([disabled])');
            if (nextEnabledOption && typeof nextEnabledOption.focus === 'function') {
                nextEnabledOption.focus({ preventScroll: true });
            }
            if (typeof announceA11y === 'function') {
                announceA11y('Yanlış! 1. ipucu açıldı.');
            }
        } else if(gameAttempts === 2) {
            document.getElementById('game-result').innerHTML = '<span style="color:#f44336"><i class="fas fa-times-circle"></i> Yanlış! 2. İpucu açıldı.</span>';
            document.getElementById('clue-2').style.display = 'inline-block';
            const nextEnabledOption = document.querySelector('#game-options button:not([disabled])');
            if (nextEnabledOption && typeof nextEnabledOption.focus === 'function') {
                nextEnabledOption.focus({ preventScroll: true });
            }
            if (typeof announceA11y === 'function') {
                announceA11y('Yanlış! 2. ipucu açıldı.');
            }
        } else {
            // Kaybetti
            const gameResult =
                document.getElementById(
                    'game-result'
                );

            if (gameResult) {
                const message =
                    document.createElement(
                        'span'
                    );

                message.style.color =
                    '#f44336';

                const icon =
                    document.createElement(
                        'i'
                    );

                icon.className =
                    'fas fa-skull-crossbones';

                message.append(
                    icon,
                    document.createTextNode(
                        ` Bilemedin! Cevap: ${
                            String(
                                currentGameMovie
                                    .title ||
                                'Bilinmiyor'
                            )
                        }`
                    )
                );

                gameResult.replaceChildren(
                    message
                );
            }
            const posterEl = document.getElementById('game-poster');
            posterEl.style.filter = 'blur(0px)';
            posterEl.onclick = null;
            const posterBtn = document.getElementById('game-poster-btn');
            if (posterBtn) {
                const movieTitle = String(currentGameMovie.title || 'Film').trim();
                posterBtn.disabled = false;
                posterBtn.setAttribute('aria-label', `${movieTitle} detaylarını aç`);
                posterBtn.onclick = () => openDetails(currentGameMovie.id, currentGameMovie.media_type || 'movie');
            }
            
            const overlayText = document.getElementById('game-overlay-text');
            if (overlayText) overlayText.style.display = 'none';
            
            gameScoreWrong++;
            document.getElementById('game-score-wrong').innerText = gameScoreWrong;

            // Doğru olanı yeşil yap
            Array.from(document.getElementById('game-options').children).forEach(b => {
                b.disabled = true;
                if(b.innerText === currentGameMovie.title) {
                    b.style.background = '#4CAF50';
                }
            });
            // Otomatik geçiş kaldırıldı, kullanıcı next butonuna basacak.
            const nextBtn = document.getElementById('game-next-btn');
            if(nextBtn) {
                nextBtn.style.display = 'inline-flex';
                if (typeof nextBtn.focus === 'function') {
                    nextBtn.focus({ preventScroll: true });
                }
            }
            if (typeof announceA11y === 'function') {
                announceA11y(`Bilemedin! Cevap: ${String(currentGameMovie.title || 'Bilinmiyor')}.`);
            }
        }
    }
}

function switchGameTab(tabId, btnElem) {
    document.querySelectorAll('.game-tab-content').forEach(tab => {
        tab.style.display = 'none';
        tab.hidden = true;
    });
    const target = document.getElementById(tabId + '-tab');
    if (target) {
        target.style.display = 'block';
        target.hidden = false;
    }
    
    if (btnElem) {
        btnElem.parentElement.querySelectorAll('.segment-btn').forEach(btn => {
            btn.classList.remove('active');
            btn.setAttribute('aria-selected', 'false');
            btn.setAttribute('tabindex', '-1');
        });
        btnElem.classList.add('active');
        btnElem.setAttribute('aria-selected', 'true');
        btnElem.setAttribute('tabindex', '0');
    }
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', () => {
        const gameTabButtons = document.querySelectorAll('.games-tabs [role="tab"]');
        if (gameTabButtons.length > 0) {
            gameTabButtons.forEach((btn, index) => {
                btn.addEventListener('keydown', (e) => {
                    let targetIndex = -1;
                    if (e.key === 'ArrowRight') {
                        targetIndex = (index + 1) % gameTabButtons.length;
                    } else if (e.key === 'ArrowLeft') {
                        targetIndex = (index - 1 + gameTabButtons.length) % gameTabButtons.length;
                    } else if (e.key === 'Home') {
                        targetIndex = 0;
                    } else if (e.key === 'End') {
                        targetIndex = gameTabButtons.length - 1;
                    }
                    if (targetIndex !== -1) {
                        e.preventDefault();
                        gameTabButtons[targetIndex].focus();
                        gameTabButtons[targetIndex].click();
                    }
                });
            });
        }
    });
}
