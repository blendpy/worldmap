import datetime
import importlib.util
import json
import os
import re
import shutil
import sqlite3
import struct
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from collections import Counter
import tkinter as tk
from tkinter import filedialog, messagebox, scrolledtext, ttk


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
WIKI_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, '..', '..', 'wikipedia'))
USE_WIKI_DIR = os.path.isdir(WIKI_DIR)
DATA_DIR = WIKI_DIR if USE_WIKI_DIR else SCRIPT_DIR

CONFIG_FILE = os.path.join(SCRIPT_DIR, 'wiki_places_config.json')
DEFAULT_GPKG = os.path.join(DATA_DIR, 'wiki_places.gpkg')
DEFAULT_PARQUET = os.path.join(DATA_DIR, 'wikipedia_geotagged.parquet')
DEFAULT_OUT_DIR = WIKI_DIR if USE_WIKI_DIR else os.path.expanduser('~/streams_export')

PMTILES_SUBDIR = 'bigdata_pmtiles'

DEFAULT_PARQUET_URL = (
    'https://github.com/Shane98c/wiki-geoparquet/releases/latest/download/wikipedia_geotagged.parquet'
)
USER_AGENT = 'WorldMapWikiPlacesBuilder/1.4 (https://github.com/blendpy)'

GEOJSONL_NAME = 'wiki_places.geojsonl'
PMTILES_NAME = 'wiki_places.pmtiles'
MIN_ZOOM = 2
MAX_ZOOM = 9
GITHUB_LIMIT_MB = 100.0

# Rank-based tier cutoffs per category (sorted by inlinks DESC)
T1_MAX_RANK = 400    # z2+
T2_MAX_RANK = 2500   # z5+ (all remaining -> T3 at z7+)

HAS_DUCKDB = importlib.util.find_spec('duckdb') is not None

# ---------------------------------------------------------------------------
# Category Definitions (Exported to wiki_places.pmtiles)
# ---------------------------------------------------------------------------

CATEGORIES = {
    'mountains': {
        'label': 'Mountains',
        'qids': {'Q8502', 'Q207326', 'Q46831'},  # mountain, peak, mountain range
        'type_re': re.compile(r'\b(mountain|peak|massif|mount)\b', re.I),
        'name_rescue_re': None,
        'exclude_re': re.compile(
            r'\b(volcano|stratovolcano|caldera|county|town|village|city|municipality|station|airport|school)\b',
            re.I,
        ),
        'min_inlinks': 5,
        'extra_field': 'elevation',
    },
    'volcanoes': {
        'label': 'Volcanoes',
        'qids': {'Q8072', 'Q169358', 'Q212057', 'Q159954', 'Q1191529', 'Q193847'},  # volcano, stratovolcano, shield, caldera, cone
        'type_re': re.compile(
            r'\b(volcano|stratovolcano|shield volcano|caldera|cinder cone|volcanic cone|lava dome)\b',
            re.I,
        ),
        'name_rescue_re': None,
        'exclude_re': re.compile(r'\b(county|town|village|city|municipality|station|airport|school)\b', re.I),
        'min_inlinks': 5,
        'extra_field': 'elevation',
    },
    'parks': {
        'label': 'Parks',
        'qids': {'Q46169', 'Q22698', 'Q179049', 'Q473972', 'Q167346', 'Q158454'},  # nat park, park, reserve, bot garden
        'type_re': re.compile(
            r'\b(national park|state park|provincial park|nature reserve|wildlife refuge|'
            r'urban park|botanical garden|forest reserve|protected area|regional park)\b',
            re.I,
        ),
        'name_rescue_re': re.compile(r'\b(national park|state park|provincial park|gardens?|park)$', re.I),
        'exclude_re': re.compile(
            r'\b(industrial park|business park|office park|science park|technology park|'
            r'research park|retail park|theme park|amusement park|water park|ballpark|'
            r'car park|trailer park|rv park|skate park|dog park|stadium|arena|speedway|'
            r'station|neighborhood|neighbourhood|suburb|district|village|town|city)\b',
            re.I,
        ),
        'min_inlinks': 8,
        'extra_field': 'area_km2',
    },
    'universities': {
        'label': 'Universities',
        'qids': {'Q3918', 'Q875538', 'Q902104', 'Q136822', 'Q189004'},  # university, public/private uni, college
        'type_re': re.compile(r'\b(university|college|polytechnic|institute of technology)\b', re.I),
        'name_rescue_re': None,
        'exclude_re': re.compile(r'\b(high school|secondary school|elementary|station|stadium|press)\b', re.I),
        'min_inlinks': 15,
        'extra_field': None,
    },
    'museums': {
        'label': 'Museums',
        'qids': {'Q33506', 'Q207694', 'Q17431399', 'Q1970365', 'Q16735822'},  # museum, art museum, history museum
        'type_re': re.compile(r'\b(museum|art gallery|science center|science centre)\b', re.I),
        'name_rescue_re': None,
        'exclude_re': re.compile(r'\b(station|district|street|square)\b', re.I),
        'min_inlinks': 10,
        'extra_field': None,
    },
    'religious': {
        'label': 'Religious',
        'qids': {
            'Q16970', 'Q2977', 'Q32815', 'Q44539', 'Q34627', 'Q44613', 'Q160742',
            'Q108325', 'Q317557', 'Q24398318', 'Q1370598',
        },  # church, cathedral, mosque, temple, synagogue, monastery, abbey, chapel, basilica, pagoda
        'type_re': re.compile(
            r'\b(church|cathedral|mosque|temple|synagogue|monastery|abbey|basilica|'
            r'chapel|shrine|pagoda|gurdwara|convent|priory|minster)\b',
            re.I,
        ),
        'name_rescue_re': None,
        'exclude_re': re.compile(r'\b(cemetery|graveyard|diocese|parish|municipality|village|station)\b', re.I),
        'min_inlinks': 12,
        'extra_field': None,
    },
    'cities': {
        'label': 'Major Cities',
        'qids': {'Q515', 'Q1549591', 'Q5119', 'Q1637706'},  # city, big city, capital, million city
        'type_re': re.compile(r'\b(city|capital|metropolis)\b', re.I),
        'name_rescue_re': None,
        'exclude_re': re.compile(r'\b(county|province|state|region|district|ghost town)\b', re.I),
        'min_inlinks': 40,
        'min_population': 100000,
        'extra_field': 'population',
    },
}

# ---------------------------------------------------------------------------
# Temp GPKG-Only Categories (Already Organized Elsewhere; Never Exported)
# ---------------------------------------------------------------------------

TEMP_CATEGORIES = {
    'temp_airports': {
        'label': 'Temp: Airports',
        'qids': {'Q1248784', 'Q62447', 'Q644371'},  # airport, aerodrome, international airport
        'type_re': re.compile(r'\b(airport|airfield|aerodrome|airstrip|heliport|air base)\b', re.I),
    },
    'temp_dams': {
        'label': 'Temp: Dams',
        'qids': {'Q12323', 'Q15911738', 'Q1066997'},  # dam, hydroelectric power station, weir
        'type_re': re.compile(r'\b(dam|hydroelectric|weir|barrage)\b', re.I),
    },
    'temp_lakes': {
        'label': 'Temp: Lakes',
        'qids': {'Q23397', 'Q131681', 'Q204324', 'Q3253281'},  # lake, reservoir, lagoon, pond
        'type_re': re.compile(r'\b(lake|reservoir|lagoon|loch|pond)\b', re.I),
    },
    'temp_rivers': {
        'label': 'Temp: Rivers',
        'qids': {'Q4022', 'Q355304', 'Q47521', 'Q55659167'},  # river, watercourse, stream, creek
        'type_re': re.compile(r'\b(river|stream|creek|brook|watercourse|tributary)\b', re.I),
    },
    'temp_shipwrecks': {
        'label': 'Temp: Shipwrecks',
        'qids': {'Q852190'},  # shipwreck
        'type_re': re.compile(r'\b(shipwreck)\b', re.I),
    },
    'temp_waterfalls': {
        'label': 'Temp: Waterfalls',
        'qids': {'Q34038'},  # waterfall
        'type_re': re.compile(r'\b(waterfall|cataract)\b', re.I),
    },
}


# ---------------------------------------------------------------------------
# Pure-Python GeoPackage (EPSG:4326 Point) Helpers
# ---------------------------------------------------------------------------

def make_gpkg_point_blob(lon, lat, srid=4326):
    """Build a standard GeoPackage binary POINT geometry blob (little-endian)."""
    return struct.pack('<2sBBiBIdd', b'GP', 0, 1, srid, 1, 1, float(lon), float(lat))


def read_gpkg_point_blob(blob):
    """Extract (lon, lat) from a GeoPackage POINT geometry blob, or return None."""
    if not blob or len(blob) < 29 or blob[0:2] != b'GP':
        return None
    flags = blob[3]
    if (flags >> 4) & 1:  # empty geometry
        return None
    env_code = (flags >> 1) & 0x07
    env_size = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}.get(env_code, 0)
    wkb_off = 8 + env_size
    if wkb_off + 21 > len(blob):
        return None
    endian = '<' if blob[wkb_off] == 1 else '>'
    raw_type = struct.unpack_from(endian + 'I', blob, wkb_off + 1)[0]
    has_srid = bool(raw_type & 0x20000000)
    xy_off = wkb_off + 5 + (4 if has_srid else 0)
    if xy_off + 16 > len(blob):
        return None
    return struct.unpack_from(endian + '2d', blob, xy_off)


def init_gpkg(gpkg_path):
    """Create a valid QGIS-readable GeoPackage with wiki_places, wiki_other, and temp_* layers."""
    os.makedirs(os.path.dirname(os.path.abspath(gpkg_path)), exist_ok=True)
    conn = sqlite3.connect(gpkg_path)
    cur = conn.cursor()

    cur.execute('PRAGMA application_id = 1196444487;')  # 'GPKG'
    cur.execute('PRAGMA user_version = 10300;')        # GeoPackage 1.3

    cur.executescript("""
        CREATE TABLE IF NOT EXISTS gpkg_spatial_ref_sys (
            srs_name TEXT NOT NULL,
            srs_id INTEGER NOT NULL PRIMARY KEY,
            organization TEXT NOT NULL,
            organization_coordsys_id INTEGER NOT NULL,
            definition TEXT NOT NULL,
            description TEXT
        );
        INSERT OR IGNORE INTO gpkg_spatial_ref_sys VALUES
            ('Undefined Cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined'),
            ('Undefined Geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined'),
            ('WGS 84 geodetic', 4326, 'EPSG', 4326,
             'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]',
             'longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid');

        CREATE TABLE IF NOT EXISTS gpkg_contents (
            table_name TEXT NOT NULL PRIMARY KEY,
            data_type TEXT NOT NULL,
            identifier TEXT UNIQUE,
            description TEXT DEFAULT '',
            last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE,
            srs_id INTEGER
        );

        CREATE TABLE IF NOT EXISTS gpkg_geometry_columns (
            table_name TEXT NOT NULL,
            column_name TEXT NOT NULL,
            geometry_type_name TEXT NOT NULL,
            srs_id INTEGER NOT NULL,
            z TINYINT NOT NULL,
            m TINYINT NOT NULL,
            PRIMARY KEY (table_name, column_name)
        );

        CREATE TABLE IF NOT EXISTS wiki_places (
            fid INTEGER PRIMARY KEY AUTOINCREMENT,
            geom BLOB NOT NULL,
            category TEXT NOT NULL,
            qid TEXT NOT NULL,
            name TEXT NOT NULL,
            country TEXT DEFAULT '',
            type_label TEXT DEFAULT '',
            wiki_slug TEXT DEFAULT '',
            inlinks INTEGER DEFAULT 0,
            pageviews INTEGER DEFAULT 0,
            extra_val REAL,
            lon REAL NOT NULL,
            lat REAL NOT NULL,
            manual_lock INTEGER DEFAULT 0,
            excluded INTEGER DEFAULT 0,
            UNIQUE(category, qid)
        );
        CREATE INDEX IF NOT EXISTS idx_wiki_places_cat ON wiki_places(category);

        CREATE TABLE IF NOT EXISTS wiki_other (
            fid INTEGER PRIMARY KEY AUTOINCREMENT,
            geom BLOB NOT NULL,
            category TEXT NOT NULL DEFAULT 'other',
            qid TEXT NOT NULL,
            name TEXT NOT NULL,
            country TEXT DEFAULT '',
            type_label TEXT DEFAULT '',
            wiki_slug TEXT DEFAULT '',
            inlinks INTEGER DEFAULT 0,
            pageviews INTEGER DEFAULT 0,
            extra_val REAL,
            lon REAL NOT NULL,
            lat REAL NOT NULL,
            manual_lock INTEGER DEFAULT 0,
            excluded INTEGER DEFAULT 0,
            UNIQUE(qid)
        );
        CREATE INDEX IF NOT EXISTS idx_wiki_other_type ON wiki_other(type_label);
    """)

    for tbl, desc in (
        ('wiki_places', 'Curated Wikipedia Places (exported to PMTiles)'),
        ('wiki_other', 'Unmatched Wikipedia Places (GPKG-only staging layer)'),
    ):
        cur.execute("""
            INSERT OR IGNORE INTO gpkg_contents
                (table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id)
            VALUES (?, 'features', ?, ?, -180, -90, 180, 90, 4326);
        """, (tbl, tbl, desc))
        cur.execute("""
            INSERT OR IGNORE INTO gpkg_geometry_columns
                (table_name, column_name, geometry_type_name, srs_id, z, m)
            VALUES (?, 'geom', 'POINT', 4326, 0, 0);
        """, (tbl,))

    for tbl, spec in TEMP_CATEGORIES.items():
        cur.executescript(f"""
            CREATE TABLE IF NOT EXISTS "{tbl}" (
                fid INTEGER PRIMARY KEY AUTOINCREMENT,
                geom BLOB NOT NULL,
                category TEXT NOT NULL DEFAULT '{tbl}',
                qid TEXT NOT NULL,
                name TEXT NOT NULL,
                country TEXT DEFAULT '',
                type_label TEXT DEFAULT '',
                wiki_slug TEXT DEFAULT '',
                inlinks INTEGER DEFAULT 0,
                pageviews INTEGER DEFAULT 0,
                extra_val REAL,
                lon REAL NOT NULL,
                lat REAL NOT NULL,
                manual_lock INTEGER DEFAULT 0,
                excluded INTEGER DEFAULT 0,
                UNIQUE(qid)
            );
            CREATE INDEX IF NOT EXISTS "idx_{tbl}_type" ON "{tbl}"(type_label);
        """)
        cur.execute("""
            INSERT OR IGNORE INTO gpkg_contents
                (table_name, data_type, identifier, description, min_x, min_y, max_x, max_y, srs_id)
            VALUES (?, 'features', ?, ?, -180, -90, 180, 90, 4326);
        """, (tbl, tbl, f'{spec["label"]} (GPKG-only, not exported to PMTiles)'))
        cur.execute("""
            INSERT OR IGNORE INTO gpkg_geometry_columns
                (table_name, column_name, geometry_type_name, srs_id, z, m)
            VALUES (?, 'geom', 'POINT', 4326, 0, 0);
        """, (tbl,))

    conn.commit()
    return conn


# ---------------------------------------------------------------------------
# Helpers: Config, Slug Normalization, Subtype Logging & Parquet Reader
# ---------------------------------------------------------------------------

def load_config():
    defaults = {
        'parquet_path': DEFAULT_PARQUET,
        'parquet_url': DEFAULT_PARQUET_URL,
        'gpkg_path': DEFAULT_GPKG,
        'out_dir': DEFAULT_OUT_DIR,
        'checked': {k: True for k in CATEGORIES},
        'save_other': False,
        'save_temp': True,
        'other_min_inlinks': 15,
    }
    if os.path.isfile(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, 'r', encoding='utf-8') as f:
                raw = json.load(f)
            if isinstance(raw, dict):
                for k in defaults:
                    if k in raw:
                        if k == 'checked' and isinstance(raw[k], dict):
                            merged = {ck: True for ck in CATEGORIES}
                            merged.update(raw[k])
                            defaults['checked'] = merged
                        else:
                            defaults[k] = raw[k]
        except Exception:
            pass
    return defaults


def save_config(cfg):
    tmp = CONFIG_FILE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(cfg, f, indent=2, sort_keys=True, ensure_ascii=False)
        f.write('\n')
    os.replace(tmp, CONFIG_FILE)


def extract_wiki_slug(url_or_title):
    if not url_or_title:
        return ''
    s = str(url_or_title).strip()
    m = re.search(r'/wiki/([^?#]+)', s)
    if m:
        return urllib.parse.unquote(m.group(1)).strip().replace(' ', '_')
    return s.replace(' ', '_')


def log_subtype_breakdown(cat_label, subtype_counter, max_items=None, log_fn=print):
    if not subtype_counter:
        return
    items = subtype_counter.most_common(max_items)
    total_unique = len(subtype_counter)
    suffix = (
        f' (showing top {len(items):,} of {total_unique:,})'
        if (max_items and total_unique > max_items)
        else f' ({total_unique:,} unique)'
    )
    log_fn(f'    Subtypes{suffix} for {cat_label}:')
    line_parts = []
    for stype, cnt in items:
        line_parts.append(f'{stype}: {cnt:,}')
        if len(line_parts) == 6:
            log_fn('      ' + ' | '.join(line_parts))
            line_parts.clear()
    if line_parts:
        log_fn('      ' + ' | '.join(line_parts))


def iter_parquet_rows(parquet_path, log_fn=print):
    """Stream rows from wikipedia_geotagged.parquet using DuckDB."""
    try:
        import duckdb
    except ImportError:
        raise RuntimeError(
            "The 'duckdb' package is not installed.\n"
            "Run:  pip install duckdb"
        )

    log_fn(f'Reading {os.path.basename(parquet_path)} with DuckDB...')
    con = duckdb.connect()
    cols = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{parquet_path}')").fetchall()]
    col_set = {c.lower(): c for c in cols}

    def pick(*names):
        for n in names:
            if n in col_set:
                return f'"{col_set[n]}"'
        return 'NULL'

    if 'lon' in col_set and 'lat' in col_set:
        lon_expr, lat_expr = f'"{col_set["lon"]}"', f'"{col_set["lat"]}"'
    elif 'longitude' in col_set and 'latitude' in col_set:
        lon_expr, lat_expr = f'"{col_set["longitude"]}"', f'"{col_set["latitude"]}"'
    else:
        con.execute('INSTALL spatial; LOAD spatial;')
        geom_col = pick('geometry', 'geom')
        lon_expr = f'ST_X({geom_col})'
        lat_expr = f'ST_Y({geom_col})'

    sql = f"""
        SELECT
            {pick('qid', 'wikidata_id', 'id')} AS qid,
            {pick('label', 'title', 'name')} AS name,
            {pick('instance_of_qid', 'p31_qid')} AS inst_qid,
            {pick('instance_of', 'p31_label', 'type')} AS inst_label,
            {pick('country', 'country_label')} AS country,
            {pick('wikipedia_url', 'wiki_url', 'url', 'title')} AS wiki_url,
            {pick('inlink_count', 'sitelinks', 'inlinks')} AS inlinks,
            {pick('pageviews_month', 'pageviews')} AS pageviews,
            {pick('elevation', 'elevation_m')} AS elevation,
            {pick('area_km2', 'area')} AS area_km2,
            {pick('population')} AS population,
            {lon_expr} AS lon,
            {lat_expr} AS lat
        FROM read_parquet('{parquet_path}')
        WHERE {lon_expr} IS NOT NULL AND {lat_expr} IS NOT NULL
    """
    cur = con.execute(sql)
    while True:
        batch = cur.fetchmany(10000)
        if not batch:
            break
        for row in batch:
            yield row
    con.close()


# ---------------------------------------------------------------------------
# Classification, GPKG Refresh & PMTiles Export
# ---------------------------------------------------------------------------

def match_category(cat_key, name, inst_qid, inst_label, inlinks, population):
    spec = CATEGORIES[cat_key]
    if inlinks < spec['min_inlinks']:
        return False
    if 'min_population' in spec:
        if population is None or float(population) < spec['min_population']:
            return False

    if spec['exclude_re'] and (spec['exclude_re'].search(name) or spec['exclude_re'].search(inst_label)):
        return False

    q_hit = bool(inst_qid and any(q in spec['qids'] for q in re.findall(r'Q\d+', str(inst_qid))))
    t_hit = bool(spec['type_re'] and spec['type_re'].search(inst_label))
    n_hit = bool(spec['name_rescue_re'] and spec['name_rescue_re'].search(name))
    return q_hit or t_hit or n_hit


def match_temp_category(inst_qid, inst_label):
    for tbl, spec in TEMP_CATEGORIES.items():
        q_hit = bool(inst_qid and any(q in spec['qids'] for q in re.findall(r'Q\d+', str(inst_qid))))
        t_hit = bool(spec['type_re'] and spec['type_re'].search(inst_label))
        if q_hit or t_hit:
            return tbl
    return None


def refresh_gpkg_from_parquet(
    parquet_path,
    gpkg_path,
    selected_cats,
    save_other=False,
    save_temp=True,
    other_min_inlinks=15,
    log_fn=print,
):
    t0 = time.time()
    conn = init_gpkg(gpkg_path)
    cur = conn.cursor()

    # Preserve manual_lock=1 or excluded=1 rows edited in QGIS
    locked = set()
    for cat, qid in cur.execute('SELECT category, qid FROM wiki_places WHERE manual_lock = 1 OR excluded = 1'):
        locked.add((cat, qid))

    for cat in selected_cats:
        cur.execute('DELETE FROM wiki_places WHERE category = ? AND manual_lock = 0 AND excluded = 0', (cat,))

    locked_other = set()
    if save_other:
        for (qid,) in cur.execute('SELECT qid FROM wiki_other WHERE manual_lock = 1 OR excluded = 1'):
            locked_other.add(qid)
        cur.execute('DELETE FROM wiki_other WHERE manual_lock = 0 AND excluded = 0')

    locked_temp = {tbl: set() for tbl in TEMP_CATEGORIES}
    if save_temp:
        for tbl in TEMP_CATEGORIES:
            for (qid,) in cur.execute(f'SELECT qid FROM "{tbl}" WHERE manual_lock = 1 OR excluded = 1'):
                locked_temp[tbl].add(qid)
            cur.execute(f'DELETE FROM "{tbl}" WHERE manual_lock = 0 AND excluded = 0')

    selected_set = set(selected_cats)
    all_cats = list(CATEGORIES.keys())
    counts = {c: 0 for c in selected_cats}
    subtypes = {c: Counter() for c in selected_cats}
    temp_counts = {tbl: 0 for tbl in TEMP_CATEGORIES}
    temp_batches = {tbl: [] for tbl in TEMP_CATEGORIES}
    other_count = 0
    other_subtypes = Counter()
    total_scanned = 0
    batch_rows = []
    other_batch = []

    def flush_table(table_name, rows):
        if not rows:
            return
        cur.executemany(f"""
            INSERT OR REPLACE INTO "{table_name}"
                (geom, category, qid, name, country, type_label, wiki_slug,
                 inlinks, pageviews, extra_val, lon, lat, manual_lock, excluded)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)
        """, rows)
        rows.clear()

    for row in iter_parquet_rows(parquet_path, log_fn=log_fn):
        total_scanned += 1
        qid, name, inst_qid, inst_label, country, wiki_url, inlinks, pageviews, elev, area, pop, lon, lat = row
        if not qid or not name:
            continue
        qid_s = str(qid).strip()
        name_s = str(name).strip()
        inst_s = str(inst_label or '').strip()
        inlinks_i = int(inlinks or 0)
        pv_i = int(pageviews or 0)

        matched_any = False
        lon_r = lat_r = blob = slug = None

        for cat in all_cats:
            if not match_category(cat, name_s, inst_qid, inst_s, inlinks_i, pop):
                continue
            matched_any = True
            if cat not in selected_set or (cat, qid_s) in locked:
                continue

            ef = CATEGORIES[cat]['extra_field']
            extra_val = {'elevation': elev, 'area_km2': area, 'population': pop}.get(ef)
            if extra_val is not None:
                try:
                    extra_val = round(float(extra_val), 1)
                except (ValueError, TypeError):
                    extra_val = None

            if blob is None:
                lon_r = round(float(lon), 4)
                lat_r = round(float(lat), 4)
                blob = make_gpkg_point_blob(lon_r, lat_r)
                slug = extract_wiki_slug(wiki_url)

            batch_rows.append((
                blob, cat, qid_s, name_s, str(country or '').strip(), inst_s,
                slug, inlinks_i, pv_i, extra_val, lon_r, lat_r,
            ))
            counts[cat] += 1
            subtypes[cat][inst_s or '(none)'] += 1

        if not matched_any:
            temp_tbl = match_temp_category(inst_qid, inst_s)
            if temp_tbl is not None:
                matched_any = True  # Keep already-organized features out of wiki_other
                if save_temp and inlinks_i >= other_min_inlinks and qid_s not in locked_temp[temp_tbl]:
                    lon_r = round(float(lon), 4)
                    lat_r = round(float(lat), 4)
                    blob = make_gpkg_point_blob(lon_r, lat_r)
                    slug = extract_wiki_slug(wiki_url)
                    temp_batches[temp_tbl].append((
                        blob, temp_tbl, qid_s, name_s, str(country or '').strip(), inst_s,
                        slug, inlinks_i, pv_i, None, lon_r, lat_r,
                    ))
                    temp_counts[temp_tbl] += 1
                    if len(temp_batches[temp_tbl]) >= 5000:
                        flush_table(temp_tbl, temp_batches[temp_tbl])

        if save_other and not matched_any and inlinks_i >= other_min_inlinks and qid_s not in locked_other:
            lon_r = round(float(lon), 4)
            lat_r = round(float(lat), 4)
            blob = make_gpkg_point_blob(lon_r, lat_r)
            slug = extract_wiki_slug(wiki_url)
            other_batch.append((
                blob, 'other', qid_s, name_s, str(country or '').strip(), inst_s,
                slug, inlinks_i, pv_i, None, lon_r, lat_r,
            ))
            other_count += 1
            other_subtypes[inst_s or '(none)'] += 1

        if len(batch_rows) >= 5000:
            flush_table('wiki_places', batch_rows)
        if len(other_batch) >= 5000:
            flush_table('wiki_other', other_batch)

    flush_table('wiki_places', batch_rows)
    flush_table('wiki_other', other_batch)
    for tbl in TEMP_CATEGORIES:
        flush_table(tbl, temp_batches[tbl])

    conn.commit()
    conn.close()
    dt = time.time() - t0
    log_fn(f'Scanned {total_scanned:,} Parquet rows in {dt:.1f}s -> updated {os.path.basename(gpkg_path)}:')
    for c in selected_cats:
        log_fn(f'  {CATEGORIES[c]["label"]}: {counts[c]:,} rows')
        log_subtype_breakdown(CATEGORIES[c]['label'], subtypes[c], log_fn=log_fn)
    if save_temp:
        log_fn(f'  Temp GPKG-only layers (inlinks >= {other_min_inlinks}, excluded from wiki_other & PMTiles):')
        for tbl, spec in TEMP_CATEGORIES.items():
            log_fn(f'    {tbl}: {temp_counts[tbl]:,} rows')
    if save_other:
        log_fn(f'  wiki_other (GPKG-only, inlinks >= {other_min_inlinks}): {other_count:,} rows')
        log_subtype_breakdown('wiki_other', other_subtypes, max_items=30, log_fn=log_fn)
    return counts


def export_gpkg_to_pmtiles(gpkg_path, out_dir, selected_cats, log_fn=print):
    if not os.path.isfile(gpkg_path):
        raise FileNotFoundError(f'GeoPackage not found: {gpkg_path}. Run Refresh GPKG first.')
    if not shutil.which('tippecanoe'):
        raise RuntimeError("Could not find 'tippecanoe' on PATH.")

    os.makedirs(out_dir, exist_ok=True)
    pm_dir = os.path.join(out_dir, PMTILES_SUBDIR)
    os.makedirs(pm_dir, exist_ok=True)
    gj_path = os.path.join(out_dir, GEOJSONL_NAME)
    pm_path = os.path.join(pm_dir, PMTILES_NAME)
    tmp_gj = gj_path + '.tmp'

    conn = sqlite3.connect(f'file:{gpkg_path}?mode=ro', uri=True)
    cur = conn.cursor()

    total_written = 0
    total_w_stored = 0

    with open(tmp_gj, 'w', encoding='utf-8', buffering=2 * 1024 * 1024) as out_f:
        for cat in selected_cats:
            t_counts = {1: 0, 2: 0, 3: 0}
            subtypes = Counter()
            w_stored = 0

            sql = """
                SELECT qid, geom, lon, lat, name, type_label, wiki_slug, inlinks, extra_val
                FROM wiki_places
                WHERE category = ? AND excluded = 0
                ORDER BY inlinks DESC, name ASC
            """
            for rank, (qid, geom, lon, lat, name, tlabel, slug, inlinks, extra_val) in enumerate(cur.execute(sql, (cat,)), start=1):
                pt = read_gpkg_point_blob(geom)
                if pt is not None:
                    lon, lat = pt[0], pt[1]

                inl = int(inlinks or 0)
                if rank <= T1_MAX_RANK:
                    tier, mz = 1, 2
                elif rank <= T2_MAX_RANK:
                    tier, mz = 2, 5
                else:
                    tier, mz = 3, 7
                t_counts[tier] += 1
                subtypes[tlabel or '(none)'] += 1

                props = {'id': qid, 'n': name, 't': tier, 'i': inl}
                if tlabel:
                    props['ty'] = tlabel
                if slug and slug != name.replace(' ', '_'):
                    props['w'] = slug
                    w_stored += 1
                if extra_val is not None:
                    props['v'] = extra_val

                props_json = json.dumps(props, separators=(',', ':'), ensure_ascii=False)
                out_f.write(
                    f'{{"type":"Feature","tippecanoe":{{"layer":"{cat}","minzoom":{mz}}},'
                    f'"properties":{props_json},'
                    f'"geometry":{{"type":"Point","coordinates":[{round(float(lon), 4)},{round(float(lat), 4)}]}}}}'
                    '\n'
                )
                total_written += 1

            total_w_stored += w_stored
            cat_total = sum(t_counts.values())
            log_fn(
                f'  Layer "{cat}": {cat_total:,} pts '
                f'[T1(z2)={t_counts[1]:,}, T2(z5)={t_counts[2]:,}, T3(z7)={t_counts[3]:,}] '
                f'| custom wiki_slugs kept: {w_stored:,}'
            )
            log_subtype_breakdown(CATEGORIES[cat]['label'], subtypes, log_fn=log_fn)

    conn.close()
    os.replace(tmp_gj, gj_path)
    gj_mb = os.path.getsize(gj_path) / (1024 * 1024)
    log_fn(
        f'\nWrote {gj_path} ({gj_mb:.2f} MB, {total_written:,} total features, '
        f'{total_w_stored:,} custom wiki_slugs stored).'
    )

    cmd = [
        'tippecanoe', '-f', '-o', pm_path,
        f'-Z{MIN_ZOOM}', f'-z{MAX_ZOOM}',
        '-P',
        '-b', '2',
        '-r1',
        '--no-feature-limit',
        '--no-tile-size-limit',
        gj_path,
    ]
    log_fn('Running: ' + ' '.join(cmd))
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
    for line in proc.stdout:
        ln = line.rstrip()
        if ln:
            log_fn('  ' + ln)
    ret = proc.wait()
    if ret != 0:
        raise RuntimeError(f'tippecanoe exited with code {ret}.')

    pm_mb = os.path.getsize(pm_path) / (1024 * 1024)
    log_fn(f'Built {pm_path}: {pm_mb:.2f} MB (z{MIN_ZOOM}-z{MAX_ZOOM}, zero-drop).')
    if pm_mb > GITHUB_LIMIT_MB:
        log_fn(f'WARNING: {pm_mb:.2f} MB exceeds GitHub {GITHUB_LIMIT_MB:.0f} MB limit!')
    else:
        log_fn(f'OK: Under GitHub {GITHUB_LIMIT_MB:.0f} MB limit ({GITHUB_LIMIT_MB - pm_mb:.1f} MB headroom).')
    return pm_path, pm_mb, total_written


# ---------------------------------------------------------------------------
# Tkinter GUI
# ---------------------------------------------------------------------------

class WikiPlacesBuilderApp(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title('Wiki Places Builder (Parquet -> QGIS GPKG -> PMTiles)')
        self.geometry('950x770')
        self.minsize(780, 620)
        self.cfg = load_config()
        self.is_running = False
        self._build_ui()
        if not USE_WIKI_DIR:
            self.after(100, self._show_missing_wiki_dir_warning)
        if not HAS_DUCKDB:
            self.after(200, self._show_missing_duckdb_error)



    def _build_ui(self):
        main = ttk.Frame(self, padding=12)
        main.pack(fill='both', expand=True)

        # 1. Files
        io_f = ttk.LabelFrame(main, text='1. Source Parquet, Local QGIS GeoPackage & PMTiles Output Folder', padding=8)
        io_f.pack(fill='x', pady=(0, 8))

        r0 = ttk.Frame(io_f)
        r0.pack(fill='x', pady=2)
        ttk.Label(r0, text='Wiki GeoParquet:', width=18, anchor='w').pack(side='left')
        self.pq_var = tk.StringVar(value=self.cfg.get('parquet_path', DEFAULT_PARQUET))
        ttk.Entry(r0, textvariable=self.pq_var).pack(side='left', fill='x', expand=True, padx=4)
        ttk.Button(r0, text='File...', width=7, command=self._pick_pq).pack(side='left', padx=(0, 4))
        self.dl_btn = ttk.Button(r0, text='Download Latest', command=self.start_download)
        self.dl_btn.pack(side='left')

        r1 = ttk.Frame(io_f)
        r1.pack(fill='x', pady=2)
        ttk.Label(r1, text='Local GeoPackage:', width=18, anchor='w').pack(side='left')
        self.gpkg_var = tk.StringVar(value=self.cfg.get('gpkg_path', DEFAULT_GPKG))
        ttk.Entry(r1, textvariable=self.gpkg_var).pack(side='left', fill='x', expand=True, padx=4)
        ttk.Button(r1, text='File...', width=7, command=self._pick_gpkg).pack(side='left')

        r2 = ttk.Frame(io_f)
        r2.pack(fill='x', pady=2)
        ttk.Label(r2, text='Output Folder:', width=18, anchor='w').pack(side='left')
        self.out_var = tk.StringVar(value=self.cfg.get('out_dir', DEFAULT_OUT_DIR))
        ttk.Entry(r2, textvariable=self.out_var).pack(side='left', fill='x', expand=True, padx=4)
        ttk.Button(r2, text='Folder...', width=7, command=self._pick_out).pack(side='left')

        ttk.Label(
            io_f,
            text=(
                f'wikipedia folder: {WIKI_DIR}'
                if USE_WIKI_DIR
                else f'WARNING: ../../wikipedia not found ({WIKI_DIR}) — using fallback paths'
            ),
            foreground='#15803d' if USE_WIKI_DIR else '#b45309',
        ).pack(anchor='w', pady=(4, 0))

        ttk.Label(
            io_f,
            text=(
                'duckdb: installed (Parquet refresh ready)'
                if HAS_DUCKDB
                else 'duckdb: NOT FOUND — run "pip install duckdb" to refresh from Parquet'
            ),
            foreground='#15803d' if HAS_DUCKDB else '#b91c1c',
        ).pack(anchor='w', pady=(4, 0))

        tp_path = shutil.which('tippecanoe')
        ttk.Label(
            io_f,
            text=(
                f'tippecanoe: {tp_path}   |   Output: <folder>/{PMTILES_SUBDIR}/{PMTILES_NAME}'
                if tp_path
                else 'tippecanoe: NOT FOUND on PATH'
            ),
            foreground='#15803d' if tp_path else '#b91c1c',
        ).pack(anchor='w', pady=(2, 0))

        # 2. Category Checkboxes & GPKG-Only Staging Options
        cat_f = ttk.LabelFrame(main, text='2. Categories to Refresh / Export (Source Layers in wiki_places.pmtiles)', padding=8)
        cat_f.pack(fill='x', pady=(0, 8))

        self.cat_vars = {}
        saved_chk = self.cfg.get('checked', {})
        grid = ttk.Frame(cat_f)
        grid.pack(fill='x')
        for idx, (key, spec) in enumerate(CATEGORIES.items()):
            var = tk.BooleanVar(value=bool(saved_chk.get(key, True)))
            self.cat_vars[key] = var
            ttk.Checkbutton(
                grid,
                text=f'{spec["label"]}  ({key})',
                variable=var,
            ).grid(row=idx // 4, column=idx % 4, sticky='w', padx=(0, 18), pady=3)

        ttk.Separator(cat_f, orient='horizontal').pack(fill='x', pady=(6, 6))

        other_row = ttk.Frame(cat_f)
        other_row.pack(fill='x')
        self.save_other_var = tk.BooleanVar(value=bool(self.cfg.get('save_other', False)))
        ttk.Checkbutton(
            other_row,
            text="Save unmatched rows (including summits) to GPKG-only layer 'wiki_other'",
            variable=self.save_other_var,
            command=self._sync_staging_state,
        ).pack(side='left')

        ttk.Label(other_row, text='Min inlinks:').pack(side='left', padx=(14, 4))
        self.other_min_var = tk.StringVar(value=str(self.cfg.get('other_min_inlinks', 15)))
        self.other_min_entry = ttk.Entry(other_row, textvariable=self.other_min_var, width=6)
        self.other_min_entry.pack(side='left')

        temp_row = ttk.Frame(cat_f)
        temp_row.pack(fill='x', pady=(4, 0))
        self.save_temp_var = tk.BooleanVar(value=bool(self.cfg.get('save_temp', True)))
        ttk.Checkbutton(
            temp_row,
            text="Save already-organized layers to GPKG-only 'temp_*' tables (airports, dams, lakes, rivers, shipwrecks, waterfalls)",
            variable=self.save_temp_var,
            command=self._sync_staging_state,
        ).pack(side='left')

        # 4. Action Buttons (bottom-packed first so always visible)
        act_f = ttk.Frame(main)
        act_f.pack(side='bottom', fill='x', pady=(8, 0))
        self.refresh_btn = ttk.Button(act_f, text='1. Refresh Checked (Parquet -> GPKG)', command=self.start_refresh)
        self.refresh_btn.pack(side='left')
        self.export_btn = ttk.Button(act_f, text='2. Export Checked (GPKG -> PMTiles)', command=self.start_export)
        self.export_btn.pack(side='left', padx=(8, 0))
        self.both_btn = ttk.Button(act_f, text='Run Both', command=self.start_both)
        self.both_btn.pack(side='left', padx=(8, 0))

        # 3. Log & Progress
        log_f = ttk.LabelFrame(main, text='3. Progress & Log', padding=6)
        log_f.pack(fill='both', expand=True)
        self.status_lbl = ttk.Label(log_f, text='Ready.', font=('TkDefaultFont', 9, 'bold'))
        self.status_lbl.pack(anchor='w', pady=(0, 4))
        self.progress = ttk.Progressbar(log_f, mode='indeterminate')
        self.progress.pack(fill='x', pady=(0, 6))
        self.log_box = scrolledtext.ScrolledText(log_f, height=15, state='disabled', wrap='word')
        self.log_box.pack(fill='both', expand=True)

        self._sync_staging_state()

    def _sync_staging_state(self):
        enabled = self.save_other_var.get() or self.save_temp_var.get()
        self.other_min_entry.configure(state='normal' if enabled else 'disabled')


    def _show_missing_wiki_dir_warning(self):
        messagebox.showwarning(
            'Wikipedia Folder Not Found',
            f'The expected folder does not exist:\n\n  {WIKI_DIR}\n\n'
            'Fallback paths will be used for inputs and outputs instead.\n'
            'Create that folder (or pick paths manually) if you want all files stored there.',
            parent=self,
        )

    def _show_missing_duckdb_error(self):
        messagebox.showerror(
            'Missing Required Package: duckdb',
            'The "duckdb" package is not installed.\n\n'
            'Install it in your terminal with:\n'
            '    pip install duckdb\n\n'
            'Parquet refresh is disabled until duckdb is installed.\n'
            '(You can still export an existing wiki_places.gpkg to PMTiles.)',
            parent=self,
        )

    def _pick_pq(self):
        p = filedialog.askopenfilename(title='Select wikipedia_geotagged.parquet', filetypes=[('Parquet', '*.parquet'), ('All', '*.*')])
        if p:
            self.pq_var.set(p)

    def _pick_gpkg(self):
        p = filedialog.asksaveasfilename(title='Select/Create wiki_places.gpkg', defaultextension='.gpkg', filetypes=[('GeoPackage', '*.gpkg')])
        if p:
            self.gpkg_var.set(p)

    def _pick_out(self):
        p = filedialog.askdirectory(title='Select PMTiles Output Folder')
        if p:
            self.out_var.set(p)

    def _selected_cats(self):
        return [k for k, v in self.cat_vars.items() if v.get()]

    def _get_other_min_inlinks(self):
        try:
            return max(0, int(self.other_min_var.get().strip()))
        except ValueError:
            return 15

    def _save_ui_cfg(self):
        self.cfg['parquet_path'] = self.pq_var.get().strip()
        self.cfg['gpkg_path'] = self.gpkg_var.get().strip()
        self.cfg['out_dir'] = self.out_var.get().strip()
        self.cfg['checked'] = {k: bool(v.get()) for k, v in self.cat_vars.items()}
        self.cfg['save_other'] = bool(self.save_other_var.get())
        self.cfg['save_temp'] = bool(self.save_temp_var.get())
        self.cfg['other_min_inlinks'] = self._get_other_min_inlinks()
        save_config(self.cfg)

    def log(self, msg):
        def _app():
            self.log_box.configure(state='normal')
            self.log_box.insert('end', msg + '\n')
            self.log_box.see('end')
            self.log_box.configure(state='disabled')
        self.after(0, _app)

    def _set_busy(self, busy, status=''):
        self.is_running = busy
        st = 'disabled' if busy else 'normal'
        for b in (self.dl_btn, self.refresh_btn, self.export_btn, self.both_btn):
            b.configure(state=st)
        if status:
            self.status_lbl.configure(text=status)
        if busy:
            self.progress.start(12)
        else:
            self.progress.stop()

    def start_download(self):
        if self.is_running:
            return
        self._save_ui_cfg()
        dest = self.pq_var.get().strip() or DEFAULT_PARQUET
        url = self.cfg.get('parquet_url', DEFAULT_PARQUET_URL)
        self._set_busy(True, 'Downloading wikipedia_geotagged.parquet...')

        def _worker():
            try:
                self.log(f'Downloading {url}\n  -> {dest}')
                req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
                tmp = dest + '.tmp'
                with urllib.request.urlopen(req, timeout=120) as resp, open(tmp, 'wb') as out:
                    total = 0
                    while True:
                        chunk = resp.read(1024 * 1024)
                        if not chunk:
                            break
                        out.write(chunk)
                        total += len(chunk)
                        if total % (20 * 1024 * 1024) < len(chunk):
                            self.log(f'  Downloaded {total / (1024 * 1024):.1f} MB...')
                os.replace(tmp, dest)
                self.log(f'Download complete ({os.path.getsize(dest) / (1024 * 1024):.1f} MB).')
                self.after(0, lambda: self._set_busy(False, 'Download complete.'))
            except Exception as exc:
                self.log(f'ERROR: {exc}')
                self.after(0, lambda: (self._set_busy(False, 'Download failed.'), messagebox.showerror('Download Failed', str(exc))))

        threading.Thread(target=_worker, daemon=True).start()

    def _run_pipeline(self, do_refresh, do_export):
        if self.is_running:
            return
        cats = self._selected_cats()
        save_other = bool(self.save_other_var.get())
        save_temp = bool(self.save_temp_var.get())
        other_min = self._get_other_min_inlinks()
        if not cats and not (do_refresh and (save_other or save_temp)):
            messagebox.showwarning('No Categories', 'Check at least one category first.')
            return
        if do_refresh and not HAS_DUCKDB:
            self._show_missing_duckdb_error()
            return
        self._save_ui_cfg()
        pq_path = self.pq_var.get().strip()
        gpkg_path = self.gpkg_var.get().strip()
        out_dir = self.out_var.get().strip() or DEFAULT_OUT_DIR
        if do_refresh and not os.path.isfile(pq_path):
            messagebox.showwarning('Missing Parquet', f'File not found:\n{pq_path}\n\nClick "Download Latest" or select a local file.')
            return
        if do_export and not shutil.which('tippecanoe'):
            messagebox.showerror('tippecanoe Not Found', "Install 'tippecanoe' on PATH to export PMTiles.")
            return

        self._set_busy(True, 'Running...')

        def _worker():
            try:
                if do_refresh:
                    refresh_gpkg_from_parquet(
                        pq_path,
                        gpkg_path,
                        cats,
                        save_other=save_other,
                        save_temp=save_temp,
                        other_min_inlinks=other_min,
                        log_fn=self.log,
                    )
                if do_export and cats:
                    export_gpkg_to_pmtiles(gpkg_path, out_dir, cats, log_fn=self.log)
                self.after(0, lambda: self._set_busy(False, 'Done.'))
            except Exception as exc:
                self.log(f'ERROR: {exc}')
                self.after(0, lambda: (self._set_busy(False, 'Failed.'), messagebox.showerror('Error', str(exc))))

        threading.Thread(target=_worker, daemon=True).start()

    def start_refresh(self):
        self._run_pipeline(True, False)

    def start_export(self):
        self._run_pipeline(False, True)

    def start_both(self):
        self._run_pipeline(True, True)


if __name__ == '__main__':
    WikiPlacesBuilderApp().mainloop()
