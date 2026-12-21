import {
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

export function generateMap(
  playerCount: number,
  seed: string,
  overrideWidth?: number,
  overrideHeight?: number,
): GeneratedMap {
  const spec = getMapSizeForPlayers(playerCount);
  const width = overrideWidth ?? spec.width;
  const height = overrideHeight ?? spec.height;
  const minCapDist = Math.min(spec.minCapitalDist, Math.floor(Math.min(width, height) * 0.55));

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
        const h = fbm(col * 0.14, row * 0.14, seedHash) * 0.85 + 0.15 - Math.max(0, edgeDist - 0.66) * 1.15;
        const m = fbm(col * 0.18 + 31, row * 0.18 + 17, seedHash + 503);

        // Keep outer ring ocean/coast for clean continent with bays
        const isBorder = col === 0 || col === width - 1 || row === 0 || row === height - 1;
        let terrain: TerrainId;
        if (isBorder || h < 0.23) {
          terrain = 'ocean';
        } else if (h < 0.31) {
          terrain = 'coast';
        } else if (h > 0.77 && m > 0.55) {
          terrain = 'mountain';
        } else if (h > 0.63 || m > 0.72) {
          terrain = 'hills';
        } else if (m < 0.26 && Math.abs(ny) < 0.55) {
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
      if (rng() > 0.14) continue;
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
      if (minPair > bestScore && findLandConnected(tiles, picked)) {
        bestScore = minPair;
        bestStarts = picked;
      }
    }

    if (bestStarts.length < playerCount) continue;
    if (bestScore < Math.max(6, minCapDist - (subSeed > 20 ? 3 : 0))) continue;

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
        if (TERRAINS[t.terrain].production < 2) {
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
          target.terrain = 'hills';
        }
      }
    }

    // Scatter Ancient Ruins away from starting capitals (Civ-style exploration rewards)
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

    // Place Natural Wonders (distinctive Civ exploration landmarks)
    const wonderOrder = NATURAL_WONDERS.slice().sort(() => rng() - 0.5);
    const targetWonders = Math.min(wonderOrder.length, playerCount <= 2 ? 2 : playerCount <= 4 ? 3 : 4);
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
