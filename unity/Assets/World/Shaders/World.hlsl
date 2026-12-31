// Light, air and small tools that all shaders of the city share. Metres, x east, y up, z north.
//
// The sun and all lamps come from the render pipeline (UniversalFragmentPBR), so lights that you add to the scene work. The light of
// the sky is the city's own (CitySky.cs): parts and trees are drawn straight from buffers, and for those Unity hands over neither
// light probes nor reflections that one could count on.
#ifndef WORLD_INCLUDED
#define WORLD_INCLUDED

#define _ENVIRONMENTREFLECTIONS_OFF 1
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

float _WorldNight;          // 0 = day, 1 = night
float _WorldHaze;           // how thick the air is, per metre
float _WorldClouds;         // 0 to 1
float4 _WorldAmbient[6];    // light of the sky on surfaces facing east, west, up, down, north, south
float4 _WorldSun;           // towards the real sun, also when it is down
float4 _WorldMoon;          // towards the moon; w = how much of it is lit
TEXTURE2D(_WorldSky);       SAMPLER(sampler_WorldSky);

TEXTURE2D_ARRAY(_WallA);    SAMPLER(sampler_WallA); // the 27 surfaces seen from afar: colour
TEXTURE2D_ARRAY(_WallB);    SAMPLER(sampler_WallB); // bump right, bump up, glass

float Hash(float n) { return frac(sin(n * 12.9898) * 43758.5453); }
float Hash(float2 p)
{
    float3 q = frac(p.xyx * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return frac((q.x + q.y) * q.z);
}

float3 Toward(float3 positionWS) { return normalize(_WorldSpaceCameraPos - positionWS); }

// ---- the sky ----

float3 SkyAt(float3 d, float lod)
{
    float2 uv = float2(atan2(d.x, d.z) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
    return SAMPLE_TEXTURE2D_LOD(_WorldSky, sampler_WorldSky, uv, lod).rgb;
}

float3 SkyLight(float3 n)
{
    float3 q = n * n;
    return q.x * _WorldAmbient[n.x < 0.0 ? 1 : 0].rgb + q.y * _WorldAmbient[n.y < 0.0 ? 3 : 2].rgb
        + q.z * _WorldAmbient[n.z < 0.0 ? 5 : 4].rgb;
}

// Far things fade to the colour of the horizon behind them, so that a city has no edge.
float3 Hazed(float3 colour, float3 positionWS)
{
    float3 d = positionWS - _WorldSpaceCameraPos;
    float far = length(d) * _WorldHaze;
    d.y = 0.0;
    float3 horizon = SkyAt(normalize(float3(d.x, length(d) * 0.045 + 1e-4, d.z)), 2.0);
    return lerp(horizon, colour, exp(-far * far));
}

// ---- surfaces ----

struct Skin
{
    float3 albedo;
    float metal, rough;
    float3 normal;
    float3 glow;    // light it gives itself
    float open;     // how much of the sky it sees, 0 to 1
    float3 mirror;  // what it reflects
};

Skin NewSkin(float3 albedo, float rough, float3 normal)
{
    Skin s;
    s.albedo = albedo;
    s.metal = 0.0;
    s.rough = rough;
    s.normal = normal;
    s.glow = 0.0;
    s.open = 1.0;
    s.mirror = 0.0;
    return s;
}

float Occlusion(float4 positionCS)
{
    return GetScreenSpaceAmbientOcclusion(GetNormalizedScreenSpaceUV(positionCS)).indirectAmbientOcclusion;
}

float SunReaches(float3 positionWS)
{
#if defined(_MAIN_LIGHT_SHADOWS) || defined(_MAIN_LIGHT_SHADOWS_CASCADE)
    return GetMainLight(TransformWorldToShadowCoord(positionWS), positionWS, half4(1, 1, 1, 1)).shadowAttenuation;
#else
    return 1.0;
#endif
}

// shadowAt: the spot whose shadow counts, mostly the place itself
float3 Lit(Skin s, float3 positionWS, float4 positionCS, float3 shadowAt)
{
    InputData i = (InputData)0;
    i.positionWS = positionWS;
    i.positionCS = positionCS;
    i.normalWS = s.normal;
#if defined(UNITY_EXPOSURE_FUNCTIONS_INCLUDED) // Unity 6.7 and later
    i.geometricNormalWS = s.normal;
    i.preExposureMultiplier = 1.0;
#endif
    i.viewDirectionWS = Toward(positionWS);
    i.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(positionCS);
    i.shadowMask = half4(1, 1, 1, 1);
#if defined(_MAIN_LIGHT_SHADOWS) || defined(_MAIN_LIGHT_SHADOWS_CASCADE)
    i.shadowCoord = TransformWorldToShadowCoord(shadowAt);
#endif

    SurfaceData d = (SurfaceData)0;
    d.albedo = s.albedo;
    d.metallic = s.metal;
    d.smoothness = 1.0 - s.rough;
    d.normalTS = half3(0, 0, 1);
    d.occlusion = 0.0; // leaves out the pipeline's own sky
    d.alpha = 1.0;
    float3 c = UniversalFragmentPBR(i, d).rgb;

    float open = s.open * Occlusion(positionCS), nv = saturate(dot(s.normal, i.viewDirectionWS));
    float3 f0 = lerp(0.04, s.albedo, s.metal);
    // how much a rough surface mirrors (Karis, "Physically based shading on mobile")
    float4 r = s.rough * float4(-1.0, -0.0275, -0.572, 0.022) + float4(1.0, 0.0425, 1.04, -0.04);
    float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
    float3 shine = f0 * (-1.04 * a + r.z) + (1.04 * a + r.w);
    c += s.albedo * (1.0 - s.metal) * SkyLight(s.normal) * open + s.mirror * shine * lerp(0.3, 1.0, open) * saturate(s.open * 4.0);
    return c + s.glow;
}
float3 Lit(Skin s, float3 positionWS, float4 positionCS) { return Lit(s, positionWS, positionCS, positionWS); }

// Bump n (right, up) on a surface with normal N, whose picture runs along `uv`. Works on every platform, whichever way its picture is up.
float3 Bumped(float3 N, float2 n, float3 positionWS, float2 uv)
{
    float3 dx = ddx(positionWS), dy = ddy(positionWS), px = cross(dy, N), py = cross(N, dx);
    float2 ux = ddx(uv), uy = ddy(uv);
    float side = dot(dx, px) < 0.0 ? -1.0 : 1.0;
    float3 T = (px * ux.x + py * uy.x) * side, B = (px * ux.y + py * uy.y) * side;
    float k = rsqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
    return normalize((T * n.x + B * n.y) * k + N * sqrt(saturate(1.0 - dot(n, n))));
}

// The inner side of a wall, a roof or a part. Under the eaves these are boards; from above it is the edge of a flat roof; through a
// chink it is a dark house, where one would else look at the sky behind. N: the way the outer side faces.
half4 Behind(float3 N, float3 positionWS)
{
    float3 c = N.y > 0.15 ? float3(0.24, 0.19, 0.14) * SkyLight(-N)
        : lerp(0.02, 0.26, smoothstep(0.0, 1.5, _WorldSpaceCameraPos.y - positionWS.y)) * SkyLight(-N);
    return half4(Hazed(c, positionWS), 1.0);
}
#define SIDE FRONT_FACE_TYPE side : FRONT_FACE_SEMANTIC
#define OUTSIDE IS_FRONT_VFACE(side, true, false)

// ---- lit windows; walls near and far must agree on them ----

float3 LampColour(float2 cell, float seed, bool office)
{
    float warm = Hash(cell * 1.9 + seed * 2.0);
    float3 c = warm < 0.55 ? float3(1.0, 0.66, 0.34) : warm < 0.82 ? float3(1.0, 0.82, 0.58) : float3(0.80, 0.90, 1.0);
    return office ? lerp(c, float3(0.98, 0.93, 0.82), 0.6) : c;
}
float LampOn(float2 cell, float seed, bool office, bool shop)
{
    // offices light whole stretches of a floor
    float2 room = office ? float2(floor(cell.x / (3.0 + floor(Hash(float2(cell.y, seed)) * 5.0))), cell.y) : cell;
    float on = step(1.0 - lerp(0.16, 0.50, Hash(seed)) * _WorldNight, Hash(room * 1.3 + seed * 3.1 + 9.0)) * _WorldNight;
    on *= lerp(0.18, 1.0, pow(Hash(cell + 7.0), 1.6));
    return shop ? max(on, _WorldNight * step(0.35, Hash(cell * 1.9 + seed * 2.0)) * 0.9) : on;
}

// What a pane in a wall mirrors. Low floors face the houses across the street, high ones the sky.
float3 PaneMirror(float3 R, float3 N, float2 cell, float seed)
{
    float roofs = 0.50 - 0.075 * cell.y, wobble = (Hash(cell * 3.1 + seed) - 0.5) * 0.10;
    float3 across = SkyLight(-N) * float3(0.30, 0.28, 0.25);
    return lerp(across, SkyAt(R, 0.0), smoothstep(roofs - 0.12, roofs + 0.10, R.y + wobble));
}
float Fresnel(float f0, float nv) { return f0 + (1.0 - f0) * pow(1.0 - saturate(nv), 5.0); }

// ---- shadows ----

float3 _LightDirection;
float3 _LightPosition;
float4 ShadowClip(float3 positionWS, float3 normalWS)
{
#if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
    float3 light = normalize(_LightPosition - positionWS);
#else
    float3 light = _LightDirection;
#endif
    return ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(positionWS, normalWS, light)));
}

// for the pass that writes depth and the way surfaces face
half4 PackedNormal(float3 n)
{
#if defined(_GBUFFER_NORMALS_OCT)
    return half4(PackFloat2To888(saturate(PackNormalOctQuadEncode(n) * 0.5 + 0.5)), 0.0);
#else
    return half4(n, 0.0);
#endif
}

#endif
