import { AbstractMesh, Camera, Color4, Constants, Effect, Frustum, Matrix, Mesh, MirrorTexture, Plane, RawTexture, Scene, ShaderMaterial, Texture, Vector3 } from '@babylonjs/core';
import { WORLD } from '../../core/config';
import { Terrain } from '../Terrain';
import { waterBodies } from '../Water';
import { gfx, NOISE_GLSL, SKY_GLSL } from './Shared';

/**
 * Água do mar, dos lagos, rios e piscinas num shader só:
 *  - profundidade real (o relevo vai para uma textura): raso transparente, fundo escuro, espuma na margem;
 *  - cáusticas: a rede de luz do sol desenhada no fundo, na posição já refratada;
 *  - reflexo planar: a cena espelhada no plano da água mais próxima da câmera (as outras
 *    refletem o céu procedural), misturado por fresnel;
 *  - ondas por ruído e brilho do sol.
 */
Effect.ShadersStore.gfxWaterVertexShader = `
precision highp float;
attribute vec3 position; uniform mat4 world; uniform mat4 viewProjection;
varying vec3 vP;
void main(void) { vec4 p = world * vec4(position, 1.0); vP = p.xyz; gl_Position = viewProjection * p; }`;

Effect.ShadersStore.gfxWaterFragmentShader = `
precision highp float;
varying vec3 vP;
uniform vec3 eye; uniform float time; uniform vec3 deep; uniform vec3 shallow;
uniform vec4 cfg;    // agitação, profundidade fixa (0 = relevo), limite do relevo, espelho ligado
uniform vec4 fogCfg; // cor (linear) e densidade
uniform float mirrorY; uniform mat4 mirrorVP;
uniform sampler2D terrainTex; uniform sampler2D mirrorTex;
${NOISE_GLSL}
${SKY_GLSL}
float bed(vec2 p) {
  float n = float(textureSize(terrainTex, 0).x);
  vec2 q = clamp((p + cfg.z) / (2.0 * cfg.z), 0.0, 1.0) * (n - 1.001);
  ivec2 i = ivec2(q); vec2 f = fract(q);
  return mix(mix(texelFetch(terrainTex, i, 0).r, texelFetch(terrainTex, i + ivec2(1, 0), 0).r, f.x),
             mix(texelFetch(terrainTex, i + ivec2(0, 1), 0).r, texelFetch(terrainTex, i + ivec2(1, 1), 0).r, f.x), f.y);
}
float waves(vec2 p, float t, float fine) {
  float h = gfxNoise(vec3(p * 0.35 + vec2(t * 0.22, t * 0.1), t * 0.12)) * 1.0;
  h += gfxNoise(vec3(p * 1.1 - vec2(t * 0.3, -t * 0.24), t * 0.3 + 4.0)) * 0.42;
  h += gfxNoise(vec3(p * 3.1 + vec2(-t * 0.35, t * 0.5), t * 0.5 + 9.0)) * 0.14 * fine;
  return h;
}
float caustic(vec2 uv, float t) {
  vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0; vec2 i = p; float c = 1.0;
  for (int n = 0; n < 4; n++) {
    float k = t * (1.0 - 3.5 / float(n + 1));
    i = p + vec2(cos(k - i.x) + sin(k + i.y), sin(k - i.y) + cos(k + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + k) / 0.005), p.y / (cos(i.y + k) / 0.005)));
  }
  c = 1.17 - pow(c / 4.0, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.6);
}
void main(void) {
  vec3 toEye = eye - vP; float dist = length(toEye); vec3 V = toEye / dist;
  float under = V.y < 0.0 ? 1.0 : 0.0;
  float depth = cfg.y > 0.0 ? cfg.y : max(vP.y - bed(vP.xz), 0.0);
  float fine = 1.0 - smoothstep(12.0, 60.0, dist);
  float e = 0.06 + dist * 0.004;
  float h0 = waves(vP.xz, time, fine);
  vec2 grad = vec2(waves(vP.xz + vec2(e, 0.0), time, fine) - h0, waves(vP.xz + vec2(0.0, e), time, fine) - h0) / e;
  vec3 N = normalize(vec3(-grad.x, 1.0 / (cfg.x * mix(0.35, 1.0, exp(-dist * 0.012)) * 0.16), -grad.y));
  float nv = max(dot(N, V), 0.0);
  float fres = under > 0.5 ? 0.06 : 0.02 + 0.98 * pow(1.0 - nv, 5.0);

  // Reflexo: céu procedural, ou a cena espelhada quando esta é a água do espelho.
  vec3 R = reflect(-V, N); R.y = abs(R.y);
  vec3 refl = gfxSky(normalize(R), time);
  if (cfg.w > 0.5 && under < 0.5) {
    // Câmera de quando o espelho foi desenhado: ele é refeito em quadros alternados.
    vec4 mc = mirrorVP * vec4(vP, 1.0);
    vec2 uv = mc.xy / mc.w * 0.5 + 0.5 + N.xz * vec2(0.55, 0.9) * clamp(3.0 / dist + 0.05, 0.05, 0.22);
    vec4 m = texture2D(mirrorTex, clamp(uv, 0.002, 0.998));
    refl = mix(refl, m.rgb, clamp(m.a, 0.0, 1.0) * (1.0 - smoothstep(0.15, 0.4, abs(vP.y - mirrorY))));
  }

  // Corpo da água: absorve com o caminho percorrido (visão rasante = mais fundo).
  float path = depth / max(V.y, 0.25);
  float body = 1.0 - exp(-path * 0.42);
  vec3 col = mix(shallow, deep, 1.0 - exp(-path * 0.24));
  float a = clamp(mix(0.12, 0.96, body), 0.0, 1.0);

  // Cáusticas no fundo, no ponto para onde o raio refratado aponta.
  vec3 rd = refract(-V, N, 0.75);
  vec2 b = vP.xz + rd.xz / max(-rd.y, 0.3) * depth;
  float ca = 0.0;
  if (dist < 70.0) {
    ca = min(caustic(b * 0.21, time * 0.7), caustic(b * 0.17 + 0.37, time * 0.55 + 3.0)) * 1.5;
    ca *= exp(-depth * 0.45) * smoothstep(0.03, 0.35, depth) * (1.0 - smoothstep(40.0, 70.0, dist));
  }
  vec3 light = vec3(1.0, 0.92, 0.72) * ca * 0.75;

  // Espuma: linha viva na margem, comida por ruído.
  float edge = cfg.y > 0.0 ? 0.0 : (1.0 - smoothstep(0.0, 0.34 + 0.12 * sin(time * 0.8 + vP.x * 0.12 + vP.z * 0.09), depth));
  float foam = smoothstep(0.42, 0.75, edge * 0.75 + gfxNoise(vec3(vP.xz * 2.6 + time * 0.12, time * 0.25)) * 0.5) * edge * min(cfg.x, 1.0);

  // Sol: brilho estreito, quebrado pelas ondas.
  vec3 H = normalize(V - gfxSun);
  float spec = pow(max(dot(N, H), 0.0), 420.0) * 5.0 + pow(max(dot(N, H), 0.0), 60.0) * 0.25;

  vec3 c = mix(col, refl, fres) * 1.0 + light + vec3(1.0, 0.9, 0.7) * spec * (1.0 - under);
  a = clamp(a + fres + spec + ca * 0.25, 0.0, 1.0);
  c = mix(c, vec3(0.92, 0.96, 0.97), foam); a = max(a, foam * 0.95);
  float fog = exp(-pow(dist * fogCfg.w, 2.0));
  c = mix(fogCfg.rgb, c, fog); a = mix(1.0, a, fog);
  gl_FragColor = vec4(c, a);
}`;

export interface WaterLook {
  deep: [number, number, number];
  shallow: [number, number, number];
  /** Altura das ondas (1 = mar). */
  chop: number;
  /** Profundidade fixa em metros (piscinas); sem isso vale o relevo. */
  depth?: number;
}

/** O que não vale a pena espelhar (miudeza e efeitos). */
const NO_MIRROR = /^(skyDome|sunDisc|mar|lago_|rio_|espuma|terrenoCol|lootBeam|lootRing|zone|marcador|poi|tracer|veg_|static_(piscina_agua|wire|contactShadow|graffiti|grass|cloud|Flowers|Grass|Mushrooms|Leaves$|Rocks|PathRocks|rebar|pvc|hq_(interior|tecido|marmore|inox|porcelanato|aluminio)))/;

export class WaterSurfaces {
  private static current: WaterSurfaces | null = null;
  private readonly materials: ShaderMaterial[] = [];
  private readonly mirror: MirrorTexture;
  private readonly terrain: RawTexture;
  private mirrorOn = false;
  private mirrorY = 0;
  private readonly mirrorVP = new Matrix();
  private time = 0;

  static for(scene: Scene): WaterSurfaces {
    return (this.current ??= new WaterSurfaces(scene));
  }

  private constructor(private readonly scene: Scene) {
    const field = Terrain.current!.field();
    this.terrain = RawTexture.CreateRTexture(field.data, field.size, field.size, scene, false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT);
    this.terrain.wrapU = this.terrain.wrapV = Texture.CLAMP_ADDRESSMODE;

    this.mirror = new MirrorTexture('aguaEspelho', { width: 768, height: 432 }, scene, false, Constants.TEXTURETYPE_HALF_FLOAT);
    this.mirror.clearColor = new Color4(0, 0, 0, 0);
    this.mirror.renderParticles = false;
    this.mirror.renderList = null;
    this.mirror.refreshRate = 2;
    this.mirror.getCustomRenderList = () => this.visibleInMirror() as never;
    scene.onBeforeRenderObservable.add(() => this.update());
  }

  /** Material de água com a aparência dada. */
  material(name: string, look: WaterLook): ShaderMaterial {
    const m = new ShaderMaterial(name, this.scene, 'gfxWater', {
      attributes: ['position'],
      uniforms: ['world', 'viewProjection', 'eye', 'time', 'deep', 'shallow', 'cfg', 'fogCfg', 'mirrorY', 'mirrorVP'],
      samplers: ['terrainTex', 'mirrorTex'],
      needAlphaBlending: true,
    });
    m.backFaceCulling = false;
    m.metadata = { castShadow: false };
    m.setTexture('terrainTex', this.terrain);
    m.setTexture('mirrorTex', this.mirror);
    m.onBindObservable.add(() => {
      const e = m.getEffect();
      const cam = this.scene.activeCamera;
      if (!e || !cam) return;
      const fog = this.scene.fogColor;
      e.setVector3('eye', cam.globalPosition);
      e.setFloat('time', this.time);
      e.setFloat3('deep', ...look.deep);
      e.setFloat3('shallow', ...look.shallow);
      // As fotos do minimapa usam outra câmera: nelas o espelho não vale.
      e.setFloat4('cfg', look.chop, look.depth ?? 0, WORLD.extent, this.mirrorOn && cam === this.camera ? 1 : 0);
      e.setFloat4('fogCfg', fog.r ** 2.2, fog.g ** 2.2, fog.b ** 2.2, this.scene.fogEnabled ? this.scene.fogDensity : 0);
      e.setFloat('mirrorY', this.mirrorY);
      e.setMatrix('mirrorVP', this.mirrorVP);
    });
    this.materials.push(m);
    return m;
  }

  private camera: Camera | null = null;

  private update(): void {
    this.time += this.scene.getEngine().getDeltaTime() / 1000;
    this.camera = this.scene.activeCamera;
    const level = gfx.level > 1 && this.camera ? this.nearestLevel(this.camera.globalPosition) : null;
    const on = level !== null;
    if (on !== this.mirrorOn) {
      this.mirrorOn = on;
      const list = this.scene.customRenderTargets;
      const i = list.indexOf(this.mirror);
      if (on && i < 0) list.push(this.mirror);
      else if (!on && i >= 0) list.splice(i, 1);
    }
    if (level !== null) {
      this.mirrorY = level;
      // Fica só o que está acima da água (o Babylon guarda o lado negativo do plano).
      this.mirror.mirrorPlane = new Plane(0, -1, 0, level);
    }
  }

  /** Superfície a menos de 70 m e abaixo da câmera: só aí o espelho é desenhado. */
  private nearestLevel(p: Vector3): number | null {
    let best = 70;
    let level: number | null = null;
    for (const b of waterBodies()) {
      let d: number;
      if (b.name === 'mar') d = Math.max(0, WORLD.radius - 6 - Math.hypot(p.x, p.z));
      else {
        const dx = Math.max(b.x0 - p.x, 0, p.x - b.x1);
        const dz = Math.max(b.z0 - p.z, 0, p.z - b.z1);
        d = Math.hypot(dx, dz);
      }
      const y = b.levelAt ? b.levelAt(p.x, p.z) : b.level;
      if (d < best && p.y > y + 0.05 && p.y < y + 45) {
        best = d;
        level = y;
      }
    }
    return level;
  }

  private readonly list: AbstractMesh[] = [];
  private readonly nearby: Mesh[] = [];
  private nearbyAge = 0;
  private readonly planes = Frustum.GetPlanes(Matrix.Identity());
  private readonly vp = new Matrix();

  /** Lista curta: o que aparece na tela espelhada, perto, e com tamanho para se notar. */
  private visibleInMirror(): AbstractMesh[] {
    const out = this.list;
    out.length = 0;
    const cam = this.camera;
    if (!cam) return out;
    Matrix.ReflectionToRef(this.mirror.mirrorPlane, this.vp);
    this.vp.multiplyToRef(cam.getViewMatrix(), this.vp);
    this.vp.multiplyToRef(cam.getProjectionMatrix(), this.vp);
    Frustum.GetPlanesToRef(this.vp, this.planes);
    cam.getViewMatrix().multiplyToRef(cam.getProjectionMatrix(), this.mirrorVP);
    const p = cam.globalPosition;
    // Percorrer as 10 mil malhas da cena custava 6 ms: a triagem por distância é feita a cada
    // 12 atualizações, e só o recorte pela tela é refeito em todos.
    if (this.nearbyAge++ % 12 === 0) {
      this.nearby.length = 0;
      for (const m of this.scene.meshes as Mesh[]) {
        if (!m.isVisible || !m.subMeshes || !m.material || NO_MIRROR.test(m.name)) continue;
        const s = m.getBoundingInfo().boundingSphere;
        const c = s.centerWorld;
        const d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) - s.radiusWorld;
        if (d < 95 && s.radiusWorld > Math.max(1.5, d * 0.08) && c.y + s.radiusWorld > this.mirrorY) this.nearby.push(m);
      }
    }
    for (const m of this.nearby) if (!m.isDisposed() && m.isEnabled() && m.isInFrustum(this.planes)) out.push(m);
    return out;
  }
}
