import {
  MIN_CITY_DISTANCE,
  NATURAL_WONDERS,
  RESOURCES,
  TERRAINS,
  getMapSizeForPlayers,
  type NaturalWonderId,
  type ResourceId,
  type TerrainId,
} from '@veka/content';
import type { Coord } from '@veka/protocol';
import { createRng, hashString } from '../rng.js';
import type { TileState } from '../types.js';
import { hexDist, hexNeighbors, offsetToAxial, oppositeDir, tileKey } from './hex.js';

export interface GeneratedMap {
  width: number;
  height: number;
  subSeed: number;
  tiles: Record<string, TileState>;
  starts: Coord[];
}

function noise2D(x: number, y: number, seedHash: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + (seedHash % 10000) * 0.13) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number, seedHash: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = noise2D(ix, iy, seedHash);
  const b = noise2D(ix + 1, iy, seedHash);
  const c = noise2D(ix, iy + 1, seedHash);
  const d = noise2D(ix + 1, iy + 1, seedHash);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, seedHash: number): number {
  let val = 0;
  let amp = 0.55;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    val += amp * smoothNoise(x * freq, y * freq, seedHash + i * 97);
    freq *= 2.02;
    amp *= 0.45;
  }
  return val;
}

// On split maps a distant starting point can be a tiny rock. Require four
// possible sites, not four simultaneous cities, reachable before Navigation.
function canExpandOnLand(tiles: Record<string, TileState>, start: Coord, starts: Coord[]): boolean {
  const open = [start];
  const seen = new Set([tileKey(...start)]);
  let sites = 0;
  for (const cell of open) {
    for (const next of hexNeighbors(...cell)) {
      const key = tileKey(...next);
      if (seen.has(key)) continue;
      seen.add(key);
      const tile = tiles[key];
      if (!tile || !TERRAINS[tile.terrain].passableLand) continue;
      open.push(next);
      if (TERRAINS[tile.terrain].settleable && hexDist(start, next) <= 8
          && starts.every(c => hexDist(c, next) >= MIN_CITY_DISTANCE) && ++sites >= 4) return true;
    }
  }
  return false;
}

function findLandConnected(tiles: Record<string, TileState>, starts: Coord[]): boolean {
  if (starts.length <= 1) return true;
  const first = starts[0]!;
  const visited = new Set<string>();
  const queue: Coord[] = [first];
  visited.add(tileKey(first[0], first[1]));
  while (queue.length > 0) {
    const [q, r] = queue.shift()!;
    for (const [nq, nr] of hexNeighbors(q, r)) {
      const k = tileKey(nq, nr);
      if (visited.has(k)) continue;
      const t = tiles[k];
      if (t && TERRAINS[t.terrain].passableLand) {
        visited.add(k);
        queue.push([nq, nr]);
      }
    }
  }
  return starts.every((s) => visited.has(tileKey(s[0], s[1])));
}

export interface MapGenOptions {
  mapType?: 'continents' | 'pangaea' | 'archipelago' | 'inland_sea' | 'highlands' | 'twin_worlds';
  mapSize?: 'auto' | 'small' | 'medium' | 'large';
  waterLevel?: 'low' | 'normal' | 'high';
  resourceDensity?: 'scarce' | 'normal' | 'abundant';
  naturalWonders?: number;
  ruinsEnabled?: boolean;
}

export interface MapSummaryStats {
  landPct: number;
  mountains: number;
  resources: number;
  wonders: number;
  ruins: number;
  minStartDist: number;
}

export function summarizeGeneratedMap(map: GeneratedMap): MapSummaryStats {
  const all = Object.values(map.tiles);
  const total = Math.max(1, all.length);
  let land = 0;
  let mountains = 0;
  let resources = 0;
  let wonders = 0;
  let ruins = 0;
  for (const t of all) {
    if (t.terrain !== 'ocean' && t.terrain !== 'coast') land++;
    if (t.terrain === 'mountain') mountains++;
    if (t.resource) resources++;
    if (t.naturalWonder) wonders++;
    if (t.ruins) ruins++;
  }
  let minStartDist = 0;
  if (map.starts.length >= 2) {
    minStartDist = 999;
    for (let i = 0; i < map.starts.length; i++) {
      for (let j = i + 1; j < map.starts.length; j++) {
        minStartDist = Math.min(minStartDist, hexDist(map.starts[i]!, map.starts[j]!));
      }
    }
    if (minStartDist === 999) minStartDist = 0;
  }
  return {
    landPct: Math.round((land / total) * 100),
    mountains,
    resources,
    wonders,
    ruins,
    minStartDist,
  };
}

function resolveDimensions(playerCount: number, mapSize?: MapGenOptions['mapSize'], overrideW?: number, overrideH?: number) {
  const base = getMapSizeForPlayers(playerCount);
  if (overrideW && overrideH) return { width: overrideW, height: overrideH, minCapitalDist: base.minCapitalDist };
  if (mapSize === 'small') return { width: 32, height: 22, minCapitalDist: 9 };
  if (mapSize === 'medium') return { width: 44, height: 30, minCapitalDist: 10 };
  if (mapSize === 'large') return { width: 56, height: 36, minCapitalDist: 11 };
  return base;
}

export function generateMap(
  playerCount: number,
  seed: string,
  overrideWidth?: number,
  overrideHeight?: number,
  options?: MapGenOptions,
): GeneratedMap {
  const mapType = options?.mapType ?? 'continents';
  const waterLevel = options?.waterLevel ?? 'normal';
  const resourceDensity = options?.resourceDensity ?? 'normal';
  const ruinsEnabled = options?.ruinsEnabled ?? true;
  const spec = resolveDimensions(playerCount, options?.mapSize, overrideWidth, overrideHeight);
  const width = overrideWidth ?? spec.width;
  const height = overrideHeight ?? spec.height;
  const minCapDist = Math.min(spec.minCapitalDist, Math.floor(Math.min(width, height) * 0.55));
  const waterOffset = waterLevel === 'low' ? -0.09 : waterLevel === 'high' ? 0.1 : 0;
  const seaLevel = 0.23 + waterOffset;
  const coastLevel = 0.31 + waterOffset;
  const resChance = resourceDensity === 'scarce' ? 0.08 : resourceDensity === 'abundant' ? 0.22 : 0.14;
  const requireConnected = mapType !== 'archipelago' && mapType !== 'twin_worlds';

  for (let subSeed = 0; subSeed < 100; subSeed++) {
    const seedStr = `${seed}#${subSeed}`;
    const seedHash = hashString(seedStr);
    const rng = createRng(seedStr);
    const tiles: Record<string, TileState> = {};

    const cx = (width - 1) / 2;
    const cy = (height - 1) / 2;

    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const [q, r] = offsetToAxial(col, row);
        const nx = (col - cx) / (cx || 1);
        const ny = (row - cy) / (cy || 1);
        const edgeDist = Math.sqrt(nx * nx * 0.92 + ny * ny * 1.05);
        const nBase = fbm(col * 0.14, row * 0.14, seedHash);
        const nDetail = fbm(col * 0.24 + 19, row * 0.24 + 7, seedHash + 211);
        const m = fbm(col * 0.18 + 31, row * 0.18 + 17, seedHash + 503);

        let h: number;
        switch (mapType) {
          case 'pangaea':
            h = nBase * 0.72 + 0.34 - Math.max(0, edgeDist - 0.72) * 1.25;
            break;
          case 'archipelago':
            h = nBase * 0.48 + nDetail * 0.56 - 0.14 - Math.max(0, edgeDist - 0.78) * 0.9;
            break;
          case 'inland_sea': {
            // Land ring framing a central Mediterranean sea
            const ring = Math.max(0, 1 - Math.abs(edgeDist - 0.58) * 2.1);
            const innerHole = edgeDist < 0.36 ? (0.36 - edgeDist) * 1.85 : 0;
            h = nBase * 0.6 + ring * 0.38 - innerHole - Math.max(0, edgeDist - 0.85) * 1.1;
            break;
          }
          case 'highlands':
            h = nBase * 0.7 + 0.42 + (nDetail - 0.45) * 0.32 - Math.max(0, edgeDist - 0.88) * 1.0;
            break;
          case 'twin_worlds': {
            // Two lush continents separated by a north-south strait
            const strait = Math.exp(-(nx * nx) / 0.045) * 0.62;
            h = nBase * 0.8 + 0.24 - strait - Math.max(0, edgeDist - 0.76) * 1.1;
            break;
          }
          case 'continents':
          default:
            h = nBase * 0.85 + 0.15 - Math.max(0, edgeDist - 0.66) * 1.15;
            break;
        }

        // Keep outer ring ocean/coast for clean atlas frame
        const isBorder = col === 0 || col === width - 1 || row === 0 || row === height - 1;
        const mntCut = mapType === 'highlands' ? 0.66 : 0.77;
        // Keep the peak threshold fixed. Lower slopes can support farms.
        const hillCut = mapType === 'highlands' ? 0.60 : 0.63;
        let terrain: TerrainId;
        if (isBorder || (mapType !== 'highlands' && h < seaLevel) || (mapType === 'highlands' && h < seaLevel - 0.08)) {
          terrain = 'ocean';
        } else if (h < coastLevel) {
          terrain = 'coast';
        } else if (h > mntCut && m > (mapType === 'highlands' ? 0.42 : 0.55)) {
          terrain = 'mountain';
        } else if (h > hillCut || m > (mapType === 'highlands' ? 0.68 : 0.72)) {
          terrain = 'hills';
        } else if (m < 0.26 && Math.abs(ny) < 0.55 && mapType !== 'highlands') {
          terrain = 'desert';
        } else if (m > 0.48 && h > 0.36) {
          terrain = 'forest';
        } else if (m > 0.34) {
          terrain = 'grassland';
        } else {
          terrain = 'plains';
        }

        tiles[tileKey(q, r)] = {
          q,
          r,
          terrain,
          rivers: [],
          resource: null,
          improvement: null,
          road: false,
          ownerCity: null,
          workedByCity: null,
          lockedByCity: null,
        };
      }
    }

    // Normalize coast next to land
    for (const tile of Object.values(tiles)) {
      if (tile.terrain === 'ocean') {
        const nearLand = hexNeighbors(tile.q, tile.r).some(([nq, nr]) => {
          const t = tiles[tileKey(nq, nr)];
          return t && t.terrain !== 'ocean' && t.terrain !== 'coast';
        });
        if (nearLand) tile.terrain = 'coast';
      } else if (tile.terrain === 'coast') {
        const nearLand = hexNeighbors(tile.q, tile.r).some(([nq, nr]) => {
          const t = tiles[tileKey(nq, nr)];
          return t && t.terrain !== 'ocean' && t.terrain !== 'coast';
        });
        if (!nearLand) tile.terrain = 'ocean';
      }
    }

    // Carve several rivers from highlands toward coast
    const highlandList = Object.values(tiles).filter((t) => t.terrain === 'hills' || t.terrain === 'mountain');
    const riverCount = Math.max(3, Math.floor(playerCount * 1.8));
    for (let i = 0; i < riverCount && highlandList.length > 0; i++) {
      let cur = highlandList[Math.floor(rng() * highlandList.length)]!;
      const seen = new Set<string>();
      for (let step = 0; step < 12; step++) {
        const k = tileKey(cur.q, cur.r);
        if (seen.has(k)) break;
        seen.add(k);
        const dirs = [0, 1, 2, 3, 4, 5].sort(() => rng() - 0.5);
        let moved = false;
        for (const d of dirs) {
          const [dq, dr] = [
            [1, 0],
            [1, -1],
            [0, -1],
            [-1, 0],
            [-1, 1],
            [0, 1],
          ][d]! as [number, number];
          const nt = tiles[tileKey(cur.q + dq, cur.r + dr)];
          if (!nt) continue;
          if (!TERRAINS[cur.terrain].passableLand && cur.terrain !== 'mountain') continue;
          if (!cur.rivers.includes(d)) cur.rivers.push(d);
          const opp = oppositeDir(d);
          if (!nt.rivers.includes(opp)) nt.rivers.push(opp);
          cur = nt;
          moved = true;
          if (nt.terrain === 'coast' || nt.terrain === 'ocean') step = 99;
          break;
        }
        if (!moved) break;
      }
    }

    // Scatter resources
    const resourceIds = Object.keys(RESOURCES) as ResourceId[];
    const landTiles = Object.values(tiles).filter((t) => TERRAINS[t.terrain].settleable || t.terrain === 'coast');
    for (const tile of landTiles) {
      if (rng() > resChance) continue;
      const eligible = resourceIds.filter((rid) => RESOURCES[rid].terrains.includes(tile.terrain));
      if (eligible.length === 0) continue;
      tile.resource = eligible[Math.floor(rng() * eligible.length)]!;
    }

    // Pick starts maximizing minimum pairwise distance
    const candidates = Object.values(tiles).filter((t) => {
      if (!TERRAINS[t.terrain].settleable) return false;
      const [col, row] = [t.q + Math.floor(t.r / 2), t.r];
      return col >= 2 && col <= width - 3 && row >= 2 && row <= height - 3;
    });

    if (candidates.length < playerCount) continue;

    let bestStarts: Coord[] = [];
    let bestScore = -1;
    for (let attempt = 0; attempt < 25; attempt++) {
      const picked: Coord[] = [];
      const first = candidates[Math.floor(rng() * candidates.length)]!;
      picked.push([first.q, first.r]);

      while (picked.length < playerCount) {
        let bestCand: TileState | null = null;
        let bestCandMin = -1;
        for (let sample = 0; sample < 60; sample++) {
          const c = candidates[Math.floor(rng() * candidates.length)]!;
          const minD = Math.min(...picked.map((p) => hexDist(p, [c.q, c.r])));
          if (minD > bestCandMin) {
            bestCandMin = minD;
            bestCand = c;
          }
        }
        if (!bestCand) break;
        picked.push([bestCand.q, bestCand.r]);
      }

      if (picked.length < playerCount) continue;
      let minPair = 999;
      for (let i = 0; i < picked.length; i++) {
        for (let j = i + 1; j < picked.length; j++) {
          minPair = Math.min(minPair, hexDist(picked[i]!, picked[j]!));
        }
      }
      if (minPair <= bestScore) continue;
      if (requireConnected && subSeed <= 40 ? findLandConnected(tiles, picked)
          : picked.every(start => canExpandOnLand(tiles, start, picked))) {
        bestScore = minPair;
        bestStarts = picked;
      }
    }

    if (bestStarts.length < playerCount) continue;
    if (bestScore < Math.max(5, minCapDist - (subSeed > 20 ? 3 : 0))) continue;

    // Guarantee starting ring yields (2 tiles food>=2, 1 tile prod>=2), nearby luxury & iron/horses
    const luxuries: ResourceId[] = ['silk', 'wine', 'spices', 'gems', 'fur', 'incense'];
    const strategics: ResourceId[] = ['iron', 'horses'];
    for (let si = 0; si < bestStarts.length; si++) {
      const [sq, sr] = bestStarts[si]!;
      const center = tiles[tileKey(sq, sr)]!;
      if (center.terrain === 'desert' || center.terrain === 'hills') {
        center.terrain = 'plains';
      }
      const ring1 = hexNeighbors(sq, sr)
        .map(([nq, nr]) => tiles[tileKey(nq, nr)])
        .filter((t): t is TileState => Boolean(t && TERRAINS[t.terrain].passableLand));

      if (ring1.length < 3) {
        for (const [nq, nr] of hexNeighbors(sq, sr)) {
          const t = tiles[tileKey(nq, nr)];
          if (t && !TERRAINS[t.terrain].passableLand) t.terrain = 'plains';
        }
      }
      const landRing = hexNeighbors(sq, sr)
        .map(([nq, nr]) => tiles[tileKey(nq, nr)])
        .filter((t): t is TileState => Boolean(t && TERRAINS[t.terrain].passableLand));

      let foodCount = landRing.filter((t) => TERRAINS[t.terrain].food >= 2).length;
      for (const t of landRing) {
        if (foodCount >= 2) break;
        if (TERRAINS[t.terrain].food < 2) {
          t.terrain = 'plains';
          foodCount++;
        }
      }
      let prodCount = landRing.filter((t) => TERRAINS[t.terrain].production >= 2).length;
      for (let idx = landRing.length - 1; idx >= 0 && prodCount < 1; idx--) {
        const t = landRing[idx]!;
        if (foodCount <= 2 && TERRAINS[t.terrain].food >= 2) continue;
        if (TERRAINS[t.terrain].production < 2) {
          if (TERRAINS[t.terrain].food >= 2) foodCount--;
          t.terrain = 'hills';
          prodCount++;
        }
      }

      // Guarantee luxury within radius 4
      const nearLux = Object.values(tiles).some(
        (t) => hexDist([sq, sr], [t.q, t.r]) <= 4 && t.resource && RESOURCES[t.resource].kind === 'luxury',
      );
      if (!nearLux && landRing.length > 0) {
        const target = landRing[0]!;
        target.resource = luxuries[si % luxuries.length]!;
      }

      // Guarantee iron/horses within radius 6
      const nearStrat = Object.values(tiles).some(
        (t) =>
          hexDist([sq, sr], [t.q, t.r]) <= 6 &&
          (t.resource === 'iron' || t.resource === 'horses'),
      );
      if (!nearStrat && landRing.length > 1) {
        const target = landRing[1]!;
        target.resource = strategics[si % strategics.length]!;
        if (target.resource === 'iron' && !RESOURCES.iron.terrains.includes(target.terrain)) {
          // Iron also occurs on plains. Do not sacrifice the second food tile.
          target.terrain = foodCount <= 2 && TERRAINS[target.terrain].food >= 2 ? 'plains' : 'hills';
        }
      }
    }

    // Scatter Ancient Ruins away from starting capitals (Civ-style exploration rewards)
    if (ruinsEnabled) {
      const ruinsCandidates = Object.values(tiles).filter((t) => {
        if (!TERRAINS[t.terrain].passableLand || t.resource) return false;
        return bestStarts.every((s) => hexDist(s, [t.q, t.r]) >= 3);
      });
      const targetRuins = Math.min(ruinsCandidates.length, Math.max(6, playerCount * 4));
      let placedRuins = 0;
      for (let attempt = 0; attempt < ruinsCandidates.length * 2 && placedRuins < targetRuins; attempt++) {
        const c = ruinsCandidates[Math.floor(rng() * ruinsCandidates.length)]!;
        if (c.ruins) continue;
        const tooClose = Object.values(tiles).some((o) => o.ruins && hexDist([o.q, o.r], [c.q, c.r]) < 3);
        if (tooClose) continue;
        c.ruins = true;
        placedRuins++;
      }
    }

    // Place Natural Wonders (distinctive Civ exploration landmarks)
    const wonderOrder = NATURAL_WONDERS.slice().sort(() => rng() - 0.5);
    const defaultWonders = playerCount <= 2 ? 2 : playerCount <= 4 ? 3 : 4;
    const targetWonders = Math.min(wonderOrder.length, options?.naturalWonders ?? defaultWonders);
    const placedWonderCoords: Coord[] = [];
    for (let wi = 0; wi < targetWonders; wi++) {
      const wDef = wonderOrder[wi]!;
      const pool = Object.values(tiles).filter((t) => {
        if (t.ruins || t.resource || t.naturalWonder) return false;
        if (bestStarts.some((s) => hexDist(s, [t.q, t.r]) < 4)) return false;
        if (placedWonderCoords.some((p) => hexDist(p, [t.q, t.r]) < 6)) return false;
        if (wDef.id === 'reef') return t.terrain === 'coast';
        if (wDef.id === 'sinai') return t.terrain === 'desert' || t.terrain === 'hills' || t.terrain === 'plains';
        if (wDef.id === 'kilimanjaro') return t.terrain === 'hills' || t.terrain === 'plains' || t.terrain === 'grassland';
        return t.terrain === 'grassland' || t.terrain === 'forest' || t.terrain === 'plains';
      });
      if (pool.length === 0) continue;
      const pick = pool[Math.floor(rng() * pool.length)]!;
      pick.naturalWonder = wDef.id as NaturalWonderId;
      placedWonderCoords.push([pick.q, pick.r]);
    }

    return { width, height, subSeed, tiles, starts: bestStarts };
  }

  // Fallback deterministic flat-ish continent if random seeds exhausted
  const tiles: Record<string, TileState> = {};
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const [q, r] = offsetToAxial(col, row);
      const isBorder = col === 0 || col === width - 1 || row === 0 || row === height - 1;
      tiles[tileKey(q, r)] = {
        q,
        r,
        terrain: isBorder ? 'ocean' : (col + row) % 5 === 0 ? 'hills' : (col * 3 + row) % 4 === 0 ? 'forest' : 'plains',
        rivers: [],
        resource: (col + row) % 11 === 0 && !isBorder ? 'iron' : null,
        improvement: null,
        road: false,
        ownerCity: null,
        workedByCity: null,
        lockedByCity: null,
      };
    }
  }
  const starts: Coord[] = [];
  for (let i = 0; i < playerCount; i++) {
    const angle = (i / playerCount) * Math.PI * 2;
    const col = Math.max(3, Math.min(width - 4, Math.round(width / 2 + Math.cos(angle) * (width * 0.3))));
    const row = Math.max(3, Math.min(height - 4, Math.round(height / 2 + Math.sin(angle) * (height * 0.3))));
    starts.push(offsetToAxial(col, row));
  }
  return { width, height, subSeed: 100, tiles, starts };
}
