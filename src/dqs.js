// Dual quaternion skinning (Kavan e.a. 2007) – de huid volgt de botten zonder "snoepwikkel"-plooien.
//
// three.js vervormt de huid standaard met lineaire skinning: per huidpunt worden de botmatrices gemiddeld.
// Draait een bot ver rond zijn eigen as (bovenarm, dij), dan zakt de huid daar in elkaar ("candy wrapper")
// en krijg je plooien aan schouder en heup. Mixamo-modellen hebben geen extra "twist-botten" die dat
// opvangen. Dual quaternions mengen draaiingen in plaats van matrices en behouden zo het volume
// (zelfde techniek als "Preserve Volume" in Blender of DQ skinning in Maya).
//
// Gebruik: const dqs = enableDQS(personage); dqs.on = false/true (vergelijken), dqs.mix = 0..1.
import * as THREE from 'three';

const TEXELS = 4;
export const DQS_MIX = 0.7; // standaardmenging (zie NORMAL/SKIN) // per bot: draaiing (xyzw), dual deel (xyzw), schaal (x), ongebruikt

const PARS = /* glsl */ `
#ifdef USE_SKINNING
uniform highp sampler2D dqTexture;
uniform float dqsMix; // 0 = lineair (three.js standaard), 1 = volledig dual quaternion
vec4 dqFetch( const in float bone, const in int k ) {
  int size = textureSize( dqTexture, 0 ).x;
  int j = int( bone ) * ${TEXELS} + k;
  return texelFetch( dqTexture, ivec2( j % size, j / size ), 0 );
}
vec3 dqRotate( vec4 r, vec3 v ) { return v + 2.0 * cross( r.xyz, cross( r.xyz, v ) + r.w * v ); }
vec3 dqTranslation( vec4 r, vec4 d ) { return 2.0 * ( r.w * d.xyz - d.w * r.xyz + cross( r.xyz, d.xyz ) ); }
#endif
`;

// Na skinbase_vertex: de dual quaternions van de (max. 4) botten van dit huidpunt mengen
const BASE = /* glsl */ `
#ifdef USE_SKINNING
  vec4 dqR0 = dqFetch( skinIndex.x, 0 ), dqD0 = dqFetch( skinIndex.x, 1 );
  vec4 dqR1 = dqFetch( skinIndex.y, 0 ), dqD1 = dqFetch( skinIndex.y, 1 );
  vec4 dqR2 = dqFetch( skinIndex.z, 0 ), dqD2 = dqFetch( skinIndex.z, 1 );
  vec4 dqR3 = dqFetch( skinIndex.w, 0 ), dqD3 = dqFetch( skinIndex.w, 1 );
  // q en −q zijn dezelfde draaiing: allemaal aan dezelfde kant kiezen, anders draait de huid "de lange weg"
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

// Beide methodes berekenen en mengen: lineair laat de huid bij draaien in elkaar zakken, dual quaternions
// bollen bij sterk gebogen gewrichten iets op; een mengsel geeft het beste van beide ("weight blended").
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
#endif
`;

function patch(material, uniforms) {
  const m = material.clone(); // eigen kopie per mesh: elk heeft zijn eigen botten-texture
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

// Per bot: skinningmatrix (huidruimte → huidruimte) = draaiing · verschuiving · vaste schaal → dual quaternion
function update(mesh) {
  const { bones, boneInverses } = mesh.skeleton;
  const d = mesh.userData.dqs.data;
  for (let i = 0; i < bones.length; i++) {
    _m.multiplyMatrices(mesh.bindMatrixInverse, bones[i].matrixWorld).multiply(boneInverses[i]).multiply(mesh.bindMatrix);
    _m.decompose(_p, _q, _s);
    const { x: qx, y: qy, z: qz, w: qw } = _q, { x: tx, y: ty, z: tz } = _p;
    const o = i * TEXELS * 4;
    d[o] = qx; d[o + 1] = qy; d[o + 2] = qz; d[o + 3] = qw;
    // dual deel = ½ · (t, 0) · q
    d[o + 4] = 0.5 * (qw * tx + ty * qz - tz * qy);
    d[o + 5] = 0.5 * (qw * ty + tz * qx - tx * qz);
    d[o + 6] = 0.5 * (qw * tz + tx * qy - ty * qx);
    d[o + 7] = -0.5 * (tx * qx + ty * qy + tz * qz);
    d[o + 8] = (_s.x + _s.y + _s.z) / 3;
  }
  mesh.userData.dqs.tex.needsUpdate = true;
}

export function enableDQS(root, mix = DQS_MIX) {
  const uniformsOn = { value: mix };
  root.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const n = mesh.skeleton.bones.length;
    let size = 4;
    while (size * size < n * TEXELS) size *= 2;
    const data = new Float32Array(size * size * 4);
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    const uniforms = { dqTexture: { value: tex }, dqsMix: uniformsOn };
    mesh.userData.dqs = { data, tex };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => patch(m, uniforms)) : patch(mesh.material, uniforms);
    mesh.onBeforeRender = () => update(mesh); // vlak voor het tekenen: botten staan dan op hun plaats
  });
  return {
    // mix: 0 = lineair, 1 = volledig dual quaternion; on = aan/uit met de standaardmenging
    get mix() { return uniformsOn.value; },
    set mix(v) { uniformsOn.value = v; mix = v; },
    get on() { return uniformsOn.value > 0; },
    set on(v) { uniformsOn.value = v ? mix : 0; },
  };
}
