// Modelled parts: window frames, panes with rooms behind them, balconies, doors, shop fronts, things on roofs. Drawn straight from
// a list of places (DetailPlanner.cs). A part has a frame of its own: x to the right along the wall, y up from the floor of its
// storey, z out towards the street, 0 = the wall's face.
#ifndef WORLD_PARTS_INCLUDED
#define WORLD_PARTS_INCLUDED
#include "World.hlsl"

struct Part
{
    float3 at;
    float tall;
    float2 right;
    float wide, bay;
    uint tint;
    float seed, row;
    uint look; // layer of the façade + 64 x role + 256 x (how much shallower the room behind must be, 0 to 255)
};
StructuredBuffer<Part> _Parts;
float _First;   // where the parts of this kind begin in the list
float4 _Cell;   // the size it was modelled in, and 1 if these parts throw shadows

TEXTURE2D_ARRAY(_PartA);    SAMPLER(sampler_PartA); // the 16 surfaces of parts: square root of (shade / 4)
TEXTURE2D_ARRAY(_PartB);    SAMPLER(sampler_PartB); // bump right, bump up, roughness
TEXTURE2D_ARRAY(_PartC);    SAMPLER(sampler_PartC); // light that reaches it, metal
TEXTURE2D(_Wear);           SAMPLER(sampler_Wear);  // streaks, cracks, dirt, chips

// metres covered by one repeat of each surface (tools/blender/archkit/parts.py: SPAN)
static const float SPAN[16] = { 4, 4, 2, 2, 2, 2, 2, 2, 4, 2, 2, 2, 2.4, 2.4, 2, 2 };
static const float3 CLOTH[5] = { float3(0.42, 0.40, 0.36), float3(0.30, 0.29, 0.27), float3(0.20, 0.16, 0.12),
    float3(0.34, 0.33, 0.35), float3(0.38, 0.30, 0.22) };
#define SHOP 1
#define DOOR 2
#define ROOF 3

struct Corner
{
    float3 position : POSITION;
    float3 normal : NORMAL;
    float4 paint : COLOR;
    float2 surface : TEXCOORD0;
    float4 opening : TEXCOORD1; // left, right, bottom, top
};
struct Spot
{
    float4 positionCS : SV_POSITION;
    float3 positionWS : TEXCOORD0;
    float3 normalWS : TEXCOORD1;
    float3 at : TEXCOORD2;                          // metres in the part's own frame
    float3 surface : TEXCOORD3;                     // metres along the surface; metres above the ground of its building's foot
    nointerpolation float4 paint : TEXCOORD4;
    nointerpolation float4 opening : TEXCOORD5;
    nointerpolation float4 frame : TEXCOORD6;       // its right-hand side, its size
    nointerpolation float4 which : TEXCOORD7;       // bay, row, layer, role
    nointerpolation float4 tint : TEXCOORD8;        // w = seed
};

float3 Put(Corner v, Part p, out float3 q)
{
    q = v.position;
    if (q.z < 0.0) q.z *= 1.0 - (p.look >> 8) / 255.0;
    // neighbours overlap by a few millimetres: edges that only touch let single dots of the sky through
    if (((p.look >> 6) & 3) != ROOF) q.xy += (step(_Cell.xy - 0.001, q.xy) - step(q.xy, 0.001)) * 0.003;
    float2 N = float2(p.right.y, -p.right.x);
    return p.at + float3(p.right.x * q.x * p.wide + N.x * q.z, q.y * p.tall, p.right.y * q.x * p.wide + N.y * q.z);
}
float3 Turned(Corner v, Part p)
{
    float3 m = float3(v.normal.x / p.wide, v.normal.y / p.tall, v.normal.z);
    float2 N = float2(p.right.y, -p.right.x);
    return normalize(float3(p.right.x * m.x + N.x * m.z, m.y, p.right.y * m.x + N.y * m.z));
}

Spot PartVertex(Corner v, uint instance : SV_InstanceID)
{
    Part p = _Parts[(uint)_First + instance];
    float3 q;
    Spot o;
    o.positionWS = Put(v, p, q);
    o.positionCS = TransformWorldToHClip(o.positionWS);
    o.normalWS = Turned(v, p);
    float2 k = float2(p.wide, p.tall);
    float role = (p.look >> 6) & 3, layer = p.look & 63;
    o.at = float3(q.xy * k, q.z);
    o.paint = v.paint;
    o.opening = v.opening * k.xxyy;
    o.frame = float4(p.right, _Cell.xy * k);
    o.which = float4(p.bay, p.row, layer, role);
    o.tint = float4(uint3(p.tint, p.tint >> 8, p.tint >> 16) & 255, 0.0) / 128.0;
    o.tint.w = p.seed;
    // the pattern of a surface runs on from bay to bay and from storey to storey
    float3 n = abs(v.normal);
    float2 s = v.surface;
    if (n.x < 0.75) s.x = (s.x + p.bay * _Cell.x) * k.x;
    if (n.y < 0.75) s.y = (s.y + (role == ROOF ? 0.0 : p.row) * _Cell.y) * k.y;
    o.surface = float3(s + frac(p.seed * float2(0.37, 0.71)) * 4.0, (role == ROOF ? 20.0 : p.row * o.frame.w) + o.at.y);
    return o;
}

float Inside(float2 q, float4 o, float soft)
{
    float2 a = smoothstep(o.xz - soft, o.xz + soft, q) - smoothstep(o.yw - soft, o.yw + soft, q);
    return max(0.0, a.x) * max(0.0, a.y);
}
float3 Safe(float3 d)
{
    return float3(d.x < 0.0 ? min(d.x, -1e-4) : max(d.x, 1e-4), d.y < 0.0 ? min(d.y, -1e-4) : max(d.y, 1e-4),
        d.z < 0.0 ? min(d.z, -1e-4) : max(d.z, 1e-4));
}

/* The room behind a pane, without a single triangle: follow the look to the floor, a wall or a piece of furniture.
   p, d: place and direction in the part's frame. o: the opening. sun: what the sun brings through it, from the direction s.
   on, lamp: its lamps and their colour. sky: light of the sky outside. r, r2: numbers that make it this room and no other. */
float3 Room(Spot i, float3 d, float3 s, float3 sun, float3 sky, float on, float3 lamp, float r, float r2)
{
    float4 o = i.opening;
    bool office = i.which.z < 1.5;
    float group = 1.0, mine = 0.0;
    if (office)
    {
        group = 3.0 + floor(Hash(float2(i.which.y, i.tint.w)) * 5.0);
        mine = fmod(i.which.x, group);
    }
    float bay = i.frame.z, W = group * bay, H = i.frame.w, D = office ? 8.5 : 3.6 + 2.0 * r;
    d.z = min(d.z, -0.02);
    float3 q = float3(clamp(i.at.x + mine * bay, 0.07, W - 0.07), clamp(i.at.y, 0.14, H - 0.3), -0.02), e = 1.0 / Safe(d),
        T = (lerp(float3(0.06, 0.12, -D), float3(W - 0.06, H - 0.28, 0.0), step(0.0, d)) - q) * e;
    float t = min(T.x, min(T.y, T.z));
    float3 h = q + d * t, n, c, em = 0.0;
    float3 wall = office ? float3(0.60, 0.60, 0.58) : r < 0.3 ? float3(0.62, 0.57, 0.47) : r < 0.55 ? float3(0.60, 0.60, 0.58)
        : r < 0.75 ? float3(0.45, 0.50, 0.48) : r < 0.9 ? float3(0.55, 0.42, 0.34) : float3(0.33, 0.38, 0.45);
    if (t == T.y)
    {
        n = float3(0.0, -sign(d.y), 0.0);
        if (d.y < 0.0) // the floor
            c = office ? float3(0.15, 0.16, 0.18) * (0.85 + 0.3 * step(0.5, frac((h.x + h.z) * 0.5)))
                : lerp(float3(0.30, 0.18, 0.10), float3(0.42, 0.30, 0.19), r2) * (0.82 + 0.3 * Hash(floor(float2(h.x * 7.0, h.z * 0.7))));
        else
        {
            c = 0.68;
            if (office)
            {
                float2 l = abs(frac(float2(h.x / 1.8, h.z / 2.4)) - 0.5);
                em = lamp * on * 1.7 * step(l.x, 0.33) * step(l.y, 0.07);
            }
        }
    }
    else if (t == T.x)
    {
        n = float3(-sign(d.x), 0.0, 0.0);
        c = wall * 0.92;
    }
    else // the wall at the back, with a door, a picture or shelves
    {
        n = float3(0.0, 0.0, 1.0);
        c = wall;
        float x = h.x - W * (0.2 + 0.6 * r2);
        if (abs(x) < 0.45 && h.y < 2.15) c = lerp(float3(0.50, 0.47, 0.42), float3(0.24, 0.15, 0.09), step(0.5, r));
        x = h.x - W * (0.75 - 0.5 * r2);
        if (!office && max(abs(x) / 0.42, abs(h.y - 1.65) / 0.30) < 1.0) c = float3(0.12 + 0.3 * r, 0.16 + 0.2 * r2, 0.22);
        if (office && h.y < 2.0 && frac(h.x * 0.8 + r) < 0.55) c *= 0.45 + 0.4 * Hash(floor(float2(h.x * 14.0, h.y * 2.8)));
    }
    for (int k = 0; k < 2; k++) // a sofa and a cupboard, or a desk and its screen
    {
        float u = Hash(r * 31.0 + k * 7.7), v = Hash(r2 * 53.0 + k * 3.1);
        float3 a, m;
        if (office)
        {
            a = k == 0 ? float3(W * 0.5 - 0.6, 0.37, 0.40) : float3(W * 0.5 - 0.8, 0.62, 0.03);
            m = float3(W * 0.5, 0.12 + a.y, k == 0 ? -1.5 : -1.93);
        }
        else if (k == 0)
        {
            a = float3(0.55 + 0.45 * u, 0.34 + 0.12 * v, 0.42);
            m = float3(W * (0.25 + 0.5 * v), 0.12 + a.y, -1.0 - 1.1 * u);
        }
        else
        {
            a = float3(0.40 + 0.35 * u, 0.75 + 0.35 * v, 0.22);
            m = float3(W * (0.18 + 0.64 * u), 0.12 + a.y, -D + 0.23);
        }
        float3 A = (m - a - q) * e, B = (m + a - q) * e, L = min(A, B), M = max(A, B);
        float t0 = max(L.x, max(L.y, L.z)), t1 = min(M.x, min(M.y, M.z));
        if (t0 > 0.0 && t0 < t1 && t0 < t)
        {
            t = t0;
            h = q + d * t;
            n = t0 == L.x ? float3(-sign(d.x), 0.0, 0.0) : t0 == L.y ? float3(0.0, -sign(d.y), 0.0) : float3(0.0, 0.0, 1.0);
            c = office ? (k == 0 ? float3(0.42, 0.36, 0.28) : float3(0.24, 0.28, 0.33))
                : k == 0 ? CLOTH[(int)(u * 4.99)] * (n.y > 0.5 ? 1.2 : 0.9)
                : lerp(float3(0.26, 0.16, 0.09), float3(0.50, 0.48, 0.44), step(0.55, v));
            em = 0.0;
        }
    }
    float3 w = float3(office ? h.x : mine * bay + (o.x + o.y) * 0.5, (o.z + o.w) * 0.5, 0.0) - h;
    float dd = dot(w, w), open = clamp((o.y - o.x) * (o.w - o.z) * 0.55, 0.25, 1.6);
    float3 light = sky * open * (0.25 + 0.75 * max(0.0, dot(n, w) * rsqrt(dd))) * 0.85 / (1.0 + dd * 0.30)
        + sun * max(0.0, s.z) * open * 0.10 / (1.0 + dd * 0.16);
    if (s.z > 0.03) // the bright patch that the sun draws on the floor
    {
        float far = -h.z / s.z;
        float2 g = h.xy + s.xy * far;
        g.x = office ? g.x - bay * floor(g.x / bay) : g.x - mine * bay;
        light += sun * 0.75 * max(0.0, dot(n, s)) * Inside(g, o, 0.01 + far * 0.006);
    }
    float3 bulb = office ? float3(h.x, H - 0.3, h.z + 0.2) : float3(W * 0.5, H - 0.75, -D * 0.45), l = bulb - h;
    float ll = dot(l, l);
    light += lamp * on * (office ? 0.42 : 0.95 * (0.35 + 0.65 * max(0.0, dot(n, l) * rsqrt(ll))) / (1.0 + ll * 0.22));
    c = c * light + em;
    if (!office) // the lamp itself
    {
        float3 z = bulb - q;
        float far = dot(z, d);
        if (far > 0.0 && far < t + 0.1) c = lerp(c, lamp * on * 2.6 + 0.55 * sky * 0.25, smoothstep(0.17, 0.15, length(z - d * far)));
    }
    return c;
}

/* Far from the eye parts throw no shadows; the flat wall does that for them. Ask its shadow for the spot of that wall where the light
   comes in, not for a pane behind it. */
float3 ShadowSpot(Spot i, float3 N, float3 sun)
{
    if (_Cell.z > 0.5) return i.positionWS + normalize(i.normalWS) * (0.012 + 0.002 * length(i.positionWS - _WorldSpaceCameraPos));
    float towards = dot(sun, N);
    if (i.at.z < 0.0) return i.positionWS + (towards > 0.02 ? sun * min(3.0, -i.at.z / towards) : N * -i.at.z) + N * 0.06;
    return i.positionWS + N * max(0.0, 0.06 - i.at.z);
}

void PaneParts(Spot i, float3 N, float3 V, out float3 n, out float3 mirror, out float fr)
{
    float seed = i.tint.w;
    float2 cell = i.which.xy;
    bool tower = i.which.z < 0.5 && i.which.w != ROOF;
    // panes are never quite flat or straight
    n = normalize(N + (float3(Hash(cell * 2.0 + seed), Hash(cell * 2.7 + seed + 4.0), Hash(cell * 3.3 + seed + 8.0)) - 0.5) * 0.03);
    if (dot(n, V) < 0.0) n = -n;
    fr = Fresnel(tower ? 0.24 : 0.08, dot(n, V));
    mirror = PaneMirror(reflect(-V, n), n, cell, seed) * (tower ? lerp(1.0, i.tint.rgb, 0.6) : 1.0);
}

half4 PartFragment(Spot i, SIDE) : SV_Target
{
    if (!OUTSIDE) return Behind(normalize(i.normalWS), i.positionWS);
    int code = (int)(i.paint.a * 255.0 + 0.5), layer = code & 15, kind = code >> 5, role = (int)(i.which.w + 0.5);
    float3 paint = i.paint.rgb * i.paint.rgb, V = Toward(i.positionWS), N0 = normalize(i.normalWS);
    float2 cell = i.which.xy;
    float seed = i.tint.w, old = lerp(0.12, 1.0, Hash(seed * 0.37 + 2.0));
    bool roof = role == ROOF, office = !roof && i.which.z < 1.5, tower = !roof && i.which.z < 0.5;
    float3 R = float3(i.frame.x, 0.0, i.frame.y), W = float3(i.frame.y, 0.0, -i.frame.x), sun = _MainLightPosition.xyz;
    float3 s = float3(dot(sun, R), sun.y, dot(sun, W)); // the sun in the part's frame
    float fine = 1.0 - smoothstep(0.030, 0.075, length(fwidth(i.at))); // 1: a dot of the picture is smaller than 3 cm
    float on = roof ? 0.0 : LampOn(cell, seed, office, role == SHOP);
    float3 lamp = LampColour(cell, seed, office), spot = ShadowSpot(i, W, sun), sky = SkyLight(W);

    if (kind == 1) // a pane: what stands behind it is worked out here
    {
        float3 n, mirror;
        float fr;
        PaneParts(i, N0, V, n, mirror, fr);
        float4 o = i.opening.y > i.opening.x ? i.opening : float4(0.0, i.frame.z, 0.0, i.frame.w);
        i.opening = o;
        float r = paint.b, r2 = Hash(cell * 4.3 + seed), hide = 0.0;
        float3 cloth = 0.0, dark = float3(0.030, 0.038, 0.046) + float3(0.030, 0.032, 0.032) * r, back,
            light = s.z > 0.01 ? _MainLightColor.rgb * SunReaches(spot) : 0.0;
        float2 f = (i.at.xy - o.xz) / max(0.01, o.yw - o.xz);
        if (paint.r > 0.24) // blinds and curtains
        {
            float folds;
            if (paint.r < 0.5)
            {
                hide = step(0.85 - (paint.r - 0.25) * 3.2, f.y);
                folds = lerp(1.0, lerp(0.72, 1.06, smoothstep(0.0, 0.35, abs(frac(i.at.y * 22.0) - 0.5) * 2.0)), fine * step(0.35, paint.g));
            }
            else
            {
                float w = 0.1 + (paint.r - 0.5) * 1.5;
                hide = min(1.0, step(f.x, w) + step(1.0 - w, f.x));
                folds = lerp(1.0, 0.80 + 0.28 * sin(i.at.x * 46.0 + sin(i.at.x * 17.0) * 2.0), fine);
            }
            cloth = CLOTH[(int)(paint.g * 4.999)] * folds;
        }
        if (roof || (tower && o.w - o.z < 0.95)) back = 0.03 * sky; // no window: the end of a floor behind dark glass, or a skylight
        else
        {
            back = dark * (light * max(0.0, s.z) + sky * 1.1) + on * lamp * (dark * 1.9 + 0.13) * (tower ? 0.62 : 1.0);
            float3 d = float3(dot(-V, R), -V.y, dot(-V, W));
            if (fine > 0.0 && hide < 1.0) back = lerp(back, Room(i, d, s, light, sky, on, lamp, r, r2), fine);
            back = lerp(back, cloth * (light * max(0.0, s.z) * 0.8 + sky * 0.55 + lamp * on * 1.7), hide);
        }
        if (tower) back *= lerp(1.0, i.tint.rgb, 0.75) * 0.8;
        Skin g = NewSkin(0.0, 0.07 + 0.05 * Hash(cell + seed), n);
        g.open = 0.0;
        g.glow = back * (1.0 - fr) + mirror * fr;
        return half4(Hazed(Lit(g, i.positionWS, i.positionCS, spot), i.positionWS), 1.0);
    }

    float3 uv = float3(i.surface.xy / SPAN[layer], layer);
    float3 a = SAMPLE_TEXTURE2D_ARRAY(_PartA, sampler_PartA, uv.xy, uv.z).rgb, b = SAMPLE_TEXTURE2D_ARRAY(_PartB, sampler_PartB, uv.xy, uv.z).rgb;
    float2 c = SAMPLE_TEXTURE2D_ARRAY(_PartC, sampler_PartC, uv.xy, uv.z).rg;
    float3 colour = paint * 4.0 * a * a * ((code & 16) != 0 ? i.tint.rgb : 1.0);
    float rough = b.b, open = c.r, high = i.surface.z;
    float4 wear = SAMPLE_TEXTURE2D(_Wear, sampler_Wear, i.surface.xy * 0.25), wide = SAMPLE_TEXTURE2D(_Wear, sampler_Wear, i.surface.yx * 0.071 + 0.3);
    if (kind == 0 && !roof) // what the years do: rain draws streaks, plaster cracks and comes off, dirt gathers at the foot
    {
        bool wall = layer < 4 || layer == 6 || layer == 9;
        float k = old * (wall ? 1.0 : 0.45);
        colour *= 1.0 - k * (0.30 * wear.r * (0.4 + 0.6 * wide.b) + 0.26 * wear.b * wide.b + (wall ? 0.30 * wear.g * smoothstep(0.45, 0.8, old) : 0.0));
        if (layer < 2)
            colour = lerp(colour, float3(0.33, 0.30, 0.26) * (0.8 + 0.4 * wide.b),
                smoothstep(0.45, 0.6, wear.a * wide.b * 1.7) * smoothstep(0.55, 0.95, old) * 0.85);
        else if (layer == 3 || layer == 14)
            colour = lerp(colour, float3(0.20, 0.21, 0.12), smoothstep(0.4, 0.8, wear.a) * 0.35 * old);
        colour *= lerp(0.80, 1.0, smoothstep(0.0, 6.0, high)) * lerp(0.72, 1.0, smoothstep(-0.05, 0.35 + 0.5 * wide.b, high));
        rough = clamp(rough + 0.12 * k * wear.b, 0.04, 1.0);
    }
    if (i.at.z < -0.012 && i.opening.y > i.opening.x) // inside an opening: darker the deeper it is and near its edges
    {
        float deep = i.at.z * 2.0 / min(i.opening.y - i.opening.x, i.opening.w - i.opening.z);
        float2 e = min(i.at.xy - i.opening.xz, i.opening.yw - i.at.xy);
        open *= lerp(0.34, 1.0, 1.0 / (1.0 + deep * deep * 1.3)) * lerp(0.72, 1.0, smoothstep(0.0, 0.10, min(e.x, e.y) + 0.03));
    }
    float2 bump = (b.rg * 2.0 - 1.0) * (1.0 - smoothstep(0.02, 0.16, length(fwidth(i.surface.xy))));
    Skin p = NewSkin(colour, rough, Bumped(N0, bump, i.positionWS, i.surface.xy));
    p.metal = c.g;
    p.open = kind == 4 ? 0.0 : open;
    p.mirror = SkyAt(reflect(-V, p.normal), rough * 5.0);
    if (kind == 3) // a lamp
        p.glow = paint * (i.at.z < 0.0 || role == SHOP ? lerp(1.1, 2.2 * max(on, 0.25), _WorldNight) : lerp(0.12, 2.2, _WorldNight));
    else if (kind == 4) // inside a shop or a hall
    {
        float deep = max(0.0, -i.at.z);
        p.glow = colour * (sky * 0.9 / (1.0 + deep * deep * 0.12) + float3(1.0, 0.86, 0.66) * (1.0 - _WorldNight) * 0.16
            + lamp * _WorldNight * (role == SHOP ? on * 0.85 + 0.03 : 0.42));
    }
    else
        p.glow = _WorldNight * colour * (float3(1.0, 0.66, 0.38) * 0.26 * exp(-high / 8.0) * (roof ? 0.0 : 1.0) + float3(0.050, 0.043, 0.052));
    return half4(Hazed(Lit(p, i.positionWS, i.positionCS, spot), i.positionWS), 1.0);
}

// Panes that one can see through: shop windows, glass doors, railings.
half4 PaneFragment(Spot i) : SV_Target
{
    float3 n, mirror, V = Toward(i.positionWS), W = float3(i.frame.y, 0.0, -i.frame.x);
    float fr;
    PaneParts(i, normalize(i.normalWS), V, n, mirror, fr);
    Skin g = NewSkin(0.0, 0.07, n);
    g.open = 0.0;
    float alpha = min(1.0, fr + 0.05);
    float3 c = Lit(g, i.positionWS, i.positionCS, ShadowSpot(i, W, _MainLightPosition.xyz)) + mirror * fr;
    return half4(Hazed(c / alpha, i.positionWS), alpha);
}

float4 PartShadowVertex(Corner v, uint instance : SV_InstanceID) : SV_POSITION
{
    Part p = _Parts[(uint)_First + instance];
    float3 q;
    return ShadowClip(Put(v, p, q), 0.0); // as with whole walls (WorldWalls.hlsl)
}
half4 PartShadowFragment() : SV_Target { return 0; }

struct Thin
{
    float4 positionCS : SV_POSITION;
    float3 normalWS : TEXCOORD0;
};
Thin PartDepthVertex(Corner v, uint instance : SV_InstanceID)
{
    Part p = _Parts[(uint)_First + instance];
    float3 q;
    Thin o;
    o.positionCS = TransformWorldToHClip(Put(v, p, q));
    o.normalWS = Turned(v, p);
    return o;
}
half PartDepthFragment(Thin i) : SV_Target { return i.positionCS.z; }
half4 PartNormalsFragment(Thin i, SIDE) : SV_Target { return PackedNormal(normalize(OUTSIDE ? i.normalWS : -i.normalWS)); }
#endif
