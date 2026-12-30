#!/usr/bin/env python3
"""Real OpenStreetMap data → the OpenMapTiles layers the photo view reads, as GeoJSON. First half of making tests/real-tiles
for any place: take an extract (.osm.pbf), pick a box, then run tests/make_real_tiles.mjs on the result.
     pip install osmium
     python3 tests/osm_layers.py EXTRACT.osm.pbf W,S,E,N OUT.json
Heights follow OpenMapTiles: the height tag, else levels x 3.66 m, else 5 m. © OpenStreetMap contributors, ODbL."""

import json
import re
import sys

import osmium

src, box, out = sys.argv[1], [float(v) for v in sys.argv[2].split(',')], sys.argv[3]
L = {k: [] for k in ('building', 'transportation', 'water', 'waterway', 'park', 'landuse', 'landcover')}
MINOR = {'residential', 'unclassified', 'living_street', 'road'}
PATH = {'footway', 'cycleway', 'pedestrian', 'steps', 'path', 'bridleway'}
SAME = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'service', 'track', 'busway', 'raceway'}
LANDUSE = {
    'industrial',
    'commercial',
    'retail',
    'residential',
    'railway',
    'cemetery',
    'military',
    'quarry',
    'garages',
}
CIVIC = {'school', 'university', 'college', 'hospital'}
COVER = {
    'forest': 'wood',
    'wood': 'wood',
    'scrub': 'wood',
    'grass': 'grass',
    'meadow': 'grass',
    'recreation_ground': 'grass',
    'village_green': 'grass',
    'heath': 'grass',
    'grassland': 'grass',
    'farmland': 'farmland',
    'orchard': 'farmland',
    'allotments': 'grass',
    'beach': 'sand',
    'sand': 'sand',
    'wetland': 'wetland',
}
UNPAVED = {'unpaved', 'gravel', 'dirt', 'ground', 'grass', 'sand', 'compacted', 'fine_gravel', 'earth', 'mud'}
num = lambda s: float(m[0]) if s and (m := re.search(r'\d+(\.\d+)?', s)) else None
near = lambda pts: any(box[0] <= x <= box[2] and box[1] <= y <= box[3] for x, y in pts)


def add(layer, kind, coords, props, i):
    L[layer].append(
        {'type': 'Feature', 'id': i, 'properties': props, 'geometry': {'type': kind, 'coordinates': coords}}
    )


for o in osmium.FileProcessor(src).with_locations().with_areas():
    t = o.tags
    if o.is_area():
        polys = [
            [[(n.lon, n.lat) for n in ring]] + [[(n.lon, n.lat) for n in q] for q in o.inner_rings(ring)]
            for ring in o.outer_rings()
        ]
        polys = [p for p in polys if near(p[0])]
        i = o.orig_id()
        if not polys:
            continue
        poly = lambda layer, **p: add(layer, 'MultiPolygon', polys, p, i)
        if 'building' in t and t['building'] != 'no' and t.get('location') != 'underground':
            h = num(t.get('height'))
            lv = num(t.get('building:levels'))
            lo = num(t.get('min_height'))
            ml = num(t.get('building:min_level'))
            poly(
                'building',
                render_height=round(h or (lv or 0) * 3.66 or 5, 1),
                render_min_height=round(lo or (ml or 0) * 3.66, 1),
            )
        elif (
            t.get('natural') == 'water'
            or t.get('waterway') == 'riverbank'
            or t.get('landuse') in ('reservoir', 'basin')
        ):
            poly('water', **{'class': 'lake'})
        else:
            c = COVER.get(t.get('natural')) or COVER.get(t.get('landuse'))
            u = (
                t.get('landuse')
                if t.get('landuse') in LANDUSE
                else t.get('amenity')
                if t.get('amenity') in CIVIC
                else t.get('leisure')
                if t.get('leisure') in ('pitch', 'playground', 'stadium')
                else None
            )
            if c:
                poly('landcover', **{'class': c})
            if u:
                poly('landuse', **{'class': u})
            if t.get('leisure') in ('park', 'garden'):
                poly('landcover', **{'class': 'grass'})
            if t.get('leisure') == 'park' or t.get('leisure') == 'nature_reserve':
                poly(
                    'park',
                    **{'class': 'nature_reserve' if t['leisure'] == 'nature_reserve' else 'public_park'},
                )
    elif o.is_way():
        hw, rw, ww = t.get('highway'), t.get('railway'), t.get('waterway')
        if not (hw or rw or ww) or t.get('area') == 'yes':
            continue
        pts = [(n.lon, n.lat) for n in o.nodes if n.location.valid()]
        if len(pts) < 2 or not near(pts):
            continue
        p = {}
        br = (
            'bridge'
            if t.get('bridge', 'no') != 'no'
            else 'tunnel'
            if t.get('tunnel', 'no') not in ('no', 'building_passage')
            else None
        )
        if br:
            p['brunnel'] = br
        if hw:
            link = hw.endswith('_link')
            h = hw[:-5] if link else hw
            c = 'minor' if h in MINOR else 'path' if h in PATH else h if h in SAME else None
            if not c:
                continue
            p['class'] = c
            one = t.get('oneway')
            if link:
                p['ramp'] = 1
            if (
                one in ('yes', '1', 'true')
                or t.get('junction') == 'roundabout'
                or (h == 'motorway' and one != 'no')
            ):
                p['oneway'] = 1
            elif one == '-1':
                p['oneway'] = -1
            if t.get('surface') in UNPAVED:
                p['surface'] = 'unpaved'
            add('transportation', 'LineString', pts, p, o.id)
        elif rw in ('rail', 'light_rail', 'tram', 'subway'):
            add(
                'transportation',
                'LineString',
                pts,
                {**p, 'class': 'rail' if rw == 'rail' else 'transit'},
                o.id,
            )
        elif ww in ('river', 'canal', 'stream', 'drain', 'ditch'):
            add('waterway', 'LineString', pts, {**p, 'class': ww}, o.id)
json.dump(L, open(out, 'w'))
print({k: len(v) for k, v in L.items()}, '→', out)
