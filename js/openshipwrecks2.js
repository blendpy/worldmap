(function () {
    'use strict';

    const T4_PMTILES_URL = 'pmtiles://https://blendpy.github.io/bigdata/worldmap/pmtiles/shipwrecks_t4.pmtiles';
    const T4_SOURCE_LAYER = 'shipwrecks_t4';

    const SRC_T13 = 'shipwrecks-t13-src';
    const SRC_T4 = 'shipwrecks-t4-src';

    const T13_TIERS = [
        { tier: 3, minzoom: 6, radius: 3.5, stroke: 1.0, textSize: 10.0, dotsId: 'shipwrecks-t3-dots', labelsId: 'shipwrecks-t3-labels' },
        { tier: 2, minzoom: 4, radius: 4.5, stroke: 1.0, textSize: 10.5, dotsId: 'shipwrecks-t2-dots', labelsId: 'shipwrecks-t2-labels' },
        { tier: 1, minzoom: 0, radius: 6.0, stroke: 1.5, textSize: 11.5, dotsId: 'shipwrecks-t1-dots', labelsId: 'shipwrecks-t1-labels' },
    ];

    const LYR_T4_DOTS = 'shipwrecks-t4-dots';
    const LYR_T4_LABELS = 'shipwrecks-t4-labels';

    const CATEGORY_COLORS = [
        '#dc2626', // 0: Warship/Sub
        '#2563eb', // 1: Passenger
        '#d97706', // 2: Cargo/Merchant
        '#7c3aed', // 3: Historic/Sailing
        '#059669', // 4: Small Craft
        '#64748b', // 5: Other/Unknown
    ];

    let isVisible = false;
    let activeCategory = -1; // -1 = all
    let showLabels = true;
    let showT4 = true;
    let t13Mounted = false;
    let t4Mounted = false;
    let pmtilesProtocolRegistered = false;
    let showingWreckSummary = false;
    let wikiFetchSeq = 0;
    let selectedCoords = null;
    const boundClickLayers = new Set();

    function escHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function wikiUrlFromSlug(slug) {
        const s = String(slug || '').trim();
        if (!s) return '';
        const m = s.match(/^(en|es|pt|fr):(.+)$/i);
        const lang = m ? m[1].toLowerCase() : 'en';
        const bare = m ? m[2] : s;
        return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(bare)}`;
    }

    function syncControlDefaultsFromDom() {
        const catSel = document.getElementById('sw-category-select');
        if (catSel) {
            const n = parseInt(catSel.value, 10);
            activeCategory = Number.isNaN(n) ? -1 : n;
        }
        const lblChk = document.getElementById('toggle-sw-labels');
        if (lblChk) showLabels = !!lblChk.checked;
        const t4Chk = document.getElementById('toggle-sw-t4');
        if (t4Chk) showT4 = !!t4Chk.checked;
    }

    function buildGeoJSON() {
        const data = window.SHIPWRECKS_DATA;
        if (!data || !data.wrecks) return { type: 'FeatureCollection', features: [] };

        const fields = Array.isArray(data.fields) ? data.fields : [];
        const idx = {};
        fields.forEach((f, i) => { idx[f] = i; });

        const cats = data.categories || [
            'Warship/Sub', 'Passenger', 'Cargo/Merchant',
            'Historic/Sailing', 'Small Craft', 'Other/Unknown',
        ];
        const countries = data.countries || [];
        const types = data.types || [];
        const causes = data.causes || [];

        const lookup = (arr, i) => (typeof i === 'number' && i >= 0 && i < arr.length ? arr[i] : '');
        const getField = (row, name, fallbackIdx) => {
            const i = idx[name] !== undefined ? idx[name] : fallbackIdx;
            return i !== undefined && i < row.length ? row[i] : null;
        };

        const features = [];
        for (const [id, r] of Object.entries(data.wrecks)) {
            if (!Array.isArray(r) || r.length < 3) continue;

            const lon = Number(getField(r, 'lon', 0));
            const lat = Number(getField(r, 'lat', 1));
            if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;

            const name = String(getField(r, 'name', 2) || id);
            const rawCat = getField(r, 'cat', 3);
            const cat = typeof rawCat === 'number' && rawCat >= 0 && rawCat < cats.length ? rawCat : 5;

            const country = idx.country_i !== undefined
                ? lookup(countries, r[idx.country_i])
                : String(getField(r, 'country') || '');
            const vtype = idx.type_i !== undefined
                ? lookup(types, r[idx.type_i])
                : String(getField(r, 'type') || '');
            const cause = idx.cause_i !== undefined
                ? lookup(causes, r[idx.cause_i])
                : String(getField(r, 'cause') || '');

            const year = getField(r, 'year', 7);
            const depthM = getField(r, 'depth_m', 8);
            const deaths = getField(r, 'deaths', 9);
            const sitelinks = Number(getField(r, 'sitelinks', 10) || 0);
            const wikiSlug = String(getField(r, 'wiki_slug', 11) || '');
            const tier = Number(getField(r, 'tier', 12) || 3);

            features.push({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [lon, lat] },
                properties: {
                    id,
                    name,
                    cat,
                    catName: cats[cat] || 'Other/Unknown',
                    country,
                    type: vtype,
                    cause,
                    year: year != null ? year : '',
                    depth_m: depthM != null ? depthM : '',
                    deaths: deaths != null ? deaths : '',
                    sitelinks,
                    wiki_slug: wikiSlug,
                    tier,
                },
            });
        }
        return { type: 'FeatureCollection', features };
    }

    function catColorExpr(propName) {
        return [
            'match', ['get', propName],
            0, CATEGORY_COLORS[0],
            1, CATEGORY_COLORS[1],
            2, CATEGORY_COLORS[2],
            3, CATEGORY_COLORS[3],
            4, CATEGORY_COLORS[4],
            CATEGORY_COLORS[5],
        ];
    }

    function buildTierFilter(tier) {
        const base = ['==', ['get', 'tier'], tier];
        return activeCategory >= 0 ? ['all', base, ['==', ['get', 'cat'], activeCategory]] : base;
    }

    function buildT4DotsFilter() {
        return activeCategory >= 0 ? ['==', ['get', 'c'], activeCategory] : null;
    }

    function buildT4LabelsFilter() {
        return activeCategory >= 0
            ? ['all', ['has', 'n'], ['==', ['get', 'c'], activeCategory]]
            : ['has', 'n'];
    }

    function bindLayerInteractions(layerId, clickHandler) {
        if (boundClickLayers.has(layerId)) return;
        boundClickLayers.add(layerId);

        map.on('click', layerId, clickHandler);
        map.on('mouseenter', layerId, () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', layerId, () => { map.getCanvas().style.cursor = ''; });
    }

    function ensurePMTilesProtocol() {
        if (pmtilesProtocolRegistered) return;
        if (typeof maplibregl === 'undefined' || typeof pmtiles === 'undefined') return;
        try {
            if (!window.__pmtilesProtocol) {
                window.__pmtilesProtocol = new pmtiles.Protocol();
                maplibregl.addProtocol('pmtiles', window.__pmtilesProtocol.tile);
            }
            pmtilesProtocolRegistered = true;
        } catch (err) {
            console.warn('PMTiles protocol already registered or unavailable:', err.message);
        }
    }

    function ensureT13Layers() {
        if (typeof map === 'undefined' || !map) return false;
        if (t13Mounted && map.getSource(SRC_T13)) return true;

        const geojson = buildGeoJSON();
        if (!map.getSource(SRC_T13)) {
            map.addSource(SRC_T13, { type: 'geojson', data: geojson });
        }

        const t13Vis = isVisible ? 'visible' : 'none';
        const t13LblVis = (isVisible && showLabels) ? 'visible' : 'none';

        // Add dot layers in order T3 -> T2 -> T1 so higher tiers draw on top
        for (const cfg of T13_TIERS) {
            if (!map.getLayer(cfg.dotsId)) {
                map.addLayer({
                    id: cfg.dotsId,
                    type: 'circle',
                    source: SRC_T13,
                    minzoom: cfg.minzoom,
                    filter: buildTierFilter(cfg.tier),
                    layout: { visibility: t13Vis },
                    paint: {
                        'circle-radius': cfg.radius,
                        'circle-color': catColorExpr('cat'),
                        'circle-stroke-color': '#ffffff',
                        'circle-stroke-width': cfg.stroke,
                        'circle-opacity': 0.92,
                    },
                });
            }

            bindLayerInteractions(cfg.dotsId, (e) => {
                const f = e.features && e.features[0];
                if (!f) return;
                showWreckInfo(f.properties, e.lngLat);
            });
        }

        // Add label layers T3 -> T2 -> T1 so Tier 1 wins MapLibre symbol collision priority
        for (const cfg of T13_TIERS) {
            if (!map.getLayer(cfg.labelsId)) {
                map.addLayer({
                    id: cfg.labelsId,
                    type: 'symbol',
                    source: SRC_T13,
                    minzoom: cfg.minzoom,
                    filter: buildTierFilter(cfg.tier),
                    layout: {
                        'text-field': ['get', 'name'], // keep ['get', 'n'] for LYR_T4_LABELS
                        'text-font': ['Noto Sans Regular'],
                        'text-size': cfg.textSize,
                        'text-offset': [0, 0.9],
                        'text-anchor': 'top',
                        'text-max-width': 12,
                        'visibility': t13LblVis,
                    },
                    paint: {
                        'text-color': '#0f172a',
                        'text-halo-color': 'rgba(255,255,255,0.9)',
                        'text-halo-width': 1.4,
                    },
                });
            }
        }

        t13Mounted = true;
        return true;
    }

    function ensureT4Layers() {
        if (typeof map === 'undefined' || !map) return false;
        if (t4Mounted && map.getSource(SRC_T4)) return true;

        ensurePMTilesProtocol();
        try {
            if (!map.getSource(SRC_T4)) {
                map.addSource(SRC_T4, {
                    type: 'vector',
                    url: T4_PMTILES_URL,
                    minzoom: 8,
                    maxzoom: 9,
                });
            }

            const t4Vis = (isVisible && showT4) ? 'visible' : 'none';
            const t4LblVis = (isVisible && showT4 && showLabels) ? 'visible' : 'none';
            const beforeDots = map.getLayer('shipwrecks-t3-dots') ? 'shipwrecks-t3-dots' : undefined;
            const beforeLabels = map.getLayer('shipwrecks-t3-labels') ? 'shipwrecks-t3-labels' : undefined;

            if (!map.getLayer(LYR_T4_DOTS)) {
                const dotsLayer = {
                    id: LYR_T4_DOTS,
                    type: 'circle',
                    source: SRC_T4,
                    'source-layer': T4_SOURCE_LAYER,
                    minzoom: 8,
                    layout: { visibility: t4Vis },
                    paint: {
                        'circle-radius': 3,
                        'circle-color': catColorExpr('c'),
                        'circle-stroke-color': '#ffffff',
                        'circle-stroke-width': 0.8,
                        'circle-opacity': 0.85,
                    },
                };
                const f = buildT4DotsFilter();
                if (f) dotsLayer.filter = f;
                map.addLayer(dotsLayer, beforeDots);
            }

            if (!map.getLayer(LYR_T4_LABELS)) {
                map.addLayer({
                    id: LYR_T4_LABELS,
                    type: 'symbol',
                    source: SRC_T4,
                    'source-layer': T4_SOURCE_LAYER,
                    minzoom: 10,
                    filter: buildT4LabelsFilter(),
                    layout: {
                        'text-field': ['get', 'n'],
                        'text-size': 9.5,
                        'text-offset': [0, 0.85],
                        'text-anchor': 'top',
                        'visibility': t4LblVis,
                    },
                    paint: {
                        'text-color': '#334155',
                        'text-halo-color': 'rgba(255,255,255,0.85)',
                        'text-halo-width': 1.2,
                    },
                }, beforeLabels);
            }

            bindLayerInteractions(LYR_T4_DOTS, (e) => {
                const f = e.features && e.features[0];
                if (!f) return;
                const p = f.properties || {};
                const cats = (window.SHIPWRECKS_DATA && window.SHIPWRECKS_DATA.categories) || [
                    'Warship/Sub', 'Passenger', 'Cargo/Merchant',
                    'Historic/Sailing', 'Small Craft', 'Other/Unknown',
                ];
                showWreckInfo({
                    id: `ADM_${p.id || ''}`,
                    name: p.n || `Admiralty Wreck #${p.id || ''}`,
                    catName: cats[p.c] || 'Other/Unknown',
                    country: p.f || '',
                    type: p.t || '',
                    year: p.y != null ? p.y : '',
                    depth_m: p.d != null ? p.d : '',
                    deaths: '',
                    cause: '',
                    wiki_slug: '',
                }, e.lngLat);
            });

            t4Mounted = true;
            return true;
        } catch (err) {
            console.warn('Shipwrecks T4 PMTiles not loaded yet:', err.message);
            return false;
        }
    }

    function parseLangSlug(slug) {
        const s = String(slug || '').trim();
        if (!s) return null;
        const m = s.match(/^(en|es|pt|fr):(.+)$/i);
        return {
            lang: m ? m[1].toLowerCase() : 'en',
            bare: m ? m[2] : s,
        };
    }

    function clearWreckSummary() {
        if (!showingWreckSummary) return;
        showingWreckSummary = false;
        selectedCoords = null;
        wikiFetchSeq += 1;

        const elevCard = document.getElementById('elevation-inspector-card');
        const wikiCard = document.getElementById('wiki-summary-card');
        const zoomBtn = document.getElementById('wiki-zoom-selection');
        const clearBtn = document.getElementById('wiki-clear-selection');

        if (wikiCard) wikiCard.classList.add('hidden');
        if (elevCard) elevCard.classList.remove('hidden');
        if (zoomBtn) zoomBtn.classList.add('hidden');
        if (clearBtn) clearBtn.classList.add('hidden');
    }

    function showWreckInfo(p, lngLat) {
    if (typeof window.openWikiForShipwreck === 'function') {
        window.openWikiForShipwreck({
            name: p.name,
            catName: p.catName || '',
            country: p.country || '',
            type: p.type || '',
            cause: p.cause || '',
            year: p.year,
            depth_m: p.depth_m,
            deaths: p.deaths,
            tier: p.tier || (String(p.id || '').startsWith('ADM_') ? 4 : 3),
            admiraltyId: p.admiraltyId || (String(p.id || '').startsWith('ADM_') ? String(p.id).slice(4) : ''),
            wikiSlug: p.wiki_slug || '',
            lon: lngLat.lng,
            lat: lngLat.lat,
        });
        return;
    }

    // Fallback popup if openwiki.js is not loaded
    const metaParts = [];
    if (p.catName) metaParts.push(`<b>${escHtml(p.catName)}</b>`);
    if (p.year !== '' && p.year != null) metaParts.push(`Year: ${escHtml(p.year)}`);
    if (p.depth_m !== '' && p.depth_m != null) metaParts.push(`Depth: ${escHtml(p.depth_m)} m`);
    if (p.deaths !== '' && p.deaths != null) metaParts.push(`Deaths: ${escHtml(p.deaths)}`);
    if (p.country) metaParts.push(`Flag: ${escHtml(p.country)}`);
    if (p.type) metaParts.push(`Type: ${escHtml(p.type)}`);
    if (p.cause) metaParts.push(`Cause: ${escHtml(p.cause)}`);

    const wikiUrl = wikiUrlFromSlug(p.wiki_slug);
    const wikiLink = wikiUrl
        ? `<a href="${wikiUrl}" target="_blank" rel="noopener noreferrer" class="text-sky-600 hover:underline font-semibold">Wikipedia &rarr;</a>`
        : '';

    if (activePopup) {
        activePopup.remove();
        activePopup = null;
    }
    activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: '280px' })
        .setLngLat(lngLat)
        .setHTML(`
            <div class="text-xs space-y-1">
                <div class="font-bold text-slate-900">${escHtml(p.name)}</div>
                <div class="text-[11px] text-slate-600 leading-snug">${metaParts.join(' &middot; ')}</div>
                ${wikiLink ? `<div class="pt-1">${wikiLink}</div>` : ''}
            </div>
        `)
        .addTo(map);
}





    function syncVisibility() {
        if (typeof map === 'undefined' || !map) return;

        const t13Vis = isVisible ? 'visible' : 'none';
        const t13LblVis = (isVisible && showLabels) ? 'visible' : 'none';
        const t4Vis = (isVisible && showT4) ? 'visible' : 'none';
        const t4LblVis = (isVisible && showT4 && showLabels) ? 'visible' : 'none';

        for (const cfg of T13_TIERS) {
            if (map.getLayer(cfg.dotsId)) map.setLayoutProperty(cfg.dotsId, 'visibility', t13Vis);
            if (map.getLayer(cfg.labelsId)) map.setLayoutProperty(cfg.labelsId, 'visibility', t13LblVis);
        }
        if (map.getLayer(LYR_T4_DOTS)) map.setLayoutProperty(LYR_T4_DOTS, 'visibility', t4Vis);
        if (map.getLayer(LYR_T4_LABELS)) map.setLayoutProperty(LYR_T4_LABELS, 'visibility', t4LblVis);

        if (!isVisible) clearWreckSummary();
    }

    function syncFilters() {
        if (typeof map === 'undefined' || !map) return;

        for (const cfg of T13_TIERS) {
            const f = buildTierFilter(cfg.tier);
            if (map.getLayer(cfg.dotsId)) map.setFilter(cfg.dotsId, f);
            if (map.getLayer(cfg.labelsId)) map.setFilter(cfg.labelsId, f);
        }
        if (map.getLayer(LYR_T4_DOTS)) map.setFilter(LYR_T4_DOTS, buildT4DotsFilter());
        if (map.getLayer(LYR_T4_LABELS)) map.setFilter(LYR_T4_LABELS, buildT4LabelsFilter());
    }

    window.toggleShipwrecksLayer = function (checked) {
        isVisible = !!checked;
        if (typeof map === 'undefined' || !map) return;

        if (isVisible) {
            syncControlDefaultsFromDom();
            if (!map.isStyleLoaded()) {
                map.once('load', () => window.toggleShipwrecksLayer(isVisible));
                return;
            }
            ensureT13Layers();
            if (showT4) ensureT4Layers();
            syncFilters();
        }
        syncVisibility();
    };

    window.setShipwreckCategory = function (val) {
        const n = parseInt(val, 10);
        activeCategory = Number.isNaN(n) ? -1 : n;
        syncFilters();
    };

    window.toggleShipwreckT4 = function (checked) {
        showT4 = !!checked;
        if (showT4 && isVisible) {
            ensureT4Layers();
            syncFilters();
        }
        syncVisibility();
    };

    window.toggleShipwreckLabels = function (checked) {
        showLabels = !!checked;
        syncVisibility();
    };
})();
