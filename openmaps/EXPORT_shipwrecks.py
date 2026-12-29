import csv
import datetime
import json
import math
import os
import re
import shutil
import subprocess
import threading
import unicodedata
import urllib.parse
import urllib.request
import webbrowser
from collections import defaultdict
import tkinter as tk
from tkinter import filedialog, messagebox, scrolledtext, ttk

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))

OUT_FILE = os.path.join(SCRIPT_DIR, 'shipwrecks_data.js')
WIKI_CACHE_FILE = os.path.join(SCRIPT_DIR, 'shipwrecks_wiki_cache.json')
CONFIG_FILE = os.path.join(SCRIPT_DIR, 'shipwrecks_build_config.json')

DEFAULT_T4_OUT_DIR = os.path.expanduser('~/streams_export')
PMTILES_SUBDIR = 'pmtiles'
T4_GEOJSONL_NAME = 'shipwrecks_t4.geojsonl'
T4_PMTILES_NAME = 'shipwrecks_t4.pmtiles'
T4_SOURCE_LAYER = 'shipwrecks_t4'
T4_MIN_ZOOM = 8
T4_MAX_ZOOM = 9
GITHUB_LIMIT_MB = 100.0

WIKIDATA_SPARQL_URL = 'https://query.wikidata.org/sparql'
USER_AGENT = 'GlobalShipwrecksBuilder/2.0 (https://github.com/blendpy)'

ALLOWED_LANGS = ('en', 'es', 'pt', 'fr')

CATEGORIES = [
    'Warship/Sub',       # 0
    'Passenger',         # 1
    'Cargo/Merchant',    # 2
    'Historic/Sailing',  # 3
    'Small Craft',       # 4
    'Other/Unknown',     # 5
]

# Ship prefix/generic tokens stripped only when matching Admiralty names to Wikidata names
SHIP_STOP_WORDS = {
    'ss', 'mv', 'ms', 'hms', 'uss', 'hmcs', 'hmas', 'rms', 'tss', 'sv', 'fv',
    'mt', 'my', 'sy', 'rv', 'usns', 'hmnzs', 'sms', 'sm', 'u', 'no', 'the',
    'of', 'and', 'wreck', 'shipwreck', 'sinking', 'vessel', 'ship', 'boat',
}

# Category keyword rules (checked in order)
_CAT_WARSHIP_RE = re.compile(
    r'\b(submarine|u-?boat|destroyer|battleship|battlecruiser|cruiser|aircraft carrier|'
    r'carrier|frigate|corvette|minesweeper|gunboat|torpedo boat|warship|naval|'
    r'escort|sloop-of-war|ironclad|monitor|landing craft|lst|pt boat|e-boat|hms|uss|ijn|kms|hmcs|hmas|sms|hmnzs)\b',
    re.IGNORECASE,
)
_CAT_PASSENGER_RE = re.compile(
    r'\b(passenger|ocean liner|liner|cruise|ferry|troopship|steamboat|rms|packet|ro-ro)\b',
    re.IGNORECASE,
)
_CAT_CARGO_RE = re.compile(
    r'\b(cargo|freighter|tanker|bulk carrier|container|merchant|steamer|collier|'
    r'liberty ship|victory ship|oil tanker|ore carrier|coaster|motor vessel|supply ship|transport)\b',
    re.IGNORECASE,
)
_CAT_HISTORIC_RE = re.compile(
    r'\b(sailing|galleon|brig|brigantine|schooner|barque|bark|clipper|tall ship|'
    r'ship of the line|caravel|carrack|trireme|galley|junk|lugger|smack|ketch|cutter|sloop)\b',
    re.IGNORECASE,
)
_CAT_SMALL_RE = re.compile(
    r'\b(trawler|fishing|tug|barge|yacht|dredger|patrol|launch|lifeboat|pilot boat|'
    r'lighter|drifter|whaler|seiner|tugboat|workboat|coaster|boat)\b',
    re.IGNORECASE,
)


def classify_shipwreck(name, vtype='', year=None):
    """Return integer category index 0..5."""
    hay = f'{vtype or ""} {name or ""}'
    if _CAT_WARSHIP_RE.search(hay):
        return 0
    if _CAT_PASSENGER_RE.search(hay):
        return 1
    if _CAT_CARGO_RE.search(hay):
        return 2
    if _CAT_HISTORIC_RE.search(hay) or (year is not None and year < 1850):
        return 3
    if _CAT_SMALL_RE.search(hay):
        return 4
    return 5


# ---------------------------------------------------------------------------
# Helpers: Wikipedia Slugs, Coordinates, Cleaning, Tiers, Cache & Config
# ---------------------------------------------------------------------------

def split_lang_slug(value):
    if not value:
        return 'en', ''
    text = str(value).strip()
    m = re.match(r'^(en|es|pt|fr):(.+)$', text, re.IGNORECASE)
    if m:
        return m.group(1).lower(), m.group(2).strip().strip('/').replace(' ', '_')
    return 'en', text.strip('/').replace(' ', '_')


def format_lang_slug(lang, bare_slug):
    clean = str(bare_slug or '').strip().strip('/').replace(' ', '_')
    if not clean:
        return ''
    lang_l = (lang or 'en').lower()
    if lang_l not in ALLOWED_LANGS:
        lang_l = 'en'
    return clean if lang_l == 'en' else f'{lang_l}:{clean}'


def normalize_wiki_slug(value):
    if not value:
        return ''
    text = str(value).strip()
    if not text:
        return ''

    if re.match(r'^(?:https?://)?[a-z0-9.-]*wikipedia\.org/', text, re.IGNORECASE):
        url_str = text if re.match(r'^https?://', text, re.IGNORECASE) else 'https://' + text
        parsed = urllib.parse.urlparse(url_str)
        host = (parsed.netloc or '').lower()
        lang_m = re.match(r'^(?:www\.)?(en|es|pt|fr)(?:\.m)?\.wikipedia\.org$', host)
        if not lang_m:
            return ''
        lang = lang_m.group(1).lower()
        match = re.search(r'/wiki/([^?#]+)', parsed.path)
        if match:
            bare = urllib.parse.unquote(match.group(1))
        else:
            qs = urllib.parse.parse_qs(parsed.query)
            if 'title' in qs and qs['title']:
                bare = urllib.parse.unquote(qs['title'][0])
            else:
                return ''
        return format_lang_slug(lang, bare)

    if re.match(r'^https?://', text, re.IGNORECASE):
        return ''

    lang, bare = split_lang_slug(text)
    bare = urllib.parse.unquote(bare.split('#', 1)[0].split('?', 1)[0])
    return format_lang_slug(lang, bare)


def wiki_url_from_slug(slug):
    norm = normalize_wiki_slug(slug)
    if not norm:
        return ''
    lang, bare = split_lang_slug(norm)
    return f'https://{lang}.wikipedia.org/wiki/' + urllib.parse.quote(bare, safe="/:()'-,._~")


def parse_wkt_point(wkt_str):
    if not wkt_str:
        return None
    m = re.match(r'Point\(([-0-9.eE]+)\s+([-0-9.eE]+)\)', str(wkt_str).strip(), re.IGNORECASE)
    if not m:
        return None
    try:
        lon = round(float(m.group(1)), 4)
        lat = round(float(m.group(2)), 4)
        if -180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0:
            return lon, lat
    except ValueError:
        pass
    return None


def parse_admiralty_coord(coord_str, is_lon=False):
    if not coord_str:
        return None
    s = str(coord_str).strip().upper()
    if not s:
        return None

    try:
        v = float(s)
        lim = 180.0 if is_lon else 90.0
        if -lim <= v <= lim:
            return round(v, 4)
    except ValueError:
        pass

    m = re.match(
        r'^(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?\s*([NSEW])$',
        s,
    )
    if not m:
        return None
    try:
        deg = float(m.group(1))
        mins = float(m.group(2))
        secs = float(m.group(3)) if m.group(3) else 0.0
        hemi = m.group(4)
        dec = abs(deg) + mins / 60.0 + secs / 3600.0
        if hemi in ('S', 'W') or deg < 0:
            dec = -dec
        lim = 180.0 if is_lon else 90.0
        if -lim <= dec <= lim:
            return round(dec, 4)
    except ValueError:
        pass
    return None


def parse_year(val):
    if not val:
        return None
    m = re.search(r'(-?\d{3,4})', str(val))
    if not m:
        return None
    try:
        yr = int(m.group(1))
        if -3000 <= yr <= 2030:
            return yr
    except ValueError:
        pass
    return None


def parse_opt_num(val, min_val=0.0, max_val=12000.0):
    if val is None or val == '':
        return None
    try:
        v = float(val)
        if v < min_val or v > max_val:
            return None
        return int(round(v)) if abs(v - round(v)) < 0.05 else round(v, 1)
    except (ValueError, TypeError):
        return None


def _strip_accents(text):
    return ''.join(
        c for c in unicodedata.normalize('NFKD', text or '')
        if not unicodedata.combining(c)
    )


def _ship_name_tokens(name):
    norm = _strip_accents(name).lower().replace('-', ' ')
    return {t for t in re.findall(r'[a-z0-9]+', norm) if t not in SHIP_STOP_WORDS}


def _name_match_score(a, b):
    ta = _ship_name_tokens(a)
    tb = _ship_name_tokens(b)
    if not ta or not tb:
        return 0
    if ta == tb:
        return 2
    shorter, longer = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
    if shorter.issubset(longer) and any(len(t) >= 4 for t in shorter):
        return 1
    return 0


def _haversine_km(lon1, lat1, lon2, lat2):
    p = math.pi / 180.0
    dlat = (lat2 - lat1) * p
    dlon = (lon2 - lon1) * p
    a = (
        math.sin(dlat / 2.0) ** 2
        + math.cos(lat1 * p) * math.cos(lat2 * p) * math.sin(dlon / 2.0) ** 2
    )
    return 12742.0 * math.asin(min(1.0, math.sqrt(a)))


def compute_wreck_tier(wreck):
    """
    3-level zoom visibility tier for shipwrecks_data.js (T1-T3):
      1 = Global Icons (z1-z3): sitelinks >= 25 OR deaths >= 500
      2 = Major Regional (z4-z5): sitelinks >= 10 OR deaths >= 50
      3 = Remaining Curated Wrecks (z6+)
    """
    sitelinks = int(wreck.get('sitelinks') or 0)
    deaths = int(wreck.get('deaths') or 0)

    if sitelinks >= 25 or deaths >= 500:
        return 1
    if sitelinks >= 10 or deaths >= 50:
        return 2
    return 3


def load_wiki_cache():
    if not os.path.isfile(WIKI_CACHE_FILE):
        return {}
    try:
        with open(WIKI_CACHE_FILE, 'r', encoding='utf-8') as f:
            raw = json.load(f)
        return raw if isinstance(raw, dict) else {}
    except Exception:
        return {}


def save_wiki_cache(cache):
    tmp_path = WIKI_CACHE_FILE + '.tmp'
    with open(tmp_path, 'w', encoding='utf-8') as f:
        json.dump(cache, f, indent=2, sort_keys=True, ensure_ascii=False)
        f.write('\n')
    os.replace(tmp_path, WIKI_CACHE_FILE)


def load_build_config():
    defaults = {
        'min_sitelinks': 1,
        'require_wiki': True,
        'check_related': True,
        'limit': 15000,
        'admiralty_path': '',
        'merge_admiralty': True,
        'adm_named_only': True,
        'adm_skip_obstructions': True,
        'adm_skip_dead': False,
        'build_t4_pmtiles': True,
        't4_out_dir': DEFAULT_T4_OUT_DIR,
    }
    if not os.path.isfile(CONFIG_FILE):
        return defaults
    try:
        with open(CONFIG_FILE, 'r', encoding='utf-8') as f:
            raw = json.load(f)
        if isinstance(raw, dict):
            for k in defaults:
                if k in raw:
                    defaults[k] = raw[k]
    except Exception:
        pass
    return defaults


def save_build_config(cfg):
    tmp_path = CONFIG_FILE + '.tmp'
    with open(tmp_path, 'w', encoding='utf-8') as f:
        json.dump(cfg, f, indent=2, sort_keys=True, ensure_ascii=False)
        f.write('\n')
    os.replace(tmp_path, CONFIG_FILE)


# ---------------------------------------------------------------------------
# Wikidata SPARQL Query & Parsing
# ---------------------------------------------------------------------------

def fetch_shipwrecks_from_wikidata(
    min_sitelinks=1,
    require_wiki=True,
    check_related=True,
    limit=15000,
    log_fn=print,
):
    wiki_filter = """
      OPTIONAL { ?item ^schema:about ?enWiki . ?enWiki schema:isPartOf <https://en.wikipedia.org/> . }
      OPTIONAL { ?item ^schema:about ?esWiki . ?esWiki schema:isPartOf <https://es.wikipedia.org/> . }
      OPTIONAL { ?item ^schema:about ?ptWiki . ?ptWiki schema:isPartOf <https://pt.wikipedia.org/> . }
      OPTIONAL { ?item ^schema:about ?frWiki . ?frWiki schema:isPartOf <https://fr.wikipedia.org/> . }
    """
    having_wiki = "FILTER(BOUND(?enWiki) || BOUND(?esWiki) || BOUND(?ptWiki) || BOUND(?frWiki))" if require_wiki else ""

    related_block = """
      OPTIONAL {
        ?item (wdt:P1542|wdt:P361|wdt:P793|^wdt:P1542|^wdt:P793) ?rel .
        OPTIONAL { ?rel wdt:P585 ?relDate . }
        OPTIONAL { ?rel wdt:P580 ?relDate . }
        OPTIONAL { ?rel wdt:P577 ?relDate . }
        OPTIONAL { ?rel wdt:P828 ?relCause . }
        OPTIONAL { ?rel wdt:P4511 ?relDepth . }
        OPTIONAL { ?rel wdt:P1120 ?relDeaths . }
      }
      BIND(COALESCE(?date0, ?relDate) AS ?date)
      BIND(COALESCE(?cause0, ?relCause) AS ?cause)
      BIND(COALESCE(?depth0, ?relDepth) AS ?depth)
      BIND(COALESCE(?deaths0, ?relDeaths) AS ?deaths)
    """ if check_related else """
      BIND(?date0 AS ?date)
      BIND(?cause0 AS ?cause)
      BIND(?depth0 AS ?depth)
      BIND(?deaths0 AS ?deaths)
    """

    sparql = f"""
    SELECT ?item ?itemLabel ?coord ?sitelinks ?date ?causeLabel ?depth ?deaths ?countryLabel ?typeLabel
           ?enWiki ?esWiki ?ptWiki ?frWiki
    WHERE {{
      ?item wdt:P31/wdt:P279* wd:Q852190 ;
            wdt:P625 ?coord ;
            wikibase:sitelinks ?sitelinks .
      FILTER(?sitelinks >= {int(min_sitelinks)})

      OPTIONAL {{ ?item wdt:P585 ?date0 . }}
      OPTIONAL {{ ?item wdt:P580 ?date0 . }}
      OPTIONAL {{ ?item wdt:P828 ?cause0 . }}
      OPTIONAL {{ ?item wdt:P4511 ?depth0 . }}
      OPTIONAL {{ ?item wdt:P1120 ?deaths0 . }}
      OPTIONAL {{ ?item wdt:P17 ?country . }}
      OPTIONAL {{ ?item wdt:P31 ?type . FILTER(?type != wd:Q852190) }}
      {related_block}
      {wiki_filter}
      {having_wiki}
      SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,es,pt,fr". }}
    }}
    ORDER BY DESC(?sitelinks)
    LIMIT {int(limit)}
    """

    log_fn(
        f'Querying Wikidata SPARQL endpoint '
        f'(min sitelinks: {min_sitelinks}, check related: {check_related}, limit: {limit:,})...'
    )
    url = f'{WIKIDATA_SPARQL_URL}?format=json&query=' + urllib.parse.quote(sparql)
    req = urllib.request.Request(
        url,
        headers={
            'User-Agent': USER_AGENT,
            'Accept': 'application/sparql-results+json',
        },
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode('utf-8', errors='replace'))

    bindings = data.get('results', {}).get('bindings', [])
    log_fn(f'  Received {len(bindings):,} raw rows from Wikidata. Deduplicating...')

    wrecks = {}
    for row in bindings:
        item_uri = row.get('item', {}).get('value', '')
        qid = item_uri.rsplit('/', 1)[-1].strip()
        if not qid.startswith('Q'):
            continue

        if qid in wrecks:
            rec = wrecks[qid]
            if not rec['cause'] and row.get('causeLabel', {}).get('value'):
                rec['cause'] = row['causeLabel']['value']
            if not rec['country'] and row.get('countryLabel', {}).get('value'):
                rec['country'] = row['countryLabel']['value']
            if not rec['type'] and row.get('typeLabel', {}).get('value'):
                rec['type'] = row['typeLabel']['value']
            if rec['depth_m'] is None and row.get('depth', {}).get('value'):
                rec['depth_m'] = parse_opt_num(row['depth']['value'], min_val=0.0, max_val=11000.0)
            if rec['deaths'] is None and row.get('deaths', {}).get('value'):
                rec['deaths'] = parse_opt_num(row['deaths']['value'], min_val=0.0, max_val=50000.0)
            if rec['year'] is None and row.get('date', {}).get('value'):
                rec['year'] = parse_year(row['date']['value'])
            continue

        pt = parse_wkt_point(row.get('coord', {}).get('value', ''))
        if not pt:
            continue
        lon, lat = pt

        name = row.get('itemLabel', {}).get('value', '').strip()
        if not name or re.match(r'^Q\d+$', name):
            continue

        sitelinks = 0
        try:
            sitelinks = int(row.get('sitelinks', {}).get('value', 0))
        except (ValueError, TypeError):
            pass

        slug = ''
        for key in ('enWiki', 'esWiki', 'ptWiki', 'frWiki'):
            wurl = row.get(key, {}).get('value', '')
            if wurl:
                slug = normalize_wiki_slug(wurl)
                if slug:
                    break

        vtype = row.get('typeLabel', {}).get('value', '').strip()
        year = parse_year(row.get('date', {}).get('value', ''))

        rec = {
            'id': qid,
            'lon': lon,
            'lat': lat,
            'name': name,
            'country': row.get('countryLabel', {}).get('value', '').strip(),
            'type': vtype,
            'cause': row.get('causeLabel', {}).get('value', '').strip(),
            'year': year,
            'depth_m': parse_opt_num(row.get('depth', {}).get('value', ''), min_val=0.0, max_val=11000.0),
            'deaths': parse_opt_num(row.get('deaths', {}).get('value', ''), min_val=0.0, max_val=50000.0),
            'sitelinks': sitelinks,
            'wiki_slug': slug,
            'admiralty_id': None,
            'cat': classify_shipwreck(name, vtype, year),
            'source': 'wikidata',
            'manual': False,
            'excluded': False,
        }
        rec['tier'] = compute_wreck_tier(rec)
        wrecks[qid] = rec

    log_fn(f'  Unique valid Wikidata shipwrecks parsed: {len(wrecks):,}')
    return wrecks


# ---------------------------------------------------------------------------
# Admiralty / UKHO wrecks.txt Loader & Merge (Splits Matched vs T4 PMTiles)
# ---------------------------------------------------------------------------

def load_admiralty_wrecks_txt(
    file_path,
    named_only=True,
    skip_obstructions=True,
    skip_dead=False,
    log_fn=print,
):
    p = os.path.expanduser(str(file_path or '').strip())
    if not os.path.isfile(p):
        raise FileNotFoundError(f'Admiralty wrecks.txt file not found: {p}')

    log_fn(f'Reading Admiralty wrecks file: {os.path.basename(p)} ...')
    rows_kept = []
    total_rows = 0
    skipped_coord = 0
    skipped_obst = 0
    skipped_dead = 0
    skipped_unnamed = 0

    with open(p, 'r', encoding='utf-8', errors='replace', newline='') as f:
        reader = csv.DictReader(f, delimiter='\t')
        for row in reader:
            total_rows += 1
            wid = (row.get('wreck_id') or '').strip()
            if not wid:
                continue

            status = (row.get('status') or '').strip().lower()
            if skip_dead and status == 'dead':
                skipped_dead += 1
                continue

            name = (row.get('name') or '').strip()
            wreck_cat = (row.get('wreck_category') or '').strip()
            obst_cat = (row.get('obstruction_category') or '').strip()

            if skip_obstructions and not wreck_cat and not name and obst_cat:
                skipped_obst += 1
                continue

            if named_only and not name:
                skipped_unnamed += 1
                continue

            lat = parse_admiralty_coord(row.get('latitude', ''), is_lon=False)
            lon = parse_admiralty_coord(row.get('longitude', ''), is_lon=True)
            if (lat is None or lon is None) and row.get('position'):
                parts = row['position'].split(',')
                if len(parts) == 2:
                    lat = parse_admiralty_coord(parts[0], is_lon=False)
                    lon = parse_admiralty_coord(parts[1], is_lon=True)
            if lat is None or lon is None:
                skipped_coord += 1
                continue

            depth_m = parse_opt_num(row.get('depth', ''), min_val=0.0, max_val=11000.0)
            if depth_m is None:
                depth_m = parse_opt_num(row.get('water_depth', ''), min_val=0.0, max_val=11000.0)

            year = parse_year(row.get('date_sunk', ''))
            if year is None:
                year = parse_year(row.get('reported_year', ''))
            if year is None:
                year = parse_year(row.get('original_detection_year', ''))

            flag = (row.get('flag') or '').strip()
            vtype = (row.get('type') or '').strip()
            cargo = (row.get('cargo') or '').strip()
            cause = f'cargo: {cargo}' if cargo else ''
            display_name = name.title() if (name and name.isupper()) else (name or f'Unnamed Wreck (ADM {wid})')

            rows_kept.append({
                'admiralty_id': wid,
                'id': f'ADM_{wid}',
                'lon': lon,
                'lat': lat,
                'name': display_name,
                'raw_name': name,
                'country': flag,
                'type': vtype,
                'cause': cause,
                'year': year,
                'depth_m': depth_m,
                'cat': classify_shipwreck(display_name, vtype, year),
            })

    log_fn(
        f'  Admiralty parsed: {len(rows_kept):,} kept / {total_rows:,} total '
        f'(skipped: {skipped_unnamed:,} unnamed, {skipped_obst:,} obstructions, '
        f'{skipped_dead:,} dead, {skipped_coord:,} bad coords)'
    )
    return rows_kept


def merge_admiralty_into_wikidata(wd_wrecks, adm_rows, log_fn=print):
    """
    Merge UKHO/Admiralty wrecks into Wikidata wrecks:
      Pass 1: Name match + proximity <= 4.0 km
      Pass 2: Close proximity <= 1.0 km (when Wikidata wreck is unclaimed)
    Returns list of unmatched Admiralty rows destined for T4 PMTiles.
    """
    if not adm_rows:
        return []

    cell_deg = 0.06  # ~6.7 km at equator
    buckets = defaultdict(list)
    for w in wd_wrecks.values():
        buckets[(int(math.floor(w['lon'] / cell_deg)), int(math.floor(w['lat'] / cell_deg)))].append(w)

    def nearby(lon, lat, max_km):
        cx = int(math.floor(lon / cell_deg))
        cy = int(math.floor(lat / cell_deg))
        pad = min(4, max(1, int(math.ceil(max_km / (111.32 * max(0.15, math.cos(math.radians(lat))) * cell_deg)))))
        out = []
        for dx in range(-pad, pad + 1):
            for dy in range(-pad, pad + 1):
                for w in buckets.get((cx + dx, cy + dy), ()):
                    dist = _haversine_km(lon, lat, w['lon'], w['lat'])
                    if dist <= max_km:
                        out.append((dist, w))
        return out

    def enrich(w, a):
        w['admiralty_id'] = a['admiralty_id']
        if w.get('depth_m') is None and a.get('depth_m') is not None:
            w['depth_m'] = a['depth_m']
        if w.get('year') is None and a.get('year') is not None:
            w['year'] = a['year']
        if not w.get('country') and a.get('country'):
            w['country'] = a['country']
        if not w.get('type') and a.get('type'):
            w['type'] = a['type']
        if not w.get('cause') and a.get('cause'):
            w['cause'] = a['cause']
        w['cat'] = classify_shipwreck(w['name'], w.get('type', ''), w.get('year'))
        w['source'] = 'wikidata+admiralty'

    matched_name = 0
    matched_prox = 0
    unmatched = []

    for a in adm_rows:
        best_key = None
        best_w = None
        if a['raw_name']:
            for dist, w in nearby(a['lon'], a['lat'], 4.0):
                score = _name_match_score(a['raw_name'], w['name'])
                if score > 0:
                    key = (score, -dist)
                    if best_key is None or key > best_key:
                        best_key = key
                        best_w = w
        if best_w is not None:
            enrich(best_w, a)
            matched_name += 1
            continue

        prox_hits = nearby(a['lon'], a['lat'], 1.0)
        if prox_hits:
            prox_hits.sort(key=lambda x: x[0])
            w = prox_hits[0][1]
            if not w.get('admiralty_id'):
                enrich(w, a)
                matched_prox += 1
                continue

        unmatched.append(a)

    log_fn(
        f'Admiralty merge: {matched_name:,} name-matched (<=4 km), '
        f'{matched_prox:,} proximity-matched (<=1 km), '
        f'{len(unmatched):,} sent to T4 PMTiles.'
    )
    return unmatched


# ---------------------------------------------------------------------------
# T4 GeoJSONL & PMTiles Export (Zero-Drop Points, z8-z9)
# ---------------------------------------------------------------------------

def export_t4_pmtiles(t4_rows, out_dir, log_fn=print):
    if not t4_rows:
        log_fn('T4 PMTiles: 0 unmatched Admiralty wrecks to export (skipped).')
        return {'written': 0, 'gj_mb': 0.0, 'pm_mb': 0.0, 'pm_path': ''}

    os.makedirs(out_dir, exist_ok=True)
    pm_dir = os.path.join(out_dir, PMTILES_SUBDIR)
    os.makedirs(pm_dir, exist_ok=True)
    gj_path = os.path.join(out_dir, T4_GEOJSONL_NAME)
    pm_path = os.path.join(pm_dir, T4_PMTILES_NAME)
    tmp_gj = gj_path + '.tmp'

    written = 0
    with open(tmp_gj, 'w', encoding='utf-8', buffering=2 * 1024 * 1024) as f:
        for a in t4_rows:
            props = {
                'id': a['admiralty_id'],
                'c': int(a['cat']),
            }
            if a.get('raw_name'):
                props['n'] = a['name']
            if a.get('depth_m') is not None:
                props['d'] = a['depth_m']
            if a.get('year') is not None:
                props['y'] = a['year']
            if a.get('country'):
                props['f'] = a['country']
            if a.get('type'):
                props['t'] = a['type']

            props_json = json.dumps(props, separators=(',', ':'), ensure_ascii=False)
            f.write(
                f'{{"type":"Feature","properties":{props_json},'
                f'"geometry":{{"type":"Point","coordinates":[{a["lon"]},{a["lat"]}]}}}}\n'
            )
            written += 1

    os.replace(tmp_gj, gj_path)
    gj_mb = os.path.getsize(gj_path) / (1024 * 1024)
    log_fn(f'\nWrote {gj_path} ({gj_mb:.2f} MB): {written:,} T4 Admiralty wrecks.')

    if not shutil.which('tippecanoe'):
        raise RuntimeError(
            "Could not find 'tippecanoe' on PATH. GeoJSONL was written, "
            "but shipwrecks_t4.pmtiles could not be built."
        )

    cmd = [
        'tippecanoe', '-f', '-o', pm_path,
        f'-Z{T4_MIN_ZOOM}', f'-z{T4_MAX_ZOOM}',
        '-P',
        '-l', T4_SOURCE_LAYER,
        '-b', '2',
        '-r1',
        '--no-feature-limit',
        '--no-tile-size-limit',
        gj_path,
    ]
    log_fn('Running: ' + ' '.join(cmd))
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )
    for line in proc.stdout:
        ln = line.rstrip()
        if ln:
            log_fn('  ' + ln)
    ret = proc.wait()
    if ret != 0:
        raise RuntimeError(f'tippecanoe failed for {T4_PMTILES_NAME} (exit code {ret}).')

    pm_mb = os.path.getsize(pm_path) / (1024 * 1024)
    log_fn(f'Built {pm_path}: {pm_mb:.2f} MB (z{T4_MIN_ZOOM}-z{T4_MAX_ZOOM}, zero-drop).')
    if pm_mb > GITHUB_LIMIT_MB:
        log_fn(f'WARNING: {pm_mb:.2f} MB exceeds GitHub {GITHUB_LIMIT_MB:.0f} MB limit!')
    else:
        log_fn(f'OK: Under GitHub {GITHUB_LIMIT_MB:.0f} MB limit ({GITHUB_LIMIT_MB - pm_mb:.1f} MB headroom).')

    return {'written': written, 'gj_mb': gj_mb, 'pm_mb': pm_mb, 'pm_path': pm_path}


# ---------------------------------------------------------------------------
# Cache Overrides, Compact JS Payload I/O & Stats
# ---------------------------------------------------------------------------

def apply_cache_overrides(wrecks, cache):
    for wid, w in wrecks.items():
        ov = cache.get(wid)
        if not isinstance(ov, dict):
            continue
        if ov.get('manual'):
            for k in ('name', 'country', 'type', 'cause', 'year', 'depth_m', 'deaths'):
                if k in ov and ov[k] is not None and (k != 'name' or ov[k]):
                    w[k] = ov[k]
            if ov.get('lat') is not None:
                w['lat'] = round(float(ov['lat']), 4)
            if ov.get('lon') is not None:
                w['lon'] = round(float(ov['lon']), 4)
            if 'wiki_slug' in ov:
                w['wiki_slug'] = normalize_wiki_slug(ov['wiki_slug'])
            w['cat'] = classify_shipwreck(w['name'], w.get('type', ''), w.get('year'))
            w['manual'] = True
        if ov.get('excluded'):
            w['excluded'] = True


def _intern_str(val, table, idx_map):
    s = (val or '').strip()
    if not s:
        return -1
    if s not in idx_map:
        idx_map[s] = len(table)
        table.append(s)
    return idx_map[s]


def build_export_payload(wrecks):
    """
    Compact string-table encoded payload for T1-T3 shipwrecks_data.js:
      [lon, lat, name, cat_idx, country_idx, type_idx, cause_idx, year, depth_m, deaths, sitelinks, wiki_slug, tier]
    """
    countries, c_map = [], {}
    types, t_map = [], {}
    causes, ca_map = [], {}

    candidates = []
    for w in wrecks.values():
        if w.get('excluded'):
            continue
        w['tier'] = compute_wreck_tier(w)
        w['cat'] = classify_shipwreck(w['name'], w.get('type', ''), w.get('year'))
        candidates.append((w['tier'], w))

    candidates.sort(
        key=lambda item: (
            item[0],
            -int(item[1].get('sitelinks') or 0),
            -(float(item[1].get('deaths') or 0)),
            item[1]['name'],
        )
    )

    out_map = {}
    for tier, w in candidates:
        out_map[w['id']] = [
            round(float(w['lon']), 4),
            round(float(w['lat']), 4),
            w['name'],
            int(w['cat']),
            _intern_str(w.get('country', ''), countries, c_map),
            _intern_str(w.get('type', ''), types, t_map),
            _intern_str(w.get('cause', ''), causes, ca_map),
            w.get('year', None),
            w.get('depth_m', None),
            w.get('deaths', None),
            int(w.get('sitelinks') or 0),
            w.get('wiki_slug', ''),
            tier,
        ]

    return {
        'generatedAt': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d %H:%M UTC'),
        'source': 'Wikidata (Q852190) + UKHO Admiralty wrecks.txt',
        'categories': CATEGORIES,
        'countries': countries,
        'types': types,
        'causes': causes,
        'fields': [
            'lon', 'lat', 'name', 'cat', 'country_i', 'type_i', 'cause_i',
            'year', 'depth_m', 'deaths', 'sitelinks', 'wiki_slug', 'tier',
        ],
        'tierRules': {
            '1': 'z1-z3: sitelinks>=25 OR deaths>=500',
            '2': 'z4-z5: sitelinks>=10 OR deaths>=50',
            '3': 'z6+: all remaining curated shipwrecks',
            '4': f'z{T4_MIN_ZOOM}+: unmatched Admiralty wrecks in {T4_PMTILES_NAME}',
        },
        'wrecks': out_map,
    }


def write_wrecks_js(payload, log_fn=None):
    if log_fn:
        log_fn(f'Writing {OUT_FILE} ...')
    tmp_path = OUT_FILE + '.tmp'
    with open(tmp_path, 'w', encoding='utf-8') as f:
        f.write('window.SHIPWRECKS_DATA = ')
        json.dump(payload, f, separators=(',', ':'), ensure_ascii=False)
        f.write(';\n')
    os.replace(tmp_path, OUT_FILE)
    return os.path.getsize(OUT_FILE) / 1024.0


def load_existing_wrecks_js():
    if not os.path.isfile(OUT_FILE):
        return None, {}
    try:
        with open(OUT_FILE, 'r', encoding='utf-8') as f:
            raw = f.read().strip()
        prefix = 'window.SHIPWRECKS_DATA ='
        if raw.startswith(prefix):
            raw = raw[len(prefix):].strip()
        if raw.endswith(';'):
            raw = raw[:-1].strip()
        payload = json.loads(raw)
        if not isinstance(payload, dict) or 'wrecks' not in payload:
            return None, {}

        fields = payload.get('fields', [])
        idx = {name: i for i, name in enumerate(fields)}
        countries = payload.get('countries', [])
        types = payload.get('types', [])
        causes = payload.get('causes', [])

        def _lookup(arr, i):
            if i is None or not isinstance(i, int) or i < 0 or i >= len(arr):
                return ''
            return arr[i]

        wrecks = {}
        for wid, row in payload.get('wrecks', {}).items():
            if not isinstance(row, list) or len(row) < 4:
                continue

            def get_f(name, default=None):
                i = idx.get(name)
                return row[i] if (i is not None and i < len(row)) else default

            country = _lookup(countries, get_f('country_i')) if 'country_i' in idx else str(get_f('country', '') or '')
            vtype = _lookup(types, get_f('type_i')) if 'type_i' in idx else str(get_f('type', '') or '')
            cause = _lookup(causes, get_f('cause_i')) if 'cause_i' in idx else str(get_f('cause', '') or '')
            name = str(get_f('name', wid))
            year = get_f('year', None)
            cat = get_f('cat', None)
            if cat is None or not isinstance(cat, int):
                cat = classify_shipwreck(name, vtype, year)

            rec = {
                'id': str(wid),
                'lon': float(get_f('lon', 0.0)),
                'lat': float(get_f('lat', 0.0)),
                'name': name,
                'country': country,
                'type': vtype,
                'cause': cause,
                'year': year,
                'depth_m': get_f('depth_m', None),
                'deaths': get_f('deaths', None),
                'sitelinks': int(get_f('sitelinks', 0) or 0),
                'wiki_slug': normalize_wiki_slug(get_f('wiki_slug', '')),
                'admiralty_id': get_f('admiralty_id', None),
                'cat': cat,
                'manual': False,
                'excluded': False,
            }
            rec['tier'] = compute_wreck_tier(rec)
            wrecks[rec['id']] = rec
        return payload, wrecks
    except Exception:
        return None, {}


def compute_stats(wrecks, cache):
    total = excluded = manual = with_wiki = with_year = with_depth = with_deaths = with_adm = 0
    tier_counts = {1: 0, 2: 0, 3: 0}
    cat_counts = [0] * len(CATEGORIES)

    for wid, w in wrecks.items():
        ov = cache.get(wid, {})
        if w.get('excluded') or ov.get('excluded'):
            excluded += 1
            continue
        total += 1
        if w.get('manual') or ov.get('manual'):
            manual += 1
        if w.get('wiki_slug'):
            with_wiki += 1
        if w.get('year') is not None:
            with_year += 1
        if w.get('depth_m') is not None:
            with_depth += 1
        if w.get('deaths') is not None:
            with_deaths += 1
        if w.get('admiralty_id'):
            with_adm += 1
        t = compute_wreck_tier(w)
        tier_counts[t] = tier_counts.get(t, 0) + 1
        c = int(w.get('cat', 5))
        if 0 <= c < len(cat_counts):
            cat_counts[c] += 1

    return {
        'total': total,
        'excluded': excluded,
        'manual': manual,
        'with_wiki': with_wiki,
        'with_year': with_year,
        'with_depth': with_depth,
        'with_deaths': with_deaths,
        'with_adm': with_adm,
        'tier_counts': tier_counts,
        'cat_counts': cat_counts,
    }


def build_shipwrecks_data(cfg, log_fn=print):
    build_t4 = bool(cfg.get('build_t4_pmtiles', True))
    if build_t4 and not shutil.which('tippecanoe'):
        raise RuntimeError(
            "Could not find 'tippecanoe' on PATH. Install tippecanoe or uncheck 'Build shipwrecks_t4.pmtiles'."
        )

    wrecks = fetch_shipwrecks_from_wikidata(
        min_sitelinks=int(cfg.get('min_sitelinks', 1)),
        require_wiki=bool(cfg.get('require_wiki', True)),
        check_related=bool(cfg.get('check_related', True)),
        limit=int(cfg.get('limit', 15000)),
        log_fn=log_fn,
    )

    t4_rows = []
    adm_path = cfg.get('admiralty_path', '').strip()
    if cfg.get('merge_admiralty', True) and adm_path:
        adm_rows = load_admiralty_wrecks_txt(
            adm_path,
            named_only=bool(cfg.get('adm_named_only', True)),
            skip_obstructions=bool(cfg.get('adm_skip_obstructions', True)),
            skip_dead=bool(cfg.get('adm_skip_dead', False)),
            log_fn=log_fn,
        )
        t4_rows = merge_admiralty_into_wikidata(wrecks, adm_rows, log_fn=log_fn)

    cache = load_wiki_cache()
    apply_cache_overrides(wrecks, cache)

    payload = build_export_payload(wrecks)
    size_kb = write_wrecks_js(payload, log_fn=log_fn)
    stats = compute_stats(wrecks, cache)
    tc = stats['tier_counts']

    log_fn(f'Saved {OUT_FILE} ({size_kb:,.1f} KB)')
    log_fn(
        f'Exported T1-T3: {stats["total"]:,} wrecks | T1={tc[1]:,}, T2={tc[2]:,}, T3={tc[3]:,} | '
        f'Wiki: {stats["with_wiki"]:,} | ADM-enriched: {stats["with_adm"]:,} | '
        f'Year: {stats["with_year"]:,} | Depth: {stats["with_depth"]:,} | Deaths: {stats["with_deaths"]:,}'
    )

    t4_info = None
    if build_t4 and t4_rows:
        out_dir = cfg.get('t4_out_dir', DEFAULT_T4_OUT_DIR).strip() or DEFAULT_T4_OUT_DIR
        t4_info = export_t4_pmtiles(t4_rows, out_dir, log_fn=log_fn)

    return {
        'payload': payload,
        'wrecks': wrecks,
        'cache': cache,
        'size_kb': size_kb,
        'stats': stats,
        't4_info': t4_info,
    }


# ---------------------------------------------------------------------------
# Modal Dialog: Manual Shipwreck Override Editor
# ---------------------------------------------------------------------------

class WreckOverrideDialog(tk.Toplevel):
    def __init__(self, parent, wreck, cache_entry):
        super().__init__(parent)
        self.title(f'Edit Shipwreck — {wreck["id"]}')
        self.resizable(False, False)
        self.transient(parent)
        self.grab_set()

        self.wreck = wreck
        self.result = None
        ov = cache_entry if isinstance(cache_entry, dict) else {}

        body = ttk.Frame(self, padding=14)
        body.pack(fill='both', expand=True)

        tier = compute_wreck_tier(wreck)
        cat_name = CATEGORIES[int(wreck.get('cat', 5))]
        ttk.Label(
            body,
            text=f'{wreck["id"]} — {wreck["name"]}  (Tier {tier} · {cat_name})',
            font=('TkDefaultFont', 11, 'bold'),
        ).pack(anchor='w', pady=(0, 8))

        grid = ttk.Frame(body)
        grid.pack(fill='x', pady=(0, 8))

        ttk.Label(grid, text='Name:').grid(row=0, column=0, sticky='w', pady=3)
        self.name_var = tk.StringVar(value=ov.get('name', wreck['name']))
        ttk.Entry(grid, textvariable=self.name_var, width=52).grid(row=0, column=1, columnspan=3, sticky='ew', padx=(6, 0), pady=3)

        ttk.Label(grid, text='Country / Flag:').grid(row=1, column=0, sticky='w', pady=3)
        self.country_var = tk.StringVar(value=ov.get('country', wreck.get('country', '')))
        ttk.Entry(grid, textvariable=self.country_var, width=22).grid(row=1, column=1, sticky='ew', padx=(6, 10), pady=3)

        ttk.Label(grid, text='Type:').grid(row=1, column=2, sticky='w', pady=3)
        self.type_var = tk.StringVar(value=ov.get('type', wreck.get('type', '')))
        ttk.Entry(grid, textvariable=self.type_var, width=20).grid(row=1, column=3, sticky='ew', padx=(6, 0), pady=3)

        ttk.Label(grid, text='Cause:').grid(row=2, column=0, sticky='w', pady=3)
        self.cause_var = tk.StringVar(value=ov.get('cause', wreck.get('cause', '')))
        ttk.Entry(grid, textvariable=self.cause_var, width=22).grid(row=2, column=1, sticky='ew', padx=(6, 10), pady=3)

        ttk.Label(grid, text='Year:').grid(row=2, column=2, sticky='w', pady=3)
        cur_y = ov.get('year', wreck.get('year'))
        self.year_var = tk.StringVar(value='' if cur_y is None else str(cur_y))
        ttk.Entry(grid, textvariable=self.year_var, width=10).grid(row=2, column=3, sticky='ew', padx=(6, 0), pady=3)

        ttk.Label(grid, text='Depth (m):').grid(row=3, column=0, sticky='w', pady=3)
        cur_d = ov.get('depth_m', wreck.get('depth_m'))
        self.depth_var = tk.StringVar(value='' if cur_d is None else str(cur_d))
        ttk.Entry(grid, textvariable=self.depth_var, width=14).grid(row=3, column=1, sticky='ew', padx=(6, 10), pady=3)

        ttk.Label(grid, text='Deaths:').grid(row=3, column=2, sticky='w', pady=3)
        cur_dt = ov.get('deaths', wreck.get('deaths'))
        self.deaths_var = tk.StringVar(value='' if cur_dt is None else str(cur_dt))
        ttk.Entry(grid, textvariable=self.deaths_var, width=10).grid(row=3, column=3, sticky='ew', padx=(6, 0), pady=3)

        ttk.Label(grid, text='Lat / Lon:').grid(row=4, column=0, sticky='w', pady=3)
        ll_f = ttk.Frame(grid)
        ll_f.grid(row=4, column=1, sticky='ew', padx=(6, 10), pady=3)
        self.lat_var = tk.StringVar(value=str(ov.get('lat', wreck['lat'])))
        self.lon_var = tk.StringVar(value=str(ov.get('lon', wreck['lon'])))
        ttk.Entry(ll_f, textvariable=self.lat_var, width=10).pack(side='left', expand=True, fill='x')
        ttk.Entry(ll_f, textvariable=self.lon_var, width=10).pack(side='left', expand=True, fill='x', padx=(4, 0))

        grid.columnconfigure(1, weight=1)
        grid.columnconfigure(3, weight=1)

        ttk.Label(body, text='Wikipedia Slug (en bare, or es:/pt:/fr: prefix) or Full URL:', font=('TkDefaultFont', 9, 'bold')).pack(anchor='w', pady=(4, 0))
        self.slug_var = tk.StringVar(value=ov.get('wiki_slug', wreck.get('wiki_slug', '')))
        self.slug_entry = ttk.Entry(body, textvariable=self.slug_var, width=64)
        self.slug_entry.pack(fill='x', pady=(4, 2))
        self.slug_entry.focus_set()

        self.preview_lbl = ttk.Label(body, text='', foreground='#0284c7')
        self.preview_lbl.pack(anchor='w', pady=(0, 8))
        self.slug_var.trace_add('write', lambda *_: self._update_preview())
        self._update_preview()

        self.manual_var = tk.BooleanVar(value=True)
        ttk.Checkbutton(body, text='Lock as manual override (protect from rebuilds)', variable=self.manual_var).pack(anchor='w')

        self.excluded_var = tk.BooleanVar(value=bool(ov.get('excluded', wreck.get('excluded', False))))
        ttk.Checkbutton(body, text='Exclude from exported shipwrecks_data.js', variable=self.excluded_var).pack(anchor='w', pady=(2, 10))

        helper_row = ttk.Frame(body)
        helper_row.pack(fill='x', pady=(0, 10))
        ttk.Button(helper_row, text='Open Wiki', command=self._open_in_browser).pack(side='left')
        ttk.Button(helper_row, text='Search Wikipedia', command=self._search_wiki).pack(side='left', padx=(6, 0))
        ttk.Button(helper_row, text='Unlock / Reset', command=self._reset_auto).pack(side='right')

        ttk.Separator(body, orient='horizontal').pack(fill='x', pady=(0, 10))
        btn_row = ttk.Frame(body)
        btn_row.pack(fill='x')
        ttk.Button(btn_row, text='Cancel', command=self.destroy).pack(side='right')
        ttk.Button(btn_row, text='Save Override', command=self._save).pack(side='right', padx=(0, 8))

        self.bind('<Return>', lambda _e: self._save())
        self.bind('<Escape>', lambda _e: self.destroy())
        self.update_idletasks()
        px = parent.winfo_rootx() + (parent.winfo_width() - self.winfo_width()) // 2
        py = parent.winfo_rooty() + (parent.winfo_height() - self.winfo_height()) // 2
        self.geometry(f'+{max(20, px)}+{max(20, py)}')

    def _update_preview(self):
        raw = self.slug_var.get().strip()
        if not raw:
            self.preview_lbl.configure(text='Normalized slug: (empty)', foreground='#64748b')
            return
        slug = normalize_wiki_slug(raw)
        if slug:
            self.preview_lbl.configure(text=f'Normalized: {slug}', foreground='#0284c7')
        else:
            self.preview_lbl.configure(text='Invalid URL (only en/es/pt/fr Wikipedia URLs or slugs)', foreground='#b91c1c')

    def _open_in_browser(self):
        url = wiki_url_from_slug(self.slug_var.get())
        if url:
            webbrowser.open(url)
        else:
            self._search_wiki()

    def _search_wiki(self):
        q = urllib.parse.quote(f'{self.name_var.get().strip()} shipwreck')
        webbrowser.open(f'https://en.wikipedia.org/w/index.php?search={q}')

    def _reset_auto(self):
        self.result = {'action': 'reset'}
        self.destroy()

    def _save(self):
        raw_slug = self.slug_var.get().strip()
        slug = normalize_wiki_slug(raw_slug) if raw_slug else ''
        if raw_slug and not slug:
            messagebox.showwarning('Invalid Wikipedia Link', 'Enter an en/es/pt/fr Wikipedia URL or slug.', parent=self)
            return

        try:
            lat = round(float(self.lat_var.get().strip()), 4)
            lon = round(float(self.lon_var.get().strip()), 4)
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                raise ValueError
        except ValueError:
            messagebox.showwarning('Invalid Coordinates', 'Latitude must be -90..90 and Longitude -180..180.', parent=self)
            return

        y_txt = self.year_var.get().strip()
        year = parse_year(y_txt) if y_txt else None
        depth_m = parse_opt_num(self.depth_var.get().strip(), min_val=0.0, max_val=11000.0)
        deaths = parse_opt_num(self.deaths_var.get().strip(), min_val=0.0, max_val=50000.0)

        self.result = {
            'action': 'save',
            'name': self.name_var.get().strip() or self.wreck['name'],
            'country': self.country_var.get().strip(),
            'type': self.type_var.get().strip(),
            'cause': self.cause_var.get().strip(),
            'year': year,
            'depth_m': depth_m,
            'deaths': deaths,
            'lat': lat,
            'lon': lon,
            'wiki_slug': slug,
            'manual': bool(self.manual_var.get()),
            'excluded': bool(self.excluded_var.get()),
        }
        self.destroy()


# ---------------------------------------------------------------------------
# Main GUI Application
# ---------------------------------------------------------------------------

class ShipwrecksBuilderApp(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title('Global Shipwrecks Builder (T1-T3 JS + T4 PMTiles)')
        self.geometry('1160x850')
        self.minsize(940, 690)

        self.is_running = False
        self.cfg = load_build_config()
        self.wiki_cache = load_wiki_cache()
        self.wrecks = {}
        self.ranked_rows = []
        self.last_size_kb = 0.0
        self.last_t4_info = None

        self._build_ui()
        self.show_setup_view()
        self._load_existing_summary()

    def _build_ui(self):
        self.main = ttk.Frame(self, padding=12)
        self.main.pack(fill='both', expand=True)

        self.setup_container = ttk.Frame(self.main)

        # --- 1. Wikidata Query Settings ---
        src_frame = ttk.LabelFrame(
            self.setup_container,
            text='1. Wikidata SPARQL Query Settings (T1-T3 Curated JS)',
            padding=8,
        )
        src_frame.pack(fill='x', pady=(0, 6))

        opts_row = ttk.Frame(src_frame)
        opts_row.pack(fill='x')

        ttk.Label(opts_row, text='Min sitelinks:').pack(side='left')
        self.min_sitelinks_var = tk.StringVar(value=str(self.cfg.get('min_sitelinks', 1)))
        ttk.Entry(opts_row, textvariable=self.min_sitelinks_var, width=5).pack(side='left', padx=(4, 12))

        ttk.Label(opts_row, text='Max rows (LIMIT):').pack(side='left')
        self.limit_var = tk.StringVar(value=str(self.cfg.get('limit', 15000)))
        ttk.Entry(opts_row, textvariable=self.limit_var, width=7).pack(side='left', padx=(4, 12))

        self.require_wiki_var = tk.BooleanVar(value=bool(self.cfg.get('require_wiki', True)))
        ttk.Checkbutton(opts_row, text='Require Wikipedia link (en/es/pt/fr)', variable=self.require_wiki_var).pack(side='left', padx=(0, 12))

        self.check_related_var = tk.BooleanVar(value=bool(self.cfg.get('check_related', True)))
        ttk.Checkbutton(opts_row, text='Check related items (vessel / sinking event)', variable=self.check_related_var).pack(side='left')

        # --- 2. Admiralty / UKHO wrecks.txt Merge + T4 PMTiles ---
        adm_frame = ttk.LabelFrame(
            self.setup_container,
            text='2. UKHO / Admiralty wrecks.txt Merge & T4 PMTiles (z8-z9, Zero-Drop)',
            padding=8,
        )
        adm_frame.pack(fill='x', pady=(0, 6))

        adm_top = ttk.Frame(adm_frame)
        adm_top.pack(fill='x')
        self.merge_adm_var = tk.BooleanVar(value=bool(self.cfg.get('merge_admiralty', True)))
        ttk.Checkbutton(
            adm_top,
            text='Merge Admiralty wrecks.txt',
            variable=self.merge_adm_var,
            command=self._sync_adm_states,
        ).pack(side='left')

        self.adm_named_var = tk.BooleanVar(value=bool(self.cfg.get('adm_named_only', True)))
        self.adm_named_chk = ttk.Checkbutton(adm_top, text='Named only', variable=self.adm_named_var)
        self.adm_named_chk.pack(side='left', padx=(14, 0))

        self.adm_obst_var = tk.BooleanVar(value=bool(self.cfg.get('adm_skip_obstructions', True)))
        self.adm_obst_chk = ttk.Checkbutton(adm_top, text='Skip pure obstructions', variable=self.adm_obst_var)
        self.adm_obst_chk.pack(side='left', padx=(10, 0))

        self.adm_dead_var = tk.BooleanVar(value=bool(self.cfg.get('adm_skip_dead', False)))
        self.adm_dead_chk = ttk.Checkbutton(adm_top, text='Skip dead/cleared', variable=self.adm_dead_var)
        self.adm_dead_chk.pack(side='left', padx=(10, 0))

        adm_row = ttk.Frame(adm_frame)
        adm_row.pack(fill='x', pady=(6, 0))
        ttk.Label(adm_row, text='wrecks.txt path:', width=18, anchor='w').pack(side='left')
        self.adm_path_var = tk.StringVar(value=self.cfg.get('admiralty_path', ''))
        self.adm_entry = ttk.Entry(adm_row, textvariable=self.adm_path_var)
        self.adm_entry.pack(side='left', fill='x', expand=True, padx=(4, 4))
        self.adm_btn = ttk.Button(adm_row, text='File...', width=7, command=self._pick_adm_file)
        self.adm_btn.pack(side='left')
        self.adm_widgets = [self.adm_named_chk, self.adm_obst_chk, self.adm_dead_chk, self.adm_entry, self.adm_btn]

        t4_row = ttk.Frame(adm_frame)
        t4_row.pack(fill='x', pady=(6, 0))
        self.build_t4_var = tk.BooleanVar(value=bool(self.cfg.get('build_t4_pmtiles', True)))
        ttk.Checkbutton(
            t4_row,
            text=f'Build {T4_PMTILES_NAME} (z{T4_MIN_ZOOM}+)',
            variable=self.build_t4_var,
            command=self._sync_t4_states,
        ).pack(side='left')

        self.t4_out_var = tk.StringVar(value=self.cfg.get('t4_out_dir', DEFAULT_T4_OUT_DIR))
        self.t4_out_entry = ttk.Entry(t4_row, textvariable=self.t4_out_var)
        self.t4_out_entry.pack(side='left', fill='x', expand=True, padx=(8, 4))
        self.t4_dir_btn = ttk.Button(t4_row, text='Folder...', width=8, command=self._pick_t4_folder)
        self.t4_dir_btn.pack(side='left')

        tp_path = shutil.which('tippecanoe')
        self.tp_lbl = ttk.Label(
            adm_frame,
            text=(
                f'tippecanoe: {tp_path}   |   Output: <folder>/{PMTILES_SUBDIR}/{T4_PMTILES_NAME}'
                if tp_path else 'tippecanoe: NOT FOUND on PATH (uncheck Build PMTiles or install tippecanoe)'
            ),
            foreground='#15803d' if tp_path else '#b91c1c',
        )
        self.tp_lbl.pack(anchor='w', pady=(4, 0))

        # --- 4. Bottom Action Row ---
        act_row = ttk.Frame(self.setup_container)
        act_row.pack(side='bottom', fill='x', pady=(6, 0))

        self.run_btn = ttk.Button(act_row, text='Build JS + T4 PMTiles', command=self.start_build)
        self.run_btn.pack(side='left')

        self.reexport_btn = ttk.Button(act_row, text='Re-export JS Only', command=self._reexport_from_cache, state='disabled')
        self.reexport_btn.pack(side='left', padx=(8, 0))

        ttk.Label(
            act_row,
            text=f'JS: {os.path.basename(OUT_FILE)}  •  Cache: {os.path.basename(WIKI_CACHE_FILE)}',
            foreground='#64748b',
        ).pack(side='right')

        # --- 3. Dataset Table & Editor ---
        table_frame = ttk.LabelFrame(
            self.setup_container,
            text='3. T1-T3 Shipwrecks & Override Editor (double-click any row to edit/lock override)',
            padding=8,
        )
        table_frame.pack(fill='both', expand=True)

        self.file_status_lbl = ttk.Label(table_frame, text='Checking for shipwrecks_data.js...', font=('TkDefaultFont', 9, 'bold'))
        self.file_status_lbl.pack(anchor='w')
        self.metrics_lbl = ttk.Label(table_frame, text='', foreground='#334155')
        self.metrics_lbl.pack(anchor='w', pady=(2, 6))

        f_row = ttk.Frame(table_frame)
        f_row.pack(fill='x', pady=(0, 6))
        ttk.Label(f_row, text='Search:').pack(side='left')
        self.search_var = tk.StringVar()
        self.search_var.trace_add('write', lambda *_: self._refresh_table())
        ttk.Entry(f_row, textvariable=self.search_var, width=24).pack(side='left', padx=(4, 10))

        ttk.Label(f_row, text='Filter:').pack(side='left')
        self.filter_mode_var = tk.StringVar(value='All Active')
        filter_vals = (
            'All Active',
            'Tier 1 (z1-z3 Global)',
            'Tier 2 (z4-z5 Regional)',
            'Tier 3 (z6+ Curated)',
            *[f'Cat: {c}' for c in CATEGORIES],
            'Has Death Count',
            'Has Depth (m)',
            'Manual Overrides',
            'Excluded',
        )
        f_combo = ttk.Combobox(f_row, textvariable=self.filter_mode_var, state='readonly', width=22, values=filter_vals)
        f_combo.pack(side='left', padx=(4, 10))
        f_combo.bind('<<ComboboxSelected>>', lambda _e: self._refresh_table())
        self.shown_count_lbl = ttk.Label(f_row, text='', foreground='#64748b')
        self.shown_count_lbl.pack(side='left')

        self.open_wiki_btn = ttk.Button(f_row, text='Open Wiki', command=self._open_selected_wiki, state='disabled')
        self.open_wiki_btn.pack(side='right')
        self.edit_btn = ttk.Button(f_row, text='Edit...', command=self._edit_selected, state='disabled')
        self.edit_btn.pack(side='right', padx=(0, 6))

        t_wrap = ttk.Frame(table_frame)
        t_wrap.pack(fill='both', expand=True)
        cols = ('rank', 'tier', 'cat', 'id', 'name', 'country', 'year', 'deaths', 'depth', 'wiki')
        self.tree = ttk.Treeview(t_wrap, columns=cols, show='headings', height=11)
        headings = [
            ('rank', '#', 42, 'center', False),
            ('tier', 'Tier', 40, 'center', False),
            ('cat', 'Category', 110, 'w', False),
            ('id', 'ID', 86, 'center', False),
            ('name', 'Shipwreck Name', 220, 'w', True),
            ('country', 'Country/Flag', 100, 'w', True),
            ('year', 'Year', 52, 'center', False),
            ('deaths', 'Deaths', 60, 'e', False),
            ('depth', 'Depth (m)', 68, 'e', False),
            ('wiki', 'Wikipedia Slug', 180, 'w', True),
        ]
        for cid, text, width, anchor, stretch in headings:
            self.tree.heading(cid, text=text)
            self.tree.column(cid, width=width, anchor=anchor, stretch=stretch)

        self.tree.tag_configure('tier1', background='#fffbeb')
        self.tree.tag_configure('manual', foreground='#1d4ed8')
        self.tree.tag_configure('excluded', foreground='#cbd5e1')

        sy = ttk.Scrollbar(t_wrap, orient='vertical', command=self.tree.yview)
        sx = ttk.Scrollbar(t_wrap, orient='horizontal', command=self.tree.xview)
        self.tree.configure(yscrollcommand=sy.set, xscrollcommand=sx.set)
        self.tree.grid(row=0, column=0, sticky='nsew')
        sy.grid(row=0, column=1, sticky='ns')
        sx.grid(row=1, column=0, sticky='ew')
        t_wrap.rowconfigure(0, weight=1)
        t_wrap.columnconfigure(0, weight=1)

        self.tree.bind('<Double-1>', lambda _e: self._edit_selected())
        self.tree.bind('<Return>', lambda _e: self._edit_selected())
        self.tree.bind('<<TreeviewSelect>>', lambda _e: self._on_tree_select())

        # --- LOG VIEW ---
        self.log_container = ttk.Frame(self.main)
        log_top = ttk.Frame(self.log_container)
        log_top.pack(fill='x', pady=(0, 8))
        self.log_status_lbl = ttk.Label(log_top, text='Running build...', font=('TkDefaultFont', 10, 'bold'))
        self.log_status_lbl.pack(side='left')
        self.back_btn = ttk.Button(log_top, text='Back to Overview', command=self.show_setup_view, state='disabled')
        self.back_btn.pack(side='right')
        self.progress = ttk.Progressbar(self.log_container, mode='indeterminate')
        self.progress.pack(fill='x', pady=(0, 8))
        log_frame = ttk.LabelFrame(self.log_container, text='Processing Log', padding=6)
        log_frame.pack(fill='both', expand=True)
        self.log_box = scrolledtext.ScrolledText(log_frame, height=20, state='disabled', wrap='word')
        self.log_box.pack(fill='both', expand=True)

        self._sync_adm_states()
        self._sync_t4_states()

    def _sync_adm_states(self):
        st = 'normal' if self.merge_adm_var.get() else 'disabled'
        for w in self.adm_widgets:
            w.configure(state=st)

    def _sync_t4_states(self):
        st = 'normal' if self.build_t4_var.get() else 'disabled'
        self.t4_out_entry.configure(state=st)
        self.t4_dir_btn.configure(state=st)
        self.run_btn.configure(text='Build JS + T4 PMTiles' if self.build_t4_var.get() else 'Build T1-T3 JS Only')

    def _pick_adm_file(self):
        p = filedialog.askopenfilename(
            parent=self,
            title='Select Admiralty wrecks.txt file',
            filetypes=[('Text/TSV files', '*.txt *.tsv'), ('All files', '*.*')],
        )
        if p:
            self.adm_path_var.set(p)

    def _pick_t4_folder(self):
        p = filedialog.askdirectory(parent=self, title='Select output folder for shipwrecks_t4.pmtiles')
        if p:
            self.t4_out_var.set(p)

    def show_setup_view(self):
        self.log_container.pack_forget()
        self.setup_container.pack(fill='both', expand=True)

    def show_log_view(self):
        self.setup_container.pack_forget()
        self.log_container.pack(fill='both', expand=True)

    def clear_log(self):
        self.log_box.configure(state='normal')
        self.log_box.delete('1.0', 'end')
        self.log_box.configure(state='disabled')

    def log(self, message):
        def _append():
            self.log_box.configure(state='normal')
            self.log_box.insert('end', message + '\n')
            self.log_box.see('end')
            self.log_box.configure(state='disabled')
        self.after(0, _append)

    def _collect_cfg(self):
        try:
            min_sl = max(0, int(self.min_sitelinks_var.get().strip()))
        except ValueError:
            min_sl = 1
        try:
            lim = max(100, int(self.limit_var.get().strip()))
        except ValueError:
            lim = 15000
        cfg = {
            'min_sitelinks': min_sl,
            'require_wiki': bool(self.require_wiki_var.get()),
            'check_related': bool(self.check_related_var.get()),
            'limit': lim,
            'admiralty_path': self.adm_path_var.get().strip(),
            'merge_admiralty': bool(self.merge_adm_var.get()),
            'adm_named_only': bool(self.adm_named_var.get()),
            'adm_skip_obstructions': bool(self.adm_obst_var.get()),
            'adm_skip_dead': bool(self.adm_dead_var.get()),
            'build_t4_pmtiles': bool(self.build_t4_var.get()),
            't4_out_dir': self.t4_out_var.get().strip() or DEFAULT_T4_OUT_DIR,
        }
        self.cfg = cfg
        save_build_config(cfg)
        return cfg

    def _load_existing_summary(self):
        payload, wrecks = load_existing_wrecks_js()
        self.wiki_cache = load_wiki_cache()
        if payload and wrecks:
            self.wrecks = wrecks
            apply_cache_overrides(self.wrecks, self.wiki_cache)
            self.last_size_kb = os.path.getsize(OUT_FILE) / 1024.0
            self._rebuild_ranked_index()
            self._update_metrics_labels(from_existing=True)
            self._refresh_table()
            self.reexport_btn.configure(state='normal')
        else:
            self.file_status_lbl.configure(
                text='Status: shipwrecks_data.js has not been built yet.',
                foreground='#b45309',
            )
            self.metrics_lbl.configure(text='Select wrecks.txt (optional) and click "Build JS + T4 PMTiles".')

    def _rebuild_ranked_index(self):
        for w in self.wrecks.values():
            w['tier'] = compute_wreck_tier(w)
        ordered = sorted(
            self.wrecks.values(),
            key=lambda w: (
                1 if w.get('excluded') else 0,
                w['tier'],
                -int(w.get('sitelinks') or 0),
                -(float(w.get('deaths') or 0)),
                w['name'],
            ),
        )
        self.ranked_rows = [(idx, w) for idx, w in enumerate(ordered, start=1)]

    def _update_metrics_labels(self, from_existing=False):
        st = compute_stats(self.wrecks, self.wiki_cache)
        tc = st['tier_counts']
        tag = 'Loaded existing' if from_existing else 'Build complete'
        t4_suffix = ''
        if self.last_t4_info:
            t4_suffix = f'   •   T4 PMTiles: {self.last_t4_info["written"]:,} ({self.last_t4_info["pm_mb"]:.2f} MB)'
        self.file_status_lbl.configure(
            text=f'{tag}: {os.path.basename(OUT_FILE)} ({self.last_size_kb:,.1f} KB){t4_suffix}   •   Overrides: {len(self.wiki_cache):,}',
            foreground='#15803d',
        )
        self.metrics_lbl.configure(
            text=(
                f'T1-T3: {st["total"]:,} (T1: {tc[1]:,} | T2: {tc[2]:,} | T3: {tc[3]:,})   •   '
                f'Wiki: {st["with_wiki"]:,} | ADM: {st["with_adm"]:,} | '
                f'Year: {st["with_year"]:,} | Depth: {st["with_depth"]:,} | Deaths: {st["with_deaths"]:,}'
            )
        )

    def _refresh_table(self, keep_id=None):
        query = self.search_var.get().strip().lower()
        mode = self.filter_mode_var.get()
        for item in self.tree.get_children():
            self.tree.delete(item)

        shown = 0
        for rank, w in self.ranked_rows:
            wid = w['id']
            is_excl = bool(w.get('excluded'))
            is_manual = bool(w.get('manual') or self.wiki_cache.get(wid, {}).get('manual'))
            tier = w.get('tier') or compute_wreck_tier(w)
            cat_idx = int(w.get('cat', 5))
            cat_name = CATEGORIES[cat_idx] if 0 <= cat_idx < len(CATEGORIES) else CATEGORIES[5]

            if mode == 'Excluded':
                if not is_excl:
                    continue
            else:
                if is_excl:
                    continue
                if mode == 'Tier 1 (z1-z3 Global)' and tier != 1:
                    continue
                if mode == 'Tier 2 (z4-z5 Regional)' and tier != 2:
                    continue
                if mode == 'Tier 3 (z6+ Curated)' and tier != 3:
                    continue
                if mode.startswith('Cat: ') and cat_name != mode[5:]:
                    continue
                if mode == 'Has Death Count' and w.get('deaths') is None:
                    continue
                if mode == 'Has Depth (m)' and w.get('depth_m') is None:
                    continue
                if mode == 'Manual Overrides' and not is_manual:
                    continue

            if query:
                hay = f'{wid} {w["name"]} {cat_name} {w.get("country", "")} {w.get("type", "")} {w.get("cause", "")} {w.get("wiki_slug", "")}'.lower()
                if query not in hay:
                    continue

            tags = []
            if is_excl:
                tags.append('excluded')
            else:
                if tier == 1:
                    tags.append('tier1')
                if is_manual:
                    tags.append('manual')

            self.tree.insert(
                '', 'end', iid=wid,
                values=(
                    rank, f'T{tier}', cat_name, wid, w['name'], w.get('country', ''),
                    '' if w.get('year') is None else str(w['year']),
                    '' if w.get('deaths') is None else f'{w["deaths"]:,}',
                    '' if w.get('depth_m') is None else f'{w["depth_m"]:,}',
                    w.get('wiki_slug', ''),
                ),
                tags=tuple(tags),
            )
            shown += 1

        self.shown_count_lbl.configure(text=f'Showing {shown:,} of {len(self.ranked_rows):,}')
        if keep_id and self.tree.exists(keep_id):
            self.tree.selection_set(keep_id)
            self.tree.see(keep_id)
        self._on_tree_select()

    def _on_tree_select(self):
        sel = self.tree.selection()
        if not sel or sel[0] not in self.wrecks:
            self.edit_btn.configure(state='disabled')
            self.open_wiki_btn.configure(state='disabled')
            return
        w = self.wrecks[sel[0]]
        self.edit_btn.configure(state='normal')
        self.open_wiki_btn.configure(state='normal' if w.get('wiki_slug') else 'disabled')

    def _open_selected_wiki(self):
        sel = self.tree.selection()
        if not sel:
            return
        w = self.wrecks.get(sel[0])
        if w and w.get('wiki_slug'):
            webbrowser.open(wiki_url_from_slug(w['wiki_slug']))

    def _edit_selected(self):
        sel = self.tree.selection()
        if not sel:
            return
        wid = sel[0]
        w = self.wrecks.get(wid)
        if not w:
            return
        dlg = WreckOverrideDialog(self, w, self.wiki_cache.get(wid))
        self.wait_window(dlg)
        if not dlg.result:
            return
        if dlg.result['action'] == 'reset':
            self.wiki_cache.pop(wid, None)
            w['manual'] = False
            w['excluded'] = False
        else:
            r = dlg.result
            self.wiki_cache[wid] = {k: v for k, v in r.items() if k != 'action'}
            apply_cache_overrides({wid: w}, self.wiki_cache)
            w['excluded'] = r['excluded']
            w['manual'] = r['manual']

        save_wiki_cache(self.wiki_cache)
        payload = build_export_payload(self.wrecks)
        self.last_size_kb = write_wrecks_js(payload)
        self._rebuild_ranked_index()
        self._update_metrics_labels(from_existing=False)
        self._refresh_table(keep_id=wid)

    def _reexport_from_cache(self):
        if not self.wrecks:
            return
        self.wiki_cache = load_wiki_cache()
        apply_cache_overrides(self.wrecks, self.wiki_cache)
        payload = build_export_payload(self.wrecks)
        self.last_size_kb = write_wrecks_js(payload)
        self._rebuild_ranked_index()
        self._update_metrics_labels(from_existing=False)
        self._refresh_table()
        messagebox.showinfo('Export Complete', f'Re-exported {os.path.basename(OUT_FILE)} ({self.last_size_kb:,.1f} KB).', parent=self)

    def start_build(self):
        if self.is_running:
            return
        cfg = self._collect_cfg()
        if cfg['merge_admiralty'] and cfg['admiralty_path'] and not os.path.isfile(cfg['admiralty_path']):
            messagebox.showwarning('Missing wrecks.txt', f'File not found:\n{cfg["admiralty_path"]}', parent=self)
            return
        if cfg['build_t4_pmtiles'] and not shutil.which('tippecanoe'):
            messagebox.showerror(
                'tippecanoe Not Found',
                "Could not find 'tippecanoe' on PATH.\nInstall tippecanoe or uncheck 'Build shipwrecks_t4.pmtiles'.",
                parent=self,
            )
            return
        self.is_running = True
        self.run_btn.configure(state='disabled')
        self.reexport_btn.configure(state='disabled')
        self.back_btn.configure(state='disabled')
        self.log_status_lbl.configure(text='Building shipwrecks_data.js + shipwrecks_t4.pmtiles...')
        self.clear_log()
        self.show_log_view()
        self.progress.start(12)
        threading.Thread(target=self._run_worker, args=(cfg,), daemon=True).start()

    def _run_worker(self, cfg):
        try:
            summary = build_shipwrecks_data(cfg, log_fn=self.log)
            self.after(0, lambda: self._on_build_success(summary))
        except Exception as exc:
            err = str(exc)
            self.log(f'ERROR: {err}')
            self.after(0, lambda: self._on_build_error(err))

    def _on_build_success(self, summary):
        self.is_running = False
        self.progress.stop()
        self.run_btn.configure(state='normal')
        self.reexport_btn.configure(state='normal')
        self.back_btn.configure(state='normal')
        self.log_status_lbl.configure(text='Build complete.')

        self.wrecks = summary['wrecks']
        self.wiki_cache = summary['cache']
        self.last_size_kb = summary['size_kb']
        self.last_t4_info = summary.get('t4_info')
        self._rebuild_ranked_index()
        self._update_metrics_labels(from_existing=False)
        self._refresh_table()

        st = summary['stats']
        tc = st['tier_counts']
        t4 = self.last_t4_info
        t4_line = (
            f'\nT4 PMTiles (z{T4_MIN_ZOOM}+): {t4["written"]:,} wrecks\n'
            f'  {t4["pm_path"]} ({t4["pm_mb"]:.2f} MB)'
            if t4 else ''
        )
        messagebox.showinfo(
            'Build Complete',
            (
                f'Saved {os.path.basename(OUT_FILE)} ({self.last_size_kb:,.1f} KB)\n\n'
                f'T1-T3 active: {st["total"]:,}\n'
                f'Tiers: T1={tc[1]:,}, T2={tc[2]:,}, T3={tc[3]:,}\n'
                f'Wiki: {st["with_wiki"]:,}  |  ADM-enriched: {st["with_adm"]:,}\n'
                f'Year: {st["with_year"]:,}  |  Depth: {st["with_depth"]:,}  |  Deaths: {st["with_deaths"]:,}'
                f'{t4_line}'
            ),
            parent=self,
        )
        self.show_setup_view()

    def _on_build_error(self, err_msg):
        self.is_running = False
        self.progress.stop()
        self.run_btn.configure(state='normal')
        if self.wrecks:
            self.reexport_btn.configure(state='normal')
        self.back_btn.configure(state='normal')
        self.log_status_lbl.configure(text='Build failed — review log below.')
        messagebox.showerror('Build Failed', err_msg, parent=self)


def main():
    app = ShipwrecksBuilderApp()
    app.mainloop()


if __name__ == '__main__':
    main()