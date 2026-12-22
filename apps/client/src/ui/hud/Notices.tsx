import { useState } from 'react';
import { formatGameYear } from '@veka/content';
import type { Coord, FeedEntryView, PlayerView } from '@veka/protocol';
import { Icon } from '../Icons';
import { GameIcon } from '../GameIcon';

export interface Notice {
  id: string;
  text: string;
  icon: string;
  tone: string;
  turn: number;
  coord?: Coord;
}

export function feedLook(kind: string, text: string): { tone: string; icon: string } {
  const low = text.toLowerCase();
  if (low.includes('чудо природы')) return { tone: 'gold', icon: 'mountain' };
  if (low.includes('руин')) return { tone: 'gold', icon: 'ruins' };
  if (low.includes('золотой век')) return { tone: 'gold', icon: 'goldenAge' };
  if (low.includes('технолог') || low.includes('эпоха')) return { tone: 'science', icon: 'science' };
  if (low.includes('черт') || low.includes('курс')) return { tone: 'culture', icon: 'culture' };
  if (kind === 'combat') return { tone: 'war', icon: 'war' };
  if (kind === 'city') return { tone: 'city', icon: 'city' };
  if (kind === 'wonder' || kind === 'great_person') return { tone: 'gold', icon: 'wonder' };
  if (kind === 'victory') return { tone: 'gold', icon: 'trophy' };
  if (kind === 'diplomacy') return { tone: 'science', icon: low.includes('войн') ? 'war' : 'deal' };
  return { tone: '', icon: 'scroll' };
}

/** Рост и границы видны прямо на карте, поэтому в уведомления не попадают и остаются только в летописи. */
export function isImportant(ev: FeedEntryView): boolean {
  const low = ev.text.toLowerCase();
  if (low.includes('вырос') || low.includes('границ')) return false;
  if (ev.kind !== 'system') return true;
  return low.includes('технология изучена') || low.includes('золотой век') || low.includes('черта');
}

export function NoticeStack({ notices, onOpen, onDismiss, onClear }: {
  notices: Notice[];
  onOpen: (n: Notice) => void;
  onDismiss: (id: string) => void;
  onClear: () => void;
}) {
  if (!notices.length) return null;
  const shown = notices.slice(0, 4);
  return (
    <div className="notices" role="log" aria-label="Уведомления">
      {shown.map((n) => (
        <div key={n.id} className={`panel notice ${n.tone}`}>
          <button className="notice-main" onClick={() => onOpen(n)} title={n.coord ? 'Показать на карте' : 'Открыть летопись'}>
            <GameIcon name={n.icon} size={22} />
            <span>{n.text}</span>
          </button>
          <button className="notice-close" onClick={() => onDismiss(n.id)} aria-label="Скрыть"><Icon name="close" size={16} strokeWidth={2.6} /></button>
        </div>
      ))}
      {notices.length > 1 && <button className="link-btn notices-clear" onClick={onClear}>Скрыть все{notices.length > 4 ? ` (${notices.length})` : ''}</button>}
    </div>
  );
}

const FILTERS = [['all', 'Всё'], ['combat', 'Бои'], ['city', 'Города'], ['progress', 'Развитие'], ['diplomacy', 'Дипломатия']] as const;

export function Journal({ view, onJump, onClose }: { view: PlayerView; onJump: (c: Coord) => void; onClose: () => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const list = view.feed.slice().reverse().filter((ev) => filter === 'all' || ev.kind === filter || (filter === 'progress' && !['combat', 'city', 'diplomacy'].includes(ev.kind)));
  const turns = [...new Set(list.map((e) => e.turn))].sort((a, b) => b - a);
  return (
    <aside className="panel journal" aria-label="Летопись">
      <header><h3>Летопись</h3><button className="panel-close" onClick={onClose} aria-label="Закрыть летопись"><Icon name="close" size={16} strokeWidth={2.6} /></button></header>
      <div className="seg" role="tablist">
        {FILTERS.map(([id, label]) => <button key={id} role="tab" aria-selected={filter === id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>{label}</button>)}
      </div>
      <div className="journal-list">
        {turns.length === 0 && <p className="muted">Событий пока нет.</p>}
        {turns.map((t) => (
          <section key={t}>
            <h4>Ход {t}<small>{formatGameYear(t, view.maxTurns)}</small></h4>
            {list.filter((e) => e.turn === t).map((ev) => {
              const look = feedLook(ev.kind, ev.text);
              return (
                <button key={ev.id} className={`journal-item ${look.tone}`} disabled={!ev.coord} onClick={() => ev.coord && onJump(ev.coord)}>
                  <GameIcon name={look.icon} size={18} />
                  <span>{ev.text}</span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </aside>
  );
}
