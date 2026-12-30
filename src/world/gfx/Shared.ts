import { Vector3 } from '@babylonjs/core';

/** Nível dos efeitos: 2 = alta, 1 = média, 0 = baixa (tudo desligado). */
export const gfx: { level: 0 | 1 | 2 } = { level: 2 };

/** Para onde a luz do sol viaja (a mesma da DirectionalLight). */
export const SUN_DIR = new Vector3(-0.55, -0.72, -0.42).normalize();

const f = (n: number) => n.toFixed(5);

/** Ruído procedural (valor em 3D) e direção do sol, comuns a todos os shaders. */
export const NOISE_GLSL = `
const vec3 gfxSun = vec3(${f(SUN_DIR.x)}, ${f(SUN_DIR.y)}, ${f(SUN_DIR.z)});
float gfxHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float gfxNoise(vec3 x) {
  vec3 i = floor(x); vec3 w = fract(x); w = w * w * (3.0 - 2.0 * w);
  return mix(mix(mix(gfxHash(i), gfxHash(i + vec3(1.,0.,0.)), w.x), mix(gfxHash(i + vec3(0.,1.,0.)), gfxHash(i + vec3(1.,1.,0.)), w.x), w.y),
             mix(mix(gfxHash(i + vec3(0.,0.,1.)), gfxHash(i + vec3(1.,0.,1.)), w.x), mix(gfxHash(i + vec3(0.,1.,1.)), gfxHash(i + vec3(1.,1.,1.)), w.x), w.y), w.z);
}`;

/** Céu procedural (cor linear, HDR): degradê, halo do sol e nuvens finas de ruído. */
export const SKY_GLSL = `
vec3 gfxSky(vec3 d, float t) {
  float h = max(d.y, 0.0);
  vec3 c = mix(vec3(0.50, 0.71, 0.89), vec3(0.17, 0.43, 0.88), smoothstep(0.0, 0.28, h));
  c = mix(c, vec3(0.045, 0.19, 0.62), smoothstep(0.2, 0.95, h));
  float s = max(dot(d, -gfxSun), 0.0);
  c += vec3(1.0, 0.72, 0.42) * (0.10 * pow(s, 5.0) + 0.35 * pow(s, 60.0));
  vec2 q = d.xz / (h + 0.16) * 1.6 + vec2(t * 0.006, t * 0.003);
  float n = 0.55 * gfxNoise(vec3(q, 1.7)) + 0.28 * gfxNoise(vec3(q * 2.3, 5.1)) + 0.14 * gfxNoise(vec3(q * 5.1, 9.2)) + 0.07 * gfxNoise(vec3(q * 11.0, 3.3));
  float cl = smoothstep(0.5, 0.82, n) * smoothstep(0.02, 0.22, h);
  return mix(c, vec3(0.95, 0.95, 0.96) + vec3(0.5, 0.36, 0.2) * pow(s, 8.0), cl * 0.75);
}`;
