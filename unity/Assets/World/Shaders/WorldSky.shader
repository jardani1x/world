Shader "World/Sky"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "Queue" = "Background" "RenderType" = "Background" "PreviewType" = "Skybox" }
        Cull Off
        ZWrite Off

        Pass
        {
            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex SkyVertex
            #pragma fragment SkyFragment
            #include "World.hlsl"

            struct Corner { float3 position : POSITION; };
            struct Spot
            {
                float4 positionCS : SV_POSITION;
                float3 towards : TEXCOORD0;
            };
            Spot SkyVertex(Corner v)
            {
                Spot o;
                o.positionCS = TransformObjectToHClip(v.position);
                o.positionCS.z = UNITY_RAW_FAR_CLIP_VALUE * o.positionCS.w; // behind everything, however large the box is
                o.towards = v.position;
                return o;
            }

            float Random(float3 p)
            {
                p = frac(p * 0.1031);
                p += dot(p, p.zyx + 31.32);
                return frac((p.x + p.y) * p.z);
            }
            float Puff(float2 p)
            {
                float2 i = floor(p), f = frac(p);
                f = f * f * (3.0 - 2.0 * f);
                return lerp(lerp(Hash(i), Hash(i + float2(1, 0)), f.x), lerp(Hash(i + float2(0, 1)), Hash(i + 1.0), f.x), f.y);
            }
            float Clouds(float2 p, int fine)
            {
                float s = 0.0, a = 0.5;
                for (int k = 0; k < fine; k++)
                {
                    s += a * Puff(p);
                    p = float2(p.x * 1.6 - p.y * 1.2, p.x * 1.2 + p.y * 1.6) + 7.3;
                    a *= 0.5;
                }
                return s;
            }

            half4 SkyFragment(Spot i) : SV_Target
            {
                float3 d = normalize(i.towards), sun = _WorldSun.xyz, moon = _WorldMoon.xyz;
                float3 flat = normalize(float3(d.x, 0.045 * length(d.xz) + 1e-4, d.z)); // the same as in Hazed()
                float3 c = lerp(SkyAt(flat, 2.0), SkyAt(d, 0.0), smoothstep(0.02, 0.14, d.y));
                if (_WorldNight > 0.3) // stars, made up
                {
                    float3 g = d * 170.0, k = floor(g), f = frac(g) - 0.5, r = float3(Random(k + 7.0), Random(k + 13.0), Random(k + 29.0));
                    float s = Random(k);
                    c += step(0.9965, s) * smoothstep(0.34, 0.05, length(f - (r - 0.5) * 0.5)) * (s - 0.9965) * 170.0
                        * smoothstep(0.03, 0.35, d.y) * smoothstep(0.55, 1.0, _WorldNight);
                }
                float a = acos(clamp(dot(d, sun), -1.0, 1.0)), b = acos(clamp(dot(d, moon), -1.0, 1.0));
                c += (float3(1.0, 0.72, 0.42) * exp(-a * 26.0) * 0.9 + float3(1.0, 0.93, 0.80) * 14.0 * smoothstep(0.0052, 0.0044, a))
                    * smoothstep(-0.03, 0.03, sun.y) * step(0.0, d.y);
                if (b < 0.0048 && d.y > 0.0)
                {
                    float3 x = normalize(cross(float3(0, 1, 0), moon)), y = cross(moon, x);
                    float2 q = float2(dot(d, x), dot(d, y)) / 0.00455;
                    float3 n = normalize(x * q.x + y * q.y - moon * sqrt(max(0.0, 1.0 - dot(q, q))));
                    c += float3(1.0, 0.97, 0.90) * (0.02 + saturate(dot(n, sun)) * 1.3) * smoothstep(0.0048, 0.0043, b);
                }
                if (_WorldClouds > 0.0 && d.y > 0.02) // fair-weather clouds, made up: a layer that light shines on from the sun's side
                {
                    float2 p = d.xz / (d.y + 0.10) * 1.15 + _Time.y * float2(0.0016, 0.0009);
                    float thick = Clouds(p, 6), towards = Clouds(p + normalize(sun.xz + 1e-4) * 0.10, 4);
                    float cover = smoothstep(0.66 - 0.24 * _WorldClouds, 0.86 - 0.16 * _WorldClouds, thick);
                    float lit = saturate(0.55 + (thick - towards) * 2.2);
                    float3 white = _MainLightColor.rgb * lerp(0.22, 0.52, lit) * (0.75 + 0.5 * exp(-a * 3.0)) + SkyLight(float3(0, 1, 0)) * 0.55;
                    c = lerp(c, white, cover * smoothstep(0.02, 0.20, d.y) * 0.88);
                }
                return half4(c, 1.0);
            }
            ENDHLSL
        }
    }
}
