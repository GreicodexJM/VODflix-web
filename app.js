(() => {
  'use strict';

  const PREF_KEY = 'lanvod.web.preferredAudio';
  const PREF_VALUES = ['latino', 'castellano', 'espanol', 'cualquiera'];
  const PREF_API = {
    latino: ['es-MX'],
    castellano: ['es-ES'],
    espanol: ['es-MX', 'es-ES'],
    cualquiera: [],
  };
  const TRAILER_THRESHOLD_SECONDS = 4;
  const POSTER_HOLD_THRESHOLD_SECONDS = 25;
  const BOOT_FALLBACK = 'No se pudo cargar la interfaz.';

  let strings = {};
  let state = {
    view: 'browse',
    preferredAudio: 'latino',
    authEnabled: false,
    authRequired: false,
    user: null,
    account: null,
    profile: null,
    profilePin: '',
    profiles: [],
    continueItems: [],
    continueSeq: 0,
    listenersAttached: false,
    catalog: {
      query: '',
      type: '',
      collection: '',
      page: 0,
      totalPages: 0,
      totalResults: 0,
      items: [],
      loading: false,
      loadingMore: false,
      error: null,
      requestSeq: 0,
    },
    detailSeq: 0,
    detail: null,
    detailSeason: 0,
    releaseSeq: 0,
    releases: null,
    watchData: null,
    watch: null,
    toastTimer: null,
  };

  const els = {};

  // ------------------------------------------------------------------ utils

  function t(key, vars) {
    let text = Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : key;
    if (vars) {
      for (const [name, value] of Object.entries(vars)) {
        text = text.replace(new RegExp('\\{' + name + '\\}', 'g'), String(value));
      }
    }
    return text;
  }

  function profileHeaders() {
    const headers = {};
    if (state.profile && state.profile.username) {
      headers['X-Vodflix-Profile'] = state.profile.username;
      if (state.profilePin) headers['X-Vodflix-Pin'] = state.profilePin;
    }
    return headers;
  }

  function jsonHeaders() {
    return Object.assign({ Accept: 'application/json', 'Content-Type': 'application/json' }, profileHeaders());
  }

  class ApiError extends Error {
    constructor(status, code, message) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }

  function appendChildren(parent, children) {
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) {
        appendChildren(parent, child);
      } else if (child instanceof Node) {
        parent.appendChild(child);
      } else {
        parent.appendChild(document.createTextNode(String(child)));
      }
    }
  }

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === null || value === undefined || value === false) continue;
        if (key === 'class') {
          el.className = value;
        } else if (key === 'text') {
          el.textContent = value;
        } else if (key === 'dataset') {
          Object.assign(el.dataset, value);
        } else if (key === 'style' && typeof value === 'object') {
          Object.assign(el.style, value);
        } else if (key.startsWith('on') && typeof value === 'function') {
          el.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (value === true) {
          el.setAttribute(key, '');
        } else {
          el.setAttribute(key, String(value));
        }
      }
    }
    appendChildren(el, children);
    return el;
  }

  async function api(path, options = {}) {
    const method = options.method || 'GET';
    const hasBody = options.body !== undefined;
    let response;
    try {
      response = await fetch(path, {
        method,
        headers: Object.assign(
          hasBody ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
          profileHeaders(),
        ),
        body: hasBody ? JSON.stringify(options.body) : undefined,
        keepalive: options.keepalive === true,
        cache: 'no-store',
      });
    } catch (_error) {
      throw new ApiError(0, 'RED', t('serverDown'));
    }

    let data = null;
    const text = await response.text();
    if (text !== '') {
      try {
        data = JSON.parse(text);
      } catch (_error) {
        data = null;
      }
    }
    if (!response.ok) {
      const message =
        data && data.error && data.error.message ? data.error.message : t('genericError');
      const code = data && data.error && data.error.code ? data.error.code : 'HTTP';
      if (response.status === 401 && !path.startsWith('/api/auth/') && state.authEnabled) {
        handleSessionExpired();
      }
      throw new ApiError(response.status, code, message);
    }
    return data;
  }

  function errorMessage(error, fallbackKey) {
    if (error && typeof error.message === 'string' && error.message !== '') return error.message;
    return t(fallbackKey || 'genericError');
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value <= 0) return '—';
    const gb = value / 1024 / 1024 / 1024;
    if (gb >= 1) {
      return new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 }).format(gb) + ' GB';
    }
    const mb = value / 1024 / 1024;
    return new Intl.NumberFormat('es-MX', { maximumFractionDigits: 0 }).format(mb) + ' MB';
  }

  function formatClock(totalSeconds) {
    const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const seconds = safe % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  }

  function formatCount(value) {
    return new Intl.NumberFormat('es-MX').format(Number(value) || 0);
  }

  function typeLabel(type) {
    return type === 'series' ? t('series') : t('movie');
  }

  function episodeCode(seasonNumber, episodeNumber) {
    return t('episodeShort', { season: seasonNumber, episode: episodeNumber });
  }

  function audioConfidenceText(audio) {
    if (audio && audio.verified) return t('audioVerified');
    const confidence = audio && audio.confidence ? audio.confidence : 'baja';
    if (confidence === 'alta') return `${t('audioFilename')} · ${t('confidenceHigh')}`;
    if (confidence === 'media') return `${t('audioFilename')} · ${t('confidenceMedium')}`;
    return t('confidenceLow');
  }

  function etaSourceLabel(source) {
    if (source === 'measured') return t('etaMeasured');
    if (source === 'realdebrid') return t('etaRealDebrid');
    if (source === 'cache') return t('etaCache');
    return t('etaEstimated');
  }

  function etaText(release) {
    const eta = Number(release.etaSeconds) || 0;
    if (eta <= 0) return t('etaZero');
    return t('etaSeconds', { seconds: eta });
  }

  // ------------------------------------------------------- preferred audio

  function loadPreferredAudio() {
    try {
      const stored = window.localStorage.getItem(PREF_KEY);
      if (PREF_VALUES.includes(stored)) return stored;
    } catch (_error) {
      // localStorage puede estar bloqueado; se usa el valor por defecto.
    }
    return 'latino';
  }

  function savePreferredAudio(value) {
    try {
      window.localStorage.setItem(PREF_KEY, value);
    } catch (_error) {
      // Sin persistencia, la preferencia sigue activa en memoria.
    }
  }

  function preferredAudioList() {
    return PREF_API[state.preferredAudio] || [];
  }

  function preferredAudioParam() {
    return preferredAudioList().join(',');
  }

  function audioMatchesPreference(audio) {
    if (!audio) return false;
    const pref = state.preferredAudio;
    const label = String(audio.label || '').toLowerCase();
    const flags = Array.isArray(audio.flags) ? audio.flags : [];
    if (pref === 'latino') {
      return audio.language === 'es-MX' || label.includes('latino') || flags.includes('latino') || flags.includes('bandera_latam');
    }
    if (pref === 'castellano') {
      return audio.language === 'es-ES' || label.includes('castellano') || flags.includes('castellano');
    }
    if (pref === 'espanol') {
      return audio.language === 'es-MX' || audio.language === 'es-ES' || audio.hasSpanishAudio === true;
    }
    return true;
  }

  function preferredAudioKeyFor(value) {
    if (value === 'latino') return 'prefLatino';
    if (value === 'castellano') return 'prefCastellano';
    if (value === 'espanol') return 'prefEspanol';
    return 'prefCualquiera';
  }

  function pickDefaultReleaseIndex(releases) {
    if (!Array.isArray(releases) || releases.length === 0) return -1;
    // El servidor ya ordena por caché → semillas → bonificación de audio preferido,
    // así que la primera fuente es la recomendada (y el respaldo automático se hace en /api/play).
    return 0;
  }

  // ------------------------------------------------------------- app shell

  function buildShell() {
    const app = document.getElementById('app');
    app.textContent = '';

    els.brand = h(
      'button',
      { class: 'brand', type: 'button', 'aria-label': t('homeLabel'), onClick: goHome },
      h('span', { class: 'brand-mark', 'aria-hidden': 'true', text: '▶' }),
      h('span', { text: t('appTitle') }),
    );

    els.searchInput = h('input', {
      class: 'search-input',
      type: 'search',
      autocomplete: 'off',
      'aria-label': t('searchLabel'),
      placeholder: t('searchPlaceholder'),
    });
    els.searchForm = h(
      'form',
      {
        class: 'search',
        role: 'search',
        onSubmit: (event) => {
          event.preventDefault();
          submitSearch();
        },
      },
      els.searchInput,
      h('button', { class: 'btn btn-primary search-btn', type: 'submit', text: t('searchAction') }),
    );

    els.filterButtons = new Map();
    const filterGroup = h('div', { class: 'filters', role: 'group', 'aria-label': t('filterLabel') });
    const filterDefs = [
      ['', 'filterAll'],
      ['movie', 'filterMovies'],
      ['series', 'filterSeries'],
    ];
    for (const [value, key] of filterDefs) {
      const button = h('button', {
        class: 'chip',
        type: 'button',
        text: t(key),
        onClick: () => setTypeFilter(value),
      });
      els.filterButtons.set(value, button);
      filterGroup.appendChild(button);
    }

    els.prefSelect = h(
      'select',
      {
        class: 'select',
        id: 'preferredAudio',
        'aria-label': t('preferredAudioLabel'),
        onChange: () => {
          state.preferredAudio = els.prefSelect.value;
          savePreferredAudio(state.preferredAudio);
          if (state.view === 'releases' && state.releases) {
            startReleases(state.releases.titleId, state.releases.episodeId);
          }
        },
      },
      PREF_VALUES.map((value) => h('option', { value, text: t(preferredAudioKeyFor(value)) })),
    );
    els.prefSelect.value = state.preferredAudio;

    const prefLabel = h(
      'label',
      { class: 'pref', for: 'preferredAudio' },
      h('span', { text: t('preferredAudioLabel') }),
      els.prefSelect,
    );

    const collectionDefs = [
      ['', 'collectionAll'],
      ['netflix', 'Netflix'],
      ['disney', 'Disney+'],
      ['max', 'HBO Max'],
      ['prime', 'Prime Video'],
      ['paramount', 'Paramount+'],
      ['appletv', 'Apple TV+'],
      ['anime', 'Anime'],
      ['kdrama', 'Dramas coreanos'],
      ['jdrama', 'Dramas japoneses'],
      ['cdrama', 'Dramas chinos'],
      ['documentales', 'Documentales'],
      ['cine_latino', 'Cine latino'],
      ['top_rated', 'Mejor valoradas'],
      ['kids', 'kidsLabel'],
      ['adult', 'adultLabel'],
    ];
    els.collectionSelect = h(
      'select',
      {
        class: 'select',
        id: 'collectionFilter',
        'aria-label': t('collectionLabel'),
        onChange: () => {
          state.catalog.collection = els.collectionSelect.value;
          state.catalog.query = els.searchInput ? els.searchInput.value.trim() : state.catalog.query;
          clearCatalogForNewQuery();
          if (state.view !== 'browse') navigate('browse', { fresh: true });
          else loadCatalog(1, false);
        },
      },
      collectionDefs.map(([value, key]) => h('option', { value, text: key === 'collectionAll' ? t('collectionAll') : (strings[key] || key) })),
    );
    els.collectionSelect.value = state.catalog.collection;
    const collectionLabel = h(
      'label',
      { class: 'pref', for: 'collectionFilter' },
      h('span', { text: t('collectionLabel') }),
      els.collectionSelect,
    );

    const currentProfile = state.profile || state.user || null;
    const userArea = currentProfile
      ? h(
          'div',
          { class: 'user-area' },
          h('span', { class: 'user-chip', text: t('profileChip', { username: currentProfile.username }) }),
          h('button', {
            class: 'btn btn-ghost btn-sm',
            type: 'button',
            text: t('changeProfileAction'),
            onClick: switchProfile,
          }),
          currentProfile.role === 'admin'
            ? h('button', {
                class: 'btn btn-ghost btn-sm',
                type: 'button',
                text: t('manageProfilesAction'),
                onClick: openProfilesManager,
              })
            : null,
          state.authRequired
            ? h('button', {
                class: 'btn btn-ghost btn-sm',
                type: 'button',
                text: t('logoutAction'),
                onClick: logout,
              })
            : null,
        )
      : null;

    els.topbar = h(
      'header',
      { class: 'topbar' },
      h('div', { class: 'topbar-inner' }, els.brand, els.searchForm, filterGroup, collectionLabel, prefLabel, userArea),
    );
    els.main = h('main', { class: 'main', id: 'main', tabIndex: '-1' });
    els.toast = h('div', { class: 'toast hidden', role: 'status', 'aria-live': 'polite' });

    app.append(els.topbar, els.main, els.toast);
    els.searchInput.value = state.catalog.query;
    updateFilterButtons();
    document.title = t('documentTitle');
  }

  function updateFilterButtons() {
    if (!els.filterButtons) return;
    for (const [value, button] of els.filterButtons) {
      const active = state.catalog.type === value;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => els.toast.classList.add('hidden'), 3200);
  }

  // ---------------------------------------------------------------- router

  function hashFor(view, params) {
    const p = params || {};
    if (view === 'detail') return '#/title/' + encodeURIComponent(p.titleId || '');
    if (view === 'releases') return '#/title/' + encodeURIComponent(p.titleId || '') + '/releases';
    if (view === 'watch') return '#/watch/' + encodeURIComponent(p.playId || '');
    return '#/';
  }

  function parseHash() {
    const raw = window.location.hash || '';
    const parts = raw.replace(/^#\/?/, '').split('/').filter(Boolean);
    let decoded = [];
    try {
      decoded = parts.map((part) => decodeURIComponent(part));
    } catch (_error) {
      decoded = parts;
    }
    if (decoded[0] === 'title' && decoded[1]) {
      if (decoded[2] === 'releases') return { lanvod: true, view: 'releases', titleId: decoded[1], episodeId: null };
      return { lanvod: true, view: 'detail', titleId: decoded[1] };
    }
    if (decoded[0] === 'watch' && decoded[1]) {
      return { lanvod: true, view: 'watch', playId: decoded[1] };
    }
    return { lanvod: true, view: 'browse' };
  }

  function rememberScroll() {
    if (history.state && history.state.lanvod) {
      try {
        history.replaceState(Object.assign({}, history.state, { scrollY: window.scrollY }), '', window.location.href);
      } catch (_error) {
        // Sin historia disponible; no es crítico.
      }
    }
  }

  function navigate(view, params, options) {
    const opts = options || {};
    if (state.view === 'watch' && view !== 'watch') {
      cleanupWatch({ save: true });
    }
    rememberScroll();
    const hist = Object.assign({ lanvod: true, view }, params || {});
    const url = hashFor(view, params || {});
    if (opts.replace) history.replaceState(hist, '', url);
    else history.pushState(hist, '', url);
    showFromHistory(hist);
  }

  function showFromHistory(hist) {
    if (!hist || !hist.lanvod) hist = { lanvod: true, view: 'browse' };
    if (state.watch && hist.view !== 'watch') cleanupWatch({ save: true });
    state.view = hist.view;

    if (hist.view === 'browse') {
      document.body.classList.remove('watching');
      if (hist.home) {
        resetCatalogFilters();
        loadCatalog(1, false);
      } else {
        showBrowse();
      }
      if (hist.home) window.scrollTo(0, 0);
      else requestAnimationFrame(() => window.scrollTo(0, typeof hist.scrollY === 'number' ? hist.scrollY : 0));
      return;
    }

    if (hist.view === 'detail') {
      document.body.classList.remove('watching');
      window.scrollTo(0, 0);
      openDetailView(hist.titleId);
      return;
    }

    if (hist.view === 'releases') {
      document.body.classList.remove('watching');
      window.scrollTo(0, 0);
      startReleases(hist.titleId, hist.episodeId || null);
      return;
    }

    if (hist.view === 'watch') {
      if (state.watchData && state.watchData.play.playId === hist.playId) {
        document.body.classList.add('watching');
        showWatchView(state.watchData);
      } else {
        // Al recargar la página se perdió la sesión en memoria: volver a la ficha.
        const fallback = hist.titleId
          ? { lanvod: true, view: 'detail', titleId: hist.titleId }
          : { lanvod: true, view: 'browse' };
        history.replaceState(fallback, '', hashFor(fallback.view, fallback));
        showFromHistory(fallback);
      }
    }
  }

  function onPopState(event) {
    const hist = event.state;
    if (hist && hist.lanvod) {
      showFromHistory(hist);
      return;
    }
    const fromHash = parseHash();
    if (fromHash.view === 'watch' && !fromHash.titleId) {
      const fallback = { lanvod: true, view: 'browse' };
      history.replaceState(fallback, '', '#/');
      showFromHistory(fallback);
      return;
    }
    showFromHistory(fromHash);
  }

  function onPageHide(event) {
    const w = state.watch;
    if (!w || !w.play) return;
    if (event.persisted) {
      saveResumeFor(w, true);
      return;
    }
    cleanupWatch({ save: true, keepalive: true });
  }

  function goBack() {
    if (state.view === 'watch') {
      goBackFromWatch();
      return;
    }
    if (history.state && history.state.lanvod && history.length > 1) {
      history.back();
    } else {
      navigate('browse', {}, { replace: true });
    }
  }

  function goHome() {
    if (state.view === 'browse') {
      resetCatalogFilters();
      updateFilterButtons();
      if (els.searchInput) els.searchInput.value = '';
      state.detail = null;
      loadCatalog(1, false);
      window.scrollTo(0, 0);
      return;
    }
    navigate('browse', { home: true });
  }

  // ---------------------------------------------------------------- browse

  function resetCatalogFilters() {
    state.catalog.query = '';
    state.catalog.type = '';
    state.catalog.collection = '';
    if (els.collectionSelect) els.collectionSelect.value = '';
    state.catalog.items = [];
    state.catalog.page = 0;
    state.catalog.totalPages = 0;
    state.catalog.totalResults = 0;
    state.catalog.error = null;
    if (els.searchInput) els.searchInput.value = '';
    if (els.main) els.main.textContent = '';
  }

  function showBrowse() {
    document.title = t('documentTitle');
    if (state.catalog.query === '' && state.catalog.type === '' && !state.catalog.collection) {
      void refreshContinue();
    }
    if (els.searchInput && els.searchInput.value !== state.catalog.query) {
      els.searchInput.value = state.catalog.query;
    }
    updateFilterButtons();
    const c = state.catalog;
    if (!c.loading && !c.error && c.page === 0 && c.items.length === 0) {
      loadCatalog(1, false);
      return;
    }
    renderBrowse();
  }

  function submitSearch() {
    const query = els.searchInput.value.trim();
    state.catalog.query = query;
    clearCatalogForNewQuery();
    if (state.view !== 'browse') {
      navigate('browse', { fresh: true });
    } else {
      loadCatalog(1, false);
    }
  }

  function setTypeFilter(value) {
    state.catalog.query = els.searchInput ? els.searchInput.value.trim() : state.catalog.query;
    state.catalog.type = value;
    clearCatalogForNewQuery();
    updateFilterButtons();
    if (state.view !== 'browse') {
      navigate('browse', { fresh: true });
    } else {
      loadCatalog(1, false);
    }
  }

  function clearCatalogForNewQuery() {
    const c = state.catalog;
    c.items = [];
    c.page = 0;
    c.totalPages = 0;
    c.totalResults = 0;
    c.error = null;
    c.loadingMore = false;
    c.loading = false;
    if (els.main) els.main.textContent = '';
  }

  async function loadCatalog(page, append) {
    const c = state.catalog;
    const seq = ++c.requestSeq;
    if (!append && page === 1 && c.query === '' && c.type === '' && !c.collection) {
      void refreshContinue();
    }
    c.loading = true;
    c.loadingMore = append;
    c.error = null;
    if (!append) {
      c.items = [];
      c.page = 0;
      c.totalPages = 0;
      c.totalResults = 0;
    }
    if (state.view === 'browse') renderBrowse();

    const params = new URLSearchParams();
    if (c.query !== '') params.set('q', c.query);
    if (c.type !== '') params.set('type', c.type);
    if (c.collection) params.set('collection', c.collection);
    params.set('page', String(page));

    try {
      const result = await api('/api/catalog?' + params.toString());
      if (seq !== c.requestSeq) return;
      const incoming = Array.isArray(result.results) ? result.results : [];
      if (append) {
        const known = new Set(c.items.map((item) => item.id));
        c.items = c.items.concat(incoming.filter((item) => !known.has(item.id)));
      } else {
        c.items = incoming;
      }
      c.page = Number(result.page) || page;
      c.totalPages = Number(result.totalPages) || 0;
      c.totalResults = Number(result.totalResults) || c.items.length;
      c.loading = false;
      c.loadingMore = false;
      c.error = null;
    } catch (error) {
      if (seq !== c.requestSeq) return;
      c.loading = false;
      c.loadingMore = false;
      c.error = error;
    }
    if (state.view === 'browse') renderBrowse();
  }

  function cardPoster(item, className) {
    const poster = h('div', { class: className || 'poster' });
    const fallback = () =>
      h('div', { class: 'poster-fallback', 'aria-hidden': 'true', text: (String(item.title || '?').trim().charAt(0) || '?').toUpperCase() });
    if (item.posterUrl) {
      const img = h('img', {
        src: item.posterUrl,
        alt: '',
        loading: 'lazy',
        decoding: 'async',
        onError: () => {
          img.remove();
          if (!poster.querySelector('.poster-fallback')) poster.appendChild(fallback());
        },
      });
      poster.appendChild(img);
    } else {
      poster.appendChild(fallback());
    }
    return poster;
  }

  function resultsInfoText() {
    const c = state.catalog;
    if (c.query !== '') return t('resultsFor', { query: c.query, total: formatCount(c.totalResults) });
    return t('titlesCount', { total: formatCount(c.totalResults) });
  }

  async function refreshContinue() {
    const seq = ++state.continueSeq;
    try {
      const data = await api('/api/continue?limit=20');
      if (seq !== state.continueSeq) return;
      state.continueItems = Array.isArray(data && data.items) ? data.items : [];
    } catch (_error) {
      if (seq !== state.continueSeq) return;
      state.continueItems = [];
    }
    if (state.view === 'browse') renderBrowse();
  }

  async function startContinuePlayback(item) {
    if (!item || !item.id) return;
    try {
      showToast(t('loadingCatalog'));
      const detail = await api('/api/title/' + encodeURIComponent(item.id));
      const episode = item.episode ? findEpisode(detail, item.episode.id) : null;
      const body = {
        titleId: item.id,
        client: 'web',
        hls: true,
        preferredAudio: preferredAudioList(),
      };
      if (episode) body.episodeId = episode.id;
      const play = await api('/api/play', { method: 'POST', body });
      state.detail = detail;
      state.watchData = { play, detail, episode };
      navigate('watch', { playId: play.playId, titleId: item.id, episodeId: episode ? episode.id : null });
    } catch (error) {
      showToast(errorMessage(error, 'playbackError'));
    }
  }

  function renderContinueRow() {
    if (!Array.isArray(state.continueItems) || state.continueItems.length === 0) return null;
    const row = h('div', { class: 'continue-row' });
    for (const item of state.continueItems) {
      const ep = item.episode || null;
      const progress = item.progress || {};
      const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0));
      const subtitle = ep ? episodeCode(ep.seasonNumber, ep.episodeNumber) + ' · ' + ep.name : (item.year ? String(item.year) : '');
      row.appendChild(
        h(
          'button',
          {
            class: 'continue-card',
            type: 'button',
            'aria-label': t('continueWatching') + ': ' + item.title,
            onClick: () => startContinuePlayback(item),
          },
          h('div', { class: 'continue-poster' }, cardPoster(item, 'poster')),
          h(
            'div',
            { class: 'continue-info' },
            h('span', { class: 'continue-title', text: item.title }),
            h('span', { class: 'continue-sub', text: subtitle }),
            percent > 0
              ? h('div', { class: 'progress-bar' }, h('span', { class: 'progress-fill', style: { width: Math.max(3, percent) + '%' } }))
              : null,
          ),
        ),
      );
    }
    return h(
      'section',
      { class: 'continue-section', 'aria-label': t('continueWatching') },
      h('h2', { class: 'section-title', text: t('continueWatching') }),
      row,
    );
  }

  function renderBrowse() {
    const c = state.catalog;
    const view = h('section', { class: 'view', id: 'browseView' });

    if (c.loading && c.items.length === 0) {
      view.appendChild(
        h(
          'div',
          { class: 'state' },
          h('div', { class: 'spinner', 'aria-hidden': 'true' }),
          h('p', { class: 'state-title', text: t('loadingCatalog') }),
        ),
      );
      const skeleton = h('div', { class: 'skeleton-grid', 'aria-hidden': 'true' });
      for (let i = 0; i < 12; i += 1) {
        skeleton.appendChild(
          h('div', { class: 'skeleton-card' }, h('div', { class: 'skeleton-poster' }), h('div', { class: 'skeleton-line' }), h('div', { class: 'skeleton-line short' })),
        );
      }
      view.appendChild(skeleton);
      els.main.textContent = '';
      els.main.appendChild(view);
      return;
    }

    if (c.query === '' && !c.type && !c.collection) {
      const continueRow = renderContinueRow();
      if (continueRow) view.appendChild(continueRow);
    }
    view.appendChild(h('p', { class: 'results-info', text: resultsInfoText() }));

    if (c.error) {
      const message = errorMessage(c.error, 'catalogError');
      view.appendChild(
        h(
          'div',
          { class: 'state', role: 'alert' },
          h('p', { class: 'state-title', text: t('catalogError') }),
          h('p', { class: 'state-text', text: message }),
          h(
            'div',
            { class: 'state-actions' },
            h('button', {
              class: 'btn btn-primary',
              type: 'button',
              text: t('retry'),
              onClick: () => loadCatalog(c.items.length > 0 ? c.page + 1 : 1, c.items.length > 0),
            }),
          ),
        ),
      );
    }

    if (c.items.length === 0 && !c.error) {
      view.appendChild(
        h(
          'div',
          { class: 'state' },
          h('p', { class: 'state-title', text: t('emptyCatalog') }),
          h(
            'div',
            { class: 'state-actions' },
            h('button', {
              class: 'btn btn-secondary',
              type: 'button',
              text: t('filterAll'),
              onClick: () => {
                state.catalog.query = '';
                if (els.searchInput) els.searchInput.value = '';
                state.catalog.type = '';
                updateFilterButtons();
                loadCatalog(1, false);
              },
            }),
          ),
        ),
      );
    }

    if (c.items.length > 0) {
      const grid = h('div', { class: 'poster-grid' });
      for (const item of c.items) {
        const meta = [item.year ? String(item.year) : null, typeLabel(item.type)].filter(Boolean).join(' · ');
        grid.appendChild(
          h(
            'button',
            {
              class: 'card',
              type: 'button',
              'aria-label': `${item.title}${item.year ? ' (' + item.year + ')' : ''}`,
              onClick: () => navigate('detail', { titleId: item.id }),
            },
            cardPoster(item, 'poster'),
            h('span', { class: 'card-title', text: item.title }),
            h('span', { class: 'card-meta', text: meta }),
          ),
        );
      }
      view.appendChild(grid);

      if (c.loadingMore) {
        view.appendChild(
          h(
            'div',
            { class: 'load-more-wrap', role: 'status' },
            h('span', { class: 'state-text', text: t('loadingMore') }),
          ),
        );
      }
    }

    els.main.textContent = '';
    els.main.appendChild(view);
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => maybeLoadMoreOnScroll());
    }
  }

  let scrollLoadQueued = false;
  function maybeLoadMoreOnScroll() {
    if (scrollLoadQueued) return;
    const c = state.catalog;
    if (state.view !== 'browse' || c.loading || c.loadingMore || c.error) return;
    if (c.page <= 0 || c.page >= c.totalPages) return;
    const doc = document.documentElement;
    const remaining = doc.scrollHeight - (window.scrollY + window.innerHeight);
    if (remaining < 700) {
      scrollLoadQueued = true;
      loadCatalog(c.page + 1, true).finally(() => {
        scrollLoadQueued = false;
      });
    }
  }

  // ---------------------------------------------------------------- detail

  function detailMetaItems(detail) {
    const items = [];
    if (Number(detail.year) > 0) items.push(String(detail.year));
    if (Number(detail.runtime) > 0) items.push(t('episodeRuntime', { minutes: detail.runtime }));
    if (Number(detail.voteAverage) > 0) {
      items.push('★ ' + new Intl.NumberFormat('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(detail.voteAverage)));
    }
    if (detail.type === 'series') {
      items.push(t('seriesMeta', { seasons: Number(detail.seasonCount) || 0, episodes: formatCount(detail.episodeCount) }));
    }
    return items;
  }

  function renderDetailLoading(titleId) {
    const view = h(
      'section',
      { class: 'view' },
      h(
        'div',
        { class: 'view-header' },
        h('button', { class: 'btn btn-ghost', type: 'button', text: '‹ ' + t('back'), onClick: goBack }),
      ),
      h(
        'div',
        { class: 'state' },
        h('div', { class: 'spinner', 'aria-hidden': 'true' }),
        h('p', { class: 'state-title', text: t('loadingTitle') }),
      ),
    );
    els.main.textContent = '';
    els.main.appendChild(view);
    document.title = t('documentTitle');
    void titleId;
  }

  async function openDetailView(titleId) {
    if (!titleId) {
      navigate('browse', {}, { replace: true });
      return;
    }
    if (state.detail && state.detail.id === titleId) {
      renderDetail(state.detail);
      return;
    }
    const seq = ++state.detailSeq;
    renderDetailLoading(titleId);
    try {
      const detail = await api('/api/title/' + encodeURIComponent(titleId));
      if (seq !== state.detailSeq || state.view !== 'detail') return;
      state.detail = detail;
      state.detailSeason = 0;
      renderDetail(detail);
    } catch (error) {
      if (seq !== state.detailSeq || state.view !== 'detail') return;
      renderDetailError(titleId, error);
    }
  }

  function renderDetailError(titleId, error) {
    const view = h(
      'section',
      { class: 'view' },
      h(
        'div',
        { class: 'view-header' },
        h('button', { class: 'btn btn-ghost', type: 'button', text: '‹ ' + t('back'), onClick: goBack }),
      ),
      h(
        'div',
        { class: 'state', role: 'alert' },
        h('p', { class: 'state-title', text: t('detailError') }),
        h('p', { class: 'state-text', text: errorMessage(error, 'detailError') }),
        h(
          'div',
          { class: 'state-actions' },
          h('button', { class: 'btn btn-primary', type: 'button', text: t('retry'), onClick: () => openDetailView(titleId) }),
          h('button', { class: 'btn btn-secondary', type: 'button', text: t('back'), onClick: goBack }),
        ),
      ),
    );
    els.main.textContent = '';
    els.main.appendChild(view);
  }

  function renderEpisodes(grid, countEl, detail, seasonIndex) {
    const seasons = Array.isArray(detail.seasons) ? detail.seasons : [];
    const season = seasons[seasonIndex] || null;
    const episodes = season && Array.isArray(season.episodes) ? season.episodes : [];
    const historyById = new Map();
    for (const entry of Array.isArray(detail.watchHistory) ? detail.watchHistory : []) {
      if (entry && entry.episodeId) historyById.set(entry.episodeId, entry);
    }
    grid.textContent = '';
    countEl.textContent = t('episodesCount', { count: formatCount(episodes.length) });
    if (episodes.length === 0) {
      grid.appendChild(h('p', { class: 'state-text', text: t('episodesEmpty') }));
      return;
    }
    for (const episode of episodes) {
      const code = episodeCode(episode.seasonNumber, episode.episodeNumber);
      const watched = historyById.get(episode.id);
      const completed = watched && watched.completed;
      grid.appendChild(
        h(
          'button',
          {
            class: 'episode-card' + (completed ? ' watched' : ''),
            type: 'button',
            'aria-label': code + ' · ' + episode.name,
            onClick: () => navigate('releases', { titleId: detail.id, episodeId: episode.id }),
          },
          h(
            'span',
            { class: 'episode-top' },
            h('span', { class: 'episode-code', text: code }),
            h('span', { class: 'episode-name', text: episode.name || code }),
            Number(episode.runtime) > 0 ? h('span', { class: 'episode-runtime', text: t('episodeRuntime', { minutes: episode.runtime }) }) : null,
          ),
          completed ? h('span', { class: 'episode-watched', text: '✓ ' + t('episodeWatched') }) : null,
          episode.overview ? h('span', { class: 'episode-overview', text: episode.overview }) : null,
        ),
      );
    }
  }

  function renderDetail(detail) {
    document.title = t('detailPageTitle', { title: detail.title });
    const view = h('section', { class: 'view', id: 'detailView' });
    view.appendChild(
      h(
        'div',
        { class: 'view-header' },
        h('button', { class: 'btn btn-ghost', type: 'button', text: '‹ ' + t('back'), onClick: goBack }),
      ),
    );

    const info = h('div', { class: 'detail-info' });
    info.appendChild(h('h1', { class: 'detail-title', text: detail.title }));
    if (detail.tagline) info.appendChild(h('p', { class: 'tagline', text: detail.tagline }));

    const metaItems = detailMetaItems(detail);
    if (metaItems.length > 0) {
      info.appendChild(h('ul', { class: 'meta' }, metaItems.map((text) => h('li', { text }))));
    }

    const genres = Array.isArray(detail.genres) ? detail.genres.filter((genre) => genre && genre.name) : [];
    if (genres.length > 0) {
      info.appendChild(h('div', { class: 'genres' }, genres.map((genre) => h('span', { class: 'genre', text: genre.name }))));
    }

    info.appendChild(h('p', { class: 'overview', text: detail.overview || t('overviewEmpty') }));

    if (detail.type !== 'series') {
      info.appendChild(
        h(
          'div',
          { class: 'detail-actions' },
          h('button', {
            class: 'btn btn-primary',
            type: 'button',
            text: t('chooseSource'),
            onClick: () => navigate('releases', { titleId: detail.id, episodeId: null }),
          }),
        ),
      );
    }

    const hero = h(
      'div',
      { class: 'detail-hero' },
      cardPoster(detail, 'detail-poster'),
      info,
    );
    const backdrop = detail.backdropUrl || detail.posterUrl;
    if (backdrop) {
      hero.style.setProperty('--detail-backdrop', 'url("' + backdrop.replace(/"/g, '%22') + '")');
    }
    view.appendChild(hero);

    if (detail.type === 'series') {
      const seasons = Array.isArray(detail.seasons) ? detail.seasons : [];
      const section = h('div', { class: 'episode-section' });
      section.appendChild(h('h2', { class: 'section-title', text: t('episodes') }));

      if (seasons.length === 0) {
        section.appendChild(h('p', { class: 'state-text', text: t('episodesEmpty') }));
      } else {
        const seasonIndex = Math.min(Math.max(0, Number(state.detailSeason) || 0), seasons.length - 1);
        state.detailSeason = seasonIndex;
        const countEl = h('span', { class: 'results-info', text: '' });
        const grid = h('div', { class: 'episode-grid' });
        const tabs = h('div', {
          class: 'season-tabs',
          role: 'tablist',
          'aria-label': t('seasonSelectLabel'),
        });
        const syncTabs = () => {
          Array.from(tabs.children).forEach((tab, index) => {
            const active = index === state.detailSeason;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
          });
        };
        seasons.forEach((season, index) => {
          tabs.appendChild(
            h('button', {
              class: 'season-tab',
              type: 'button',
              role: 'tab',
              text: season.name || 'Temporada ' + (season.seasonNumber || index + 1),
              onClick: () => {
                state.detailSeason = index;
                syncTabs();
                renderEpisodes(grid, countEl, detail, index);
                grid.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
              },
            }),
          );
        });
        syncTabs();
        section.appendChild(h('div', { class: 'episode-toolbar' }, tabs, countEl));
        section.appendChild(grid);
        view.appendChild(section);
        renderEpisodes(grid, countEl, detail, seasonIndex);
      }
    }

    els.main.textContent = '';
    els.main.appendChild(view);
  }

  // -------------------------------------------------------------- releases

  function findEpisode(detail, episodeId) {
    if (!detail || !episodeId) return null;
    const seasons = Array.isArray(detail.seasons) ? detail.seasons : [];
    for (const season of seasons) {
      const episodes = Array.isArray(season.episodes) ? season.episodes : [];
      const found = episodes.find((episode) => episode.id === episodeId);
      if (found) return found;
    }
    return null;
  }

  function releasesHeader(r) {
    const detail = r.detail;
    const heading = detail ? detail.title : t('loadingTitle');
    let subtitle = '';
    if (r.episode) subtitle = episodeCode(r.episode.seasonNumber, r.episode.episodeNumber) + ' · ' + r.episode.name;
    else if (detail && detail.type === 'movie') subtitle = t('movie');
    return h(
      'div',
      { class: 'view-header' },
      h('button', { class: 'btn btn-ghost', type: 'button', text: '‹ ' + t('back'), onClick: goBack }),
      h('div', null, h('h1', { class: 'view-heading', text: heading }), subtitle ? h('p', { class: 'view-subtitle', text: subtitle }) : null),
    );
  }

  function releaseCard(release, selected, disabled) {
    const audio = release.audio || {};
    const audioLabel = audio.label || t('audioUnknown');
    const audioBadgeClass = audio.verified ? 'badge badge-ok' : audio.confidence === 'alta' || audio.confidence === 'media' ? 'badge badge-warn' : 'badge badge-muted';
    const metaItems = [
      t('seeds', { count: formatCount(release.seeders) }),
      formatBytes(release.sizeBytes),
    ];
    if (release.provider) metaItems.push(release.provider);

    return h(
      'button',
      {
        class: 'release-card' + (selected ? ' selected' : ''),
        type: 'button',
        'aria-pressed': selected ? 'true' : 'false',
        'data-release-id': release.id,
        disabled,
        onClick: () => selectRelease(release.id),
      },
      h(
        'span',
        { class: 'release-main' },
        h(
          'span',
          { class: 'audio-line' },
          h('span', { class: 'quality-badge', text: release.quality || '—' }),
          h('span', { text: audioLabel }),
          h('span', { class: audioBadgeClass, text: audioConfidenceText(audio) }),
          release.cached ? h('span', { class: 'badge badge-ok', text: t('cachedBadge') }) : null,
        ),
        h('span', { class: 'release-meta' }, metaItems.map((text) => h('span', { text }))),
        h('span', { class: 'release-file', text: release.filename || release.releaseName || '' }),
        audio.note ? h('span', { class: 'release-note', text: audio.note }) : null,
      ),
      h(
        'span',
        { class: 'release-side' },
        h('span', { class: 'eta' + (Number(release.etaSeconds) <= 0 ? ' cached' : ''), text: etaText(release) }),
        h('span', { class: 'eta-source', text: etaSourceLabel(release.etaSource) }),
      ),
    );
  }

  function selectedReleaseOf(r) {
    if (!r || !r.response || !Array.isArray(r.response.releases)) return null;
    return r.response.releases.find((release) => release.id === r.selectedId) || null;
  }

  function selectedSummaryText(release) {
    if (!release) return '';
    const audio = release.audio || {};
    return [release.quality || '—', audio.label || t('audioUnknown'), release.filename || release.releaseName || '']
      .filter(Boolean)
      .join(' · ');
  }

  function renderReleases() {
    const r = state.releases;
    if (!r) return;
    const view = h('section', { class: 'view', id: 'releasesView' });
    view.appendChild(releasesHeader(r));

    const setTitle = () => {
      document.title = r.detail ? t('releasesPageTitle', { title: r.detail.title }) : t('documentTitle');
    };
    setTitle();

    if (r.loading) {
      view.appendChild(
        h(
          'div',
          { class: 'state' },
          h('div', { class: 'spinner', 'aria-hidden': 'true' }),
          h('p', { class: 'state-title', text: t('releaseLoading') }),
          h('p', { class: 'state-text', text: t('releaseLongWait') }),
        ),
      );
      els.main.textContent = '';
      els.main.appendChild(view);
      return;
    }

    if (!r.detail && r.error) {
      view.appendChild(
        h(
          'div',
          { class: 'state', role: 'alert' },
          h('p', { class: 'state-title', text: t('detailError') }),
          h('p', { class: 'state-text', text: errorMessage(r.error, 'detailError') }),
          h(
            'div',
            { class: 'state-actions' },
            h('button', { class: 'btn btn-primary', type: 'button', text: t('retry'), onClick: () => startReleases(r.titleId, r.episodeId) }),
            h('button', { class: 'btn btn-secondary', type: 'button', text: t('back'), onClick: goBack }),
          ),
        ),
      );
      els.main.textContent = '';
      els.main.appendChild(view);
      return;
    }

    if (r.error) {
      view.appendChild(
        h(
          'div',
          { class: 'state', role: 'alert' },
          h('p', { class: 'state-title', text: t('releaseError') }),
          h('p', { class: 'state-text', text: errorMessage(r.error, 'releaseError') }),
          h(
            'div',
            { class: 'state-actions' },
            h('button', { class: 'btn btn-primary', type: 'button', text: t('retry'), onClick: () => startReleases(r.titleId, r.episodeId) }),
            h('button', { class: 'btn btn-secondary', type: 'button', text: t('back'), onClick: goBack }),
          ),
        ),
      );
      els.main.textContent = '';
      els.main.appendChild(view);
      return;
    }

    const releases = r.response && Array.isArray(r.response.releases) ? r.response.releases : [];
    if (releases.length === 0) {
      const statusMessage = r.response && r.response.indexerStatus && r.response.indexerStatus.message;
      view.appendChild(
        h(
          'div',
          { class: 'state' },
          h('p', { class: 'state-title', text: t('noReleases') }),
          h('p', { class: 'state-text', text: statusMessage || r.response && r.response.indexerMessage || t('releaseLongWait') }),
          h(
            'div',
            { class: 'state-actions' },
            h('button', { class: 'btn btn-primary', type: 'button', text: t('retry'), onClick: () => startReleases(r.titleId, r.episodeId) }),
            h('button', { class: 'btn btn-secondary', type: 'button', text: t('back'), onClick: goBack }),
          ),
        ),
      );
      els.main.textContent = '';
      els.main.appendChild(view);
      return;
    }

    view.appendChild(h('p', { class: 'results-info', text: t('releasesReady') }));

    if (r.playing) {
      view.appendChild(
        h(
          'div',
          { class: 'preparing-box', role: 'status' },
          h('div', { class: 'spinner', 'aria-hidden': 'true' }),
          h(
            'div',
            { class: 'preparing-text' },
            h('strong', { text: t('releasePreparing') }),
            h('span', { text: t('releasePreparingHint') }),
          ),
        ),
      );
    }

    const list = h('div', { class: 'release-list', role: 'group', 'aria-label': t('releaseListLabel') });
    for (const release of releases) {
      list.appendChild(releaseCard(release, release.id === r.selectedId, r.playing));
    }

    const selected = selectedReleaseOf(r);
    const summaryTitle = h('div', { class: 'action-bar-title', text: selectedSummaryText(selected) });
    const actionBar = h(
      'div',
      { class: 'action-bar' },
      h(
        'div',
        { class: 'action-bar-info' },
        h('div', { class: 'action-bar-label', text: t('selectedRelease') }),
        summaryTitle,
        r.playError ? h('p', { class: 'inline-error', role: 'alert', text: r.playError }) : null,
      ),
      h(
        'div',
        { class: 'action-bar-actions' },
        h('button', {
          class: 'btn btn-primary',
          type: 'button',
          disabled: r.playing || !r.selectedId,
          text: r.playing ? t('releasePreparing') : t('releasePlay'),
          onClick: playSelectedRelease,
        }),
      ),
    );

    view.appendChild(h('div', { class: 'release-layout' }, list, actionBar));
    els.main.textContent = '';
    els.main.appendChild(view);

    // Guarda referencias para actualizar la barra sin reconstruir la lista.
    els.releaseSummaryTitle = summaryTitle;
    void selected;
  }

  function selectRelease(releaseId) {
    const r = state.releases;
    if (!r || r.playing || !r.response) return;
    const releases = Array.isArray(r.response.releases) ? r.response.releases : [];
    if (!releases.some((release) => release.id === releaseId)) return;
    r.selectedId = releaseId;
    r.playError = null;
    const cards = els.main.querySelectorAll('.release-card');
    for (const card of cards) {
      const selected = card.getAttribute('data-release-id') === releaseId;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-pressed', selected ? 'true' : 'false');
    }
    if (els.releaseSummaryTitle) {
      els.releaseSummaryTitle.textContent = selectedSummaryText(selectedReleaseOf(r));
    }
    const errorBox = els.main.querySelector('.action-bar .inline-error');
    if (errorBox) errorBox.remove();
  }

  async function playSelectedRelease() {
    const r = state.releases;
    if (!r || r.playing || !r.selectedId) return;
    const token = ++r.playToken;
    r.playing = true;
    r.playError = null;
    renderReleases();

    const body = {
      titleId: r.titleId,
      releaseId: r.selectedId,
      client: 'web',
      hls: true,
      preferredAudio: preferredAudioList(),
    };
    if (r.episodeId) body.episodeId = r.episodeId;

    try {
      const play = await api('/api/play', { method: 'POST', body });
      if (state.view !== 'releases' || state.releases !== r || r.playToken !== token) {
        // El usuario salió mientras el servidor preparaba el HLS: liberar la sesión.
        fetch('/api/play/' + encodeURIComponent(play.playId) + '/stop', {
          method: 'POST',
          headers: jsonHeaders(),
          body: '{}',
          keepalive: true,
        }).catch(() => {});
        return;
      }
      state.watchData = { play, detail: r.detail, episode: r.episode };
      navigate('watch', { playId: play.playId, titleId: r.titleId, episodeId: r.episodeId || null });
    } catch (error) {
      if (state.view !== 'releases' || state.releases !== r || r.playToken !== token) return;
      r.playing = false;
      r.playError = errorMessage(error, 'playbackError');
      renderReleases();
    }
  }

  async function startReleases(titleId, episodeId) {
    const seq = ++state.releaseSeq;
    const cachedDetail = state.detail && state.detail.id === titleId ? state.detail : null;
    const r = {
      titleId,
      episodeId: episodeId || null,
      detail: cachedDetail,
      episode: findEpisode(cachedDetail, episodeId || null),
      loading: true,
      error: null,
      response: null,
      selectedId: null,
      playing: false,
      playError: null,
      playToken: 0,
    };
    state.releases = r;
    renderReleases();

    const isCurrent = () => seq === state.releaseSeq && state.view === 'releases' && state.releases === r;

    try {
      if (!r.detail) {
        const detail = await api('/api/title/' + encodeURIComponent(titleId));
        if (!isCurrent()) return;
        r.detail = detail;
        r.episode = findEpisode(detail, r.episodeId);
        state.detail = detail;
        // Rehacer el encabezado con el título real mientras siguen las fuentes.
        renderReleases();
      }
      const params = new URLSearchParams();
      if (r.episodeId) params.set('episodeId', r.episodeId);
      const pref = preferredAudioParam();
      if (pref !== '') params.set('preferredAudio', pref);

      const response = await api('/api/title/' + encodeURIComponent(titleId) + '/releases?' + params.toString());
      if (!isCurrent()) return;
      const releases = Array.isArray(response.releases) ? response.releases : [];
      const index = pickDefaultReleaseIndex(releases);
      r.response = response;
      r.selectedId = index >= 0 ? releases[index].id : null;
      r.loading = false;
      r.error = null;
      renderReleases();
    } catch (error) {
      if (!isCurrent()) return;
      r.loading = false;
      r.error = error;
      renderReleases();
    }
  }

  // ----------------------------------------------------------------- watch

  function goBackFromWatch() {
    if (history.state && history.state.lanvod && history.state.view === 'watch' && history.length > 1) {
      history.back();
    } else {
      const detail = state.watchData && state.watchData.detail;
      cleanupWatch({ save: true });
      if (detail) navigate('detail', { titleId: detail.id });
      else navigate('browse');
    }
  }

  function showWatchView(data) {
    state.watchData = data;
    const play = data.play;
    const detail = data.detail;
    const episode = data.episode || null;
    document.body.classList.add('watching');
    document.title = t('watchPageTitle', { title: detail.title });

    const backdropPath = detail.backdropUrl || detail.posterUrl;
    const backdropImg = backdropPath ? h('img', { class: 'watch-backdrop', src: backdropPath, alt: '' }) : null;
    const trailerVideo = h('video', { class: 'watch-trailer hidden', muted: true, playsinline: true, preload: 'metadata' });
    const featureVideo = h('video', { class: 'watch-video hidden', controls: true, playsinline: true, preload: 'auto' });

    const countdownEl = h('div', { class: 'watch-countdown', role: 'status', 'aria-live': 'polite', text: t('countdownStarting') });
    const hintEl = h('p', { class: 'watch-hint', text: t('watchHint') });
    const titleEl = h('h1', { class: 'watch-title', text: detail.title });
    const episodeEl = episode ? h('p', { class: 'watch-episode', text: episodeCode(episode.seasonNumber, episode.episodeNumber) + ' · ' + episode.name }) : null;
    const releaseEl = h('p', {
      class: 'watch-release',
      text: [play.release && play.release.quality, play.release && play.release.audio && play.release.audio.label].filter(Boolean).join(' · '),
    });
    const overlay = h(
      'div',
      { class: 'watch-overlay' },
      h('div', { class: 'watch-overlay-card' }, titleEl, episodeEl, releaseEl, countdownEl, hintEl),
    );

    const tapOverlay = h(
      'div',
      { class: 'watch-tap hidden' },
      h('button', {
        class: 'btn btn-primary',
        type: 'button',
        text: t('tapToPlay'),
        onClick: () => {
          featureVideo.play().catch(() => {});
        },
      }),
    );
    const endedOverlay = h(
      'div',
      { class: 'watch-ended hidden' },
      h('h2', { text: t('playbackFinished') }),
      h('button', { class: 'btn btn-primary', type: 'button', text: t('backToDetail'), onClick: goBackFromWatch }),
    );
    const backButton = h('button', {
      class: 'btn btn-sm watch-back',
      type: 'button',
      text: '‹ ' + t('watchBack'),
      onClick: goBackFromWatch,
    });

    const stage = h('div', { class: 'watch-stage' }, backdropImg, trailerVideo, featureVideo, overlay, tapOverlay, endedOverlay);
    const watchEl = h('section', { class: 'watch', id: 'watchView', 'aria-label': detail.title }, backButton, stage);
    els.main.textContent = '';
    els.main.appendChild(watchEl);

    const etaSeconds = Math.max(0, Number(play.etaSeconds) || 0);
    const w = {
      data,
      play,
      detail,
      episode,
      watchEl,
      backdropImg,
      trailerVideo,
      featureVideo,
      overlay,
      countdownEl,
      hintEl,
      tapOverlay,
      endedOverlay,
      hls: null,
      phase: etaSeconds > 0 ? 'countdown' : 'waiting',
      etaSeconds,
      deadline: performance.now() + etaSeconds * 1000,
      lastRemaining: -1,
      countdownDone: etaSeconds <= 0,
      metadataLoaded: false,
      startedFeature: false,
      trailerStarted: false,
      trailerDone: false,
      resumeSeconds: 0,
      pendingSeek: 0,
      countdownTimer: null,
      saveTimer: null,
      heartbeatTimer: null,
      mediaRecovered: false,
      endedHandled: false,
      totalDurationHint: Number(play.durationSeconds) || 0,
    };

    if (state.watch && state.watch !== w) cleanupWatch({ save: false });
    state.watch = w;
    w.heartbeatTimer = window.setInterval(() => {
      if (state.watch !== w || !w.play || !w.play.playId) return;
      fetch('/api/play/' + encodeURIComponent(w.play.playId) + '/heartbeat', {
        method: 'POST',
        headers: jsonHeaders(),
        body: '{}',
      }).catch(() => {});
    }, 20000);
    state.watchData = data;

    featureVideo.addEventListener('playing', () => {
      w.tapOverlay.classList.add('hidden');
    });
    featureVideo.addEventListener('pause', () => {
      if (state.watch === w && w.startedFeature && !w.endedHandled && w.phase === 'playing') {
        saveResumeFor(w, false);
      }
    });
    featureVideo.addEventListener('ended', () => handleFeatureEnded(w));
    featureVideo.addEventListener('error', () => {
      if (state.watch === w && w.startedFeature && !w.hls && w.phase !== 'error') {
        showWatchError(w, t('playbackError'));
      }
    });
    trailerVideo.addEventListener('ended', () => {
      if (state.watch !== w) return;
      w.trailerDone = true;
      w.trailerStarted = false;
      trailerVideo.classList.add('hidden');
      if (w.phase === 'countdown' && w.lastRemaining > 0) {
        w.countdownEl.textContent = countdownLabel(w, w.lastRemaining);
      }
    });

    // Metadatos: reanudación y subtítulos, en paralelo con la cuenta regresiva.
    loadWatchMetadata(w);

    if (etaSeconds <= 0) {
      w.countdownEl.textContent = t('countdownStarting');
      w.phase = 'waiting';
      maybeStartFeature(w);
    } else {
      w.countdownEl.textContent = countdownLabel(w, etaSeconds);
      w.lastRemaining = etaSeconds;
      maybeStartTrailer(w, etaSeconds);
      w.countdownTimer = window.setInterval(() => tickCountdown(w), 100);
    }
  }

  function countdownLabel(w, remaining) {
    if (w.trailerStarted) return t('countdownTrailer', { seconds: remaining });
    if (remaining > POSTER_HOLD_THRESHOLD_SECONDS) return t('countdownPoster', { seconds: remaining });
    return t('countdown', { seconds: remaining });
  }

  function maybeStartTrailer(w, remaining) {
    if (state.watch !== w || w.phase !== 'countdown') return;
    if (w.trailerStarted || w.trailerDone || !(remaining > TRAILER_THRESHOLD_SECONDS && remaining <= POSTER_HOLD_THRESHOLD_SECONDS)) return;
    if (!w.play.trailerUrl || !w.play.trailerCached) return;
    w.trailerStarted = true;
    w.trailerVideo.muted = true;
    w.trailerVideo.src = w.play.trailerUrl;
    w.trailerVideo.classList.remove('hidden');
    w.trailerVideo.play().catch(() => {});
  }

  function tickCountdown(w) {
    if (state.watch !== w || w.phase !== 'countdown') return;
    const remaining = Math.max(0, Math.ceil((w.deadline - performance.now()) / 1000));
    if (remaining !== w.lastRemaining) {
      w.lastRemaining = remaining;
      w.countdownEl.textContent = countdownLabel(w, remaining);
      maybeStartTrailer(w, remaining);
    }
    if (remaining <= 0) {
      w.countdownDone = true;
      w.phase = 'waiting';
      clearInterval(w.countdownTimer);
      w.countdownTimer = null;
      w.countdownEl.textContent = t('countdownStarting');
      maybeStartFeature(w);
    }
  }

  async function loadWatchMetadata(w) {
    const resumeParams = new URLSearchParams();
    resumeParams.set('titleId', w.detail.id);
    if (w.play.episodeId) resumeParams.set('episodeId', w.play.episodeId);
    const subtitleParams = new URLSearchParams();
    if (w.play.episodeId) subtitleParams.set('episodeId', w.play.episodeId);

    const [resumeResult, subtitlesResult] = await Promise.allSettled([
      api('/api/resume?' + resumeParams.toString()),
      api('/api/subtitles/' + encodeURIComponent(w.detail.id) + (subtitleParams.toString() ? '?' + subtitleParams.toString() : '')),
    ]);
    if (state.watch !== w || w.phase === 'error') return;

    w.subtitleTracks = [];
    if (resumeResult.status === 'fulfilled') {
      const resume = resumeResult.value && resumeResult.value.resume;
      if (resume) {
        const pos = Number(resume.positionSeconds) || 0;
        const dur = Number(resume.durationSeconds) || 0;
        if (pos > 1 && (dur <= 0 || pos < dur - 15)) {
          w.resumeSeconds = pos;
          w.pendingSeek = pos;
        }
      }
    }
    if (subtitlesResult.status === 'fulfilled') {
      const tracks = subtitlesResult.value && subtitlesResult.value.tracks;
      w.subtitleTracks = Array.isArray(tracks) ? tracks : [];
    }
    if (w.resumeSeconds > 0 && !w.startedFeature) {
      w.hintEl.textContent = t('resumeNotice', { time: formatClock(w.resumeSeconds) }) + ' · ' + t('watchHint');
    }
    w.metadataLoaded = true;
    maybeStartFeature(w);
  }

  function maybeStartFeature(w) {
    if (state.watch !== w || w.startedFeature || w.phase === 'error') return;
    if (!w.countdownDone || !w.metadataLoaded) return;

    const hlsUrl = w.play.hlsUrl;
    if (!hlsUrl) {
      showWatchError(w, t('hlsMissing'));
      return;
    }
    if (w.countdownTimer) {
      clearInterval(w.countdownTimer);
      w.countdownTimer = null;
    }
    w.trailerVideo.pause();
    w.trailerVideo.classList.add('hidden');
    w.overlay.classList.add('hidden');
    w.backdropImg && w.backdropImg.classList.add('hidden');

    // Subtítulos WebVTT por <track> (el navegador muestra el menú CC).
    w.subtitleTracks.forEach((track, index) => {
      if (!track || !track.url) return;
      const trackEl = document.createElement('track');
      trackEl.kind = 'subtitles';
      trackEl.label = track.label || t('languageSpanish');
      trackEl.srclang = String(track.language || 'es').slice(0, 2);
      trackEl.src = track.url;
      if (index === 0) trackEl.default = true;
      w.featureVideo.appendChild(trackEl);
    });

    w.featureVideo.classList.remove('hidden');
    w.startedFeature = true;
    w.phase = 'playing';

    const video = w.featureVideo;
    const applySeek = () => {
      if (w.pendingSeek > 0 && Number.isFinite(video.duration) && video.duration > w.pendingSeek + 1) {
        try {
          video.currentTime = w.pendingSeek;
          w.pendingSeek = 0;
        } catch (_error) {
          // Se reintenta en el próximo durationchange.
        }
      }
    };

    const attemptPlay = () => {
      if (state.watch !== w || w.phase !== 'playing') return;
      const result = video.play();
      if (result && typeof result.catch === 'function') {
        result.catch((error) => {
          if (state.watch === w && w.phase === 'playing') {
            w.tapOverlay.classList.remove('hidden');
            void error;
          }
        });
      }
    };

    // Chromium reciente soporta HLS nativo (canPlayType devuelve "maybe"), pero con
    // playlists EVENT que aún crecen pide index.m3u8 en bucle y no arranca. Por eso se
    // prefiere hls.js (MSE), y el HLS nativo queda solo como respaldo (p. ej. Safari).
    const nativeHls = video.canPlayType('application/vnd.apple.mpegurl');
    if (window.Hls && window.Hls.isSupported()) {
      const Hls = window.Hls;
      const resume = w.pendingSeek > 0 ? w.pendingSeek : 0;
      w.pendingSeek = 0;
      // Con un HLS en generación (EVENT sin EXT-X-ENDLIST) hls.js lo trata como directo
      // y empezaría cerca del final; startPosition 0 fuerza el inicio de la película y
      // startPosition = reanudación respeta el punto guardado. Si la reanudación cae más
      // allá de lo ya generado, hls.js la ajusta al final disponible y sigue creciendo.
      const hls = new Hls({ enableWorker: true, startPosition: resume });
      w.hls = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => attemptPlay());
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !w.mediaRecovered) {
          w.mediaRecovered = true;
          try {
            hls.recoverMediaError();
          } catch (_error) {
            showWatchError(w, t('playbackError'));
          }
          return;
        }
        showWatchError(w, t('playbackError') + (data.details ? ' (' + data.details + ')' : ''));
      });
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
    } else if (nativeHls) {
      video.addEventListener('loadedmetadata', applySeek);
      video.addEventListener('durationchange', applySeek);
      video.src = hlsUrl;
      applySeek();
      attemptPlay();
    } else {
      showWatchError(w, t('hlsUnsupported'));
      return;
    }

    w.saveTimer = window.setInterval(() => {
      if (state.watch !== w || !w.startedFeature || w.phase !== 'playing' || w.endedHandled) return;
      if (!video.paused && !video.ended && video.currentTime > 1) saveResumeFor(w, false);
    }, 5000);
  }

  function showWatchError(w, message) {
    if (state.watch !== w) return;
    w.phase = 'error';
    if (w.countdownTimer) {
      clearInterval(w.countdownTimer);
      w.countdownTimer = null;
    }
    if (w.saveTimer) {
      clearInterval(w.saveTimer);
      w.saveTimer = null;
    }
    w.tapOverlay.classList.add('hidden');
    w.endedOverlay.classList.add('hidden');
    w.overlay.classList.remove('hidden');
    w.backdropImg && w.backdropImg.classList.remove('hidden');
    w.countdownEl.classList.add('error');
    w.countdownEl.textContent = message;
    w.hintEl.textContent = t('watchHint');
  }

  function saveResumeFor(w, keepalive) {
    if (!w || !w.detail) return;
    const video = w.featureVideo;
    let pos = 0;
    let dur = 0;
    if (w.startedFeature) {
      pos = Number(video.currentTime) || 0;
      dur = Number(video.duration);
      if (!Number.isFinite(dur) || dur <= 0) dur = w.totalDurationHint;
    }
    if (pos <= 1 || !(dur > 1)) return;
    const body = {
      titleId: w.detail.id,
      positionSeconds: pos,
      durationSeconds: dur,
    };
    if (state.profile && state.profile.username) body.profile = state.profile.username;
    if (w.play.episodeId) body.episodeId = w.play.episodeId;
    fetch('/api/resume', {
      method: 'PUT',
      headers: jsonHeaders(),
      body: JSON.stringify(body),
      keepalive: !!keepalive,
    }).catch(() => {});
  }

  function handleFeatureEnded(w) {
    if (state.watch !== w || w.endedHandled) return;
    w.endedHandled = true;
    if (w.saveTimer) {
      clearInterval(w.saveTimer);
      w.saveTimer = null;
    }
    const video = w.featureVideo;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : w.totalDurationHint;
    if (dur > 0) {
      const body = { titleId: w.detail.id, positionSeconds: dur, durationSeconds: dur };
      if (state.profile && state.profile.username) body.profile = state.profile.username;
      if (w.play.episodeId) body.episodeId = w.play.episodeId;
      fetch('/api/resume', {
        method: 'PUT',
        headers: jsonHeaders(),
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(() => {});
    }
    w.endedOverlay.classList.remove('hidden');
    const next = nextEpisodeOf(w.detail, w.episode);
    if (next) {
      const heading = w.endedOverlay.querySelector('h2');
      if (heading) heading.textContent = t('loadingNextEpisode');
      startAutoNext(w, next);
    }
  }

  function nextEpisodeOf(detail, episode) {
    if (!detail || !episode) return null;
    const all = [];
    for (const season of Array.isArray(detail.seasons) ? detail.seasons : []) {
      const eps = Array.isArray(season.episodes) ? season.episodes.slice().sort((a, b) => Number(a.episodeNumber) - Number(b.episodeNumber)) : [];
      for (const ep of eps) all.push(ep);
    }
    const index = all.findIndex((ep) => ep.id === episode.id);
    if (index < 0 || index >= all.length - 1) return null;
    return all[index + 1];
  }

  async function startAutoNext(w, next) {
    if (state.watch !== w) return;
    try {
      const rel = w.play && w.play.release ? w.play.release : {};
      const body = {
        titleId: w.detail.id,
        episodeId: next.id,
        client: 'web',
        hls: true,
        preferredAudio: preferredAudioList(),
      };
      if (rel.provider) body.preferProvider = rel.provider;
      if (rel.quality) body.preferQuality = rel.quality;
      if (rel.audio && rel.audio.language) body.preferAudioLanguage = rel.audio.language;
      const play = await api('/api/play', { method: 'POST', body });
      if (state.watch !== w) {
        fetch('/api/play/' + encodeURIComponent(play.playId) + '/stop', {
          method: 'POST',
          headers: jsonHeaders(),
          body: '{}',
          keepalive: true,
        }).catch(() => {});
        return;
      }
      const detail = w.detail;
      cleanupWatch({ save: false });
      state.watchData = { play, detail, episode: next };
      navigate('watch', { playId: play.playId, titleId: detail.id, episodeId: next.id });
    } catch (error) {
      const heading = w.endedOverlay && w.endedOverlay.querySelector('h2');
      if (heading) heading.textContent = t('nextEpisodeError');
      showToast(errorMessage(error, 'playbackError'));
    }
  }

  function cleanupWatch(options) {
    const opts = options || {};
    const w = state.watch;
    if (!w) return;
    state.watch = null;
    state.watchData = null;

    if (w.countdownTimer) clearInterval(w.countdownTimer);
    if (w.saveTimer) clearInterval(w.saveTimer);
    if (w.heartbeatTimer) clearInterval(w.heartbeatTimer);
    w.heartbeatTimer = null;

    let pos = 0;
    let dur = 0;
    if (w.startedFeature) {
      pos = Number(w.featureVideo.currentTime) || 0;
      dur = Number(w.featureVideo.duration);
      if (!Number.isFinite(dur) || dur <= 0) dur = w.totalDurationHint;
    }

    if (w.hls) {
      try {
        w.hls.destroy();
      } catch (_error) {
        // El reproductor ya pudo haberse destruido.
      }
      w.hls = null;
    }
    try {
      w.trailerVideo.pause();
      w.trailerVideo.removeAttribute('src');
      w.trailerVideo.load();
    } catch (_error) {
      // Sin fuente que liberar.
    }
    try {
      w.featureVideo.pause();
      w.featureVideo.removeAttribute('src');
      w.featureVideo.load();
    } catch (_error) {
      // Sin fuente que liberar.
    }

    document.body.classList.remove('watching');
    document.title = w.detail ? t('detailPageTitle', { title: w.detail.title }) : t('documentTitle');

    if (opts.save !== false && w.play && w.play.playId) {
      const body = {};
      if (state.profile && state.profile.username) body.profile = state.profile.username;
      if (w.startedFeature && pos > 1 && dur > 1) {
        body.positionSeconds = pos;
        body.durationSeconds = dur;
      }
      fetch('/api/play/' + encodeURIComponent(w.play.playId) + '/stop', {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify(body),
        keepalive: opts.keepalive === true,
      }).catch(() => {});
    }
  }

  // ------------------------------------------------------------------ perfiles

  function profileRoleLabel(profile) {
    if (!profile) return '';
    if (profile.role === 'admin') return t('profileAdmin');
    const rating = String(profile.maxRating || 'x');
    if (rating === 'kids') return t('profileKids');
    if (rating === 'pg13') return t('profilePg13');
    if (rating === 'r') return t('profileR');
    return t('profileAdult');
  }

  function selectProfile(profile, pin) {
    state.profile = {
      id: profile.id,
      username: profile.username,
      role: profile.role,
      maxRating: profile.maxRating,
      hasPin: !!profile.hasPin,
    };
    state.profilePin = pin || '';
    startApp();
  }

  function showPinModal(profile, onSuccess) {
    const overlay = h('div', { class: 'modal-backdrop' });
    const close = () => overlay.remove();
    const errorEl = h('p', { class: 'inline-error hidden', role: 'alert' });
    const pinInput = h('input', {
      class: 'login-input',
      type: 'password',
      inputmode: 'numeric',
      maxlength: '6',
      autocomplete: 'off',
      'aria-label': t('adminPinLabel'),
      placeholder: t('adminPinPlaceholder'),
    });
    const submit = h('button', { class: 'btn btn-primary', type: 'submit', text: t('accept') });
    const form = h(
      'form',
      {
        class: 'login-form',
        onSubmit: async (event) => {
          event.preventDefault();
          const pin = pinInput.value.trim();
          if (pin === '') {
            errorEl.textContent = t('adminPinRequired');
            errorEl.classList.remove('hidden');
            return;
          }
          submit.disabled = true;
          try {
            await api('/api/auth/verify-pin', { method: 'POST', body: { username: profile.username, pin } });
            close();
            onSuccess(pin);
          } catch (error) {
            errorEl.textContent = errorMessage(error, 'adminPinWrong');
            errorEl.classList.remove('hidden');
            submit.disabled = false;
            pinInput.select();
          }
        },
      },
      h('label', { class: 'login-field' }, h('span', { text: t('adminPinLabel') }), pinInput),
      errorEl,
      h(
        'div',
        { class: 'modal-actions' },
        h('button', { class: 'btn btn-secondary', type: 'button', text: t('cancel'), onClick: close }),
        submit,
      ),
    );
    const card = h(
      'div',
      { class: 'modal-card' },
      h('h2', { text: t('adminPinTitle', { username: profile.username }) }),
      h('p', { class: 'modal-subtitle', text: t('adminPinSubtitle') }),
      form,
    );
    overlay.appendChild(card);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close();
    });
    document.body.appendChild(overlay);
    window.setTimeout(() => pinInput.focus(), 60);
  }

  async function showProfilePicker(message, profilesOverride) {
    if (state.watch) cleanupWatch({ save: true });
    state.view = 'profiles';
    state.profile = null;
    state.profilePin = '';
    document.body.classList.remove('watching');
    document.title = t('profilesPageTitle');
    const app = document.getElementById('app');
    app.textContent = '';

    const statusEl = h('p', {
      class: 'login-status' + (message ? '' : ' hidden'),
      role: 'status',
      text: message || '',
    });
    const grid = h('div', { class: 'profile-grid' });
    const card = h(
      'div',
      { class: 'login-card profile-picker-card' },
      h(
        'div',
        { class: 'login-brand' },
        h('span', { class: 'brand-mark', 'aria-hidden': 'true', text: '▶' }),
        h('span', { text: t('appTitle') }),
      ),
      h('h1', { class: 'login-title', text: t('profilesTitle') }),
      h('p', { class: 'login-subtitle', text: t('profilesSubtitle') }),
      grid,
      statusEl,
    );
    app.appendChild(h('main', { class: 'login-screen' }, card));

    let profiles = [];
    if (Array.isArray(profilesOverride)) {
      profiles = profilesOverride;
    } else {
      try {
        const data = await api('/api/auth/profiles');
        profiles = Array.isArray(data && data.profiles) ? data.profiles : [];
      } catch (error) {
        statusEl.textContent = errorMessage(error, 'serverDown');
        statusEl.classList.remove('hidden');
        return;
      }
    }
    state.profiles = profiles;
    if (profiles.length === 0) {
      statusEl.textContent = t('profilesEmpty');
      statusEl.classList.remove('hidden');
      return;
    }
    for (const profile of profiles) {
      const button = h(
        'button',
        {
          class: 'profile-card',
          type: 'button',
          'aria-label': profile.username,
          onClick: () => {
            if (profile.role === 'admin') {
              showPinModal(profile, (pin) => selectProfile(profile, pin));
            } else {
              selectProfile(profile, '');
            }
          },
        },
        h('span', { class: 'profile-avatar', 'aria-hidden': 'true', text: String(profile.username || '?').trim().charAt(0).toUpperCase() }),
        h('span', { class: 'profile-name', text: profile.username }),
        h('span', { class: 'profile-role', text: profileRoleLabel(profile) }),
      );
      grid.appendChild(button);
    }
    const first = grid.querySelector('button');
    if (first) window.setTimeout(() => first.focus(), 50);
  }

  function switchProfile() {
    if (state.authRequired && state.account && Array.isArray(state.account.profiles) && state.account.profiles.length > 0) {
      if (state.watch) cleanupWatch({ save: true });
      state.profile = null;
      state.profilePin = '';
      state.continueItems = [];
      showProfilePicker('', state.account.profiles);
      return;
    }
    if (state.authRequired) {
      logout();
      return;
    }
    if (state.watch) cleanupWatch({ save: true });
    state.profile = null;
    state.profilePin = '';
    state.continueItems = [];
    showProfilePicker();
  }

  async function openProfilesManager() {
    const overlay = h('div', { class: 'modal-backdrop' });
    const close = () => overlay.remove();
    const card = h('div', { class: 'modal-card profiles-modal' });
    overlay.appendChild(card);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close();
    });
    document.body.appendChild(overlay);

    const messageEl = h('p', { class: 'login-status hidden', role: 'status' });
    const setMessage = (text, isError) => {
      messageEl.textContent = text || '';
      messageEl.classList.toggle('hidden', !text);
      messageEl.classList.toggle('inline-error', !!isError);
    };

    const usernameInput = h('input', { class: 'login-input', type: 'text', placeholder: t('profileNameLabel'), 'aria-label': t('profileNameLabel') });
    const passwordInput = h('input', { class: 'login-input', type: 'password', placeholder: t('profilePasswordLabel'), 'aria-label': t('profilePasswordLabel') });
    const ratingSelect = h(
      'select',
      { class: 'select', 'aria-label': t('profileRatingLabel') },
      [
        ['x', t('ratingAdult')],
        ['r', t('ratingR')],
        ['pg13', t('ratingPg13')],
        ['kids', t('ratingKids')],
      ].map(([value, label]) => h('option', { value, text: label })),
    );
    const roleSelect = h(
      'select',
      { class: 'select', 'aria-label': t('profileRoleLabel') },
      [
        ['member', t('roleMember')],
        ['admin', t('roleAdmin')],
      ].map(([value, label]) => h('option', { value, text: label })),
    );
    const pinInput = h('input', { class: 'login-input', type: 'password', inputmode: 'numeric', maxlength: '6', placeholder: t('profilePinLabel'), 'aria-label': t('profilePinLabel') });

    const listEl = h('div', { class: 'profile-admin-list' });

    const loadList = async () => {
      try {
        const data = await api('/api/auth/profiles');
        state.profiles = Array.isArray(data && data.profiles) ? data.profiles : [];
      } catch (error) {
        setMessage(errorMessage(error, 'serverDown'), true);
        return;
      }
      listEl.textContent = '';
      for (const profile of state.profiles) {
        const rowRating = h(
          'select',
          { class: 'select', 'aria-label': t('profileRatingLabel') },
          [
            ['x', t('ratingAdult')],
            ['r', t('ratingR')],
            ['pg13', t('ratingPg13')],
            ['kids', t('ratingKids')],
          ].map(([value, label]) => h('option', { value, text: label })),
        );
        rowRating.value = profile.maxRating || 'x';
        const rowPin = h('input', {
          class: 'login-input profile-row-pin',
          type: 'password',
          inputmode: 'numeric',
          maxlength: '6',
          placeholder: profile.hasPin ? t('profilePinChange') : t('profilePinSet'),
          'aria-label': t('profilePinLabel'),
        });
        const saveBtn = h('button', {
          class: 'btn btn-secondary btn-sm',
          type: 'button',
          text: t('save'),
          onClick: async () => {
            const body = { maxRating: rowRating.value };
            const pin = rowPin.value.trim();
            if (pin !== '') body.pin = pin;
            try {
              await api('/api/auth/profiles/' + encodeURIComponent(profile.username), { method: 'PUT', body });
              setMessage(t('profileUpdated', { username: profile.username }), false);
              if (state.profile && state.profile.username.toLowerCase() === profile.username.toLowerCase()) {
                state.profile.maxRating = rowRating.value;
                if (pin !== '') state.profile.hasPin = true;
              }
              await loadList();
            } catch (error) {
              setMessage(errorMessage(error, 'genericError'), true);
            }
          },
        });
        const deleteBtn = h('button', {
          class: 'btn btn-ghost btn-sm',
          type: 'button',
          text: t('delete'),
          disabled: state.profile && state.profile.username.toLowerCase() === profile.username.toLowerCase(),
          onClick: async () => {
            if (!window.confirm(t('profileDeleteConfirm', { username: profile.username }))) return;
            try {
              await api('/api/auth/profiles/' + encodeURIComponent(profile.username), { method: 'DELETE' });
              setMessage(t('profileDeleted', { username: profile.username }), false);
              await loadList();
            } catch (error) {
              setMessage(errorMessage(error, 'genericError'), true);
            }
          },
        });
        listEl.appendChild(
          h(
            'div',
            { class: 'profile-admin-row' },
            h(
              'div',
              { class: 'profile-admin-name' },
              h('strong', { text: profile.username }),
              h('span', { class: 'profile-role', text: profileRoleLabel(profile) }),
            ),
            h('div', { class: 'profile-admin-fields' }, rowRating, rowPin, saveBtn, deleteBtn),
          ),
        );
      }
    };

    const createForm = h(
      'form',
      {
        class: 'profile-admin-form',
        onSubmit: async (event) => {
          event.preventDefault();
          const username = usernameInput.value.trim();
          if (username === '') {
            setMessage(t('profileNameRequired'), true);
            return;
          }
          const password = passwordInput.value;
          if (password !== '' && password.length < 8) {
            setMessage(t('profilePasswordShort'), true);
            return;
          }
          const body = {
            username,
            role: roleSelect.value,
            maxRating: ratingSelect.value,
          };
          if (password !== '') body.password = password;
          const pin = pinInput.value.trim();
          if (pin !== '') body.pin = pin;
          try {
            await api('/api/auth/profiles', { method: 'POST', body });
            usernameInput.value = '';
            passwordInput.value = '';
            pinInput.value = '';
            setMessage(t('profileCreated', { username }), false);
            await loadList();
          } catch (error) {
            setMessage(errorMessage(error, 'genericError'), true);
          }
        },
      },
      h('div', { class: 'profile-admin-grid' }, usernameInput, passwordInput, roleSelect, ratingSelect, pinInput),
      h(
        'div',
        { class: 'modal-actions' },
        h('button', { class: 'btn btn-primary', type: 'submit', text: t('createProfileAction') }),
      ),
    );

    card.append(
      h(
        'div',
        { class: 'modal-head' },
        h('h2', { text: t('manageProfilesTitle') }),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('close'), onClick: close }),
      ),
      h('h3', { text: t('createProfileTitle') }),
      createForm,
      messageEl,
      h('h3', { text: t('existingProfilesTitle') }),
      listEl,
    );
    await loadList();
  }

  // ------------------------------------------------------------------ auth

  function renderOtpCard(container, options) {
    const opts = options || {};
    const errorEl = h('p', { class: 'inline-error login-error hidden', role: 'alert' });
    const phoneInput = h('input', {
      class: 'login-input', type: 'tel', inputmode: 'tel', autocomplete: 'tel',
      placeholder: '04121234567', 'aria-label': t('whatsappLabel'),
    });
    const cedulaInput = h('input', {
      class: 'login-input', type: 'text', inputmode: 'text', autocomplete: 'off',
      placeholder: 'V12345678', 'aria-label': t('cedulaLabel'),
    });
    const codeInput = h('input', {
      class: 'login-input', type: 'text', inputmode: 'numeric', maxlength: '6', autocomplete: 'one-time-code',
      placeholder: '123456', 'aria-label': t('otpLabel'),
    });
    const sendBtn = h('button', { class: 'btn btn-primary login-submit', type: 'submit', text: t('sendOtpAction') });
    const verifyBtn = h('button', { class: 'btn btn-primary login-submit', type: 'submit', text: t('verifyOtpAction') });
    const backBtn = h('button', {
      class: 'btn btn-secondary btn-block', type: 'button', text: t('back'),
      onClick: () => { codeStep.classList.add('hidden'); dataStep.classList.remove('hidden'); errorEl.classList.add('hidden'); },
    });
    const dataStep = h('form', {
      class: 'login-form',
      onSubmit: async (event) => {
        event.preventDefault();
        errorEl.classList.add('hidden');
        sendBtn.disabled = true;
        sendBtn.textContent = t('sendingOtp');
        try {
          await api('/api/auth/otp/request', {
            method: 'POST',
            body: { phone: phoneInput.value.trim(), cedula: cedulaInput.value.trim() },
          });
          dataStep.classList.add('hidden');
          codeStep.classList.remove('hidden');
          codeInput.value = '';
          codeInput.focus();
          errorEl.textContent = t('otpSent');
          errorEl.classList.remove('hidden');
          errorEl.classList.remove('inline-error');
          errorEl.classList.add('login-status');
        } catch (error) {
          errorEl.textContent = errorMessage(error, 'genericError');
          errorEl.classList.remove('hidden');
          errorEl.classList.add('inline-error');
        } finally {
          sendBtn.disabled = false;
          sendBtn.textContent = t('sendOtpAction');
        }
      },
    },
      h('label', { class: 'login-field' }, h('span', { text: t('whatsappLabel') }), phoneInput),
      h('label', { class: 'login-field' }, h('span', { text: t('cedulaLabel') }), cedulaInput),
      sendBtn,
    );
    const codeStep = h('form', {
      class: 'login-form hidden',
      onSubmit: async (event) => {
        event.preventDefault();
        errorEl.classList.add('hidden');
        verifyBtn.disabled = true;
        verifyBtn.textContent = t('verifyingOtp');
        try {
          const result = await api('/api/auth/otp/verify', {
            method: 'POST',
            body: { phone: phoneInput.value.trim(), cedula: cedulaInput.value.trim(), code: codeInput.value.trim() },
          });
          if (opts.onVerified) opts.onVerified(result || {});
        } catch (error) {
          errorEl.textContent = errorMessage(error, 'genericError');
          errorEl.classList.remove('hidden');
          errorEl.classList.add('inline-error');
        } finally {
          verifyBtn.disabled = false;
          verifyBtn.textContent = t('verifyOtpAction');
        }
      },
    },
      h('label', { class: 'login-field' }, h('span', { text: t('otpLabel') }), codeInput),
      verifyBtn,
      backBtn,
    );
    container.append(dataStep, codeStep, errorEl);
  }

  function showLoginScreen(message) {
    if (state.watch) cleanupWatch({ save: true });
    state.view = 'login';
    document.body.classList.remove('watching');
    document.title = t('loginPageTitle');

    const app = document.getElementById('app');
    app.textContent = '';

    const card = h(
      'div',
      { class: 'login-card' },
      h(
        'div',
        { class: 'login-brand' },
        h('span', { class: 'brand-mark', 'aria-hidden': 'true', text: '▶' }),
        h('span', { text: t('appTitle') }),
      ),
      h('p', { class: 'login-brand-sub', text: t('authBrandSubtitle') }),
      h('h1', { class: 'login-title', text: t('otpLoginTitle') }),
      h('p', { class: 'login-subtitle', text: message || t('otpLoginSubtitle') }),
    );
    const formHost = h('div');
    card.appendChild(formHost);
    card.appendChild(h('p', { class: 'login-admin-link' },
      h('a', { href: '/admin', text: t('adminPanelLink') }),
    ));
    renderOtpCard(formHost, {
      onVerified: (result) => {
        state.authRequired = true;
        state.authEnabled = true;
        state.account = result.account || null;
        const profiles = Array.isArray(result.profiles) ? result.profiles : [];
        state.profiles = profiles;
        state.user = profiles[0] || null;
        showProfilePicker('', profiles);
      },
    });
    app.appendChild(h('main', { class: 'login-screen' }, card));
    window.setTimeout(() => {
      const first = formHost.querySelector('input');
      if (first) first.focus();
    }, 60);
  }

  async function showVincularPage() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code') || '';
    document.body.classList.remove('watching');
    document.title = t('linkTvTitle');
    const app = document.getElementById('app');
    app.textContent = '';
    const card = h(
      'div',
      { class: 'login-card' },
      h(
        'div',
        { class: 'login-brand' },
        h('span', { class: 'brand-mark', 'aria-hidden': 'true', text: '▶' }),
        h('span', { text: t('appTitle') }),
      ),
      h('h1', { class: 'login-title', text: t('linkTvTitle') }),
      h('p', { class: 'login-subtitle', text: code ? t('linkTvSubtitle') : t('linkTvMissingCode') }),
    );
    app.appendChild(h('main', { class: 'login-screen' }, card));
    if (!code) return;

    let me = null;
    try {
      const response = await fetch('/api/auth/me', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (response.ok) me = await response.json();
    } catch (_) {}
    if (me && me.user && me.account) {
      const msg = h('p', { class: 'login-status' });
      const button = h('button', {
        class: 'btn btn-primary login-submit', type: 'button', text: t('linkTvConfirmAction'),
        onClick: async () => {
          button.disabled = true;
          try {
            await api('/api/auth/qr/approve', { method: 'POST', body: { token: code } });
            card.textContent = '';
            card.append(
              h('h1', { class: 'login-title', text: t('linkTvSuccessTitle') }),
              h('p', { class: 'login-subtitle', text: t('linkTvSuccessSubtitle') }),
              h('a', { class: 'btn btn-primary login-submit', href: '/', text: t('openAppAction') }),
            );
          } catch (error) {
            msg.textContent = errorMessage(error, 'genericError');
            msg.classList.add('inline-error');
            button.disabled = false;
          }
        },
      });
      card.append(
        h('p', { class: 'login-subtitle', text: t('linkTvAccount', { name: me.account.name || me.user.username }) }),
        button, msg,
      );
      return;
    }
    const formHost = h('div');
    card.appendChild(h('p', { class: 'login-subtitle', text: t('linkTvLoginFirst') }));
    card.appendChild(formHost);
    renderOtpCard(formHost, { onVerified: () => { showVincularPage(); } });
  }

  function handleSessionExpired() {
    if (!state.authEnabled || state.view === 'login') return;
    state.user = null;
    state.account = null;
    state.profile = null;
    showLoginScreen(t('sessionExpired'));
  }

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch (_error) {
      // Aunque falle la petición, se limpia la sesión local.
    }
    if (state.watch) cleanupWatch({ save: true });
    state.user = null;
    state.account = null;
    state.profile = null;
    state.profilePin = '';
    state.authEnabled = true;
    showLoginScreen();
  }

  // ------------------------------------------------------------------ init

  function freshCatalogState(previousSeq) {
    return {
      query: '',
      type: '',
      page: 0,
      totalPages: 0,
      totalResults: 0,
      items: [],
      loading: false,
      loadingMore: false,
      error: null,
      requestSeq: (Number(previousSeq) || 0) + 1,
    };
  }

  function startApp() {
    state.detailSeq += 1;
    state.releaseSeq += 1;
    state.detail = null;
    state.detailSeason = 0;
    state.releases = null;
    state.watch = null;
    state.watchData = null;
    state.continueItems = [];
    state.catalog = freshCatalogState(state.catalog.requestSeq);
    state.view = 'browse';
    buildShell();
    const hist = { lanvod: true, view: 'browse' };
    history.replaceState(hist, '', '#/');
    showFromHistory(hist);
    if (!state.listenersAttached) {
      state.listenersAttached = true;
      window.addEventListener('popstate', onPopState);
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('scroll', maybeLoadMoreOnScroll, { passive: true });
      window.addEventListener('resize', maybeLoadMoreOnScroll);
    }
  }

  async function init() {
    try {
      const response = await fetch('/web/strings/es.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('strings');
      strings = await response.json();
    } catch (_error) {
      const app = document.getElementById('app');
      if (app) app.textContent = BOOT_FALLBACK;
      return;
    }

    state.preferredAudio = loadPreferredAudio();
    let meData = null;
    try {
      const response = await fetch('/api/auth/me', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (response.ok) {
        meData = await response.json();
        state.authRequired = !!(meData && meData.authEnabled === true && meData.authRequired !== false);
        state.authEnabled = state.authRequired;
        state.user = meData && meData.user ? meData.user : null;
        state.account = meData && meData.account ? meData.account : null;
      }
    } catch (_error) {
      state.authEnabled = false;
      state.authRequired = false;
      state.user = null;
      state.account = null;
    }

    if (window.location.pathname === '/vincular') {
      void showVincularPage();
      return;
    }
    if (state.authRequired && !state.user) {
      showLoginScreen();
      return;
    }
    if (state.authRequired && state.user) {
      if (meData && meData.account && Array.isArray(meData.account.profiles) && meData.account.profiles.length > 0) {
        state.profiles = meData.account.profiles;
        showProfilePicker('', meData.account.profiles);
        return;
      }
      state.profile = state.user;
      state.profilePin = '';
      startApp();
      return;
    }
    showProfilePicker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
