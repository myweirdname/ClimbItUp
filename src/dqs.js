// Dual quaternion skinning (Kavan et al. 2007) – the skin follows the bones without "candy wrapper" folds.
//
// three.js deforms the skin with linear skinning by default: per skin vertex the bone matrices are averaged.
// If a bone rotates far about its own axis (upper arm, thigh), the skin collapses there ("candy wrapper")
// and you get folds at shoulder and hip. Mixamo models have no extra "twist bones" that absorb
// this. Dual quaternions blend rotations instead of matrices and so preserve the volume
// (same technique as "Preserve Volume" in Blender or DQ skinning in Maya).
//
// Usage: const dqs = enableDQS(character); dqs.on = false/true (compare), dqs.mix = 0..1.
import * as THREE from 'three';

const TEXELS = 4, PLANES = 48, BALLS = 32, CONES = 56; // (planes of the wall, body: cloth.js)
export const REST = 0.011; // m: the skin of the body itself is up to 1.1 cm outside the shape of the calculation (thickness.js HULL): so far it may be pressed back too
export const DQS_MIX = 0.7; // default blend (see NORMAL/SKIN) // per bone: rotation (xyzw), dual part (xyzw), scale (x), unused

const PARS = /* glsl */ `
#ifdef USE_SKINNING
uniform highp sampler2D dqTexture;
uniform vec4 wallPlane[ ${PLANES} ]; uniform vec2 wallKind[ ${PLANES} ]; uniform int wallCount; uniform vec4 bodyBall[ ${BALLS} ]; uniform vec2 bodyCone[ ${CONES} ]; uniform int coneCount; // cloth.js planesNear: normal + offset; x = a real surface, y = last plane of its block
attribute vec2 give; // share of this point that belongs to trunk, thighs or head; its room in front of the wall (m)
float outsideBody( const in vec3 p ) { // m: distance to the nearest cone with round ends of the body as it is now
  float best = 1e6;
  for ( int i = 0; i < ${CONES}; i ++ ) {
    if ( i >= coneCount ) break;
    vec4 a = bodyBall[ int( bodyCone[ i ].x ) ], b = bodyBall[ int( bodyCone[ i ].y ) ]; vec3 v = b.xyz - a.xyz, w = p - a.xyz; float l = max( length( v ), 1e-5 );
    float x = dot( w, v ) / l, h = sqrt( max( 0.0, dot( w, w ) - x * x ) ), k = clamp( ( b.w - a.w ) / l, -0.99, 0.99 ), t = clamp( x + k * h / sqrt( 1.0 - k * k ), 0.0, l );
    best = min( best, length( vec2( x - t, h ) ) - a.w - ( b.w - a.w ) * t / l );
  }
  return best;
}
uniform float dqsMix; // 0 = linear (three.js default), 1 = full dual quaternion
vec4 dqFetch( const in float bone, const in int k ) {
  int size = textureSize( dqTexture, 0 ).x;
  int j = int( bone ) * ${TEXELS} + k;
  return texelFetch( dqTexture, ivec2( j % size, j / size ), 0 );
}
vec3 dqRotate( vec4 r, vec3 v ) { return v + 2.0 * cross( r.xyz, cross( r.xyz, v ) + r.w * v ); }
vec3 dqTranslation( vec4 r, vec4 d ) { return 2.0 * ( r.w * d.xyz - d.w * r.xyz + cross( r.xyz, d.xyz ) ); }
#endif
`;

// After skinbase_vertex: blend the dual quaternions of the (max. 4) bones of this skin vertex
const BASE = /* glsl */ `
#ifdef USE_SKINNING
  vec4 dqR0 = dqFetch( skinIndex.x, 0 ), dqD0 = dqFetch( skinIndex.x, 1 );
  vec4 dqR1 = dqFetch( skinIndex.y, 0 ), dqD1 = dqFetch( skinIndex.y, 1 );
  vec4 dqR2 = dqFetch( skinIndex.z, 0 ), dqD2 = dqFetch( skinIndex.z, 1 );
  vec4 dqR3 = dqFetch( skinIndex.w, 0 ), dqD3 = dqFetch( skinIndex.w, 1 );
  // q and −q are the same rotation: pick them all on the same side, otherwise the skin rotates "the long way"
  float dqW1 = skinWeight.y * ( dot( dqR0, dqR1 ) < 0.0 ? -1.0 : 1.0 );
  float dqW2 = skinWeight.z * ( dot( dqR0, dqR2 ) < 0.0 ? -1.0 : 1.0 );
  float dqW3 = skinWeight.w * ( dot( dqR0, dqR3 ) < 0.0 ? -1.0 : 1.0 );
  vec4 dqR = skinWeight.x * dqR0 + dqW1 * dqR1 + dqW2 * dqR2 + dqW3 * dqR3;
  vec4 dqD = skinWeight.x * dqD0 + dqW1 * dqD1 + dqW2 * dqD2 + dqW3 * dqD3;
  float dqLen = max( length( dqR ), 1e-6 );
  dqR /= dqLen;
  dqD /= dqLen;
  float dqS = skinWeight.x * dqFetch( skinIndex.x, 2 ).x + skinWeight.y * dqFetch( skinIndex.y, 2 ).x +
              skinWeight.z * dqFetch( skinIndex.z, 2 ).x + skinWeight.w * dqFetch( skinIndex.w, 2 ).x;
#endif
`;

// Compute both methods and blend: linear lets the skin collapse when rotating, dual quaternions
// bulge slightly at strongly bent joints; a mix gives the best of both ("weight blended").
const NORMAL = /* glsl */ `
#ifdef USE_SKINNING
  mat4 skinMatrix = mat4( 0.0 );
  skinMatrix += skinWeight.x * boneMatX;
  skinMatrix += skinWeight.y * boneMatY;
  skinMatrix += skinWeight.z * boneMatZ;
  skinMatrix += skinWeight.w * boneMatW;
  skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
  objectNormal = normalize( mix( vec4( skinMatrix * vec4( objectNormal, 0.0 ) ).xyz, dqRotate( dqR, objectNormal ), dqsMix ) );
  #ifdef USE_TANGENT
  objectTangent = mix( vec4( skinMatrix * vec4( objectTangent, 0.0 ) ).xyz, dqRotate( dqR, objectTangent ), dqsMix );
  #endif
#endif
`;

const SKIN = /* glsl */ `
#ifdef USE_SKINNING
  vec3 dqPos = dqRotate( dqR, transformed * dqS ) + dqTranslation( dqR, dqD );
  vec4 skinVertex = bindMatrix * vec4( transformed, 1.0 );
  vec4 skinned = vec4( 0.0 );
  skinned += boneMatX * skinVertex * skinWeight.x;
  skinned += boneMatY * skinVertex * skinWeight.y;
  skinned += boneMatZ * skinVertex * skinWeight.z;
  skinned += boneMatW * skinVertex * skinWeight.w;
  transformed = mix( ( bindMatrixInverse * skinned ).xyz, dqPos, dqsMix );
  if ( wallCount > 0 && give.x > 0.0 ) { // cloth pressed against the wall: out along the nearest real face, twice for an inside corner (cloth.js)
    vec3 clothAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz, clothTo = clothAt;
    for ( int k = 0; k < 2; k ++ ) {
      bool inside = true; float deep = 1e6; vec3 face = vec3( 0.0 );
      for ( int i = 0; i < ${PLANES}; i ++ ) {
        if ( i >= wallCount ) break;
        float s = dot( wallPlane[ i ].xyz, clothTo ) - wallPlane[ i ].w, room = wallKind[ i ].x * give.y;
        if ( s > room ) inside = false;
        if ( wallKind[ i ].x > 0.5 && room - s < deep ) { deep = room - s; face = wallPlane[ i ].xyz; }
        if ( wallKind[ i ].y > 0.5 ) { if ( inside && deep < 1e5 ) clothTo += face * deep; inside = true; deep = 1e6; }
      }
    }
    vec3 clothBy = clothTo - clothAt; float clothFar = length( clothBy );
    if ( clothFar > 0.0 ) transformed += inverse( mat3( modelMatrix ) ) * ( clothBy * min( 1.0, give.x * ( max( 0.0, outsideBody( clothAt ) ) + ${REST} + give.y ) / clothFar ) );
  }
#endif
`;

function patch(material, uniforms) {
  const m = material.clone(); // own copy per mesh: each has its own bone texture
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <skinning_pars_vertex>', '#include <skinning_pars_vertex>\n' + PARS)
      .replace('#include <skinbase_vertex>', '#include <skinbase_vertex>\n' + BASE)
      .replace('#include <skinnormal_vertex>', NORMAL)
      .replace('#include <skinning_vertex>', SKIN);
  };
  m.customProgramCacheKey = () => 'dqs';
  return m;
}

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();

// Per bone: skinning matrix (skin space → skin space) = rotation · translation · fixed scale → dual quaternion
function update(mesh) {
  const { bones, boneInverses } = mesh.skeleton;
  const d = mesh.userData.dqs.data;
  for (let i = 0; i < bones.length; i++) {
    _m.multiplyMatrices(mesh.bindMatrixInverse, bones[i].matrixWorld).multiply(boneInverses[i]).multiply(mesh.bindMatrix);
    _m.decompose(_p, _q, _s);
    const { x: qx, y: qy, z: qz, w: qw } = _q, { x: tx, y: ty, z: tz } = _p;
    const o = i * TEXELS * 4;
    d[o] = qx; d[o + 1] = qy; d[o + 2] = qz; d[o + 3] = qw;
    // dual part = ½ · (t, 0) · q
    d[o + 4] = 0.5 * (qw * tx + ty * qz - tz * qy);
    d[o + 5] = 0.5 * (qw * ty + tz * qx - tx * qz);
    d[o + 6] = 0.5 * (qw * tz + tx * qy - ty * qx);
    d[o + 7] = -0.5 * (tx * qx + ty * qy + tz * qz);
    d[o + 8] = (_s.x + _s.y + _s.z) / 3;
  }
  mesh.userData.dqs.tex.needsUpdate = true;
}

export function enableDQS(root, mix = DQS_MIX) {
  const uniformsOn = { value: mix }, wall = { wallPlane: { value: Array.from({ length: PLANES }, () => new THREE.Vector4()) }, wallKind: { value: Array.from({ length: PLANES }, () => new THREE.Vector2()) }, wallCount: { value: 0 }, bodyBall: { value: Array.from({ length: BALLS }, () => new THREE.Vector4()) }, bodyCone: { value: Array.from({ length: CONES }, () => new THREE.Vector2()) }, coneCount: { value: 0 } };
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const n = mesh.skeleton.bones.length;
    let size = 4;
    while (size * size < n * TEXELS) size *= 2;
    const data = new Float32Array(size * size * 4);
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    const uniforms = { dqTexture: { value: tex }, dqsMix: uniformsOn, ...wall };
    mesh.userData.dqs = { data, tex };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => patch(m, uniforms)) : patch(mesh.material, uniforms);
    mesh.onBeforeRender = () => update(mesh); // right before drawing: the bones are in place by then
  });
  return {
    // mix: 0 = linear, 1 = full dual quaternion; on = on/off with the default blend
    get mix() { return uniformsOn.value; },
    set mix(v) { uniformsOn.value = v; mix = v; },
    get on() { return uniformsOn.value > 0; },
    set on(v) { uniformsOn.value = v ? mix : 0; },
    // cloth.js: the wall (planesNear, [] = press nothing) and the body in front of it ({ balls: [x, y, z, r], cones: [[ball, ball]] }) between which cloth is pressed
    press(list, body = null) {
      if (body && (list.length > PLANES || body.balls.length > BALLS || body.cones.length > CONES)) throw new Error(`dqs.js press: too many planes, balls or cones (${list.length}, ${body.balls.length}, ${body.cones.length})`);
      const n = body ? list.length : 0; wall.wallCount.value = n; if (!n) return;
      list.forEach((q, i) => { wall.wallPlane.value[i].set(...q.n); wall.wallKind.value[i].set(q.real ? 1 : 0, q.last ? 1 : 0); });
      body.balls.forEach((q, i) => wall.bodyBall.value[i].set(...q)); body.cones.forEach((q, i) => wall.bodyCone.value[i].set(...q)); wall.coneCount.value = body.cones.length;
    },
  };
}
