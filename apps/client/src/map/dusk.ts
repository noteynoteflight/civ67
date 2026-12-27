import type { TerrainId } from '@veka/content';

type Brush = CanvasRenderingContext2D;
type Point = { x: number; y: number };

export const terrainColors: Record<TerrainId, string> = {
  grassland: '#77995c', plains: '#b2935a', forest: '#376d57', hills: '#9a795c',
  mountain: '#797579', desert: '#d4ad6d', ocean: '#16435e', coast: '#276c84',
};

// The same silhouettes are stamped across many visible tiles per frame.
const pine = new Path2D('M0-30L-7-17H-4L-10-5Q0 0 10-5L4-17H7Z');
const light = new Path2D('M0-30L-7-17H-4L-10-5L0-8Z');
const shade = new Path2D('M0-30V-8L10-5L4-17H7Z');
const tuft = new Path2D('M-3-1L0 2L3-3M0 2V-1');
const ridge = new Path2D('M-21 7L-7-10L4 7Z M-8 10L7-6L22 10Z');
const slope = new Path2D('M-21 7L-7-10L-10-3L-4 7Z M-8 10L7-6L4-1L6 10Z');
const wave = new Path2D('M-10-2Q-7-4-4-2T2-2T8-2M-4 3Q-1 1 2 3T10 3');
const trees = [[-17,1,.83],[-1,-6,1.05],[16,6,.87],[-9,17,.94],[9,21,.72]] as const;
const grass = [[-13,-5],[6,-11],[-2,8],[13,11]] as const;

export function drawLand(ctx: Brush, kind: 'forest'|'grassland'|'plains'|'hills', x: number, y: number, a: number, b: number) {
  ctx.save();
  ctx.translate(x + (a - .5) * 7, y + (b - .5) * 7);
  if (kind === 'forest') {
    ctx.scale(.64, .64);
    for (const [dx, dy, size] of trees) {
      ctx.save();
      ctx.translate(dx, dy);
      ctx.scale(size, size);
      ctx.fillStyle = '#10262e55';
      ctx.beginPath();
      ctx.ellipse(0, 1, 8, 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#47332c';
      ctx.fillRect(-1.5, -8, 3, 10);
      ctx.fillStyle = '#1b5a4e';
      ctx.fill(pine);
      ctx.fillStyle = '#71b594';
      ctx.fill(light);
      ctx.fillStyle = '#318373';
      ctx.fill(shade);
      ctx.restore();
    }
  } else if (kind === 'hills') {
    ctx.fillStyle = '#76523f';
    ctx.fill(ridge);
    ctx.fillStyle = '#ffe3af';
    ctx.fill(slope);
  } else {
    ctx.strokeStyle = kind === 'plains' ? '#77533270' : '#294a37a0';
    ctx.lineWidth = 1.2;
    for (const [dx,dy] of grass) {
      ctx.translate(dx,dy);
      ctx.stroke(tuft);
      ctx.translate(-dx,-dy);
    }
  }
  ctx.restore();
}

export function drawWaves(ctx: Brush, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#92cdd69c';
  ctx.lineWidth = .9;
  ctx.stroke(wave);
  ctx.restore();
}

const flag = new Path2D('M-11-25L0-22L-11-18Z');
const roof = new Path2D('M-8-8L-2-15H8L13-8Z');
const gable = new Path2D('M-8-8L-2-15L3-8Z');
const houses = [[-18,5,.74],[-9,2,1],[1,8,.78]] as const;

export function drawSettlement(ctx: Brush, x: number, y: number, color: string) {
  ctx.save();
  ctx.translate(x,y);
  ctx.fillStyle = '#433d37';
  ctx.fillRect(-12,-25,1.5,15);
  ctx.fillStyle = color;
  ctx.fill(flag);
  for (const [dx,dy,size] of houses) {
    ctx.save();
    ctx.translate(dx,dy);
    ctx.scale(size,size);
    ctx.fillStyle = '#ffe9c0';
    ctx.fillRect(-7,-8,19,9);
    ctx.fillStyle = '#d0af8b';
    ctx.fillRect(3,-8,9,9);
    ctx.fillStyle = '#b34c38';
    ctx.fill(roof);
    ctx.fillStyle = '#ff8362';
    ctx.fill(gable);
    ctx.fillStyle = '#584739';
    ctx.beginPath();
    ctx.roundRect(-4,-5,4,6,2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

export function markTarget(ctx: Brush, {x,y}: Point, from?: Point) {
  ctx.save();
  ctx.translate(x,y);
  ctx.beginPath();
  for (const dx of [-1,1]) {
    for (const dy of [-1,1]) {
      ctx.moveTo(14*dx,16*dy);
      ctx.lineTo(21*dx,16*dy);
      ctx.lineTo(21*dx,9*dy);
    }
  }
  ctx.strokeStyle = '#fff9e6';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  if (from) {
    const length = Math.hypot(x-from.x,y-from.y) - 19;
    ctx.rotate(Math.atan2(y-from.y,x-from.x));
    if (length > 24) {
      ctx.beginPath();
      ctx.moveTo(-length,-1.5);
      ctx.lineTo(-25,-1.5);
      ctx.lineTo(-25,-4);
      ctx.lineTo(-18,0);
      ctx.lineTo(-25,4);
      ctx.lineTo(-25,1.5);
      ctx.lineTo(-length,1.5);
      ctx.closePath();
      ctx.lineWidth = .9;
      ctx.strokeStyle = '#593f2a';
      ctx.stroke();
      ctx.fillStyle = '#fff2b2';
      ctx.fill();
    }
  }
  ctx.restore();
}
