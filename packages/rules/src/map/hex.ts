import type { Coord } from '@veka/protocol';
import type { MatchState, TileState } from '../types.js';

export const HEX_DIRS: readonly Coord[] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

export function tileKey(q: number, r: number): string {
  return `${q},${r}`;
}

export function hexDist(a: Coord, b: Coord): number {
  const dq = a[0] - b[0];
  const dr = a[1] - b[1];
  const ds = dq + dr;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds));
}

export function hexNeighbors(q: number, r: number): Coord[] {
  return HEX_DIRS.map(([dq, dr]) => [q + dq, r + dr]);
}

export function directionIndex(from: Coord, to: Coord): number {
  const dq = to[0] - from[0];
  const dr = to[1] - from[1];
  for (let i = 0; i < HEX_DIRS.length; i++) {
    const dir = HEX_DIRS[i]!;
    if (dir[0] === dq && dir[1] === dr) return i;
  }
  return -1;
}

export function oppositeDir(dir: number): number {
  return (dir + 3) % 6;
}

export function hasRiverBetween(state: MatchState, a: Coord, b: Coord): boolean {
  const dir = directionIndex(a, b);
  if (dir < 0) return false;
  const tileA = state.tiles[tileKey(a[0], a[1])];
  const tileB = state.tiles[tileKey(b[0], b[1])];
  if (tileA && tileA.rivers.includes(dir)) return true;
  if (tileB && tileB.rivers.includes(oppositeDir(dir))) return true;
  return false;
}

export function offsetToAxial(col: number, row: number): Coord {
  const q = col - Math.floor(row / 2);
  const r = row;
  return [q, r];
}

export function axialToOffset(q: number, r: number): [number, number] {
  const col = q + Math.floor(r / 2);
  const row = r;
  return [col, row];
}

export function getTilesInRadius(state: MatchState, center: Coord, radius: number): TileState[] {
  const out: TileState[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    const rMin = Math.max(-radius, -dq - radius);
    const rMax = Math.min(radius, -dq + radius);
    for (let dr = rMin; dr <= rMax; dr++) {
      const tile = state.tiles[tileKey(center[0] + dq, center[1] + dr)];
      if (tile) out.push(tile);
    }
  }
  return out;
}

export function sortCoords(coords: Coord[]): Coord[] {
  return coords.slice().sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
}

export function isCoastalCity(state: MatchState, q: number, r: number): boolean {
  for (const [nq, nr] of hexNeighbors(q, r)) {
    const t = state.tiles[tileKey(nq, nr)];
    if (t && (t.terrain === 'coast' || t.terrain === 'ocean')) return true;
  }
  return false;
}
