import { Camera, Constants, Effect, Engine, Matrix, PostProcess, Scene, ShadowGenerator, Texture, Vector3 } from '@babylonjs/core';
import { gfx, NOISE_GLSL, SKY_GLSL } from './Shared';

/**
 * Oclusão de ambiente (SSAO) e névoa volumétrica, num passe de meia resolução.
 *
 * Nada é redesenhado: a distância de cada pixel vem do alfa da própria imagem (gravada por
 * SurfacePlugin: 2 + metros; menor que 2 = desconhecida). A névoa caminha pelo raio da
 * câmera consultando o mapa de sombra do sol, e por isso forma feixes de luz entre as casas.
 */
Effect.ShadersStore.gfxCalcFragmentShader = `
precision highp float; precision highp sampler2DShadow;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform sampler2DShadow sunShadow;
uniform mat4 sunMatrix;
uniform vec3 camPos; uniform vec3 camRight; uniform vec3 camUp; uniform vec3 camFwd;
uniform vec4 info; // 1/largura, 1/altura, pixels por metro a 1 m, tempo
uniform vec4 cfg;  // amostras da oclusão, passos da névoa, densidade, sombra ligada
${NOISE_GLSL}
vec3 rayAt(vec2 uv) { vec2 p = uv * 2.0 - 1.0; return normalize(camFwd + camRight * p.x + camUp * p.y); }
float distAt(vec2 uv) { return textureLod(textureSampler, uv, 0.0).a - 2.0; }
vec3 posAt(vec2 uv) { return rayAt(uv) * max(distAt(uv), 0.0); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float sunAt(vec3 p) {
  vec3 s = (sunMatrix * vec4(p, 1.0)).xyz * 0.5 + 0.5;
  if (cfg.w < 0.5 || s.x < 0.01 || s.y < 0.01 || s.x > 0.99 || s.y > 0.99 || s.z > 1.0) return 1.0;
  return textureLod(sunShadow, vec3(s.xy, s.z - 0.002), 0.0);
}
void main(void) {
  float d = distAt(vUV);
  if (d <= 0.0) { gl_FragColor = vec4(1.0, 0.0, 0.0, 0.0); return; }
  vec3 ray = rayAt(vUV);
  float jit = ign(gl_FragCoord.xy);

  float ao = 1.0;
  if (d < 90.0) {
    vec3 P = ray * d;
    vec3 l = P - posAt(vUV - vec2(info.x, 0.0)); vec3 r = posAt(vUV + vec2(info.x, 0.0)) - P;
    vec3 b = P - posAt(vUV - vec2(0.0, info.y)); vec3 t = posAt(vUV + vec2(0.0, info.y)) - P;
    vec3 dx = dot(l, l) < dot(r, r) ? l : r; vec3 dy = dot(b, b) < dot(t, t) ? b : t;
    vec3 N = normalize(cross(dx, dy)); if (dot(N, ray) > 0.0) N = -N;
    const float R = 0.85;
    float rpx = clamp(R * info.z / d, 3.0, 140.0);
    float sum = 0.0; float cnt = cfg.x;
    for (int i = 0; i < 14; i++) {
      if (float(i) >= cnt) break;
      float a = (float(i) + jit) / cnt;
      float ang = float(i) * 2.399963 + jit * 6.2831853;
      vec2 q = vUV + vec2(cos(ang), sin(ang)) * sqrt(a) * rpx * info.xy;
      float qd = distAt(q); if (qd <= 0.0) continue;
      vec3 v = rayAt(q) * qd - P;
      float vv = dot(v, v); float f = max(1.0 - vv / (R * R), 0.0);
      sum += f * max((dot(v, N) - 0.012 * (1.0 + d * 0.12)) / sqrt(vv + 0.002), 0.0);
    }
    ao = pow(clamp(1.0 - 2.1 * sum / cnt, 0.0, 1.0), 1.25);
    ao = mix(ao, 1.0, smoothstep(55.0, 90.0, d));
  }

  // Névoa: densa perto do chão, com fiapos de ruído levados pelo vento.
  float far = min(d, 75.0); float n = cfg.y; float dt = far / n;
  float T = 1.0; float sunS = 0.0;
  float mu = dot(ray, -gfxSun); const float g = 0.62;
  float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.32 + 0.12;
  for (int i = 0; i < 18; i++) {
    if (float(i) >= n) break;
    vec3 p = camPos + ray * ((float(i) + jit) * dt);
    float dens = cfg.z * exp(-max(p.y, 0.0) * 0.075) * (0.35 + 1.3 * gfxNoise(p * vec3(0.09, 0.16, 0.09) + vec3(info.w * 0.12, 0.0, info.w * 0.07)));
    float a = 1.0 - exp(-dens * dt);
    sunS += T * a * sunAt(p) * phase;
    T *= 1.0 - a;
  }
  // Além do alcance dos passos: conta fechada da mesma névoa baixa.
  if (d > 75.0) {
    float y0 = max(camPos.y + ray.y * 75.0, 0.0);
    float y1 = max(camPos.y + ray.y * min(d, 420.0), 0.0);
    float a = 1.0 - exp(-cfg.z * 0.5 * (min(d, 420.0) - 75.0) * exp(-0.5 * (y0 + y1) * 0.075));
    sunS += T * a * phase * 0.8; T *= 1.0 - a;
  }
  gl_FragColor = vec4(ao, sunS, 1.0 - T, d);
}`;

Effect.ShadersStore.gfxMixFragmentShader = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler; // resultado de meia resolução
uniform sampler2D sceneSampler;
uniform vec2 px;
void main(void) {
  vec4 scene = textureLod(sceneSampler, vUV, 0.0);
  float d = scene.a - 2.0;
  vec4 acc = vec4(0.0); float w = 0.0;
  // Borrão que respeita as bordas (compara distâncias), tira o granulado do sorteio.
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
    vec4 s = textureLod(textureSampler, vUV + (vec2(float(x), float(y)) + 0.5) * px, 0.0);
    float k = 1.0 / (0.02 + abs(s.a - d) / max(d * 0.05, 0.05));
    acc += s * k; w += k;
  }
  acc /= w;
  vec3 c = scene.rgb;
  if (d > 0.0) {
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float ao = mix(acc.r, 1.0, smoothstep(0.9, 2.0, lum));
    c *= mix(vec3(0.10, 0.09, 0.12), vec3(1.0), ao);
    c = c * (1.0 - acc.b) + vec3(0.36, 0.47, 0.60) * acc.b * 0.8 + vec3(1.0, 0.78, 0.50) * acc.g;
  }
  gl_FragColor = vec4(c, 1.0);
}`;

/** Céu desenhado por shader (domo em volta da câmera). */
Effect.ShadersStore.gfxSkyVertexShader = `
precision highp float; attribute vec3 position; uniform mat4 worldViewProjection; varying vec3 vDir;
void main(void) { vDir = position; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.gfxSkyFragmentShader = `
precision highp float; varying vec3 vDir; uniform float time;
${NOISE_GLSL}
${SKY_GLSL}
void main(void) { gl_FragColor = vec4(gfxSky(normalize(vDir), time), 902.0); }`;

export class Atmosphere {
  private readonly calc: PostProcess;
  private readonly mix: PostProcess;
  private attached = false;
  private readonly world = new Matrix();
  private time = 0;
  /** Densidade da névoa (mais leve no lobby). */
  density = 0.003;

  constructor(
    scene: Scene,
    private readonly camera: Camera,
    private readonly shadows: ShadowGenerator,
    private readonly sunOn: () => boolean,
  ) {
    const engine = scene.getEngine() as Engine;
    const half = Constants.TEXTURETYPE_HALF_FLOAT;
    this.calc = new PostProcess('gfxCalc', 'gfxCalc', ['sunMatrix', 'camPos', 'camRight', 'camUp', 'camFwd', 'info', 'cfg'], ['sunShadow'], 1, null, Texture.BILINEAR_SAMPLINGMODE, engine, false, null, half);
    this.mix = new PostProcess('gfxMix', 'gfxMix', ['px'], ['sceneSampler'], 0.5, null, Texture.BILINEAR_SAMPLINGMODE, engine, false, null, half);
    const right = new Vector3();
    const up = new Vector3();
    const fwd = new Vector3();
    this.calc.onApply = (e) => {
      this.time += engine.getDeltaTime() / 1000;
      const w = this.calc.width;
      const h = this.calc.height;
      const tan = Math.tan(this.camera.fov / 2);
      this.camera.getViewMatrix().invertToRef(this.world);
      Vector3.TransformNormalToRef(Vector3.RightReadOnly, this.world, right);
      Vector3.TransformNormalToRef(Vector3.UpReadOnly, this.world, up);
      Vector3.TransformNormalToRef(Vector3.LeftHandedForwardReadOnly, this.world, fwd);
      e.setVector3('camPos', this.camera.globalPosition);
      e.setVector3('camRight', right.scaleInPlace((tan * w) / h));
      e.setVector3('camUp', up.scaleInPlace(tan));
      e.setVector3('camFwd', fwd);
      e.setFloat4('info', 1 / w, 1 / h, h / (2 * tan), this.time);
      const high = gfx.level > 1;
      e.setFloat4('cfg', high ? 14 : 8, high ? 16 : 8, this.density, this.sunOn() ? 1 : 0);
      e.setMatrix('sunMatrix', this.shadows.getTransformMatrix());
      e.setDepthStencilTexture('sunShadow', this.shadows.getShadowMap());
    };
    this.mix.onApply = (e) => {
      e.setTextureFromPostProcess('sceneSampler', this.calc);
      e.setFloat2('px', 1 / this.mix.width, 1 / this.mix.height);
    };
  }

  set samples(n: number) {
    this.calc.samples = n;
  }

  /** Entra sempre antes do bloom e do resto do pós-processamento. */
  setEnabled(on: boolean): void {
    if (on === this.attached) return;
    this.attached = on;
    if (on) {
      this.camera.attachPostProcess(this.calc, 0);
      this.camera.attachPostProcess(this.mix, 1);
    } else {
      this.camera.detachPostProcess(this.calc);
      this.camera.detachPostProcess(this.mix);
    }
  }
}
