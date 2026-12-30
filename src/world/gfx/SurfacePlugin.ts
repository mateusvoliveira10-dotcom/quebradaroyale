import { AbstractMesh, Material, MaterialDefines, MaterialPluginBase, PBRMaterial, RegisterMaterialPlugin, Scene, StandardMaterial, UniformBuffer } from '@babylonjs/core';
import { gfx, NOISE_GLSL } from './Shared';

/**
 * Efeitos de superfície somados aos materiais do Babylon, sem nenhum draw call a mais (o
 * jogo é limitado pelo processador, não pela placa de vídeo):
 *  - ruído procedural: manchas largas e grão fino em coordenadas de mundo (só no cenário parado);
 *  - relevo (normal mapping) tirado da própria textura e do ruído, onde não há normal map;
 *  - rugosidade por pixel, também tirada da textura: poros foscos, partes lisas com brilho;
 *  - oclusão nas frestas da textura (a dos cantos entre objetos fica em Atmosphere);
 *  - luz atravessando pele e folhas (subsurface) e contorno de fresnel;
 *  - emissão acima de 1 nas luzes, para o bloom pegar só o que brilha de verdade.
 * Também grava a distância até a câmera no alfa dos opacos: é a "profundidade" que a
 * oclusão e a névoa volumétrica usam, de graça.
 */

/** Luzes e brilhos: multiplicador da emissão (HDR). */
const GLOW: ReadonlyArray<[RegExp, number]> = [
  [/^(fluorescente|headlight|skylight)$|^lobby_(lampada|led|brasa)/, 2.6],
  [/^siren/, 6],
  [/^taillight$/, 2],
  [/^(muzzleMat|tracerMat)$/, 3],
  [/^(lootRing|lootBeam)/, 1.7],
  [/^sunMat$/, 2.2],
];
const LEAF = /^(leaf|palm|foliage|grass|Leaves|Flowers|Grass|arvore)/i;
/** Material que usa a textura para outra coisa (letras, desenhos): sem relevo tirado dela. */
const FLAT = /^(signMat|grafite|graffiti|poiMat|placa|mostrador|bone_emblema|cloud|contactShadow|skyMat|sunMat)/;

class SurfacePlugin extends MaterialPluginBase {
  private readonly pbr: boolean;
  private readonly glow: number;
  private readonly leaf: boolean;
  private readonly flat: boolean;
  private readonly skin: boolean;

  constructor(material: Material) {
    super(material, 'GfxSurface', 210, { GFX: false, GFX_WORLD: false, GFX_BUMP: false, GFX_LEAF: false, GFX_SKIN: false, GFX_CHAR: false, GFX_DEPTH: false });
    const n = material.name;
    this.pbr = material instanceof PBRMaterial;
    this.glow = GLOW.find(([re]) => re.test(n))?.[1] ?? 1;
    this.leaf = LEAF.test(n);
    this.flat = FLAT.test(n);
    this.skin = n.startsWith('personagem_');
    this._enable(true);
  }

  override getClassName(): string {
    return 'GfxSurfacePlugin';
  }

  override prepareDefines(d: MaterialDefines, _scene: Scene, mesh: AbstractMesh): void {
    const m = this._material as StandardMaterial | PBRMaterial;
    const on = gfx.level > 0;
    // Cenário da biblioteca de materiais (não se mexe): só ele leva ruído em posição de mundo.
    const world = on && !this.pbr && !this.flat && !m.disableLighting && (m.metadata as { castShadow?: boolean } | null)?.castShadow !== undefined;
    d.GFX = on;
    d.GFX_WORLD = world;
    d.GFX_BUMP = world && !this.leaf && !m.bumpTexture && gfx.level > 1;
    d.GFX_LEAF = on && this.leaf;
    d.GFX_SKIN = on && this.skin;
    d.GFX_CHAR = on && this.pbr && (this.skin || m.name.startsWith('roupa_'));
    d.GFX_DEPTH = on && !m.needAlphaBlendingForMesh(mesh);
  }

  override getUniforms() {
    return { ubo: [{ name: 'gfxGlow', size: 1, type: 'float' }], fragment: 'uniform float gfxGlow;' };
  }

  override bindForSubMesh(ubo: UniformBuffer): void {
    ubo.updateFloat('gfxGlow', this.glow);
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType !== 'fragment') return null;
    const definitions = `
      #ifdef GFX
      ${NOISE_GLSL}
      float gfxSunLit(float agg, float n) { return clamp(1.0 - (1.0 - agg) * n, 0.0, 1.0); }
      #endif`;
    if (this.pbr) {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: definitions,
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
          #if defined(GFX) && !defined(UNLIT)
          {
            float sunLit = gfxSunLit(aggShadow, numLights);
            float ndl = dot(normalW, -gfxSun);
            #ifdef GFX_SKIN
            // Pele: a luz entra e sai avermelhada na passagem para a sombra e nas partes finas.
            float band = smoothstep(-0.45, 0.12, ndl) * (1.0 - smoothstep(0.05, 0.65, ndl));
            float thru = pow(max(dot(viewDirectionW, normalize(gfxSun - normalW * 0.45)), 0.0), 3.0);
            finalEmissive += surfaceAlbedo * (vec3(0.80, 0.30, 0.18) * band * 0.32 + vec3(1.0, 0.34, 0.18) * thru * 0.5) * (0.25 + 0.75 * sunLit);
            #endif
            #ifdef GFX_LEAF
            float back = pow(max(dot(viewDirectionW, gfxSun), 0.0), 2.0);
            finalEmissive += surfaceAlbedo * vec3(0.85, 1.0, 0.25) * (back * 0.9 + 0.18 * max(-ndl, 0.0)) * sunLit;
            #endif
            #ifdef GFX_CHAR
            // Contorno: céu nas bordas e um fio quente do lado do sol.
            float rim = pow(1.0 - clamp(dot(normalW, viewDirectionW), 0.0, 1.0), 3.2);
            finalEmissive += rim * (vec3(0.16, 0.24, 0.36) * (0.55 + 0.45 * normalW.y) + vec3(0.75, 0.5, 0.26) * smoothstep(-0.1, 0.7, ndl) * sunLit);
            #endif
          }
          #endif`,
        CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
          #ifdef GFX_DEPTH
          finalColor.a = 2.0 + length(vPositionW - vEyePosition.xyz);
          #endif`,
      };
    }
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: definitions,
      CUSTOM_FRAGMENT_MAIN_BEGIN: `float gfxRough = 0.75;`,
      CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `
        #ifdef GFX_WORLD
        {
          vec3 wp = vPositionW;
          float dist = length(vEyePosition.xyz - wp);
          float near = 1.0 - smoothstep(18.0, 45.0, dist);
          // Manchas largas (sol, chuva, uso) que quebram a repetição das texturas.
          float macro = gfxNoise(wp * 0.23) * 0.6 + gfxNoise(wp * 0.9 + 7.3) * 0.4;
          float grain = near > 0.0 ? gfxNoise(wp * 19.0) * 0.6 + gfxNoise(wp * 47.0) * 0.4 : 0.5;
          baseColor.rgb *= 1.0 + (macro - 0.5) * 0.30 + (grain - 0.5) * 0.16 * near;
          baseColor.rgb *= mix(vec3(1.03, 1.0, 0.95), vec3(0.97, 1.0, 1.04), macro);
          float cav = 0.0;
          #ifdef DIFFUSE
          // Detalhe = textura − versão borrada dela: fresta negativa, saliência positiva.
          vec3 lumW = vec3(0.3, 0.59, 0.11);
          cav = dot(texture2D(diffuseSampler, vDiffuseUV).rgb - texture2D(diffuseSampler, vDiffuseUV, 4.0).rgb, lumW);
          baseColor.rgb *= 1.0 - clamp(-cav * 0.9, 0.0, 0.3);
          #endif
          #ifdef GFX_BUMP
          if (dist < 60.0) {
            float hgt = cav * 0.016 + (grain - 0.5) * 0.0022 * near;
            vec3 sx = dFdx(wp); vec3 sy = dFdy(wp);
            vec3 r1 = cross(sy, normalW); vec3 r2 = cross(normalW, sx);
            float det = dot(sx, r1);
            vec3 g = sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2);
            float lim = abs(det) * 0.9;
            g *= min(1.0, lim / max(length(g), 1e-9));
            normalW = normalize(abs(det) * normalW - g * (1.0 - smoothstep(25.0, 60.0, dist)));
          }
          #endif
          // Tinta clara não passa de 1: senão o bloom pegava a faixa de pedestres.
          baseColor.rgb = min(baseColor.rgb, vec3(1.0));
          gfxRough = clamp(0.62 - cav * 1.1 + (macro - 0.5) * 0.75 + (grain - 0.5) * 0.25 * near, 0.12, 1.0);
        }
        #endif`,
      // Rugosidade por pixel: liso = brilho estreito e forte; áspero = largo e fraco.
      '!float glossiness=vSpecularColor\\.a;vec3 specularColor=vSpecularColor\\.rgb;': `
        float glossiness=vSpecularColor.a;vec3 specularColor=vSpecularColor.rgb;
        #ifdef GFX_WORLD
        glossiness = max(glossiness * mix(2.4, 0.35, gfxRough), 4.0);
        specularColor *= mix(2.6, 0.3, gfxRough);
        #endif`,
      CUSTOM_FRAGMENT_BEFORE_FOG: `
        #if defined(GFX) && defined(NORMAL)
        {
          float sunLit = gfxSunLit(aggShadow, numLights);
          #ifdef GFX_LEAF
          float back = pow(max(dot(viewDirectionW, gfxSun), 0.0), 2.0);
          color.rgb += baseColor.rgb * diffuseColor * vec3(0.8, 0.95, 0.2) * (back * 0.6 + 0.2 * max(dot(normalW, gfxSun), 0.0)) * sunLit;
          #elif defined(GFX_WORLD)
          float fr = pow(1.0 - clamp(dot(normalW, viewDirectionW), 0.0, 1.0), 4.0);
          color.rgb += vec3(0.62, 0.78, 0.95) * fr * (1.0 - gfxRough) * (0.25 + 0.3 * clamp(normalW.y, 0.0, 1.0));
          #endif
        }
        #endif`,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
        #ifdef GFX
        color.rgb *= gfxGlow;
        #endif
        #ifdef GFX_DEPTH
        color.a = 2.0 + length(vPositionW - vEyePosition.xyz);
        #endif`,
    };
  }
}

/** Liga os efeitos em todo material criado daqui em diante (chamar antes de carregar o mundo). */
export function installSurfaceEffects(): void {
  RegisterMaterialPlugin('GfxSurface', (material) => {
    return material instanceof StandardMaterial || material instanceof PBRMaterial ? new SurfacePlugin(material) : null;
  });
}
