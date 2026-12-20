import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import { NATION_BY_ID, RESOURCES, TERRAINS, UNIT_TYPES, type NationId, type ResourceId, type TerrainId } from '@veka/content';
import type { Coord, PlayerView, TileView, UnitView } from '@veka/protocol';
import {
  HEX_DIRS,
  HEX_SIZE,
  axialToPixel,
  hexCorners,
  hexDist,
  hexToNumber,
  pixelToAxial,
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

interface Props {
  view: PlayerView;
  selectedTile: Coord | null;
  selectedUnitId: string | null;
  selectedCityId: string | null;
  hoveredTile: Coord | null;
  layers: MapLayers;
  camera: CameraState;
  rendererMode?: 'canvas2d' | 'pixi';
  onCameraChange: (cam: CameraState) => void;
  onViewportSize: (w: number, h: number) => void;
  onTileClick: (coord: Coord) => void;
  onTileRightClick: (coord: Coord) => void;
  onTileHover: (coord: Coord | null) => void;
}

const FOG_HIDDEN_HEX = '#162226';
const FOG_HIDDEN_INT = 0x162226;
const FOG_EXPLORED_ALPHA = 0.48;

// Pointy-top hex corners start at -30° (right-top), going clockwise:
// edge 0: E (-30°→30°), edge 1: SE (30°→90°), edge 2: SW (90°→150°),
// edge 3: W (150°→210°), edge 4: NW (210°→270°), edge 5: NE (270°→330°)
function axialDirToEdge(d: number): number {
  const map = [0, 5, 4, 3, 2, 1];
  return map[d] ?? 0;
}

export function HexMapCanvas({
  view,
  selectedTile,
  selectedUnitId,
  selectedCityId,
  hoveredTile,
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

    return () => {
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { w, h } = sizeRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = FOG_HIDDEN_HEX;
    ctx.fillRect(0, 0, w, h);

    ctx.translate(w / 2 - camera.x * camera.zoom, h / 2 - camera.y * camera.zoom);
    ctx.scale(camera.zoom, camera.zoom);

    const tileMap = new Map<string, TileView>();
    for (const t of view.tiles) tileMap.set(tileKey(t.q, t.r), t);
    const seatMap = new Map(view.seats.map((s) => [s.id, s]));
    const lowDetail = camera.zoom < 0.7;

    // Viewport culling bounds in world space
    const pad = HEX_SIZE * 2.5;
    const minWX = camera.x - w / (2 * camera.zoom) - pad;
    const maxWX = camera.x + w / (2 * camera.zoom) + pad;
    const minWY = camera.y - h / (2 * camera.zoom) - pad;
    const maxWY = camera.y + h / (2 * camera.zoom) + pad;

    const drawHexPath = (pts: { x: number; y: number }[]) => {
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < 6; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
      ctx.closePath();
    };

    // 1. Base terrain & hidden fog hexes
    for (const tile of view.tiles) {
      const { x, y } = axialToPixel(tile.q, tile.r);
      if (x < minWX || x > maxWX || y < minWY || y > maxWY) continue;
      const pts = hexCorners(x, y, HEX_SIZE - 0.3);

      drawHexPath(pts);
      if (tile.state === 'hidden') {
        ctx.fillStyle = '#1d2b2f';
        ctx.fill();
        ctx.strokeStyle = '#152024';
        ctx.lineWidth = 1;
        ctx.stroke();
        continue;
      }

      const tDef = TERRAINS[(tile.terrain ?? 'plains') as TerrainId];
      ctx.fillStyle = tDef.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(37, 50, 46, 0.32)';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (!lowDetail) {
        if (tile.terrain === 'forest') {
          const trees = [{ dx: -9, dy: -2 }, { dx: 7, dy: -5 }, { dx: 0, dy: 5 }];
          ctx.fillStyle = '#2b4236';
          for (const t of trees) {
            ctx.beginPath();
            ctx.moveTo(x + t.dx, y + t.dy - 9);
            ctx.lineTo(x + t.dx - 5.5, y + t.dy + 2.5);
            ctx.lineTo(x + t.dx + 5.5, y + t.dy + 2.5);
            ctx.closePath();
            ctx.fill();
          }
        } else if (tile.terrain === 'hills') {
          ctx.strokeStyle = '#5c5342';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x - 14, y + 8);
          ctx.quadraticCurveTo(x - 4, y - 9, x + 6, y + 8);
          ctx.moveTo(x - 4, y + 10);
          ctx.quadraticCurveTo(x + 6, y - 4, x + 15, y + 10);
          ctx.stroke();
        } else if (tile.terrain === 'mountain') {
          ctx.fillStyle = '#5b6063';
          ctx.beginPath();
          ctx.moveTo(x - 16, y + 11);
          ctx.lineTo(x - 2, y - 15);
          ctx.lineTo(x + 14, y + 11);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#e7e9e8';
          ctx.beginPath();
          ctx.moveTo(x - 7, y - 5);
          ctx.lineTo(x - 2, y - 15);
          ctx.lineTo(x + 4, y - 5);
          ctx.closePath();
          ctx.fill();
        } else if (tile.terrain === 'ocean' || tile.terrain === 'coast') {
          ctx.strokeStyle = 'rgba(137, 179, 194, 0.45)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x - 10, y - 3);
          ctx.lineTo(x + 2, y - 3);
          ctx.moveTo(x - 4, y + 5);
          ctx.lineTo(x + 9, y + 5);
          ctx.stroke();
        }

        // Rivers on exact aligned hex edges
        if (tile.rivers && tile.rivers.length > 0) {
          ctx.strokeStyle = '#5ca4d4';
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
        }

        // Road
        if (tile.road) {
          ctx.fillStyle = '#d4be8b';
          ctx.beginPath();
          ctx.arc(x, y, 3.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#d4be8b';
          ctx.lineWidth = 3.5;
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

        // Improvement icon
        if (tile.improvement && !tile.city) {
          if (tile.improvement === 'farm') {
            ctx.fillStyle = 'rgba(194, 178, 98, 0.9)';
            ctx.fillRect(x - 11, y + 7, 22, 6);
            ctx.strokeStyle = '#7e7030';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x - 10, y + 10);
            ctx.lineTo(x + 10, y + 10);
            ctx.stroke();
          } else if (tile.improvement === 'mine') {
            ctx.fillStyle = '#4b4e52';
            ctx.beginPath();
            ctx.moveTo(x - 6, y + 14);
            ctx.lineTo(x, y + 4);
            ctx.lineTo(x + 6, y + 14);
            ctx.closePath();
            ctx.fill();
          } else if (tile.improvement === 'lumbermill') {
            ctx.fillStyle = '#7c5333';
            ctx.fillRect(x - 7, y + 6, 14, 7);
          } else if (tile.improvement === 'fishery') {
            ctx.strokeStyle = '#f3ecd8';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(x, y + 9, 4, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // Nation borders (outer edges only)
      if (layers.borders && tile.ownerSeat) {
        const seat = seatMap.get(tile.ownerSeat);
        const col = seat ? NATION_BY_ID[seat.nation as NationId]?.color ?? '#b99a64' : '#b99a64';
        drawHexPath(pts);
        ctx.save();
        ctx.globalAlpha = 0.14;
        ctx.fillStyle = col;
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = col;
        ctx.lineWidth = 3.2;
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

      // Explored fog tint
      if (tile.state === 'explored') {
        drawHexPath(pts);
        ctx.fillStyle = `rgba(14, 24, 27, ${FOG_EXPLORED_ALPHA})`;
        ctx.fill();
      }

      // Ancient Ruins (golden arch/obelisk)
      if (tile.ruins && !lowDetail && !tile.city) {
        ctx.save();
        ctx.fillStyle = '#d9b968';
        ctx.strokeStyle = '#3b2e16';
        ctx.lineWidth = 1.4;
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
        ctx.fillStyle = '#152528';
        ctx.fillRect(x - 3.5, y - 2, 7, 10);
        ctx.fillStyle = '#ffe599';
        ctx.beginPath();
        ctx.arc(x, y - 5, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Resource badge
      if (layers.resources && tile.resource && !lowDetail && !tile.city) {
        const rDef = RESOURCES[tile.resource as ResourceId];
        if (rDef) {
          ctx.fillStyle = rDef.color;
          ctx.beginPath();
          ctx.arc(x + 12, y - 10, 7.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#152528';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = '#152528';
          ctx.font = 'bold 8px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(rDef.symbol, x + 12, y - 10);
        }
      }

      // Yields overlay
      if (layers.yields && !lowDetail && !tile.city && tile.terrain) {
        const td = TERRAINS[tile.terrain as TerrainId];
        ctx.font = 'bold 9px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = '#152528';
        ctx.lineWidth = 2.6;
        const txt = `${td.food}·${td.production}·${td.gold}`;
        ctx.strokeText(txt, x, y + 14);
        ctx.fillStyle = '#f3ecd8';
        ctx.fillText(txt, x, y + 14);
      }

      // Worked citizen dot when city selected
      if (selectedCityId && tile.workedByCity === selectedCityId && !(tile.city?.id === selectedCityId)) {
        ctx.fillStyle = tile.lockedByCity === selectedCityId ? '#f5c84c' : '#58c47a';
        ctx.beginPath();
        ctx.arc(x - 13, y - 10, 5.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#152528';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }

    // 2. Movement / attack highlights & Civ-style multi-step path preview
    const selUnit = selectedUnitId ? view.units.find((u) => u.id === selectedUnitId) : undefined;
    if (selUnit && selUnit.owner === view.mySeatId && selUnit.moves > 0) {
      for (const [dq, dr] of HEX_DIRS) {
        const nq = selUnit.q + dq;
        const nr = selUnit.r + dr;
        const nt = tileMap.get(tileKey(nq, nr));
        if (!nt || nt.state === 'hidden') continue;
        const np = axialToPixel(nq, nr);
        drawHexPath(hexCorners(np.x, np.y, HEX_SIZE - 2.5));
        ctx.strokeStyle = 'rgba(243, 236, 216, 0.65)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
      if (!selUnit.civilian && selUnit.lastAttackTurn !== view.turn && selUnit.cooldownLeftMs <= 0) {
        const maxRange = Math.max(1, selUnit.range);
        for (const eu of view.units) {
          if (eu.owner === view.mySeatId) continue;
          if (seatMap.get(eu.owner)?.relation !== 'war') continue;
          if (hexDist([selUnit.q, selUnit.r], [eu.q, eu.r]) <= maxRange) {
            const ep = axialToPixel(eu.q, eu.r);
            drawHexPath(hexCorners(ep.x, ep.y, HEX_SIZE - 2));
            ctx.strokeStyle = 'rgba(224, 82, 70, 0.9)';
            ctx.lineWidth = 2.8;
            ctx.stroke();
          }
        }
      }
    }

    if (selectedTile) {
      const sp = axialToPixel(selectedTile[0], selectedTile[1]);
      drawHexPath(hexCorners(sp.x, sp.y, HEX_SIZE - 1.5));
      ctx.strokeStyle = '#f5d47a';
      ctx.lineWidth = 2.8;
      ctx.stroke();
    }

    if (hoveredTile) {
      const hp = axialToPixel(hoveredTile[0], hoveredTile[1]);
      drawHexPath(hexCorners(hp.x, hp.y, HEX_SIZE - 2));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      if (selUnit && selUnit.owner === view.mySeatId && selUnit.moves > 0 && (hoveredTile[0] !== selUnit.q || hoveredTile[1] !== selUnit.r)) {
        const sp = axialToPixel(selUnit.q, selUnit.r);
        const dist = hexDist([selUnit.q, selUnit.r], hoveredTile);
        const enemyAt = view.units.find((u) => u.q === hoveredTile[0] && u.r === hoveredTile[1] && u.owner !== view.mySeatId);
        const isAttack = Boolean(enemyAt && dist <= Math.max(1, selUnit.range));
        if (isAttack) {
          ctx.fillStyle = '#e05246';
          for (let i = 1; i < 6; i++) {
            const t = i / 6;
            ctx.beginPath();
            ctx.arc(sp.x + (hp.x - sp.x) * t, sp.y + (hp.y - sp.y) * t, 3.2, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          const path = previewUnitPath(view, tileMap, selUnit, hoveredTile);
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
            ctx.fillStyle = '#152528';
            ctx.strokeStyle = '#f5d47a';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(lp.x, lp.y, 11, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#f5d47a';
            ctx.font = 'bold 11px "Segoe UI", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(last.turnNum), lp.x, lp.y + 0.5);
            ctx.restore();
          }
        }
      }
    }

    if (layers.threats) {
      for (const eu of view.units) {
        if (eu.owner === view.mySeatId) continue;
        if (seatMap.get(eu.owner)?.relation !== 'war') continue;
        if (view.cities.some((c) => hexDist([c.q, c.r], [eu.q, eu.r]) <= 4)) {
          const ep = axialToPixel(eu.q, eu.r);
          ctx.strokeStyle = 'rgba(224, 82, 70, 0.75)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(ep.x, ep.y, HEX_SIZE * 0.88, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // 3. Cities (rich Civ V-style banners with growth & build progress)
    for (const tile of view.tiles) {
      if (!tile.city) continue;
      const city = tile.city;
      const { x, y } = axialToPixel(tile.q, tile.r);
      const seat = seatMap.get(city.owner);
      const nation = seat ? NATION_BY_ID[seat.nation as NationId] : undefined;
      const col = nation?.color ?? '#b99a64';

      ctx.fillStyle = '#f0e7d0';
      ctx.strokeStyle = '#263234';
      ctx.lineWidth = 1.5;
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
        ctx.strokeStyle = 'rgba(217, 210, 190, 0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 22, 0, Math.PI * 2);
        ctx.stroke();
      }

      const growthTag = city.turnsToGrow !== undefined ? ` +${city.turnsToGrow}х` : '';
      const label = `${city.originalCapitalOf ? '★' : '🏛'} ${city.name} ${city.population}${growthTag}`;
      ctx.font = 'bold 11px "Segoe UI", system-ui, sans-serif';
      const subText = city.buildingName ? `${city.buildingName} · ${city.buildingTurnsLeft ?? '?'}х` : '';
      const bannerW = Math.max(82, ctx.measureText(label).width + 18, subText ? ctx.measureText(subText).width + 18 : 0);
      const bannerH = subText ? 31 : 20;

      if (city.hp < city.maxHp) {
        const pct = Math.max(0, city.hp / city.maxHp);
        ctx.fillStyle = '#2a1a1a';
        ctx.fillRect(x - bannerW / 2 + 2, y + 9, bannerW - 4, 3);
        ctx.fillStyle = pct > 0.5 ? '#58c47a' : '#e05246';
        ctx.fillRect(x - bannerW / 2 + 2, y + 9, (bannerW - 4) * pct, 3);
      }

      ctx.fillStyle = 'rgba(21, 37, 40, 0.94)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(x - bannerW / 2, y + 12, bannerW, bannerH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f3ecd8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 21);

      if (subText) {
        ctx.font = '10px "Segoe UI", system-ui, sans-serif';
        ctx.fillStyle = '#d4be8b';
        ctx.fillText(subText, x, y + 34);
      }
    }

    // 4. Units (with fortify/auto-explore/promotion status pips)
    const unitBuckets = new Map<string, UnitView[]>();
    for (const u of view.units) {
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
        const base = axialToPixel(u.q, u.r);
        const hasCity = Boolean(tileMap.get(tileKey(u.q, u.r))?.city);
        const ox = list.length > 1 ? (idx === 0 ? -11 : 11) : 0;
        const oy = hasCity ? -15 : -2;
        const ux = base.x + ox;
        const uy = base.y + oy;

        const isSelected = u.id === selectedUnitId;
        const canAct = u.owner === view.mySeatId && u.moves > 0 && !u.skipped && !u.fortified && !u.autoExplore;

        if (isSelected) {
          ctx.strokeStyle = '#f5d47a';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(ux, uy, 17, 0, Math.PI * 2);
          ctx.stroke();
        } else if (canAct) {
          ctx.strokeStyle = 'rgba(243, 236, 216, 0.72)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(ux, uy, 15.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = col;
        if (u.civilian) {
          ctx.strokeStyle = '#f3ecd8';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.roundRect(ux - 11, uy - 11, 22, 22, 4);
          ctx.fill();
          ctx.stroke();
        } else if (u.fortified) {
          // Shield silhouette for fortified units
          ctx.strokeStyle = '#f5d47a';
          ctx.lineWidth = 2.2;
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
          ctx.strokeStyle = '#152528';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(ux, uy, 13, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Unit HP bar
        const hpPct = Math.max(0, u.hp / 100);
        ctx.fillStyle = '#152528';
        ctx.fillRect(ux - 13, uy + 14, 26, 4);
        ctx.fillStyle = hpPct > 0.55 ? '#56c770' : hpPct > 0.3 ? '#e5b142' : '#e05246';
        ctx.fillRect(ux - 12, uy + 15, 24 * hpPct, 2);

        const sym = UNIT_TYPES[u.type as keyof typeof UNIT_TYPES]?.symbol ?? '•';
        ctx.fillStyle = '#f3ecd8';
        ctx.font = 'bold 13px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(sym, ux, uy + 0.5);

        // Promotion ready golden chevron badge
        if (u.promotionsReady > 0) {
          ctx.fillStyle = '#f5c84c';
          ctx.strokeStyle = '#152528';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(ux + 11, uy - 11, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#152528';
          ctx.font = 'bold 8px sans-serif';
          ctx.fillText('▲', ux + 11, uy - 10.5);
        } else if (u.autoExplore) {
          ctx.fillStyle = '#78c8e8';
          ctx.strokeStyle = '#152528';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(ux + 11, uy - 11, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      });
    }

    ctx.restore();
  }, [view, selectedTile, selectedUnitId, selectedCityId, hoveredTile, layers, camera]);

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
        cursor: 'grab',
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
          text: `${tile.city.originalCapitalOf ? '★' : '🏛'} ${tile.city.name} ${tile.city.population}`,
          style: new TextStyle({ fontSize: 11, fill: '#f3ecd8', fontWeight: 'bold' }),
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
