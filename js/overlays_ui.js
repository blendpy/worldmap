/*************************************************************************
 * OVERLAYS TAB UI, LAZY-LOADER & COORDINATOR
 * Loaded synchronously before map_app.js so all overlay DOM IDs exist
 * before map_app.js, openbase.js, and openclouds.js initialize.
 *************************************************************************/
(function initOverlaysUI() {
    'use strict';

    /*********************************************************************
     * 1. ORDERED OVERLAY DEFINITIONS
     * Reorder entries here to change the Overlays tab order.
     *********************************************************************/
    const OVERLAY_LAYERS = [
        {
            key: 'watershed',
            title: 'Global Streams &amp; Watersheds',
            titleWrap: true,
            titleExtraHtml: `<span id="ws-tier-badge" class="layer-controls text-[9.5px] font-mono-code font-semibold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">z3.5 · L5</span>`,
            subtitle: 'Click stream for upstream watershed &amp; downstream path',
            icon: 'fa-solid fa-code-branch text-purple-600 text-xs',
            checkboxId: 'toggle-watershed',
            exclusive: true,
            accentClass: 'text-purple-600',
            toggleFn: 'toggleWatershedLayer',
            bundleUrls: ['./js/openwatershed.js'],
            bundleLabel: 'Global Streams & Watersheds',
            controlsHtml: `
                <!-- Row 1: Selection Mode + Clear -->
                <div class="layer-controls flex items-center gap-1 pt-0.5">
                    <button type="button" data-ws-mode="watershed"
                        class="ws-mode-btn flex-1 py-1 px-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[10px] font-semibold transition cursor-pointer flex items-center justify-center gap-1">
                        <span class="inline-block w-2 h-2 rounded-full bg-amber-500 shrink-0"></span>Up
                    </button>
                    <button type="button" data-ws-mode="downstream"
                        class="ws-mode-btn flex-1 py-1 px-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[10px] font-semibold transition cursor-pointer flex items-center justify-center gap-1">
                        <span class="inline-block w-2 h-2 rounded-full bg-rose-500 shrink-0"></span>Down
                    </button>
                    <button type="button" data-ws-mode="both"
                        class="ws-mode-btn flex-1 py-1 px-1.5 rounded border border-purple-600 bg-purple-600 text-white text-[10px] font-semibold transition cursor-pointer flex items-center justify-center gap-1">
                        Both
                    </button>
                    <button type="button" id="ws-btn-clear" title="Clear stream, waterfall &amp; watershed selection"
                        class="px-2 py-1 rounded bg-slate-200 hover:bg-slate-300 text-slate-700 text-[10px] font-semibold transition shrink-0 cursor-pointer">
                        Clear
                    </button>
                </div>

                <!-- Row 2: Basin Fill + Current/L5/L7/L11 Outlines -->
                <div class="layer-controls flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10px] text-slate-700 pt-1 border-t border-slate-200/80">
                    <label class="flex items-center gap-1 font-medium cursor-pointer select-none" title="Show nested L5/L7/L11 watershed polygon fill">
                        <input type="checkbox" id="ws-toggle-basin" checked autocomplete="off" class="w-3 h-3 accent-amber-500 rounded cursor-pointer" />
                        <span>Fill</span>
                    </label>
                    <div class="flex items-center gap-1.5">
                        <span class="text-[9.5px] text-slate-400">Outlines:</span>
                        <label class="flex items-center gap-0.5 cursor-pointer select-none" title="Show red dashed outline of the current selected watershed basin">
                            <input type="checkbox" id="ws-outline-current" checked autocomplete="off" class="w-3 h-3 accent-red-500 rounded cursor-pointer" />
                            <span class="border-b-2 border-dashed border-red-500 leading-tight font-medium">Current</span>
                        </label>
                        <label class="flex items-center gap-0.5 cursor-pointer select-none" title="Show L5 basin outlines (all zooms)">
                            <input type="checkbox" id="ws-outline-l5" autocomplete="off" class="w-3 h-3 accent-green-600 rounded cursor-pointer" />
                            <span class="border-b-2 border-green-600 leading-tight font-medium">L5</span>
                        </label>
                        <label class="flex items-center gap-0.5 cursor-pointer select-none" title="Show L7 basin outlines (z5+)">
                            <input type="checkbox" id="ws-outline-l7" autocomplete="off" class="w-3 h-3 accent-violet-600 rounded cursor-pointer" />
                            <span class="border-b-2 border-violet-600 leading-tight font-medium">L7</span>
                        </label>
                        <label class="flex items-center gap-0.5 cursor-pointer select-none" title="Show L11 basin outlines (z7+)">
                            <input type="checkbox" id="ws-outline-l11" autocomplete="off" class="w-3 h-3 accent-slate-700 rounded cursor-pointer" />
                            <span class="border-b-2 border-slate-700 leading-tight font-medium">L11</span>
                        </label>
                    </div>
                </div>

                <!-- Row 3: Waterfalls Toggle (3 zoom tiers) + Labels -->
                <div class="layer-controls flex items-center justify-between gap-2 text-[10.5px] text-slate-700 pt-1 border-t border-slate-200/80">
                    <label class="flex items-center gap-1.5 font-medium cursor-pointer select-none" title="Show Wikipedia waterfalls (T1: z1+ · T2: z4+ · T3: z6+). Click any marker to view summary &amp; trace its downstream path.">
                        <input type="checkbox" id="ws-toggle-waterfalls" autocomplete="off" class="w-3.5 h-3.5 accent-cyan-600 rounded cursor-pointer" />
                        <i class="fa-solid fa-droplet text-cyan-600 text-[10px]"></i>
                        <span>Waterfalls</span>
                        <span id="ws-wf-count" class="text-[9.5px] font-mono-code text-slate-400"></span>
                    </label>
                    <label id="ws-wf-labels-wrap" class="flex items-center gap-1 text-[10px] font-medium text-slate-500 opacity-50 cursor-not-allowed select-none" title="Show non-overlapping waterfall names">
                        <input type="checkbox" id="ws-wf-labels" checked disabled autocomplete="off" class="w-3 h-3 accent-cyan-600 rounded cursor-pointer" />
                        <span>Labels</span>
                    </label>
                </div>

                <!-- Row 4: Major Dams Toggle (3 zoom tiers) + Labels -->
                <div class="layer-controls flex items-center justify-between gap-2 text-[10.5px] text-slate-700 pt-1 border-t border-slate-200/80">
                    <label class="flex items-center gap-1.5 font-medium cursor-pointer select-none" title="Show major Wikipedia dams (T1: z1+ · T2: z4+ · T3: z6+). Click any marker to view summary &amp; trace its stream network.">
                        <input type="checkbox" id="ws-toggle-dams" checked autocomplete="off" class="w-3.5 h-3.5 accent-amber-600 rounded cursor-pointer" />
                        <span class="inline-block w-2.5 h-2.5 rounded-[2px] bg-slate-800 border border-amber-400 shrink-0"></span>
                        <span>Dams</span>
                        <span id="ws-dam-count" class="text-[9.5px] font-mono-code text-slate-400"></span>
                    </label>
                    <label id="ws-dam-labels-wrap" class="flex items-center gap-1 text-[10px] font-medium text-slate-700 cursor-pointer select-none" title="Show non-overlapping dam names">
                        <input type="checkbox" id="ws-dam-labels" checked autocomplete="off" class="w-3 h-3 accent-amber-600 rounded cursor-pointer" />
                        <span>Labels</span>
                    </label>
                </div>

                <!-- Row 5: Merged Lakes & GDW Reservoirs + Labels -->
                <div class="layer-controls flex items-center justify-between gap-2 text-[10.5px] text-slate-700 pt-1 border-t border-slate-200/80">
                    <label class="flex items-center gap-1.5 font-medium cursor-pointer select-none" title="Show natural lakes (HydroLAKES) and all GDW reservoirs underneath streams &amp; dams. Click any reservoir to highlight its dam (T1-T3 or T4 at z8+) &amp; trace its stream network.">
                        <input type="checkbox" id="ws-toggle-reservoirs" checked autocomplete="off" class="w-3.5 h-3.5 accent-sky-600 rounded cursor-pointer" />
                        <span class="inline-block w-3 h-2.5 rounded-[2px] bg-sky-500/60 border border-sky-700 shrink-0"></span>
                        <span>Lakes &amp; Reservoirs</span>
                    </label>
                    <label id="ws-lake-labels-wrap" class="flex items-center gap-1 text-[10px] font-medium text-slate-700 cursor-pointer select-none" title="Show named lake labels (takes priority over dam labels when both are on)">
                        <input type="checkbox" id="ws-lake-labels" checked autocomplete="off" class="w-3 h-3 accent-sky-600 rounded cursor-pointer" />
                        <span>Labels</span>
                    </label>
                </div>

                <!-- Row 6: US Hydro only (USGS NHD) + Override -->
                <div class="layer-controls flex items-center justify-between gap-2 text-[10px] text-slate-700 pt-1 border-t border-slate-200/80">
                    <label class="flex items-center gap-1.5 font-medium cursor-pointer select-none" title="US &amp; border watersheds — rivers and lakes">
                        <input type="checkbox" id="toggle-hydro" autocomplete="off" onchange="toggleOverlay('hydro', this.checked)" class="w-3.5 h-3.5 accent-sky-600 rounded cursor-pointer" />
                        <i class="fa-solid fa-water text-sky-500 text-[10px]"></i>
                        <span>US Hydro only (USGS NHD)</span>
                    </label>
                    <label id="ws-hydro-override-wrap" class="flex items-center gap-1 text-[10px] font-medium text-slate-500 opacity-50 cursor-not-allowed select-none" title="Disable Dams and Lakes &amp; Reservoirs checkboxes and hide their labels">
                        <input type="checkbox" id="ws-hydro-override" checked disabled autocomplete="off" class="w-3 h-3 accent-amber-600 rounded cursor-pointer" />
                        <span>Override</span>
                    </label>
                </div>
            `
        },
        {
            key: 'openflights',
            title: 'Airports &amp; Flight Routes <span class="font-normal text-slate-500">(2014)</span>',
            subtitle: '2014 OpenFlights great-circle network (click any airport)',
            icon: 'fa-solid fa-plane text-sky-600 text-xs',
            checkboxId: 'toggle-openflights',
            exclusive: true,
            accentClass: 'text-sky-600',
            toggleFn: 'toggleOpenFlightsLayer',
            bundleUrls: ['./openmaps/airportflights_data.js', './openmaps/airports_wiki_data.js', './js/openflights.js'],
            bundleLabel: 'Airports & Flight Routes',
            afterToggle: (nowChecked) => {
                const lblChk = document.getElementById('toggle-airport-labels');
                if (nowChecked && lblChk && lblChk.checked && typeof window.toggleAirportLabels === 'function') {
                    try { window.toggleAirportLabels(true); } catch (_) {}
                }
            },
            controlsHtml: `
                <div class="layer-controls flex items-center gap-1.5 pt-1">
                    <select id="of-mode-select" autocomplete="off" onchange="setOpenFlightsMode(this.value)"
                        class="flex-1 px-2 py-1 text-[11px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-500">
                        <option value="major" selected>Major Corridors (3+ airlines)</option>
                        <option value="top10">Top 10 Busiest Airports</option>
                        <option value="all">All Routes (~18.8k)</option>
                        <option value="airport">Selected Airport Only</option>
                        <optgroup id="of-top10-group" label="Top 10 Hub Quick-Pick"></optgroup>
                    </select>
                    <input type="text" id="of-iata-input" maxlength="3" placeholder="IATA" autocomplete="off"
                        onkeydown="if (event.key === 'Enter') filterOpenFlightsByAirport(this.value)"
                        class="w-14 px-2 py-1 text-[11px] uppercase font-mono-code bg-white border border-slate-300 rounded-md focus:outline-none focus:border-sky-500" />
                    <button onclick="filterOpenFlightsByAirport(document.getElementById('of-iata-input').value)" title="Filter routes for IATA code (e.g. RDU, JFK, LHR)"
                        class="px-2 py-1 bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold rounded-md transition-colors shrink-0">
                        Go
                    </button>
                </div>
                <div class="layer-controls space-y-1.5 pt-1.5 border-t border-slate-200/80 text-[11px]">
                    <div class="flex items-center justify-between gap-2">
                        <label class="flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer select-none">
                            <input type="checkbox" id="toggle-extra-airports" autocomplete="off" onchange="toggleExtraAirportsLayer(this.checked)"
                                class="w-3.5 h-3.5 accent-teal-600 rounded cursor-pointer" />
                            <span>Extra Wiki Airports</span>
                        </label>
                        <div class="flex items-center gap-2.5">
                            <label class="flex items-center gap-1 font-medium text-slate-700 cursor-pointer select-none"
                                title="Show non-overlapping airport names; hover any airport to enlarge">
                                <input type="checkbox" id="toggle-airport-labels" checked autocomplete="off" onchange="toggleAirportLabels(this.checked)"
                                    class="w-3.5 h-3.5 accent-sky-600 rounded cursor-pointer" />
                                <span>Labels</span>
                            </label>
                            <span id="of-extra-zoom-hint" class="text-[10px] font-mono-code text-slate-400">z6+</span>
                        </div>
                    </div>
                    <div id="of-extra-legend" class="hidden flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-slate-500 pt-0.5">
                        <span class="inline-flex items-center gap-1"><span class="text-indigo-600 text-[11px] leading-none">&#9670;</span>Large</span>
                        <span class="inline-flex items-center gap-1"><span class="text-teal-600 text-[11px] leading-none">&#9670;</span>Med</span>
                        <span class="inline-flex items-center gap-1"><span class="text-emerald-500 text-[10px] leading-none">&#9650;</span>Small</span>
                        <span class="inline-flex items-center gap-1"><span class="text-sky-600 text-[11px] leading-none">&#9670;</span>Seaplane</span>
                        <span class="inline-flex items-center gap-1"><span class="inline-flex items-center justify-center w-3 h-3 rounded-[2px] bg-purple-600 text-white text-[8px] font-bold leading-none">H</span>Heliport</span>
                    </div>
                </div>
            `
        },
        {
            key: 'satellites',
            title: 'Satellites &amp; Orbits <span id="satellites-date-label" class="font-normal text-slate-500"></span>',
            subtitle: 'Live SGP4 orbits &amp; footprints (exclusive clickable layer)',
            icon: 'fa-solid fa-satellite text-amber-500 text-xs',
            checkboxId: 'toggle-satellites',
            exclusive: true,
            accentClass: 'text-amber-500',
            toggleFn: 'toggleSatellitesLayer',
            bundleUrls: [
                'https://unpkg.com/satellite.js@5.0.0/dist/satellite.min.js',
                './openmaps/satellites_data.js',
                './js/opensatellites.js'
            ],
            bundleLabel: 'Satellites & Orbits',
            controlsHtml: `
                <div class="layer-controls space-y-1.5 pt-1">
                    <!-- 1. Observational (Default) -->
                    <div class="flex items-center gap-1.5">
                        <input type="radio" name="sat-category" id="sat-cat-radio-obs" value="obs" checked autocomplete="off"
                            onchange="handleSatCategoryRadio('sat-select-obs')"
                            class="w-3.5 h-3.5 accent-amber-500 cursor-pointer shrink-0" />
                        <select id="sat-select-obs" autocomplete="off"
                            onfocus="handleSatCategoryFocus('sat-cat-radio-obs', this.value)"
                            onchange="handleSatCategorySelect('sat-cat-radio-obs', this.value)"
                            class="flex-1 min-w-0 text-[11px] font-normal bg-slate-800 text-slate-200 border border-slate-600 rounded px-1.5 py-1">
                            <option value="all" selected>All Observational</option>
                            <option value="stations">Space Stations (ISS, Tiangong)</option>
                            <option value="weather">Weather (NOAA, GOES)</option>
                            <option value="resource">Earth Observation</option>
                        </select>
                    </div>

                    <!-- 2. Navigation -->
                    <div class="flex items-center gap-1.5">
                        <input type="radio" name="sat-category" id="sat-cat-radio-nav" value="nav" autocomplete="off"
                            onchange="handleSatCategoryRadio('sat-select-nav')"
                            class="w-3.5 h-3.5 accent-amber-500 cursor-pointer shrink-0" />
                        <select id="sat-select-nav" autocomplete="off"
                            onfocus="handleSatCategoryFocus('sat-cat-radio-nav', this.value)"
                            onchange="handleSatCategorySelect('sat-cat-radio-nav', this.value)"
                            class="flex-1 min-w-0 text-[11px] font-normal bg-slate-800 text-slate-200 border border-slate-600 rounded px-1.5 py-1">
                            <option value="nav-all" selected>All GPS &amp; Navigation (GNSS)</option>
                            <option value="gps-ops">GPS (USA)</option>
                            <option value="galileo">Galileo (EU)</option>
                            <option value="glo-ops">GLONASS (Russia)</option>
                            <option value="beidou">BeiDou (China)</option>
                            <option value="qzss">QZSS (Japan)</option>
                            <option value="navic">NavIC / IRNSS (India)</option>
                        </select>
                    </div>

                    <!-- 3. Starlink -->
                    <div class="flex items-center gap-1.5">
                        <input type="radio" name="sat-category" id="sat-cat-radio-starlink" value="starlink" autocomplete="off"
                            onchange="handleSatCategoryRadio('sat-select-starlink')"
                            class="w-3.5 h-3.5 accent-amber-500 cursor-pointer shrink-0" />
                        <select id="sat-select-starlink" autocomplete="off"
                            onfocus="handleSatCategoryFocus('sat-cat-radio-starlink', this.value)"
                            onchange="handleSatCategorySelect('sat-cat-radio-starlink', this.value)"
                            class="flex-1 min-w-0 text-[11px] font-normal bg-slate-800 text-slate-200 border border-slate-600 rounded px-1.5 py-1">
                            <optgroup label="Starlink Orbital Shells (Active)">
                                <option value="sl-shell-all" selected>Starlink: All Active Shells (4 Core Shells)</option>
                                <option value="sl-shell-1">Starlink Group 1 (53°, 550 km — 72 planes)</option>
                                <option value="sl-shell-2">Starlink Group 2 (70°, 570 km — 36 planes)</option>
                                <option value="sl-shell-3">Starlink Group 3 (97.6°, 560 km — 6 planes)</option>
                                <option value="sl-shell-43">Starlink Gen2 (43°, 530 km — 28 planes)</option>
                                <option value="sl-shell-53g2">Starlink Gen2 (53°, 525 km — 28 planes)</option>
                            </optgroup>
                            <optgroup label="Starlink Future Shells (Dashed)">
                                <option value="sl-shell-fut-33">Future Gen2 Low-Lat (33°, 535 km — 28 planes)</option>
                                <option value="sl-shell-fut-340">Future VLEO (53°, 340 km — 48 planes)</option>
                                <option value="sl-shell-fut-345">Future VLEO (48°, 345 km — 48 planes)</option>
                                <option value="sl-shell-fut-350">Future VLEO (38°, 350 km — 48 planes)</option>
                                <option value="sl-shell-fut-360">Future VLEO Polar (96.9°, 360 km — 12 planes)</option>
                            </optgroup>
                        </select>
                    </div>

                    <!-- 4. Alternative Starlink -->
                    <div class="flex items-center gap-1.5">
                        <input type="radio" name="sat-category" id="sat-cat-radio-alt" value="alt" autocomplete="off"
                            onchange="handleSatCategoryRadio('sat-select-alt')"
                            class="w-3.5 h-3.5 accent-amber-500 cursor-pointer shrink-0" />
                        <select id="sat-select-alt" autocomplete="off"
                            onfocus="handleSatCategoryFocus('sat-cat-radio-alt', this.value)"
                            onchange="handleSatCategorySelect('sat-cat-radio-alt', this.value)"
                            class="flex-1 min-w-0 text-[11px] font-normal bg-slate-800 text-slate-200 border border-slate-600 rounded px-1.5 py-1">
                            <option value="alt-all" selected>Active (OneWeb, Iridium, Viasat/HughesNet)</option>
                            <option value="alt-oneweb">Eutelsat OneWeb (86.4°, 1,200 km — 648 sats)</option>
                            <option value="alt-iridium">Iridium NEXT (86.4°, 780 km — 66 sats)</option>
                            <option value="alt-viasat-hughes">Viasat &amp; HughesNet (0° GEO, 35,786 km — 11 sats)</option>
                            <option value="alt-amazon-leo">Amazon Leo / Kuiper (33°–51.9°, 590–630 km — 3,236 planned)</option>
                            <option value="alt-ast">AST SpaceMobile (53°, 520 km — 248 authorized)</option>
                        </select>
                    </div>

                    <!-- Speed & ISS Quick Focus -->
                    <div class="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-200/80">
                        <span class="text-[10px] text-slate-500 mr-auto">Simulation Speed</span>
                        <select id="sat-speed-select" autocomplete="off" onchange="setSatelliteSpeed(this.value)" title="Simulation Speed"
                            class="w-16 px-1.5 py-1 text-[11px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-amber-500">
                            <option value="1" selected>1x</option>
                            <option value="10">10x</option>
                            <option value="60">60x</option>
                            <option value="0">Pause</option>
                        </select>
                        <button onclick="focusISS()" title="Locate International Space Station"
                            class="px-2 py-1 bg-amber-500 hover:bg-amber-600 text-slate-950 text-[11px] font-bold rounded-md transition-colors shrink-0">
                            ISS
                        </button>
                    </div>
                </div>
            `
        },
        {
            key: 'oceancurrents',
            title: 'Global Ocean Currents <span id="oceancurrents-date-label" class="font-normal text-slate-500"></span>',
            subtitle: 'Warm/cold gyres &amp; flow streaks',
            icon: 'fa-solid fa-water text-orange-500 text-xs',
            checkboxId: 'toggle-oceancurrents',
            exclusive: true,
            accentClass: 'text-orange-500',
            toggleFn: 'toggleOceanCurrentsLayer',
            bundleUrls: ['./js/openoceancurrents.js', './openmaps/oceancurrents_data.js'],
            bundleLabel: 'Global Ocean Currents',
            controlsHtml: `
                <div class="layer-controls space-y-2 pt-1">
                    <div id="oceancurrents-mode-info" class="text-[10px] font-mono-code text-slate-500 bg-white border border-slate-200 rounded px-2 py-1">
                        Data: <b class="text-slate-700">Loading...</b>
                    </div>
                </div>
            `
        },
        {
            key: 'shipwrecks',
            title: 'Global Shipwrecks <span id="shipwrecks-date-label" class="font-normal text-slate-500"></span>',
            subtitle: 'Wikidata + UKHO Admiralty wrecks (T1–T3 JS + T4 z8+)',
            icon: 'fa-solid fa-anchor text-rose-600 text-xs',
            checkboxId: 'toggle-shipwrecks',
            exclusive: true,
            accentClass: 'text-rose-600',
            toggleFn: 'toggleShipwrecksLayer',
            bundleUrls: ['./openmaps/shipwrecks_data.js', './js/openshipwrecks.js'],
            bundleLabel: 'Global Shipwrecks',
            controlsHtml: `
                <div class="layer-controls space-y-1.5 pt-1">
                    <div class="flex items-center gap-1.5">
                        <span class="text-[10px] text-slate-500 shrink-0">Category:</span>
                        <select id="sw-category-select" autocomplete="off"
                            onchange="setShipwreckCategory(this.value)"
                            class="flex-1 px-2 py-1 text-[11px] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-rose-500">
                            <option value="-1" selected>All Categories</option>
                            <option value="0">Warship / Submarine</option>
                            <option value="1">Passenger / Liner</option>
                            <option value="2">Cargo / Merchant</option>
                            <option value="3">Historic / Sailing</option>
                            <option value="4">Small Craft / Fishing</option>
                            <option value="5">Other / Unknown</option>
                        </select>
                    </div>

                    <div class="flex items-center justify-between gap-2 text-[10.5px] text-slate-700 pt-1 border-t border-slate-200/80">
                        <label class="flex items-center gap-1.5 font-medium cursor-pointer select-none"
                            title="Show unmatched UKHO Admiralty wrecks at zoom 8+ (PMTiles)">
                            <input type="checkbox" id="toggle-sw-t4" checked autocomplete="off"
                                onchange="toggleShipwreckT4(this.checked)"
                                class="w-3.5 h-3.5 accent-rose-600 rounded cursor-pointer" />
                            <span>Admiralty T4</span>
                            <span class="text-[9.5px] font-mono-code text-slate-400">z8+</span>
                        </label>
                        <label class="flex items-center gap-1 text-[10px] font-medium text-slate-700 cursor-pointer select-none"
                            title="Show non-overlapping shipwreck names">
                            <input type="checkbox" id="toggle-sw-labels" checked autocomplete="off"
                                onchange="toggleShipwreckLabels(this.checked)"
                                class="w-3 h-3 accent-rose-600 rounded cursor-pointer" />
                            <span>Labels</span>
                        </label>
                    </div>
                </div>
            `
        },
        {
            key: 'hillshade',
            title: 'Hillshade Enhancement',
            subtitle: 'Live 4-light AWS Terrarium relief shading on any basemap',
            icon: 'fa-solid fa-mountain text-emerald-600 text-xs',
            checkboxId: 'toggle-hillshade',
            defaultChecked: true,
            controlsHtml: `
                <div class="layer-controls space-y-2 pt-1">
                    <div class="flex items-center gap-2">
                        <span class="text-[10px] text-slate-500">Strength:</span>
                        <input type="range" id="hs-opacity-slider" min="10" max="100" step="1" value="100" autocomplete="off" class="flex-1 accent-emerald-600 h-1 bg-slate-200 rounded cursor-pointer" />
                        <span id="hs-opacity-label" class="text-[10px] font-mono-code text-slate-600 w-8 text-right">100%</span>
                    </div>
                    <div class="flex items-center gap-4 text-[11px] text-slate-700">
                        <label class="flex items-center gap-1.5 cursor-pointer" title="Uses MapLibre 5.5+ 4-light multidirectional hillshade">
                            <input type="checkbox" id="toggle-hs-multidir" checked autocomplete="off" class="w-3.5 h-3.5 accent-emerald-600 rounded cursor-pointer" />
                            4-light dir
                        </label>
                        <label id="hs-ocean-wrap" class="flex items-center gap-1.5 cursor-pointer" title="Uncheck to hide hillshading below 0 m (or at/below Flood Level when Flood is enabled). Only applies on Shaded Relief + Color Elevation.">
                            <input type="checkbox" id="toggle-hs-ocean" autocomplete="off" class="w-3.5 h-3.5 accent-sky-600 rounded cursor-pointer" />
                            Ocean shade
                        </label>
                    </div>
                    <p id="hs-note" class="text-[10px] text-slate-500 leading-snug">AWS Terrarium (Z0–15) &middot; Shaded Relief: 100% &middot; 4-light dir &middot; Ocean shade hidden &lt; 0 m.</p>
                </div>
            `
        },
        {
            key: 'labels',
            title: 'Highways &amp; Place Boundaries',
            subtitle: 'Global administrative boundaries, cities &amp; highways',
            icon: 'fa-solid fa-road text-amber-500 text-xs',
            checkboxId: 'toggle-labels',
            onchange: "toggleOverlay('labels', this.checked)",
            controlsHtml: `
                <div class="layer-controls flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 border-t border-slate-200/80 text-[11px] text-slate-700">
                    <label class="flex items-center gap-1.5 font-medium cursor-pointer select-none">
                        <input type="checkbox" id="toggle-ovl-roads" checked autocomplete="off" onchange="updateLabelsOverlay()" class="w-3.5 h-3.5 accent-amber-500 rounded cursor-pointer" />
                        <span>Roads</span>
                    </label>
                    <label class="flex items-center gap-1.5 font-medium cursor-pointer select-none">
                        <input type="checkbox" id="toggle-ovl-boundaries" checked autocomplete="off" onchange="updateLabelsOverlay()" class="w-3.5 h-3.5 accent-sky-600 rounded cursor-pointer" />
                        <span>Boundaries</span>
                    </label>
                    <label id="ovl-usgs-imagery-wrap" class="flex items-center gap-1.5 font-medium cursor-pointer select-none"
                        title="Switch from Esri World Imagery to USGS NAIP Orthoimagery (US only, Z0–16) while Esri Imagery is active">
                        <input type="checkbox" id="toggle-ovl-usgs-imagery" autocomplete="off" onchange="updateLabelsOverlay()" class="w-3.5 h-3.5 accent-emerald-600 rounded cursor-pointer" />
                        <span>USGS Imagery (US)</span>
                    </label>
                </div>
            `
        },
        {
            key: 'clouds',
            title: 'Global Cloud Cover <span id="clouds-date-label" class="font-normal text-slate-500">(Live)</span>',
            titleWrap: true,
            titleExtraHtml: `<span id="clouds-source-badge" class="layer-controls text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">Off</span>`,
            subtitle: 'Near real-time EUMETSAT satellite clouds',
            icon: 'fa-solid fa-cloud text-sky-400 text-xs',
            checkboxId: 'toggle-clouds',
            toggleFn: 'toggleCloudsLayer',
            onchange: 'toggleCloudsLayer(this.checked)',
            headerRightHtml: `
                <button onclick="refreshCloudsLayer()" title="Reload latest cloud map"
                    class="layer-controls text-slate-400 hover:text-sky-600 transition-colors text-xs">
                    <i class="fa-solid fa-rotate"></i>
                </button>
            `,
            controlsHtml: `
                <div class="layer-controls flex items-center gap-2 pt-1">
                    <span class="text-[10px] text-slate-500">Opacity:</span>
                    <input type="range" id="clouds-opacity-slider" min="10" max="100" value="50" autocomplete="off"
                        oninput="updateCloudsOpacity(this.value)"
                        class="flex-1 accent-sky-500 h-1 bg-slate-200 rounded cursor-pointer" />
                    <span id="clouds-opacity-label" class="text-[10px] font-mono-code text-slate-600">50%</span>
                </div>
            `
        },
        {
            key: 'graticule',
            title: 'Lat/Lon Graticule Grid',
            subtitle: 'Latitude &amp; longitude lines (zoom &lt; 5, non-Topo)',
            icon: 'fa-solid fa-table-cells text-sky-500 text-xs',
            checkboxId: 'toggle-graticule',
            toggleFn: 'toggleGraticule',
            onchange: 'toggleGraticule(this.checked)'
        }
    ];

    window.OVERLAY_LAYERS = OVERLAY_LAYERS;

    /*********************************************************************
     * 2. RENDER OVERLAY CARDS INTO #tab-panel-overlays
     *********************************************************************/
    function renderOverlayCards() {
        const panel = document.getElementById('tab-panel-overlays');
        if (!panel) return;

        const exclusiveNames = OVERLAY_LAYERS
            .filter((l) => l.exclusive)
            .map((l) => ({ key: l.key, label: l.bundleLabel || l.key }));

        panel.innerHTML = OVERLAY_LAYERS.map((layer) => {
            const hasControls = Boolean(layer.controlsHtml);
            const checkedAttr = layer.defaultChecked ? ' checked' : '';
            const titleRowClass = layer.titleWrap
                ? 'flex items-center flex-wrap gap-1.5'
                : 'flex items-center gap-2';

            let toggleHtml;
            if (layer.exclusive) {
                const others = exclusiveNames
                    .filter((item) => item.key !== layer.key)
                    .map((item) => item.label)
                    .join(', ');
                toggleHtml = `
                    <input type="checkbox" id="${layer.checkboxId}"${checkedAttr} autocomplete="off"
                        title="Exclusive clickable layer (turns off ${others})"
                        onchange="handleExclusiveOverlayToggle('${layer.key}', this.checked)"
                        class="layer-toggle radio-check ${layer.accentClass || 'text-sky-600'} mt-0.5 cursor-pointer" />
                `;
            } else {
                const onchangeAttr = layer.onchange ? ` onchange="${layer.onchange}"` : '';
                const marginClass = layer.headerRightHtml ? '' : 'mt-0.5 ';
                const inputTag = `<input type="checkbox" id="${layer.checkboxId}"${checkedAttr} autocomplete="off"${onchangeAttr} class="layer-toggle ${marginClass}w-4 h-4 accent-sky-600 rounded cursor-pointer" />`;
                toggleHtml = layer.headerRightHtml
                    ? `<div class="flex items-center gap-2 mt-0.5">${layer.headerRightHtml}${inputTag}</div>`
                    : inputTag;
            }

            const headerInner = `
                <div>
                    <div class="${titleRowClass}">
                        <i class="${layer.icon}"></i>
                        <span class="text-xs font-bold text-slate-800">${layer.title}</span>
                        ${layer.titleExtraHtml || ''}
                    </div>
                    <p class="layer-subtitle text-[11px] text-slate-500 mt-0.5">${layer.subtitle}</p>
                </div>
                ${toggleHtml}
            `;

            if (!hasControls) {
                return `
                    <div class="layer-card p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start justify-between gap-3">
                        ${headerInner}
                    </div>
                `;
            }

            return `
                <div class="layer-card p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                    <div class="flex items-start justify-between gap-2">
                        ${headerInner}
                    </div>
                    ${layer.controlsHtml}
                </div>
            `;
        }).join('\n');
    }

    renderOverlayCards();

    /*********************************************************************
     * 3. LAZY-LOADER STUBS & EXCLUSIVE OVERLAY COORDINATOR
     *********************************************************************/
    const scriptCache = new Map();
    const bundleCache = new Map();
    const loadedBundles = new Set();
    const preloaded = new Set();
    const bundleEnsurers = new Map();

    function preloadScript(src) {
        if (location.protocol === 'file:' || preloaded.has(src) || scriptCache.has(src)) return;
        preloaded.add(src);
        const link = document.createElement('link');
        link.rel = 'preload';
        link.as = 'script';
        link.href = src;
        document.head.appendChild(link);
    }

    function loadScript(src) {
        if (scriptCache.has(src)) return scriptCache.get(src);
        const p = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.async = false;
            s.onload = () => resolve(src);
            s.onerror = () => {
                s.remove();
                scriptCache.delete(src);
                reject(new Error(`Failed to load ${src}`));
            };
            document.body.appendChild(s);
        });
        scriptCache.set(src, p);
        return p;
    }

    function loadBundle(key, urls) {
        if (bundleCache.has(key)) return bundleCache.get(key);
        urls.slice(1).forEach(preloadScript);

        const p = (async () => {
            for (const url of urls) {
                await loadScript(url);
            }
            loadedBundles.add(key);
        })().catch((err) => {
            bundleCache.delete(key);
            throw err;
        });

        bundleCache.set(key, p);
        return p;
    }

    function makeEnsure(key, urls, label) {
        const isReady = () => loadedBundles.has(key);
        const ensure = async () => {
            if (isReady()) return;
            if (typeof showStatus === 'function') showStatus(`Loading ${label}...`);
            await loadBundle(key, urls);
            if (typeof window.refreshOverlayDateLabels === 'function') {
                window.refreshOverlayDateLabels();
            }
            if (typeof hideStatus === 'function') hideStatus();
        };
        const api = { isReady, ensure };
        bundleEnsurers.set(key, api);
        return api;
    }

    function handleBundleError(checkboxId, label, err) {
        const chk = document.getElementById(checkboxId);
        if (chk) chk.checked = false;
        if (typeof showStatus === 'function') {
            showStatus(`Could not load ${label}: ${err.message}`, true);
        }
        console.error(err);
    }

    // Generate primary lazy-toggle stubs directly from OVERLAY_LAYERS
    for (const layer of OVERLAY_LAYERS) {
        if (!layer.bundleUrls || !layer.toggleFn) continue;
        const bundle = makeEnsure(layer.key, layer.bundleUrls, layer.bundleLabel || layer.key);
        const fnName = layer.toggleFn;

        const stub = async function (checked) {
            if (!checked && !bundle.isReady()) return;
            try {
                await bundle.ensure();
                if (typeof window[fnName] !== 'function' || window[fnName] === stub) {
                    throw new Error(`${layer.bundleLabel || layer.key} did not expose ${fnName}`);
                }
                const chk = document.getElementById(layer.checkboxId);
                const nowChecked = chk ? chk.checked : checked;
                window[fnName](nowChecked);
                if (typeof layer.afterToggle === 'function') {
                    layer.afterToggle(nowChecked);
                }
            } catch (err) {
                handleBundleError(layer.checkboxId, layer.bundleLabel || layer.key, err);
            }
        };
        window[fnName] = stub;
    }

    // Secondary control stubs for Airports
    const flights = bundleEnsurers.get('openflights');
    if (flights) {
        const stubToggleExtraAirports = async function (checked) {
            if (!checked && !flights.isReady()) return;
            try {
                await flights.ensure();
                if (typeof window.toggleExtraAirportsLayer !== 'function' || window.toggleExtraAirportsLayer === stubToggleExtraAirports) {
                    throw new Error('openflights.js did not expose toggleExtraAirportsLayer');
                }
                const chk = document.getElementById('toggle-extra-airports');
                window.toggleExtraAirportsLayer(chk ? chk.checked : checked);
            } catch (err) {
                handleBundleError('toggle-extra-airports', 'Extra Wiki Airports', err);
            }
        };
        window.toggleExtraAirportsLayer = stubToggleExtraAirports;

        const stubSetOpenFlightsMode = async function (mode) {
            try {
                await flights.ensure();
                if (typeof window.setOpenFlightsMode === 'function' && window.setOpenFlightsMode !== stubSetOpenFlightsMode) {
                    const sel = document.getElementById('of-mode-select');
                    window.setOpenFlightsMode(sel ? sel.value : mode);
                }
            } catch (err) {
                console.error(err);
            }
        };
        window.setOpenFlightsMode = stubSetOpenFlightsMode;

        const stubFilterOpenFlights = async function (iata) {
            try {
                await flights.ensure();
                if (typeof window.filterOpenFlightsByAirport === 'function' && window.filterOpenFlightsByAirport !== stubFilterOpenFlights) {
                    const inp = document.getElementById('of-iata-input');
                    window.filterOpenFlightsByAirport(inp ? inp.value : iata);
                }
            } catch (err) {
                console.error(err);
            }
        };
        window.filterOpenFlightsByAirport = stubFilterOpenFlights;

        const stubToggleAirportLabels = function (checked) {
            if (!flights.isReady()) return;
            if (typeof window.toggleAirportLabels === 'function' && window.toggleAirportLabels !== stubToggleAirportLabels) {
                window.toggleAirportLabels(checked);
            }
        };
        window.toggleAirportLabels = stubToggleAirportLabels;
    }

    // Secondary control helpers & stubs for Satellites
    const satellites = bundleEnsurers.get('satellites');
    if (satellites) {
        const SAT_CATEGORY_SELECTS = {
            obs:      'sat-select-obs',
            nav:      'sat-select-nav',
            starlink: 'sat-select-starlink',
            alt:      'sat-select-alt'
        };

        window.getActiveSatGroupValue = function () {
            const checked = document.querySelector('input[name="sat-category"]:checked');
            const key = checked ? checked.value : 'obs';
            const sel = document.getElementById(SAT_CATEGORY_SELECTS[key] || 'sat-select-obs');
            return sel ? sel.value : 'all';
        };

        window.handleSatCategoryRadio = function (selectId) {
            const sel = document.getElementById(selectId);
            if (sel) window.setSatelliteGroup(sel.value);
        };

        window.handleSatCategoryFocus = function (radioId, value) {
            const radio = document.getElementById(radioId);
            if (radio && !radio.checked) {
                radio.checked = true;
                window.setSatelliteGroup(value);
            }
        };

        window.handleSatCategorySelect = function (radioId, value) {
            const radio = document.getElementById(radioId);
            if (radio) radio.checked = true;
            window.setSatelliteGroup(value);
        };

        const stubSetSatGroup = async function (group) {
            try {
                await satellites.ensure();
                if (typeof window.setSatelliteGroup === 'function' && window.setSatelliteGroup !== stubSetSatGroup) {
                    window.setSatelliteGroup(group || window.getActiveSatGroupValue());
                }
            } catch (err) {
                console.error(err);
            }
        };
        window.setSatelliteGroup = stubSetSatGroup;

        const stubSetSatSpeed = async function (speed) {
            try {
                await satellites.ensure();
                if (typeof window.setSatelliteSpeed === 'function' && window.setSatelliteSpeed !== stubSetSatSpeed) {
                    const sel = document.getElementById('sat-speed-select');
                    window.setSatelliteSpeed(sel ? sel.value : speed);
                }
            } catch (err) {
                console.error(err);
            }
        };
        window.setSatelliteSpeed = stubSetSatSpeed;

        const stubFocusISS = async function () {
            try {
                await satellites.ensure();
                if (typeof window.focusISS === 'function' && window.focusISS !== stubFocusISS) {
                    window.focusISS();
                }
            } catch (err) {
                console.error(err);
            }
        };
        window.focusISS = stubFocusISS;
    }

    // Secondary control stubs for Shipwrecks
    const shipwrecks = bundleEnsurers.get('shipwrecks');
    if (shipwrecks) {
        const stubSetShipwreckCategory = function (cat) {
            if (!shipwrecks.isReady()) return;
            if (typeof window.setShipwreckCategory === 'function' && window.setShipwreckCategory !== stubSetShipwreckCategory) {
                window.setShipwreckCategory(cat);
            }
        };
        window.setShipwreckCategory = stubSetShipwreckCategory;

        const stubToggleShipwreckT4 = function (checked) {
            if (!shipwrecks.isReady()) return;
            if (typeof window.toggleShipwreckT4 === 'function' && window.toggleShipwreckT4 !== stubToggleShipwreckT4) {
                window.toggleShipwreckT4(checked);
            }
        };
        window.toggleShipwreckT4 = stubToggleShipwreckT4;

        const stubToggleShipwreckLabels = function (checked) {
            if (!shipwrecks.isReady()) return;
            if (typeof window.toggleShipwreckLabels === 'function' && window.toggleShipwreckLabels !== stubToggleShipwreckLabels) {
                window.toggleShipwreckLabels(checked);
            }
        };
        window.toggleShipwreckLabels = stubToggleShipwreckLabels;
    }

    // Exclusive Clickable Overlay Coordinator (derived from OVERLAY_LAYERS)
    const EXCLUSIVE_OVERLAYS = OVERLAY_LAYERS.filter((l) => l.exclusive);

    window.handleExclusiveOverlayToggle = function (activeKey, checked) {
        if (checked) {
            for (const item of EXCLUSIVE_OVERLAYS) {
                if (item.key === activeKey) continue;
                const otherChk = document.getElementById(item.checkboxId);
                if (otherChk && otherChk.checked) {
                    otherChk.checked = false;
                    if (typeof window[item.toggleFn] === 'function') {
                        window[item.toggleFn](false);
                    }
                }
            }
        }

        const target = EXCLUSIVE_OVERLAYS.find((item) => item.key === activeKey);
        if (target && typeof window[target.toggleFn] === 'function') {
            window[target.toggleFn](checked);
        }
    };

    /*********************************************************************
     * 4. ROW CLICK TOGGLING & REFRESH RESET
     *********************************************************************/
    const overlaysPanel = document.getElementById('tab-panel-overlays');
    if (overlaysPanel) {
        overlaysPanel.addEventListener('click', (event) => {
            const card = event.target.closest('.layer-card');
            if (!card) return;
            if (event.target.closest('input, select, button, a, label, div.layer-controls')) return;

            const checkbox = card.querySelector('.layer-toggle');
            if (checkbox) checkbox.click();
        });
    }

    function applyOverlayDefaults(syncMapLayers) {
        const panel = document.getElementById('tab-panel-overlays');
        if (!panel) return;

        const defaultOnIds = new Set(
            OVERLAY_LAYERS.filter((l) => l.defaultChecked).map((l) => l.checkboxId)
        );

        panel.querySelectorAll('.layer-toggle').forEach((chk) => {
            chk.checked = defaultOnIds.has(chk.id);
        });

        panel.querySelectorAll('input:not(.layer-toggle)').forEach((inp) => {
            if (inp.type === 'checkbox' || inp.type === 'radio') {
                inp.checked = inp.defaultChecked;
            } else {
                inp.value = inp.defaultValue;
            }
        });
        panel.querySelectorAll('select').forEach((sel) => {
            for (const opt of sel.options) {
                opt.selected = opt.defaultSelected;
            }
        });

        const cloudSlider = document.getElementById('clouds-opacity-slider');
        const cloudLabel = document.getElementById('clouds-opacity-label');
        if (cloudSlider && cloudLabel) cloudLabel.textContent = `${cloudSlider.value}%`;

        if (!syncMapLayers) return;

        if (typeof toggleOverlay === 'function') {
            toggleOverlay('labels', false);
            toggleOverlay('hydro', false);
        }

        for (const layer of OVERLAY_LAYERS) {
            if (!layer.defaultChecked && layer.toggleFn && typeof window[layer.toggleFn] === 'function') {
                window[layer.toggleFn](false);
            }
        }

        [
            'ws-toggle-waterfalls',
            'ws-toggle-dams',
            'ws-toggle-reservoirs',
            'toggle-hillshade',
            'toggle-hs-multidir',
            'toggle-hs-ocean'
        ].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.dispatchEvent(new Event('change'));
        });
    }

    applyOverlayDefaults(false);

    window.addEventListener('pageshow', (e) => {
        if (e.persisted) applyOverlayDefaults(true);
    });

    /*********************************************************************
     * 5. OVERLAY DATE LABELS
     *********************************************************************/
    window.refreshOverlayDateLabels = function () {
        // 1. Satellites & Orbits
        const satEl = document.getElementById('satellites-date-label');
        const satRaw = window.SATELLITES_DATA && window.SATELLITES_DATA.generatedAt;
        if (satEl && satRaw) {
            const datePart = String(satRaw).split(' ')[0];
            satEl.textContent = `(${datePart})`;
            satEl.title = `CelesTrak TLE snapshot: ${satRaw}`;
        }

        // 2. Global Ocean Currents
        const oceanEl = document.getElementById('oceancurrents-date-label');
        const oceanModeEl = document.getElementById('oceancurrents-mode-info');
        const oceanData = window.OCEAN_CURRENTS_DATA || null;

        if (oceanData) {
            const sourceStr = String(oceanData.source || '');
            const seasonStr = String((oceanData.seasons && oceanData.seasons.summer) || '');

            let isoDate = oceanData.date ? String(oceanData.date).trim() : '';
            if (!isoDate) {
                const mCompact = sourceStr.match(/(19\d{2}|20\d{2})(\d{2})(\d{2})/);
                if (mCompact) isoDate = `${mCompact[1]}-${mCompact[2]}-${mCompact[3]}`;
            }
            if (!isoDate) {
                const mIso = seasonStr.match(/(19\d{2}|20\d{2})-(\d{2})-(\d{2})/);
                if (mIso) isoDate = `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
            }

            if (oceanEl && isoDate) {
                oceanEl.textContent = `(${isoDate})`;
                oceanEl.title = sourceStr || `NASA OSCAR snapshot: ${isoDate}`;
            }

            if (oceanModeEl) {
                const labelText = seasonStr || (isoDate ? `NASA OSCAR (${isoDate})` : sourceStr);
                if (labelText) {
                    oceanModeEl.innerHTML = '';
                    oceanModeEl.append('Period: ');
                    const b = document.createElement('b');
                    b.className = 'text-slate-700';
                    b.textContent = labelText;
                    oceanModeEl.appendChild(b);
                }
            }
        }

        // 3. Global Shipwrecks
        const swEl = document.getElementById('shipwrecks-date-label');
        const swRaw = window.SHIPWRECKS_DATA && window.SHIPWRECKS_DATA.generatedAt;
        if (swEl && swRaw) {
            const datePart = String(swRaw).split(' ')[0];
            swEl.textContent = `(${datePart})`;
            swEl.title = `Wikidata + UKHO Admiralty snapshot: ${swRaw}`;
        }
    };

    window.refreshOverlayDateLabels();

    // 4. Global Cloud Cover live UTC date label
    const cloudsEl = document.getElementById('clouds-date-label');
    const cloudsChk = document.getElementById('toggle-clouds');
    const cloudsRefreshBtn = document.querySelector('button[onclick="refreshCloudsLayer()"]');

    function updateCloudsDateLabel(isActive) {
        if (!cloudsEl) return;
        if (!isActive) {
            cloudsEl.textContent = '(Live)';
            cloudsEl.title = 'Near real-time EUMETSAT satellite cloud imagery';
            return;
        }
        const now = new Date();
        const isoDate = now.toISOString().slice(0, 10);
        const isoUtc = now.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
        cloudsEl.textContent = `(${isoDate})`;
        cloudsEl.title = `Live cloud imagery fetched ${isoUtc}`;
    }

    if (cloudsChk) {
        cloudsChk.addEventListener('change', () => updateCloudsDateLabel(cloudsChk.checked));
        updateCloudsDateLabel(cloudsChk.checked);
    }
    if (cloudsRefreshBtn) {
        cloudsRefreshBtn.addEventListener('click', () => updateCloudsDateLabel(true));
    }

    /*********************************************************************
     * 6. US HYDRO (USGS NHD) REGIONAL OVERRIDE FOR DAMS & LAKES
     *********************************************************************/
    (function initHydroOverride() {
        const hydroChk = document.getElementById('toggle-hydro');
        const overrideChk = document.getElementById('ws-hydro-override');
        const overrideWrap = document.getElementById('ws-hydro-override-wrap');
        const damChk = document.getElementById('ws-toggle-dams');
        const damLblChk = document.getElementById('ws-dam-labels');
        const damLblWrap = document.getElementById('ws-dam-labels-wrap');
        const resChk = document.getElementById('ws-toggle-reservoirs');
        const lakeLblChk = document.getElementById('ws-lake-labels');
        const lakeLblWrap = document.getElementById('ws-lake-labels-wrap');

        if (!hydroChk || !overrideChk) return;

        let savedState = null;
        let overrideActive = false;

        function isInOverrideBounds() {
            if (typeof map === 'undefined' || !map || typeof map.getCenter !== 'function') {
                return false;
            }
            const center = map.getCenter();
            return (center.lng >= -180 && center.lng <= -56) && (center.lat >= 17.5 && center.lat <= 74);
        }

        function setWrapDisabled(wrap, disabled) {
            if (!wrap) return;
            wrap.classList.toggle('opacity-50', disabled);
            wrap.classList.toggle('cursor-not-allowed', disabled);
            wrap.classList.toggle('cursor-pointer', !disabled);
            wrap.classList.toggle('text-slate-500', disabled);
            wrap.classList.toggle('text-slate-700', !disabled);
        }

        function syncOverrideAvailability() {
            const hydroOn = hydroChk.checked;
            overrideChk.disabled = !hydroOn;
            setWrapDisabled(overrideWrap, !hydroOn);
            applyOverrideState();
        }

        function applyOverrideState() {
            const shouldDisable = hydroChk.checked && overrideChk.checked && isInOverrideBounds();
            if (shouldDisable === overrideActive) return;
            overrideActive = shouldDisable;

            if (shouldDisable) {
                savedState = {
                    dam: damChk ? damChk.checked : false,
                    damLbl: damLblChk ? damLblChk.checked : false,
                    res: resChk ? resChk.checked : false,
                    lakeLbl: lakeLblChk ? lakeLblChk.checked : false
                };

                [damChk, damLblChk, resChk, lakeLblChk].forEach((el) => {
                    if (!el) return;
                    el.checked = false;
                    el.disabled = true;
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                });

                setWrapDisabled(damLblWrap, true);
                setWrapDisabled(lakeLblWrap, true);
            } else {
                const prev = savedState || { dam: true, damLbl: true, res: true, lakeLbl: true };
                savedState = null;

                if (damChk) {
                    damChk.disabled = false;
                    damChk.checked = prev.dam;
                    damChk.dispatchEvent(new Event('change', { bubbles: true }));
                }
                if (damLblChk) {
                    damLblChk.checked = prev.damLbl;
                    damLblChk.disabled = !damChk || !damChk.checked;
                    damLblChk.dispatchEvent(new Event('change', { bubbles: true }));
                    setWrapDisabled(damLblWrap, damLblChk.disabled);
                }
                if (resChk) {
                    resChk.disabled = false;
                    resChk.checked = prev.res;
                    resChk.dispatchEvent(new Event('change', { bubbles: true }));
                }
                if (lakeLblChk) {
                    lakeLblChk.checked = prev.lakeLbl;
                    lakeLblChk.disabled = !resChk || !resChk.checked;
                    lakeLblChk.dispatchEvent(new Event('change', { bubbles: true }));
                    setWrapDisabled(lakeLblWrap, lakeLblChk.disabled);
                }
            }
        }

        hydroChk.addEventListener('change', syncOverrideAvailability);
        overrideChk.addEventListener('change', applyOverrideState);

        function bindMapListener() {
            if (typeof map !== 'undefined' && map && typeof map.on === 'function') {
                map.on('move', applyOverrideState);
                map.on('moveend', applyOverrideState);
                syncOverrideAvailability();
            }
        }

        syncOverrideAvailability();
        window.addEventListener('load', bindMapListener, { once: true });
    })();
})();
