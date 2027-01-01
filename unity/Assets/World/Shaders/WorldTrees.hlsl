// Trees: modelled ones around the eye (TreePlanner.cs), turning pictures of the same kinds further away.
#ifndef WORLD_TREES_INCLUDED
#define WORLD_TREES_INCLUDED
#include "World.hlsl"

float4 _TreeEye; // where the eye was when the modelled trees were chosen; w = how far they reach

float3 Leafy(float3 c, float any) // no two trees have quite the same green
{
    c = lerp(dot(c, float3(0.3, 0.55, 0.15)), c, 0.80);
    return c * lerp(float3(0.80, 0.92, 0.72), float3(1.22, 1.08, 0.92), frac(any * 7.13)) * 1.42;
}
// Leaves let light through: they glow against the sun.
float3 LeafLight(float3 c, float3 N, float3 V, float reach, float open, float3 positionWS, float4 positionCS)
{
    float3 L = _MainLightPosition.xyz;
    float turned = saturate(dot(N, L) * 0.78 + 0.22), through = pow(saturate(dot(-V, L)), 3.0) * 0.35;
    float3 light = _MainLightColor.rgb * reach * (turned + float3(1.05, 1.25, 0.45) * through * 0.6)
        + SkyLight(N) * 1.25 * open * Occlusion(positionCS);
    return c * light;
}

// ---- modelled ----

struct Tree
{
    float3 at;
    float height;
    float2 turn;
    float any, kind;
};
StructuredBuffer<Tree> _Trees;
float _First;

TEXTURE2D(_Leaves); SAMPLER(sampler_Leaves);

struct TreeCorner
{
    float3 position : POSITION;
    float3 normal : NORMAL;
    float2 uv : TEXCOORD0;
    float4 look : TEXCOORD1; // leaf 1 or bark 0, light, sway, a number at random
};
struct TreeSpot
{
    float4 positionCS : SV_POSITION;
    float3 positionWS : TEXCOORD0;
    float3 normalWS : TEXCOORD1;
    float4 uv : TEXCOORD2;                      // z = light, w = number at random of the leaf
    nointerpolation float3 look : TEXCOORD3;    // leaf, number at random of the tree, kind
};
float3 PutTree(TreeCorner v, Tree t)
{
    float3 p = v.position, q = float3(p.x * t.turn.x + p.z * t.turn.y, p.y, p.z * t.turn.x - p.x * t.turn.y) * t.height;
    // the crown leans in the wind and every leaf trembles on its own
    float w = _Time.y, a = t.any * 6.28;
    float2 lean = float2(sin(w * 0.9 + a + t.at.x * 0.05), cos(w * 0.7 + a * 1.7 + t.at.z * 0.05)) * p.y * p.y * 0.012 * t.height;
    float tremble = sin(w * 5.0 + v.look.w * 40.0 + a) * 0.02 * v.look.z * v.look.x;
    return t.at + q + float3(lean.x, tremble, lean.y) + float3(tremble, 0.0, tremble) * 0.6;
}
float3 TurnTree(float3 n, Tree t) { return float3(n.x * t.turn.x + n.z * t.turn.y, n.y, n.z * t.turn.x - n.x * t.turn.y); }

TreeSpot TreeVertex(TreeCorner v, uint instance : SV_InstanceID)
{
    Tree t = _Trees[(uint)_First + instance];
    TreeSpot o;
    o.positionWS = PutTree(v, t);
    o.positionCS = TransformWorldToHClip(o.positionWS);
    o.normalWS = TurnTree(v.normal, t);
    o.uv = float4(v.uv, v.look.y, v.look.w);
    o.look = float3(v.look.x, t.any, t.kind);
    return o;
}
void CutLeaf(float2 uv, float leaf, out float3 colour)
{
    float4 c = SAMPLE_TEXTURE2D(_Leaves, sampler_Leaves, uv);
    colour = c.rgb;
    if (leaf > 0.5)
    {
        // small copies of the picture lose their leaves; this keeps a far crown as thick as a near one
        float2 size = fwidth(uv) * 1024.0;
        clip(c.a - lerp(0.45, 0.22, saturate(log2(max(size.x, size.y) + 1.0) * 0.4)));
    }
}
half4 TreeFragment(TreeSpot i, SIDE) : SV_Target
{
    float3 c;
    CutLeaf(i.uv.xy, i.look.x, c);
    float3 V = Toward(i.positionWS), N = normalize(i.normalWS);
    if (i.look.x > 0.5)
    {
        c = Leafy(c, i.look.y) * lerp(0.82, 1.18, i.uv.w);
        float3 lit = LeafLight(c, N, V, SunReaches(i.positionWS), i.uv.z, i.positionWS, i.positionCS);
        lit += c * float3(1.0, 0.66, 0.36) * _WorldNight * 0.12;
        return half4(Hazed(lit, i.positionWS), 1.0);
    }
    // bark: furrows from the picture of earth, stretched upwards
    float furrow = SAMPLE_TEXTURE2D_ARRAY(_WallA, sampler_WallA, i.uv.xy * float2(0.5, 0.12), 20).g;
    float3 bark = (i.look.z > 2.5 ? float3(0.24, 0.19, 0.14) : float3(0.14, 0.105, 0.075)) * (0.45 + furrow * 2.2);
    Skin s = NewSkin(bark, 0.95, OUTSIDE ? N : -N);
    s.open = i.uv.z * 0.8;
    return half4(Hazed(Lit(s, i.positionWS, i.positionCS), i.positionWS), 1.0);
}

struct Thin
{
    float4 positionCS : SV_POSITION;
    float3 normalWS : TEXCOORD0;
    float3 uv : TEXCOORD1;
};
Thin TreeShadowVertex(TreeCorner v, uint instance : SV_InstanceID)
{
    Tree t = _Trees[(uint)_First + instance];
    Thin o;
    o.normalWS = TurnTree(v.normal, t);
    o.positionCS = ShadowClip(PutTree(v, t), o.normalWS);
    o.uv = float3(v.uv, v.look.x);
    return o;
}
Thin TreeDepthVertex(TreeCorner v, uint instance : SV_InstanceID)
{
    Tree t = _Trees[(uint)_First + instance];
    Thin o;
    o.normalWS = TurnTree(v.normal, t);
    o.positionCS = TransformWorldToHClip(PutTree(v, t));
    o.uv = float3(v.uv, v.look.x);
    return o;
}
half4 TreeShadowFragment(Thin i) : SV_Target
{
    float3 c;
    CutLeaf(i.uv.xy, i.uv.z, c);
    return 0;
}
half TreeDepthFragment(Thin i) : SV_Target
{
    float3 c;
    CutLeaf(i.uv.xy, i.uv.z, c);
    return i.positionCS.z;
}
half4 TreeNormalsFragment(Thin i) : SV_Target
{
    float3 c;
    CutLeaf(i.uv.xy, i.uv.z, c);
    return PackedNormal(normalize(i.normalWS));
}

// ---- pictures ----

TEXTURE2D(_FarA);   SAMPLER(sampler_FarA);  // seen from 8, 32, 58 and 85 degrees above; one row for each kind
TEXTURE2D(_FarN);   SAMPLER(sampler_FarN);  // how the surface faces in the picture

struct FarCorner
{
    float3 position : POSITION;     // the foot of the trunk
    float4 corner : TEXCOORD0;      // -0.5 or 0.5 twice, height, kind + number at random
};
struct FarSpot
{
    float4 positionCS : SV_POSITION;
    float3 positionWS : TEXCOORD0;
    float2 uv : TEXCOORD1;
    nointerpolation float4 look : TEXCOORD2;    // kind, number at random, two pictures' number and how much of the second
    nointerpolation float3 towards : TEXCOORD3;
};
float3 PutPicture(FarCorner v, float3 base, float3 towards, out FarSpot o)
{
    float kind = floor(v.corner.w), span = v.corner.z * 1.16 * (kind == 1.0 ? 1.4 : 1.0);
    // the picture's upright follows the tree, its right-hand side lies level
    float3 right = normalize(cross(float3(0, 1, 0), -towards)), up = cross(-towards, right);
    float above = degrees(asin(clamp(towards.y, -1.0, 1.0))),
        k = clamp(above < 32.0 ? (above - 8.0) / 24.0 : above < 58.0 ? 1.0 + (above - 32.0) / 26.0 : 2.0 + (above - 58.0) / 27.0, 0.0, 3.0);
    float any = frac(v.corner.w), first = min(2.0, floor(k));
    o = (FarSpot)0;
    o.uv = v.corner.xy + 0.5;
    if (any > 0.5) o.uv.x = 1.0 - o.uv.x;
    o.look = float4(kind, any, first, k - first);
    o.towards = towards;
    return base + float3(0.0, v.corner.z * 0.5, 0.0) + (right * v.corner.x + up * v.corner.y) * span;
}
bool Modelled(float3 base)
{
    float3 d = base - _TreeEye.xyz;
    return dot(d, d) < _TreeEye.w * _TreeEye.w;
}
FarSpot FarVertex(FarCorner v)
{
    FarSpot o;
    float3 base = TransformObjectToWorld(v.position), middle = base + float3(0.0, v.corner.z * 0.5, 0.0);
    float3 p = PutPicture(v, base, normalize(_WorldSpaceCameraPos - middle), o);
    o.positionWS = p;
    o.positionCS = Modelled(base) ? float4(0, 0, -1, -1) : TransformWorldToHClip(p); // out of the picture, all corners in one place
    return o;
}
float2 Cell(FarSpot i, float column)
{
    float2 q = clamp(i.uv, 0.004, 0.996);
    return float2(column + q.x, 3.0 - i.look.x + q.y) * 0.25;
}
half4 FarFragment(FarSpot i) : SV_Target
{
    float2 u = Cell(i, i.look.z), w = Cell(i, i.look.z + 1.0);
    float4 a = lerp(SAMPLE_TEXTURE2D(_FarA, sampler_FarA, u), SAMPLE_TEXTURE2D(_FarA, sampler_FarA, w), i.look.w);
    clip(a.a - 0.42);
    float3 n = lerp(SAMPLE_TEXTURE2D(_FarN, sampler_FarN, u).rgb, SAMPLE_TEXTURE2D(_FarN, sampler_FarN, w).rgb, i.look.w) * 2.0 - 1.0;
    if (i.look.y > 0.5) n.x = -n.x;
    float3 right = normalize(cross(float3(0, 1, 0), -i.towards)), up = cross(-i.towards, right),
        N = normalize(right * n.x + up * n.y + i.towards * n.z), L = _MainLightPosition.xyz;
    // the shadow of the spot on the crown, not of the flat picture
    float3 spot = i.positionWS + i.towards * 1.5 + L * 2.0;
    // the pictures were made with the shade inside the crown; this brings them to the brightness of the modelled leaves
    float3 c = Leafy(a.rgb, i.look.y) * (i.look.x > 2.5 ? 1.25 : 1.5);
    float3 lit = LeafLight(c, N, i.towards, SunReaches(spot), 0.70 + 0.30 * N.y, i.positionWS, i.positionCS);
    lit += c * float3(1.0, 0.66, 0.36) * _WorldNight * 0.12 * (1.0 - i.uv.y);
    return half4(Hazed(lit, i.positionWS), 1.0);
}
FarSpot FarShadowVertex(FarCorner v)
{
    FarSpot o;
    float3 base = TransformObjectToWorld(v.position), p = PutPicture(v, base, _LightDirection, o); // it faces the sun
    o.positionWS = p;
    o.positionCS = Modelled(base) ? float4(0, 0, -1, -1) : ApplyShadowClamping(TransformWorldToHClip(p));
    return o;
}
half4 FarShadowFragment(FarSpot i) : SV_Target
{
    clip(SAMPLE_TEXTURE2D(_FarA, sampler_FarA, Cell(i, i.look.w < 0.5 ? i.look.z : i.look.z + 1.0)).a - 0.4);
    return 0;
}
half FarDepthFragment(FarSpot i) : SV_Target
{
    clip(lerp(SAMPLE_TEXTURE2D(_FarA, sampler_FarA, Cell(i, i.look.z)).a, SAMPLE_TEXTURE2D(_FarA, sampler_FarA, Cell(i, i.look.z + 1.0)).a, i.look.w) - 0.42);
    return i.positionCS.z;
}
half4 FarNormalsFragment(FarSpot i) : SV_Target
{
    FarDepthFragment(i);
    return PackedNormal(i.towards);
}
#endif
