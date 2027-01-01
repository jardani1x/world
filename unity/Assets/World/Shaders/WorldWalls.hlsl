// Walls and roofs with pictures of windows on them: what a city looks like from some way off.
#ifndef WORLD_WALLS_INCLUDED
#define WORLD_WALLS_INCLUDED
#include "World.hlsl"

// for every wall: height of a row; rows that parts have taken over (+ 1000: these throw shadows), -1 = all of them, -2 = all, with shadows
StructuredBuffer<float2> _Given;

struct Corner
{
    float3 position : POSITION;
    float3 normal : NORMAL;
    float4 tint : COLOR;
    float2 uv : TEXCOORD0;
    float4 look : TEXCOORD1; // layer, layer of the ground floor (255 = none), seed, 1 = roof
    float wall : TEXCOORD2; // its number + 1, below zero at its foot; 0 = none, a roof for example
};
struct Spot
{
    float4 positionCS : SV_POSITION;
    float3 positionWS : TEXCOORD0;
    float3 normalWS : TEXCOORD1;
    float2 uv : TEXCOORD2;
    nointerpolation float4 look : TEXCOORD3;
    float4 tint : TEXCOORD4; // w = metres above its foot
};

// The foot of a wall goes up by the rows that modelled parts have taken.
float3 MakeWay(Corner v, bool shadow, out float2 uv, out float up)
{
    uv = v.uv;
    float3 p = v.position;
    up = v.wall < 0.0 ? 0.0 : 6.0;
    if (v.wall < 0.0)
    {
        float2 given = _Given[(uint)(-v.wall - 0.5)];
        float rows = given.y > 999.0 ? given.y - 1000.0 : shadow ? 0.0 : max(given.y, 0.0);
        p.y += rows * given.x;
        uv.y += rows;
        up = rows * given.x;
    }
    return TransformObjectToWorld(p);
}

bool Gone(Corner v, bool shadow)
{
    return v.wall != 0.0 && _Given[(uint)(abs(v.wall) - 0.5)].y < (shadow ? -1.5 : -0.5);
}
static const float4 NOWHERE = float4(0, 0, -1, -1); // behind the eye, all corners in one place

Spot WallVertex(Corner v)
{
    Spot o;
    float up;
    o.positionWS = MakeWay(v, false, o.uv, up);
    o.positionCS = Gone(v, false) ? NOWHERE : TransformWorldToHClip(o.positionWS);
    o.normalWS = TransformObjectToWorldNormal(v.normal);
    o.look = round(v.look * 255.0);
    o.tint = float4(v.tint.rgb * 1.9921875, up);
    return o;
}

half4 WallFragment(Spot i, SIDE) : SV_Target
{
    if (!OUTSIDE) return Behind(normalize(i.normalWS), i.positionWS);
    float layer = i.look.x, seed = i.look.z;
    bool roof = i.look.w > 0.5, tower = layer < 0.5, office = layer < 1.5, sheet = layer == 7.0 || layer == 14.0;
    bool shop = !roof && i.look.y < 100.0 && i.uv.y < 1.0;
    float k = roof ? 1.0 : 0.25;
    float2 cell = roof ? 0.0 : floor(i.uv), gx = ddx(i.uv) * k, gy = ddy(i.uv) * k;
    float slice = shop ? i.look.y : layer;
    float3 a = SAMPLE_TEXTURE2D_ARRAY_GRAD(_WallA, sampler_WallA, i.uv * k, slice, gx, gy).rgb,
        b = SAMPLE_TEXTURE2D_ARRAY_GRAD(_WallB, sampler_WallB, i.uv * k, slice, gx, gy).rgb;
    float3 N = normalize(i.normalWS), V = Toward(i.positionWS);
    float wide = length(fwidth(i.uv)), pane = roof ? 0.0 : b.b * (1.0 - smoothstep(0.9, 3.0, wide) * 0.35);

    // every window differs a little: brighter or darker rooms, some blinds
    float r = Hash(cell + seed * 1.7);
    float3 glass = a * lerp(tower ? 0.85 : 0.55, tower ? 1.12 : 1.25, r) + float3(0.012, 0.016, 0.020);
    if (tower) glass = lerp(glass, glass * i.tint.rgb, 0.75);
    float3 plain = a * i.tint.rgb * (roof ? 1.0 : lerp(0.80, 1.0, smoothstep(0.0, 6.0, i.tint.w)));

    float2 bump = (b.rg * 2.0 - 1.0) * (1.0 - pane * 0.9) * (1.0 - smoothstep(0.12, 0.7, wide));
    // panes are never perfectly flat: this breaks up the sky in them
    bump += pane * (float2(Hash(cell * 2.0 + seed), Hash(cell * 2.7 + seed + 4.0)) - 0.5) * 0.035;
    N = Bumped(N, bump, i.positionWS, i.uv);

    Skin s = NewSkin(lerp(plain, 0.02, pane), lerp(sheet ? 0.42 : 0.86, 0.07 + 0.05 * Hash(cell + seed), pane), N);
    s.metal = sheet ? 0.35 * (1.0 - pane) : 0.0;
    float3 R = reflect(-V, N);
    s.mirror = SkyAt(R, s.rough * 5.0);

    // glass: the room behind it, and what it mirrors
    float fr = Fresnel(tower ? 0.24 : 0.09, dot(N, V)), on = LampOn(cell, seed, office, shop);
    float3 lamp = LampColour(cell, seed, office), mirror = PaneMirror(R, normalize(i.normalWS), cell, seed);
    if (tower) mirror *= lerp(1.0, i.tint.rgb, 0.6);
    float3 behind = glass * (SkyLight(normalize(i.normalWS)) * 1.1 + _MainLightColor.rgb * 0.10) + on * lamp * (a * 1.9 + 0.13) * (tower ? 0.62 : 1.0);
    s.mirror = lerp(s.mirror, 0.0, pane);
    s.glow = pane * (behind * (1.0 - fr) + mirror * fr);
    // at night street lamps wash up the lower walls
    s.glow += _WorldNight * plain * (1.0 - pane)
        * ((roof ? 0.0 : 1.0) * float3(1.0, 0.66, 0.38) * 0.26 * exp(-i.tint.w / 8.0) + float3(0.050, 0.043, 0.052));
    // … and so the wall looks for its shadow a little in front of itself, further where the dots of the shadow are larger
    float3 before = i.positionWS + normalize(i.normalWS) * (0.02 + 0.003 * length(i.positionWS - _WorldSpaceCameraPos));
    return half4(Hazed(Lit(s, i.positionWS, i.positionCS, before), i.positionWS), 1.0);
}

float4 WallShadowVertex(Corner v) : SV_POSITION
{
    float2 uv;
    float up;
    float3 p = MakeWay(v, true, uv, up);
    // not pushed in along its normal, as pipelines like to do: walls and roof would part at every edge and let light through
    return Gone(v, true) ? NOWHERE : ShadowClip(p, 0.0);
}
half4 WallShadowFragment() : SV_Target { return 0; }

struct Thin
{
    float4 positionCS : SV_POSITION;
    float3 normalWS : TEXCOORD0;
};
Thin WallDepthVertex(Corner v)
{
    Thin o;
    float2 uv;
    float up;
    o.positionCS = Gone(v, false) ? NOWHERE : TransformWorldToHClip(MakeWay(v, false, uv, up));
    o.normalWS = TransformObjectToWorldNormal(v.normal);
    return o;
}
half WallDepthFragment(Thin i) : SV_Target { return i.positionCS.z; }
half4 WallNormalsFragment(Thin i, SIDE) : SV_Target { return PackedNormal(normalize(OUTSIDE ? i.normalWS : -i.normalWS)); }
#endif
