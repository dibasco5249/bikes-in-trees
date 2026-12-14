#!/usr/bin/env python3
"""Bake OpenStreetMap data for the campus into data/world.json (local metres, decimetre integers).

Usage:
  python3 tools/bake_osm.py                # fetch from Overpass (cached to data/osm.json), then bake
  python3 tools/bake_osm.py --osm file.json  # bake from an Overpass JSON you already have

Stdlib only. Map data (c) OpenStreetMap contributors, ODbL. The baked world.json is an ODbL derivative.
"""
import json, math, os, re, sys, time, urllib.request, urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
LAT0, LON0 = 40.42737, -86.91410             # Bell Tower (origin)
S, W, N, E = 40.4185, -86.9290, 40.4385, -86.9050
KX = 111320 * math.cos(math.radians(LAT0))
KZ = 110574

def proj(lat, lon):
    return ((lon - LON0) * KX, -(lat - LAT0) * KZ)

QUERY = f"""[out:json][timeout:180];
(
  way["building"]({S},{W},{N},{E});
  relation["building"]({S},{W},{N},{E});
  way["highway"]({S},{W},{N},{E});
  way["landuse"~"grass|meadow|forest|recreation_ground|village_green|parking"]({S},{W},{N},{E});
  way["leisure"~"park|garden|pitch|track|stadium|playground"]({S},{W},{N},{E});
  relation["leisure"~"park|garden|stadium"]({S},{W},{N},{E});
  way["natural"~"wood|scrub|water|grassland|sand"]({S},{W},{N},{E});
  relation["natural"~"wood|water"]({S},{W},{N},{E});
  way["waterway"]({S},{W},{N},{E});
  way["amenity"~"parking|fountain"]({S},{W},{N},{E});
  node["amenity"~"fountain|bicycle_parking"]({S},{W},{N},{E});
  way["amenity"="bicycle_parking"]({S},{W},{N},{E});
  node["natural"="tree"]({S},{W},{N},{E});
  way["man_made"~"tower"]({S},{W},{N},{E});
  node["man_made"~"tower"]({S},{W},{N},{E});
);
out body;
>;
out skel qt;"""

ENDPOINTS = ["https://overpass-api.de/api/interpreter",
             "https://overpass.kumi.systems/api/interpreter"]

def fetch_tiles():
    """Fallback: the main OSM API in small tiles (each under its 50k-node limit), merged and de-duplicated."""
    els, step = {}, 0.004
    x = W
    while x < E - 1e-9:
        y = S
        while y < N - 1e-9:
            url = f"https://api.openstreetmap.org/api/0.6/map.json?bbox={x:.4f},{y:.4f},{min(x+step,E):.4f},{min(y+step,N):.4f}"
            for attempt in range(3):
                try:
                    req = urllib.request.Request(url, headers={"User-Agent": "bikes-in-trees campus bake (github pages build)"})
                    with urllib.request.urlopen(req, timeout=120) as r:
                        for e in json.loads(r.read())["elements"]:
                            els.setdefault((e["type"], e["id"]), e)
                    break
                except Exception as ex:
                    print("tile error:", ex); time.sleep(5 * (attempt + 1))
            time.sleep(1.1)  # be polite to the OSM API
            y += step
        x += step
    print(f"fetched {len(els)} elements from the OSM API in tiles")
    return {"elements": list(els.values())}

def fetch():
    cache = os.path.join(DATA, "osm.json")
    if os.path.exists(cache):
        print("using cached", cache)
        return json.load(open(cache))
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    for url in ENDPOINTS:
        for attempt in range(2):
            try:
                req = urllib.request.Request(url, data=body, headers={
                    "User-Agent": "bikes-in-trees campus bake (github pages build)"})
                with urllib.request.urlopen(req, timeout=240) as r:
                    raw = r.read()
                data = json.loads(raw)
                if not data.get("elements"):
                    raise ValueError(str(data)[:200])
                print(f"fetched {len(raw)/1e6:.1f} MB from {url}")
                return data
            except Exception as e:  # busy, rate-limited or refusing: back off, then try the next source
                print("overpass error:", str(e)[:200]); time.sleep(8 * (attempt + 1))
    print("Overpass unavailable; falling back to the OSM API in tiles")
    return fetch_tiles()

# ---------- geometry helpers ----------
def area(r):
    a = 0.0
    for i in range(len(r)):
        x1, z1 = r[i]; x2, z2 = r[(i + 1) % len(r)]
        a += x1 * z2 - x2 * z1
    return a / 2

def dp(pts, eps):
    if len(pts) < 3:
        return pts
    def rec(a, b):
        (x1, z1), (x2, z2) = pts[a], pts[b]
        dx, dz = x2 - x1, z2 - z1
        L = math.hypot(dx, dz) or 1e-9
        best, bi = 0, -1
        for i in range(a + 1, b):
            d = abs(dz * pts[i][0] - dx * pts[i][1] + x2 * z1 - z2 * x1) / L
            if d > best:
                best, bi = d, i
        if best > eps:
            return rec(a, bi)[:-1] + rec(bi, b)
        return [pts[a], pts[b]]
    return rec(0, len(pts) - 1)

def simplify_ring(r, eps):
    if len(r) > 1 and r[0] == r[-1]:
        r = r[:-1]
    if len(r) < 4:
        return r
    # split at the farthest point from r[0] so both halves are open chains
    far = max(range(len(r)), key=lambda i: (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2)
    a = dp(r[:far + 1], eps); b = dp(r[far:] + [r[0]], eps)
    out = a[:-1] + b[:-1]
    return out if len(out) >= 3 else r

def centroid(r):
    return (sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r))

def inside(pt, r):
    x, z = pt; c = False
    for i in range(len(r)):
        x1, z1 = r[i]; x2, z2 = r[i - 1]
        if (z1 > z) != (z2 > z) and x < (x2 - x1) * (z - z1) / (z2 - z1 + 1e-12) + x1:
            c = not c
    return c

def enc(r):
    out = []
    for x, z in r:
        out += [round(x * 10), round(z * 10)]
    return out

def num(v):
    if v is None:
        return None
    m = re.search(r"[-+]?\d*\.?\d+", str(v))
    return float(m.group()) if m else None

def stitch(ways):
    """Join member ways (lists of points) into closed rings."""
    ways = [list(w) for w in ways if len(w) >= 2]
    rings = []
    while ways:
        cur = ways.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, w in enumerate(ways):
                if w[0] == cur[-1]: cur += w[1:]
                elif w[-1] == cur[-1]: cur += w[::-1][1:]
                elif w[-1] == cur[0]: cur = w[:-1] + cur
                elif w[0] == cur[0]: cur = w[::-1][:-1] + cur
                else: continue
                ways.pop(i); changed = True; break
        if len(cur) >= 4:
            rings.append(cur)
    return rings

ROAD_W = {"motorway": 14, "trunk": 12, "primary": 11, "secondary": 10, "tertiary": 8.5, "unclassified": 7,
          "residential": 7, "service": 5, "living_street": 6, "pedestrian": 7, "footway": 2.6, "path": 2.2,
          "cycleway": 2.6, "steps": 3, "track": 3.5, "bridleway": 2.5, "corridor": 0}

def building_height(tags, a):
    h = num(tags.get("height"))
    if h: return h, "h"
    lv = num(tags.get("building:levels"))
    if lv: return lv * 3.7 + 1.5, "l"
    b = tags.get("building", "yes")
    if b in ("house", "detached", "semidetached_house", "residential"): return 8, "g"
    if b in ("shed", "kiosk", "carport", "garage", "garages", "hut", "roof"): return 3.5, "g"
    if b in ("warehouse", "parking"): return 10, "g"
    return min(9 + math.sqrt(abs(a)) / 6, 20), "g"

def main():
    args = sys.argv[1:]
    data = json.load(open(args[args.index("--osm") + 1])) if "--osm" in args else fetch()
    els = data["elements"]
    nodes = {e["id"]: proj(e["lat"], e["lon"]) for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way"}

    def way_pts(w):
        return [nodes[n] for n in w.get("nodes", []) if n in nodes]

    buildings, roads, areas, trees, racks, fountains, towers = [], [], [], [], [], [], []
    named_areas, parts = [], []

    def add_building(outer, holes, tags, oid):
        r = simplify_ring(outer, 0.5)
        if len(r) < 3: return
        a = area(r)
        if abs(a) < 12: return
        if a > 0: r = r[::-1]              # store clockwise in x/z (consistent winding)
        h, src = building_height(tags, a)
        b = {"id": oid, "p": enc(r), "h": round(h, 1), "hs": src}
        if tags.get("name"): b["n"] = tags["name"]
        if tags.get("building:levels"): b["l"] = num(tags["building:levels"])
        if tags.get("roof:shape"): b["rs"] = tags["roof:shape"]
        if tags.get("building:colour"): b["c"] = tags["building:colour"]
        if tags.get("building") and tags["building"] != "yes": b["t"] = tags["building"]
        hs = [enc(simplify_ring(hh, 0.5)) for hh in holes if abs(area(hh)) > 20]
        if hs: b["holes"] = hs
        buildings.append(b)

    def area_kind(t):
        if t.get("leisure") in ("pitch", "track", "stadium"): return "pitch" if t.get("leisure") != "track" else "track"
        if t.get("natural") == "water" or t.get("waterway") == "riverbank": return "water"
        if t.get("natural") in ("wood", "scrub") or t.get("landuse") == "forest": return "wood"
        if t.get("amenity") == "parking" or t.get("landuse") == "parking": return "parking"
        if t.get("leisure") in ("park", "garden", "playground") or t.get("landuse") in ("grass", "meadow", "recreation_ground", "village_green") or t.get("natural") in ("grassland",):
            return "grass"
        if t.get("natural") == "sand": return "sand"
        if t.get("highway") == "pedestrian" and t.get("area") == "yes": return "plaza"
        return None

    for w in ways.values():
        t = w.get("tags", {})
        pts = way_pts(w)
        if len(pts) < 2: continue
        closed = w["nodes"][0] == w["nodes"][-1]
        if "building" in t and closed and t.get("building") not in ("construction",):
            if t.get("building") == "roof" or t.get("location") == "underground": continue
            add_building(pts, [], t, w["id"])
            continue
        if "building:part" in t and closed and "building" not in t:
            parts.append((pts, t, w["id"]))
            continue
        if closed and t.get("name") and (t.get("leisure") or t.get("amenity") in ("university",)):
            named_areas.append((t["name"], simplify_ring(pts, 1.0)))
        k = area_kind(t)
        if k and closed:
            r = simplify_ring(pts, 1.0)
            if len(r) >= 3 and abs(area(r)) > 15:
                a = {"k": k, "p": enc(r)}
                if t.get("name"): a["n"] = t["name"]
                areas.append(a)
            continue
        if "highway" in t and t["highway"] in ROAD_W and ROAD_W[t["highway"]] > 0:
            if t.get("tunnel") in ("yes", "building_passage") or t.get("indoor") == "yes": continue
            width = num(t.get("width")) or (num(t.get("lanes")) or 0) * 3.3 or ROAD_W[t["highway"]]
            surf = t.get("surface", "")
            kind = t["highway"]
            r = dp(pts, 0.6)
            road = {"k": kind, "w": round(min(width, 20), 1), "p": enc(r)}
            if surf: road["s"] = surf
            if t.get("name") and kind not in ("footway", "path", "cycleway", "steps", "service"): road["n"] = t["name"]
            roads.append(road)
        if t.get("amenity") == "bicycle_parking":
            x, z = centroid(pts); racks.append([round(x * 10), round(z * 10)])
        if t.get("amenity") == "fountain":
            x, z = centroid(pts); fountains.append({"x": round(x * 10), "z": round(z * 10), "n": t.get("name", "")})
        if t.get("man_made") == "tower":
            x, z = centroid(pts); towers.append({"x": round(x * 10), "z": round(z * 10), "n": t.get("name", "")})

    for e in els:
        t = e.get("tags", {})
        if e["type"] == "relation":
            outers = [way_pts(ways[m["ref"]]) for m in e.get("members", []) if m["type"] == "way" and m.get("role") == "outer" and m["ref"] in ways]
            inners = [way_pts(ways[m["ref"]]) for m in e.get("members", []) if m["type"] == "way" and m.get("role") == "inner" and m["ref"] in ways]
            orings, irings = stitch(outers), stitch(inners)
            if "building" in t:
                for o in orings:
                    add_building(o, [i for i in irings if inside(centroid(i), o)], t, e["id"])
            else:
                k = area_kind(t)
                if k:
                    for o in orings:
                        r = simplify_ring(o, 1.0)
                        if len(r) >= 3: areas.append({"k": k, "p": enc(r), **({"n": t["name"]} if t.get("name") else {})})
        elif e["type"] == "node" and t:
            x, z = nodes[e["id"]]
            if t.get("natural") == "tree": trees += [round(x * 10), round(z * 10)]
            elif t.get("amenity") == "bicycle_parking": racks.append([round(x * 10), round(z * 10)])
            elif t.get("amenity") == "fountain": fountains.append({"x": round(x * 10), "z": round(z * 10), "n": t.get("name", "")})
            elif t.get("man_made") == "tower": towers.append({"x": round(x * 10), "z": round(z * 10), "n": t.get("name", "")})

    # buildings on the official campus map that OSM lacks (data/extras.json, local metres)
    xp = os.path.join(DATA, "extras.json")
    if os.path.exists(xp):
        for i, x in enumerate(json.load(open(xp))["buildings"]):
            add_building([tuple(q) for q in x["ring"]], [], {"name": x["name"], "height": str(x.get("h", 15)), "building": "university"}, -1 - i)

    # named building parts that stand on their own (no parent outline mapped) become buildings
    outer = [[(b["p"][i] / 10, b["p"][i + 1] / 10) for i in range(0, len(b["p"]), 2)] for b in buildings]
    for pts, t, oid in parts:
        c = centroid(pts)
        if not any(inside(c, r) for r in outer):
            add_building(pts, [], {**t, "building": "university"}, oid)

    # ---------- resolve landmarks ----------
    lmcfg = json.load(open(os.path.join(DATA, "landmarks.json")))["list"]
    rings = [[(b["p"][i] / 10, b["p"][i + 1] / 10) for i in range(0, len(b["p"]), 2)] for b in buildings]
    resolved = {}
    for L in lmcfg:
        rx = re.compile(L["match"], re.I)
        ax, az = proj(L["lat"], L["lon"])
        hit = None
        if L["kind"] in ("engfountain", "loebfountain"):
            cands = [f for f in fountains if rx.search(f["n"] or "")]
            if not cands and fountains:  # nearest unnamed fountain within 60 m of the guess
                f = min(fountains, key=lambda f: (f["x"] / 10 - ax) ** 2 + (f["z"] / 10 - az) ** 2)
                if math.hypot(f["x"] / 10 - ax, f["z"] / 10 - az) < 60: cands = [f]
            if cands:
                resolved[L["key"]] = {"x": cands[0]["x"], "z": cands[0]["z"], "src": "osm-fountain"}
            continue
        named = [i for i, b in enumerate(buildings) if rx.search(b.get("n", ""))]
        if L["key"] == "belltower":
            named += [i for i, b in enumerate(buildings) if math.hypot(*(c - g for c, g in zip(centroid(rings[i]), (ax, az)))) < 40 and abs(area(rings[i])) < 120]
            tw = [t for t in towers if rx.search(t["n"] or "")]
            if tw and not named:
                resolved[L["key"]] = {"x": tw[0]["x"], "z": tw[0]["z"], "src": "osm-tower"}; continue
        if named:
            # take all matching parts (e.g. Dudley + Lambertus), report the biggest as primary
            named = sorted(set(named), key=lambda i: -abs(area(rings[i])))
            resolved[L["key"]] = {"b": named, "src": "osm-name"}
        else:
            for i, r in enumerate(rings):
                if inside((ax, az), r):
                    hit = i; break
            if hit is not None:
                resolved[L["key"]] = {"b": [hit], "src": "osm-point"}
            else:
                # a named building part inside an unnamed outline: use the outline that contains it
                pc = [centroid(pp) for pp, t, _ in parts if rx.search(t.get("name", ""))]
                owners = sorted({i for c in pc for i, r in enumerate(rings) if inside(c, r)}, key=lambda i: -abs(area(rings[i])))
                na = [] if owners else [(n, r) for n, r in named_areas if rx.search(n)]
                if owners:
                    resolved[L["key"]] = {"b": owners, "src": "osm-part"}
                if na and not owners:
                    r = max(na, key=lambda a: abs(area(a[1])))[1]
                    x, z = centroid(r)
                    resolved[L["key"]] = {"x": round(x * 10), "z": round(z * 10), "p": enc(r), "src": "osm-area"}
        for i in resolved.get(L["key"], {}).get("b", []):
            buildings[i]["lm"] = L["key"]

    out = {"v": 1, "origin": [LAT0, LON0], "bounds": [S, W, N, E],
           "buildings": buildings, "roads": roads, "areas": areas, "trees": trees,
           "racks": racks, "landmarks": resolved,
           "credit": "Map data (c) OpenStreetMap contributors, ODbL"}
    path = os.path.join(DATA, "world.json")
    with open(path, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"world.json: {len(buildings)} buildings, {len(roads)} ways, {len(areas)} areas, "
          f"{len(trees)//2} trees, {len(racks)} bike racks, {os.path.getsize(path)/1e6:.2f} MB")
    missing = [L["name"] for L in lmcfg if L["key"] not in resolved]
    print("landmarks resolved:", len(resolved), "/", len(lmcfg), "| not found (placeholder used):", missing or "none")

if __name__ == "__main__":
    main()
