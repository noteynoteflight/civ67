import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics, Text, TextStyle } from 'pixi.js';
import {
  ATTACK_COOLDOWN_MS,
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
  canShootNow,
  getUnitAttackTargets,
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

interface UnitLunge {
  dx: number;
  dy: number;
  startTime: number;
  duration: number;
}

interface DeadUnitGhost {
  x: number;
  y: number;
  type: string;
  col: string;
  sec: string;
  startTime: number;
  duration: number;
}

interface HpTrail {
  fromPct: number;
  startTime: number;
  duration: number;
}

interface Props {
  view: PlayerView;
  viewReceivedAt?: number;
  selectedTile: Coord | null;
  selectedUnitId: string | null;
  selectedCityId: string | null;
  hoveredTile: Coord | null;
  cityShotMode?: boolean;
  attackMode?: boolean;
  focusPulse?: MapPulse | null;
  layers: MapLayers;
  camera: CameraState;
  rendererMode?: 'canvas2d' | 'pixi';
  onCameraChange: (cam: CameraState) => void;
  onManualCameraInput?: (() => void) | undefined;
  onViewportSize: (w: number, h: number) => void;
  onTileClick: (coord: Coord) => void;
  onTileRightClick: (coord: Coord) => void;
  onTileHover: (coord: Coord | null) => void;
}

const FOG_HIDDEN_INT = 0x0b1115;
const FOG_EXPLORED_ALPHA = 0.52;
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
  ctx.lineWidth = 2.05;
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

function hashHex(q: number, r: number, salt = 0): number {
  let n = Math.imul(q + 37, 374761393) + Math.imul(r + 71, 668265263) + Math.imul(salt + 13, 1274126177);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
    : clean;
  const v = parseInt(full, 16);
  if (!Number.isFinite(v)) return [140, 140, 140];
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function shadeHex(hex: string, factor: number): string {
  const [r, g, b] = parseHexColor(hex);
  const clamp = (x: number) => Math.max(0, Math.min(255, Math.round(x)));
  if (factor >= 0) {
    return `rgb(${clamp(r + (255 - r) * factor)}, ${clamp(g + (255 - g) * factor)}, ${clamp(b + (255 - b) * factor)})`;
  }
  const f = 1 + factor;
  return `rgb(${clamp(r * f)}, ${clamp(g * f)}, ${clamp(b * f)})`;
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = parseHexColor(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function contrastOnColor(hex: string): string {
  const [r, g, b] = parseHexColor(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#121b1f' : '#f8f3e6';
}

function drawResourceVectorIcon(
  ctx: CanvasRenderingContext2D,
  resId: ResourceId,
  x: number,
  y: number,
  kind: 'luxury' | 'strategic',
  color: string,
) {
  ctx.save();
  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
  ctx.beginPath();
  ctx.arc(x, y + 1.4, 8.8, 0, Math.PI * 2);
  ctx.fill();

  if (kind === 'strategic') {
    // Hexagonal steel-rimmed badge for strategic resources
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 3;
      const px = x + Math.cos(a) * 9.2;
      const py = y + Math.sin(a) * 9.2;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#18242b';
    ctx.fill();
    ctx.strokeStyle = resId === 'oil' ? '#95a5b2' : '#7ec2e2';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else {
    // Circular gold-rimmed medallion for luxury resources
    ctx.beginPath();
    ctx.arc(x, y, 8.8, 0, Math.PI * 2);
    ctx.fillStyle = '#1b1d1b';
    ctx.fill();
    ctx.strokeStyle = '#e5c678';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Crisp inner colored fill glow
  ctx.fillStyle = rgbaFromHex(color, 0.24);
  ctx.beginPath();
  ctx.arc(x, y, 6.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (resId) {
    case 'wine': {
      // Cluster of grapes + leaf
      ctx.fillStyle = '#c45b80';
      const dots: [number, number][] = [[-2.1, -1.2], [0, -1.2], [2.1, -1.2], [-1.1, 0.9], [1.1, 0.9], [0, 3]];
      for (const [dx, dy] of dots) {
        ctx.beginPath();
        ctx.arc(x + dx, y + dy + 0.4, 1.55, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#7bd17d';
      ctx.beginPath();
      ctx.moveTo(x, y - 2.4);
      ctx.quadraticCurveTo(x + 2.5, y - 5.2, x + 4, y - 3.6);
      ctx.stroke();
      break;
    }
    case 'silk': {
      // Flowing diamond silk ribbon
      ctx.fillStyle = '#e8b6de';
      ctx.beginPath();
      ctx.moveTo(x, y - 4.8);
      ctx.lineTo(x + 4.4, y);
      ctx.lineTo(x, y + 4.8);
      ctx.lineTo(x - 4.4, y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#f9e6f6';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 2.2, y - 1);
      ctx.quadraticCurveTo(x, y + 1.8, x + 2.2, y - 1);
      ctx.stroke();
      break;
    }
    case 'spices': {
      // Star-anise saffron spice burst
      ctx.fillStyle = '#eb9042';
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(a) * 2.8, y + Math.sin(a) * 2.8, 2.2, 1.0, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#ffe5b0';
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'gems': {
      // Faceted cyan diamond
      ctx.fillStyle = '#53dfd1';
      ctx.beginPath();
      ctx.moveTo(x - 2.8, y - 3.2);
      ctx.lineTo(x + 2.8, y - 3.2);
      ctx.lineTo(x + 4.6, y - 0.5);
      ctx.lineTo(x, y + 4.6);
      ctx.lineTo(x - 4.6, y - 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#e5fffc';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(x - 4.6, y - 0.5);
      ctx.lineTo(x + 4.6, y - 0.5);
      ctx.moveTo(x - 1.6, y - 3.2);
      ctx.lineTo(x, y + 4.6);
      ctx.lineTo(x + 1.6, y - 3.2);
      ctx.stroke();
      break;
    }
    case 'fur': {
      // Warm pelt / crown tuft
      ctx.fillStyle = '#cfa97a';
      ctx.beginPath();
      ctx.moveTo(x - 4.2, y + 3.4);
      ctx.quadraticCurveTo(x - 5.2, y - 1.4, x - 2.2, y - 4);
      ctx.quadraticCurveTo(x, y - 2.2, x + 2.2, y - 4);
      ctx.quadraticCurveTo(x + 5.2, y - 1.4, x + 4.2, y + 3.4);
      ctx.quadraticCurveTo(x, y + 1.8, x - 4.2, y + 3.4);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'incense': {
      // Golden chalice with smoke curl
      ctx.fillStyle = '#f0d87e';
      ctx.beginPath();
      ctx.moveTo(x - 3.8, y + 0.2);
      ctx.lineTo(x + 3.8, y + 0.2);
      ctx.lineTo(x + 2, y + 3.6);
      ctx.lineTo(x - 2, y + 3.6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#f7f0d2';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x - 1.2, y - 0.4);
      ctx.quadraticCurveTo(x - 2.8, y - 2.8, x - 0.6, y - 4.6);
      ctx.moveTo(x + 1.4, y - 0.4);
      ctx.quadraticCurveTo(x + 3, y - 2.6, x + 1, y - 4.4);
      ctx.stroke();
      break;
    }
    case 'iron': {
      // Stacked forged steel ingots
      ctx.fillStyle = '#b4c6d4';
      ctx.beginPath();
      ctx.moveTo(x - 4.6, y + 2.4);
      ctx.lineTo(x - 3, y - 0.6);
      ctx.lineTo(x + 3, y - 0.6);
      ctx.lineTo(x + 4.6, y + 2.4);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#dde9f2';
      ctx.beginPath();
      ctx.moveTo(x - 2.4, y - 1);
      ctx.lineTo(x - 1.2, y - 3.6);
      ctx.lineTo(x + 1.2, y - 3.6);
      ctx.lineTo(x + 2.4, y - 1);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'horses': {
      // Stylized horse head silhouette
      ctx.fillStyle = '#e0a25e';
      ctx.beginPath();
      ctx.moveTo(x - 2.6, y + 4.2);
      ctx.lineTo(x - 2, y - 1);
      ctx.lineTo(x - 0.2, y - 4.4);
      ctx.lineTo(x + 1.2, y - 2.8);
      ctx.lineTo(x + 4, y - 1.4);
      ctx.lineTo(x + 2.8, y + 0.6);
      ctx.lineTo(x + 0.8, y + 0.4);
      ctx.lineTo(x + 1.8, y + 4.2);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'oil': {
      // Glossy oil droplet
      ctx.fillStyle = '#d4dde4';
      ctx.beginPath();
      ctx.moveTo(x, y - 4.8);
      ctx.quadraticCurveTo(x + 4.4, y + 0.8, x, y + 4.6);
      ctx.quadraticCurveTo(x - 4.4, y + 0.8, x, y - 4.8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#1b2229';
      ctx.beginPath();
      ctx.moveTo(x, y - 3.3);
      ctx.quadraticCurveTo(x + 3.2, y + 0.8, x, y + 3.4);
      ctx.quadraticCurveTo(x - 3.2, y + 0.8, x, y - 3.3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#9ec4dc';
      ctx.beginPath();
      ctx.arc(x - 1.1, y + 0.9, 1, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }
  ctx.restore();
}

function drawImprovementVector(ctx: CanvasRenderingContext2D, improvement: string, x: number, y: number) {
  ctx.save();
  if (improvement === 'farm') {
    // Sunlit plowed crop field with furrows + tiny barn roof
    ctx.fillStyle = '#cbb052';
    ctx.strokeStyle = '#5c4d1f';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(x - 13, y + 6, 26, 9, 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#7e6927';
    ctx.lineWidth = 1;
    for (let dy = 8.4; dy <= 13.2; dy += 2.4) {
      ctx.beginPath();
      ctx.moveTo(x - 11, y + dy);
      ctx.lineTo(x + 11, y + dy);
      ctx.stroke();
    }
    // Tiny terracotta barn
    ctx.fillStyle = '#9e4435';
    ctx.fillRect(x - 11, y + 1.5, 6, 4.5);
    ctx.fillStyle = '#4e271e';
    ctx.beginPath();
    ctx.moveTo(x - 12.2, y + 1.8);
    ctx.lineTo(x - 8, y - 1.6);
    ctx.lineTo(x - 3.8, y + 1.8);
    ctx.closePath();
    ctx.fill();
  } else if (improvement === 'mine') {
    // Timbered mine entrance with rails
    ctx.fillStyle = '#4b4e52';
    ctx.beginPath();
    ctx.arc(x, y + 11, 7.5, Math.PI, 0);
    ctx.lineTo(x + 7.5, y + 14);
    ctx.lineTo(x - 7.5, y + 14);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#181c1f';
    ctx.beginPath();
    ctx.arc(x, y + 12, 4, Math.PI, 0);
    ctx.lineTo(x + 4, y + 14);
    ctx.lineTo(x - 4, y + 14);
    ctx.closePath();
    ctx.fill();
    // Timber portal frame
    ctx.strokeStyle = '#a87c4b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x - 4.8, y + 14);
    ctx.lineTo(x - 4.8, y + 6.5);
    ctx.lineTo(x + 4.8, y + 6.5);
    ctx.lineTo(x + 4.8, y + 14);
    ctx.stroke();
    // Tiny gold/ore glints
    ctx.fillStyle = '#e8c973';
    ctx.beginPath();
    ctx.arc(x - 8, y + 12, 1.4, 0, Math.PI * 2);
    ctx.arc(x + 8.5, y + 12.5, 1.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (improvement === 'lumbermill') {
    // Stacked timber logs + pitched roof cabin
    ctx.fillStyle = '#6c4427';
    ctx.strokeStyle = '#2d1c10';
    ctx.lineWidth = 1;
    ctx.fillRect(x - 10, y + 6, 11, 7);
    ctx.strokeRect(x - 10, y + 6, 11, 7);
    ctx.fillStyle = '#8b5732';
    ctx.beginPath();
    ctx.moveTo(x - 11.5, y + 6.2);
    ctx.lineTo(x - 4.5, y + 1.5);
    ctx.lineTo(x + 2.5, y + 6.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Stacked log ends
    const logs: [number, number][] = [[4, 12], [7.5, 12], [5.8, 9.2]];
    for (const [dx, dy] of logs) {
      ctx.fillStyle = '#d4ad79';
      ctx.strokeStyle = '#5c3b20';
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else if (improvement === 'fishery') {
    // Wooden pier + tiny white sailboat
    ctx.strokeStyle = '#8a623c';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x - 9, y + 11);
    ctx.lineTo(x + 2, y + 11);
    ctx.stroke();
    ctx.fillStyle = '#734b2a';
    ctx.beginPath();
    ctx.moveTo(x - 1, y + 11);
    ctx.lineTo(x + 11, y + 11);
    ctx.lineTo(x + 8.5, y + 14.2);
    ctx.lineTo(x + 1, y + 14.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f5f0e2';
    ctx.beginPath();
    ctx.moveTo(x + 4.5, y + 10.5);
    ctx.lineTo(x + 4.5, y + 2);
    ctx.lineTo(x + 10, y + 10.2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawTerrainBiomeDetail(
  ctx: CanvasRenderingContext2D,
  tile: TileView,
  x: number,
  y: number,
  pts: { x: number; y: number }[],
  tileMap: Map<string, TileView>,
  now: number,
) {
  const h1 = hashHex(tile.q, tile.r, 1);
  const h2 = hashHex(tile.q, tile.r, 2);
  const h3 = hashHex(tile.q, tile.r, 3);

  if (tile.terrain === 'grassland') {
    // Lush grass blades & occasional warm wildflower dots
    ctx.strokeStyle = 'rgba(54, 86, 36, 0.36)';
    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    const tufts = [
      { dx: -14 + h1 * 8, dy: -6 + h2 * 4 },
      { dx: 6 + h2 * 7, dy: -4 + h3 * 5 },
      { dx: -5 + h3 * 10, dy: 7 + h1 * 4 },
    ];
    for (const t of tufts) {
      ctx.beginPath();
      ctx.moveTo(x + t.dx, y + t.dy);
      ctx.lineTo(x + t.dx - 2, y + t.dy - 4);
      ctx.moveTo(x + t.dx, y + t.dy);
      ctx.lineTo(x + t.dx + 1.8, y + t.dy - 4.2);
      ctx.stroke();
    }
    if (h1 > 0.52) {
      ctx.fillStyle = h2 > 0.5 ? 'rgba(244, 232, 164, 0.6)' : 'rgba(235, 240, 215, 0.5)';
      ctx.beginPath();
      ctx.arc(x - 8 + h3 * 16, y - 8 + h1 * 14, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (tile.terrain === 'plains') {
    // Golden savanna strokes & subtle dry grass ridge
    ctx.strokeStyle = 'rgba(130, 108, 42, 0.34)';
    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    const ox = (h1 - 0.5) * 8;
    const oy = (h2 - 0.5) * 6;
    ctx.beginPath();
    ctx.moveTo(x - 14 + ox, y - 1 + oy);
    ctx.quadraticCurveTo(x - 6 + ox, y - 5 + oy, x + 2 + ox, y - 1 + oy);
    ctx.moveTo(x - 4 - ox * 0.5, y + 8 - oy * 0.5);
    ctx.quadraticCurveTo(x + 4 - ox * 0.5, y + 5 - oy * 0.5, x + 13 - ox * 0.5, y + 8 - oy * 0.5);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(238, 220, 148, 0.38)';
    ctx.beginPath();
    ctx.moveTo(x - 10 + h3 * 6, y + 3);
    ctx.lineTo(x - 9 + h3 * 6, y - 2.5);
    ctx.moveTo(x + 8 - h1 * 4, y - 4);
    ctx.lineTo(x + 9.5 - h1 * 4, y - 9);
    ctx.stroke();
  } else if (tile.terrain === 'forest') {
    // Dense layered pine + canopy cluster with cast shadows
    const trees = [
      { dx: -13, dy: -6 + (h1 - 0.5) * 3, s: 0.9, pine: true },
      { dx: 11, dy: -7 + (h2 - 0.5) * 3, s: 0.88, pine: h3 > 0.35 },
      { dx: -2, dy: -9 + (h3 - 0.5) * 2, s: 0.96, pine: true },
      { dx: -9, dy: 6 + (h2 - 0.5) * 2, s: 1.0, pine: h1 > 0.45 },
      { dx: 6, dy: 5 + (h1 - 0.5) * 2, s: 1.04, pine: true },
    ];
    for (const t of trees) {
      const tx = x + t.dx;
      const ty = y + t.dy;
      // Ground drop shadow
      ctx.fillStyle = 'rgba(10, 20, 14, 0.36)';
      ctx.beginPath();
      ctx.ellipse(tx + 2, ty + 4.5, 5.5 * t.s, 2.5 * t.s, 0, 0, Math.PI * 2);
      ctx.fill();
      // Trunk
      ctx.fillStyle = '#4a321f';
      ctx.fillRect(tx - 1, ty + 0.5, 2, 4.2 * t.s);
      if (t.pine) {
        // Dark lower pine tier
        ctx.fillStyle = '#1b3523';
        ctx.beginPath();
        ctx.moveTo(tx, ty - 10.5 * t.s);
        ctx.lineTo(tx - 6.2 * t.s, ty + 2 * t.s);
        ctx.lineTo(tx + 6.2 * t.s, ty + 2 * t.s);
        ctx.closePath();
        ctx.fill();
        // Lit upper pine facet
        ctx.fillStyle = '#386744';
        ctx.beginPath();
        ctx.moveTo(tx, ty - 10.5 * t.s);
        ctx.lineTo(tx - 5.2 * t.s, ty - 1.5 * t.s);
        ctx.lineTo(tx + 0.8 * t.s, ty + 2 * t.s);
        ctx.closePath();
        ctx.fill();
        // Sunlit tip highlight
        ctx.fillStyle = '#538a5e';
        ctx.beginPath();
        ctx.moveTo(tx, ty - 10.5 * t.s);
        ctx.lineTo(tx - 3 * t.s, ty - 5 * t.s);
        ctx.lineTo(tx + 0.5 * t.s, ty - 3.5 * t.s);
        ctx.closePath();
        ctx.fill();
      } else {
        // Deciduous rounded crown
        ctx.fillStyle = '#254a2e';
        ctx.beginPath();
        ctx.arc(tx, ty - 3 * t.s, 5.4 * t.s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#477b47';
        ctx.beginPath();
        ctx.arc(tx - 1.6 * t.s, ty - 4.4 * t.s, 3.8 * t.s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (tile.terrain === 'hills') {
    // Sculpted 3D double-mound highland ridges
    const drawMound = (mx: number, my: number, rw: number, rh: number) => {
      // Base shadow
      ctx.fillStyle = 'rgba(42, 33, 20, 0.25)';
      ctx.beginPath();
      ctx.ellipse(mx + 2, my + 2.5, rw * 0.96, rh * 0.25, 0, 0, Math.PI * 2);
      ctx.fill();
      // Right shadow slope
      ctx.fillStyle = '#685538';
      ctx.beginPath();
      ctx.moveTo(mx - rw, my);
      ctx.quadraticCurveTo(mx, my - rh * 1.9, mx + rw, my);
      ctx.closePath();
      ctx.fill();
      // Left sunlit slope
      ctx.fillStyle = '#b49a6a';
      ctx.beginPath();
      ctx.moveTo(mx - rw, my);
      ctx.quadraticCurveTo(mx - rw * 0.1, my - rh * 1.9, mx + 2, my - rh * 0.85);
      ctx.lineTo(mx - rw * 0.08, my);
      ctx.closePath();
      ctx.fill();
      // Crisp ridge outline
      ctx.strokeStyle = '#4a3d28';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(mx - rw, my);
      ctx.quadraticCurveTo(mx, my - rh * 1.9, mx + rw, my);
      ctx.stroke();
    };
    drawMound(x - 6, y + 6, 12, 9);
    drawMound(x + 7, y + 9, 10.5, 7.5);
  } else if (tile.terrain === 'desert') {
    // Sculpted golden sand dunes with lit crests & warm shadow troughs
    const dy = (h1 - 0.5) * 4;
    ctx.fillStyle = 'rgba(176, 134, 72, 0.32)';
    ctx.beginPath();
    ctx.moveTo(x - 18, y - 1 + dy);
    ctx.quadraticCurveTo(x - 6, y - 10 + dy, x + 8, y - 1 + dy);
    ctx.quadraticCurveTo(x - 2, y + 1 + dy, x - 18, y - 1 + dy);
    ctx.fill();
    ctx.strokeStyle = 'rgba(225, 210, 168, 0.28)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(x - 17, y - 2 + dy);
    ctx.quadraticCurveTo(x - 6, y - 10 + dy, x + 6, y - 2 + dy);
    ctx.stroke();

    ctx.fillStyle = 'rgba(130, 96, 52, 0.28)';
    ctx.beginPath();
    ctx.moveTo(x - 8, y + 9 - dy * 0.5);
    ctx.quadraticCurveTo(x + 5, y + 1 - dy * 0.5, x + 17, y + 9 - dy * 0.5);
    ctx.quadraticCurveTo(x + 6, y + 11 - dy * 0.5, x - 8, y + 9 - dy * 0.5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(225, 210, 168, 0.24)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x - 7, y + 8 - dy * 0.5);
    ctx.quadraticCurveTo(x + 5, y + 1 - dy * 0.5, x + 15, y + 8 - dy * 0.5);
    ctx.stroke();
  } else if (tile.terrain === 'mountain') {
    // Ground contact shadow
    ctx.fillStyle = 'rgba(14, 20, 24, 0.34)';
    ctx.beginPath();
    ctx.ellipse(x + 1, y + 12, 20, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    // Side shoulder peak (right)
    ctx.fillStyle = '#363d42';
    ctx.beginPath();
    ctx.moveTo(x + 8, y - 8);
    ctx.lineTo(x + 20, y + 11);
    ctx.lineTo(x + 5, y + 11);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#5c656c';
    ctx.beginPath();
    ctx.moveTo(x - 1, y + 11);
    ctx.lineTo(x + 8, y - 8);
    ctx.lineTo(x + 8, y + 11);
    ctx.closePath();
    ctx.fill();
    // Main dramatic peak
    ctx.fillStyle = '#2f363c';
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 18);
    ctx.lineTo(x + 13, y + 12);
    ctx.lineTo(x - 1, y + 12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#68727a';
    ctx.beginPath();
    ctx.moveTo(x - 20, y + 12);
    ctx.lineTo(x - 3, y - 18);
    ctx.lineTo(x - 1, y + 12);
    ctx.closePath();
    ctx.fill();
    // Soft muted snow caps
    ctx.fillStyle = '#c8c5bc';
    ctx.beginPath();
    ctx.moveTo(x - 9.2, y - 6.5);
    ctx.lineTo(x - 3, y - 18);
    ctx.lineTo(x + 3.2, y - 6.5);
    ctx.lineTo(x - 0.5, y - 8.5);
    ctx.lineTo(x - 4.2, y - 5.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#b4bcc2';
    ctx.beginPath();
    ctx.moveTo(x + 4.4, y - 1);
    ctx.lineTo(x + 8, y - 8);
    ctx.lineTo(x + 12.2, y - 1);
    ctx.closePath();
    ctx.fill();
    // Ridge silhouette stroke
    ctx.strokeStyle = 'rgba(20, 26, 30, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 20, y + 12);
    ctx.lineTo(x - 3, y - 18);
    ctx.lineTo(x + 4.2, y - 5);
    ctx.lineTo(x + 8, y - 8);
    ctx.lineTo(x + 20, y + 11);
    ctx.stroke();
  } else if (tile.terrain === 'ocean' || tile.terrain === 'coast') {
    const waveDrift = Math.sin(now * 0.0016 + tile.q * 0.9 + tile.r * 1.1) * 2.5;
    ctx.strokeStyle = tile.terrain === 'coast' ? 'rgba(206, 238, 248, 0.44)' : 'rgba(136, 188, 212, 0.32)';
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 13 + waveDrift, y - 4);
    ctx.quadraticCurveTo(x - 6 + waveDrift, y - 7, x + 1 + waveDrift, y - 4);
    ctx.moveTo(x - 4 - waveDrift * 0.7, y + 6);
    ctx.quadraticCurveTo(x + 3 - waveDrift * 0.7, y + 3.5, x + 11 - waveDrift * 0.7, y + 6);
    ctx.stroke();

    if (tile.terrain === 'coast') {
      for (let d = 0; d < 6; d++) {
        const [dq, dr] = HEX_DIRS[d]!;
        const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
        if (nt?.terrain && nt.terrain !== 'ocean' && nt.terrain !== 'coast') {
          const edgeIdx = axialDirToEdge(d);
          const p1 = pts[edgeIdx % 6]!;
          const p2 = pts[(edgeIdx + 1) % 6]!;
          // Warm sandy shoreline outer band
          ctx.strokeStyle = 'rgba(222, 206, 162, 0.78)';
          ctx.lineWidth = 4.6;
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
          // Crisp surf foam line
          ctx.strokeStyle = 'rgba(232, 248, 252, 0.56)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
      }
    }
  }
}

export function HexMapCanvas({
  view,
  viewReceivedAt = Date.now(),
  selectedTile,
  selectedUnitId,
  selectedCityId,
  hoveredTile,
  cityShotMode = false,
  attackMode = false,
  focusPulse = null,
  layers,
  camera,
  rendererMode = 'canvas2d',
  onCameraChange,
  onManualCameraInput,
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
        viewReceivedAt={viewReceivedAt}
        selectedTile={selectedTile}
        selectedUnitId={selectedUnitId}
        selectedCityId={selectedCityId}
        hoveredTile={hoveredTile}
        cityShotMode={cityShotMode}
        attackMode={attackMode}
        focusPulse={focusPulse}
        layers={layers}
        camera={camera}
        onCameraChange={onCameraChange}
        onManualCameraInput={onManualCameraInput}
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
      viewReceivedAt={viewReceivedAt}
      selectedTile={selectedTile}
      selectedUnitId={selectedUnitId}
      selectedCityId={selectedCityId}
      hoveredTile={hoveredTile}
      layers={layers}
      camera={camera}
      onCameraChange={onCameraChange}
      onManualCameraInput={onManualCameraInput}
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
  viewReceivedAt = Date.now(),
  selectedTile,
  selectedUnitId,
  selectedCityId,
  hoveredTile,
  cityShotMode = false,
  attackMode = false,
  focusPulse = null,
  layers,
  camera,
  onCameraChange,
  onManualCameraInput,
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
  const lungesRef = useRef<Map<string, UnitLunge>>(new Map());
  const deadGhostsRef = useRef<DeadUnitGhost[]>([]);
  const hpTrailsRef = useRef<Map<string, HpTrail>>(new Map());
  const cityHpTrailsRef = useRef<Map<string, HpTrail>>(new Map());
  const popupsRef = useRef<FloatingPopup[]>([]);
  const projectilesRef = useRef<ProjectileFx[]>([]);
  const flashesRef = useRef<HitFlashFx[]>([]);
  const pulseRef = useRef<{ x: number; y: number; color: string; startTime: number } | null>(null);
  const rafRef = useRef<number | null>(null);

  const propsRef = useRef({
    view,
    viewReceivedAt,
    selectedTile,
    selectedUnitId,
    selectedCityId,
    hoveredTile,
    cityShotMode,
    attackMode,
    layers,
    camera,
    onCameraChange,
    onManualCameraInput,
    onTileClick,
    onTileRightClick,
    onTileHover,
  });
  propsRef.current = {
    view,
    viewReceivedAt,
    selectedTile,
    selectedUnitId,
    selectedCityId,
    hoveredTile,
    cityShotMode,
    attackMode,
    layers,
    camera,
    onCameraChange,
    onManualCameraInput,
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

  // Diff incoming PlayerView snapshots to spawn smooth local combat FX (never shaking camera)
  useEffect(() => {
    const prev = prevViewRef.current;
    const now = performance.now();

    if (!prev || prev.matchId !== view.matchId) {
      tweensRef.current.clear();
      lungesRef.current.clear();
      deadGhostsRef.current = [];
      hpTrailsRef.current.clear();
      cityHpTrailsRef.current.clear();
      popupsRef.current = [];
      projectilesRef.current = [];
      flashesRef.current = [];
      seenFeedIdsRef.current = new Set(view.feed.map((e) => e.id));
      prevViewRef.current = view;
      return;
    }

    const pushPopup = (x: number, y: number, text: string, color: string, duration = 1450) => {
      let adjY = y;
      for (const existing of popupsRef.current) {
        if (now - existing.startTime < 420 && Math.hypot(existing.x - x, existing.y - adjY) < 22) {
          adjY -= 16;
        }
      }
      popupsRef.current.push({ x, y: adjY, text, color, startTime: now, duration });
    };

    const prevUnits = new Map(prev.units.map((u) => [u.id, u]));
    const prevCities = new Map(prev.tiles.filter((t) => t.city).map((t) => [t.city!.id, t]));
    const curUnitsById = new Map(view.units.map((u) => [u.id, u]));
    const seatMap = new Map(view.seats.map((s) => [s.id, s]));

    const damagedCoords: { id: string; x: number; y: number }[] = [];

    for (const u of view.units) {
      const pu = prevUnits.get(u.id);
      const curPos = axialToPixel(u.q, u.r);
      if (!pu) {
        flashesRef.current.push({ x: curPos.x, y: curPos.y, color: '#d4ba7c', startTime: now, duration: 520 });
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
        hpTrailsRef.current.set(u.id, { fromPct: Math.max(0, pu.hp / 100), startTime: now, duration: 680 });
        pushPopup(curPos.x, curPos.y - 20, `${delta}`, '#f0746c', 1450);
        flashesRef.current.push({ x: curPos.x, y: curPos.y, color: '#e6675e', startTime: now, duration: 420 });
        damagedCoords.push({ id: u.id, x: curPos.x, y: curPos.y });
      } else if (u.hp > pu.hp) {
        pushPopup(curPos.x, curPos.y - 20, `+${u.hp - pu.hp} HP`, '#78d48b', 1300);
      }
      if (u.owner === view.mySeatId && u.promotionsReady > pu.promotionsReady) {
        pushPopup(curPos.x, curPos.y - 30, 'Повышение', '#e0c67e', 1700);
      }
    }

    // Detect vanished units that were alive last tick (killed or moved out of vision)
    for (const pu of prev.units) {
      if (!curUnitsById.has(pu.id)) {
        const pos = axialToPixel(pu.q, pu.r);
        const stillVisible = view.tiles.some((t) => t.q === pu.q && t.r === pu.r && t.state === 'visible');
        if (stillVisible) {
          const seat = seatMap.get(pu.owner);
          const nat = seat ? NATION_BY_ID[seat.nation as NationId] : undefined;
          deadGhostsRef.current.push({
            x: pos.x,
            y: pos.y - 3,
            type: pu.type,
            col: nat?.color ?? '#888888',
            sec: nat?.secondaryColor ?? '#e4dcc8',
            startTime: now,
            duration: 420,
          });
          flashesRef.current.push({ x: pos.x, y: pos.y, color: '#d45c53', startTime: now, duration: 520 });
          pushPopup(pos.x, pos.y - 18, 'Уничтожен', '#f08d86', 1500);
          damagedCoords.push({ id: pu.id, x: pos.x, y: pos.y });
        }
      }
    }

    // Detect city HP & pop changes
    for (const tile of view.tiles) {
      if (!tile.city) continue;
      const c = tile.city;
      const prevTile = prevCities.get(c.id);
      const pos = axialToPixel(tile.q, tile.r);
      if (!prevTile?.city) {
        flashesRef.current.push({ x: pos.x, y: pos.y, color: '#d4ba7c', startTime: now, duration: 650 });
        if (c.owner === view.mySeatId) {
          pushPopup(pos.x, pos.y - 24, c.name, '#e0c67e', 1800);
        }
        continue;
      }
      const pc = prevTile.city;
      if (c.hp < pc.hp) {
        cityHpTrailsRef.current.set(c.id, {
          fromPct: Math.max(0, pc.hp / Math.max(1, pc.maxHp)),
          startTime: now,
          duration: 700,
        });
        pushPopup(pos.x, pos.y - 28, `${c.hp - pc.hp}`, '#f0847c', 1450);
        flashesRef.current.push({ x: pos.x, y: pos.y, color: '#d45c53', startTime: now, duration: 460 });
        damagedCoords.push({ id: c.id, x: pos.x, y: pos.y });
      }
      if (c.population > pc.population && c.owner === view.mySeatId) {
        pushPopup(pos.x, pos.y - 30, `+1 житель (${c.population})`, '#82cf90', 1600);
      }
    }

    // Spawn directional melee lunge or ranged projectile tracer for any attacker that struck this tick
    for (const u of view.units) {
      const pu = prevUnits.get(u.id);
      if (pu && u.lastAttackAt > pu.lastAttackAt) {
        const from = axialToPixel(pu.q, pu.r);
        let best: { x: number; y: number; dist: number } | null = null;
        for (const d of damagedCoords) {
          if (d.id === u.id) continue;
          const dd = Math.hypot(d.x - from.x, d.y - from.y);
          if (dd <= HEX_SIZE * 4.5 && (!best || dd < best.dist)) best = { x: d.x, y: d.y, dist: dd };
        }
        if (best) {
          if (u.ranged > 0) {
            projectilesRef.current.push({
              fromX: from.x,
              fromY: from.y - 5,
              toX: best.x,
              toY: best.y - 4,
              color: '#e6c878',
              startTime: now,
              duration: 300,
            });
          } else {
            // Smooth local melee lunge toward the struck target (if attacker didn't already advance into its tile)
            if (pu.q === u.q && pu.r === u.r) {
              lungesRef.current.set(u.id, {
                dx: (best.x - from.x) * 0.42,
                dy: (best.y - from.y) * 0.42,
                startTime: now,
                duration: 260,
              });
            }
            projectilesRef.current.push({
              fromX: from.x,
              fromY: from.y - 4,
              toX: best.x,
              toY: best.y - 4,
              color: '#e08962',
              startTime: now,
              duration: 220,
            });
          }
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
        pushPopup(p.x, p.y - 26, 'Находка!', '#e8d08e', 1900);
        flashesRef.current.push({ x: p.x, y: p.y, color: '#d4ba7c', startTime: now, duration: 600 });
      } else if (ev.text.includes('куплено') || ev.text.includes('нанят')) {
        pushPopup(p.x, p.y - 30, 'Готово', '#d4ba7c', 1500);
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

    let hoverKey = '';
    const clearHover = () => {
      if (hoverKey) propsRef.current.onTileHover(null);
      hoverKey = '';
    };
    const onPointerMove = (e: PointerEvent) => {
      if (dragRef.current.active) {
        clearHover();
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        if (Math.hypot(dx, dy) > 7) {
          if (!dragRef.current.moved) {
            dragRef.current.moved = true;
            propsRef.current.onManualCameraInput?.();
          }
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
      if (e.target !== canvas) { clearHover(); return; }
      const key = tileKey(q, r);
      if (hoverKey === key) return;
      const exists = propsRef.current.view.tiles.some((t) => t.q === q && t.r === r);
      hoverKey = exists ? key : '';
      propsRef.current.onTileHover(exists ? [q, r] : null);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const moved = dragRef.current.moved;
      dragRef.current.active = false;
      if (!moved && e.button === 0 && e.target === canvas) {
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
      propsRef.current.onManualCameraInput?.();
      const cam = propsRef.current.camera;
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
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
    canvas.addEventListener('pointerleave', clearHover);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const renderFrame = (now: number) => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const {
          view: v,
          viewReceivedAt: vRecvAt,
          selectedTile: sTile,
          selectedUnitId: sUnitId,
          selectedCityId: sCityId,
          hoveredTile: hTile,
          cityShotMode: shotMode,
          attackMode: atkMode,
          layers: ly,
          camera: cam,
        } = propsRef.current;

        const elapsedSinceViewMs = Math.max(0, Date.now() - vRecvAt);
        const { w, h } = sizeRef.current;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
          canvas.width = Math.max(1, Math.floor(w * dpr));
          canvas.height = Math.max(1, Math.floor(h * dpr));
          canvas.style.width = `${w}px`;
          canvas.style.height = `${h}px`;
        }

        const pulse = 0.5 + 0.5 * Math.sin(now * 0.0045);

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const fog = ctx.createRadialGradient(w * .5, h * .45, 10, w * .5, h * .45, Math.max(w,h) * .64);
        fog.addColorStop(0, '#274344');
        fog.addColorStop(1, '#0a191e');
        ctx.fillStyle = fog;
        ctx.fillRect(0, 0, w, h);
        // The survey grid continues beyond the playable edge but never implies extra tiles.
        ctx.save();
        ctx.lineWidth = .75;
        ctx.strokeStyle = 'rgba(214,191,131,.075)';
        const step = cam.zoom * 96;
        ctx.beginPath();
        for (let i = (w / 2 - cam.x * cam.zoom) % step; i < w; i += step) { ctx.moveTo(i,0); ctx.lineTo(i,h); }
        for (let i = (h / 2 - cam.y * cam.zoom) % step; i < h; i += step) { ctx.moveTo(0,i); ctx.lineTo(w,i); }
        ctx.stroke();
        ctx.translate(w * .165,h * .42);
        const radius = Math.min(w,h) * .108;
        ctx.strokeStyle = 'rgba(214,191,131,.13)';
        for (const r of [radius - 4, radius, radius * 1.75]) {
          ctx.beginPath(); ctx.arc(0,0,r,0,Math.PI*2); ctx.stroke();
        }
        for (let i = 0; i < 16; i++) {
          ctx.rotate(Math.PI/8);
          const length = i % 4 === 3 ? radius * 1.14 : i % 2 ? radius * .78 : radius * .45;
          ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(6,-12); ctx.lineTo(0,-length); ctx.lineTo(-6,-12); ctx.closePath(); ctx.stroke();
          ctx.beginPath();ctx.moveTo(0,-length);ctx.lineTo(0,-radius*4);ctx.stroke();
        }
        ctx.restore();

        // Rock-steady camera transform (never shakes during combat)
        ctx.translate(w / 2 - cam.x * cam.zoom, h / 2 - cam.y * cam.zoom);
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
            ctx.fillStyle = 'rgba(57,93,89,.08)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(172,191,160,.065)';
            ctx.lineWidth = .65;
            ctx.stroke();
            continue;
          }

          const tDef = TERRAINS[(tile.terrain ?? 'plains') as TerrainId];
          const toneJitter = (hashHex(tile.q, tile.r, 9) - 0.5) * 0.1;
          if (!lowDetail) {
            const g = ctx.createLinearGradient(x - HEX_SIZE * 0.6, y - HEX_SIZE * 0.7, x + HEX_SIZE * 0.6, y + HEX_SIZE * 0.7);
            g.addColorStop(0, shadeHex(tDef.accent, toneJitter + 0.04));
            g.addColorStop(0.55, shadeHex(tDef.color, toneJitter));
            g.addColorStop(1, shadeHex(tDef.color, toneJitter - 0.14));
            ctx.fillStyle = g;
          } else {
            ctx.fillStyle = shadeHex(tDef.color, toneJitter);
          }
          ctx.fill();

          // Subtle cartographic top-left bevel & bottom-right edge shade
          if (!lowDetail) {
            ctx.save();
            ctx.strokeStyle = 'rgba(228, 220, 198, 0.09)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(pts[3]!.x, pts[3]!.y);
            ctx.lineTo(pts[4]!.x, pts[4]!.y);
            ctx.lineTo(pts[5]!.x, pts[5]!.y);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(10, 16, 18, 0.28)';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(pts[0]!.x, pts[0]!.y);
            ctx.lineTo(pts[1]!.x, pts[1]!.y);
            ctx.lineTo(pts[2]!.x, pts[2]!.y);
            ctx.stroke();
            ctx.restore();
          }

          ctx.strokeStyle = 'rgba(14, 22, 20, 0.42)';
          ctx.lineWidth = 1;
          ctx.stroke();

          if (!lowDetail) {
            drawTerrainBiomeDetail(ctx, tile, x, y, pts, tileMap, now);

            if (tile.rivers && tile.rivers.length > 0) {
              // Earthy riverbank outer stroke
              ctx.lineCap = 'round';
              ctx.strokeStyle = 'rgba(42, 62, 54, 0.72)';
              ctx.lineWidth = 7.4;
              for (const d of tile.rivers) {
                const edgeIdx = axialDirToEdge(d);
                const p1 = pts[edgeIdx % 6]!;
                const p2 = pts[(edgeIdx + 1) % 6]!;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
              }
              // Vivid cerulean river body
              ctx.strokeStyle = '#3f8ec4';
              ctx.lineWidth = 5;
              for (const d of tile.rivers) {
                const edgeIdx = axialDirToEdge(d);
                const p1 = pts[edgeIdx % 6]!;
                const p2 = pts[(edgeIdx + 1) % 6]!;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
              }
              // Animated specular water highlight
              ctx.strokeStyle = `rgba(196, 236, 255, ${0.42 + 0.18 * pulse})`;
              ctx.lineWidth = 1.6;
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
              // Dark cobblestone edge
              ctx.lineCap = 'round';
              ctx.strokeStyle = '#473c2a';
              ctx.lineWidth = 5.4;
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
              ctx.fillStyle = '#e0cca0';
              ctx.strokeStyle = '#473c2a';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.arc(x, y, 4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
              ctx.strokeStyle = '#e0cca0';
              ctx.lineWidth = 3.2;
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
              drawImprovementVector(ctx, tile.improvement, x, y);
            }
          }

          if (ly.borders && tile.ownerSeat) {
            const seat = seatMap.get(tile.ownerSeat);
            const nat = seat ? NATION_BY_ID[seat.nation as NationId] : undefined;
            const col = nat?.color ?? '#c4a262';
            const sec = nat?.secondaryColor ?? '#f5e6bf';
            drawHexPath(pts);
            ctx.save();
            ctx.globalAlpha = 0.16;
            ctx.fillStyle = col;
            ctx.fill();
            ctx.restore();

            ctx.lineCap = 'round';
            for (let d = 0; d < 6; d++) {
              const [dq, dr] = HEX_DIRS[d]!;
              const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
              if (!nt || nt.ownerSeat !== tile.ownerSeat) {
                const edgeIdx = axialDirToEdge(d);
                const p1 = pts[edgeIdx % 6]!;
                const p2 = pts[(edgeIdx + 1) % 6]!;
                // Outer dark halo for contrast against every terrain
                ctx.strokeStyle = 'rgba(12, 18, 20, 0.72)';
                ctx.lineWidth = 6.2;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
                // Primary nation border
                ctx.strokeStyle = col;
                ctx.lineWidth = 3.8;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
                // Subtle secondary-color inner thread
                ctx.save();
                ctx.strokeStyle = rgbaFromHex(sec, 0.78);
                ctx.lineWidth = 1.1;
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
                ctx.restore();
              }
            }
          }

          if (tile.state === 'explored') {
            drawHexPath(pts);
            ctx.fillStyle = `rgba(14, 21, 26, ${FOG_EXPLORED_ALPHA + 0.08})`;
            ctx.fill();
            // Highlight crisp frontier seam where live vision meets explored fog
            for (let d = 0; d < 6; d++) {
              const [dq, dr] = HEX_DIRS[d]!;
              const nt = tileMap.get(tileKey(tile.q + dq, tile.r + dr));
              if (nt?.state === 'visible') {
                const edgeIdx = axialDirToEdge(d);
                const p1 = pts[edgeIdx % 6]!;
                const p2 = pts[(edgeIdx + 1) % 6]!;
                ctx.strokeStyle = 'rgba(223, 194, 130, 0.34)';
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
              }
            }
          }

          if (tile.naturalWonder && !tile.city) {
            const nw = NATURAL_WONDER_BY_ID[tile.naturalWonder as NaturalWonderId];
            if (nw) {
              ctx.save();
              ctx.strokeStyle = `rgba(223, 194, 130, ${0.65 + 0.3 * pulse})`;
              ctx.lineWidth = 2.4;
              drawHexPath(hexCorners(x, y, HEX_SIZE - 3));
              ctx.stroke();

              if (!lowDetail) {
                if (nw.id === 'kilimanjaro') {
                  ctx.fillStyle = '#5a3d2b';
                  ctx.beginPath();
                  ctx.moveTo(x - 18, y + 11);
                  ctx.lineTo(x, y - 17);
                  ctx.lineTo(x + 18, y + 11);
                  ctx.closePath();
                  ctx.fill();
                  ctx.fillStyle = '#f5f0e2';
                  ctx.beginPath();
                  ctx.moveTo(x - 8, y - 5);
                  ctx.lineTo(x, y - 17);
                  ctx.lineTo(x + 8, y - 5);
                  ctx.closePath();
                  ctx.fill();
                  ctx.fillStyle = `rgba(240, 148, 62, ${0.7 + 0.3 * pulse})`;
                  ctx.beginPath();
                  ctx.arc(x, y - 15, 2.6, 0, Math.PI * 2);
                  ctx.fill();
                } else if (nw.id === 'reef') {
                  ctx.strokeStyle = '#62ecec';
                  ctx.lineWidth = 2.8;
                  ctx.beginPath();
                  ctx.arc(x, y, 11 + pulse * 1.6, 0, Math.PI * 2);
                  ctx.stroke();
                  ctx.fillStyle = 'rgba(76, 206, 208, 0.65)';
                  ctx.beginPath();
                  ctx.arc(x - 4.5, y - 2, 5.4, 0, Math.PI * 2);
                  ctx.arc(x + 5.5, y + 2, 4.4, 0, Math.PI * 2);
                  ctx.fill();
                } else if (nw.id === 'fountain') {
                  ctx.fillStyle = `rgba(127, 224, 168, ${0.42 + 0.25 * pulse})`;
                  ctx.beginPath();
                  ctx.arc(x, y + 1, 12, 0, Math.PI * 2);
                  ctx.fill();
                  ctx.strokeStyle = '#8af0b4';
                  ctx.lineWidth = 1.9;
                  ctx.beginPath();
                  ctx.arc(x, y + 1, 7.5 + pulse * 2.2, 0, Math.PI * 2);
                  ctx.stroke();
                  ctx.fillStyle = '#edfff5';
                  ctx.beginPath();
                  ctx.arc(x, y + 1, 3, 0, Math.PI * 2);
                  ctx.fill();
                } else {
                  ctx.fillStyle = '#c48f4f';
                  ctx.beginPath();
                  ctx.moveTo(x - 15, y + 11);
                  ctx.lineTo(x - 5, y - 13);
                  ctx.lineTo(x + 3, y - 17);
                  ctx.lineTo(x + 15, y + 11);
                  ctx.closePath();
                  ctx.fill();
                  ctx.fillStyle = '#f5e0a8';
                  ctx.beginPath();
                  ctx.moveTo(x - 5, y - 13);
                  ctx.lineTo(x + 3, y - 17);
                  ctx.lineTo(x + 4.5, y - 3);
                  ctx.closePath();
                  ctx.fill();
                }
                ctx.font = `700 8.5px ${MAP_FONT}`;
                const nwW = ctx.measureText(nw.name).width + 10;
                ctx.fillStyle = 'rgba(13, 20, 24, 0.92)';
                ctx.strokeStyle = nw.color;
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.roundRect(x - nwW / 2, y + 12, nwW, 13.5, 2.5);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#f7ebd0';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(nw.name, x, y + 18.8);
              }
              ctx.restore();
            }
          }

          if (tile.ruins && !lowDetail && !tile.city) {
            ctx.save();
            // Soft golden discovery glow underneath
            ctx.fillStyle = `rgba(240, 206, 114, ${0.18 + 0.16 * pulse})`;
            ctx.beginPath();
            ctx.arc(x, y, 15 + pulse * 1.5, 0, Math.PI * 2);
            ctx.fill();
            // Ground shadow
            ctx.fillStyle = 'rgba(12, 16, 14, 0.36)';
            ctx.beginPath();
            ctx.ellipse(x, y + 9, 13, 3.8, 0, 0, Math.PI * 2);
            ctx.fill();
            // Weathered marble pediment & columns
            ctx.fillStyle = '#e3cc92';
            ctx.strokeStyle = '#332814';
            ctx.lineWidth = 1.3;
            ctx.fillRect(x - 11, y + 5, 22, 4);
            ctx.strokeRect(x - 11, y + 5, 22, 4);
            ctx.fillRect(x - 9, y - 5, 4, 10);
            ctx.strokeRect(x - 9, y - 5, 4, 10);
            ctx.fillRect(x + 5, y - 5, 4, 10);
            ctx.strokeRect(x + 5, y - 5, 4, 10);
            // Broken lintel arch
            ctx.beginPath();
            ctx.moveTo(x - 12, y - 5);
            ctx.lineTo(x, y - 12);
            ctx.lineTo(x + 12, y - 5);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            // Glowing relic orb inside arch
            ctx.fillStyle = `rgba(255, 232, 142, ${0.72 + 0.28 * pulse})`;
            ctx.beginPath();
            ctx.arc(x, y - 1, 2.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          if (ly.resources && tile.resource && !lowDetail && !tile.city) {
            const rDef = RESOURCES[tile.resource as ResourceId];
            if (rDef) {
              drawResourceVectorIcon(ctx, rDef.id, x + 13, y - 10, rDef.kind, rDef.color);
            }
          }

          if (ly.yields && !lowDetail && !tile.city && tile.terrain && !tile.naturalWonder && !v.units.some((u) => u.q === tile.q && u.r === tile.r)) {
            const td = TERRAINS[tile.terrain as TerrainId];
            const pillW = 38;
            const pillH = 13;
            ctx.save();
            ctx.fillStyle = 'rgba(11, 18, 22, 0.84)';
            ctx.strokeStyle = 'rgba(196, 162, 98, 0.35)';
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            ctx.roundRect(x - pillW / 2, y + 11.5, pillW, pillH, 6.5);
            ctx.fill();
            ctx.stroke();
            ctx.font = `700 8.5px ${MAP_FONT}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#7ad97e';
            ctx.fillText(String(td.food), x - 11.5, y + 18.2);
            ctx.fillStyle = '#e5a454';
            ctx.fillText(String(td.production), x, y + 18.2);
            ctx.fillStyle = '#f2d374';
            ctx.fillText(String(td.gold), x + 11.5, y + 18.2);
            ctx.restore();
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

        // 2. Tactical unit ground highlights (YELLOW under units that can move/act, crimson rim under war enemies)
        const actionableTileKeys = new Set<string>();
        const hostileTileKeys = new Set<string>();
        for (const u of v.units) {
          const k = tileKey(u.q, u.r);
          if (u.owner === v.mySeatId) {
            if (u.moves > 0 && !u.skipped && !u.fortified && !u.autoExplore) {
              actionableTileKeys.add(k);
            }
          } else if (seatMap.get(u.owner)?.relation === 'war') {
            hostileTileKeys.add(k);
          }
        }

        for (const k of hostileTileKeys) {
          if (actionableTileKeys.has(k)) continue;
          const nt = tileMap.get(k);
          if (!nt) continue;
          const np = axialToPixel(nt.q, nt.r);
          if (np.x < minWX || np.x > maxWX || np.y < minWY || np.y > maxWY) continue;
          const hexPts = hexCorners(np.x, np.y, HEX_SIZE - 2.2);
          drawHexPath(hexPts);
          ctx.fillStyle = 'rgba(216, 66, 58, 0.14)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(232, 88, 78, 0.62)';
          ctx.lineWidth = 1.9;
          ctx.stroke();
        }

        for (const k of actionableTileKeys) {
          const nt = tileMap.get(k);
          if (!nt) continue;
          const np = axialToPixel(nt.q, nt.r);
          if (np.x < minWX || np.x > maxWX || np.y < minWY || np.y > maxWY) continue;
          const isSelTile = Boolean(selUnit && tileKey(selUnit.q, selUnit.r) === k);
          const hexPts = hexCorners(np.x, np.y, HEX_SIZE - 2);
          ctx.save();
          drawHexPath(hexPts);
          ctx.fillStyle = isSelTile
            ? `rgba(245, 206, 64, ${0.14 + 0.04 * pulse})`
            : `rgba(240, 198, 56, ${0.09 + 0.03 * pulse})`;
          ctx.fill();
          // Crisp dark contrast outline + glowing warm yellow inner rim
          ctx.strokeStyle = 'rgba(10, 15, 19, 0.58)';
          ctx.lineWidth = isSelTile ? 4.2 : 3.4;
          ctx.stroke();
          ctx.strokeStyle = isSelTile
            ? `rgba(255, 224, 96, ${0.9 + 0.1 * pulse})`
            : `rgba(245, 206, 72, ${0.72 + 0.22 * pulse})`;
          ctx.lineWidth = isSelTile ? 2.6 : 2;
          ctx.stroke();
          ctx.restore();
        }

        // Reachable movement tiles for selected friendly unit
        if (reachableSet && selUnit && !atkMode) {
          for (const key of reachableSet) {
            const nt = tileMap.get(key);
            if (!nt) continue;
            const np = axialToPixel(nt.q, nt.r);
            drawHexPath(hexCorners(np.x, np.y, HEX_SIZE - 2.2));
            ctx.fillStyle = 'rgba(84, 178, 212, 0.15)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(120, 208, 238, 0.62)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }

        // Ranged firing radius + valid attack targets (both enemy units AND enemy cities)
        const unitAttackTargets = selUnit ? getUnitAttackTargets(v, selUnit, elapsedSinceViewMs) : [];
        if (selUnit && selUnit.owner === v.mySeatId && !selUnit.civilian && selUnit.moves >= 0.5 && selUnit.lastAttackTurn !== v.turn) {
          const maxRange = Math.max(1, selUnit.range);
          const liveCd = Math.max(0, selUnit.cooldownLeftMs - elapsedSinceViewMs);
          if (maxRange >= 2 && liveCd <= 0) {
            ctx.save();
            ctx.setLineDash([5, 4]);
            for (const tile of v.tiles) {
              if (tile.state === 'hidden') continue;
              const d = hexDist([selUnit.q, selUnit.r], [tile.q, tile.r]);
              if (d < 1 || d > maxRange) continue;
              const tp = axialToPixel(tile.q, tile.r);
              if (tp.x < minWX || tp.x > maxWX || tp.y < minWY || tp.y > maxWY) continue;
              const tPts = hexCorners(tp.x, tp.y, HEX_SIZE - 1.5);
              if (atkMode) {
                drawHexPath(tPts);
                ctx.fillStyle = 'rgba(214, 74, 66, 0.08)';
                ctx.fill();
              }
              // Draw only outer perimeter edges of ranged zone so map stays clean
              for (let dir = 0; dir < 6; dir++) {
                const [dq, dr] = HEX_DIRS[dir]!;
                if (hexDist([selUnit.q, selUnit.r], [tile.q + dq, tile.r + dr]) > maxRange) {
                  const edgeIdx = axialDirToEdge(dir);
                  const p1 = tPts[edgeIdx % 6]!;
                  const p2 = tPts[(edgeIdx + 1) % 6]!;
                  ctx.strokeStyle = atkMode ? 'rgba(242, 106, 98, 0.8)' : 'rgba(228, 96, 88, 0.45)';
                  ctx.lineWidth = atkMode ? 2.2 : 1.5;
                  ctx.beginPath();
                  ctx.moveTo(p1.x, p1.y);
                  ctx.lineTo(p2.x, p2.y);
                  ctx.stroke();
                }
              }
            }
            ctx.setLineDash([]);
            ctx.restore();
          }

          for (const tgt of unitAttackTargets) {
            const ep = axialToPixel(tgt.q, tgt.r);
            drawHexPath(hexCorners(ep.x, ep.y, HEX_SIZE - 2));
            ctx.fillStyle = `rgba(224, 74, 64, ${atkMode ? 0.24 + 0.12 * pulse : 0.15 + 0.09 * pulse})`;
            ctx.fill();
            ctx.strokeStyle = `rgba(248, 102, 92, ${0.78 + 0.22 * pulse})`;
            ctx.lineWidth = atkMode ? 3.1 : 2.6;
            ctx.stroke();

            if (atkMode && (!hTile || tgt.q !== hTile[0] || tgt.r !== hTile[1])) {
              const fc = previewCombatForecast(v, tileMap, selUnit, tgt.kind, tgt.id, elapsedSinceViewMs);
              if (fc && fc.canAttack) {
                const lethal = fc.defenderHpAfter <= 0;
                const tag = lethal
                  ? `Убьёт −${fc.attackerDamage}`
                  : fc.ranged
                    ? `−${fc.attackerDamage}`
                    : `−${fc.attackerDamage} / −${fc.defenderDamage}`;
                ctx.save();
                ctx.font = `700 9.5px ${MAP_FONT}`;
                const tw = Math.max(42, ctx.measureText(tag).width + 12);
                ctx.fillStyle = lethal ? 'rgba(26, 62, 36, 0.94)' : 'rgba(98, 22, 18, 0.94)';
                ctx.strokeStyle = lethal ? '#82d692' : '#f0948c';
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.roundRect(ep.x - tw / 2, ep.y - 34, tw, 15, 3);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = lethal ? '#d8f7dd' : '#fce2df';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(tag, ep.x, ep.y - 26.5);
                ctx.restore();
              }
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
          ctx.fillStyle = 'rgba(14, 21, 26, 0.94)';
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
        if (selCity && canShootNow(selCity, v, elapsedSinceViewMs) && (shotMode || cityEnemies.length > 0)) {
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
            ctx.fillStyle = 'rgba(104, 22, 18, 0.94)';
            ctx.strokeStyle = '#f0948c';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.roundRect(ep.x - 18, ep.y - 31, 36, 15, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#fce2df';
            ctx.font = `700 10px ${MAP_FONT}`;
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
              ctx.strokeStyle = '#e86058';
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

        // Anchor selection hex cleanly to the selected unit's real live coordinates if a unit is selected
        const effectiveSelTile: Coord | null = selUnit ? [selUnit.q, selUnit.r] : sTile;
        if (effectiveSelTile) {
          const sp = axialToPixel(effectiveSelTile[0], effectiveSelTile[1]);
          drawHexPath(hexCorners(sp.x, sp.y, HEX_SIZE - 1.5));
          ctx.strokeStyle = '#f2cf68';
          ctx.lineWidth = 2.8;
          ctx.stroke();
        }

        if (hTile) {
          const hp = axialToPixel(hTile[0], hTile[1]);
          drawHexPath(hexCorners(hp.x, hp.y, HEX_SIZE - 2));
          ctx.strokeStyle = shotMode || atkMode ? 'rgba(248, 108, 98, 0.9)' : 'rgba(235, 226, 204, 0.65)';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          if (selUnit && selUnit.owner === v.mySeatId && (hTile[0] !== selUnit.q || hTile[1] !== selUnit.r)) {
            const sp = axialToPixel(selUnit.q, selUnit.r);
            const dist = hexDist([selUnit.q, selUnit.r], hTile);
            const enemyAt = v.units.find((u) => !u.civilian && u.q === hTile[0] && u.r === hTile[1] && u.owner !== v.mySeatId);
            const enemyCityAt = tileMap.get(tileKey(hTile[0], hTile[1]))?.city;
            const targetIsEnemyCity = Boolean(enemyCityAt && enemyCityAt.owner !== v.mySeatId && tileMap.get(tileKey(...hTile))?.state === 'visible');
            const isEnemyHover = Boolean((enemyAt || targetIsEnemyCity) && !selUnit.civilian);
            const isAttackInRange = isEnemyHover && dist <= Math.max(1, selUnit.range);
            if (isAttackInRange) {
              const fc = targetIsEnemyCity
                ? previewCombatForecast(v, tileMap, selUnit, 'city', enemyCityAt!.id, elapsedSinceViewMs)
                : enemyAt ? previewCombatForecast(v, tileMap, selUnit, 'unit', enemyAt.id, elapsedSinceViewMs) : null;

              // Draw flanking ally arrows when melee attack gets flanking bonus
              if (fc && fc.flankingBonusPct > 0 && !fc.ranged) {
                ctx.save();
                ctx.strokeStyle = 'rgba(242, 206, 86, 0.72)';
                ctx.lineWidth = 1.8;
                ctx.setLineDash([4, 3]);
                for (const ally of v.units) {
                  if (ally.id === selUnit.id || ally.owner !== v.mySeatId || ally.civilian) continue;
                  if (hexDist([ally.q, ally.r], hTile) === 1) {
                    const ap = axialToPixel(ally.q, ally.r);
                    ctx.beginPath();
                    ctx.moveTo(ap.x, ap.y);
                    ctx.lineTo(hp.x, hp.y);
                    ctx.stroke();
                  }
                }
                ctx.setLineDash([]);
                ctx.restore();
              }

              // Directional dotted strike line
              ctx.save();
              ctx.fillStyle = fc?.canAttack ? '#e06259' : '#c4964e';
              for (let i = 1; i < 6; i++) {
                const t = i / 6;
                ctx.beginPath();
                ctx.arc(sp.x + (hp.x - sp.x) * t, sp.y + (hp.y - sp.y) * t, 3.4, 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.restore();

              if (fc) {
                const lethal = fc.canAttack && fc.defenderHpAfter <= 0;
                const selfDies = fc.canAttack && fc.attackerHpAfter <= 0;
                const tag = !fc.canAttack
                  ? (fc.reason ?? 'Нельзя')
                  : lethal
                    ? `${fc.targetKind === 'city' ? 'Захват' : 'Победа'} −${fc.attackerDamage}${fc.ranged ? '' : ` / −${fc.defenderDamage}`}`
                    : selfDies
                      ? `Опасно! −${fc.attackerDamage} / −${fc.defenderDamage}`
                      : fc.ranged
                        ? `−${fc.attackerDamage}`
                        : `−${fc.attackerDamage} / −${fc.defenderDamage}`;
                ctx.save();
                ctx.font = `700 10px ${MAP_FONT}`;
                const tw = Math.max(46, ctx.measureText(tag).width + 14);
                ctx.fillStyle = !fc.canAttack
                  ? 'rgba(22, 26, 30, 0.94)'
                  : lethal
                    ? 'rgba(24, 58, 34, 0.95)'
                    : 'rgba(18, 24, 28, 0.95)';
                ctx.strokeStyle = !fc.canAttack ? '#b8944e' : lethal ? '#7ad48c' : '#d66159';
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.roundRect(hp.x - tw / 2, hp.y - 36, tw, 17, 3);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = !fc.canAttack ? '#e2cb92' : lethal ? '#d2f7d8' : '#f7d4d0';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(tag, hp.x, hp.y - 27.5);
                ctx.restore();
              }
            } else if (selUnit.moves > 0 && !atkMode) {
              const path = previewUnitPath(v, tileMap, selUnit, hTile);
              if (path.length > 0) {
                ctx.save();
                ctx.strokeStyle = '#e8c96b';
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
                ctx.fillStyle = '#0f171c';
                ctx.strokeStyle = '#d4ba7c';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(lp.x, lp.y, 11, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#e4d097';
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

        // 3. Cities (pop-tiered citadel silhouettes, crenelated walls, Civ-style population pill & dual-color banners)
        const cityDetailsMap = new Map(v.cities.map((c) => [c.id, c]));
        for (const tile of v.tiles) {
          if (!tile.city) continue;
          const city = tile.city;
          const detail = cityDetailsMap.get(city.id);
          const { x, y } = axialToPixel(tile.q, tile.r);
          const seat = seatMap.get(city.owner);
          const nation = seat ? NATION_BY_ID[seat.nation as NationId] : undefined;
          const col = nation?.color ?? '#c4a262';
          const sec = nation?.secondaryColor ?? '#f5e6bf';
          const pop = city.population;

          // Ground contact shadow
          ctx.fillStyle = 'rgba(10, 16, 18, 0.42)';
          ctx.beginPath();
          ctx.ellipse(x, y + 7, 20, 6.5, 0, 0, Math.PI * 2);
          ctx.fill();

          // Crenelated hexagonal stone walls when fortified
          if (city.hasWalls) {
            ctx.save();
            const wallPts = hexCorners(x, y - 2, 23.5);
            drawHexPath(wallPts);
            ctx.strokeStyle = '#1b2226';
            ctx.lineWidth = 4.6;
            ctx.stroke();
            ctx.strokeStyle = '#dad1bc';
            ctx.lineWidth = 2.6;
            ctx.stroke();
            // Corner stone bastions
            for (const wp of wallPts) {
              ctx.fillStyle = '#e8dfc9';
              ctx.strokeStyle = '#1b2226';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.arc(wp.x, wp.y, 2.7, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
            ctx.restore();
          }

          // Tiered architectural citadel silhouette scaling with population
          ctx.save();
          if (pop >= 4) {
            // Flanking stone towers
            ctx.fillStyle = '#dcd4be';
            ctx.strokeStyle = '#182124';
            ctx.lineWidth = 1.2;
            ctx.fillRect(x - 19, y - 10, 7, 15);
            ctx.strokeRect(x - 19, y - 10, 7, 15);
            ctx.fillRect(x + 12, y - 10, 7, 15);
            ctx.strokeRect(x + 12, y - 10, 7, 15);
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.moveTo(x - 20.5, y - 10);
            ctx.lineTo(x - 15.5, y - 16.5);
            ctx.lineTo(x - 10.5, y - 10);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(x + 10.5, y - 10);
            ctx.lineTo(x + 15.5, y - 16.5);
            ctx.lineTo(x + 20.5, y - 10);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
          // Main stone keep body
          ctx.fillStyle = '#f1ead7';
          ctx.strokeStyle = '#162024';
          ctx.lineWidth = 1.4;
          ctx.fillRect(x - 13, y - 10, 26, 16);
          ctx.strokeRect(x - 13, y - 10, 26, 16);
          // Arch doorway & lit windows
          ctx.fillStyle = '#242e33';
          ctx.beginPath();
          ctx.arc(x, y + 6, 3.6, Math.PI, 0);
          ctx.fill();
          ctx.fillStyle = '#e5bd6e';
          ctx.fillRect(x - 9, y - 5, 3, 4);
          ctx.fillRect(x + 6, y - 5, 3, 4);
          // Roof / grand dome in nation color with secondary trim
          ctx.fillStyle = col;
          ctx.strokeStyle = '#162024';
          ctx.lineWidth = 1.4;
          if (pop >= 8) {
            ctx.beginPath();
            ctx.arc(x, y - 10, 12.5, Math.PI, 0);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = sec;
            ctx.beginPath();
            ctx.arc(x, y - 23, 2.4, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.moveTo(x - 15.5, y - 10);
            ctx.lineTo(x, y - 21.5);
            ctx.lineTo(x + 15.5, y - 10);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.strokeStyle = sec;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(x - 12.5, y - 10.6);
            ctx.lineTo(x + 12.5, y - 10.6);
            ctx.stroke();
          }
          ctx.restore();

          // Red pulsing vector crosshair when own city can shoot an enemy in range!
          if (city.owner === v.mySeatId && v.combatForecasts.some(f => f.attackerId === city.id &&
            (f.canAttack || (f.blockedBy === 'cooldown' && f.cooldownLeftMs <= elapsedSinceViewMs)))) {
            ctx.save();
            ctx.fillStyle = `rgba(182, 52, 46, ${0.88 + 0.12 * pulse})`;
            ctx.strokeStyle = '#f5d4d0';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(x + 20, y - 21, 9 + pulse * 1.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            drawCrosshairVector(ctx, x + 20, y - 21, 5.5, '#fff5f2');
            ctx.restore();
          }

          const growthTag = '';
          const isCap = Boolean(city.originalCapitalOf);
          const nameLabel = `${city.name}${growthTag}`;
          ctx.font = `700 11px ${MAP_FONT}`;
          const subText = city.buildingName
            ? `${city.buildingName} · ${city.buildingTurnsLeft ?? '?'} х.`
            : '';
          const nameW = ctx.measureText(nameLabel).width;
          const subW = subText ? ctx.measureText(subText).width : 0;
          const bannerW = Math.max(82, nameW + 46 + (isCap ? 10 : 0), subW + 22);
          const bannerH = subText ? 36 : 22;
          const bx = x - bannerW / 2;
          const by = y + 9;

          if (city.hp < city.maxHp || cityHpTrailsRef.current.has(city.id)) {
            const pct = Math.max(0, city.hp / Math.max(1, city.maxHp));
            ctx.fillStyle = '#1b1111';
            ctx.fillRect(bx + 2, by - 4.5, bannerW - 4, 3.6);
            const cTrail = cityHpTrailsRef.current.get(city.id);
            if (cTrail) {
              const tp = (now - cTrail.startTime) / cTrail.duration;
              if (tp >= 1) {
                cityHpTrailsRef.current.delete(city.id);
              } else {
                const trailPct = pct + (cTrail.fromPct - pct) * (1 - tp);
                ctx.fillStyle = 'rgba(240, 128, 120, 0.82)';
                ctx.fillRect(bx + 2, by - 4.5, (bannerW - 4) * Math.max(pct, trailPct), 3.6);
              }
            }
            ctx.fillStyle = pct > 0.5 ? '#5fa86b' : '#cf5c54';
            ctx.fillRect(bx + 2, by - 4.5, (bannerW - 4) * pct, 3.6);
          }

          // Banner background with nation color accent bar
          ctx.save();
          ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
          ctx.shadowBlur = 6;
          ctx.fillStyle = 'rgba(13, 20, 24, 0.95)';
          ctx.strokeStyle = city.id === sCityId ? '#e8c96b' : col;
          ctx.lineWidth = city.id === sCityId ? 2.4 : 1.7;
          ctx.beginPath();
          ctx.roundRect(bx, by, bannerW, bannerH, 4);
          ctx.fill();
          ctx.stroke();
          ctx.restore();

          // Civ-style population badge on the left
          const popCx = bx + 11;
          const popCy = by + 11;
          ctx.fillStyle = col;
          ctx.strokeStyle = sec;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(popCx, popCy, 8.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = contrastOnColor(col);
          ctx.font = `800 9.5px ${MAP_FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(pop), popCx, popCy + 0.5);

          const textCenterX = bx + 22 + (bannerW - 24) / 2;
          if (isCap) {
            drawVectorStar(ctx, textCenterX - nameW / 2 - 7, by + 10.5, 4.6, 2.1, '#e8c96b');
          }

          ctx.fillStyle = '#e4dcc8';
          ctx.font = `700 11px ${MAP_FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(nameLabel, textCenterX + (isCap ? 5 : 0), by + 10.5);

          // Growth progress bar
          if (detail && detail.foodNeeded > 0) {
            const gp = Math.max(0, Math.min(1, detail.foodStored / detail.foodNeeded));
            ctx.fillStyle = '#090e10';
            ctx.fillRect(bx + 22, by + 18, bannerW - 28, 2.6);
            ctx.fillStyle = '#6fd480';
            ctx.fillRect(bx + 22, by + 18, (bannerW - 28) * gp, 2.6);
          }

          if (subText) {
            ctx.font = `600 9.5px ${MAP_FONT}`;
            ctx.fillStyle = detail?.autoBuilding && !detail.queue.length ? '#d3d3bd' : '#f0d398';
            ctx.fillText(subText, x, by + 27.5);

            if (detail?.queue[0]) {
              const bp = Math.max(0, Math.min(1, detail.queue[0].invested / Math.max(1, detail.queue[0].cost)));
              ctx.fillStyle = '#090e10';
              ctx.fillRect(bx + 6, by + 32, bannerW - 12, 2.4);
              ctx.fillStyle = '#c7943e';
              ctx.fillRect(bx + 6, by + 32, (bannerW - 12) * bp, 2.4);
            }
          }
        }

        // 3.5 Dying unit fade-out ghosts so kills feel crisp and legible
        deadGhostsRef.current = deadGhostsRef.current.filter((dg) => {
          const p = (now - dg.startTime) / dg.duration;
          if (p >= 1) return false;
          ctx.save();
          ctx.globalAlpha = Math.max(0, (1 - p) * 0.85);
          const scale = 1 - p * 0.35;
          ctx.translate(dg.x, dg.y);
          ctx.scale(scale, scale);
          ctx.fillStyle = dg.col;
          ctx.beginPath();
          ctx.arc(0, 0, 13.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#e05c55';
          ctx.lineWidth = 2.4;
          ctx.stroke();
          drawUnitVectorGlyph(ctx, dg.type, 0, 0, contrastOnColor(dg.col));
          ctx.restore();
          return true;
        });

        // 4. Units (ground shadows, dual-color beveled medallions, melee lunges, HP drain trails & cooldown arcs)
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
            const sec = nation?.secondaryColor ?? '#e4dcc8';
            const glyphCol = contrastOnColor(col);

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

            // Smooth melee strike lunge offset (no camera shake!)
            let lungeX = 0;
            let lungeY = 0;
            const lg = lungesRef.current.get(u.id);
            if (lg) {
              const p = (now - lg.startTime) / lg.duration;
              if (p >= 1) {
                lungesRef.current.delete(u.id);
              } else {
                const k = Math.sin(p * Math.PI);
                lungeX = lg.dx * k;
                lungeY = lg.dy * k;
              }
            }

            const hasCity = Boolean(tileMap.get(tileKey(u.q, u.r))?.city);
            const ox = list.length > 1 ? (idx === 0 ? -21 : 21) : hasCity ? -23 : 0;
            const oy = hasCity ? -23 : -3;
            const ux = base.x + ox + lungeX;
            const uy = base.y + oy + lungeY;

            const isOwn = u.owner === v.mySeatId;
            const isEnemyAtWar = !isOwn && seat?.relation === 'war';
            const isSelected = u.id === sUnitId;
            const canAct = isOwn && u.moves > 0 && !u.skipped && !u.fortified && !u.autoExplore;
            const isDone = isOwn && !isSelected && !canAct && !u.fortified && !u.autoExplore;
            const liveCdMs = isOwn ? Math.max(0, u.cooldownLeftMs - elapsedSinceViewMs) : 0;

            ctx.save();
            if (isDone) ctx.globalAlpha = 0.62;

            // Ground drop shadow for instant figure-ground pop
            ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
            ctx.beginPath();
            ctx.ellipse(ux, uy + 11.5, 11.5, 4, 0, 0, Math.PI * 2);
            ctx.fill();

            if (isSelected) {
              ctx.strokeStyle = '#f5d469';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.arc(ux, uy, 17.5 + pulse * 1.4, 0, Math.PI * 2);
              ctx.stroke();
            } else if (canAct) {
              ctx.strokeStyle = `rgba(245, 208, 72, ${0.58 + 0.34 * pulse})`;
              ctx.lineWidth = 2.2;
              ctx.beginPath();
              ctx.arc(ux, uy, 16 + pulse * 1.6, 0, Math.PI * 2);
              ctx.stroke();
            } else if (isEnemyAtWar) {
              ctx.strokeStyle = 'rgba(232, 88, 78, 0.85)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(ux, uy, 15.8, 0, Math.PI * 2);
              ctx.stroke();
            }

            // Live 5s simultaneous-combat cooldown countdown arc
            if (liveCdMs > 0) {
              const cdFrac = Math.min(1, liveCdMs / ATTACK_COOLDOWN_MS);
              ctx.strokeStyle = '#e5a44c';
              ctx.lineWidth = 2.4;
              ctx.beginPath();
              ctx.arc(ux, uy, 18.8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cdFrac);
              ctx.stroke();
            }

            // Dual-tone beveled medallion gradient
            const mg = ctx.createRadialGradient(ux - 4, uy - 5, 2, ux, uy, 15);
            mg.addColorStop(0, shadeHex(col, 0.2));
            mg.addColorStop(0.72, col);
            mg.addColorStop(1, shadeHex(col, -0.26));
            ctx.fillStyle = mg;

            if (u.civilian) {
              ctx.strokeStyle = '#0e161a';
              ctx.lineWidth = 3.2;
              ctx.beginPath();
              ctx.roundRect(ux - 11.5, uy - 11.5, 23, 23, 4);
              ctx.fill();
              ctx.stroke();
              ctx.strokeStyle = sec;
              ctx.lineWidth = 1.6;
              ctx.stroke();
            } else if (u.fortified) {
              ctx.beginPath();
              ctx.moveTo(ux - 11.5, uy - 11.5);
              ctx.lineTo(ux + 11.5, uy - 11.5);
              ctx.lineTo(ux + 11.5, uy + 1.5);
              ctx.lineTo(ux, uy + 13.5);
              ctx.lineTo(ux - 11.5, uy + 1.5);
              ctx.closePath();
              ctx.fill();
              ctx.strokeStyle = '#0e161a';
              ctx.lineWidth = 3;
              ctx.stroke();
              ctx.strokeStyle = '#e8c96b';
              ctx.lineWidth = 1.6;
              ctx.stroke();
            } else {
              ctx.beginPath();
              ctx.arc(ux, uy, 13.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#0e161a';
              ctx.lineWidth = 3.2;
              ctx.stroke();
              ctx.strokeStyle = isDone ? rgbaFromHex(sec, 0.45) : sec;
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }

            // Soft dark backing shadow + auto-contrasted crisp vector unit silhouette
            drawUnitVectorGlyph(ctx, u.type, ux + 0.8, uy + 1, 'rgba(0, 0, 0, 0.42)');
            drawUnitVectorGlyph(ctx, u.type, ux, uy, glyphCol);

            // Unit HP bar with dark border & damage-drain ghost trail
            const hpPct = Math.max(0, u.hp / 100);
            ctx.fillStyle = '#090e12';
            ctx.fillRect(ux - 14.5, uy + 14.5, 29, 5);
            const uTrail = hpTrailsRef.current.get(u.id);
            if (uTrail) {
              const tp = (now - uTrail.startTime) / uTrail.duration;
              if (tp >= 1) {
                hpTrailsRef.current.delete(u.id);
              } else {
                const trailPct = hpPct + (uTrail.fromPct - hpPct) * (1 - tp);
                ctx.fillStyle = 'rgba(244, 132, 124, 0.85)';
                ctx.fillRect(ux - 13.5, uy + 15.5, 27 * Math.max(hpPct, trailPct), 3);
              }
            }
            ctx.fillStyle = hpPct > 0.55 ? '#68c97a' : hpPct > 0.3 ? '#e0a648' : '#de5b54';
            ctx.fillRect(ux - 13.5, uy + 15.5, 27 * hpPct, 3);

            // Yellow ready dot on bottom-left corner when unit can still act
            if (canAct) {
              ctx.fillStyle = '#f5d04c';
              ctx.strokeStyle = '#0e161a';
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.arc(ux - 11.5, uy + 9.5, 4.1, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            // Fortify defense bonus mini-badge
            if (u.fortified && u.promotionsReady === 0) {
              ctx.fillStyle = '#0e161a';
              ctx.strokeStyle = '#d4ba7c';
              ctx.lineWidth = 0.8;
              ctx.beginPath();
              ctx.roundRect(ux + 2, uy - 16, 18, 10.5, 2);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = '#e8c96b';
              ctx.font = `700 7.5px ${MAP_FONT}`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(u.fortifiedTurns >= 2 ? '+40' : '+20', ux + 11, uy - 10.5);
            }

            // Promotion ready golden vector chevron badge
            if (u.promotionsReady > 0) {
              ctx.fillStyle = '#e8c96b';
              ctx.strokeStyle = '#0e161a';
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.arc(ux + 11.5, uy - 11.5, 6.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
              ctx.strokeStyle = '#0e161a';
              ctx.lineWidth = 1.7;
              ctx.beginPath();
              ctx.moveTo(ux + 8.5, uy - 10);
              ctx.lineTo(ux + 11.5, uy - 13.5);
              ctx.lineTo(ux + 14.5, uy - 10);
              ctx.stroke();
            } else if (u.autoExplore) {
              ctx.fillStyle = '#5eb6d6';
              ctx.strokeStyle = '#0e161a';
              ctx.lineWidth = 1.3;
              ctx.beginPath();
              ctx.arc(ux + 11.5, uy - 11.5, 5, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }

            ctx.restore();
          });
        }

        // 5. Focus ripple (clicking notification or cycling units)
        if (pulseRef.current) {
          const dt = now - pulseRef.current.startTime;
          if (dt < 480) {
            const k = dt / 480;
            ctx.save();
            ctx.strokeStyle = pulseRef.current.color;
            ctx.globalAlpha = (1 - k) * .55;
            ctx.lineWidth = 2 - k;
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
          ctx.fillStyle = '#f5e8c2';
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
          ctx.strokeStyle = '#0a1014';
          ctx.lineWidth = 3.5;
          ctx.strokeText(po.text, po.x, po.y - rise);
          ctx.fillStyle = po.color;
          ctx.fillText(po.text, po.x, po.y - rise);
          ctx.restore();
          return true;
        });

        ctx.restore();

        // Update canvas cursor for targeting clarity
        if (shotMode || atkMode) canvas.style.cursor = 'crosshair';
        else if (dragRef.current.active && dragRef.current.moved) canvas.style.cursor = 'grabbing';
        else if (
          hTile &&
          selUnit &&
          selUnit.owner === v.mySeatId &&
          !selUnit.civilian &&
          (v.units.some((u) => u.q === hTile[0] && u.r === hTile[1] && u.owner !== v.mySeatId && seatMap.get(u.owner)?.relation === 'war') ||
            Boolean(tileMap.get(tileKey(hTile[0], hTile[1]))?.city && tileMap.get(tileKey(hTile[0], hTile[1]))?.city?.owner !== v.mySeatId && seatMap.get(tileMap.get(tileKey(hTile[0], hTile[1]))!.city!.owner)?.relation === 'war'))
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
      canvas.removeEventListener('pointerleave', clearHover);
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
