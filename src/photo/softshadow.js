/* Shadows with a soft edge: sharp where something stands on the ground, wider the farther it is from what throws the shadow, because the sun
   is a disc and not a point. Known as percentage-closer soft shadows (Randima Fernando, NVIDIA, 2005). Takes the place of the filter
   in three.js, for every material that asks for shadows. */

/** how wide the sun is, as a part of the distance: 0.0093 in a clear sky; a little haze round it makes it wider */
const SUN = 0.017;
/** the number that the filter wants in `shadow.radius`: how many dots of the shadow map half the edge takes for all of its depth */
export const radiusFor = (depth, dot) => (depth * SUN) / 2 / dot;

const FILTER = /* glsl */ `float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
    vec3 q = shadowCoord.xyz / shadowCoord.w; q.z += shadowBias;
    if ( q.x < 0. || q.x > 1. || q.y < 0. || q.y > 1. || q.z > 1. ) return 1.;
    vec2 dot1 = 1. / shadowMapSize;
    // every dot of the picture looks in other directions; the eye blends them into an even edge
    float turn = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) );
    vec2 a = vec2( cos( turn ), sin( turn ) );
    const mat2 STEP = mat2( -.7373688, .6754903, -.6754903, -.7373688 ); // the golden angle
    float wide = clamp( shadowRadius * .014, 1.5, 7. ), sum = 0., n = 0.;
    for ( int i = 0; i < 6; i ++ ) { a = STEP * a; float z = unpackRGBAToDepth( texture2D( shadowMap, q.xy + a * sqrt( ( float( i ) + .5 ) / 6. ) * wide * dot1 ) ); if ( z < q.z ) { sum += z; n += 1.; } }
    if ( n < .5 ) return 1.;
    float r = clamp( ( q.z - sum / n ) * shadowRadius, 1.05, 7. ), lit = 0.;
    for ( int i = 0; i < 11; i ++ ) { a = STEP * a; lit += step( q.z, unpackRGBAToDepth( texture2D( shadowMap, q.xy + a * sqrt( ( float( i ) + .5 ) / 11. ) * r * dot1 ) ) ); }
    return lit / 11.;
  }`;

/** before the first material is compiled */
export function soften(T) {
  const k = 'shadowmap_pars_fragment',
    s = T.ShaderChunk[k],
    from = s.indexOf('float getShadow('),
    to = s.indexOf('#if NUM_POINT_LIGHT_SHADOWS', from) < 0 ? -1 : s.indexOf('return shadow;', from);
  if (from < 0 || to < 0) return false; // another three.js: its own filter will do
  T.ShaderChunk[k] = s.slice(0, from) + FILTER + s.slice(s.indexOf('}', to) + 1);
  return true;
}
