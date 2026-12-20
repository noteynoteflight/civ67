import { useEffect, useRef } from 'react';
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
  onCameraChange: (cam: CameraState) => void;
  onViewportSize: (w: number, h: number) => void;
  onTileClick: (coord: Coord) => void;
  onTileRightClick: (coord: Coord) => void;
  onTileHover: (coord: Coord | null) => void;
}

const FOG_HIDDEN = 0x162226;
const FOG_EXPLORED_ALPHA = 0.48;

export function HexMapCanvas({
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
}: Props) {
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

  // Init PixiJS Application once
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let disposed = false;

    const app = new Application();
    void (async () => {
      await app.init({
        background: FOG_HIDDEN,
        resizeTo: el,
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
      });
      if (disposed) {
        app.destroy(true);
        return;
      }
      el.appendChild(app.canvas);
      appRef.current = app;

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

      // Pointer handlers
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
        const nextX = wxBefore - sx / nextZoom;
        const nextY = wyBefore - sy / nextZoom;
        propsRef.current.onCameraChange({ x: nextX, y: nextY, zoom: nextZoom });
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('contextmenu', onContextMenu);
      canvas.addEventListener('wheel', onWheel, { passive: false });

      return () => {
        window.removeEventListener('resize', onResize);
        canvas.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('contextmenu', onContextMenu);
        canvas.removeEventListener('wheel', onWheel);
      };
    })();

    return () => {
      disposed = true;
      if (appRef.current) {
        appRef.current.destroy(true, { children: true });
        appRef.current = null;
      }
    };
  }, []);

  // Update camera transform cheaply
  useEffect(() => {
    const app = appRef.current;
    const world = worldRef.current;
    if (!app || !world) return;
    const w = app.screen.width;
    const h = app.screen.height;
    world.position.set(w / 2 - camera.x * camera.zoom, h / 2 - camera.y * camera.zoom);
    world.scale.set(camera.zoom);
  }, [camera]);

  // Redraw scene on state/selection/layer updates
  function renderScene(): void {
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

    // 1. Terrain hexes, simple relief features, rivers, roads, improvements
    for (const tile of v.tiles) {
      const { x, y } = axialToPixel(tile.q, tile.r);
      const pts = hexCorners(x, y, HEX_SIZE - 0.35);

      if (tile.state === 'hidden') {
        hexG.poly(pts).fill({ color: 0x1e2c30 }).stroke({ color: 0x162226, width: 1 });
        continue;
      }

      const tDef = TERRAINS[(tile.terrain ?? 'plains') as TerrainId];
      hexG.poly(pts).fill({ color: hexToNumber(tDef.color) }).stroke({ color: 0x25322e, width: 0.9, alpha: 0.28 });

      if (!lowDetail) {
        if (tile.terrain === 'forest') {
          drawTreeCluster(detailG, x, y);
        } else if (tile.terrain === 'hills') {
          detailG
            .moveTo(x - 14, y + 8)
            .quadraticCurveTo(x - 4, y - 10, x + 6, y + 8)
            .moveTo(x - 4, y + 10)
            .quadraticCurveTo(x + 6, y - 4, x + 15, y + 10)
            .stroke({ color: 0x5c5342, width: 2 });
        } else if (tile.terrain === 'mountain') {
          detailG
            .poly([{ x: x - 16, y: y + 11 }, { x: x - 2, y: y - 15 }, { x: x + 14, y: y + 11 }])
            .fill({ color: 0x5c6063 })
            .poly([{ x: x - 7, y: y - 6 }, { x: x - 2, y: y - 15 }, { x: x + 4, y: y - 6 }])
            .fill({ color: 0xe6e8e8 });
        } else if (tile.terrain === 'ocean' || tile.terrain === 'coast') {
          detailG
            .moveTo(x - 10, y - 3)
            .lineTo(x + 2, y - 3)
            .moveTo(x - 4, y + 5)
            .lineTo(x + 9, y + 5)
            .stroke({ color: 0x89b3c2, width: 1.2, alpha: 0.45 });
        }

        // Rivers along hex edges
        if (tile.rivers && tile.rivers.length > 0) {
          for (const d of tile.rivers) {
            const p1 = pts[d % 6]!;
            const p2 = pts[(d + 1) % 6]!;
            detailG.moveTo(p1.x, p1.y).lineTo(p2.x, p2.y).stroke({ color: 0x5ca4d4, width: 4.5, cap: 'round' });
          }
        }

        // Road
        if (tile.road) {
          detailG.circle(x, y, 4).fill({ color: 0xd4be8b });
          for (let d = 0; d < 6; d++) {
            const [dq, dr] = HEX_DIRS[d]!;
            const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
            if (nt?.road) {
              const np = axialToPixel(nt.q, nt.r);
              detailG
                .moveTo(x, y)
                .lineTo((x + np.x) / 2, (y + np.y) / 2)
                .stroke({ color: 0xd4be8b, width: 3.5, cap: 'round' });
            }
          }
        }

        // Improvement icon
        if (tile.improvement && !tile.city) {
          if (tile.improvement === 'farm') {
            detailG.rect(x - 11, y + 8, 22, 6).fill({ color: 0xc2b262, alpha: 0.85 });
            detailG.moveTo(x - 10, y + 11).lineTo(x + 10, y + 11).stroke({ color: 0x807234, width: 1 });
          } else if (tile.improvement === 'mine') {
            detailG.poly([{ x: x - 6, y: y + 14 }, { x: x, y: y + 4 }, { x: x + 6, y: y + 14 }]).fill({ color: 0x4b4e52 });
          } else if (tile.improvement === 'lumbermill') {
            detailG.rect(x - 7, y + 6, 14, 7).fill({ color: 0x7c5333 });
          } else if (tile.improvement === 'fishery') {
            detailG.circle(x, y + 9, 4).stroke({ color: 0xf3ecd8, width: 1.5 });
          }
        }
      }

      // Nation borders (outer edges only)
      if (lyr.borders && tile.ownerSeat) {
        const seat = seatMap.get(tile.ownerSeat);
        const col = seat ? hexToNumber(NATION_BY_ID[seat.nation as NationId]?.color ?? '#b99a64') : 0xb99a64;
        // Subtle tint fill
        borderG.poly(pts).fill({ color: col, alpha: 0.14 });
        for (let d = 0; d < 6; d++) {
          const [dq, dr] = HEX_DIRS[d]!;
          const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
          if (!nt || nt.ownerSeat !== tile.ownerSeat) {
            // Map axial direction to pointy-top edge index
            const edgeIdx = axialDirToEdge(d);
            const p1 = pts[edgeIdx % 6]!;
            const p2 = pts[(edgeIdx + 1) % 6]!;
            borderG.moveTo(p1.x, p1.y).lineTo(p2.x, p2.y).stroke({ color: col, width: 3.2, cap: 'round' });
          }
        }
      }

      // Fog shading for explored-but-not-visible tiles
      if (tile.state === 'explored') {
        fogG.poly(pts).fill({ color: 0x0e181b, alpha: FOG_EXPLORED_ALPHA });
      }

      // Resource badge
      if (lyr.resources && tile.resource && !lowDetail && !tile.city) {
        const rDef = RESOURCES[tile.resource as ResourceId];
        if (rDef) {
          detailG.circle(x + 12, y - 10, 7).fill({ color: hexToNumber(rDef.color) }).stroke({ color: 0x152528, width: 1.4 });
          const rTxt = new Text({
            text: rDef.symbol,
            style: new TextStyle({ fontSize: 8, fill: '#152528', fontWeight: 'bold' }),
          });
          rTxt.anchor.set(0.5);
          rTxt.position.set(x + 12, y - 10);
          labelLayer.addChild(rTxt);
        }
      }

      // Yields overlay
      if (lyr.yields && !lowDetail && !tile.city && tile.terrain) {
        const td = TERRAINS[tile.terrain as TerrainId];
        const yTxt = new Text({
          text: `${td.food}·${td.production}·${td.gold}`,
          style: new TextStyle({ fontSize: 9, fill: '#f3ecd8', stroke: { color: '#152528', width: 2.5 } }),
        });
        yTxt.anchor.set(0.5);
        yTxt.position.set(x, y + 14);
        labelLayer.addChild(yTxt);
      }

      // Worked citizen dot when city selected
      if (selC && tile.workedByCity === selC && !(tile.city?.id === selC)) {
        detailG
          .circle(x - 13, y - 10, 6)
          .fill({ color: tile.lockedByCity === selC ? 0xf5c84c : 0x58c47a })
          .stroke({ color: 0x152528, width: 1.4 });
      }
    }

    terrainLayer.addChild(hexG, detailG, borderG, fogG);

    // 2. Reachable / attack range highlights & hover preview arrow
    const ovG = new Graphics();
    const selUnit = selU ? v.units.find((u) => u.id === selU) : undefined;
    if (selUnit && selUnit.owner === v.mySeatId && selUnit.moves > 0) {
      // Highlight reachable adjacent tiles
      for (const [dq, dr] of HEX_DIRS) {
        const nq = selUnit.q + dq;
        const nr = selUnit.r + dr;
        const nt = tileMap.get(tileKey(nq, nr));
        if (!nt || nt.state === 'hidden') continue;
        const np = axialToPixel(nq, nr);
        ovG.poly(hexCorners(np.x, np.y, HEX_SIZE - 2.5)).stroke({ color: 0xf3ecd8, width: 1.8, alpha: 0.6 });
      }
      // Highlight attackable enemies in range
      if (!selUnit.civilian && selUnit.lastAttackTurn !== v.turn && selUnit.cooldownLeftMs <= 0) {
        const maxRange = Math.max(1, selUnit.range);
        for (const eu of v.units) {
          if (eu.owner === v.mySeatId) continue;
          const es = seatMap.get(eu.owner);
          if (es?.relation !== 'war') continue;
          if (hexDist([selUnit.q, selUnit.r], [eu.q, eu.r]) <= maxRange) {
            const ep = axialToPixel(eu.q, eu.r);
            ovG.poly(hexCorners(ep.x, ep.y, HEX_SIZE - 2)).stroke({ color: 0xe05246, width: 2.8, alpha: 0.9 });
          }
        }
      }
    }

    if (selT) {
      const sp = axialToPixel(selT[0], selT[1]);
      ovG.poly(hexCorners(sp.x, sp.y, HEX_SIZE - 1.5)).stroke({ color: 0xf5d47a, width: 2.8 });
    }
    if (hovT) {
      const hp = axialToPixel(hovT[0], hovT[1]);
      ovG.poly(hexCorners(hp.x, hp.y, HEX_SIZE - 2)).stroke({ color: 0xffffff, width: 1.6, alpha: 0.7 });
      if (selUnit && selUnit.owner === v.mySeatId && selUnit.moves > 0 && (hovT[0] !== selUnit.q || hovT[1] !== selUnit.r)) {
        const sp = axialToPixel(selUnit.q, selUnit.r);
        const dist = hexDist([selUnit.q, selUnit.r], hovT);
        const enemyAt = v.units.find((u) => u.q === hovT[0] && u.r === hovT[1] && u.owner !== v.mySeatId);
        const isAttack = Boolean(enemyAt && dist <= Math.max(1, selUnit.range));
        const arrowColor = isAttack ? 0xe05246 : 0xf3ecd8;
        if (dist <= Math.max(1, selUnit.range)) {
          // Dotted preview line matching mockup
          const steps = 6;
          for (let i = 1; i < steps; i++) {
            const t = i / steps;
            ovG.circle(sp.x + (hp.x - sp.x) * t, sp.y + (hp.y - sp.y) * t, 2.8).fill({ color: arrowColor });
          }
        }
      }
    }

    // Threat highlight around enemy war units near own cities
    if (lyr.threats) {
      for (const eu of v.units) {
        if (eu.owner === v.mySeatId) continue;
        if (seatMap.get(eu.owner)?.relation !== 'war') continue;
        const nearCity = v.cities.some((c) => hexDist([c.q, c.r], [eu.q, eu.r]) <= 4);
        if (nearCity) {
          const ep = axialToPixel(eu.q, eu.r);
          ovG.circle(ep.x, ep.y, HEX_SIZE * 0.88).stroke({ color: 0xe05246, width: 2.2, alpha: 0.75 });
        }
      }
    }

    overlayLayer.addChild(ovG);

    // 3. Cities (simple crisp citadel + banner)
    for (const tile of v.tiles) {
      if (!tile.city) continue;
      const city = tile.city;
      const { x, y } = axialToPixel(tile.q, tile.r);
      const seat = seatMap.get(city.owner);
      const nation = seat ? NATION_BY_ID[seat.nation as NationId] : undefined;
      const col = hexToNumber(nation?.color ?? '#b99a64');

      const cg = new Graphics();
      cg.rect(x - 14, y - 9, 28, 16).fill({ color: 0xf0e7d0 }).stroke({ color: 0x263234, width: 1.5 });
      cg.poly([{ x: x - 16, y: y - 9 }, { x: x, y: y - 20 }, { x: x + 16, y: y - 9 }]).fill({ color: col }).stroke({ color: 0x263234, width: 1.2 });
      if (city.hasWalls) {
        cg.circle(x, y, 22).stroke({ color: 0xd9d2be, width: 2, alpha: 0.75 });
      }
      unitLayer.addChild(cg);

      // City banner plate
      const bannerW = Math.max(66, city.name.length * 7.2 + 30);
      const bg = new Graphics();
      bg.roundRect(x - bannerW / 2, y + 12, bannerW, 20, 4).fill({ color: 0x152528, alpha: 0.94 }).stroke({ color: col, width: 1.8 });
      // HP bar if damaged
      if (city.hp < city.maxHp) {
        const pct = Math.max(0, city.hp / city.maxHp);
        bg.rect(x - bannerW / 2 + 2, y + 9, bannerW - 4, 3).fill({ color: 0x2a1a1a });
        bg.rect(x - bannerW / 2 + 2, y + 9, (bannerW - 4) * pct, 3).fill({ color: pct > 0.5 ? 0x58c47a : 0xe05246 });
      }
      labelLayer.addChild(bg);

      const labelText = new Text({
        text: `${city.originalCapitalOf ? '★' : '🏛'} ${city.name} ${city.population}`,
        style: new TextStyle({ fontSize: 11, fill: '#f3ecd8', fontWeight: 'bold' }),
      });
      labelText.anchor.set(0.5);
      labelText.position.set(x, y + 22);
      labelLayer.addChild(labelText);
    }

    // 4. Units (clean medallions, offset if stacked civilian + combat)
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
        const col = hexToNumber(nation?.color ?? '#888888');
        const base = axialToPixel(u.q, u.r);
        const hasCity = Boolean(tileMap.get(tileKey(u.q, u.r))?.city);
        const ox = list.length > 1 ? (idx === 0 ? -11 : 11) : 0;
        const oy = hasCity ? -15 : -2;
        const ux = base.x + ox;
        const uy = base.y + oy;

        const isSelected = u.id === selU;
        const canAct = u.owner === v.mySeatId && u.moves > 0 && !u.skipped;

        const ug = new Graphics();
        if (isSelected) {
          ug.circle(ux, uy, 17).stroke({ color: 0xf5d47a, width: 3 });
        } else if (canAct) {
          ug.circle(ux, uy, 15.5).stroke({ color: 0xf3ecd8, width: 1.6, alpha: 0.7 });
        }
        if (u.civilian) {
          ug.roundRect(ux - 11, uy - 11, 22, 22, 4).fill({ color: col }).stroke({ color: 0xf3ecd8, width: 1.8 });
        } else {
          ug.circle(ux, uy, 13).fill({ color: col }).stroke({ color: 0x152528, width: 2 });
        }
        // Unit HP bar
        const hpPct = Math.max(0, u.hp / 100);
        ug.rect(ux - 13, uy + 14, 26, 4).fill({ color: 0x152528 });
        ug.rect(ux - 12, uy + 15, 24 * hpPct, 2).fill({ color: hpPct > 0.55 ? 0x56c770 : hpPct > 0.3 ? 0xe5b142 : 0xe05246 });
        unitLayer.addChild(ug);

        const sym = UNIT_TYPES[u.type as keyof typeof UNIT_TYPES]?.symbol ?? '•';
        const utxt = new Text({
          text: sym,
          style: new TextStyle({ fontSize: 13, fill: '#f3ecd8', fontWeight: 'bold' }),
        });
        utxt.anchor.set(0.5);
        utxt.position.set(ux, uy);
        unitLayer.addChild(utxt);
      });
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
        cursor: dragRef.current.active ? 'grabbing' : 'grab',
      }}
    />
  );
}

// Pointy-top hex corners start at -30° (right-top), going clockwise:
// edge 0: E (-30°→30°), edge 1: SE (30°→90°), edge 2: SW (90°→150°),
// edge 3: W (150°→210°), edge 4: NW (210°→270°), edge 5: NE (270°→330°)
function axialDirToEdge(d: number): number {
  const map = [0, 5, 4, 3, 2, 1];
  return map[d] ?? 0;
}

function drawTreeCluster(g: Graphics, x: number, y: number): void {
  const trees = [
    { dx: -9, dy: -2 },
    { dx: 7, dy: -5 },
    { dx: 0, dy: 5 },
  ];
  for (const t of trees) {
    g.poly([
      { x: x + t.dx, y: y + t.dy - 9 },
      { x: x + t.dx - 5, y: y + t.dy + 2 },
      { x: x + t.dx + 5, y: y + t.dy + 2 },
    ]).fill({ color: 0x2d4337 });
  }
}
