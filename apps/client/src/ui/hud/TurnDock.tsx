import { useEffect, useState } from 'react';
import { formatGameYear } from '@veka/content';
import type { PlayerView } from '@veka/protocol';
import { MAX_ZOOM, MIN_ZOOM, type CameraState, type MapLayers } from '../../map/HexMapCanvas';
import { Minimap } from '../../map/Minimap';
import { GameIcon } from '../GameIcon';
import { Icon } from '../Icons';

export interface PrimaryAction {
  id: string;
  label: string;
  hint?: string;
  icon: string;
  tone: 'todo' | 'end' | 'wait' | 'pause';
  run: () => void;
}

/** Кружок над главной кнопкой: одно дело, к которому можно перейти сразу. */
export interface Todo {
  key: string;
  icon: string;
  label: string;
  active: boolean;
  run: () => void;
}
const MAX_DOTS = 6;

/** Отдельный компонент, чтобы ежесекундный отсчёт не перерисовывал весь интерфейс. */
function Timer({ view }: { view: PlayerView }) {
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(Date.now() - view.serverTimeMs), [view.serverTimeMs]);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  if (view.paused) return <span className="dock-timer">Пауза</span>;
  const left = Math.max(0, Math.ceil((view.deadlineMs - (Date.now() - offset)) / 1000));
  return (
    <span className={`dock-timer ${left <= 15 ? 'warn' : ''}`} title="Когда время выйдет, ход закроется сам">
      <GameIcon name="skip" size={14} /> {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </span>
  );
}

export function TurnDock({ view, camera, viewport, layers, action, todos, canEndEarly, onCamera, onLayers, onEndTurn }: {
  view: PlayerView;
  camera: CameraState;
  viewport: { w: number; h: number };
  layers: MapLayers;
  action: PrimaryAction;
  todos: Todo[];
  canEndEarly: boolean;
  onCamera: (fn: (c: CameraState) => CameraState) => void;
  onLayers: (fn: (l: MapLayers) => MapLayers) => void;
  onEndTurn: () => void;
}) {
  const alive = view.seats.filter((s) => s.alive);
  const ready = alive.filter((s) => s.ready).length;
  const layerButtons: [keyof MapLayers, string, string][] = [
    ['yields', 'food', 'Доходы клеток (Y)'],
    ['resources', 'gems', 'Ресурсы'],
    ['borders', 'found', 'Границы держав'],
    ['grid', 'worldmap', 'Чёткая сетка'],
  ];
  return (
    <div className="dock">
      <div className="panel dock-map">
        <Minimap view={view} camera={camera} viewportW={viewport.w} viewportH={viewport.h} onJump={(x, y) => onCamera((c) => ({ ...c, x, y }))} />
        <div className="dock-tools">
          <button title="Приблизить" aria-label="Приблизить" onClick={() => onCamera((c) => ({ ...c, zoom: Math.min(MAX_ZOOM, c.zoom * 1.25) }))}><Icon name="plus" size={16} strokeWidth={2.6} /></button>
          <button title="Отдалить" aria-label="Отдалить" onClick={() => onCamera((c) => ({ ...c, zoom: Math.max(MIN_ZOOM, c.zoom / 1.25) }))}><Icon name="minus" size={16} strokeWidth={2.6} /></button>
          {layerButtons.map(([key, icon, title]) => (
            <button key={key} title={title} aria-label={title} aria-pressed={layers[key]} className={layers[key] ? 'on' : ''} onClick={() => onLayers((l) => ({ ...l, [key]: !l[key] }))}>
              <GameIcon name={icon} size={17} />
            </button>
          ))}
        </div>
      </div>
      {todos.length > 1 && (
        <div className="dock-todos">
          {todos.slice(0, MAX_DOTS).map((t) => (
            <button key={t.key} className={t.active ? 'on' : ''} title={t.label} aria-label={t.label} onClick={t.run}><GameIcon name={t.icon} size={22} /></button>
          ))}
          {todos.length > MAX_DOTS && <span>+{todos.length - MAX_DOTS}</span>}
        </div>
      )}
      <div className="dock-main">
        <button className={`primary-action ${action.tone}`} onClick={action.run} data-action={action.id} title="Enter">
          <span className="primary-text">
            <b>{action.label}</b>
            {action.hint && <small>{action.hint}</small>}
          </span>
          <span className="primary-icon">{action.tone === 'todo' || action.tone === 'end' ? <Icon name="arrowRight" size={26} strokeWidth={2.6} /> : <GameIcon name={action.icon} size={26} />}</span>
        </button>
        <div className="panel dock-turn">
          <span title={formatGameYear(view.turn, view.maxTurns)}><b>Ход {view.turn}</b> из {view.maxTurns}</span>
          <span className="dock-ready" title={`Готовы: ${alive.filter((s) => s.ready).map((s) => s.displayName).join(', ') || 'никто'}`}><GameIcon name="population" size={14} /> {ready}/{alive.length}</span>
          <Timer view={view} />
          {canEndEarly && (
            <button className="end-early" title="Завершить ход сразу (Shift+Enter)" onClick={onEndTurn}>
              Завершить <Icon name="skip" size={13} strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
