#!/usr/bin/env python3
"""
Mini Cost Discount Master Auto-Sync Script
Scans /workspace/costco/check_YYYY-MM-DD/ (Flipp, CostClubWeekly, CocoWest) + existing discounts.json,
cleans & normalizes item_code, brand, name, name_zh, regularPrice, salePrice, discountAmount,
saleFrom, saleTo, source, status; deduplicates by (item_code, saleFrom, saleTo);
archives >30-day expired entries; writes docs/discounts.json (idempotent);
and optionally syncs active/recent discounts to Firebase Firestore discounts_master.
"""

import argparse
import datetime as dt
import hashlib
import html as html_lib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_COSTCO_DIR = Path("/workspace/costco")
DEFAULT_DISCOUNTS_JSON = REPO_ROOT / "docs" / "discounts.json"
DEFAULT_ARCHIVE_JSON = REPO_ROOT / "data" / "discounts_archive.json"
DEFAULT_CATALOG_JS = REPO_ROOT / "docs" / "costco-catalog.js"
DEFAULT_FIREBASE_PROJECT = "costco-price-app-amy"
DEFAULT_FIREBASE_CFG = Path.home() / ".config" / "configstore" / "firebase-tools.json"

SOURCE_PRIORITY = {
    "flyer": 4,
    "ccw": 3,
    "cocowest": 2,
    "receipt": 1,
}

KNOWN_BRANDS = [
    "Kirkland Signature", "Weatherproof Vintage", "Head & Shoulders", "Arm & Hammer",
    "La Roche-Posay", "General Mills", "Pepperidge Farm", "Nature Valley", "Earth's Own",
    "San Pellegrino", "Ocean Spray", "Kicking Horse", "Salt Spring", "Van Houtte",
    "Tim Hortons", "Lee Kum Kee", "Lao Gan Ma", "Huy Fong", "Frank's RedHot",
    "Ben's Original", "Bob's Red Mill", "Robin Hood", "Five Roses", "Filippo Berio",
    "Chosen Foods", "Terra Delyssa", "Maple Leaf", "Hampton House", "Erie Meats",
    "High Liner", "Clover Leaf", "Rio Mare", "Webber Naturals", "Optimum Nutrition",
    "Premier Protein", "Renew Life", "Philips Sonicare", "American Tourister",
    "Western Digital", "Black+Decker", "Miracle-Gro", "Char-Broil", "Mrs. Meyer's",
    "Herbal Essences", "Live Clean", "Marc Anthony", "Kristin Ess", "Irish Spring",
    "Old Spice", "Burt's Bees", "Good Start", "Love Child", "GoGo squeeZ",
    "Baby Gourmet", "Blue Buffalo", "Royal Canin", "Tidy Cats", "Fresh Step",
    "Nature's Domain", "Armor All", "Turtle Wax", "Calvin Klein", "Tommy Hilfiger",
    "Eddie Bauer", "32 Degrees", "Island Farms", "Black Diamond", "Cracker Barrel",
    "Tre Stelle", "Gay Lea", "Ferrero Rocher", "Frito-Lay", "Liquid I.V.",
    "Pure Life", "Instant Pot", "Mr. Clean", "De'Longhi", "Accu-Chek",
    "OneTouch", "MusclePharm", "Band-Aid", "Pepto-Bismol", "Cold-FX",
    "Huggies", "Pampers", "Rascals", "Carnation", "Organika", "O'Keeffe's",
    "Schick", "Gillette", "Oral-B", "Cetaphil", "CeraVe", "Neutrogena",
    "Aveeno", "Dove", "Pantene", "Olay", "Metamucil", "Jamieson", "Centrum",
    "Advil", "Tylenol", "Reactine", "Claritin", "Aerius", "Benadryl", "Zyrtec",
    "Mondetta", "Jachs", "Columbia", "Adidas", "Puma", "Skechers", "Bench",
    "Champion", "Carhartt", "Nautica", "Spyder", "Kodiak", "Maisto", "Lego",
    "Insta360", "Vitamix", "Sonos", "Shark", "Ninja", "Dyson", "Roomba",
    "iRobot", "Bissell", "Hoover", "Tineco", "Roborock", "Eufy", "KitchenAid",
    "Cuisinart", "Breville", "Keurig", "Nespresso", "T-fal", "Henckels",
    "Zwilling", "Pyrex", "Corelle", "CorningWare", "Rubbermaid", "OXO",
    "Snapware", "LocknLock", "Sistema", "Thermos", "Contigo", "Yeti",
    "Stanley", "Hydro Flask", "Owala", "BrüMate", "Coleman", "Igloo",
    "Samsonite", "Delsey", "SwissGear", "Targus", "Logitech", "Razer",
    "Corsair", "SanDisk", "Seagate", "Crucial", "TP-Link", "Netgear", "Eero",
    "Google", "Ring", "Arlo", "Blink", "Wyze", "Hisense", "TCL", "Vizio",
    "Roku", "Xbox", "PlayStation", "Nintendo", "Garmin", "Fitbit", "Braun",
    "Norelco", "Wahl", "Conair", "Revlon", "Bioderma", "Vichy", "Eucerin",
    "Lubriderm", "Vaseline", "Nivea", "Native", "Degree", "Secret", "Axe",
    "Softsoap", "Method", "Ivory", "Dial", "L'Oréal", "Garnier", "TRESemmé",
    "Nexxus", "Biolage", "Moroccanoil", "Olaplex", "Monday", "Aussie", "Suave",
    "Enfamil", "Similac", "Gerber", "Pediasure", "Pedialyte", "Kotex",
    "Always", "Tampax", "Depend", "Poise", "Tena", "Trojan", "Durex",
    "Purina", "Pedigree", "Iams", "Hill's", "Cesar", "Greenies", "Dentastix",
    "Temptations", "Friskies", "Fancy Feast", "Whiskas", "Michelin",
    "Bridgestone", "Goodyear", "BFGoodrich", "Firestone", "Pirelli", "Mobil 1",
    "Castrol", "Pennzoil", "Rain-X", "Meguiar's", "DeWalt", "Milwaukee",
    "Makita", "Bosch", "Ryobi", "Craftsman", "Greenworks", "Scotts", "Roundup",
    "Weber", "Traeger", "Napoleon", "Blackstone", "Sealy", "Serta", "Simmons",
    "Beautyrest", "Casper", "Novaform", "Tempur-Pedic", "Sunbeam", "Honeywell",
    "Vornado", "Lasko", "Blueair", "Winix", "Coway", "Levoit", "GermGuardian",
    "Vicks", "Omron", "Freestyle", "Dexcom", "Starbucks", "Nescafé", "Lavazza",
    "Kraft", "Heinz", "Hellmann's", "Kellogg's", "Quaker", "Tide", "Charmin",
    "Bounty", "Cascade", "Downy", "Scotties", "Royale", "Kleenex", "Swiffer",
    "Lysol", "Clorox", "Finish", "Gain", "Persil", "OxiClean", "Dawn",
    "Palmolive", "Febreze", "Glade", "Brita", "Glad", "Ziploc", "Reynolds",
    "Scotch", "Duracell", "Energizer", "Lindt", "Ghirardelli", "Hershey's",
    "Cadbury", "Toblerone", "Godiva", "Doritos", "Lay's", "Ruffles", "Tostitos",
    "Cheetos", "Pringles", "Nabisco", "Oreo", "Ritz", "Christie", "Kind",
    "Clif", "RXBAR", "Fairlife", "Natrel", "Dairyland", "Activia", "Oikos",
    "Liberté", "Chobani", "Balderson", "Babybel", "Boursin", "Philadelphia",
    "Saputo", "Becel", "Lactantia", "Olympic", "Silk", "Tropicana", "Oasis",
    "Perrier", "Coca-Cola", "Pepsi", "Red Bull", "Monster", "Gatorade",
    "Prime", "Nestlé", "Folgers", "McCafé", "Zavida", "Tetley", "Twinings",
    "Bigelow", "Nongshim", "Samyang", "Indomie", "Bibigo", "Ajinomoto",
    "Kikkoman", "Tabasco", "Rao's", "Classico", "Barilla", "Garofalo",
    "De Cecco", "Catelli", "Banza", "Tilda", "Dainty", "Rogers", "Crisco",
    "Mazola", "Bertolli", "Spam", "Schneiders", "Grimm's", "Freybe", "Piller's",
    "Lilydale", "Sunrise", "Janes", "Sensodyne", "Colgate", "Crest", "Listerine",
    "Polident", "Ensure", "Boost", "Vega", "Leanfit", "Progressive", "Align",
    "Culturelle", "Buckley's", "Robax", "Voltaren", "Polysporin", "Tums",
    "Gaviscon", "Imodium", "Samsung", "Apple", "Lenovo", "Bose", "Sony",
    "JBL", "Anker", "LG", "HP", "MSI", "Dell", "Acer", "Asus", "Canon",
    "Nikon", "Epson", "Brother", "3M", "WD", "V8", "EOS", "EGO",
    "SunRype", "Nature's Path", "MadeGood", "Boomchickapop", "Smartfood",
    "PopCorners", "Siete", "Hippeas", "SkinnyPop", "Cretors", "Biscoff",
    "Lotus", "Walkers", "Pocky", "Hi-Chew", "Haribo", "Welch's", "Mott's",
    "Campbell's", "Knorr", "Maggi", "Lipton", "Nestea", "Bubly", "LaCroix",
    "Spindrift", "Celsius", "Alani Nu", "Core Power", "Muscle Milk", "Orgain",
    "Vital Proteins", "Sports Research", "Nature Made", "Nature's Bounty",
    "Nordic Naturals", "Qunol", "Cosamin", "Osteo Bi-Flex", "Schiff",
    "Emergen-C", "Airborne", "Mucinex", "Halls", "Ricola", "Strepsils",
    "Bausch + Lomb", "Systane", "Refresh", "Opti-Free", "Clear Care",
    "BioTrue", "Waterpik", "All-Clad", "Le Creuset", "Staub", "Lodge",
    "GreenPan", "HexClad", "Caraway", "SodaStream", "Oster", "Hamilton Beach",
    "Crock-Pot", "Zojirushi", "Tiger", "Cuckoo", "Cottonelle", "Viva",
    "Pull-Ups", "Goodnites", "Johnson's", "Desitin", "Sudocrem", "Penaten",
    "Mustela", "Philips Avent", "Dr. Brown's", "Chicco", "Graco", "Evenflo",
    "Fisher-Price", "VTech", "Melissa & Doug", "Hot Wheels", "Barbie",
    "Play-Doh", "Nerf", "Hasbro", "Mattel", "Crayola", "Sharpie", "Expo",
    "Paper Mate", "Bic", "Pilot", "Post-it", "Avery", "Dymo", "Fellowes",
    "SentrySafe", "First Alert", "Kidde", "Schlage", "Kwikset", "Yale",
    "Chamberlain", "Moen", "Delta", "Kohler", "Grohe", "Toto", "Brondell",
    "Bio Bidet", "Feit Electric", "Philips Hue", "Kasa", "Tapo", "Govee",
    "Lutron", "APC", "CyberPower", "Panasonic", "Baffin", "Sorel", "Kamik",
    "UGG", "Crocs", "Birkenstock", "New Balance", "Nike", "Under Armour",
    "Reebok", "Asics", "Brooks", "Hoka", "Salomon", "Merrell", "Timberland",
    "Clarks", "Ecco", "Geox", "Vans", "Converse", "Levi's", "Wrangler",
    "Dockers", "Haggar", "Perry Ellis", "Kenneth Cole", "Michael Kors",
    "Coach", "Guess", "DKNY", "Izod", "Van Heusen", "Polo Ralph Lauren",
    "Ralph Lauren", "Lacoste", "Roots", "Lululemon", "Gap", "Old Navy",
    "Banana Republic", "Patagonia", "The North Face", "Helly Hansen",
    "Osprey", "Thule", "Titleist", "Callaway", "TaylorMade", "Wilson",
    "Bauer", "CCM", "Intex", "Bestway", "Speedo", "Pendleton", "Charisma",
    "Hotel Grand", "Berkshire", "Life Comfort", "Endy", "Douglas", "Zinus",
    "Yardistry", "Lifetime", "Keter", "Suncast", "Sterilite", "Simplehuman",
    "Umbra", "Joseph Joseph", "Victorinox", "Wusthof", "Tramontina",
    "Calphalon", "Circulon", "Farberware", "Canada Dry", "Schweppes", "7UP",
    "Dr Pepper", "A&W", "Mountain Dew", "Powerade", "BodyArmor", "Vitaminwater",
    "Smartwater", "Fiji", "Evian", "Eska", "Flow", "Montellier", "Oroweat",
    "Dempster's", "Silver Hills", "Dave's Killer Bread", "ACE Bakery",
    "Pillsbury", "Betty Crocker", "Duncan Hines", "Krusteaz", "Smucker's",
    "Bonne Maman", "Skippy", "Jif", "Nutella", "Post", "Cascadian Farm",
    "Kashi", "Cheerios", "Reese's", "M&M's", "Snickers", "Twix", "KitKat",
    "Smarties", "Maltesers", "Skittles", "Starburst", "Twizzlers", "Maynards",
    "Werther's", "Toffifee", "Merci", "Raffaello", "Kinder", "Ritter Sport",
    "Purdys", "Blue Diamond", "Wonderful", "Planters", "Spitz", "Sun-Maid",
    "Craisins", "Mariani", "Manitoba Harvest", "Aroy-D", "Grace", "Patak's",
    "Tasty Bite", "Pulmuone", "Ottogi", "Paldo", "Maruchan", "Nissin",
    "Sapporo Ichiban", "Kewpie", "S&B", "Glico", "Meiji", "Lotte", "Calbee",
]

_BRAND_MAP: Dict[str, str] = {}
for _b in KNOWN_BRANDS:
    _k = _b.lower()
    if _k not in _BRAND_MAP:
        _BRAND_MAP[_k] = _b

_BRAND_ALIASES = {
    "ks": "Kirkland Signature",
    "kirkland": "Kirkland Signature",
    "coke": "Coca-Cola",
    "tums": "Tums",
    "advil": "Advil",
    "tylenol": "Tylenol",
    "reactine": "Reactine",
    "natures path": "Nature's Path",
    "bobs red mill": "Bob's Red Mill",
    "motts": "Mott's",
    "halls": "Halls",
    "buble": "Bubly",
    "ugg": "UGG",
    "pf": "Pepperidge Farm",
}
KNOWN_BRANDS_SORTED = sorted(_BRAND_MAP.keys(), key=len, reverse=True)
_BRAND_PREFIX_RE = re.compile(r"^(" + "|".join(re.escape(b) for b in KNOWN_BRANDS_SORTED) + r")(?:\b|'s|\s|$|-)")
_BRAND_WORD_RE = re.compile(r"(?:^|\s)(" + "|".join(re.escape(b) for b in KNOWN_BRANDS_SORTED if len(b) >= 4) + r")(?:\b|'s|\s|$|-)")

GENERIC_LEAD_WORDS = {
    "organic", "fresh", "assorted", "men's", "mens", "women's", "womens", "ladies",
    "kids", "youth", "boys", "girls", "adult", "pack", "set", "bundle", "combo",
    "mini", "large", "small", "medium", "extra", "super", "ultra", "premium",
    "classic", "original", "natural", "pure", "real", "whole", "sliced", "diced",
    "frozen", "roasted", "salted", "unsalted", "sweet", "spicy", "hot", "cold",
    "dark", "milk", "white", "black", "red", "blue", "green", "gold", "silver",
    "2-pack", "3-pack", "4-pack", "6-pack", "12-pack", "twin", "double", "triple",
    "single", "multi", "variety", "holiday", "christmas", "winter", "summer",
    "spring", "fall", "indoor", "outdoor", "portable", "wireless", "digital",
    "smart", "electric", "stainless", "steel", "ceramic", "glass", "plastic",
    "wooden", "cotton", "wool", "fleece", "down", "leather", "canvas", "nylon",
    "heavy", "duty", "light", "weight", "high", "low", "pro", "max", "plus",
    "baby", "infant", "toddler", "senior", "family", "value", "club", "mega",
    "giant", "jumbo", "king", "queen", "full", "the", "a", "an", "new",
    "all", "one", "two", "three", "four", "five", "six", "ten", "box", "bag",
    "can", "jar", "bottle", "case", "tray", "tub", "pouch", "bar", "bars",
}

MONTH_MAP = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def clean_code(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    s = re.sub(r"^[#/*\-\s]+", "", s)
    s = re.sub(r"\s+", "", s)
    if re.fullmatch(r"\d+\.0", s):
        s = s[:-2]
    return s if re.fullmatch(r"\d{2,10}", s) else ""


def parse_iso_date(val: Any) -> Optional[str]:
    if not val:
        return None
    s = str(val).strip()
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    try:
        dt.date(y, mo, d)
        return f"{y:04d}-{mo:02d}-{d:02d}"
    except ValueError:
        return None


def validate_date(date_str: Optional[str], as_of: dt.date, audit: Dict[str, Any], ctx: str) -> Optional[str]:
    if not date_str:
        return None
    iso = parse_iso_date(date_str)
    if not iso:
        audit["dirty_dates"].append({"context": ctx, "raw": str(date_str), "action": "dropped_unparseable"})
        return None
    y = int(iso[:4])
    if y > as_of.year + 2:
        fixed_y = y - 100 if 2100 <= y <= 2199 else None
        if fixed_y and (as_of.year - 2 <= fixed_y <= as_of.year + 2):
            fixed = f"{fixed_y:04d}{iso[4:]}"
            audit["dirty_dates"].append({
                "context": ctx, "raw": iso, "fixed": fixed, "action": "fixed_century_typo"
            })
            return fixed
        audit["dirty_dates"].append({"context": ctx, "raw": iso, "action": "dropped_future_anomaly"})
        return None
    if y < as_of.year - 2:
        audit["dirty_dates"].append({"context": ctx, "raw": iso, "action": "dropped_ancient_date"})
        return None
    return iso


def normalize_name_tokens(name: str) -> List[str]:
    s = re.sub(r"[^a-z0-9\s]", " ", (name or "").lower())
    stop = {"the", "and", "with", "for", "pack", "count", "pk", "ct", "kg", "ml", "oz", "lb", "in", "of", "x", "g", "l"}
    return [t for t in s.split() if len(t) >= 2 and t not in stop and not t.isdigit()]


def extract_brand(name: str, explicit_brand: str = "") -> str:
    if explicit_brand:
        eb = str(explicit_brand).strip()
        ek = eb.lower()
        if ek in _BRAND_ALIASES:
            return _BRAND_ALIASES[ek]
        if ek in _BRAND_MAP:
            return _BRAND_MAP[ek]
        if len(eb) >= 2 and ek not in GENERIC_LEAD_WORDS:
            return eb

    if not name:
        return ""
    nm = html_lib.unescape(str(name)).strip()
    nm_low = nm.lower()

    if re.match(r"^ks\b", nm_low):
        return "Kirkland Signature"

    m_pre = _BRAND_PREFIX_RE.match(nm_low)
    if m_pre:
        bk = m_pre.group(1)
        return _BRAND_ALIASES.get(bk, _BRAND_MAP[bk])

    m_any = _BRAND_WORD_RE.search(nm_low)
    if m_any:
        bk = m_any.group(1)
        return _BRAND_ALIASES.get(bk, _BRAND_MAP[bk])

    cleaned = re.sub(r"^\d+[\s\-xX*]+", "", nm).strip()
    words = re.findall(r"[A-Za-z][A-Za-z0-9'&\-\.]*", cleaned)
    if not words:
        return ""
    w0 = words[0]
    if w0.lower() in GENERIC_LEAD_WORDS or len(w0) < 2:
        return ""
    if w0.lower() in _BRAND_ALIASES:
        return _BRAND_ALIASES[w0.lower()]

    def norm_tok(t: str) -> str:
        if t.isupper() and len(t) <= 3:
            return t
        if t.isupper() or t.islower():
            return t.capitalize()
        return t

    return norm_tok(w0)


def load_catalog_zh(catalog_js_path: Path) -> Dict[str, str]:
    zh_map: Dict[str, str] = {}
    if not catalog_js_path.exists():
        return zh_map
    txt = catalog_js_path.read_text(encoding="utf-8", errors="ignore")
    m = re.search(r"window\.COSTCO_CATALOG\s*=\s*(\[.*\])\s*;?", txt, re.S)
    if not m:
        return zh_map
    try:
        arr = json.loads(m.group(1))
        for row in arr:
            c = clean_code(row.get("item_code"))
            zh = str(row.get("nameZh") or row.get("name_zh") or "").strip()
            if c and zh:
                zh_map[c] = zh
    except Exception:
        pass
    return zh_map


def parse_week_slug_dates(slug: str) -> Tuple[Optional[str], Optional[str]]:
    if not slug:
        return None, None
    m = re.search(r"(\d{4})-week_\d+-([a-z]{3})(\d{1,2})-(?:([a-z]{3}))?(\d{1,2})", slug.lower())
    if not m:
        return None, None
    y = int(m.group(1))
    m1 = MONTH_MAP.get(m.group(2))
    d1 = int(m.group(3))
    m2 = MONTH_MAP.get(m.group(4)) if m.group(4) else m1
    d2 = int(m.group(5))
    if not m1 or not m2:
        return None, None
    y2 = y + 1 if m2 < m1 else y
    try:
        return dt.date(y, m1, d1).isoformat(), dt.date(y2, m2, d2).isoformat()
    except ValueError:
        return None, None


def extract_next_f_items_from_html(html_path: Path) -> List[Dict[str, Any]]:
    txt = html_path.read_text(encoding="utf-8", errors="ignore")
    marker = 'self.__next_f.push([1,'
    pos = 0
    dec = json.JSONDecoder()
    decoded_chunks: List[str] = []
    while True:
        idx = txt.find(marker, pos)
        if idx == -1:
            break
        str_start = idx + len(marker)
        try:
            chunk, end_pos = dec.raw_decode(txt, str_start)
            if isinstance(chunk, str):
                decoded_chunks.append(chunk)
            pos = end_pos
        except Exception:
            pos = str_start + 1
    full = "".join(decoded_chunks)
    if '"item_number"' not in full:
        return []

    items: List[Dict[str, Any]] = []
    search_pos = 0
    while True:
        idx = full.find('"item_number"', search_pos)
        if idx == -1:
            break
        arr_start = full.rfind('[{"', 0, idx)
        if arr_start != -1:
            try:
                arr, arr_end = dec.raw_decode(full, arr_start)
                if isinstance(arr, list) and arr and isinstance(arr[0], dict) and "item_number" in arr[0]:
                    items.extend(arr)
                    search_pos = arr_end
                    continue
            except Exception:
                pass
        search_pos = idx + 13
    return items


def parse_flipp_files(check_dirs: List[Path], as_of: dt.date, audit: Dict[str, Any]) -> List[Dict[str, Any]]:
    flipp_items: List[Dict[str, Any]] = []
    seen_ids = set()
    for d in check_dirs:
        for fp in sorted(d.glob("flipp_*.json")):
            bn = fp.name
            if "flyers" in bn or bn.startswith("flipp_V3B"):
                continue
            try:
                data = json.loads(fp.read_text(encoding="utf-8", errors="ignore"))
            except Exception:
                continue
            arr = data if isinstance(data, list) else (data.get("items") or data.get("flyer_items") or [])
            for it in arr:
                if not isinstance(it, dict):
                    continue
                fid = it.get("id")
                if fid in seen_ids:
                    continue
                name = str(it.get("name") or "").strip()
                if not name:
                    continue
                vf = validate_date(it.get("valid_from"), as_of, audit, f"flipp:{bn}:{name[:30]}")
                vt = validate_date(it.get("valid_to") or it.get("available_to"), as_of, audit, f"flipp:{bn}:{name[:30]}")
                price = None
                try:
                    if it.get("price") not in (None, ""):
                        price = round(float(it["price"]), 2)
                except Exception:
                    pass
                seen_ids.add(fid)
                flipp_items.append({
                    "name": name,
                    "tokens": set(normalize_name_tokens(name)),
                    "brand": str(it.get("brand") or "").strip(),
                    "valid_from": vf or "",
                    "valid_to": vt or "",
                    "price": price,
                })
    return flipp_items


def match_flipp(name: str, sale_price: Optional[float], flipp_items: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    toks = set(normalize_name_tokens(name))
    if len(toks) < 2:
        return None
    best = None
    best_score = 0.0
    for fi in flipp_items:
        ft = fi["tokens"]
        if not ft:
            continue
        inter = len(toks & ft)
        if inter < 2:
            continue
        union = len(toks | ft)
        jacc = inter / union
        if sale_price is not None and fi["price"] is not None:
            if abs(sale_price - fi["price"]) <= 0.05:
                jacc += 0.35
            elif abs(sale_price - fi["price"]) > max(5.0, sale_price * 0.25):
                continue
        if jacc > best_score and jacc >= 0.55:
            best_score = jacc
            best = fi
    return best


def parse_ccw_items(raw_items: List[Dict[str, Any]], check_date: str, file_tag: str, as_of: dt.date, audit: Dict[str, Any]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for it in raw_items:
        if not isinstance(it, dict):
            continue
        code = clean_code(it.get("item_number"))
        if not code:
            audit["missing_code"] += 1
            continue
        name = html_lib.unescape(str(it.get("item_name") or "").strip())
        if not name:
            continue

        fp = it.get("flyer_pricing") if isinstance(it.get("flyer_pricing"), dict) else None
        amounts = fp.get("amounts_cents") if (fp and isinstance(fp.get("amounts_cents"), dict)) else {}

        sale_price = None
        if it.get("price") not in (None, ""):
            try:
                sale_price = round(float(it["price"]), 2)
            except Exception:
                pass

        instant_savings = 0.0
        if it.get("instant_savings") not in (None, ""):
            try:
                instant_savings = round(float(it["instant_savings"]), 2)
            except Exception:
                pass
        elif amounts.get("instant_savings"):
            try:
                instant_savings = round(float(amounts["instant_savings"]) / 100.0, 2)
            except Exception:
                pass

        prev_price = None
        if it.get("prev_price") not in (None, ""):
            try:
                prev_price = round(float(it["prev_price"]), 2)
            except Exception:
                pass

        is_clearance = bool(it.get("clearance")) or (
            sale_price is not None and (f"{sale_price:.2f}".endswith(".97") or f"{sale_price:.2f}".endswith(".00"))
        )

        reg_price = None
        disc_amt = 0.0
        if amounts.get("in_warehouse") and instant_savings > 0:
            reg_price = round(float(amounts["in_warehouse"]) / 100.0, 2)
            # Use pre-eco-fee warehouse sale price to match Costco Canada receipt product lines
            sale_price = round(reg_price - instant_savings, 2)
            disc_amt = instant_savings
        elif sale_price is not None and instant_savings > 0:
            disc_amt = instant_savings
            reg_price = round(sale_price + instant_savings, 2)
        elif sale_price is not None and prev_price is not None and prev_price > sale_price:
            reg_price = prev_price
            disc_amt = round(prev_price - sale_price, 2)
        elif is_clearance and sale_price is not None:
            reg_price = prev_price if (prev_price and prev_price >= sale_price) else sale_price
            disc_amt = round(max(0.0, reg_price - sale_price), 2)
        else:
            continue

        if sale_price is None or sale_price <= 0:
            audit["invalid_price"].append({"code": code, "name": name, "source": file_tag, "reason": "missing_or_nonpositive_sale_price"})
            continue
        if reg_price is not None and sale_price > reg_price + 0.005:
            if instant_savings > 0:
                reg_price = round(sale_price + instant_savings, 2)
            else:
                audit["invalid_price"].append({"code": code, "name": name, "source": file_tag, "salePrice": sale_price, "regularPrice": reg_price})
                continue

        slug_start, slug_end = parse_week_slug_dates(str(it.get("week_post_slug") or ""))
        sale_from = validate_date(it.get("sale_starts"), as_of, audit, f"ccw:{file_tag}:{code}")
        sale_to = validate_date(it.get("sale_ends"), as_of, audit, f"ccw:{file_tag}:{code}")

        if not sale_from:
            sale_from = slug_start or validate_date(it.get("date_created"), as_of, audit, f"ccw:{file_tag}:{code}:created") or check_date
        if not sale_to:
            sale_to = slug_end or (
                (dt.date.fromisoformat(sale_from) + dt.timedelta(days=6)).isoformat() if sale_from else check_date
            )

        if sale_from and sale_to and sale_from > sale_to:
            audit["dirty_dates"].append({
                "context": f"ccw:{file_tag}:{code}",
                "raw": f"{sale_from}..{sale_to}",
                "action": "clamped_saleFrom_to_saleTo"
            })
            sale_from = sale_to

        src = "flyer" if fp else "ccw"
        out.append({
            "item_code": code,
            "name": name,
            "regularPrice": round(reg_price, 2) if reg_price is not None else round(sale_price, 2),
            "salePrice": round(sale_price, 2),
            "discountAmount": round(disc_amt, 2),
            "saleFrom": sale_from or "",
            "saleTo": sale_to or "",
            "source": src,
            "clearance": is_clearance,
        })
    return out


def infer_coco_sale_from(filename: str, check_date: str) -> str:
    bn = filename.lower()
    year = int(check_date[:4])
    month = int(check_date[5:7])
    m = re.search(r"wk(\d{2})(\d{2})", bn)
    if m:
        d1 = int(m.group(1))
        if 1 <= d1 <= 31:
            try:
                return dt.date(year, month, d1).isoformat()
            except ValueError:
                pass
    m2 = re.search(r"wk(\d{2})120", bn)
    if m2:
        d1 = int(m2.group(1))
        try:
            return dt.date(year, month, d1).isoformat()
        except ValueError:
            pass
    m3 = re.search(r"wknd(\d{2})", bn)
    if m3:
        d1 = int(m3.group(1))
        try:
            return dt.date(year, month, d1).isoformat()
        except ValueError:
            pass
    return check_date


def parse_coco_lines(lines: List[str], filename: str, check_date: str, as_of: dt.date, audit: Dict[str, Any]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    default_from = infer_coco_sale_from(filename, check_date)
    rx_line = re.compile(r"^(\d{3,8})\s+(.+?)\s+\$(\d+(?:\.\d{2})?)\s*$")
    rx_is = re.compile(r"\(\$(\d+(?:\.\d{2})?)\s+INSTANT\s+SAVINGS(?:\s+EXPIRES\s+ON\s+(\d{4}-\d{2}-\d{2}))?\)", re.I)

    for raw in lines:
        line = html_lib.unescape(raw).strip()
        if not line or not line[0].isdigit():
            continue
        m = rx_line.match(line)
        if not m:
            continue
        code = clean_code(m.group(1))
        if not code:
            continue
        body = m.group(2).strip()
        sale_price = round(float(m.group(3)), 2)

        disc_amt = 0.0
        sale_to = None
        m_is = rx_is.search(body)
        if m_is:
            disc_amt = round(float(m_is.group(1)), 2)
            if m_is.group(2):
                sale_to = validate_date(m_is.group(2), as_of, audit, f"coco:{filename}:{code}")
            body = (body[:m_is.start()] + body[m_is.end():]).strip()

        is_clearance = f"{sale_price:.2f}".endswith(".97") or f"{sale_price:.2f}".endswith(".00")
        if disc_amt <= 0 and not is_clearance:
            continue

        reg_price = round(sale_price + disc_amt, 2)
        sale_from = default_from
        if not sale_to:
            sale_to = (dt.date.fromisoformat(sale_from) + dt.timedelta(days=6)).isoformat()
        if sale_from > sale_to:
            sale_from = sale_to

        name = re.sub(r"\s+", " ", body).strip(" -()")
        out.append({
            "item_code": code,
            "name": name,
            "regularPrice": reg_price,
            "salePrice": sale_price,
            "discountAmount": disc_amt,
            "saleFrom": sale_from,
            "saleTo": sale_to,
            "source": "cocowest",
            "clearance": is_clearance,
        })
    return out


def merge_record(existing: Dict[str, Any], incoming: Dict[str, Any], audit: Dict[str, Any]) -> Dict[str, Any]:
    p_old = SOURCE_PRIORITY.get(existing.get("source", ""), 0)
    p_new = SOURCE_PRIORITY.get(incoming.get("source", ""), 0)

    if existing.get("salePrice") != incoming.get("salePrice"):
        audit["source_conflicts"].append({
            "item_code": existing["item_code"],
            "name": existing["name"][:40],
            "old": f"{existing.get('source')}:CAD {existing.get('salePrice')} ({existing.get('saleFrom')}..{existing.get('saleTo')})",
            "new": f"{incoming.get('source')}:CAD {incoming.get('salePrice')} ({incoming.get('saleFrom')}..{incoming.get('saleTo')})",
        })

    primary, secondary = (incoming, existing) if p_new >= p_old else (existing, incoming)
    merged = dict(primary)
    if not merged.get("saleFrom") and secondary.get("saleFrom"):
        merged["saleFrom"] = secondary["saleFrom"]
    if not merged.get("saleTo") and secondary.get("saleTo"):
        merged["saleTo"] = secondary["saleTo"]
    if not merged.get("brand") and secondary.get("brand"):
        merged["brand"] = secondary["brand"]
    if not merged.get("name_zh") and secondary.get("name_zh"):
        merged["name_zh"] = secondary["name_zh"]
    if (not merged.get("regularPrice") or merged["regularPrice"] < merged["salePrice"]) and secondary.get("regularPrice"):
        merged["regularPrice"] = secondary["regularPrice"]
    if merged.get("name", "").isupper() and secondary.get("name") and not secondary["name"].isupper():
        merged["name"] = secondary["name"]
    return merged


def run_sync(
    costco_dir: Path,
    discounts_json: Path,
    archive_json: Path,
    catalog_js: Path,
    as_of: dt.date,
    lookback_days: int = 30,
    dry_run: bool = False,
) -> Dict[str, Any]:
    audit: Dict[str, Any] = {
        "as_of": as_of.isoformat(),
        "check_dirs_scanned": [],
        "dirty_dates": [],
        "invalid_price": [],
        "missing_code": 0,
        "source_conflicts": [],
        "flipp_enriched": 0,
        "before": {},
        "after": {},
        "archived_count": 0,
        "changed": False,
    }

    cutoff_date = (as_of - dt.timedelta(days=lookback_days)).isoformat()
    as_of_iso = as_of.isoformat()
    zh_map = load_catalog_zh(catalog_js)

    existing_items: List[Dict[str, Any]] = []
    if discounts_json.exists():
        try:
            old_payload = json.loads(discounts_json.read_text(encoding="utf-8"))
            existing_items = old_payload.get("items") or []
        except Exception:
            existing_items = []

    audit["before"] = {
        "total": len(existing_items),
        "active": sum(1 for x in existing_items if x.get("saleTo") and str(x.get("saleTo")) >= as_of_iso),
        "with_saleFrom": sum(1 for x in existing_items if x.get("saleFrom")),
        "with_brand": sum(1 for x in existing_items if x.get("brand")),
    }

    check_dirs: List[Tuple[str, Path]] = []
    if costco_dir.exists():
        for p in sorted(costco_dir.glob("check_????-??-??")):
            if not p.is_dir():
                continue
            d_str = p.name.replace("check_", "")
            if parse_iso_date(d_str) and d_str >= cutoff_date and d_str <= as_of_iso:
                check_dirs.append((d_str, p))
    audit["check_dirs_scanned"] = [d for d, _ in check_dirs]

    flipp_items = parse_flipp_files([p for _, p in check_dirs], as_of, audit)
    audit["flipp_items_loaded"] = len(flipp_items)

    candidates: List[Dict[str, Any]] = []

    for it in existing_items:
        code = clean_code(it.get("item_code"))
        if not code:
            audit["missing_code"] += 1
            continue
        name = html_lib.unescape(str(it.get("name") or "").strip())
        sf = validate_date(it.get("saleFrom"), as_of, audit, f"existing:{code}")
        st = validate_date(it.get("saleTo"), as_of, audit, f"existing:{code}")
        try:
            sp = round(float(it.get("salePrice")), 2)
            rp = round(float(it.get("regularPrice")), 2) if it.get("regularPrice") not in (None, "") else sp
        except Exception:
            audit["invalid_price"].append({"code": code, "name": name, "source": "existing"})
            continue
        if sp > rp + 0.005:
            audit["invalid_price"].append({"code": code, "name": name, "source": "existing", "salePrice": sp, "regularPrice": rp})
            continue
        da = round(float(it.get("discountAmount")), 2) if it.get("discountAmount") not in (None, "") else round(max(0.0, rp - sp), 2)
        if sf and st and sf > st:
            audit["dirty_dates"].append({"context": f"existing:{code}", "raw": f"{sf}..{st}", "action": "clamped_saleFrom_to_saleTo"})
            sf = st
        candidates.append({
            "item_code": code,
            "brand": str(it.get("brand") or "").strip(),
            "name": name,
            "regularPrice": rp,
            "salePrice": sp,
            "discountAmount": da,
            "saleFrom": sf or "",
            "saleTo": st or "",
            "source": str(it.get("source") or "flyer"),
        })

    for d_str, d_path in check_dirs:
        parsed_ccw_stems = set()
        for jf in sorted(d_path.glob("ccw_*_items.json")):
            stem = jf.name.replace("_items.json", "")
            parsed_ccw_stems.add(stem)
            try:
                raw = json.loads(jf.read_text(encoding="utf-8", errors="ignore"))
                if isinstance(raw, list):
                    candidates.extend(parse_ccw_items(raw, d_str, f"{d_str}/{jf.name}", as_of, audit))
            except Exception:
                pass

        for hf in sorted(d_path.glob("ccw_*.html")):
            stem = hf.stem
            if stem in ("ccw_home", "ccw_west", "ccw_posts") or stem in parsed_ccw_stems:
                continue
            raw = extract_next_f_items_from_html(hf)
            if raw:
                candidates.extend(parse_ccw_items(raw, d_str, f"{d_str}/{hf.name}", as_of, audit))

        parsed_coco_stems = set()
        for af in sorted(d_path.glob("coco_*_alts.txt")):
            stem = af.name.replace("_alts.txt", "")
            parsed_coco_stems.add(stem)
            lines = af.read_text(encoding="utf-8", errors="ignore").splitlines()
            candidates.extend(parse_coco_lines(lines, af.name, d_str, as_of, audit))

        for hf in sorted(d_path.glob("coco_*.html")):
            stem = hf.stem
            if stem == "coco_home" or stem in parsed_coco_stems:
                continue
            txt = hf.read_text(encoding="utf-8", errors="ignore")
            alts = re.findall(r'alt="([^"]{15,260})"', txt)
            candidates.extend(parse_coco_lines(alts, hf.name, d_str, as_of, audit))

    for rec in candidates:
        fm = match_flipp(rec["name"], rec["salePrice"], flipp_items)
        if fm:
            audit["flipp_enriched"] += 1
            if fm["valid_from"]:
                rec["saleFrom"] = fm["valid_from"]
            if fm["valid_to"]:
                rec["saleTo"] = fm["valid_to"]
            if fm["brand"] and not rec.get("brand"):
                rec["brand"] = fm["brand"]
            if rec["source"] in ("ccw", "cocowest"):
                rec["source"] = "flyer"

        rec["brand"] = extract_brand(rec["name"], rec.get("brand", ""))
        zh = zh_map.get(rec["item_code"], "")
        if zh:
            rec["name_zh"] = zh

        if rec["saleFrom"] and rec["saleTo"] and rec["saleFrom"] > rec["saleTo"]:
            rec["saleFrom"] = rec["saleTo"]

    by_code_end: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for rec in candidates:
        key = (rec["item_code"], rec["saleTo"])
        if key in by_code_end:
            by_code_end[key] = merge_record(by_code_end[key], rec, audit)
        else:
            by_code_end[key] = rec

    deduped: Dict[Tuple[str, str, str], Dict[str, Any]] = {}
    for rec in by_code_end.values():
        k = (rec["item_code"], rec["saleFrom"], rec["saleTo"])
        if k in deduped:
            deduped[k] = merge_record(deduped[k], rec, audit)
        else:
            deduped[k] = rec

    kept_items: List[Dict[str, Any]] = []
    archived_items: List[Dict[str, Any]] = []
    for rec in deduped.values():
        st = rec.get("saleTo") or ""
        if st and st < cutoff_date:
            rec["status"] = "archived"
            archived_items.append(rec)
            continue
        rec["status"] = "active" if (st and st >= as_of_iso) else "expired"
        clean_rec: Dict[str, Any] = {
            "item_code": rec["item_code"],
            "brand": rec.get("brand", ""),
            "name": rec["name"],
            "regularPrice": rec["regularPrice"],
            "salePrice": rec["salePrice"],
            "discountAmount": rec["discountAmount"],
            "saleFrom": rec.get("saleFrom", ""),
            "saleTo": st,
            "source": rec.get("source", "flyer"),
            "status": rec["status"],
        }
        if rec.get("name_zh"):
            clean_rec["name_zh"] = rec["name_zh"]
        kept_items.append(clean_rec)

    kept_items.sort(key=lambda x: (int(x["item_code"]) if x["item_code"].isdigit() else 999999999, x["saleTo"], x["saleFrom"]))
    archived_items.sort(key=lambda x: (int(x["item_code"]) if x["item_code"].isdigit() else 999999999, x.get("saleTo", "")))

    new_hash = hashlib.sha256(json.dumps(kept_items, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:12]
    old_hash = hashlib.sha256(json.dumps(existing_items, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:12]
    changed = new_hash != old_hash
    audit["changed"] = changed
    audit["archived_count"] = len(archived_items)

    src_counts: Dict[str, int] = {}
    for x in kept_items:
        src_counts[x["source"]] = src_counts.get(x["source"], 0) + 1

    audit["after"] = {
        "total": len(kept_items),
        "active": sum(1 for x in kept_items if x["status"] == "active"),
        "expired_30d": sum(1 for x in kept_items if x["status"] == "expired"),
        "with_saleFrom": sum(1 for x in kept_items if x.get("saleFrom")),
        "with_brand": sum(1 for x in kept_items if x.get("brand")),
        "with_name_zh": sum(1 for x in kept_items if x.get("name_zh")),
        "sources": src_counts,
    }

    payload = {
        "version": f"sync-{as_of_iso}-{new_hash}",
        "updatedAt": dt.datetime.now(dt.timezone(dt.timedelta(hours=-7))).isoformat(timespec="seconds"),
        "source": "auto-sync (flipp+ccw+cocowest)",
        "count": len(kept_items),
        "activeCount": audit["after"]["active"],
        "items": kept_items,
    }

    if not dry_run:
        if changed or not discounts_json.exists():
            discounts_json.parent.mkdir(parents=True, exist_ok=True)
            discounts_json.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        if archived_items:
            archive_json.parent.mkdir(parents=True, exist_ok=True)
            existing_arch: List[Dict[str, Any]] = []
            if archive_json.exists():
                try:
                    existing_arch = json.loads(archive_json.read_text(encoding="utf-8")).get("items") or []
                except Exception:
                    existing_arch = []
            arch_map = {(a.get("item_code"), a.get("saleFrom", ""), a.get("saleTo", "")): a for a in existing_arch}
            for a in archived_items:
                arch_map[(a["item_code"], a.get("saleFrom", ""), a.get("saleTo", ""))] = a
            arch_list = sorted(arch_map.values(), key=lambda x: (str(x.get("item_code", "")), str(x.get("saleTo", ""))))
            archive_json.write_text(json.dumps({
                "updatedAt": payload["updatedAt"],
                "count": len(arch_list),
                "items": arch_list,
            }, ensure_ascii=False, indent=2), encoding="utf-8")

    return {"audit": audit, "payload": payload}


def _to_fs_value(v: Any) -> Dict[str, Any]:
    if v is None:
        return {"nullValue": None}
    if isinstance(v, bool):
        return {"booleanValue": v}
    if isinstance(v, int):
        return {"integerValue": str(v)}
    if isinstance(v, float):
        return {"doubleValue": v}
    return {"stringValue": str(v)}


def get_firebase_access_token(cfg_path: Path, project_id: str) -> Tuple[Optional[str], str]:
    if not cfg_path.exists():
        return None, f"firebase-tools config not found at {cfg_path}"
    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        tok = cfg.get("tokens", {}).get("access_token")
        exp = cfg.get("tokens", {}).get("expires_at", 0)
        now_ms = int(dt.datetime.now(dt.timezone.utc).timestamp() * 1000)
        if not tok or (exp and now_ms >= exp - 60000):
            subprocess.run(
                ["npx", "-y", "firebase-tools@latest", "firestore:databases:list", "--project", project_id],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30, check=False
            )
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
            tok = cfg.get("tokens", {}).get("access_token")
        if not tok:
            return None, "no access_token in firebase-tools.json"
        return tok, "ok"
    except Exception as e:
        return None, str(e)


def sync_to_firestore(items: List[Dict[str, Any]], project_id: str, cfg_path: Path, dry_run: bool = False) -> Dict[str, Any]:
    token, msg = get_firebase_access_token(cfg_path, project_id)
    if not token:
        return {"ok": False, "error": f"Auth unavailable: {msg}", "written": 0}

    url = f"https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents:commit"
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    writes = []
    for it in items:
        doc_id = f"{it['item_code']}_{it.get('saleTo') or 'undated'}"
        doc_name = f"projects/{project_id}/databases/(default)/documents/discounts_master/{doc_id}"
        fields = {
            "item_code": _to_fs_value(it["item_code"]),
            "brand": _to_fs_value(it.get("brand", "")),
            "name": _to_fs_value(it["name"]),
            "regularPrice": _to_fs_value(float(it["regularPrice"])),
            "salePrice": _to_fs_value(float(it["salePrice"])),
            "discountAmount": _to_fs_value(float(it["discountAmount"])),
            "saleFrom": _to_fs_value(it.get("saleFrom", "")),
            "saleTo": _to_fs_value(it.get("saleTo", "")),
            "source": _to_fs_value(it.get("source", "flyer")),
            "status": _to_fs_value(it.get("status", "active")),
            "syncedAt": _to_fs_value(now_iso),
        }
        if it.get("name_zh"):
            fields["name_zh"] = _to_fs_value(it["name_zh"])
        writes.append({"update": {"name": doc_name, "fields": fields}})

    if dry_run:
        return {"ok": True, "dry_run": True, "planned_writes": len(writes), "written": 0}

    written = 0
    chunk_size = 200
    for i in range(0, len(writes), chunk_size):
        chunk = writes[i:i + chunk_size]
        body = json.dumps({"writes": chunk}).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                resp.read()
                written += len(chunk)
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")[:300]
            return {"ok": False, "error": f"HTTP {e.code}: {err_body}", "written": written}
        except Exception as e:
            return {"ok": False, "error": str(e), "written": written}

    return {"ok": True, "written": written, "collection": "discounts_master", "project": project_id}


def main() -> int:
    ap = argparse.ArgumentParser(description="Sync Mini Cost discounts from local check_* scrapes to discounts.json and Firestore.")
    ap.add_argument("--costco-dir", type=Path, default=DEFAULT_COSTCO_DIR)
    ap.add_argument("--discounts-json", type=Path, default=DEFAULT_DISCOUNTS_JSON)
    ap.add_argument("--archive-json", type=Path, default=DEFAULT_ARCHIVE_JSON)
    ap.add_argument("--catalog-js", type=Path, default=DEFAULT_CATALOG_JS)
    ap.add_argument("--as-of", type=str, default=None, help="Override today's date (YYYY-MM-DD)")
    ap.add_argument("--lookback-days", type=int, default=30)
    ap.add_argument("--dry-run", action="store_true", help="Run without modifying files or Firestore")
    ap.add_argument("--sync-firestore", action="store_true", help="Also upsert discounts to Firestore discounts_master")
    ap.add_argument("--project", type=str, default=DEFAULT_FIREBASE_PROJECT)
    ap.add_argument("--json-report", action="store_true", help="Print full JSON audit report")
    args = ap.parse_args()

    as_of = dt.date.fromisoformat(args.as_of) if args.as_of else dt.datetime.now(dt.timezone(dt.timedelta(hours=-7))).date()
    res = run_sync(
        costco_dir=args.costco_dir,
        discounts_json=args.discounts_json,
        archive_json=args.archive_json,
        catalog_js=args.catalog_js,
        as_of=as_of,
        lookback_days=args.lookback_days,
        dry_run=args.dry_run,
    )
    audit = res["audit"]
    if args.sync_firestore:
        audit["firestore"] = sync_to_firestore(
            res["payload"]["items"],
            project_id=args.project,
            cfg_path=DEFAULT_FIREBASE_CFG,
            dry_run=args.dry_run,
        )

    if args.json_report:
        print(json.dumps(audit, ensure_ascii=False, indent=2))
    else:
        b, a = audit["before"], audit["after"]
        print(f"[sync_discounts] as_of={audit['as_of']} dry_run={args.dry_run} changed={audit['changed']}")
        print(f"  dirs: {audit['check_dirs_scanned']}")
        print(f"  before: total={b['total']} active={b['active']} saleFrom={b['with_saleFrom']} brand={b['with_brand']}")
        print(f"  after:  total={a['total']} active={a['active']} expired_30d={a['expired_30d']} saleFrom={a['with_saleFrom']} brand={a['with_brand']} name_zh={a['with_name_zh']}")
        print(f"  sources: {a['sources']} | archived={audit['archived_count']} | flipp_enriched={audit['flipp_enriched']}")
        print(f"  anomalies: dirty_dates={len(audit['dirty_dates'])} invalid_price={len(audit['invalid_price'])} missing_code={audit['missing_code']} source_conflicts={len(audit['source_conflicts'])}")
        if "firestore" in audit:
            print(f"  firestore: {audit['firestore']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
