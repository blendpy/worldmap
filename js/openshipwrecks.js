(function () {
    'use strict';

    // Keep your working shipwrecks_t4.pmtiles URL in blendpy/bigdata
    const T4_PMTILES_URL = 'pmtiles://https://blendpy.github.io/bigdata/worldmap/pmtiles/shipwrecks_t4.pmtiles';
    const T4_SOURCE_LAYER = 'shipwrecks_t4';

    const SRC_T13 = 'shipwrecks-t13-src';
    const SRC_T4 = 'shipwrecks-t4-src';
    const SRC_HOVER = 'shipwrecks-hover-src';

    const T13_TIERS = [
        { tier: 3, minzoom: 6, radius: 4.5, stroke: 1.1, textSize: 10.0, dotsId: 'shipwrecks-t3-dots', labelsId: 'shipwrecks-t3-labels' },
        { tier: 2, minzoom: 4, radius: 5.8, stroke: 1.2, textSize: 10.5, dotsId: 'shipwrecks-t2-dots', labelsId: 'shipwrecks-t2-labels' },
        { tier: 1, minzoom: 0, radius: 7.5, stroke: 1.6, textSize: 11.5, dotsId: 'shipwrecks-t1-dots', labelsId: 'shipwrecks-t1-labels' },
    ];

    const LYR_T4_DOTS = 'shipwrecks-t4-dots';
    const LYR_T4_LABELS = 'shipwrecks-t4-labels';
    const LYR_HOVER = 'shipwrecks-hover-ring';

    const T4_RADIUS = 3.8;

    // Forgiving click/hover hit radius in screen pixels
    const SW_HIT_RADIUS_PX = 14;
    const T13_HIT_LAYERS = [
        'shipwrecks-t1-dots',
        'shipwrecks-t2-dots',
        'shipwrecks-t3-dots',
    ];

    const DEFAULT_CATEGORIES = [
        'Warship/Sub',
        'Passenger',
        'Cargo/Merchant',
        'Historic/Sailing',
        'Small Craft',
        'Other/Unknown',
    ];

    const CATEGORY_COLORS = [
        '#dc2626', // 0: Warship/Sub
        '#2563eb', // 1: Passenger
        '#d97706', // 2: Cargo/Merchant
        '#7c3aed', // 3: Historic/Sailing
        '#059669', // 4: Small Craft
        '#64748b', // 5: Other/Unknown
    ];

    const EMPTY_FC = { type: 'FeatureCollection', features: [] };

    let isVisible = false;
    let activeCategory = -1; // -1 = all
    let showLabels = true;
    let showT4 = true;
    let t13Mounted = false;
    let t4Mounted = false;
    let hoverMounted = false;
    let pmtilesProtocolRegistered = false;
    let activePopup = null;
    let mapInteractionsBound = false;
    let hoveredKey = null;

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
        if (!data || !data.wrecks) return EMPTY_FC;

        const fields = Array.isArray(data.fields) ? data.fields : [];
        const idx = {};
        fields.forEach((f, i) => { idx[f] = i; });

        const cats = data.categories || DEFAULT_CATEGORIES;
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

    function pickClosestFeature(hits, point) {
        let best = null;
        let bestDistSq = Infinity;

        for (const feat of hits) {
            const coords = feat.geometry && feat.geometry.coordinates;
            if (!coords || coords.length < 2) continue;

            const px = map.project(coords);
            const dx = px.x - point.x;
            const dy = px.y - point.y;
            const distSq = dx * dx + dy * dy;

            if (distSq < bestDistSq) {
                bestDistSq = distSq;
                best = feat;
            }
        }
        return best;
    }

    // Prioritizes T1–T3 Wikidata wrecks over T4 Admiralty wrecks within radiusPx
    function findNearestShipwreck(point, radiusPx = SW_HIT_RADIUS_PX) {
        if (typeof map === 'undefined' || !map) return null;

        const bbox = [
            [point.x - radiusPx, point.y - radiusPx],
            [point.x + radiusPx, point.y + radiusPx],
        ];

        const activeT13 = T13_HIT_LAYERS.filter(
            (id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none'
        );
        if (activeT13.length) {
            const t13Hits = map.queryRenderedFeatures(bbox, { layers: activeT13 });
            if (t13Hits.length) {
                return pickClosestFeature(t13Hits, point);
            }
        }

        if (map.getLayer(LYR_T4_DOTS) && map.getLayoutProperty(LYR_T4_DOTS, 'visibility') !== 'none') {
            const t4Hits = map.queryRenderedFeatures(bbox, { layers: [LYR_T4_DOTS] });
            if (t4Hits.length) {
                return pickClosestFeature(t4Hits, point);
            }
        }

        return null;
    }

    function hoverRadiusForFeature(feat) {
        const layerId = feat && feat.layer ? feat.layer.id : '';
        if (layerId === 'shipwrecks-t1-dots') return 12.0;
        if (layerId === 'shipwrecks-t2-dots') return 10.2;
        if (layerId === 'shipwrecks-t3-dots') return 8.8;
        return 8.0; // T4
    }

    function ensureHoverLayer() {
        if (typeof map === 'undefined' || !map) return false;
        if (hoverMounted && map.getSource(SRC_HOVER)) return true;

        if (!map.getSource(SRC_HOVER)) {
            map.addSource(SRC_HOVER, { type: 'geojson', data: EMPTY_FC });
        }

        if (!map.getLayer(LYR_HOVER)) {
            const beforeLabels = map.getLayer('shipwrecks-t3-labels') ? 'shipwrecks-t3-labels' : undefined;
            map.addLayer({
                id: LYR_HOVER,
                type: 'circle',
                source: SRC_HOVER,
                layout: { visibility: isVisible ? 'visible' : 'none' },
                paint: {
                    'circle-radius': ['coalesce', ['get', 'r'], 10],
                    'circle-color': 'rgba(250, 204, 21, 0.24)',
                    'circle-stroke-color': '#facc15',
                    'circle-stroke-width': 2.5,
                },
            }, beforeLabels);
        }

        hoverMounted = true;
        return true;
    }

    function setHoveredWreck(feat) {
        const src = (typeof map !== 'undefined' && map) ? map.getSource(SRC_HOVER) : null;
        if (!feat) {
            if (hoveredKey !== null) {
                hoveredKey = null;
                if (src) src.setData(EMPTY_FC);
            }
            return;
        }

        const coords = feat.geometry && feat.geometry.coordinates;
        if (!coords || coords.length < 2) {
            setHoveredWreck(null);
            return;
        }

        const layerId = feat.layer ? feat.layer.id : '';
        const props = feat.properties || {};
        const key = `${layerId}:${props.id || ''}:${coords[0].toFixed(5)}:${coords[1].toFixed(5)}`;
        if (key === hoveredKey) return;

        hoveredKey = key;
        if (src) {
            src.setData({
                type: 'FeatureCollection',
                features: [{
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: coords },
                    properties: { r: hoverRadiusForFeature(feat) },
                }],
            });
        }
    }

    function bindMapInteractions() {
        if (mapInteractionsBound || typeof map === 'undefined' || !map) return;
        mapInteractionsBound = true;

        map.on('click', (e) => {
            if (!isVisible) return;
            if (typeof isOpenDrawActive === 'function' && isOpenDrawActive()) return;
            if (e.originalEvent && e.originalEvent._swHandled) return;

            const feat = findNearestShipwreck(e.point);
            if (!feat) return;

            if (e.originalEvent) {
                e.originalEvent._swHandled = true;
                e.originalEvent._skipMapInspect = true;
            }

            const coords = feat.geometry && feat.geometry.coordinates;
            const targetLngLat = (coords && coords.length >= 2)
                ? { lng: coords[0], lat: coords[1] }
                : e.lngLat;

            if (feat.layer && feat.layer.id === LYR_T4_DOTS) {
                const p = feat.properties || {};
                const cats = (window.SHIPWRECKS_DATA && window.SHIPWRECKS_DATA.categories) || DEFAULT_CATEGORIES;
                showWreckInfo({
                    id: `ADM_${p.id || ''}`,
                    admiraltyId: p.id || '',
                    name: p.n || `Admiralty Wreck #${p.id || ''}`,
                    catName: cats[p.c] || 'Other/Unknown',
                    country: p.f || '',
                    type: p.t || '',
                    year: p.y != null ? p.y : '',
                    depth_m: p.d != null ? p.d : '',
                    deaths: '',
                    cause: '',
                    wiki_slug: '',
                    tier: 4,
                }, targetLngLat);
            } else {
                showWreckInfo(feat.properties || {}, targetLngLat);
            }
        });

        map.on('mousemove', (e) => {
            if (!isVisible) return;
            if (typeof isTempPanActive === 'function' && isTempPanActive()) {
                setHoveredWreck(null);
                return;
            }
            if (typeof isOpenDrawActive === 'function' && isOpenDrawActive()) {
                setHoveredWreck(null);
                return;
            }

            const feat = findNearestShipwreck(e.point);
            setHoveredWreck(feat);
            map.getCanvas().style.cursor = feat ? 'pointer' : '';
        });

        map.getCanvas().addEventListener('mouseleave', () => {
            if (!isVisible) return;
            setHoveredWreck(null);
            map.getCanvas().style.cursor = '';
        });
    }

    function ensurePMTilesProtocol() {
        if (pmtilesProtocolRegistered) return;
        if (typeof maplibregl === 'undefined' || typeof pmtiles === 'undefined') return;
        try {
            if (!window.__sharedPMTilesProtocol) {
                window.__sharedPMTilesProtocol = new pmtiles.Protocol();
                maplibregl.addProtocol('pmtiles', window.__sharedPMTilesProtocol.tile);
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

        // Mount T3 -> T2 -> T1 so higher tiers draw on top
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
        }

        // Mount labels T3 -> T2 -> T1 so Tier 1 labels win collision checks
        for (const cfg of T13_TIERS) {
            if (!map.getLayer(cfg.labelsId)) {
                map.addLayer({
                    id: cfg.labelsId,
                    type: 'symbol',
                    source: SRC_T13,
                    minzoom: cfg.minzoom,
                    filter: buildTierFilter(cfg.tier),
                    layout: {
                        'text-field': ['get', 'name'],
                        'text-font': ['Noto Sans Regular'],
                        'text-size': cfg.textSize,
                        'text-offset': [0, 1.0],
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

        ensureHoverLayer();
        bindMapInteractions();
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
                        'circle-radius': T4_RADIUS,
                        'circle-color': catColorExpr('c'),
                        'circle-stroke-color': '#ffffff',
                        'circle-stroke-width': 0.9,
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
                        'text-font': ['Noto Sans Regular'],
                        'text-size': 9.5,
                        'text-offset': [0, 0.95],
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

            ensureHoverLayer();
            bindMapInteractions();
            t4Mounted = true;
            return true;
        } catch (err) {
            console.warn('Shipwrecks T4 PMTiles not loaded yet:', err.message);
            return false;
        }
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
        if (map.getLayer(LYR_HOVER)) map.setLayoutProperty(LYR_HOVER, 'visibility', t13Vis);

        if (!isVisible) {
            setHoveredWreck(null);
            map.getCanvas().style.cursor = '';
            if (activePopup) {
                activePopup.remove();
                activePopup = null;
            }
            if (
                typeof window.clearOpenWikiSelection === 'function' &&
                document.querySelector('#wiki-summary-body .fa-anchor')
            ) {
                window.clearOpenWikiSelection();
            }
        }
    }

    function syncFilters() {
        if (typeof map === 'undefined' || !map) return;

        setHoveredWreck(null);
        for (const cfg of T13_TIERS) {
            const f = buildTierFilter(cfg.tier);
            if (map.getLayer(cfg.dotsId)) map.setFilter(cfg.dotsId, f);
            if (map.getLayer(cfg.labelsId)) map.setFilter(cfg.labelsId, f);
        }
        if (map.getLayer(LYR_T4_DOTS)) map.setFilter(LYR_T4_DOTS, buildT4DotsFilter());
        if (map.getLayer(LYR_T4_LABELS)) map.setFilter(LYR_T4_LABELS, buildT4LabelsFilter());
    }

    window.isOpenShipwrecksVisible = function () {
        return !!isVisible;
    };

    window.toggleShipwrecksLayer = function (checked) {
        isVisible = !!checked;
        if (typeof map === 'undefined' || !map) return;

        if (isVisible) {
            syncControlDefaultsFromDom();
            if (!map.getStyle()) {
                map.once('style.load', () => window.toggleShipwrecksLayer(isVisible));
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
        setHoveredWreck(null);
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