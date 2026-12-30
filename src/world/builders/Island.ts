import { Color3, DynamicTexture, MeshBuilder, StandardMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import { instantiateModel } from '../ModelInstance';
import { WORLD } from '../../core/config';
import { Rng } from '../../utils/random';
import { LAKE, LAKES, OUTER_POIS, RIVERS, SEA_LEVEL, Terrain, TerrainPoi, waterEdgeDistance } from '../Terrain';
import { WorldAssets } from '../WorldAssets';
import { WaterSurfaces } from '../gfx/WaterSurface';
import { clearWater, registerDefaultWater } from '../Water';
import { WorldBuilder } from '../WorldBuilder';
import { buildHouse, HouseInfo } from './House';
import { addCar, addFootballField, addPlasticChair, addPlasticTable, addSign } from './Props';
import { scatterNature } from './Natureza';
import { buildRoads, roadAt } from './Roads';
import { buildRegioes } from './Bairros';
import { addUnderbrush, pickSpecies, placeCacamba, placeProp, placeTextured, placeTree, prop } from './Vegetation';

export interface IslandResult {
  houses: HouseInfo[];
  loot: Array<{ pos: Vector3; tier: 0 | 1 | 2 }>;
  /** Áreas onde o espalhamento de vegetação da comunidade não deve pôr nada. */
  blocked: Array<{ x0: number; x1: number; z0: number; z1: number }>;
}

/**
 * Anel externo da ilha (fora da comunidade): mar, lagoa e o conteúdo de cada área com nome
 * (Vila dos Pescadores, Lagoa Azul, Pedreira, Ferro-Velho, Pico do Mirante, Sítio do Seu Zé,
 * Mata do Sabiá e Campo de Várzea), mais árvores pelos morros. Tudo assentado na altura do
 * terreno. Gerador próprio: a comunidade sorteada antes não muda.
 */
export function buildIsland(b: WorldBuilder, terrain: Terrain): IslandResult {
  const rng = new Rng(880011);
  const m = b.mats;
  const out: IslandResult = { houses: [], loot: [], blocked: [] };
  const H = (x: number, z: number) => terrain.height(x, z);
  const loot = (x: number, z: number, tier: 0 | 1 | 2, dy = 0.1) => out.loot.push({ pos: new Vector3(x, H(x, z) + dy, z), tier });
  const poi = (name: string) => OUTER_POIS.find((p) => p.name === name)!;
  const used: Array<[number, number, number]> = [];
  const free = (x: number, z: number, r: number) => !used.some(([ux, uz, ur]) => (ux - x) ** 2 + (uz - z) ** 2 < (ur + r) ** 2);
  const reserve = (x: number, z: number, r: number) => used.push([x, z, r]);

  clearWater();
  registerDefaultWater();
  buildWater(b);

  // ---------------------------------------------------------- Vila dos Pescadores
  {
    const p = poi('VILA DOS PESCADORES');
    const spots: Array<[number, number, 1 | -1]> = [[-18, -14, 1], [-4, -16, 1], [10, -14, 1], [-14, 6, -1], [4, 8, -1]];
    for (const [ox, oz, front] of spots) {
      const x0 = p.x + ox;
      const z0 = p.z + oz;
      const info = buildHouse(b, rng, { x0, z0, w: rng.range(6, 8), d: rng.range(6, 7.5), base: 0, floors: rng.chance(0.4) ? 2 : 1, front, stair: rng.chance(0.5), puxadinho: false });
      out.houses.push(info);
      reserve(x0 + 3.5, z0 + 3.5, 6);
      loot(x0 + 3, z0 + 3, 1, 0.1);
    }
    // Píer de madeira entrando no mar, com quiosque e mesas de plástico.
    const pierX = p.x + 2;
    const pierZ0 = p.z + 22;
    const pierLen = Math.max(14, WORLD.radius + 18 - Math.hypot(pierX, pierZ0));
    b.box({ w: 3, h: 0.18, d: pierLen, x: pierX, z: pierZ0 + pierLen / 2, y: 0.9, mat: m.hq.madeira, tile: 1.2, collide: true });
    for (let k = 0; k <= pierLen; k += 3) {
      for (const s of [-1, 1]) b.cylinder({ diameter: 0.22, h: 3.2, x: pierX + s * 1.35, y: -2.2, z: pierZ0 + k, mat: m.bark, tessellation: 8 });
    }
    loot(pierX, pierZ0 + pierLen - 2, 2, 1.1);
    const kx = p.x - 14;
    const kz = p.z + 18;
    b.box({ w: 4, h: 0.1, d: 3, x: kx, z: kz, y: 2.6, mat: m.hq.fibrocimento, tile: 1.5 });
    for (const [ox, oz] of [[-1.9, -1.4], [1.9, -1.4], [-1.9, 1.4], [1.9, 1.4]]) b.box({ w: 0.12, h: 2.6, d: 0.12, x: kx + ox, z: kz + oz, y: 0, mat: m.hq.madeira, tile: 0.6, collide: true });
    b.box({ w: 3.6, h: 1.0, d: 0.6, x: kx, z: kz - 1.1, y: 0, mat: m.hq.madeira, tile: 1, collide: true });
    for (let i = 0; i < 3; i++) {
      const tx = kx - 4 + i * 4;
      addPlasticTable(b, tx, 0, kz + 4, m.plasticRed);
      addPlasticChair(b, tx - 0.8, 0, kz + 4, Math.PI / 2, m.plasticRed);
      addPlasticChair(b, tx + 0.8, 0, kz + 4, -Math.PI / 2, m.plasticRed);
    }
    for (let i = 0; i < 9; i++) {
      const a = rng.range(0, Math.PI * 2);
      const x = p.x + Math.cos(a) * rng.range(18, 30);
      const z = p.z + Math.sin(a) * rng.range(18, 30);
      if (free(x, z, 2)) placeTree(b, 'coqueiro', x, H(x, z), z, rng.range(0, 6), rng.range(0.9, 1.2));
    }
    addCar(b, rng, p.x + 18, p.z - 4, Math.PI / 2);
    // Estátua do tubarão com o mergulhador na gaiola, no meio da praça.
    if (placeTextured(b, 'tubarao', p.x - 3, -0.05, p.z - 0.5, Math.PI * 0.85, 1)) {
      b.collider(6.5, 1.2, 6.5, p.x - 3, 0.6, p.z - 0.5);
      b.collider(3, 4.5, 3, p.x - 3, 2.6, p.z - 0.5);
    }
    // Barco de pesca atracado ao lado do píer (balança na água) e dois puxados na areia.
    floatingBoat(b, pierX + 4.6, pierZ0 + pierLen * 0.62, 0.08);
    for (const [ox, oz, ry] of [[-22, 30, 0.5], [24, 27, -0.4]] as const) {
      const bx = p.x + ox;
      const bz = p.z + oz;
      placeTextured(b, 'barco', bx, H(bx, bz) - 0.35, bz, ry, 0.75, [2.4, 1.6]);
    }
    // Caixas de peixe (engradados), tambores e redes perto do píer.
    for (let i = 0; i < 4; i++) placeTextured(b, 'barril', pierX - 3 + i * 0.7, 0, pierZ0 - 2.5, rng.range(0, 6), 1, [0.6, 0.88]);
    for (let i = 0; i < 6; i++) b.box({ w: 0.7, h: 0.32, d: 0.45, x: pierX + 3 + (i % 3) * 0.75, z: pierZ0 - 2 + Math.floor(i / 3) * 0.5, y: Math.floor(i / 3) * 0.32, mat: m.plasticBlue, tile: 0.7 });
    loot(p.x - 3, p.z + 5.5, 2, 0.1);
  }

  // ---------------------------------------------------------- Lagoa Azul
  {
    const deckX = LAKE.x - LAKE.r + 6;
    const deckZ = LAKE.z;
    b.box({ w: 14, h: 0.16, d: 2.4, x: deckX + 5, z: deckZ, y: LAKE.level + 0.35, mat: m.hq.madeira, tile: 1.2, collide: true });
    for (let k = 0; k <= 12; k += 3) for (const s of [-1, 1]) b.cylinder({ diameter: 0.18, h: 3, x: deckX + k, y: LAKE.level - 2.4, z: deckZ + s * 1.1, mat: m.bark, tessellation: 7 });
    loot(deckX + 11, deckZ, 2, LAKE.level + 0.55 - H(deckX + 11, deckZ));
    // Árvores em volta da margem e uma casinha de barco.
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + rng.range(-0.1, 0.1);
      const d = LAKE.r + rng.range(6, 16);
      const x = LAKE.x + Math.cos(a) * d;
      const z = LAKE.z + Math.sin(a) * d;
      if (Math.abs(a - Math.PI) < 0.25 || !free(x, z, 2.5)) continue;
      placeTree(b, pickSpecies(rng), x, H(x, z), z, rng.range(0, 6), rng.range(0.9, 1.25));
      reserve(x, z, 2.5);
    }
    const hx = LAKE.x - LAKE.r - 10;
    const hz = LAKE.z + 12;
    out.houses.push(buildHouse(b, rng, { x0: hx - 3, z0: hz - 3, w: 6, d: 6, base: H(hx, hz), floors: 1, front: -1, stair: false, puxadinho: false }));
    loot(hx, hz, 1, 0.1);
  }

  // ---------------------------------------------------------- Pedreira
  {
    const p = poi('PEDREIRA');
    for (let i = 0; i < 22; i++) {
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(4, 30);
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      const s = rng.range(0.7, 2.4);
      if (!free(x, z, s)) continue;
      boulder(b, rng, x, H(x, z), z, s);
      reserve(x, z, s);
    }
    // Montes de brita, caçambas e a picape da obra.
    for (let i = 0; i < 4; i++) {
      const x = p.x - 10 + i * 6;
      const z = p.z + 22;
      const cone = MeshBuilder.CreateCylinder('brita', { diameterTop: 0.4, diameterBottom: 5, height: 2.2, tessellation: 14 }, b.scene);
      cone.position.set(x, H(x, z) + 1.0, z);
      b.addMesh(cone, m.hq.pedra);
      b.collider(3.4, 2, 3.4, x, H(x, z) + 1, z);
    }
    const cy = H(p.x, p.z);
    loot(p.x, p.z, 2, 0.1);
    loot(p.x + 8, p.z - 6, 1, 0.1);
    for (let i = 0; i < 5; i++) {
      const x = p.x - 18 + i * 1.4;
      const z = p.z + 26;
      placeTextured(b, 'barril', x, H(x, z), z, rng.range(0, 6), 1, [0.6, 0.88]);
    }
    void cy;
    if (WorldAssets.current) {
      placeCacambaAt(b, p.x - 14, p.z - 24, 0, H(p.x - 14, p.z - 24));
      placeCacambaAt(b, p.x + 16, p.z + 18, Math.PI / 2, H(p.x + 16, p.z + 18));
    }
  }

  // ---------------------------------------------------------- Ferro-Velho
  {
    const p = poi('FERRO-VELHO');
    const half = 20;
    // Alambrado em volta (com portão aberto no lado da comunidade).
    for (const s of [-1, 1]) {
      b.box({ w: half * 2, h: 2.6, d: 0.05, x: p.x, z: p.z + s * half, y: 0, mat: m.fence, tile: 1.5, collide: true });
      if (s > 0) b.box({ w: 0.05, h: 2.6, d: half * 2, x: p.x + s * half, z: p.z, y: 0, mat: m.fence, tile: 1.5, collide: true });
      else {
        b.box({ w: 0.05, h: 2.6, d: half - 4, x: p.x - half, z: p.z - (half + 4) / 2, y: 0, mat: m.fence, tile: 1.5, collide: true });
        b.box({ w: 0.05, h: 2.6, d: half - 4, x: p.x - half, z: p.z + (half + 4) / 2, y: 0, mat: m.fence, tile: 1.5, collide: true });
      }
    }
    // Carcaças empilhadas (carros enferrujados, sem rodas no de cima).
    const assets = WorldAssets.current;
    const ids = ['hatch', 'seda', 'picape', 'besouro'] as const;
    for (let i = 0; i < 9; i++) {
      const x = p.x - 14 + (i % 3) * 12 + rng.range(-1.5, 1.5);
      const z = p.z - 12 + Math.floor(i / 3) * 11 + rng.range(-1.5, 1.5);
      const ry = rng.range(0, Math.PI * 2);
      const levels = rng.int(1, 3);
      for (let l = 0; l < levels; l++) {
        const model = assets?.cars.get(rng.pick(ids));
        if (!model) break;
        b.model(model, x + rng.range(-0.12, 0.12), l * 1.32, z + rng.range(-0.12, 0.12), ry + rng.range(-0.12, 0.12), (role) => (role === 'glass' ? m.glass : role === 'rubber' || role === 'under' ? m.rubber : m.rust));
      }
      loot(x + 3, z, l0(i), 0.1);
    }
    for (let i = 0; i < 10; i++) {
      const x = p.x + rng.range(-17, 17);
      const z = p.z + rng.range(-17, 17);
      if (!placeTextured(b, 'pneus', x, 0, z, rng.range(0, 6), rng.range(0.9, 1.15), [0.85, 1.05])) placeProp(b, 'PilhaPneus', x, 0, z, rng.range(0, 6));
    }
    for (let i = 0; i < 12; i++) placeTextured(b, 'barril', p.x + rng.range(-18, 18), 0, p.z + rng.range(-18, 18), rng.range(0, 6), 1, [0.6, 0.88]);
    // Barracão do dono.
    out.houses.push(buildHouse(b, rng, { x0: p.x + 10, z0: p.z + 10, w: 7, d: 6, base: 0, floors: 1, front: -1, stair: true, puxadinho: false }));
    out.blocked.push({ x0: p.x - half, x1: p.x + half, z0: p.z - half, z1: p.z + half });
  }

  // ---------------------------------------------------------- Pico do Mirante
  {
    const p = poi('PICO DO MIRANTE');
    const top = H(p.x, p.z);
    // Torre de antena treliçada.
    const th = 22;
    for (const [ox, oz] of [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]]) {
      b.cylinder({ diameter: 0.14, diameterTop: 0.08, h: th, x: p.x + ox * 0.6, y: top, z: p.z + oz * 0.6, mat: m.metal, tessellation: 6, rx: oz * -0.03, rz: ox * 0.03, collide: true });
    }
    for (let y = 2; y < th; y += 2.5) {
      const k = 1 - (y / th) * 0.55;
      for (const s of [-1, 1]) {
        b.box({ w: 1.5 * k, h: 0.06, d: 0.06, x: p.x, z: p.z + s * 0.72 * k, y: top + y, mat: m.metal });
        b.box({ w: 0.06, h: 0.06, d: 1.5 * k, x: p.x + s * 0.72 * k, z: p.z, y: top + y, mat: m.metal });
      }
    }
    const lamp = MeshBuilder.CreateSphere('luzTorre', { diameter: 0.4, segments: 8 }, b.scene);
    lamp.position.set(p.x, top + th + 0.3, p.z);
    b.addMesh(lamp, m.sirenRed);
    // Mirante com guarda-corpo e bancos.
    b.box({ w: 10, h: 0.2, d: 10, x: p.x, z: p.z + 7, y: top - 0.1, mat: m.hq.concreto, tile: 2, collide: true });
    for (let i = 0; i < 2; i++) b.box({ w: 2, h: 0.45, d: 0.45, x: p.x - 2 + i * 4, z: p.z + 10, y: top + 0.1, mat: m.hq.madeira, tile: 1, collide: true });
    loot(p.x + 2, p.z + 6, 2, 0.25);
    loot(p.x - 3, p.z + 4, 1, 0.25);
    addSign(b, 'MIRANTE', { x: p.x, y: top + 1.2, z: p.z + 12.2, width: 3, height: 0.8, facing: 1, bg: '#2a5a2a', fg: '#ffffff', board: true });
  }

  // ---------------------------------------------------------- Sítio do Seu Zé
  {
    const p = poi('SÍTIO DO SEU ZÉ');
    out.houses.push(buildHouse(b, rng, { x0: p.x - 4, z0: p.z - 4, w: 9, d: 7, base: 0, floors: 1, front: 1, stair: false, puxadinho: false }));
    loot(p.x, p.z, 1);
    // Horta em canteiros, cerca de madeira e bananeiras.
    for (let i = 0; i < 6; i++) {
      const z = p.z + 10 + i * 1.6;
      b.box({ w: 12, h: 0.18, d: 0.9, x: p.x + 8, z, y: 0, mat: m.chaoMata, tile: 3 });
    }
    const fx0 = p.x - 16;
    const fx1 = p.x + 22;
    const fz0 = p.z - 14;
    const fz1 = p.z + 22;
    for (let x = fx0; x <= fx1; x += 2.5) {
      for (const z of [fz0, fz1]) b.box({ w: 0.12, h: 1.1, d: 0.12, x, z, y: 0, mat: m.hq.madeira, tile: 0.6 });
    }
    for (let z = fz0; z <= fz1; z += 2.5) for (const x of [fx0, fx1]) b.box({ w: 0.12, h: 1.1, d: 0.12, x, z, y: 0, mat: m.hq.madeira, tile: 0.6 });
    for (const z of [fz0, fz1]) for (const y of [0.45, 0.9]) b.box({ w: fx1 - fx0, h: 0.08, d: 0.05, x: (fx0 + fx1) / 2, z, y, mat: m.hq.madeira, tile: 1.5 });
    for (const x of [fx0, fx1]) for (const y of [0.45, 0.9]) b.box({ w: 0.05, h: 0.08, d: fz1 - fz0, x, z: (fz0 + fz1) / 2, y, mat: m.hq.madeira, tile: 1.5 });
    const banana = prop('Bananeira');
    for (let i = 0; i < 10 && banana; i++) {
      const x = p.x - 12 + rng.range(0, 6);
      const z = p.z + rng.range(-10, 18);
      b.model(banana, x, 0, z, rng.range(0, 6), (r) => (r === 'bark' ? m.bark : r === 'palm' || r.startsWith('leaf') ? m.palmLeaf : m.foliage), { scale: rng.range(0.9, 1.2) });
    }
    addCar(b, rng, p.x + 14, p.z - 8, 0);
    for (const [ox, oz] of [[6, -3], [6.7, -2.6], [-6, 8]]) placeTextured(b, 'barril', p.x + ox, 0, p.z + oz, rng.range(0, 6), 1, [0.6, 0.88]);
    loot(p.x + 8, p.z + 14, 0);
    out.blocked.push({ x0: fx0, x1: fx1, z0: fz0, z1: fz1 });
  }

  // ---------------------------------------------------------- Campo de Várzea
  {
    const p = poi('CAMPO DE VÁRZEA');
    addFootballField(b, p.x, p.z, 30, 18);
    loot(p.x, p.z, 1, 0.15);
    loot(p.x + 12, p.z - 7, 0, 0.15);
    out.blocked.push({ x0: p.x - 17, x1: p.x + 17, z0: p.z - 11, z1: p.z + 11 });
  }

  // ---------------------------------------------------------- Mata do Sabiá e árvores pelos morros
  {
    const p = poi('MATA DO SABIÁ');
    // Cabana de madeira no meio da mata.
    const cy = H(p.x, p.z);
    b.box({ w: 5, h: 2.6, d: 4, x: p.x, z: p.z, y: cy - 0.3, mat: m.hq.madeira, tile: 1.2, collide: true });
    b.box({ w: 5.8, h: 0.12, d: 4.8, x: p.x, z: p.z, y: cy + 2.3, mat: m.hq.telha, tile: 1.6, rx: 0.12 });
    loot(p.x + 3.5, p.z, 2, 0.1);
    loot(p.x - 8, p.z + 10, 1, 0.1);
    reserve(p.x, p.z, 6);
  }
  // Regiões novas: bairro, condomínio das mansões, fazenda e os pontos da serra e da mata.
  const reg = buildRegioes(b, terrain);
  out.loot.push(...reg.loot);
  out.blocked.push(...reg.blocked);
  used.push(...reg.used);
  console.info(`[mapa] regiões novas: ${reg.houses} casas com cômodos, ${reg.doors} portas, ${reg.pools} piscinas, ${reg.loot.length} pontos de loot`);
  // Estradas ligando a comunidade às regiões (com pontes sobre os rios) e, por último, a
  // natureza do kit por todo o anel (matas, serra, beira de rio, campos, praia).
  buildRoads(b, terrain);
  scatterNature(b, { terrain, blocked: out.blocked, used, loot: out.loot.map((l) => ({ x: l.pos.x, z: l.pos.z })) });

  // Capim e mato em touceiras por todo o anel externo (fora da praia e da água).
  const grass: Array<{ x: number; y: number; z: number; dry: boolean }> = [];
  for (let tries = 0; tries < 40000 && grass.length < 9000; tries++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(WORLD.half * 0.95, WORLD.radius - 16);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (Math.abs(x) < WORLD.half + 2 && Math.abs(z) < WORLD.half + 2) continue;
    if (waterEdgeDistance(x, z) < 1 || roadAt(x, z).d < roadAt(x, z).hw + 0.5) continue;
    if (out.blocked.some((q) => x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1)) continue;
    if (terrain.slopeNy(x, z) < 0.82) continue;
    const n = rng.int(3, 7);
    const dry = rng.chance(0.18);
    for (let k = 0; k < n; k++) {
      const px = x + rng.range(-1.2, 1.2);
      const pz = z + rng.range(-1.2, 1.2);
      grass.push({ x: px, y: H(px, pz) - 0.05, z: pz, dry });
    }
  }
  addUnderbrush(b, grass, rng);

  // Placas das áreas na entrada de cada uma (de frente para a comunidade).
  for (const q of OUTER_POIS) signAt(b, q);
  return out;
}

function l0(i: number): 0 | 1 {
  return i % 3 === 0 ? 1 : 0;
}

/** Caçamba assentada numa altura qualquer (placeCacamba assume o chão em 0). */
function placeCacambaAt(b: WorldBuilder, x: number, z: number, ry: number, y: number): void {
  const model = prop('Cacamba');
  if (!model) {
    placeCacamba(b, x, z, ry);
    return;
  }
  placeProp(b, 'Cacamba', x, y, z, ry);
}

/** Pedra grande irregular (icosfera achatada e girada), com colisão. */
function boulder(b: WorldBuilder, rng: Rng, x: number, y: number, z: number, s: number): void {
  const st = MeshBuilder.CreateIcoSphere('rocha', { radius: 1, subdivisions: 2 }, b.scene);
  const pos = st.getVerticesData('position')!;
  for (let i = 0; i < pos.length; i += 3) {
    const n = 1 + 0.18 * Math.sin(pos[i] * 5 + x) * Math.cos(pos[i + 2] * 4 + z) + 0.1 * Math.sin(pos[i + 1] * 7);
    pos[i] *= n;
    pos[i + 1] *= n;
    pos[i + 2] *= n;
  }
  st.setVerticesData('position', pos);
  st.createNormals(true);
  st.scaling.set(s * rng.range(1, 1.5), s * rng.range(0.55, 0.85), s * rng.range(0.9, 1.3));
  st.rotation.y = rng.range(0, Math.PI);
  st.position.set(x, y + s * 0.25, z);
  b.addMesh(st, b.mats.hq.pedra);
  b.collider(s * 1.6, s * 1.1, s * 1.6, x, y + s * 0.3, z);
}

/**
 * Placa da área (modelo PlacaArea de lobby_props.py: tábuas com moldura, postes roliços e
 * telhadinho) na borda voltada para o centro da ilha, com o nome entalhado e pintado na
 * madeira (textura desenhada por placa).
 */
function signAt(b: WorldBuilder, q: TerrainPoi): void {
  const t = Terrain.current!;
  const d = Math.hypot(q.x, q.z);
  const x = q.x - (q.x / d) * (q.r * 0.9);
  const z = q.z - (q.z / d) * (q.r * 0.9);
  const y = t.height(x, z) - 0.05;
  // Frente da placa (−Z do modelo) virada para o centro da ilha.
  const ry = Math.atan2(q.x / d, q.z / d);
  const m = b.mats;
  const model = prop('PlacaArea');
  if (!model) {
    addSign(b, q.name, { x, y: y + 1.6, z, width: 3.8, height: 0.9, facing: 1, bg: '#6b4a2a', fg: '#fff3d6', board: true });
    return;
  }
  b.model(model, x, y, z, ry, (role) => (role === 'wood_post' ? m.bark : role === 'roof' ? m.hq.telha : m.hq.madeira));
  const plane = MeshBuilder.CreatePlane('placaNome', { width: 2.5, height: 0.78 }, b.scene);
  // Um pouco à frente das tábuas (que ficam entre z = −0,035 e +0,035 no modelo).
  plane.position.set(x - Math.sin(ry) * 0.045, y + 1.15 + 0.42, z - Math.cos(ry) * 0.045);
  plane.rotation.y = ry;
  b.addMesh(plane, signMaterial(b, q.name));
}

/** Nome entalhado: letras queimadas na madeira com borda clara de entalhe e tinta creme. */
function signMaterial(b: WorldBuilder, name: string): StandardMaterial {
  const tex = new DynamicTexture(`placa_${name}`, { width: 1024, height: 320 }, b.scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 1024, 320);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = 150;
  ctx.font = `900 ${size}px Georgia, "Times New Roman", serif`;
  while (ctx.measureText(name).width > 940 && size > 60) {
    size -= 6;
    ctx.font = `900 ${size}px Georgia, "Times New Roman", serif`;
  }
  // Sulco escuro do entalhe, borda iluminada e a tinta por cima.
  ctx.fillStyle = 'rgba(30,16,6,0.85)';
  ctx.fillText(name, 512 + 4, 166 + 5);
  ctx.fillStyle = 'rgba(255,230,180,0.35)';
  ctx.fillText(name, 512 - 2, 166 - 2);
  ctx.fillStyle = '#f4e3b8';
  ctx.fillText(name, 512, 166);
  // Tinta gasta: falhas pequenas.
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.3 + Math.random() * 0.5})`;
    ctx.fillRect(Math.random() * 1024, Math.random() * 320, 2 + Math.random() * 6, 1 + Math.random() * 3);
  }
  tex.update();
  tex.hasAlpha = true;
  const mat = new StandardMaterial(`placa_${name}`, b.scene);
  mat.diffuseTexture = tex;
  mat.useAlphaFromDiffuseTexture = true;
  mat.specularColor = new Color3(0.05, 0.05, 0.05);
  mat.emissiveColor = new Color3(0.12, 0.1, 0.08);
  mat.zOffset = -2;
  mat.metadata = { castShadow: false };
  return mat;
}

/** Barco de pesca na água (fora do lote estático): sobe, desce e balança devagar. */
function floatingBoat(b: WorldBuilder, x: number, z: number, ry: number): void {
  const p = WorldAssets.current?.texturedProps.get('barco');
  if (!p) return;
  const node = new TransformNode('barcoNaAgua', b.scene);
  node.position.set(x, SEA_LEVEL - 0.55, z);
  node.rotation.y = ry;
  instantiateModel(p.model, (role) => p.materials.get(role) ?? null, node, 'barco');
  b.collider(3, 1.5, 6, x, SEA_LEVEL + 0.3, z, 0, ry, 0);
  let t = Math.random() * 10;
  b.scene.onBeforeRenderObservable.add(() => {
    t += b.scene.getEngine().getDeltaTime() / 1000;
    node.position.y = SEA_LEVEL - 0.55 + Math.sin(t * 0.9) * 0.12;
    node.rotation.z = Math.sin(t * 0.7) * 0.03;
    node.rotation.x = Math.sin(t * 0.55 + 1) * 0.025;
  });
}

/** Mar em volta da ilha, lagoas e rios (aparência e reflexos em gfx/WaterSurface). */
function buildWater(b: WorldBuilder): void {
  const scene = b.scene;
  const surfaces = WaterSurfaces.for(scene);
  const sea = surfaces.material('mar', { deep: [0.006, 0.09, 0.2], shallow: [0.05, 0.42, 0.44], chop: 1 });

  // Anel de mar a partir da praia (um disco inteiro aparecia por cima do chão no nível 0).
  const SEG = 160;
  const paths: Vector3[][] = [WORLD.radius + 700, WORLD.radius + 170, WORLD.radius + 60, WORLD.radius - 1].map((r) => {
    const path: Vector3[] = [];
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      path.push(new Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    }
    return path;
  });
  const ocean = MeshBuilder.CreateRibbon('mar', { pathArray: paths }, scene);
  ocean.position.y = SEA_LEVEL;
  ocean.material = sea;
  ocean.isPickable = false;

  // Lagoas: mesma água, mais verde e calma.
  const lakeMat = surfaces.material('lagoa', { deep: [0.008, 0.10, 0.10], shallow: [0.06, 0.34, 0.26], chop: 0.45 });
  for (const l of LAKES) {
    const lake = MeshBuilder.CreateDisc(`lago_${l.name}`, { radius: l.r + 2, tessellation: 48 }, scene);
    lake.rotation.x = Math.PI / 2;
    lake.position.set(l.x, l.level, l.z);
    lake.material = lakeMat;
    lake.isPickable = false;
    lake.freezeWorldMatrix();
  }
  // Rios: fita ao longo do eixo, na largura do rio, descendo com o nível; a água entra um
  // pouco na margem (a calha do relevo é mais larga que a água) e termina antes do mar.
  const riverMat = surfaces.material('rio', { deep: [0.012, 0.11, 0.09], shallow: [0.08, 0.34, 0.24], chop: 0.7 });
  for (const r of RIVERS) {
    const left: Vector3[] = [];
    const right: Vector3[] = [];
    const hw = r.width / 2 + 0.6;
    for (let i = 0; i < r.path.length; i++) {
      const [x, z] = r.path[i];
      if (Math.hypot(x, z) > WORLD.radius - 4) break;
      const [ax, az] = r.path[Math.max(0, i - 1)];
      const [bx, bz] = r.path[Math.min(r.path.length - 1, i + 1)];
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const nx = -(bz - az) / len;
      const nz = (bx - ax) / len;
      const y = r.levels[i] + 0.02;
      left.push(new Vector3(x + nx * hw, y, z + nz * hw));
      right.push(new Vector3(x - nx * hw, y, z - nz * hw));
    }
    if (left.length < 2) continue;
    const ribbon = MeshBuilder.CreateRibbon(`rio_${r.name}`, { pathArray: [left, right] }, scene);
    ribbon.material = riverMat;
    ribbon.isPickable = false;
    ribbon.freezeWorldMatrix();
  }
}
