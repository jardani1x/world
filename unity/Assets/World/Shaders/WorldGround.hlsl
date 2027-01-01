// Bare ground, what is painted on it (roads, paths, parks) and water.
#ifndef WORLD_GROUND_INCLUDED
#define WORLD_GROUND_INCLUDED
#include "World.hlsl"

TEXTURE2D(_Kinds);  SAMPLER(sampler_Kinds); // of one tile: grass, earth, paving
float4 _Tile;       // its middle (x, z), 1 / its size

// metres covered by one repeat of the layers 16 to 23: asphalt, paving, grass, scrub, soil, ballast, water, canopy
static const float GROUND_SPAN[8] = { 10, 4, 18, 18, 14, 6, 24, 36 };
#define ASPHALT 16
#define PAVING 17
#define GRASS 18
#define SCRUB 19
#define SOIL 20
#define WATER 22

struct Spot
{
    float4 positionCS : SV_POSITION;
    float3 positionWS : TEXCOORD0;
    float3 normalWS : TEXCOORD1;
    float3 road : TEXCOORD2;                    // metres along, across, half its width
    nointerpolation float4 look : TEXCOORD3;    // layer, opacity, kind of road (+ 16 = one way), seed
};

float3 Colour(float2 p, int layer)
{
    return SAMPLE_TEXTURE2D_ARRAY(_WallA, sampler_WallA, p / GROUND_SPAN[layer - 16], layer).rgb;
}
float2 Relief(float2 p, int layer)
{
    return SAMPLE_TEXTURE2D_ARRAY(_WallB, sampler_WallB, p / GROUND_SPAN[layer - 16], layer).rg * 2.0 - 1.0;
}
// a second, larger copy hides that a picture repeats
float3 Natural(float2 p, int layer, float much) { return lerp(Colour(p, layer), Colour(p.yx * 0.273 + 3.7, layer), much); }
float Shade(float3 c) { return dot(c, float3(0.3, 0.55, 0.15)); }
float Street(float along) // light of the street lamps, every 34 m
{
    float s = along - 34.0 * floor(along / 34.0) - 17.0;
    return exp(-s * s / 70.0);
}

// ---- bare ground ----

struct LandCorner
{
    float3 position : POSITION;
    float3 normal : NORMAL;
};
Spot LandVertex(LandCorner v)
{
    Spot o = (Spot)0;
    o.positionWS = TransformObjectToWorld(v.position);
    o.positionCS = TransformWorldToHClip(o.positionWS);
    o.normalWS = v.normal;
    return o;
}
// Past the edge of the map (_Tile.z = 0) nobody knows what is there: made-up fields, so that the land does not look like a carpet.
// Returns the tint; what grows there goes into `kind`.
float3 Field(float2 p, inout float3 kind)
{
    float2 q = float2(p.x * 0.94 + p.y * 0.34, p.y * 0.94 - p.x * 0.34);
    float row = floor(q.y / 210.0), wide = 190.0 + 260.0 * Hash(row + 0.5);
    q.x += 900.0 * Hash(row + 7.5);
    float2 cell = float2(floor(q.x / wide), row), at = float2(q.x - cell.x * wide, q.y - row * 210.0);
    float what = Hash(cell + 3.0), shade = Hash(cell + 91.0);
    float3 tint = lerp(0.8, 1.15, shade);
    kind = float3(0.70, 0.30, 0.0);
    if (what > 0.90) { kind = float3(0.2, 0.8, 0.0); tint *= float3(0.52, 0.47, 0.42); }           // ploughed
    else if (what > 0.78) { kind = float3(0.35, 0.65, 0.0); tint *= float3(0.72, 0.68, 0.42); }    // ripe
    else if (what > 0.50) tint *= float3(0.78, 0.88, 0.85);                                        // sown
    float2 edge = min(at, float2(wide, 210.0) - at), dot_ = fwidth(q) + 0.5;
    float ditch = max(1.0 - smoothstep(1.5, 1.5 + dot_.x, edge.x), 1.0 - smoothstep(1.5, 1.5 + dot_.y, edge.y));
    return tint * (1.0 - 0.55 * ditch * min(1.0, 5.0 / max(dot_.x, dot_.y)));
}

half4 LandFragment(Spot i) : SV_Target
{
    float2 p = i.positionWS.xz;
    float far = length(i.positionWS - _WorldSpaceCameraPos);
    // patches of three sizes, from the pictures themselves
    float big = Shade(Colour(p * 0.031, GRASS)) * 2.6, mid = Shade(Colour(p.yx * 0.13, SOIL)) * 1.6;
    float2 wobble = Relief(p * 0.17, SOIL) * 5.0;
    float3 kind = SAMPLE_TEXTURE2D(_Kinds, sampler_Kinds, (p + wobble - _Tile.xy) * _Tile.z + 0.5).rgb, tint = 1.0;
    if (_Tile.z == 0.0) tint = Field(p, kind);
    float3 grass = lerp(Natural(p, GRASS, 0.35), Natural(p, SCRUB, 0.35), saturate(big - 0.55) * 0.9),
        soil = Natural(p, SOIL, 0.4), paving = Natural(p, PAVING, 0.15);
    // blades and crumbs for whoever stands on it: a small copy whose colour is taken out, so that only its detail is added
    float near = 1.0 - smoothstep(6.0, 30.0, far);
    if (near > 0.0)
    {
        float3 fine = float3(Shade(Colour(p.yx * 4.3, GRASS)) / 0.125, Shade(Colour(p * 3.7, SOIL)) / 0.355, 1.0);
        fine = lerp(1.0, clamp(fine, 0.45, 1.8), near * 0.75);
        grass *= fine.x;
        soil *= fine.y;
    }
    // the higher surface wins, so that borders follow tufts and stones and not the dots of the map
    float3 h = kind + float3(Shade(grass) * 0.6 + big * 0.12, Shade(soil) * 0.35 + mid * 0.12 - 0.05, Shade(paving) * 0.2 - 0.02);
    float top = max(h.x, max(h.y, h.z));
    float3 b = max(h - top + 0.12, 0.0);
    b /= dot(b, 1.0);
    float3 c = (grass * b.x + soil * b.y + paving * b.z) * tint * lerp(0.82, 1.16, saturate(big * 0.7 + mid * 0.3));
    float2 n = (Relief(p, GRASS) * b.x + Relief(p, SOIL) * b.y + Relief(p, PAVING) * b.z) * (1.0 - smoothstep(60.0, 400.0, far));
    n += Relief(p.yx * 4.3, GRASS).yx * b.x * near;
    Skin s = NewSkin(c, 0.95, normalize(i.normalWS + float3(n.x, 0.0, n.y) * 0.7));
    s.glow = _WorldNight * c * float3(1.0, 0.70, 0.42) * 0.10;
    return half4(Hazed(Lit(s, i.positionWS, i.positionCS), i.positionWS), 1.0);
}
float4 LandShadowVertex(LandCorner v) : SV_POSITION { return ShadowClip(TransformObjectToWorld(v.position), v.normal); }
half4 LandShadowFragment() : SV_Target { return 0; }
half LandDepthFragment(Spot i) : SV_Target { return i.positionCS.z; }
half4 LandNormalsFragment(Spot i) : SV_Target { return PackedNormal(normalize(i.normalWS)); }

// ---- paint ----

struct PaintCorner
{
    float3 position : POSITION;
    float4 look : COLOR;
    float3 road : TEXCOORD0;
};
// Paint lies in the ground's own surface. Seen from a hair nearer it wins against it, at every distance and on every platform.
float4 Above(float3 positionWS) { return TransformWorldToHClip(lerp(positionWS, _WorldSpaceCameraPos, 0.0015)); }

Spot PaintVertex(PaintCorner v)
{
    Spot o;
    o.positionWS = TransformObjectToWorld(v.position);
    o.positionCS = Above(o.positionWS);
    o.normalWS = float3(0, 1, 0);
    o.road = v.road;
    o.look = round(v.look * 255.0);
    return o;
}
// a painted line, soft at its edges and fainter where it is thinner than a dot of the picture
float Line(float x, float wide)
{
    float f = max(fwidth(x), 0.012);
    return (1.0 - smoothstep(wide - f, wide + f, abs(x))) * min(1.0, wide * 2.2 / f);
}
half4 PaintFragment(Spot i) : SV_Target
{
    int layer = (int)i.look.x, kind = (int)i.look.z & 15;
    bool oneWay = i.look.z > 15.5;
    float2 p = i.positionWS.xz;
    float along = i.road.x, across = i.road.y, half_ = i.road.z, far = length(i.positionWS - _WorldSpaceCameraPos), rough = 0.92, side = abs(across);
    float3 c = Natural(p, layer, layer == PAVING ? 0.12 : 0.3), glow = 0.0;
    if (kind > 0 && kind < 6) // a carriageway: worn wheel tracks, dirt at the kerb, painted lines
    {
        c *= lerp(0.88, 1.07, 0.5 + 0.5 * cos(across / max(1.6, half_ * 0.5) * 3.1416));
        c *= 1.0 - 0.30 * smoothstep(half_ - 0.9, half_ - 0.2, side);
        float paint = 0.0, dashes = step(0.42, frac(along / 9.0)), worn = 0.62 + 0.38 * Hash(floor(float2(along * 2.0, across * 6.0)));
        if (kind == 3) paint = oneWay ? 0.0 : Line(across, 0.07) * dashes;
        if (kind == 4)
        {
            paint = oneWay ? Line(across, 0.07) * dashes : max(Line(across - 0.16, 0.06), Line(across + 0.16, 0.06));
            paint = max(paint, Line(side - half_ + 0.45, 0.07));
            if (!oneWay) paint = max(paint, Line(side - half_ * 0.5, 0.06) * dashes * step(4.4, half_));
        }
        if (kind == 5)
        {
            paint = Line(side - half_ + 0.9, 0.09);
            paint = max(paint, Line(side - (half_ - 0.9) / 3.0, 0.08) * dashes);
            if (!oneWay) paint = max(paint, max(Line(across - 0.35, 0.07), Line(across + 0.35, 0.07)));
        }
        c = lerp(c, float3(0.74, 0.73, 0.69), paint * worn * 0.85);
        rough = lerp(0.88, 0.6, paint);
        if (kind < 5) // kerb stones, a metre long, with the gutter's shadow in front of them
        {
            float kerb = smoothstep(half_ - 0.20, half_ - 0.17, side) * (1.0 - smoothstep(0.02, 0.12, fwidth(side))), joint = Line(frac(along) - 0.5, 0.012);
            c = lerp(c, float3(0.40, 0.39, 0.37) * (0.85 + 0.25 * Hash(floor(along + 0.5) + i.look.w)) * (1.0 - 0.45 * joint), kerb);
            c *= 1.0 - 0.45 * smoothstep(half_ - 0.26, half_ - 0.21, side) * (1.0 - smoothstep(half_ - 0.20, half_ - 0.17, side));
        }
        glow = float3(1.0, 0.66, 0.36) * (0.10 + 0.95 * Street(along)) * (kind > 1 ? 1.15 : 0.7);
    }
    else if (kind == 6) // rails on their sleepers
    {
        c = lerp(c, float3(0.17, 0.14, 0.12), step(0.55, frac(along / 0.65)) * step(side, 1.25) * 0.8);
        float rail = max(Line(across - 0.72, 0.05), Line(across + 0.72, 0.05));
        c = lerp(c, float3(0.52, 0.50, 0.48), rail);
        rough = lerp(rough, 0.35, rail);
    }
    else if (layer == PAVING) glow = float3(1.0, 0.70, 0.42) * 0.22;
    float2 n = Relief(p, layer) * (1.0 - smoothstep(100.0, 500.0, far));
    Skin s = NewSkin(c, rough, normalize(float3(n.x, 1.4, n.y)));
    s.mirror = SkyAt(reflect(-Toward(i.positionWS), s.normal), 4.0);
    s.glow = c * glow * _WorldNight;
    return half4(Hazed(Lit(s, i.positionWS, i.positionCS), i.positionWS), i.look.y / 255.0);
}

// ---- water ----

Spot WaterVertex(LandCorner v)
{
    Spot o = (Spot)0;
    o.positionWS = TransformObjectToWorld(v.position);
    o.positionCS = Above(o.positionWS);
    o.normalWS = float3(0, 1, 0);
    return o;
}
half4 WaterFragment(Spot i) : SV_Target
{
    float2 p = i.positionWS.xz, t = _Time.y * float2(0.35, 0.22);
    float3 V = Toward(i.positionWS);
    float far = length(i.positionWS - _WorldSpaceCameraPos);
    float2 a = SAMPLE_TEXTURE2D_ARRAY(_WallB, sampler_WallB, (p + t * 3.0) / 24.0, WATER).rg * 2.0 - 1.0,
        b = SAMPLE_TEXTURE2D_ARRAY(_WallB, sampler_WallB, (p.yx - t * 2.0) / 67.0, WATER).rg * 2.0 - 1.0,
        c = SAMPLE_TEXTURE2D_ARRAY(_WallB, sampler_WallB, (p - t) / 173.0, WATER).rg * 2.0 - 1.0;
    float2 n = a * 0.35 * (1.0 - smoothstep(200.0, 900.0, far)) + b * 0.35 * (1.0 - smoothstep(700.0, 3000.0, far)) + c * 0.4;
    float3 N = normalize(float3(n.x * 0.36, 1.0, n.y * 0.36)), R = reflect(-V, N);
    R.y = abs(R.y) + 0.02;
    Skin s = NewSkin(lerp(float3(0.018, 0.040, 0.040), float3(0.036, 0.060, 0.050), 0.5 + 0.5 * c.x) * 1.6, 0.06, N);
    // near the bank the water mirrors what stands there, not the sky
    float3 sky = SkyAt(R, 0.0);
    s.glow = lerp(dot(sky, 0.333), sky, 0.6) * Fresnel(0.02, dot(N, V)) * 0.9;
    return half4(Hazed(Lit(s, i.positionWS, i.positionCS), i.positionWS), 1.0);
}
#endif
