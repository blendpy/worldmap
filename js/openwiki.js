/*************************************************************************
 * OPENWIKI — Wiki-Place Viewer (7-Layer wiki_places.pmtiles)
 * - 7 toggleable source-layers: Mountains, Volcanoes, Parks, Universities,
 *   Museums, Religious, Major Cities
 * - Emoji Markers toggle checkbox (offline canvas sprites)
 * - Tier detail filter (T1 z2+, T2 z5+, T3 z7+)
 * - Embedded airport wikiSlug lookup + non-stop flights display & fallback
 * - Shared Wikipedia Summary / Elevation switcher across all tabs
 * - Uncropped thumbnails + automatic B&W / graphic photo replacement
 * - Multilingual (en/es/pt/fr) waterfall, dam, lake & shipwreck cards
 *************************************************************************/
(function () {
    const SRC_PMTILES  = 'src-openwiki-pmtiles';
    const SRC_SELECTED = 'src-openwiki-selected';
    const LYR_SELECTED = 'lyr-openwiki-selected';

    const HIT_PAD = 10;

    const DEFAULT_PMTILES_URL =
        'https://blendpy.github.io/bigdata/worldmap/pmtiles/wiki_places.pmtiles';

    const AIRPORT_NAME_RE = /\b(?:airport|airfield|aerodrome|heliport|air\s*base)\b/i;

    // Graphic / non-photo detection for Wikipedia images
    const GRAPHIC_EXT_RE = /\.(?:svg|gif)(?:\.png)?(?:[?#]|$)/i;
    const PHOTO_EXT_RE   = /\.(?:jpe?g|webp)(?:[?#]|$)/i;
    const GRAPHIC_NAME_RE =
        /(?:flag[_ -]?of|coat[_ -]?of[_ -]?arms|seal[_ -]?of|arms[_ -]?of|blason|wappen|escudo|emblem|crest|insignia|logo|wordmark|locator|location[_ -]?map|blank[_ -]?map|relief[_ -]?location|adm[_ -]?location|[_ -]map(?:\.|[_ -])|map[_ -]?of|karte|carte|diagram|chart|graph|icon|symbol|shield|badge|route[_ -]?marker|highway|interstate|outline|in[_ -]?the[_ -]?world|on[_ -]?the[_ -]?globe|subdivisions|districts|panorama[_ -]?diagram|wikivoyage|commons-logo|question[_ -]?book)/i;

    // 7 source-layers inside wiki_places.pmtiles
    const CATEGORIES = {
        mountains: {
            label: 'Mountains',
            color: '#a855f7',
            emoji: '⛰️',
            defaultOn: true,
            metricLabel: 'Elevation',
            unit: 'm'
        },
        volcanoes: {
            label: 'Volcanoes',
            color: '#dc2626',
            emoji: '🌋',
            defaultOn: true,
            metricLabel: 'Elevation',
            unit: 'm'
        },
        parks: {
            label: 'Parks',
            color: '#10b981',
            emoji: '🌲',
            defaultOn: true,
            metricLabel: 'Area',
            unit: 'km²'
        },
        universities: {
            label: 'Universities',
            color: '#4f46e5',
            emoji: '🎓',
            defaultOn: true,
            metricLabel: '',
            unit: ''
        },
        museums: {
            label: 'Museums',
            color: '#d97706',
            emoji: '🏛️',
            defaultOn: true,
            metricLabel: '',
            unit: ''
        },
        religious: {
            label: 'Religious',
            color: '#c026d3',
            emoji: '⛪',
            defaultOn: true,
            metricLabel: '',
            unit: ''
        },
        cities: {
            label: 'Major Cities',
            color: '#991b1b',
            emoji: '🏙️',
            defaultOn: true,
            metricLabel: 'Population',
            unit: ''
        }
    };

    const CAT_KEYS = Object.keys(CATEGORIES);

    const circleLayerId = (cat) => `lyr-openwiki-${cat}`;
    const emojiLayerId  = (cat) => `lyr-openwiki-${cat}-emoji`;
    const ALL_HIT_LAYERS = CAT_KEYS.flatMap((cat) => [circleLayerId(cat), emojiLayerId(cat)]);

    const state = {
        visible: false,
        maxTier: 3, // 3 = All Tiers (Auto), 2 = T1-T2, 1 = T1 Major Only
        useEmoji: false,
        activeCats: Object.fromEntries(CAT_KEYS.map((k) => [k, CATEGORIES[k].defaultOn])),
        pmtilesProtocol: null,
        pmtilesArchive: null,
        pmtilesHeader: null,
        pmtilesUrl: '',
        pmtilesLoaded: false,
        summaryCache: new Map(),
        mediaCache: new Map(),
        activeArticle: null,
        activeReqId: 0,
        mapEventsBound: false,
        emojiIconsReady: false,
        hovering: false,
        autoScrollSummary: true
    };

    /*********************************************************************
     * 1. GLOBAL HELPERS FOR map_app.js & openflights.js
     *********************************************************************/
    function getActiveInteractiveLayers() {
        if (!state.visible || typeof map === 'undefined' || !map) return [];
        return ALL_HIT_LAYERS.filter(
            (id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') === 'visible'
        );
    }

    function queryWikiAtPoint(point) {
        const activeLayers = getActiveInteractiveLayers();
        if (!activeLayers.length) return [];
        const bbox = [
            [point.x - HIT_PAD, point.y - HIT_PAD],
            [point.x + HIT_PAD, point.y + HIT_PAD]
        ];
        return map.queryRenderedFeatures(bbox, { layers: activeLayers });
    }

    window.setInspectorMode = function (mode) {
        const elevCard = document.getElementById('elevation-inspector-card');
        const wikiCard = document.getElementById('wiki-summary-card');
        if (!elevCard || !wikiCard) return;

        const showWiki = mode === 'wiki';
        elevCard.classList.toggle('hidden', showWiki);
        wikiCard.classList.toggle('hidden', !showWiki);
    };

    function scrollSummaryIntoView(behavior = 'smooth') {
        const card = document.getElementById('merged-inspector-card') || document.getElementById('wiki-summary-card');
        if (!card || card.classList.contains('hidden')) return;

        const scroller = card.closest('.overflow-y-auto');
        if (!scroller) {
            card.scrollIntoView({ behavior, block: 'nearest' });
            return;
        }

        requestAnimationFrame(() => {
            const scrollerRect = scroller.getBoundingClientRect();
            const cardRect = card.getBoundingClientRect();
            const pad = 12;

            const cardTop = cardRect.top - scrollerRect.top + scroller.scrollTop;
            const cardBottom = cardTop + cardRect.height;
            const viewHeight = scroller.clientHeight;

            let targetTop;
            if (cardRect.height + pad * 2 <= viewHeight) {
                if (cardBottom + pad > scroller.scrollTop + viewHeight) {
                    targetTop = cardBottom + pad - viewHeight;
                } else if (cardTop - pad < scroller.scrollTop) {
                    targetTop = cardTop - pad;
                } else {
                    return;
                }
            } else {
                targetTop = cardTop - pad;
            }

            scroller.scrollTo({
                top: Math.max(0, targetTop),
                behavior
            });
        });
    }

    function revealSummaryCard(shouldReveal = true) {
        window.setInspectorMode('wiki');
        state.autoScrollSummary = !!shouldReveal;
        if (!shouldReveal) return;
        if (typeof setLeftPanelCollapsed === 'function') setLeftPanelCollapsed(false);

        const card = document.getElementById('wiki-summary-card');
        if (card && card.closest('#tab-panel-wiki') && typeof switchTab === 'function') {
            switchTab('wiki');
        }
        scrollSummaryIntoView('smooth');
    }

    window.isOpenWikiHit = function (point) {
        return queryWikiAtPoint(point).length > 0;
    };

    window.isOpenWikiVisible = function () {
        return !!state.visible;
    };

    /*********************************************************************
     * 2. EMOJI SPRITES, VISIBILITY & TIER FILTERS
     *********************************************************************/
    function ensureEmojiIcons() {
        if (state.emojiIconsReady || typeof map === 'undefined' || !map) return;
        const size = 48;
        for (const key of CAT_KEYS) {
            const imgId = `wiki-emoji-${key}`;
            if (map.hasImage(imgId)) continue;

            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');

            ctx.beginPath();
            ctx.arc(size / 2, size / 2, 20, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = CATEGORIES[key].color;
            ctx.stroke();

            ctx.font = '24px "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(CATEGORIES[key].emoji, size / 2, size / 2 + 1.5);

            const imgData = ctx.getImageData(0, 0, size, size);
            map.addImage(imgId, imgData, { pixelRatio: 2 });
        }
        state.emojiIconsReady = true;
    }

    function updateLayerVisibilities() {
        if (typeof map === 'undefined' || !map) return;

        const setVis = (id, on) => {
            if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
        };

        for (const cat of CAT_KEYS) {
            const catOn = state.visible && state.pmtilesLoaded && !!state.activeCats[cat];
            setVis(circleLayerId(cat), catOn && !state.useEmoji);
            setVis(emojiLayerId(cat),  catOn && state.useEmoji);
        }
        setVis(LYR_SELECTED, state.visible);
    }

    function applyTierFilters() {
        if (typeof map === 'undefined' || !map) return;
        const tierFilter = state.maxTier < 3
            ? ['<=', ['coalesce', ['get', 't'], 3], state.maxTier]
            : null;

        for (const cat of CAT_KEYS) {
            if (map.getLayer(circleLayerId(cat))) map.setFilter(circleLayerId(cat), tierFilter);
            if (map.getLayer(emojiLayerId(cat)))  map.setFilter(emojiLayerId(cat), tierFilter);
        }
        updateFilterHint();
    }

    function updateFilterHint() {
        const el = document.getElementById('wiki-filter-hint');
        if (!el) return;
        const tierLabel = state.maxTier === 1
            ? 'T1 Major only (z2+)'
            : state.maxTier === 2
                ? 'T1–T2 (z2–z5+)'
                : 'Auto tiers (T1 z2+, T2 z5+, T3 z7+)';
        const markerLabel = state.useEmoji ? 'emoji icons' : 'circle markers';
        el.textContent = `${tierLabel} · ${markerLabel}`;
    }

    /*********************************************************************
     * 3. UI BUILDER (MOUNTS CONTROLS INTO #wiki-place-panel)
     *********************************************************************/
    function buildPanelUI() {
        const container = document.getElementById('wiki-place-panel');
        if (!container) return;

        const catChipsHtml = CAT_KEYS.map((key) => {
            const cfg = CATEGORIES[key];
            const checkedAttr = state.activeCats[key] ? 'checked' : '';
            return `
                <label class="flex items-center gap-1.5 px-2 py-1 rounded-md bg-white border border-slate-200 hover:border-slate-300 text-[10px] font-semibold text-slate-700 cursor-pointer select-none">
                    <input type="checkbox" data-wiki-cat="${key}" ${checkedAttr} class="w-3 h-3 accent-amber-600 rounded cursor-pointer shrink-0" />
                    <span class="w-2 h-2 rounded-full shrink-0" style="background:${cfg.color}"></span>
                    <span class="truncate">${cfg.emoji} ${cfg.label}</span>
                </label>
            `;
        }).join('');

        const hasSharedSummary = !!document.getElementById('wiki-summary-card');
        const fallbackSummaryHtml = hasSharedSummary ? '' : `
            <div id="wiki-summary-card" class="p-3.5 rounded-xl border border-slate-200 bg-white shadow-sm space-y-2">
                <div class="flex items-center justify-between gap-2">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-amber-600">Wikipedia Summary</span>
                    <button type="button" id="wiki-clear-selection" class="hidden text-[10px] text-slate-400 hover:text-slate-700 cursor-pointer">Clear</button>
                </div>
                <div id="wiki-summary-body" class="text-xs text-slate-500 leading-relaxed">
                    Click an airport, waterfall, dam, shipwreck, or Wiki-Place marker on the map to view its Wikipedia summary here.
                </div>
            </div>
        `;

        container.innerHTML = `
            <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/80 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                        <i class="fa-solid fa-book-atlas text-amber-600 text-xs"></i>
                        <span class="text-xs font-bold text-slate-800">Wiki-Place Layer</span>
                        <span id="wiki-status-badge" class="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">Off</span>
                    </div>
                    <label class="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
                        <span>Show</span>
                        <input type="checkbox" id="toggle-wiki-layer" class="w-4 h-4 accent-amber-600 rounded cursor-pointer" />
                    </label>
                </div>

                <!-- Display Options: Tier Detail & Emoji Toggle -->
                <div class="space-y-2 pt-1.5 border-t border-slate-200">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Detail Tier</span>
                        <select id="wiki-tier-select"
                            class="px-2 py-0.5 text-[11px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-amber-500">
                            <option value="3" selected>All Tiers (Auto)</option>
                            <option value="2">T1–T2 Only</option>
                            <option value="1">T1 Major Only</option>
                        </select>
                    </div>

                    <div class="flex items-center justify-between gap-2 text-[11px]">
                        <label class="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer select-none">
                            <input type="checkbox" id="toggle-wiki-emoji" class="w-3.5 h-3.5 accent-amber-600 rounded cursor-pointer" />
                            <span>Emoji Markers</span>
                        </label>
                        <label class="py-0.5 px-2 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-[10px] font-semibold text-slate-700 cursor-pointer">
                            <i class="fa-solid fa-folder-open text-amber-600 mr-1"></i>Local .pmtiles
                            <input type="file" id="wiki-pmtiles-file" accept=".pmtiles" class="hidden" />
                        </label>
                    </div>

                    <!-- Category Checkboxes -->
                    <div class="flex items-center justify-between pt-0.5">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-500">Categories</span>
                        <div class="flex items-center gap-2 text-[10px] font-semibold">
                            <button type="button" id="wiki-cats-all" class="text-sky-600 hover:underline">All</button>
                            <button type="button" id="wiki-cats-none" class="text-slate-500 hover:underline">None</button>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 gap-1">
                        ${catChipsHtml}
                    </div>
                    <div id="wiki-filter-hint" class="text-[10px] font-mono-code text-slate-500">
                        Auto tiers (T1 z2+, T2 z5+, T3 z7+) · circle markers
                    </div>
                </div>

                <div id="wiki-meta-line" class="text-[10px] text-slate-500">
                    Toggle Show to load wiki_places.pmtiles (7 layers).
                </div>
            </div>
            ${fallbackSummaryHtml}
        `;

        bindUIEvents();
    }

    function syncCategoryCheckboxes() {
        document.querySelectorAll('[data-wiki-cat]').forEach((cb) => {
            const key = cb.dataset.wikiCat;
            if (key in state.activeCats) cb.checked = !!state.activeCats[key];
        });
    }

    function bindUIEvents() {
        document.getElementById('toggle-wiki-layer')?.addEventListener('change', (e) => {
            setWikiVisible(e.target.checked);
        });

        document.getElementById('toggle-wiki-emoji')?.addEventListener('change', (e) => {
            state.useEmoji = e.target.checked;
            ensureEmojiIcons();
            updateLayerVisibilities();
            updateFilterHint();
        });

        document.getElementById('wiki-tier-select')?.addEventListener('change', (e) => {
            state.maxTier = Number(e.target.value) || 3;
            applyTierFilters();
        });

        document.querySelectorAll('[data-wiki-cat]').forEach((cb) => {
            cb.addEventListener('change', (e) => {
                const key = e.target.dataset.wikiCat;
                if (key in state.activeCats) {
                    state.activeCats[key] = e.target.checked;
                    updateLayerVisibilities();
                }
            });
        });

        document.getElementById('wiki-cats-all')?.addEventListener('click', () => {
            CAT_KEYS.forEach((k) => { state.activeCats[k] = true; });
            syncCategoryCheckboxes();
            updateLayerVisibilities();
        });
        document.getElementById('wiki-cats-none')?.addEventListener('click', () => {
            CAT_KEYS.forEach((k) => { state.activeCats[k] = false; });
            syncCategoryCheckboxes();
            updateLayerVisibilities();
        });

        document.getElementById('wiki-pmtiles-file')?.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            if (file) loadPMTilesFromFile(file);
        });

        document.getElementById('wiki-clear-selection')?.addEventListener('click', clearSelection);
    }

    function setBadge(text, active = true) {
        const badge = document.getElementById('wiki-status-badge');
        if (!badge) return;
        badge.textContent = text;
        badge.className = active
            ? 'text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-800'
            : 'text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-600';
    }

    function setMetaLine(text) {
        const el = document.getElementById('wiki-meta-line');
        if (el) el.textContent = text;
    }

    /*********************************************************************
     * 4. MAPLIBRE SOURCES, 7 PMTILES LAYERS & EVENTS
     *********************************************************************/
    function ensurePMTilesProtocol() {
        if (state.pmtilesProtocol || typeof pmtiles === 'undefined') return;
        if (!window.__sharedPMTilesProtocol) {
            window.__sharedPMTilesProtocol = new pmtiles.Protocol();
            maplibregl.addProtocol('pmtiles', window.__sharedPMTilesProtocol.tile);
        }
        state.pmtilesProtocol = window.__sharedPMTilesProtocol;
    }

    function bindMapEventsOnce() {
        if (state.mapEventsBound || typeof map === 'undefined' || !map) return;
        state.mapEventsBound = true;

        map.on('mousemove', (e) => {
            if (!state.visible || (typeof isOpenDrawActive === 'function' && isOpenDrawActive())) {
                if (state.hovering) {
                    state.hovering = false;
                    map.getCanvas().style.cursor = '';
                }
                return;
            }
            const hit = queryWikiAtPoint(e.point).length > 0;
            if (hit !== state.hovering) {
                state.hovering = hit;
                map.getCanvas().style.cursor = hit ? 'pointer' : '';
            }
        });

        map.on('click', (e) => {
            if (!state.visible) return;
            if (typeof isOpenDrawActive === 'function' && isOpenDrawActive()) return;

            const hits = queryWikiAtPoint(e.point);
            if (!hits.length) return;

            if (e.originalEvent) e.originalEvent._skipMapInspect = true;

            // Prioritize T1 ahead of T2/T3, then highest inlinks (i)
            hits.sort((a, b) => {
                const ta = Number(a.properties?.t ?? 3);
                const tb = Number(b.properties?.t ?? 3);
                if (ta !== tb) return ta - tb;
                return (Number(b.properties?.i) || 0) - (Number(a.properties?.i) || 0);
            });

            const feat = hits[0];
            const p = feat.properties || {};
            const name = String(p.n || '').trim();
            if (!name) return;

            const cat = feat.sourceLayer || '';
            const wikiSlug = String(p.w || '').trim() || name.replace(/ /g, '_');
            const coords = feat.geometry?.type === 'Point'
                ? feat.geometry.coordinates
                : [e.lngLat.lng, e.lngLat.lat];

            const placeMeta = {
                isWikiPlace: true,
                cat,
                name,
                qid: p.id || '',
                tier: p.t || 3,
                typeLabel: p.ty || '',
                extraVal: p.v !== undefined && p.v !== null && p.v !== '' ? Number(p.v) : null,
                lon: coords[0],
                lat: coords[1]
            };

            selectWikiFeature(name, coords, wikiSlug, placeMeta);
        });
    }

    function ensureSelectionLayer() {
        bindMapEventsOnce();
        ensureEmojiIcons();

        if (!map.getSource(SRC_SELECTED)) {
            map.addSource(SRC_SELECTED, {
                type: 'geojson',
                data: { type: 'FeatureCollection', features: [] }
            });
        }

        if (!map.getLayer(LYR_SELECTED)) {
            map.addLayer({
                id: LYR_SELECTED,
                type: 'circle',
                source: SRC_SELECTED,
                layout: { visibility: 'none' },
                paint: {
                    'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 11, 8, 15, 14, 18],
                    'circle-color': 'rgba(14, 165, 233, 0.28)',
                    'circle-stroke-color': '#0ea5e9',
                    'circle-stroke-width': 2.5
                }
            });
        }
    }

    function mountPMTilesLayers(pmtilesUrl, header) {
        ensureSelectionLayer();

        for (const cat of CAT_KEYS) {
            if (map.getLayer(circleLayerId(cat))) map.removeLayer(circleLayerId(cat));
            if (map.getLayer(emojiLayerId(cat)))  map.removeLayer(emojiLayerId(cat));
        }
        if (map.getSource(SRC_PMTILES)) map.removeSource(SRC_PMTILES);

        map.addSource(SRC_PMTILES, {
            type: 'vector',
            url: pmtilesUrl,
            minzoom: header?.minZoom ?? 2,
            maxzoom: header?.maxZoom ?? 9
        });

        for (const cat of CAT_KEYS) {
            const cfg = CATEGORIES[cat];
            const catOn = state.visible && !!state.activeCats[cat];

            map.addLayer({
                id: circleLayerId(cat),
                type: 'circle',
                source: SRC_PMTILES,
                'source-layer': cat,
                layout: {
                    visibility: catOn && !state.useEmoji ? 'visible' : 'none',
                    'circle-sort-key': ['to-number', ['get', 'i'], 0]
                },
                paint: {
                    'circle-color': cfg.color,
                    'circle-stroke-color': '#ffffff',
                    'circle-stroke-width': 1.25,
                    'circle-opacity': 0.92,
                    'circle-radius': [
                        'interpolate', ['linear'], ['zoom'],
                        2,  ['match', ['coalesce', ['get', 't'], 3], 1, 4.8, 2, 3.8, 3.0],
                        8,  ['match', ['coalesce', ['get', 't'], 3], 1, 7.2, 2, 5.8, 4.8],
                        13, ['match', ['coalesce', ['get', 't'], 3], 1, 9.5, 2, 8.5, 7.5]
                    ]
                }
            });

            map.addLayer({
                id: emojiLayerId(cat),
                type: 'symbol',
                source: SRC_PMTILES,
                'source-layer': cat,
                layout: {
                    visibility: catOn && state.useEmoji ? 'visible' : 'none',
                    'icon-image': `wiki-emoji-${cat}`,
                    'icon-size': [
                        'interpolate', ['linear'], ['zoom'],
                        2,  ['match', ['coalesce', ['get', 't'], 3], 1, 0.62, 2, 0.56, 0.50],
                        8,  ['match', ['coalesce', ['get', 't'], 3], 1, 0.85, 2, 0.78, 0.72],
                        13, ['match', ['coalesce', ['get', 't'], 3], 1, 1.05, 2, 1.00, 0.95]
                    ],
                    'icon-allow-overlap': false,
                    'icon-padding': 1,
                    'symbol-sort-key': ['-', 0, ['to-number', ['get', 'i'], 0]]
                }
            });
        }

        state.pmtilesLoaded = true;
        applyTierFilters();
        updateLayerVisibilities();
    }

    async function loadPMTilesArchive(archive, pmtilesUrl, label) {
        ensurePMTilesProtocol();
        ensureSelectionLayer();

        setMetaLine(`Loading ${label}...`);
        const header = await archive.getHeader();

        state.pmtilesArchive = archive;
        state.pmtilesHeader  = header;
        state.pmtilesUrl     = pmtilesUrl;

        mountPMTilesLayers(pmtilesUrl, header);
        setMetaLine(`Loaded ${label} · 7 layers · z${header.minZoom}–${header.maxZoom}`);
        setBadge('PMTiles', true);
    }

    async function loadPMTilesFromUrl(url) {
        try {
            if (typeof pmtiles === 'undefined') {
                throw new Error('pmtiles.js library is not loaded in index.html');
            }
            ensurePMTilesProtocol();
            const archive = new pmtiles.PMTiles(url);
            state.pmtilesProtocol.add(archive);
            await loadPMTilesArchive(archive, `pmtiles://${url}`, url.split('/').pop() || 'wiki_places.pmtiles');
        } catch (err) {
            setMetaLine(`PMTiles error: ${err.message}`);
            setBadge('Error', false);
            if (typeof showStatus === 'function') showStatus(`Failed to load Wiki PMTiles: ${err.message}`, true);
        }
    }

    async function loadPMTilesFromFile(file) {
        try {
            if (typeof pmtiles === 'undefined') {
                throw new Error('pmtiles.js library is not loaded in index.html');
            }
            ensurePMTilesProtocol();
            const archive = new pmtiles.PMTiles(new pmtiles.FileSource(file));
            state.pmtilesProtocol.add(archive);
            state.visible = true;
            const cb = document.getElementById('toggle-wiki-layer');
            if (cb) cb.checked = true;
            await loadPMTilesArchive(archive, `pmtiles://${archive.source.getKey()}`, file.name);
        } catch (err) {
            setMetaLine(`Local PMTiles error: ${err.message}`);
            if (typeof showStatus === 'function') showStatus(`Failed to open .pmtiles: ${err.message}`, true);
        }
    }

    function setWikiVisible(visible) {
        state.visible = !!visible;
        const cb = document.getElementById('toggle-wiki-layer');
        if (cb && cb.checked !== state.visible) cb.checked = state.visible;

        ensureSelectionLayer();

        if (state.visible && !state.pmtilesLoaded) {
            setBadge('Loading...', true);
            loadPMTilesFromUrl(DEFAULT_PMTILES_URL);
            return;
        }

        updateLayerVisibilities();

        if (!state.visible) {
            setBadge('Off', false);
            if (state.hovering) {
                state.hovering = false;
                map.getCanvas().style.cursor = '';
            }
        } else {
            setBadge('PMTiles', true);
        }
    }

    /*********************************************************************
     * 5. AIRPORT LOOKUP (EMBEDDED SLUG FIRST, GEOSEARCH/NAME FALLBACK)
     *********************************************************************/
    function resolveEmbeddedAirportTitle(wikiSlug, iata) {
        let raw = typeof wikiSlug === 'string' ? wikiSlug.trim() : '';
        if (!raw && iata && typeof window !== 'undefined' && window.OPENFLIGHTS_DATA?.airports) {
            const code = String(iata).trim().toUpperCase();
            const rec = window.OPENFLIGHTS_DATA.airports[code];
            if (Array.isArray(rec) && typeof rec[6] === 'string') {
                raw = rec[6].trim();
            }
        }
        if (!raw) return '';

        const urlMatch = raw.match(/\/wiki\/([^?#]+)/i);
        if (urlMatch) {
            raw = urlMatch[1];
        } else {
            raw = raw.split('#')[0].split('?')[0];
        }

        try {
            raw = decodeURIComponent(raw);
        } catch {}

        return raw.replace(/^\/+|\/+$/g, '').replace(/_/g, ' ').trim();
    }

    function normalizeAirportMeta(airportName, iata, extraMeta) {
        const meta = extraMeta && typeof extraMeta === 'object' ? extraMeta : {};
        const upperCode = String(meta.code || iata || '').trim().toUpperCase();
        const ofRec = upperCode && typeof window !== 'undefined'
            ? window.OPENFLIGHTS_DATA?.airports?.[upperCode]
            : null;

        let nonstopFlights = null;
        if (meta.nonstopFlights !== null && meta.nonstopFlights !== undefined && Number.isFinite(Number(meta.nonstopFlights))) {
            nonstopFlights = Number(meta.nonstopFlights);
        } else if (Array.isArray(ofRec) && Number.isFinite(Number(ofRec[5]))) {
            nonstopFlights = Number(ofRec[5]);
        }

        return {
            name: String(meta.name || airportName || (Array.isArray(ofRec) ? ofRec[2] : '') || upperCode || 'Airport').trim(),
            code: upperCode,
            city: String(meta.city || (Array.isArray(ofRec) ? ofRec[3] : '') || '').trim(),
            country: String(meta.country || (Array.isArray(ofRec) ? ofRec[4] : '') || '').trim(),
            nonstopFlights,
            switchToWiki: meta.switchToWiki !== false
        };
    }

    function buildNonstopBannerHtml(airportMeta) {
        if (!airportMeta || !Number.isFinite(airportMeta.nonstopFlights)) return '';
        const count = airportMeta.nonstopFlights;
        const unit = count === 1 ? 'flight' : 'flights';
        const codeTag = airportMeta.code
            ? `<span class="font-mono-code font-bold text-sky-800">${escapeHtml(airportMeta.code)}</span> &middot; `
            : '';
        const clearRoutesBtn = typeof window.setOpenFlightsMode === 'function'
            ? `<button type="button" onclick="setOpenFlightsMode('airport', true)"
                    class="text-[10px] font-semibold text-sky-700 hover:text-sky-900 hover:underline shrink-0 cursor-pointer">
                    Clear routes
               </button>`
            : '';

        return `
            <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200/80 text-[11px] text-sky-900">
                <span class="flex items-center gap-1.5 font-medium">
                    <i class="fa-solid fa-plane-departure text-sky-600 text-[10px]"></i>
                    <span>${codeTag}Non-stop ${unit}: <b class="font-mono-code">${count.toLocaleString()}</b></span>
                </span>
                ${clearRoutesBtn}
            </div>
        `;
    }

    function renderAirportFallbackCard(container, airportMeta) {
        if (!container) return;
        const title = airportMeta.code && !airportMeta.name.toUpperCase().includes(airportMeta.code)
            ? `${airportMeta.code} — ${airportMeta.name}`
            : airportMeta.name;
        const locationLine = [airportMeta.city, airportMeta.country].filter(Boolean).join(', ');
        const nonstopHtml = buildNonstopBannerHtml(airportMeta);
        const searchUrl = `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(airportMeta.name)}`;

        container.innerHTML = `
            <div class="space-y-2">
                <div class="font-bold text-sm text-slate-900 leading-snug">${escapeHtml(title)}</div>
                ${locationLine ? `<div class="text-[11px] text-slate-500">${escapeHtml(locationLine)}</div>` : ''}
                ${nonstopHtml}
                <p class="text-[11px] text-slate-400">No Wikipedia summary available for this airport.</p>
                <div class="pt-0.5">
                    <a href="${escapeHtml(searchUrl)}" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 hover:text-sky-700 hover:underline">
                        Search on Wikipedia
                        <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                    </a>
                </div>
            </div>
        `;
        if (state.autoScrollSummary) scrollSummaryIntoView('smooth');
    }

    window.openWikiForAirport = async function (airportName, lon, lat, iata = '', wikiSlug = '', extraMeta = null) {
        const airportMeta = normalizeAirportMeta(airportName, iata, extraMeta);

        revealSummaryCard(airportMeta.switchToWiki);

        const hasCoords = Number.isFinite(Number(lon)) && Number.isFinite(Number(lat));
        const numLon = Number(lon);
        const numLat = Number(lat);
        const coords = hasCoords ? [numLon, numLat] : null;

        if (coords && map.getSource(SRC_SELECTED)) {
            map.getSource(SRC_SELECTED).setData({
                type: 'FeatureCollection',
                features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties: { label: airportMeta.name } }]
            });
        }

        const body = document.getElementById('wiki-summary-body');
        const clearBtn = document.getElementById('wiki-clear-selection');
        if (clearBtn) clearBtn.classList.remove('hidden');
        setHeaderZoomTarget(hasCoords ? numLon : null, hasCoords ? numLat : null);
        if (!body) return;

        const reqId = ++state.activeReqId;
        state.activeArticle = null;

        const showLoading = (msg) => {
            body.innerHTML = `
                <div class="space-y-2">
                    <div class="font-bold text-slate-900 text-sm">${escapeHtml(airportMeta.name)}</div>
                    ${buildNonstopBannerHtml(airportMeta)}
                    <div class="text-[11px] text-slate-400">
                        <i class="fa-solid fa-spinner fa-spin mr-1"></i>${escapeHtml(msg)}
                    </div>
                </div>
            `;
        };

        const tryLoadTitle = async (candidateTitle, candidateCoords, pageId) => {
            if (!candidateTitle) return false;
            const slug = candidateTitle.replace(/ /g, '_');
            const data = await fetchWikiSummary(slug);
            if (reqId !== state.activeReqId) return true;
            if (!data) return false;

            const fallbackUrl = pageId
                ? `https://en.wikipedia.org/?curid=${encodeURIComponent(pageId)}`
                : `https://en.wikipedia.org/wiki/${encodeURIComponent(slug)}`;

            await hydrateWikiArticle(body, slug, candidateCoords || coords, data, fallbackUrl, reqId, airportMeta);
            return true;
        };

        // 1. Fast path: embedded Wikipedia slug from openflights_data.js or airportflights_minordata.js
        const embeddedTitle = resolveEmbeddedAirportTitle(wikiSlug, iata);
        if (embeddedTitle) {
            showLoading('Loading Wikipedia summary...');
            const ok = await tryLoadTitle(embeddedTitle, coords, undefined);
            if (ok || reqId !== state.activeReqId) return;
        }

        // 2. Fallback: English Wikipedia geosearch near the airport coordinates
        showLoading('Searching Wikipedia for this airport...');
        if (hasCoords) {
            try {
                const geoUrl =
                    `https://en.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${numLat}|${numLon}&gsradius=5000&gslimit=10&format=json&origin=*`;
                const res = await fetch(geoUrl);
                if (reqId !== state.activeReqId) return;
                if (res.ok) {
                    const geoData = await res.json();
                    const hits = geoData.query?.geosearch || [];
                    const airportHit = hits.find((h) => AIRPORT_NAME_RE.test(h.title)) || hits[0];
                    if (airportHit?.title) {
                        const ok = await tryLoadTitle(airportHit.title, [airportHit.lon, airportHit.lat], airportHit.pageid);
                        if (ok || reqId !== state.activeReqId) return;
                    }
                }
            } catch {}
        }

        // 3. Last Wikipedia attempt: direct airport name lookup
        if (airportMeta.name && airportMeta.name !== embeddedTitle) {
            const ok = await tryLoadTitle(airportMeta.name, coords, undefined);
            if (ok || reqId !== state.activeReqId) return;
        }

        // 4. Wikipedia unavailable: show airport name and non-stop flight count
        if (reqId !== state.activeReqId) return;
        renderAirportFallbackCard(body, airportMeta);
    };

    /*********************************************************************
     * 6. PHOTO DETECTION, PIXEL ANALYSIS (B&W / LIMITED COLORS) & FALLBACK
     *********************************************************************/
    const pixelCheckCache = new Map();

    const PIXEL_RULES = {
        sampleSize: 48,
        maxTransparentRatio: 0.10,
        chromaThreshold: 20,
        minColoredRatio: 0.04,
        minAvgChroma: 8,
        maxUniqueColors: 24,
        maxSignificantColors: 10,
        maxTop5Share: 0.82
    };

    function normalizeProtoUrl(url) {
        if (!url) return '';
        return url.startsWith('//') ? 'https:' + url : url;
    }

    function isLikelyGraphic(urlOrTitle) {
        if (!urlOrTitle) return true;
        let decoded = urlOrTitle;
        try { decoded = decodeURIComponent(urlOrTitle); } catch {}
        if (GRAPHIC_EXT_RE.test(decoded)) return true;
        if (GRAPHIC_NAME_RE.test(decoded)) return true;
        if (/\.png(?:[?#]|$)/i.test(decoded) && !PHOTO_EXT_RE.test(decoded)) return true;
        return false;
    }

    function analyzeImagePixels(url) {
        if (!url) return Promise.resolve({ isPhoto: false, reason: 'missing' });
        if (pixelCheckCache.has(url)) return Promise.resolve(pixelCheckCache.get(url));

        return new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';

            const finish = (result) => {
                pixelCheckCache.set(url, result);
                resolve(result);
            };

            img.onload = () => {
                try {
                    const size = PIXEL_RULES.sampleSize;
                    const canvas = document.createElement('canvas');
                    canvas.width = size;
                    canvas.height = size;
                    const ctx = canvas.getContext('2d', { willReadFrequently: true });
                    ctx.imageSmoothingEnabled = false;
                    ctx.drawImage(img, 0, 0, size, size);

                    const { data } = ctx.getImageData(0, 0, size, size);
                    const totalPx = size * size;
                    const buckets = new Map();

                    let opaquePx = 0;
                    let transparentPx = 0;
                    let coloredPx = 0;
                    let chromaSum = 0;

                    for (let i = 0; i < data.length; i += 4) {
                        const r = data[i];
                        const g = data[i + 1];
                        const b = data[i + 2];
                        const a = data[i + 3];

                        if (a < 235) {
                            transparentPx++;
                            continue;
                        }
                        opaquePx++;

                        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
                        chromaSum += chroma;
                        if (chroma >= PIXEL_RULES.chromaThreshold) coloredPx++;

                        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
                        buckets.set(key, (buckets.get(key) || 0) + 1);
                    }

                    if (transparentPx / totalPx > PIXEL_RULES.maxTransparentRatio || opaquePx < 64) {
                        return finish({ isPhoto: false, reason: 'transparent-graphic', colors: buckets.size });
                    }

                    const coloredRatio = coloredPx / opaquePx;
                    const avgChroma = chromaSum / opaquePx;
                    if (coloredRatio < PIXEL_RULES.minColoredRatio || avgChroma < PIXEL_RULES.minAvgChroma) {
                        return finish({ isPhoto: false, reason: 'black-and-white', colors: buckets.size });
                    }

                    const counts = Array.from(buckets.values()).sort((a, b) => b - a);
                    const uniqueColors = counts.length;
                    const minBucket = opaquePx * 0.005;
                    const significantColors = counts.filter((c) => c >= minBucket).length;
                    const top5Share = counts.slice(0, 5).reduce((sum, c) => sum + c, 0) / opaquePx;

                    if (
                        uniqueColors <= PIXEL_RULES.maxUniqueColors ||
                        (significantColors <= PIXEL_RULES.maxSignificantColors && top5Share >= PIXEL_RULES.maxTop5Share)
                    ) {
                        return finish({ isPhoto: false, reason: 'limited-colors', colors: uniqueColors });
                    }

                    return finish({ isPhoto: true, reason: 'color-photo', colors: uniqueColors });
                } catch {
                    return finish({ isPhoto: true, reason: 'cors-unreadable' });
                }
            };

            img.onerror = () => finish({ isPhoto: false, reason: 'load-error' });
            img.src = url;
        });
    }

    function parseWikiLangSlug(rawSlug) {
        const str = String(rawSlug || '').trim();
        const m = str.match(/^(en|es|pt|fr):(.+)$/i);
        if (m) {
            return { lang: m[1].toLowerCase(), slug: m[2].trim().replace(/ /g, '_') };
        }
        return { lang: 'en', slug: str.replace(/ /g, '_') };
    }

    async function fetchArticlePhotoList(slug, lang = 'en') {
        const cacheKey = `${lang}:${slug}`;
        if (state.mediaCache.has(cacheKey)) return state.mediaCache.get(cacheKey);

        try {
            const res = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(slug)}`);
            if (!res.ok) return [];
            const payload = await res.json();
            const items = Array.isArray(payload.items) ? payload.items : [];

            const photos = [];
            const seenFiles = new Set();

            for (const item of items) {
                if (item.type !== 'image' || item.showInGallery === false) continue;
                const fileTitle = String(item.title || '');
                const cleanFile = fileTitle.replace(/^File:/i, '').trim();
                if (!cleanFile || seenFiles.has(cleanFile.toLowerCase())) continue;

                if (!PHOTO_EXT_RE.test(cleanFile) || GRAPHIC_NAME_RE.test(cleanFile)) continue;

                const srcset = Array.isArray(item.srcset) ? item.srcset : [];
                const pick = srcset.find((s) => s.scale === '2x') || srcset[srcset.length - 1] || srcset[0];
                const thumbUrl = normalizeProtoUrl(pick?.src || '');
                if (!thumbUrl) continue;

                const fullUrl =
                    `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(cleanFile.replace(/ /g, '_'))}?width=1600`;

                seenFiles.add(cleanFile.toLowerCase());
                photos.push({ thumbUrl, fullUrl, file: cleanFile });
                if (photos.length >= 8) break;
            }

            state.mediaCache.set(cacheKey, photos);
            return photos;
        } catch {
            return [];
        }
    }

    /*********************************************************************
     * 7. SIDEBAR WIKIPEDIA REST SUMMARY + UNCROPPED SMART PHOTO SWITCHER
     *********************************************************************/
    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    async function fetchWikiSummary(slug, lang = 'en') {
        if (!slug) return null;
        const cacheKey = `${lang}:${slug}`;
        if (state.summaryCache.has(cacheKey)) return state.summaryCache.get(cacheKey);
        try {
            const res = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(slug)}`);
            if (!res.ok) return null;
            const data = await res.json();
            if (!data || data.type === 'https://mediawiki.org/wiki/HyperSwitch/errors/not_found') {
                return null;
            }
            state.summaryCache.set(cacheKey, data);
            return data;
        } catch {
            return null;
        }
    }

    function setHeaderZoomTarget(lon, lat) {
        const zoomBtn = document.getElementById('wiki-zoom-selection');
        if (!zoomBtn) return;

        const valid =
            lon !== null && lon !== undefined && lon !== '' &&
            lat !== null && lat !== undefined && lat !== '' &&
            Number.isFinite(Number(lon)) && Number.isFinite(Number(lat));

        if (!valid) {
            zoomBtn.classList.add('hidden');
            zoomBtn.onclick = null;
            return;
        }

        const targetLon = Number(lon);
        const targetLat = Number(lat);
        zoomBtn.classList.remove('hidden');
        zoomBtn.onclick = () => {
            if (typeof flyToWatershedPoint === 'function') {
                flyToWatershedPoint(targetLon, targetLat);
            } else if (typeof map !== 'undefined' && map) {
                map.flyTo({ center: [targetLon, targetLat], zoom: Math.max(map.getZoom(), 11) });
            }
        };
    }

    function clearSelectedWikiRing() {
        if (typeof map !== 'undefined' && map && map.getSource(SRC_SELECTED)) {
            map.getSource(SRC_SELECTED).setData({ type: 'FeatureCollection', features: [] });
        }
    }

    function clearSelection() {
        state.activeReqId++;
        state.activeArticle = null;
        clearSelectedWikiRing();
        setHeaderZoomTarget(null, null);
        document.getElementById('wiki-clear-selection')?.classList.add('hidden');
        const body = document.getElementById('wiki-summary-body');
        if (body) {
            body.innerHTML = 'Click an airport, waterfall, dam, shipwreck, or Wiki-Place marker on the map to view its Wikipedia summary here.';
        }
        window.setInspectorMode('elevation');
    }

    function buildWikiPlaceBannerHtml(placeMeta) {
        if (!placeMeta || !placeMeta.isWikiPlace) return '';
        const cfg = CATEGORIES[placeMeta.cat] || { label: placeMeta.cat || 'Place', color: '#f59e0b', emoji: '📍' };
        const parts = [`<span>${cfg.emoji} <b>${escapeHtml(cfg.label)}</b></span>`];

        if (placeMeta.extraVal !== null && Number.isFinite(placeMeta.extraVal) && cfg.metricLabel) {
            const valStr = Math.round(placeMeta.extraVal).toLocaleString();
            const txt = cfg.unit ? `${valStr} ${cfg.unit}` : valStr;
            parts.push(`${escapeHtml(cfg.metricLabel)}: <b class="font-mono-code">${escapeHtml(txt)}</b>`);
        }

        const tierBadge = placeMeta.tier
            ? `<span class="px-1 py-0.5 rounded bg-slate-200/80 text-slate-700 font-mono-code text-[9px] font-bold shrink-0">T${escapeHtml(placeMeta.tier)}</span>`
            : '';

        return `
            <div class="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-900 space-y-0.5">
                <div class="flex items-center gap-1.5 font-medium flex-wrap">
                    <span class="w-2 h-2 rounded-full shrink-0" style="background:${cfg.color}"></span>
                    <span>${parts.join(' &middot; ')}</span>
                    ${tierBadge}
                </div>
                ${placeMeta.typeLabel ? `<div class="text-[10px] text-slate-500 capitalize">${escapeHtml(placeMeta.typeLabel)}</div>` : ''}
            </div>
        `;
    }

    async function hydrateWikiArticle(body, slug, coords, data, fallbackUrl, reqId, airportMeta = null, lang = 'en', waterfallMeta = null) {
        if (coords && map.getSource(SRC_SELECTED)) {
            map.getSource(SRC_SELECTED).setData({
                type: 'FeatureCollection',
                features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties: { label: data.title || slug } }]
            });
        }

        const leadThumb = normalizeProtoUrl(data.thumbnail?.source || '');
        const leadFull  = normalizeProtoUrl(data.originalimage?.source || leadThumb);
        const leadNameIsGraphic = !leadThumb || isLikelyGraphic(leadFull || leadThumb);

        const articleState = {
            slug,
            lang,
            data,
            fallbackUrl,
            airportMeta,
            waterfallMeta,
            photos: leadThumb ? [{ thumbUrl: leadThumb, fullUrl: leadFull }] : [],
            photoIdx: 0,
            mediaLoaded: false
        };
        state.activeArticle = articleState;

        renderSummaryCard(body, articleState);

        let needsReplacement = leadNameIsGraphic;
        if (!needsReplacement && leadThumb) {
            const check = await analyzeImagePixels(leadThumb);
            if (reqId !== state.activeReqId || state.activeArticle !== articleState) return;
            needsReplacement = !check.isPhoto;
        }

        if (needsReplacement) {
            const altPhotos = await fetchArticlePhotoList(slug, lang);
            if (reqId !== state.activeReqId || state.activeArticle !== articleState) return;
            articleState.mediaLoaded = true;

            const leadKey = leadFull.toLowerCase();
            const candidates = altPhotos.filter(
                (p) => p.fullUrl.toLowerCase() !== leadKey && p.thumbUrl.toLowerCase() !== leadThumb.toLowerCase()
            );

            let bestIdx = -1;
            const maxChecks = Math.min(candidates.length, 6);
            for (let i = 0; i < maxChecks; i++) {
                const res = await analyzeImagePixels(candidates[i].thumbUrl);
                if (reqId !== state.activeReqId || state.activeArticle !== articleState) return;
                if (res.isPhoto) {
                    bestIdx = i;
                    break;
                }
            }

            if (bestIdx !== -1) {
                const winner = candidates[bestIdx];
                const remaining = candidates.filter((_, idx) => idx !== bestIdx);
                articleState.photos = leadThumb
                    ? [winner, ...remaining, { thumbUrl: leadThumb, fullUrl: leadFull }]
                    : [winner, ...remaining];
                articleState.photoIdx = 0;
                renderSummaryCard(body, articleState);
            } else if (candidates.length && !leadThumb) {
                articleState.photos = candidates;
                articleState.photoIdx = 0;
                renderSummaryCard(body, articleState);
            }
        }
    }

    async function selectWikiFeature(title, coords, wikiSlug, placeMeta = null) {
        if (!title) return;

        revealSummaryCard(true);

        if (coords && map.getSource(SRC_SELECTED)) {
            map.getSource(SRC_SELECTED).setData({
                type: 'FeatureCollection',
                features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties: { label: title } }]
            });
        }

        const body = document.getElementById('wiki-summary-body');
        const clearBtn = document.getElementById('wiki-clear-selection');
        if (clearBtn) clearBtn.classList.remove('hidden');
        setHeaderZoomTarget(coords?.[0], coords?.[1]);
        if (!body) return;

        const reqId = ++state.activeReqId;
        const slug = String(wikiSlug || title).replace(/ /g, '_');
        const fallbackUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(slug)}`;

        let data = state.summaryCache.get(`en:${slug}`);
        if (!data) {
            body.innerHTML = `
                <div class="space-y-2">
                    <div class="font-bold text-slate-900 text-sm">${escapeHtml(title)}</div>
                    ${buildWikiPlaceBannerHtml(placeMeta)}
                    <div class="text-[11px] text-slate-400">
                        <i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading Wikipedia summary...
                    </div>
                </div>
            `;
            data = await fetchWikiSummary(slug);
            if (reqId !== state.activeReqId) return;
            if (!data) {
                body.innerHTML = `
                    <div class="space-y-2">
                        <div class="font-bold text-slate-900 text-sm">${escapeHtml(title)}</div>
                        ${buildWikiPlaceBannerHtml(placeMeta)}
                        <p class="text-xs text-slate-500">Could not fetch summary right now.</p>
                        <a href="${escapeHtml(fallbackUrl)}" target="_blank" rel="noopener noreferrer"
                            class="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:underline">
                            Open on Wikipedia <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                        </a>
                    </div>
                `;
                return;
            }
        }

        await hydrateWikiArticle(body, slug, coords, data, fallbackUrl, reqId, null, 'en', placeMeta);
    }

    async function cycleNextPhoto() {
        const art = state.activeArticle;
        const body = document.getElementById('wiki-summary-body');
        if (!art || !body) return;

        if (!art.mediaLoaded) {
            const btn = document.getElementById('wiki-next-photo-btn');
            if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
            const extra = await fetchArticlePhotoList(art.slug, art.lang || 'en');
            art.mediaLoaded = true;
            const seen = new Set(art.photos.map((p) => (p.file || p.thumbUrl).toLowerCase()));
            for (const p of extra) {
                const key = (p.file || p.thumbUrl).toLowerCase();
                if (!seen.has(key)) {
                    seen.add(key);
                    art.photos.push(p);
                }
            }
        }

        if (art.photos.length > 1) {
            art.photoIdx = (art.photoIdx + 1) % art.photos.length;
            renderSummaryCard(body, art);
        } else {
            const btn = document.getElementById('wiki-next-photo-btn');
            if (btn) btn.textContent = 'Only photo';
        }
    }

    /*********************************************************************
     * 8. OVERLAY SUMMARY CARDS (DAMS, LAKES, WATERFALLS, SHIPWRECKS)
     *********************************************************************/
    function buildDamBannerHtml(damMeta, lang = 'en') {
        if (!damMeta) return '';
        const parts = [];
        if (damMeta.capacity_mw !== null && damMeta.capacity_mw !== undefined && Number.isFinite(Number(damMeta.capacity_mw))) {
            parts.push(`<b class="font-mono-code">${Number(damMeta.capacity_mw).toLocaleString()} MW</b>`);
        }
        if (damMeta.cap_mcm !== null && damMeta.cap_mcm !== undefined && Number(damMeta.cap_mcm) > 0) {
            const mcm = Number(damMeta.cap_mcm);
            const stTxt = mcm >= 1000
                ? `${(mcm >= 100000 ? Math.round(mcm / 1000).toLocaleString() : (mcm / 1000).toFixed(1).replace(/\.0$/, ''))} km&sup3;`
                : `${Math.round(mcm).toLocaleString()} MCM`;
            parts.push(`Storage: <b class="font-mono-code">${stTxt}</b>`);
        }
        if (damMeta.area_skm !== null && damMeta.area_skm !== undefined && Number(damMeta.area_skm) > 0) {
            parts.push(`Area: <b class="font-mono-code">${Number(damMeta.area_skm).toLocaleString()} km&sup2;</b>`);
        }
        if (damMeta.height_m !== null && damMeta.height_m !== undefined && Number.isFinite(Number(damMeta.height_m))) {
            parts.push(`Height: <b class="font-mono-code">${Number(damMeta.height_m)} m</b>`);
        }
        if (damMeta.year !== null && damMeta.year !== undefined && Number(damMeta.year) > 0) {
            parts.push(`Built: <b class="font-mono-code">${Math.round(Number(damMeta.year))}</b>`);
        }

        if (damMeta.hasStream) {
            const dis = Number(damMeta.dischargeCms);
            const up = Number(damMeta.uplandSkm);
            if (Number.isFinite(dis) && dis > 0) {
                parts.push(`Flow: <b class="font-mono-code">${dis.toLocaleString()} m&sup3;/s</b>`);
            }
            if (Number.isFinite(up) && up > 0) {
                parts.push(`Basin: <b class="font-mono-code">${up.toLocaleString()} km&sup2;</b>`);
            }
        }
        const subParts = [damMeta.country].filter(Boolean);
        if (damMeta.gdw_id) subParts.push(`GDW ${damMeta.gdw_id}`);
        const tierBadge = damMeta.tier
            ? `<span class="px-1 py-0.5 rounded bg-amber-500/20 text-amber-900 border border-amber-400/70 font-mono-code text-[9px] font-bold shrink-0">T${escapeHtml(damMeta.tier)}</span>`
            : '';
        const langBadge = lang && lang !== 'en' && damMeta.wikiSlug
            ? `<span class="px-1 py-0.5 rounded bg-teal-600 text-white font-mono-code text-[9px] font-bold uppercase shrink-0">${escapeHtml(lang)}</span>`
            : '';

        const rawUrl = String(damMeta.url || damMeta.URL || '').trim();
        const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
        const urlHtml = safeUrl
            ? `<div class="pt-0.5">
                    <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-700 hover:text-sky-900 hover:underline break-all">
                        Source link
                        <i class="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>
                    </a>
               </div>`
            : '';

        return `
            <div class="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/90 text-[11px] text-slate-900 space-y-0.5">
                <div class="flex items-center gap-1.5 font-medium flex-wrap">
                    <span class="inline-block w-2.5 h-2.5 rounded-[2px] bg-slate-800 border border-amber-400 shrink-0"></span>
                    <span>${parts.length ? parts.join(' &middot; ') : 'Dam'}</span>
                    ${tierBadge}
                    ${langBadge}
                </div>
                ${subParts.length ? `<div class="text-[10px] text-slate-600">${escapeHtml(subParts.join(' · '))}</div>` : ''}
                ${urlHtml}
            </div>
        `;
    }

    function renderWaterfallFallbackCard(container, wfMeta, lang = 'en') {
        if (!container) return;
        const isDam = !!wfMeta.isDam;
        const label = isDam ? 'Dam' : 'Waterfall';
        const hasLinkedSlug = !isDam || !!String(wfMeta.wikiSlug || '').trim();
        const isUnnamed = /^Unnamed Dam\b/i.test(wfMeta.name || '');
        const msg = hasLinkedSlug
            ? 'No Wikipedia summary available right now.'
            : 'No Wikipedia article linked for this GDW barrier.';
        const searchHtml = isUnnamed ? '' : `
                <div class="pt-0.5">
                    <a href="${escapeHtml(`https://${lang}.wikipedia.org/w/index.php?search=${encodeURIComponent(wfMeta.name || label)}`)}" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 hover:text-sky-700 hover:underline">
                        Search on Wikipedia
                        <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                    </a>
                </div>`;
        container.innerHTML = `
            <div class="space-y-2">
                <div class="font-bold text-sm text-slate-900 leading-snug">${escapeHtml(wfMeta.name || label)}</div>
                ${buildWaterfallBannerHtml(wfMeta, lang)}
                <p class="text-[11px] text-slate-400">${msg}</p>
                ${searchHtml}
            </div>
        `;
        if (state.autoScrollSummary) scrollSummaryIntoView('smooth');
    }

    window.openWikiForDam = async function (damMeta) {
        if (!damMeta) return;
        const tagged = { ...damMeta, isDam: true };
        window.setInspectorMode('wiki');
        state.autoScrollSummary = true;
        if (typeof setLeftPanelCollapsed === 'function') setLeftPanelCollapsed(false);
        scrollSummaryIntoView('smooth');
        clearSelectedWikiRing();

        const body = document.getElementById('wiki-summary-body');
        const clearBtn = document.getElementById('wiki-clear-selection');
        if (clearBtn) clearBtn.classList.remove('hidden');
        setHeaderZoomTarget(tagged.lon, tagged.lat);
        if (!body) return;

        const reqId = ++state.activeReqId;
        state.activeArticle = null;

        const rawSlug = String(tagged.wikiSlug || '').trim();
        if (!rawSlug) {
            renderWaterfallFallbackCard(body, tagged, 'en');
            return;
        }

        const { lang, slug } = parseWikiLangSlug(rawSlug);
        const bannerHtml = buildDamBannerHtml(tagged, lang);

        body.innerHTML = `
            <div class="space-y-2">
                <div class="font-bold text-slate-900 text-sm">${escapeHtml(tagged.name || 'Dam')}</div>
                ${bannerHtml}
                <div class="text-[11px] text-slate-400">
                    <i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading Wikipedia summary...
                </div>
            </div>
        `;

        const data = await fetchWikiSummary(slug, lang);
        if (reqId !== state.activeReqId) return;
        if (!data) {
            renderWaterfallFallbackCard(body, tagged, lang);
            return;
        }

        const fallbackUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(slug)}`;
        await hydrateWikiArticle(body, slug, null, data, fallbackUrl, reqId, null, lang, tagged);
    };

    function buildLakeBannerHtml(lakeMeta) {
        if (!lakeMeta) return '';
        const parts = [];
        if (lakeMeta.area_skm !== null && lakeMeta.area_skm !== undefined && Number(lakeMeta.area_skm) > 0) {
            parts.push(`Area: <b class="font-mono-code">${Number(lakeMeta.area_skm).toLocaleString()} km&sup2;</b>`);
        }
        return `
            <div class="px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200/90 text-[11px] text-slate-900">
                <div class="flex items-center gap-1.5 font-medium flex-wrap">
                    <span class="inline-block w-2.5 h-2.5 rounded-[2px] bg-sky-400 border border-sky-600 shrink-0"></span>
                    <span>${parts.length ? parts.join(' &middot; ') : 'Natural Lake'}</span>
                </div>
                <div class="text-[10px] text-slate-600 mt-0.5">HydroLAKES natural water body</div>
            </div>
        `;
    }

    window.openWikiForLake = function (lakeMeta) {
        if (!lakeMeta) return;
        window.setInspectorMode('wiki');
        state.autoScrollSummary = true;
        if (typeof setLeftPanelCollapsed === 'function') setLeftPanelCollapsed(false);
        scrollSummaryIntoView('smooth');
        clearSelectedWikiRing();

        const body = document.getElementById('wiki-summary-body');
        const clearBtn = document.getElementById('wiki-clear-selection');
        if (clearBtn) clearBtn.classList.remove('hidden');
        setHeaderZoomTarget(lakeMeta.lon, lakeMeta.lat);
        if (!body) return;

        ++state.activeReqId;
        state.activeArticle = null;

        const name = String(lakeMeta.name || 'Unnamed Lake').trim();
        const isNamed = !!lakeMeta.isNamed && !/^Unnamed Lake\b/i.test(name);
        const searchHtml = isNamed
            ? `<div class="pt-0.5">
                    <a href="${escapeHtml(`https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(name)}`)}" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 hover:text-sky-700 hover:underline">
                        Search on Wikipedia
                        <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                    </a>
                </div>`
            : `<p class="text-[11px] text-slate-400">No lake name recorded in HydroLAKES.</p>`;

        body.innerHTML = `
            <div class="space-y-2">
                <div class="font-bold text-sm text-slate-900 leading-snug">${escapeHtml(name)}</div>
                ${buildLakeBannerHtml(lakeMeta)}
                ${searchHtml}
            </div>
        `;
        if (state.autoScrollSummary) scrollSummaryIntoView('smooth');
    };

    function buildWaterfallBannerHtml(wfMeta, lang = 'en') {
        if (!wfMeta) return '';
        if (wfMeta.isWikiPlace) return buildWikiPlaceBannerHtml(wfMeta);
        if (wfMeta.isDam) return buildDamBannerHtml(wfMeta, lang);
        if (wfMeta.isShipwreck) return buildShipwreckBannerHtml(wfMeta, lang);

        const parts = [];
        if (wfMeta.height_m !== null && wfMeta.height_m !== undefined && Number.isFinite(Number(wfMeta.height_m))) {
            parts.push(`Height: <b class="font-mono-code">${Number(wfMeta.height_m)} m</b>`);
        }
        if (wfMeta.hasStream) {
            const dis = Number(wfMeta.dischargeCms);
            const up = Number(wfMeta.uplandSkm);
            if (Number.isFinite(dis) && dis > 0) {
                parts.push(`Flow: <b class="font-mono-code">${dis.toLocaleString()} m&sup3;/s</b>`);
            }
            if (Number.isFinite(up) && up > 0) {
                parts.push(`Basin: <b class="font-mono-code">${up.toLocaleString()} km&sup2;</b>`);
            }
        } else if (wfMeta.hasBasin) {
            parts.push('Enclosing basin');
        }
        const subParts = [wfMeta.country, wfMeta.type].filter(Boolean);
        const tierBadge = wfMeta.tier
            ? `<span class="px-1 py-0.5 rounded bg-cyan-600/15 text-cyan-800 border border-cyan-300 font-mono-code text-[9px] font-bold shrink-0">T${escapeHtml(wfMeta.tier)}</span>`
            : '';
        const langBadge = lang && lang !== 'en'
            ? `<span class="px-1 py-0.5 rounded bg-teal-600 text-white font-mono-code text-[9px] font-bold uppercase shrink-0">${escapeHtml(lang)}</span>`
            : '';

        return `
            <div class="px-2.5 py-1.5 rounded-lg bg-cyan-50 border border-cyan-200/80 text-[11px] text-cyan-950 space-y-0.5">
                <div class="flex items-center gap-1.5 font-medium flex-wrap">
                    <i class="fa-solid fa-droplet text-cyan-600 text-[10px]"></i>
                    <span>${parts.length ? parts.join(' &middot; ') : 'Waterfall'}</span>
                    ${tierBadge}
                    ${langBadge}
                </div>
                ${subParts.length ? `<div class="text-[10px] text-cyan-800/80">${escapeHtml(subParts.join(' · '))}</div>` : ''}
            </div>
        `;
    }

    window.openWikiForWaterfall = async function (wfMeta) {
        if (!wfMeta) return;
        window.setInspectorMode('wiki');
        state.autoScrollSummary = true;
        if (typeof setLeftPanelCollapsed === 'function') setLeftPanelCollapsed(false);
        scrollSummaryIntoView('smooth');
        clearSelectedWikiRing();

        const body = document.getElementById('wiki-summary-body');
        const clearBtn = document.getElementById('wiki-clear-selection');
        if (clearBtn) clearBtn.classList.remove('hidden');
        setHeaderZoomTarget(wfMeta.lon, wfMeta.lat);
        if (!body) return;

        const reqId = ++state.activeReqId;
        state.activeArticle = null;

        const { lang, slug } = parseWikiLangSlug(wfMeta.wikiSlug || wfMeta.name || '');
        const bannerHtml = buildWaterfallBannerHtml(wfMeta, lang);

        body.innerHTML = `
            <div class="space-y-2">
                <div class="font-bold text-slate-900 text-sm">${escapeHtml(wfMeta.name || 'Waterfall')}</div>
                ${bannerHtml}
                <div class="text-[11px] text-slate-400">
                    <i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading Wikipedia summary...
                </div>
            </div>
        `;

        const data = await fetchWikiSummary(slug, lang);
        if (reqId !== state.activeReqId) return;
        if (!data) {
            renderWaterfallFallbackCard(body, wfMeta, lang);
            return;
        }

        const fallbackUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(slug)}`;
        await hydrateWikiArticle(body, slug, null, data, fallbackUrl, reqId, null, lang, wfMeta);
    };

    function buildShipwreckBannerHtml(swMeta, lang = 'en') {
        if (!swMeta) return '';
        const parts = [];
        if (swMeta.catName) parts.push(`<b>${escapeHtml(swMeta.catName)}</b>`);
        if (swMeta.year !== '' && swMeta.year != null && Number.isFinite(Number(swMeta.year))) {
            parts.push(`Year: <b class="font-mono-code">${Math.round(Number(swMeta.year))}</b>`);
        }
        if (swMeta.depth_m !== '' && swMeta.depth_m != null && Number.isFinite(Number(swMeta.depth_m))) {
            parts.push(`Depth: <b class="font-mono-code">${Number(swMeta.depth_m).toLocaleString()} m</b>`);
        }
        if (swMeta.deaths !== '' && swMeta.deaths != null && Number.isFinite(Number(swMeta.deaths))) {
            parts.push(`Deaths: <b class="font-mono-code">${Number(swMeta.deaths).toLocaleString()}</b>`);
        }

        const subParts = [swMeta.country, swMeta.type, swMeta.cause].filter(Boolean);
        if (swMeta.admiraltyId) subParts.push(`ADM ${swMeta.admiraltyId}`);

        const tierBadge = swMeta.tier
            ? `<span class="px-1 py-0.5 rounded bg-rose-500/15 text-rose-900 border border-rose-300 font-mono-code text-[9px] font-bold shrink-0">T${escapeHtml(swMeta.tier)}</span>`
            : '';
        const langBadge = lang && lang !== 'en' && swMeta.wikiSlug
            ? `<span class="px-1 py-0.5 rounded bg-teal-600 text-white font-mono-code text-[9px] font-bold uppercase shrink-0">${escapeHtml(lang)}</span>`
            : '';

        return `
            <div class="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200/90 text-[11px] text-slate-900 space-y-0.5">
                <div class="flex items-center gap-1.5 font-medium flex-wrap">
                    <i class="fa-solid fa-anchor text-rose-600 text-[10px] shrink-0"></i>
                    <span>${parts.length ? parts.join(' &middot; ') : 'Shipwreck'}</span>
                    ${tierBadge}
                    ${langBadge}
                </div>
                ${subParts.length ? `<div class="text-[10px] text-slate-600">${escapeHtml(subParts.join(' · '))}</div>` : ''}
            </div>
        `;
    }

    function renderShipwreckFallbackCard(container, swMeta, lang = 'en') {
        if (!container) return;
        const name = String(swMeta.name || 'Shipwreck').trim();
        const hasLinkedSlug = !!String(swMeta.wikiSlug || '').trim();
        const isUnnamed = /^Unnamed Wreck\b|^Admiralty Wreck\b/i.test(name);
        const msg = hasLinkedSlug
            ? 'No Wikipedia summary available right now.'
            : 'UKHO Admiralty record (no linked Wikipedia article).';

        const searchHtml = isUnnamed ? '' : `
            <div class="pt-0.5">
                <a href="${escapeHtml(`https://${lang}.wikipedia.org/w/index.php?search=${encodeURIComponent(name + ' shipwreck')}`)}" target="_blank" rel="noopener noreferrer"
                    class="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 hover:text-sky-700 hover:underline">
                    Search on Wikipedia
                    <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                </a>
            </div>`;

        container.innerHTML = `
            <div class="space-y-2">
                <div class="font-bold text-sm text-slate-900 leading-snug">${escapeHtml(name)}</div>
                ${buildShipwreckBannerHtml(swMeta, lang)}
                <p class="text-[11px] text-slate-400">${msg}</p>
                ${searchHtml}
            </div>
        `;
        if (state.autoScrollSummary) scrollSummaryIntoView('smooth');
    }

    window.openWikiForShipwreck = async function (swMeta) {
        if (!swMeta) return;
        const tagged = { ...swMeta, isShipwreck: true };
        window.setInspectorMode('wiki');
        state.autoScrollSummary = true;
        if (typeof setLeftPanelCollapsed === 'function') setLeftPanelCollapsed(false);
        scrollSummaryIntoView('smooth');
        clearSelectedWikiRing();

        const body = document.getElementById('wiki-summary-body');
        const clearBtn = document.getElementById('wiki-clear-selection');
        if (clearBtn) clearBtn.classList.remove('hidden');
        setHeaderZoomTarget(tagged.lon, tagged.lat);
        if (!body) return;

        const reqId = ++state.activeReqId;
        state.activeArticle = null;

        const rawSlug = String(tagged.wikiSlug || '').trim();
        if (!rawSlug) {
            renderShipwreckFallbackCard(body, tagged, 'en');
            return;
        }

        const { lang, slug } = parseWikiLangSlug(rawSlug);
        const bannerHtml = buildShipwreckBannerHtml(tagged, lang);

        body.innerHTML = `
            <div class="space-y-2">
                <div class="font-bold text-slate-900 text-sm">${escapeHtml(tagged.name || 'Shipwreck')}</div>
                ${bannerHtml}
                <div class="text-[11px] text-slate-400">
                    <i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading Wikipedia summary...
                </div>
            </div>
        `;

        const data = await fetchWikiSummary(slug, lang);
        if (reqId !== state.activeReqId) return;
        if (!data) {
            renderShipwreckFallbackCard(body, tagged, lang);
            return;
        }

        const fallbackUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(slug)}`;
        await hydrateWikiArticle(body, slug, null, data, fallbackUrl, reqId, null, lang, tagged);
    };

    window.clearOpenWikiSelection = clearSelection;

    function renderSummaryCard(container, art) {
        const { data, fallbackUrl, photos, photoIdx, airportMeta, waterfallMeta, lang = 'en' } = art;
        const displayTitle = data.title || 'Wikipedia Article';
        const extract = data.extract || 'No summary text available for this article.';
        const pageUrl = data.content_urls?.desktop?.page || fallbackUrl;
        const curPhoto = photos[photoIdx] || null;
        const topBannerHtml = buildNonstopBannerHtml(airportMeta) || buildWaterfallBannerHtml(waterfallMeta, lang);

        const thumbHtml = curPhoto ? `
            <div class="wiki-thumb-wrap group relative flex items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                <a href="${escapeHtml(curPhoto.fullUrl)}" target="_blank" rel="noopener noreferrer"
                    title="Click to open full-size image" class="block w-full">
                    <img id="wiki-active-thumb" crossorigin="anonymous" src="${escapeHtml(curPhoto.thumbUrl)}" alt="${escapeHtml(displayTitle)}" loading="lazy"
                        class="mx-auto block w-auto h-auto max-w-full max-h-56 object-contain transition-transform duration-200 group-hover:scale-[1.02]" />
                </a>
                <div class="absolute bottom-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button type="button" id="wiki-next-photo-btn" title="Try another photo from this article"
                        class="px-1.5 py-0.5 rounded bg-slate-900/80 hover:bg-slate-800 text-white text-[10px] font-medium cursor-pointer">
                        <i class="fa-solid fa-images mr-1"></i>${photos.length > 1 ? `Next (${photoIdx + 1}/${photos.length})` : 'Next photo'}
                    </button>
                    <a href="${escapeHtml(curPhoto.fullUrl)}" target="_blank" rel="noopener noreferrer"
                        class="px-1.5 py-0.5 rounded bg-slate-900/80 hover:bg-slate-800 text-white text-[10px] font-medium">
                        <i class="fa-solid fa-up-right-from-square"></i>
                    </a>
                </div>
            </div>
        ` : '';

        container.innerHTML = `
            <div class="space-y-2">
                ${topBannerHtml}
                ${thumbHtml}
                <a href="${escapeHtml(pageUrl)}" target="_blank" rel="noopener noreferrer"
                    class="block font-bold text-sm text-slate-900 hover:text-sky-600 transition-colors leading-snug">
                    ${escapeHtml(displayTitle)}
                </a>
                <p class="text-xs text-slate-600 leading-relaxed select-text">${escapeHtml(extract)}</p>
                <div class="pt-1">
                    <a href="${escapeHtml(pageUrl)}" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 hover:text-sky-700 hover:underline">
                        Read full article on Wikipedia
                        <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                    </a>
                </div>
            </div>
        `;

        document.getElementById('wiki-next-photo-btn')?.addEventListener('click', cycleNextPhoto);

        const imgEl = document.getElementById('wiki-active-thumb');
        if (imgEl) {
            const onSettled = () => {
                if (state.autoScrollSummary) scrollSummaryIntoView('smooth');
            };
            imgEl.addEventListener('load', onSettled);
            imgEl.addEventListener('error', () => {
                imgEl.closest('.wiki-thumb-wrap')?.remove();
                onSettled();
            });
            if (imgEl.complete) onSettled();
        }

        if (state.autoScrollSummary) scrollSummaryIntoView('smooth');
    }

    /*********************************************************************
     * 9. INITIALIZATION
     *********************************************************************/
    function init() {
        buildPanelUI();
        if (typeof map !== 'undefined' && map) {
            if (window.__mapLoaded || map.loaded()) {
                ensureSelectionLayer();
            } else {
                map.once('load', ensureSelectionLayer);
            }
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
