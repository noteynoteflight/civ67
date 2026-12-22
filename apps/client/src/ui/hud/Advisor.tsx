import { useState } from 'react';
import type { PlayerView } from '@veka/protocol';
import { Icon } from '../Icons';

const KEY = 'veka_advisor_hidden';

export interface AdvisorActions {
  course: () => void;
  tech: () => void;
  city: () => void;
  scout: () => void;
  settle: () => void;
  improve: () => void;
}

/** Первые шаги новой партии. Исчезает, когда всё сделано или игрок закрыл. */
export function Advisor({ view, routesActive, actions }: { view: PlayerView; routesActive: boolean; actions: AdvisorActions }) {
  const [hidden, setHidden] = useState(() => localStorage.getItem(KEY) === '1');
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 820);
  if (hidden || view.turn > 40 || !view.self.alive) return null;
  const mine = view.units.filter((u) => u.owner === view.mySeatId);
  const explored = view.tiles.filter((t) => t.state !== 'hidden').length;
  const settlers = mine.some((u) => u.type === 'settler') || view.cities.some((c) => c.queue.some((q) => q.refId === 'settler'));
  const steps: { done: boolean; label: string; why: string; run: () => void }[] = [
    { done: Boolean(view.self.course), label: 'Выбрать курс державы', why: 'Бесплатный бонус на всю партию', run: actions.course },
    { done: Boolean(view.self.currentTech) || view.self.techs.length > 1, label: 'Начать исследование', why: 'Открывает постройки и отряды', run: actions.tech },
    { done: view.cities.some((c) => c.queue.length > 0 || c.buildings.length > 1), label: 'Дать городу работу', why: 'Например, воина или монумент', run: actions.city },
    { done: explored > 90 || mine.some((u) => u.autoExplore) || routesActive, label: 'Отправить разведку', why: 'Руины дают награды', run: actions.scout },
    { done: view.tiles.some((t) => t.ownerSeat === view.mySeatId && t.improvement), label: 'Улучшить клетку у города', why: 'Клетка сразу даёт больше', run: actions.improve },
    { done: view.cities.length >= 2, label: settlers ? 'Основать второй город' : 'Построить поселенцев', why: 'Ищите место с ресурсами', run: actions.settle },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (left === 0) return null;
  return (
    <section className="panel advisor" aria-label="Первые шаги">
      <header>
        <button className="advisor-toggle" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed}>
          <b>Первые шаги</b><span>{steps.length - left}/{steps.length}</span>
        </button>
        <button className="panel-close" title="Больше не показывать" aria-label="Больше не показывать" onClick={() => { localStorage.setItem(KEY, '1'); setHidden(true); }}><Icon name="close" size={16} strokeWidth={2.6} /></button>
      </header>
      {!collapsed && steps.map((s) => (
        <button key={s.label} className={`advisor-step ${s.done ? 'done' : ''}`} disabled={s.done} onClick={s.run}>
          <span className="tick">{s.done ? '✓' : ''}</span>
          <span><b>{s.label}</b>{!s.done && <small>{s.why}</small>}</span>
          {!s.done && <Icon name="chevronRight" size={16} strokeWidth={2.4} />}
        </button>
      ))}
    </section>
  );
}
