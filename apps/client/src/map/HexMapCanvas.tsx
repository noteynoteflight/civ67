import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import {
  NATION_BY_ID,
  NATURAL_WONDER_BY_ID,
  RESOURCES,
  TERRAINS,
  getBuyTileCost,
  type NationId,
  type NaturalWonderId,
  type ResourceId,
  type TerrainId,
} from '@veka/content';
import type { Coord, PlayerView, TileView, UnitView } from '@veka/protocol';
import {
  HEX_DIRS,
  HEX_SIZE,
  axialToPixel,
  computeReachableTiles,
  getCityEnemiesInRange,
  hexCorners,
  hexDist,
  hexToNumber,
  pixelToAxial,
  previewCityShotDamage,
  previewCombatForecast,
  previewSettleInfo,
  previewUnitPath,
  tileKey,
} from './hexMath';

export interface MapLayers {
  borders: boolean;
  resources: boolean;
  yields: boolean;
  threats: boolean;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface MapPulse {
  id: number;
  coord: Coord;
  color: string;
}

interface FloatingPopup {
  x: number;
  y: number;
  text: string;
  color: string;
  startTime: number;
  duration: number;
}

interface ProjectileFx {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  color: string;
  startTime: number;
  duration: number;
}

interface HitFlashFx {
  x: number;
  y: number;
  color: string;
  startTime: number;
  duration: number;
}

interface UnitTween {
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startTime: number;
  duration: number;
}

interface Props {
  view: PlayerView;
  selectedTile: Coord | null;
  selectedUnitId: string | null;
  selectedCityId: string | null;
  hoveredTile: Coord | null;
  cityShotMode?: boolean;
  focusPulse?: MapPulse | null;
  layers: MapLayers;
  camera: CameraState;
  rendererMode?: 'canvas2d' | 'pixi';
  onCameraChange: (cam: CameraState) => void;
  onViewportSize: (w: number, h: number) => void;
  onTileClick: (coord: Coord) => void;
  onTileRightClick: (coord: Coord) => void;
  onTileHover: (coord: Coord | null) => void;
}

const FOG_HIDDEN_HEX = '#0f1619';
const FOG_HIDDEN_INT = 0x0f1619;
const FOG_EXPLORED_ALPHA = 0.48;
const MAP_FONT = '"IBM Plex Sans", system-ui, sans-serif';

// Pointy-top hex corners start at -30° (right-top), going clockwise:
// edge 0: E (-30°→30°), edge 1: SE (30°→90°), edge 2: SW (90°→150°),
// edge 3: W (150°→210°), edge 4: NW (210°→270°), edge 5: NE (270°→330°)
function axialDirToEdge(d: number): number {
  const map = [0, 5, 4, 3, 2, 1];
  return map[d] ?? 0;
}

function drawVectorStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, outerR: number, innerR: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCrosshairVector(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.65, 0, Math.PI * 2);
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx - r * 0.35, cy);
  ctx.moveTo(cx + r * 0.35, cy);
  ctx.lineTo(cx + r, cy);
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx, cy - r * 0.35);
  ctx.moveTo(cx, cy + r * 0.35);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();
  ctx.restore();
}

function drawUnitVectorGlyph(ctx: CanvasRenderingContext2D, type: string, x: number, y: number, color = '#efe8d6') {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (type) {
    case 'settler':
      ctx.moveTo(x - 6, y + 4.5);
      ctx.lineTo(x + 6, y + 4.5);
      ctx.moveTo(x - 4.8, y + 4.5);
      ctx.lineTo(x, y - 3.2);
      ctx.lineTo(x + 4.8, y + 4.5);
      ctx.moveTo(x, y - 3.2);
      ctx.lineTo(x, y - 6.8);
      ctx.lineTo(x + 3.8, y - 5.2);
      ctx.lineTo(x, y - 3.8);
      ctx.stroke();
      break;
    case 'scout':
      ctx.arc(x, y, 5.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + 3.2, y - 3.2);
      ctx.lineTo(x + 0.8, y + 1.4);
      ctx.lineTo(x - 3.2, y + 3.2);
      ctx.lineTo(x - 0.8, y - 1.4);
      ctx.closePath();
      ctx.fill();
      break;
    case 'warrior':
      ctx.moveTo(x - 5.5, y + 5.5);
      ctx.lineTo(x + 5, y - 5);
      ctx.moveTo(x + 2, y - 5.5);
      ctx.lineTo(x + 5.5, y - 5.5);
      ctx.lineTo(x + 5.5, y - 2);
      ctx.moveTo(x + 5.5, y + 5.5);
      ctx.lineTo(x - 5, y - 5);
      ctx.moveTo(x - 5.5, y - 2);
      ctx.lineTo(x - 5.5, y - 5.5);
      ctx.lineTo(x - 2, y - 5.5);
      ctx.stroke();
      break;
    case 'archer':
      ctx.arc(x - 2.5, y, 6.2, -Math.PI * 0.44, Math.PI * 0.44);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - 1.5, y - 5.9);
      ctx.lineTo(x - 1.5, y + 5.9);
      ctx.moveTo(x - 5.5, y);
      ctx.lineTo(x + 6, y);
      ctx.moveTo(x + 3.2, y - 2.6);
      ctx.lineTo(x + 6.2, y);
      ctx.lineTo(x + 3.2, y + 2.6);
      ctx.stroke();
      break;
    case 'swordsman':
      ctx.moveTo(x, y - 6.8);
      ctx.lineTo(x, y + 4);
      ctx.moveTo(x - 4, y + 2);
      ctx.lineTo(x + 4, y + 2);
      ctx.moveTo(x, y + 4);
      ctx.lineTo(x, y + 6.8);
      ctx.stroke();
      break;
    case 'ship':
      ctx.moveTo(x - 6.5, y + 2);
      ctx.lineTo(x + 6.5, y + 2);
      ctx.lineTo(x + 4.2, y + 5.5);
      ctx.lineTo(x - 4.2, y + 5.5);
      ctx.closePath();
      ctx.moveTo(x, y + 2);
      ctx.lineTo(x, y - 6);
      ctx.moveTo(x, y - 5.2);
      ctx.quadraticCurveTo(x + 5.5, y - 2.5, x + 5.2, y + 0.5);
      ctx.lineTo(x, y + 0.5);
      ctx.stroke();
      break;
    case 'cavalry':
      ctx.moveTo(x - 5, y + 5.5);
      ctx.lineTo(x - 4, y - 0.5);
      ctx.lineTo(x + 0.5, y - 5.5);
      ctx.lineTo(x + 4.8, y - 2.2);
      ctx.lineTo(x + 2, y + 0.2);
      ctx.lineTo(x + 4.2, y + 5.5);
      ctx.stroke();
      break;
    case 'catapult':
      ctx.moveTo(x - 6, y + 2.5);
      ctx.lineTo(x + 6, y + 2.5);
      ctx.moveTo(x + 2.5, y + 2.5);
      ctx.lineTo(x - 3.5, y - 5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - 4, y + 4.2, 1.8, 0, Math.PI * 2);
      ctx.arc(x + 4, y + 4.2, 1.8, 0, Math.PI * 2);
      ctx.arc(x - 4.2, y - 5.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'infantry':
      ctx.moveTo(x - 5.5, y + 5.5);
      ctx.lineTo(x + 5.5, y - 5.5);
      ctx.moveTo(x + 3.2, y - 5.8);
      ctx.lineTo(x + 5.8, y - 3.2);
      ctx.moveTo(x - 5, y + 1.5);
      ctx.lineTo(x - 1.5, y + 5);
      ctx.stroke();
      break;
    case 'artillery':
      ctx.lineWidth = 2.4;
      ctx.moveTo(x - 2, y + 2);
      ctx.lineTo(x + 6.2, y - 4.8);
      ctx.stroke();
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(x - 2.6, y + 3.4, 3, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'tank':
      ctx.roundRect(x - 6.8, y + 0.5, 13.6, 4.6, 2.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - 3.8, y + 0.5);
      ctx.lineTo(x - 2.5, y - 3.5);
      ctx.lineTo(x + 2.6, y - 3.5);
      ctx.lineTo(x + 3.8, y + 0.5);
      ctx.moveTo(x + 2.6, y - 1.8);
      ctx.lineTo(x + 7.2, y - 1.8);
      ctx.stroke();
      break;
    default:
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
  }
  ctx.restore();
}

export function HexMapCanvas({
  view,
  selectedTile,
  selectedUnitId,
  selectedCityId,
  hoveredTile,
  cityShotMode = false,
  focusPulse = null,
  layers,
  camera,
  rendererMode = 'canvas2d',
  onCameraChange,
  onViewportSize,
  onTileClick,
  onTileRightClick,
  onTileHover,
}: Props) {
  const [fallback2D, setFallback2D] = useState(rendererMode !== 'pixi');

  useEffect(() => {
    setFallback2D(rendererMode !== 'pixi');
  }, [rendererMode]);

  if (fallback2D) {
    return (
      <Canvas2DHexMap
        view={view}
        selectedTile={selectedTile}
        selectedUnitId={selectedUnitId}
        selectedCityId={selectedCityId}
        hoveredTile={hoveredTile}
        cityShotMode={cityShotMode}
        focusPulse={focusPulse}
        layers={layers}
        camera={camera}
        onCameraChange={onCameraChange}
        onViewportSize={onViewportSize}
        onTileClick={onTileClick}
        onTileRightClick={onTileRightClick}
        onTileHover={onTileHover}
      />
    );
  }

  return (
    <PixiHexMap
      view={view}
      selectedTile={selectedTile}
      selectedUnitId={selectedUnitId}
      selectedCityId={selectedCityId}
      hoveredTile={hoveredTile}
      layers={layers}
      camera={camera}
      onCameraChange={onCameraChange}
      onViewportSize={onViewportSize}
      onTileClick={onTileClick}
      onTileRightClick={onTileRightClick}
      onTileHover={onTileHover}
      onFatalError={() => setFallback2D(true)}
    />
  );
}

/* ============================================================================
 * HiDPI HTML5 Canvas2D Hex Map Renderer (works on 100% of browsers/GPUs)
 * ========================================================================== */
function Canvas2DHexMap({
  view,
  selectedTile,
  selectedUnitId,
  selectedCityId,
  hoveredTile,
  cityShotMode = false,
  focusPulse = null,
  layers,
  camera,
  onCameraChange,
  onViewportSize,
  onTileClick,
  onTileRightClick,
  onTileHover,
}: Omit<Props, 'rendererMode'>) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: window.innerWidth, h: window.innerHeight });
  const dragRef = useRef<{ active: boolean; moved: boolean; startX: number; startY: number; camX: number; camY: number }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    camX: 0,
    camY: 0,
  });

  // Animation & FX state (lives in refs so 60fps loop doesn't thrash React state)
  const prevViewRef = useRef<PlayerView | null>(null);
  const seenFeedIdsRef = useRef<Set<string>>(new Set());
  const tweensRef = useRef<Map<string, UnitTween>>(new Map());
  const popupsRef = useRef<FloatingPopup[]>([]);
  const projectilesRef = useRef<ProjectileFx[]>([]);
  const flashesRef = useRef<HitFlashFx[]>([]);
  const pulseRef = useRef<{ x: number; y: number; color: string; startTime: number } | null>(null);
  const shakeRef = useRef<{ startTime: number; amp: number } | null>(null);
  const rafRef = useRef<number | null>(null);

  const propsRef = useRef({
    view,
    selectedTile,
    selectedUnitId,
    selectedCityId,
    hoveredTile,
    cityShotMode,
    layers,
    camera,
    onCameraChange,
    onTileClick,
    onTileRightClick,
    onTileHover,
  });
  propsRef.current = {
    view,
    selectedTile,
    selectedUnitId,
    selectedCityId,
    hoveredTile,
    cityShotMode,
    layers,
    camera,
    onCameraChange,
    onTileClick,
    onTileRightClick,
    onTileHover,
  };

  // Trigger focus ripple when user clicks a notification or jumps to a coord
  useEffect(() => {
    if (!focusPulse) return;
    const p = axialToPixel(focusPulse.coord[0], focusPulse.coord[1]);
    pulseRef.current = { x: p.x, y: p.y, color: focusPulse.color, startTime: performance.now() };
  }, [focusPulse]);

  // Diff incoming PlayerView snapshots to spawn tweens, floating popups, hit flashes & projectile tracers
  useEffect(() => {
    const prev = prevViewRef.current;
    const now = performance.now();

    if (!prev || prev.matchId !== view.matchId) {
      tweensRef.current.clear();
      popupsRef.current = [];
      projectilesRef.current = [];
      flashesRef.current = [];
      seenFeedIdsRef.current = new Set(view.feed.map((e) => e.id));
      prevViewRef.current = view;
      return;
    }

    const prevUnits = new Map(prev.units.map((u) => [u.id, u]));
    const prevCities = new Map(prev.tiles.filter((t) => t.city).map((t) => [t.city!.id, t]));
    const curUnitsById = new Map(view.units.map((u) => [u.id, u]));

    const damagedCoords: { id: string; x: number; y: number }[] = [];

    for (const u of view.units) {
      const pu = prevUnits.get(u.id);
      const curPos = axialToPixel(u.q, u.r);
      if (!pu) {
        flashesRef.current.push({ x: curPos.x, y: curPos.y, color: '#f5d47a', startTime: now, duration: 550 });
        continue;
      }
      if (pu.q !== u.q || pu.r !== u.r) {
        const from = tweensRef.current.get(u.id)
          ? { x: tweensRef.current.get(u.id)!.x, y: tweensRef.current.get(u.id)!.y }
          : axialToPixel(pu.q, pu.r);
        tweensRef.current.set(u.id, {
          x: from.x,
          y: from.y,
          fromX: from.x,
          fromY: from.y,
          toX: curPos.x,
          toY: curPos.y,
          startTime: now,
          duration: 240,
        });
      }
      if (u.hp < pu.hp) {
        const delta = u.hp - pu.hp;
        popupsRef.current.push({ x: curPos.x, y: curPos.y - 18, text: `${delta}`, color: '#ff6b63', startTime: now, duration: 1400 });
        flashesRef.current.push({ x: curPos.x, y: curPos.y, color: '#ff6b63', startTime: now, duration: 420 });
        damagedCoords.push({ id: u.id, x: curPos.x, y: curPos.y });
        shakeRef.current = { startTime: now, amp: 3.2 };
      } else if (u.hp > pu.hp) {
        popupsRef.current.push({ x: curPos.x, y: curPos.y - 18, text: `+${u.hp - pu.hp} HP`, color: '#70e088', startTime: now, duration: 1300 });
      }
      if (u.owner === view.mySeatId && u.promotionsReady > pu.promotionsReady) {
        popupsRef.current.push({ x: curPos.x, y: curPos.y - 28, text: 'Повышение', color: '#dfc282', startTime: now, duration: 1700 });
      }
    }

    // Detect vanished units that were alive last tick (killed!)
    for (const pu of prev.units) {
      if (!curUnitsById.has(pu.id)) {
        const pos = axialToPixel(pu.q, pu.r);
        flashesRef.current.push({ x: pos.x, y: pos.y, color: '#c85a53', startTime: now, duration: 500 });
        popupsRef.current.push({ x: pos.x, y: pos.y - 16, text: 'Уничтожен', color: '#eb8a83', startTime: now, duration: 1400 });
        shakeRef.current = { startTime: now, amp: 3.8 };
      }
    }

    // Detect city HP & pop changes
    for (const tile of view.tiles) {
      if (!tile.city) continue;
      const c = tile.city;
      const prevTile = prevCities.get(c.id);
      const pos = axialToPixel(tile.q, tile.r);
      if (!prevTile?.city) {
        flashesRef.current.push({ x: pos.x, y: pos.y, color: '#dfc282', startTime: now, duration: 650 });
        if (c.owner === view.mySeatId) {
          popupsRef.current.push({ x: pos.x, y: pos.y - 24, text: c.name, color: '#dfc282', startTime: now, duration: 1800 });
        }
        continue;
      }
      const pc = prevTile.city;
      if (c.hp < pc.hp) {
        popupsRef.current.push({ x: pos.x, y: pos.y - 26, text: `${c.hp - pc.hp}`, color: '#eb8a83', startTime: now, duration: 1400 });
        flashesRef.current.push({ x: pos.x, y: pos.y, color: '#c85a53', startTime: now, duration: 420 });
        shakeRef.current = { startTime: now, amp: 3.5 };
      }
      if (c.population > pc.population && c.owner === view.mySeatId) {
        popupsRef.current.push({ x: pos.x, y: pos.y - 28, text: `+1 житель (${c.population})`, color: '#8ad194', startTime: now, duration: 1600 });
      }
    }

    // Spawn projectile tracer for any attacker that fired this tick
    for (const u of view.units) {
      const pu = prevUnits.get(u.id);
      if (pu && (u.lastAttackAt > pu.lastAttackAt)) {
        const from = axialToPixel(u.q, u.r);
        let best: { x: number; y: number; dist: number } | null = null;
        for (const d of damagedCoords) {
          if (d.id === u.id) continue;
          const dd = Math.hypot(d.x - from.x, d.y - from.y);
          if (dd <= HEX_SIZE * 4.5 && (!best || dd < best.dist)) best = { x: d.x, y: d.y, dist: dd };
        }
        if (best) {
          projectilesRef.current.push({
            fromX: from.x,
            fromY: from.y - 4,
            toX: best.x,
            toY: best.y - 4,
            color: u.ranged > 0 ? '#dfc282' : '#d8885a',
            startTime: now,
            duration: 280,
          });
        }
      }
    }

    // Feed-driven city shot tracer & reward popups
    for (const ev of view.feed) {
      if (seenFeedIdsRef.current.has(ev.id)) continue;
      seenFeedIdsRef.current.add(ev.id);
      if (!ev.coord) continue;
      const p = axialToPixel(ev.coord[0], ev.coord[1]);
      if (ev.text.includes('обстрелял вражеский отряд')) {
        const shooter = view.cities.find((c) => hexDist([c.q, c.r], ev.coord!) <= 2);
        if (shooter) {
          const sp = axialToPixel(shooter.q, shooter.r);
          projectilesRef.current.push({
            fromX: sp.x,
            fromY: sp.y - 10,
            toX: p.x,
            toY: p.y - 4,
            color: '#e5a45c',
            startTime: now,
            duration: 320,
          });
        }
      } else if (ev.text.includes('руин')) {
        popupsRef.current.push({ x: p.x, y: p.y - 26, text: 'Находка!', color: '#f2dba0', startTime: now, duration: 1900 });
        flashesRef.current.push({ x: p.x, y: p.y, color: '#dfc282', startTime: now, duration: 600 });
      } else if (ev.text.includes('куплено') || ev.text.includes('нанят')) {
        popupsRef.current.push({ x: p.x, y: p.y - 30, text: 'Готово', color: '#dfc282', startTime: now, duration: 1500 });
      }
    }

    prevViewRef.current = view;
  }, [view]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      sizeRef.current = { w, h };
      onViewportSize(w, h);
    };
    resize();
    window.addEventListener('resize', resize);

    const toWorld = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const cam = propsRef.current.camera;
      return {
        x: (sx - rect.width / 2) / cam.zoom + cam.x,
        y: (sy - rect.height / 2) / cam.zoom + cam.y,
      };
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 0 || e.button === 1) {
        dragRef.current = {
          active: true,
          moved: false,
          startX: e.clientX,
          startY: e.clientY,
          camX: propsRef.current.camera.x,
          camY: propsRef.current.camera.y,
        };
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (dragRef.current.active) {
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        if (Math.hypot(dx, dy) > 5) {
          dragRef.current.moved = true;
          const cam = propsRef.current.camera;
          propsRef.current.onCameraChange({
            x: dragRef.current.camX - dx / cam.zoom,
            y: dragRef.current.camY - dy / cam.zoom,
            zoom: cam.zoom,
          });
        }
        return;
      }
      const wp = toWorld(e.clientX, e.clientY);
      const [q, r] = pixelToAxial(wp.x, wp.y);
      const exists = propsRef.current.view.tiles.some((t) => t.q === q && t.r === r);
      propsRef.current.onTileHover(exists ? [q, r] : null);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const moved = dragRef.current.moved;
      dragRef.current.active = false;
      if (!moved && e.button === 0) {
        const wp = toWorld(e.clientX, e.clientY);
        const [q, r] = pixelToAxial(wp.x, wp.y);
        if (propsRef.current.view.tiles.some((t) => t.q === q && t.r === r)) {
          propsRef.current.onTileClick([q, r]);
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const wp = toWorld(e.clientX, e.clientY);
      const [q, r] = pixelToAxial(wp.x, wp.y);
      if (propsRef.current.view.tiles.some((t) => t.q === q && t.r === r)) {
        propsRef.current.onTileRightClick([q, r]);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cam = propsRef.current.camera;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(0.45, Math.min(2.1, cam.zoom * factor));
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left - rect.width / 2;
      const sy = e.clientY - rect.top - rect.height / 2;
      const wxBefore = sx / cam.zoom + cam.x;
      const wyBefore = sy / cam.zoom + cam.y;
      propsRef.current.onCameraChange({
        x: wxBefore - sx / nextZoom,
        y: wyBefore - sy / nextZoom,
        zoom: nextZoom,
      });
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const renderFrame = (now: number) => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const {
          view: v,
          selectedTile: sTile,
          selectedUnitId: sUnitId,
          selectedCityId: sCityId,
          hoveredTile: hTile,
          cityShotMode: shotMode,
          layers: ly,
          camera: cam,
        } = propsRef.current;

        const { w, h } = sizeRef.current;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
          canvas.width = Math.max(1, Math.floor(w * dpr));
          canvas.height = Math.max(1, Math.floor(h * dpr));
          canvas.style.width = `${w}px`;
          canvas.style.height = `${h}px`;
        }

        const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);
        let shakeX = 0;
        let shakeY = 0;
        if (shakeRef.current) {
          const dt = now - shakeRef.current.startTime;
          if (dt < 140) {
            const k = 1 - dt / 140;
            shakeX = Math.sin(dt * 0.14) * shakeRef.current.amp * k;
            shakeY = Math.cos(dt * 0.19) * shakeRef.current.amp * k;
          } else {
            shakeRef.current = null;
          }
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = FOG_HIDDEN_HEX;
        ctx.fillRect(0, 0, w, h);

        ctx.translate(w / 2 - cam.x * cam.zoom + shakeX, h / 2 - cam.y * cam.zoom + shakeY);
        ctx.scale(cam.zoom, cam.zoom);

        const tileMap = new Map<string, TileView>();
        for (const t of v.tiles) tileMap.set(tileKey(t.q, t.r), t);
        const seatMap = new Map(v.seats.map((s) => [s.id, s]));
        const lowDetail = cam.zoom < 0.7;

        const pad = HEX_SIZE * 2.5;
        const minWX = cam.x - w / (2 * cam.zoom) - pad;
        const maxWX = cam.x + w / (2 * cam.zoom) + pad;
        const minWY = cam.y - h / (2 * cam.zoom) - pad;
        const maxWY = cam.y + h / (2 * cam.zoom) + pad;

        const drawHexPath = (pts: { x: number; y: number }[]) => {
          ctx.beginPath();
          ctx.moveTo(pts[0]!.x, pts[0]!.y);
          for (let i = 1; i < 6; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
          ctx.closePath();
        };

        const selUnit = sUnitId ? v.units.find((u) => u.id === sUnitId) : undefined;
        const selCity = sCityId ? v.cities.find((c) => c.id === sCityId) : undefined;
        const reachableSet =
          selUnit && selUnit.owner === v.mySeatId && selUnit.moves > 0
            ? computeReachableTiles(v, tileMap, selUnit)
            : null;
        const cityEnemies = selCity ? getCityEnemiesInRange(v, selCity) : [];

        // 1. Base terrain, rivers, roads, improvements, borders & fog
        for (const tile of v.tiles) {
          const { x, y } = axialToPixel(tile.q, tile.r);
          if (x < minWX || x > maxWX || y < minWY || y > maxWY) continue;
          const pts = hexCorners(x, y, HEX_SIZE - 0.3);

          drawHexPath(pts);
          if (tile.state === 'hidden') {
            ctx.fillStyle = '#141e22';
            ctx.fill();
            ctx.strokeStyle = 'rgba(196, 162, 98, 0.08)';
            ctx.lineWidth = 0.8;
            ctx.stroke();
            if (!lowDetail && ((Math.abs(tile.q + tile.r * 2)) % 3 === 0)) {
              ctx.strokeStyle = 'rgba(196, 162, 98, 0.06)';
              ctx.lineWidth = 0.7;
              ctx.beginPath();
              ctx.moveTo(x - 10, y + 6);
              ctx.lineTo(x + 10, y - 6);
              ctx.stroke();
            }
            continue;
          }

          const tDef = TERRAINS[(tile.terrain ?? 'plains') as TerrainId];
          ctx.fillStyle = tDef.color;
          ctx.fill();

          // Subtle cartographic bevel: gentle highlight on top-left edges
          if (!lowDetail) {
            ctx.save();
            ctx.strokeStyle = 'rgba(239, 232, 214, 0.14)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(pts[3]!.x, pts[3]!.y);
            ctx.lineTo(pts[4]!.x, pts[4]!.y);
            ctx.lineTo(pts[5]!.x, pts[5]!.y);
            ctx.stroke();
            ctx.restore();
          }

          ctx.strokeStyle = 'rgba(18, 28, 26, 0.36)';
          ctx.lineWidth = 0.95;
          ctx.stroke();

          if (!lowDetail) {
            if (tile.terrain === 'forest') {
              const trees = [{ dx: -10, dy: -2, s: 0.95 }, { dx: 8, dy: -5, s: 1 }, { dx: -1, dy: 6, s: 1.08 }];
              for (const t of trees) {
                ctx.fillStyle = 'rgba(18, 28, 24, 0.25)';
                ctx.beginPath();
                ctx.ellipse(x + t.dx + 1, y + t.dy + 3.5, 5.2 * t.s, 2.2 * t.s, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#243a2e';
                ctx.beginPath();
                ctx.moveTo(x + t.dx, y + t.dy - 9 * t.s);
                ctx.lineTo(x + t.dx - 5.8 * t.s, y + t.dy + 2.8 * t.s);
                ctx.lineTo(x + t.dx + 5.8 * t.s, y + t.dy + 2.8 * t.s);
                ctx.closePath();
                ctx.fill();
                ctx.fillStyle = '#365543';
                ctx.beginPath();
                ctx.moveTo(x + t.dx, y + t.dy - 9 * t.s);
                ctx.lineTo(x + t.dx - 5.2 * t.s, y + t.dy - 1 * t.s);
                ctx.lineTo(x + t.dx + 1 * t.s, y + t.dy + 2.8 * t.s);
                ctx.closePath();
                ctx.fill();
              }
            } else if (tile.terrain === 'hills') {
              ctx.fillStyle = 'rgba(72, 62, 46, 0.24)';
              ctx.beginPath();
              ctx.moveTo(x - 14, y + 8);
              ctx.quadraticCurveTo(x - 4, y - 9, x + 6, y + 8);
              ctx.fill();
              ctx.strokeStyle = '#524938';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(x - 14, y + 8);
              ctx.quadraticCurveTo(x - 4, y - 9, x + 6, y + 8);
              ctx.moveTo(x - 4, y + 10);
              ctx.quadraticCurveTo(x + 6, y - 4, x + 15, y + 10);
              ctx.stroke();
            } else if (tile.terrain === 'desert') {
              ctx.strokeStyle = 'rgba(130, 102, 58, 0.38)';
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.moveTo(x - 13, y - 2);
              ctx.quadraticCurveTo(x - 5, y - 6, x + 3, y - 2);
              ctx.moveTo(x - 6, y + 6);
              ctx.quadraticCurveTo(x + 3, y + 2, x + 12, y + 6);
              ctx.stroke();
            } else if (tile.terrain === 'mountain') {
              // Dark right face
              ctx.fillStyle = '#474c50';
              ctx.beginPath();
              ctx.moveTo(x - 2, y - 15);
              ctx.lineTo(x + 15, y + 11);
              ctx.lineTo(x + 1, y + 11);
              ctx.closePath();
              ctx.fill();
              // Lit left face
              ctx.fillStyle = '#6f7477';
              ctx.beginPath();
              ctx.moveTo(x - 16, y + 11);
              ctx.lineTo(x - 2, y - 15);
              ctx.lineTo(x + 1, y + 11);
              ctx.closePath();
              ctx.fill();
              // Snow cap
              ctx.fillStyle = '#ebe6d9';
              ctx.beginPath();
              ctx.moveTo(x - 7.5, y - 4.5);
              ctx.lineTo(x - 2, y - 15);
              ctx.lineTo(x + 4.5, y - 4.5);
              ctx.lineTo(x + 0.5, y - 6.8);
              ctx.lineTo(x - 3, y - 3.5);
              ctx.closePath();
              ctx.fill();
            } else if (tile.terrain === 'ocean' || tile.terrain === 'coast') {
              ctx.strokeStyle = tile.terrain === 'coast' ? 'rgba(182, 214, 224, 0.36)' : 'rgba(137, 179, 194, 0.28)';
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.moveTo(x - 11, y - 3);
              ctx.quadraticCurveTo(x - 5, y - 5, x + 1, y - 3);
              ctx.moveTo(x - 4, y + 6);
              ctx.quadraticCurveTo(x + 2, y + 4, x + 9, y + 6);
              ctx.stroke();
              if (tile.terrain === 'coast') {
                for (let d = 0; d < 6; d++) {
                  const [dq, dr] = HEX_DIRS[d]!;
                  const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
                  if (nt?.terrain && nt.terrain !== 'ocean' && nt.terrain !== 'coast') {
                    const edgeIdx = axialDirToEdge(d);
                    const p1 = pts[edgeIdx % 6]!;
                    const p2 = pts[(edgeIdx + 1) % 6]!;
                    ctx.strokeStyle = 'rgba(228, 222, 200, 0.48)';
                    ctx.lineWidth = 2.4;
                    ctx.beginPath();
                    ctx.moveTo(p1.x, p1.y);
                    ctx.lineTo(p2.x, p2.y);
                    ctx.stroke();
                  }
                }
              }
            }

            if (tile.rivers && tile.rivers.length > 0) {
              ctx.strokeStyle = '#4e91bd';
              ctx.lineWidth = 4.6;
              ctx.lineCap = 'round';
              for (const d of tile.rivers) {
                const edgeIdx = axialDirToEdge(d);
                const p1 = pts[edgeIdx % 6]!;
                const p2 = pts[(edgeIdx + 1) % 6]!;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
              }
              ctx.strokeStyle = 'rgba(182, 224, 245, 0.45)';
              ctx.lineWidth = 1.4;
              for (const d of tile.rivers) {
                const edgeIdx = axialDirToEdge(d);
                const p1 = pts[edgeIdx % 6]!;
                const p2 = pts[(edgeIdx + 1) % 6]!;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
              }
            }

            if (tile.road) {
              ctx.fillStyle = '#d4be8b';
              ctx.beginPath();
              ctx.arc(x, y, 3.6, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#d4be8b';
              ctx.lineWidth = 3.2;
              ctx.lineCap = 'round';
              for (let d = 0; d < 6; d++) {
                const [dq, dr] = HEX_DIRS[d]!;
                const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
                if (nt?.road) {
                  const np = axialToPixel(nt.q, nt.r);
                  ctx.beginPath();
                  ctx.moveTo(x, y);
                  ctx.lineTo((x + np.x) / 2, (y + np.y) / 2);
                  ctx.stroke();
                }
              }
            }

            if (tile.improvement && !tile.city) {
              if (tile.improvement === 'farm') {
                ctx.fillStyle = 'rgba(198, 178, 98, 0.9)';
                ctx.fillRect(x - 11, y + 7, 22, 6);
                ctx.strokeStyle = '#75672c';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(x - 10, y + 10);
                ctx.lineTo(x + 10, y + 10);
                ctx.stroke();
              } else if (tile.improvement === 'mine') {
                ctx.fillStyle = '#404549';
                ctx.beginPath();
                ctx.moveTo(x - 6, y + 14);
                ctx.lineTo(x, y + 4);
                ctx.lineTo(x + 6, y + 14);
                ctx.closePath();
                ctx.fill();
              } else if (tile.improvement === 'lumbermill') {
                ctx.fillStyle = '#754e30';
                ctx.fillRect(x - 7, y + 6, 14, 7);
              } else if (tile.improvement === 'fishery') {
                ctx.strokeStyle = '#efe8d6';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(x, y + 9, 4, 0, Math.PI * 2);
                ctx.stroke();
              }
            }
          }

          if (ly.borders && tile.ownerSeat) {
            const seat = seatMap.get(tile.ownerSeat);
            const col = seat ? NATION_BY_ID[seat.nation as NationId]?.color ?? '#c4a262' : '#c4a262';
            drawHexPath(pts);
            ctx.save();
            ctx.globalAlpha = 0.14;
            ctx.fillStyle = col;
            ctx.fill();
            ctx.restore();
            ctx.strokeStyle = col;
            ctx.lineWidth = 3.1;
            ctx.lineCap = 'round';
            for (let d = 0; d < 6; d++) {
              const [dq, dr] = HEX_DIRS[d]!;
              const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
              if (!nt || nt.ownerSeat !== tile.ownerSeat) {
                const edgeIdx = axialDirToEdge(d);
                const p1 = pts[edgeIdx % 6]!;
                const p2 = pts[(edgeIdx + 1) % 6]!;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
              }
            }
          }

          if (tile.state === 'explored') {
            drawHexPath(pts);
            ctx.fillStyle = `rgba(15, 22, 25, ${FOG_EXPLORED_ALPHA})`;
            ctx.fill();
          }

          if (tile.naturalWonder && !tile.city) {
            const nw = NATURAL_WONDER_BY_ID[tile.naturalWonder as NaturalWonderId];
            if (nw) {
              ctx.save();
              ctx.strokeStyle = `rgba(223, 194, 130, ${0.55 + 0.3 * pulse})`;
              ctx.lineWidth = 2;
              drawHexPath(hexCorners(x, y, HEX_SIZE - 3.2));
              ctx.stroke();

              if (!lowDetail) {
                if (nw.id === 'kilimanjaro') {
                  ctx.fillStyle = '#5a3d2b';
                  ctx.beginPath();
                  ctx.moveTo(x - 16, y + 10);
                  ctx.lineTo(x, y - 15);
                  ctx.lineTo(x + 16, y + 10);
                  ctx.closePath();
                  ctx.fill();
                  ctx.fillStyle = '#f5f0e2';
                  ctx.beginPath();
                  ctx.moveTo(x - 7, y - 4);
                  ctx.lineTo(x, y - 15);
                  ctx.lineTo(x + 7, y - 4);
                  ctx.closePath();
                  ctx.fill();
                  ctx.fillStyle = `rgba(235, 138, 60, ${0.65 + 0.35 * pulse})`;
                  ctx.beginPath();
                  ctx.arc(x, y - 13, 2.2, 0, Math.PI * 2);
                  ctx.fill();
                } else if (nw.id === 'reef') {
                  ctx.strokeStyle = '#52d6d6';
                  ctx.lineWidth = 2.6;
                  ctx.beginPath();
                  ctx.arc(x, y, 10 + pulse * 1.4, 0, Math.PI * 2);
                  ctx.stroke();
                  ctx.fillStyle = 'rgba(76, 194, 196, 0.55)';
                  ctx.beginPath();
                  ctx.arc(x - 4, y - 2, 5, 0, Math.PI * 2);
                  ctx.arc(x + 5, y + 2, 4, 0, Math.PI * 2);
                  ctx.fill();
                } else if (nw.id === 'fountain') {
                  ctx.fillStyle = `rgba(127, 224, 168, ${0.35 + 0.25 * pulse})`;
                  ctx.beginPath();
                  ctx.arc(x, y + 1, 11, 0, Math.PI * 2);
                  ctx.fill();
                  ctx.strokeStyle = '#7fe0a8';
                  ctx.lineWidth = 1.6;
                  ctx.beginPath();
                  ctx.arc(x, y + 1, 7 + pulse * 2, 0, Math.PI * 2);
                  ctx.stroke();
                  ctx.fillStyle = '#e8fff2';
                  ctx.beginPath();
                  ctx.arc(x, y + 1, 2.6, 0, Math.PI * 2);
                  ctx.fill();
                } else {
                  ctx.fillStyle = '#b9884c';
                  ctx.beginPath();
                  ctx.moveTo(x - 13, y + 10);
                  ctx.lineTo(x - 4, y - 12);
                  ctx.lineTo(x + 3, y - 15);
                  ctx.lineTo(x + 13, y + 10);
                  ctx.closePath();
                  ctx.fill();
                  ctx.fillStyle = '#f2dba0';
                  ctx.beginPath();
                  ctx.moveTo(x - 4, y - 12);
                  ctx.lineTo(x + 3, y - 15);
                  ctx.lineTo(x + 4, y - 3);
                  ctx.closePath();
                  ctx.fill();
                }
                ctx.font = `600 8.5px ${MAP_FONT}`;
                const nwW = ctx.measureText(nw.name).width + 8;
                ctx.fillStyle = 'rgba(16, 24, 28, 0.88)';
                ctx.strokeStyle = nw.color;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(x - nwW / 2, y + 12, nwW, 13, 2);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#f5e6bf';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(nw.name, x, y + 18.5);
              }
              ctx.restore();
            }
          }

          if (tile.ruins && !lowDetail && !tile.city) {
            ctx.save();
            ctx.fillStyle = '#d4b36a';
            ctx.strokeStyle = '#2d2414';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(x - 10, y + 8);
            ctx.lineTo(x - 10, y - 4);
            ctx.lineTo(x - 4, y - 10);
            ctx.lineTo(x + 4, y - 10);
            ctx.lineTo(x + 10, y - 4);
            ctx.lineTo(x + 10, y + 8);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#111a1e';
            ctx.fillRect(x - 3.5, y - 2, 7, 10);
            ctx.fillStyle = `rgba(246, 224, 152, ${0.65 + 0.35 * pulse})`;
            ctx.beginPath();
            ctx.arc(x, y - 5, 2.3, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          if (ly.resources && tile.resource && !lowDetail && !tile.city) {
            const rDef = RESOURCES[tile.resource as ResourceId];
            if (rDef) {
              ctx.fillStyle = rDef.color;
              ctx.beginPath();
              ctx.arc(x + 12, y - 10, 7, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#111a1e';
              ctx.lineWidth = 1.4;
              ctx.stroke();
              ctx.fillStyle = '#111a1e';
              ctx.font = `700 8px ${MAP_FONT}`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(rDef.symbol, x + 12, y - 9.8);
            }
          }

          if (ly.yields && !lowDetail && !tile.city && tile.terrain && !tile.naturalWonder) {
            const td = TERRAINS[tile.terrain as TerrainId];
            ctx.font = `700 9px ${MAP_FONT}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.strokeStyle = '#111a1e';
            ctx.lineWidth = 2.6;
            const txt = `${td.food}·${td.production}·${td.gold}`;
            ctx.strokeText(txt, x, y + 14);
            ctx.fillStyle = '#efe8d6';
            ctx.fillText(txt, x, y + 14);
          }

          // City selected overlays: worked/locked citizens & buyable neutral tiles
          const buyCost = getBuyTileCost(v.self.nation);
          if (selCity && !(tile.city?.id === selCity.id)) {
            const dCity = hexDist([selCity.q, selCity.r], [tile.q, tile.r]);
            if (tile.workedByCity === selCity.id) {
              const locked = tile.lockedByCity === selCity.id;
              ctx.fillStyle = locked ? '#dfc282' : '#5fa86b';
              ctx.beginPath();
              ctx.arc(x - 13, y - 10, 6.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#111a1e';
              ctx.lineWidth = 1.4;
              ctx.stroke();
              if (locked) {
                ctx.fillStyle = '#111a1e';
                ctx.fillRect(x - 15.2, y - 9.8, 4.4, 3.6);
                ctx.strokeStyle = '#111a1e';
                ctx.lineWidth = 1.1;
                ctx.beginPath();
                ctx.arc(x - 13, y - 10.3, 1.8, Math.PI, 0);
                ctx.stroke();
              } else {
                ctx.fillStyle = '#111a1e';
                ctx.beginPath();
                ctx.arc(x - 13, y - 10, 2, 0, Math.PI * 2);
                ctx.fill();
              }
            } else if (!tile.ownerSeat && dCity <= 2 && tile.terrain !== 'mountain') {
              ctx.save();
              ctx.setLineDash([4, 3]);
              drawHexPath(hexCorners(x, y, HEX_SIZE - 2.5));
              ctx.strokeStyle = 'rgba(223, 194, 130, 0.55)';
              ctx.lineWidth = 1.3;
              ctx.stroke();
              ctx.setLineDash([]);
              if (!lowDetail && v.self.gold >= buyCost) {
                ctx.fillStyle = 'rgba(16, 24, 28, 0.88)';
                ctx.fillRect(x - 13, y + 10, 26, 11);
                ctx.fillStyle = '#dfc282';
                ctx.font = `700 8.5px ${MAP_FONT}`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(`${buyCost}$`, x, y + 15.5);
              }
              ctx.restore();
            }
          }
        }

        // 2. Reachable tiles, attack targets, city-shot radius, settler preview
        if (reachableSet && selUnit) {
          for (const key of reachableSet) {
            const nt = tileMap.get(key);
            if (!nt) continue;
            const np = axialToPixel(nt.q, nt.r);
            drawHexPath(hexCorners(np.x, np.y, HEX_SIZE - 2.2));
            ctx.fillStyle = 'rgba(92, 198, 232, 0.16)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(130, 222, 250, 0.68)';
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }
        }

        if (selUnit && selUnit.owner === v.mySeatId && selUnit.moves > 0 && !selUnit.civilian && selUnit.lastAttackTurn !== v.turn && selUnit.cooldownLeftMs <= 0) {
          const maxRange = Math.max(1, selUnit.range);
          for (const eu of v.units) {
            if (eu.owner === v.mySeatId) continue;
            if (seatMap.get(eu.owner)?.relation !== 'war') continue;
            if (hexDist([selUnit.q, selUnit.r], [eu.q, eu.r]) <= maxRange) {
              const ep = axialToPixel(eu.q, eu.r);
              drawHexPath(hexCorners(ep.x, ep.y, HEX_SIZE - 2));
              ctx.fillStyle = `rgba(224, 82, 70, ${0.14 + 0.12 * pulse})`;
              ctx.fill();
              ctx.strokeStyle = `rgba(255, 102, 92, ${0.75 + 0.25 * pulse})`;
              ctx.lineWidth = 2.8;
              ctx.stroke();
            }
          }
        }

        // Settler 2-hex founding preview
        if (selUnit && selUnit.owner === v.mySeatId && selUnit.type === 'settler') {
          const centerCoord: Coord =
            hTile && reachableSet?.has(tileKey(hTile[0], hTile[1])) ? hTile : [selUnit.q, selUnit.r];
          const info = previewSettleInfo(v, tileMap, centerCoord[0], centerCoord[1]);
          for (const tile of v.tiles) {
            if (tile.state === 'hidden') continue;
            if (hexDist(centerCoord, [tile.q, tile.r]) <= 2) {
              const p = axialToPixel(tile.q, tile.r);
              drawHexPath(hexCorners(p.x, p.y, HEX_SIZE - 1.5));
              ctx.fillStyle = info.ok ? 'rgba(88, 196, 122, 0.16)' : 'rgba(224, 82, 70, 0.16)';
              ctx.fill();
            }
          }
          const cp = axialToPixel(centerCoord[0], centerCoord[1]);
          ctx.fillStyle = 'rgba(16, 24, 28, 0.92)';
          ctx.strokeStyle = info.ok ? '#5fa86b' : '#c85a53';
          ctx.lineWidth = 1.5;
          const badge = info.ok ? 'Основать город' : (info.reason ?? 'Нельзя');
          ctx.font = `600 10px ${MAP_FONT}`;
          const bw = Math.max(76, ctx.measureText(badge).width + 14);
          ctx.beginPath();
          ctx.roundRect(cp.x - bw / 2, cp.y - 34, bw, 17, 3);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = info.ok ? '#8ad194' : '#eb8a83';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(badge, cp.x, cp.y - 25.5);
        }

        // City ranged shot radius & pulsing target reticles
        if (selCity && selCity.canShoot && (shotMode || cityEnemies.length > 0)) {
          for (const tile of v.tiles) {
            if (tile.state === 'hidden') continue;
            const d = hexDist([selCity.q, selCity.r], [tile.q, tile.r]);
            if (d >= 1 && d <= 2) {
              const p = axialToPixel(tile.q, tile.r);
              drawHexPath(hexCorners(p.x, p.y, HEX_SIZE - 2));
              ctx.fillStyle = shotMode ? 'rgba(224, 82, 70, 0.14)' : 'rgba(224, 82, 70, 0.06)';
              ctx.fill();
              if (shotMode) {
                ctx.strokeStyle = 'rgba(255, 110, 98, 0.48)';
                ctx.lineWidth = 1.3;
                ctx.stroke();
              }
            }
          }
          for (const eu of cityEnemies) {
            const ep = axialToPixel(eu.q, eu.r);
            const dmg = previewCityShotDamage(v, tileMap, selCity, eu);
            ctx.save();
            ctx.strokeStyle = `rgba(255, 86, 78, ${0.7 + 0.3 * pulse})`;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(ep.x, ep.y, 17 + pulse * 3, 0, Math.PI * 2);
            ctx.stroke();
            // Damage preview tag
            ctx.fillStyle = 'rgba(122, 24, 20, 0.94)';
            ctx.strokeStyle = '#ff9890';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.roundRect(ep.x - 18, ep.y - 31, 36, 15, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#ffe5e3';
            ctx.font = 'bold 10px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`−${dmg}`, ep.x, ep.y - 23.5);
            ctx.restore();
          }
          if (hTile) {
            const hoveredEnemy = cityEnemies.find((u) => u.q === hTile[0] && u.r === hTile[1]);
            if (hoveredEnemy) {
              const cp = axialToPixel(selCity.q, selCity.r);
              const hp = axialToPixel(hoveredEnemy.q, hoveredEnemy.r);
              ctx.save();
              ctx.strokeStyle = '#ff5a52';
              ctx.lineWidth = 2.8;
              ctx.setLineDash([6, 4]);
              ctx.beginPath();
              ctx.moveTo(cp.x, cp.y - 8);
              ctx.quadraticCurveTo((cp.x + hp.x) / 2, Math.min(cp.y, hp.y) - 38, hp.x, hp.y - 4);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
          }
        }

        if (sTile) {
          const sp = axialToPixel(sTile[0], sTile[1]);
          drawHexPath(hexCorners(sp.x, sp.y, HEX_SIZE - 1.5));
          ctx.strokeStyle = '#f5d47a';
          ctx.lineWidth = 2.8;
          ctx.stroke();
        }

        if (hTile) {
          const hp = axialToPixel(hTile[0], hTile[1]);
          drawHexPath(hexCorners(hp.x, hp.y, HEX_SIZE - 2));
          ctx.strokeStyle = shotMode ? 'rgba(255, 110, 98, 0.9)' : 'rgba(255, 255, 255, 0.72)';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          if (selUnit && selUnit.owner === v.mySeatId && selUnit.moves > 0 && (hTile[0] !== selUnit.q || hTile[1] !== selUnit.r)) {
            const sp = axialToPixel(selUnit.q, selUnit.r);
            const dist = hexDist([selUnit.q, selUnit.r], hTile);
            const enemyAt = v.units.find((u) => u.q === hTile[0] && u.r === hTile[1] && u.owner !== v.mySeatId);
            const enemyCityAt = tileMap.get(tileKey(hTile[0], hTile[1]))?.city;
            const targetIsEnemyCity = Boolean(enemyCityAt && enemyCityAt.owner !== v.mySeatId);
            const isAttack = Boolean((enemyAt || targetIsEnemyCity) && !selUnit.civilian && dist <= Math.max(1, selUnit.range));
            if (isAttack) {
              ctx.fillStyle = '#c85a53';
              for (let i = 1; i < 6; i++) {
                const t = i / 6;
                ctx.beginPath();
                ctx.arc(sp.x + (hp.x - sp.x) * t, sp.y + (hp.y - sp.y) * t, 3.4, 0, Math.PI * 2);
                ctx.fill();
              }
              const fc = enemyAt
                ? previewCombatForecast(v, tileMap, selUnit, 'unit', enemyAt.id)
                : targetIsEnemyCity
                  ? previewCombatForecast(v, tileMap, selUnit, 'city', enemyCityAt!.id)
                  : null;
              if (fc && fc.canAttack) {
                const tag = fc.ranged ? `−${fc.attackerDamage}` : `−${fc.attackerDamage} / −${fc.defenderDamage}`;
                ctx.save();
                ctx.font = `700 10px ${MAP_FONT}`;
                const tw = Math.max(40, ctx.measureText(tag).width + 12);
                ctx.fillStyle = 'rgba(16, 24, 28, 0.94)';
                ctx.strokeStyle = '#c85a53';
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.roundRect(hp.x - tw / 2, hp.y - 34, tw, 16, 3);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#f5cdc9';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(tag, hp.x, hp.y - 26);
                ctx.restore();
              }
            } else {
              const path = previewUnitPath(v, tileMap, selUnit, hTile);
              if (path.length > 0) {
                ctx.save();
                ctx.strokeStyle = '#f5d47a';
                ctx.lineWidth = 3;
                ctx.setLineDash([6, 5]);
                ctx.beginPath();
                ctx.moveTo(sp.x, sp.y);
                for (const step of path) {
                  const pt = axialToPixel(step.coord[0], step.coord[1]);
                  ctx.lineTo(pt.x, pt.y);
                }
                ctx.stroke();
                ctx.setLineDash([]);

                const last = path[path.length - 1]!;
                const lp = axialToPixel(last.coord[0], last.coord[1]);
                ctx.fillStyle = '#111a1e';
                ctx.strokeStyle = '#dfc282';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(lp.x, lp.y, 11, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#dfc282';
                ctx.font = `700 11px ${MAP_FONT}`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(last.turnNum), lp.x, lp.y + 0.5);
                ctx.restore();
              }
            }
          }
        }

        if (ly.threats) {
          for (const eu of v.units) {
            if (eu.owner === v.mySeatId) continue;
            if (seatMap.get(eu.owner)?.relation !== 'war') continue;
            if (v.cities.some((c) => hexDist([c.q, c.r], [eu.q, eu.r]) <= 4)) {
              const ep = axialToPixel(eu.q, eu.r);
              ctx.strokeStyle = `rgba(224, 82, 70, ${0.5 + 0.4 * pulse})`;
              ctx.lineWidth = 2.4;
              ctx.beginPath();
              ctx.arc(ep.x, ep.y, HEX_SIZE * 0.86, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
        }

        // 3. Cities (Brass Atlas banners with vector capital star, growth bar, build bar & crosshair target badge)
        const cityDetailsMap = new Map(v.cities.map((c) => [c.id, c]));
        for (const tile of v.tiles) {
          if (!tile.city) continue;
          const city = tile.city;
          const detail = cityDetailsMap.get(city.id);
          const { x, y } = axialToPixel(tile.q, tile.r);
          const seat = seatMap.get(city.owner);
          const nation = seat ? NATION_BY_ID[seat.nation as NationId] : undefined;
          const col = nation?.color ?? '#c4a262';

          ctx.fillStyle = '#efe8d6';
          ctx.strokeStyle = '#192225';
          ctx.lineWidth = 1.4;
          ctx.fillRect(x - 14, y - 9, 28, 16);
          ctx.strokeRect(x - 14, y - 9, 28, 16);

          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(x - 16, y - 9);
          ctx.lineTo(x, y - 20);
          ctx.lineTo(x + 16, y - 9);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          if (city.hasWalls) {
            ctx.strokeStyle = 'rgba(217, 210, 190, 0.85)';
            ctx.lineWidth = 2.1;
            ctx.beginPath();
            ctx.arc(x, y, 22, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Red pulsing vector crosshair when own city can shoot an enemy in range!
          if (city.owner === v.mySeatId && city.canShoot && getCityEnemiesInRange(v, { q: tile.q, r: tile.r }).length > 0) {
            ctx.save();
            ctx.fillStyle = `rgba(182, 52, 46, ${0.88 + 0.12 * pulse})`;
            ctx.strokeStyle = '#f5d4d0';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(x + 19, y - 20, 9 + pulse * 1.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            drawCrosshairVector(ctx, x + 19, y - 20, 5.5, '#fff5f2');
            ctx.restore();
          }

          const growthTag = city.turnsToGrow !== undefined ? ` +${city.turnsToGrow}х` : '';
          const isCap = Boolean(city.originalCapitalOf);
          const label = `${city.name}  ${city.population}${growthTag}`;
          ctx.font = `600 11px ${MAP_FONT}`;
          const isAuto = Boolean(detail && detail.queue.length === 0 && detail.autoBuilding);
          const subText = city.buildingName
            ? `${isAuto ? 'Авто: ' : ''}${city.buildingName} · ${city.buildingTurnsLeft ?? '?'}х`
            : '';
          const iconPad = isCap ? 14 : 6;
          const bannerW = Math.max(96, ctx.measureText(label).width + 20 + iconPad, subText ? ctx.measureText(subText).width + 18 : 0);
          const bannerH = subText ? 34 : 20;

          if (city.hp < city.maxHp) {
            const pct = Math.max(0, city.hp / city.maxHp);
            ctx.fillStyle = '#2a1a1a';
            ctx.fillRect(x - bannerW / 2 + 2, y + 9, bannerW - 4, 3);
            ctx.fillStyle = pct > 0.5 ? '#5fa86b' : '#c85a53';
            ctx.fillRect(x - bannerW / 2 + 2, y + 9, (bannerW - 4) * pct, 3);
          }

          ctx.fillStyle = 'rgba(16, 24, 28, 0.94)';
          ctx.strokeStyle = city.id === sCityId ? '#dfc282' : col;
          ctx.lineWidth = city.id === sCityId ? 2.2 : 1.7;
          ctx.beginPath();
          ctx.roundRect(x - bannerW / 2, y + 12, bannerW, bannerH, 3);
          ctx.fill();
          ctx.stroke();

          if (isCap) {
            drawVectorStar(ctx, x - ctx.measureText(label).width / 2 - 6, y + 21, 4.8, 2.2, '#dfc282');
          }

          ctx.fillStyle = '#efe8d6';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, x + (isCap ? 5 : 0), y + 21);

          // Tiny green growth progress bar
          if (detail && detail.foodNeeded > 0) {
            const gp = Math.max(0, Math.min(1, detail.foodStored / detail.foodNeeded));
            ctx.fillStyle = '#090e10';
            ctx.fillRect(x - bannerW / 2 + 5, y + 27, bannerW - 10, 2.4);
            ctx.fillStyle = '#5fa86b';
            ctx.fillRect(x - bannerW / 2 + 5, y + 27, (bannerW - 10) * gp, 2.4);
          }

          if (subText) {
            ctx.font = `500 9.5px ${MAP_FONT}`;
            ctx.fillStyle = isAuto ? '#a89f8b' : '#dfc282';
            ctx.fillText(subText, x, y + 37);

            if (detail?.queue[0]) {
              const bp = Math.max(0, Math.min(1, detail.queue[0].invested / Math.max(1, detail.queue[0].cost)));
              ctx.fillStyle = '#090e10';
              ctx.fillRect(x - bannerW / 2 + 5, y + 43, bannerW - 10, 2.2);
              ctx.fillStyle = '#d2a052';
              ctx.fillRect(x - bannerW / 2 + 5, y + 43, (bannerW - 10) * bp, 2.2);
            }
          }
        }

        // 4. Units (smooth tweening, pulsing ready rings, dimmed spent units & crisp vector silhouettes)
        const unitBuckets = new Map<string, UnitView[]>();
        for (const u of v.units) {
          const k = tileKey(u.q, u.r);
          const list = unitBuckets.get(k) ?? [];
          list.push(u);
          unitBuckets.set(k, list);
        }

        for (const list of unitBuckets.values()) {
          list.forEach((u, idx) => {
            const seat = seatMap.get(u.owner);
            const nation = seat ? NATION_BY_ID[seat.nation as NationId] : undefined;
            const col = nation?.color ?? '#888888';

            const targetBase = axialToPixel(u.q, u.r);
            let base = targetBase;
            const tw = tweensRef.current.get(u.id);
            if (tw) {
              const p = (now - tw.startTime) / tw.duration;
              if (p >= 1) {
                tweensRef.current.delete(u.id);
              } else {
                const ease = 1 - Math.pow(1 - p, 3);
                tw.x = tw.fromX + (tw.toX - tw.fromX) * ease;
                tw.y = tw.fromY + (tw.toY - tw.fromY) * ease;
                base = { x: tw.x, y: tw.y };
              }
            }

            const hasCity = Boolean(tileMap.get(tileKey(u.q, u.r))?.city);
            const ox = list.length > 1 ? (idx === 0 ? -11 : 11) : 0;
            const oy = hasCity ? -15 : -2;
            const ux = base.x + ox;
            const uy = base.y + oy;

            const isOwn = u.owner === v.mySeatId;
            const isSelected = u.id === sUnitId;
            const canAct = isOwn && u.moves > 0 && !u.skipped && !u.fortified && !u.autoExplore;
            const isDone = isOwn && !isSelected && !canAct && !u.fortified && !u.autoExplore;

            ctx.save();
            if (isDone) ctx.globalAlpha = 0.56;

            if (isSelected) {
              ctx.strokeStyle = '#dfc282';
              ctx.lineWidth = 2.8;
              ctx.beginPath();
              ctx.arc(ux, uy, 17 + pulse * 1.5, 0, Math.PI * 2);
              ctx.stroke();
            } else if (canAct) {
              ctx.strokeStyle = `rgba(223, 194, 130, ${0.42 + 0.44 * pulse})`;
              ctx.lineWidth = 2.1;
              ctx.beginPath();
              ctx.arc(ux, uy, 15.5 + pulse * 2.1, 0, Math.PI * 2);
              ctx.stroke();
            }

            ctx.fillStyle = col;
            if (u.civilian) {
              ctx.strokeStyle = '#efe8d6';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.roundRect(ux - 11, uy - 11, 22, 22, 3);
              ctx.fill();
              ctx.stroke();
            } else if (u.fortified) {
              ctx.strokeStyle = '#dfc282';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(ux - 11, uy - 11);
              ctx.lineTo(ux + 11, uy - 11);
              ctx.lineTo(ux + 11, uy + 1);
              ctx.lineTo(ux, uy + 13);
              ctx.lineTo(ux - 11, uy + 1);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
            } else {
              ctx.strokeStyle = isDone ? '#263034' : '#111a1e';
              ctx.lineWidth = 1.9;
              ctx.beginPath();
              ctx.arc(ux, uy, 13, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            // Unit HP bar
            const hpPct = Math.max(0, u.hp / 100);
            ctx.fillStyle = '#0d1518';
            ctx.fillRect(ux - 13, uy + 14, 26, 4);
            ctx.fillStyle = hpPct > 0.55 ? '#5fa86b' : hpPct > 0.3 ? '#d2a052' : '#c85a53';
            ctx.fillRect(ux - 12, uy + 15, 24 * hpPct, 2);

            // Drawn crisp vector unit silhouette
            drawUnitVectorGlyph(ctx, u.type, ux, uy, '#f5f0e2');

            // Ready dot on bottom-left corner when unit can still act
            if (canAct) {
              ctx.fillStyle = '#6fd480';
              ctx.strokeStyle = '#111a1e';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.arc(ux - 11, uy + 9, 3.8, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            // Fortify defense bonus mini-badge
            if (u.fortified && u.promotionsReady === 0) {
              ctx.fillStyle = '#111a1e';
              ctx.fillRect(ux + 2, uy - 15, 16, 10);
              ctx.fillStyle = '#dfc282';
              ctx.font = `700 7.5px ${MAP_FONT}`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(u.fortifiedTurns >= 2 ? '+40' : '+20', ux + 10, uy - 9.8);
            }

            // Promotion ready golden vector chevron badge
            if (u.promotionsReady > 0) {
              ctx.fillStyle = '#dfc282';
              ctx.strokeStyle = '#111a1e';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.arc(ux + 11, uy - 11, 6, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
              ctx.strokeStyle = '#111a1e';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(ux + 8, uy - 9.5);
              ctx.lineTo(ux + 11, uy - 13);
              ctx.lineTo(ux + 14, uy - 9.5);
              ctx.stroke();
            } else if (u.autoExplore) {
              ctx.fillStyle = '#5e9db8';
              ctx.strokeStyle = '#111a1e';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.arc(ux + 11, uy - 11, 4.8, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            ctx.restore();
          });
        }

        // 5. Focus ripple (clicking notification)
        if (pulseRef.current) {
          const dt = now - pulseRef.current.startTime;
          if (dt < 1200) {
            const k = dt / 1200;
            ctx.save();
            ctx.strokeStyle = pulseRef.current.color;
            ctx.globalAlpha = 1 - k;
            ctx.lineWidth = 4 - 2.5 * k;
            ctx.beginPath();
            ctx.arc(pulseRef.current.x, pulseRef.current.y, 16 + k * 48, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else {
            pulseRef.current = null;
          }
        }

        // 6. Hit flash rings
        flashesRef.current = flashesRef.current.filter((fl) => {
          const p = (now - fl.startTime) / fl.duration;
          if (p >= 1) return false;
          ctx.save();
          ctx.strokeStyle = fl.color;
          ctx.globalAlpha = 1 - p;
          ctx.lineWidth = 4 * (1 - p);
          ctx.beginPath();
          ctx.arc(fl.x, fl.y, 12 + p * 28, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          return true;
        });

        // 7. Projectile arcs
        projectilesRef.current = projectilesRef.current.filter((pr) => {
          const p = (now - pr.startTime) / pr.duration;
          if (p >= 1) return false;
          const midX = (pr.fromX + pr.toX) / 2;
          const midY = Math.min(pr.fromY, pr.toY) - 34;
          const qx = (1 - p) * (1 - p) * pr.fromX + 2 * (1 - p) * p * midX + p * p * pr.toX;
          const qy = (1 - p) * (1 - p) * pr.fromY + 2 * (1 - p) * p * midY + p * p * pr.toY;
          ctx.save();
          ctx.strokeStyle = pr.color;
          ctx.globalAlpha = 0.55 * (1 - p * 0.5);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(pr.fromX, pr.fromY);
          ctx.quadraticCurveTo(midX, midY, qx, qy);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.fillStyle = '#fff5d1';
          ctx.beginPath();
          ctx.arc(qx, qy, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          return true;
        });

        // 8. Floating damage / heal / ruins / growth popups
        popupsRef.current = popupsRef.current.filter((po) => {
          const p = (now - po.startTime) / po.duration;
          if (p >= 1) return false;
          const rise = p * 34;
          const alpha = p < 0.7 ? 1 : (1 - p) / 0.3;
          ctx.save();
          ctx.globalAlpha = Math.max(0, alpha);
          ctx.font = `700 13.5px ${MAP_FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.strokeStyle = '#0d1518';
          ctx.lineWidth = 3.5;
          ctx.strokeText(po.text, po.x, po.y - rise);
          ctx.fillStyle = po.color;
          ctx.fillText(po.text, po.x, po.y - rise);
          ctx.restore();
          return true;
        });

        ctx.restore();

        // Update canvas cursor for targeting clarity
        if (shotMode) canvas.style.cursor = 'crosshair';
        else if (dragRef.current.active && dragRef.current.moved) canvas.style.cursor = 'grabbing';
        else if (
          hTile &&
          selUnit &&
          selUnit.owner === v.mySeatId &&
          !selUnit.civilian &&
          v.units.some((u) => u.q === hTile[0] && u.r === hTile[1] && u.owner !== v.mySeatId && seatMap.get(u.owner)?.relation === 'war')
        ) {
          canvas.style.cursor = 'crosshair';
        } else {
          canvas.style.cursor = 'grab';
        }
      }
      rafRef.current = requestAnimationFrame(renderFrame);
    };
    rafRef.current = requestAnimationFrame(renderFrame);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        display: 'block',
        touchAction: 'none',
        cursor: cityShotMode ? 'crosshair' : 'grab',
      }}
    />
  );
}

/* ============================================================================
 * Optional PixiJS WebGL Renderer (with automatic fallback to Canvas2D)
 * ========================================================================== */
function PixiHexMap({
  view,
  selectedTile,
  selectedUnitId,
  selectedCityId,
  hoveredTile,
  layers,
  camera,
  onCameraChange,
  onViewportSize,
  onTileClick,
  onTileRightClick,
  onTileHover,
  onFatalError,
}: Omit<Props, 'rendererMode'> & { onFatalError: () => void }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<Application | null>(null);
  const worldRef = useRef<Container | null>(null);
  const terrainLayerRef = useRef<Container | null>(null);
  const overlayLayerRef = useRef<Container | null>(null);
  const unitLayerRef = useRef<Container | null>(null);
  const labelLayerRef = useRef<Container | null>(null);

  const dragRef = useRef<{ active: boolean; moved: boolean; startX: number; startY: number; camX: number; camY: number }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    camX: 0,
    camY: 0,
  });

  const propsRef = useRef({
    view,
    selectedTile,
    selectedUnitId,
    selectedCityId,
    hoveredTile,
    layers,
    camera,
    onCameraChange,
    onTileClick,
    onTileRightClick,
    onTileHover,
  });
  propsRef.current = {
    view,
    selectedTile,
    selectedUnitId,
    selectedCityId,
    hoveredTile,
    layers,
    camera,
    onCameraChange,
    onTileClick,
    onTileRightClick,
    onTileHover,
  };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let disposed = false;
    let detachListeners: (() => void) | null = null;

    const app = new Application();
    void (async () => {
      try {
        await app.init({
          preference: 'webgl',
          background: FOG_HIDDEN_INT,
          resizeTo: el,
          antialias: false,
          failIfMajorPerformanceCaveat: false,
          resolution: Math.min(window.devicePixelRatio || 1, 2),
          autoDensity: true,
        });
        if (disposed) {
          app.destroy(true);
          return;
        }
        app.canvas.style.position = 'absolute';
        app.canvas.style.inset = '0';
        app.canvas.style.width = '100%';
        app.canvas.style.height = '100%';
        app.canvas.style.display = 'block';
        el.appendChild(app.canvas);
        appRef.current = app;

        const onLost = (ev: Event) => {
          ev.preventDefault();
          console.warn('WebGL context lost, falling back to Canvas2D');
          onFatalError();
        };
        app.canvas.addEventListener('webglcontextlost', onLost);

        const world = new Container();
        const terrainLayer = new Container();
        const overlayLayer = new Container();
        const unitLayer = new Container();
        const labelLayer = new Container();
        world.addChild(terrainLayer, overlayLayer, unitLayer, labelLayer);
        app.stage.addChild(world);

        worldRef.current = world;
        terrainLayerRef.current = terrainLayer;
        overlayLayerRef.current = overlayLayer;
        unitLayerRef.current = unitLayer;
        labelLayerRef.current = labelLayer;

        onViewportSize(el.clientWidth, el.clientHeight);
        const onResize = () => onViewportSize(el.clientWidth, el.clientHeight);
        window.addEventListener('resize', onResize);

        renderScene();

        const canvas = app.canvas;
        const toWorld = (clientX: number, clientY: number) => {
          const rect = canvas.getBoundingClientRect();
          const sx = clientX - rect.left;
          const sy = clientY - rect.top;
          const cam = propsRef.current.camera;
          return {
            x: (sx - rect.width / 2) / cam.zoom + cam.x,
            y: (sy - rect.height / 2) / cam.zoom + cam.y,
          };
        };

        const onPointerDown = (e: PointerEvent) => {
          if (e.button === 0 || e.button === 1) {
            dragRef.current = { active: true, moved: false, startX: e.clientX, startY: e.clientY, camX: propsRef.current.camera.x, camY: propsRef.current.camera.y };
          }
        };
        const onPointerMove = (e: PointerEvent) => {
          if (dragRef.current.active) {
            const dx = e.clientX - dragRef.current.startX;
            const dy = e.clientY - dragRef.current.startY;
            if (Math.hypot(dx, dy) > 5) {
              dragRef.current.moved = true;
              const cam = propsRef.current.camera;
              propsRef.current.onCameraChange({ x: dragRef.current.camX - dx / cam.zoom, y: dragRef.current.camY - dy / cam.zoom, zoom: cam.zoom });
            }
            return;
          }
          const wp = toWorld(e.clientX, e.clientY);
          const [q, r] = pixelToAxial(wp.x, wp.y);
          propsRef.current.onTileHover(propsRef.current.view.tiles.some((t) => t.q === q && t.r === r) ? [q, r] : null);
        };
        const onPointerUp = (e: PointerEvent) => {
          if (!dragRef.current.active) return;
          const moved = dragRef.current.moved;
          dragRef.current.active = false;
          if (!moved && e.button === 0) {
            const wp = toWorld(e.clientX, e.clientY);
            const [q, r] = pixelToAxial(wp.x, wp.y);
            if (propsRef.current.view.tiles.some((t) => t.q === q && t.r === r)) propsRef.current.onTileClick([q, r]);
          }
        };
        const onContextMenu = (e: MouseEvent) => {
          e.preventDefault();
          const wp = toWorld(e.clientX, e.clientY);
          const [q, r] = pixelToAxial(wp.x, wp.y);
          if (propsRef.current.view.tiles.some((t) => t.q === q && t.r === r)) propsRef.current.onTileRightClick([q, r]);
        };
        const onWheel = (e: WheelEvent) => {
          e.preventDefault();
          const cam = propsRef.current.camera;
          const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
          const nextZoom = Math.max(0.45, Math.min(2.1, cam.zoom * factor));
          const rect = canvas.getBoundingClientRect();
          const sx = e.clientX - rect.left - rect.width / 2;
          const sy = e.clientY - rect.top - rect.height / 2;
          propsRef.current.onCameraChange({ x: sx / cam.zoom + cam.x - sx / nextZoom, y: sy / cam.zoom + cam.y - sy / nextZoom, zoom: nextZoom });
        };

        canvas.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        canvas.addEventListener('contextmenu', onContextMenu);
        canvas.addEventListener('wheel', onWheel, { passive: false });

        detachListeners = () => {
          app.canvas.removeEventListener('webglcontextlost', onLost);
          window.removeEventListener('resize', onResize);
          canvas.removeEventListener('pointerdown', onPointerDown);
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', onPointerUp);
          canvas.removeEventListener('contextmenu', onContextMenu);
          canvas.removeEventListener('wheel', onWheel);
        };
      } catch (err) {
        console.warn('PixiJS WebGL init failed, falling back to Canvas2D:', err);
        onFatalError();
      }
    })();

    return () => {
      disposed = true;
      detachListeners?.();
      if (appRef.current) {
        appRef.current.destroy(true, { children: true });
        appRef.current = null;
      }
    };
  }, []);

  function renderScene(): void {
    try {
      const app = appRef.current;
      const terrainLayer = terrainLayerRef.current;
      const overlayLayer = overlayLayerRef.current;
      const unitLayer = unitLayerRef.current;
      const labelLayer = labelLayerRef.current;
      const world = worldRef.current;
      if (!app || !terrainLayer || !overlayLayer || !unitLayer || !labelLayer || !world) return;

      const { view: v, selectedTile: selT, selectedUnitId: selU, selectedCityId: selC, hoveredTile: hovT, layers: lyr, camera: cam } = propsRef.current;
      world.position.set(app.screen.width / 2 - cam.x * cam.zoom, app.screen.height / 2 - cam.y * cam.zoom);
      world.scale.set(cam.zoom);

      terrainLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
      overlayLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
      unitLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
      labelLayer.removeChildren().forEach((c) => c.destroy({ children: true }));

      const tileMap = new Map<string, TileView>();
      for (const t of v.tiles) tileMap.set(tileKey(t.q, t.r), t);
      const seatMap = new Map(v.seats.map((s) => [s.id, s]));
      const lowDetail = cam.zoom < 0.7;

      const hexG = new Graphics();
      const detailG = new Graphics();
      const borderG = new Graphics();
      const fogG = new Graphics();

      for (const tile of v.tiles) {
        const { x, y } = axialToPixel(tile.q, tile.r);
        const pts = hexCorners(x, y, HEX_SIZE - 0.35);

        if (tile.state === 'hidden') {
          hexG.poly(pts).fill({ color: 0x1e2c30 }).stroke({ color: 0x162226, width: 1 });
          continue;
        }
        const tDef = TERRAINS[(tile.terrain ?? 'plains') as TerrainId];
        hexG.poly(pts).fill({ color: hexToNumber(tDef.color) }).stroke({ color: 0x25322e, width: 0.9, alpha: 0.28 });

        if (!lowDetail && tile.rivers && tile.rivers.length > 0) {
          for (const d of tile.rivers) {
            const edgeIdx = axialDirToEdge(d);
            const p1 = pts[edgeIdx % 6]!;
            const p2 = pts[(edgeIdx + 1) % 6]!;
            detailG.moveTo(p1.x, p1.y).lineTo(p2.x, p2.y).stroke({ color: 0x5ca4d4, width: 4.5, cap: 'round' });
          }
        }
        if (lyr.borders && tile.ownerSeat) {
          const seat = seatMap.get(tile.ownerSeat);
          const col = seat ? hexToNumber(NATION_BY_ID[seat.nation as NationId]?.color ?? '#b99a64') : 0xb99a64;
          borderG.poly(pts).fill({ color: col, alpha: 0.14 });
          for (let d = 0; d < 6; d++) {
            const [dq, dr] = HEX_DIRS[d]!;
            const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
            if (!nt || nt.ownerSeat !== tile.ownerSeat) {
              const edgeIdx = axialDirToEdge(d);
              const p1 = pts[edgeIdx % 6]!;
              const p2 = pts[(edgeIdx + 1) % 6]!;
              borderG.moveTo(p1.x, p1.y).lineTo(p2.x, p2.y).stroke({ color: col, width: 3.2, cap: 'round' });
            }
          }
        }
        if (tile.state === 'explored') {
          fogG.poly(pts).fill({ color: 0x0e181b, alpha: FOG_EXPLORED_ALPHA });
        }
      }

      terrainLayer.addChild(hexG, detailG, borderG, fogG);

      const ovG = new Graphics();
      if (selT) {
        const sp = axialToPixel(selT[0], selT[1]);
        ovG.poly(hexCorners(sp.x, sp.y, HEX_SIZE - 1.5)).stroke({ color: 0xf5d47a, width: 2.8 });
      }
      if (hovT) {
        const hp = axialToPixel(hovT[0], hovT[1]);
        ovG.poly(hexCorners(hp.x, hp.y, HEX_SIZE - 2)).stroke({ color: 0xffffff, width: 1.6, alpha: 0.7 });
      }
      overlayLayer.addChild(ovG);

      for (const tile of v.tiles) {
        if (!tile.city) continue;
        const { x, y } = axialToPixel(tile.q, tile.r);
        const txt = new Text({
          text: `${tile.city.originalCapitalOf ? '★ ' : ''}${tile.city.name} ${tile.city.population}`,
          style: new TextStyle({ fontSize: 11, fill: '#efe8d6', fontWeight: 'bold' }),
        });
        txt.anchor.set(0.5);
        txt.position.set(x, y + 22);
        labelLayer.addChild(txt);
      }

      for (const u of v.units) {
        const { x, y } = axialToPixel(u.q, u.r);
        const seat = seatMap.get(u.owner);
        const col = seat ? hexToNumber(NATION_BY_ID[seat.nation as NationId]?.color ?? '#888888') : 0x888888;
        const ug = new Graphics();
        ug.circle(x, y, 13).fill({ color: col }).stroke({ color: u.id === selU ? 0xf5d47a : 0x152528, width: 2.5 });
        unitLayer.addChild(ug);
      }

      void selC;
      app.renderer.render(app.stage);
    } catch (err) {
      console.warn('PixiJS render error, falling back to Canvas2D:', err);
      onFatalError();
    }
  }

  useEffect(() => {
    renderScene();
  }, [view, selectedTile, selectedUnitId, selectedCityId, hoveredTile, layers, camera]);

  return (
    <div
      ref={hostRef}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        cursor: 'grab',
      }}
    />
  );
}
