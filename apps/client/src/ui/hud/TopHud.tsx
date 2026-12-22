import { useState } from 'react';
import { NATION_BY_ID, RESOURCES, TECH_BY_ID, type NationId, type ResourceId, type TechId } from '@veka/content';
import type { PlayerView } from '@veka/protocol';
import { GameIcon, YieldIcon } from '../GameIcon';
import { groupOf, type ModalId } from '../GameModals';
import { Icon } from '../Icons';
import { turnsLabel } from '../plural';

const signed = (n: number) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);

export function TopHud({ view, modal, journalOpen, unread, pendingDeals, onOpen, onJournal }: {
  view: PlayerView;
  modal: ModalId;
  journalOpen: boolean;
  unread: number;
  pendingDeals: number;
  onOpen: (m: ModalId) => void;
  onJournal: () => void;
}) {
  const [open, setOpen] = useState(false);
  const s = view.self;
  const nation = NATION_BY_ID[s.nation as NationId];
  const tech = s.currentTech ? TECH_BY_ID[s.currentTech as TechId] : null;
  const prog = s.currentTech ? (s.techProgress[s.currentTech] ?? 0) + s.scienceStored : 0;
  const techTurns = tech && s.sciencePerTurn > 0 ? Math.max(1, Math.ceil((tech.cost - prog) / s.sciencePerTurn)) : null;
  const hb = s.happinessBreakdown;
  const policyTurns = s.culturePerTurn > 0 ? Math.max(0, Math.ceil((s.nextPolicyCost - s.cultureStored) / s.culturePerTurn)) : null;
  const strategic = (['iron', 'horses', 'oil'] as ResourceId[]).filter((r) => (s.supply[r]?.total ?? 0) > 0);

  const nav: { id: Exclude<ModalId, null>; label: string; icon: string; badge?: number }[] = [
    { id: 'empire', label: 'Держава', icon: 'home' },
    { id: 'diplomacy', label: 'Мир', icon: 'peace', badge: pendingDeals },
  ];
  const go = (fn: () => void) => { setOpen(false); fn(); };

  return (
    <>
      <div className="top-left">
        <div className="panel res-bar">
          <button className="res-nation" style={{ background: nation?.color }} onClick={() => onOpen('empire')} data-tip={`${nation?.name}\n${nation?.traitName}: ${nation?.traitDescription}`}>
            <GameIcon name={s.nation} size={24} color="#fff" />
          </button>
          <button className="res" onClick={() => onOpen('empire')} data-tip={`Казна: ${Math.floor(s.gold)} золота\n${signed(s.goldPerTurn)} за ход\nЗолотом покупают постройки, отряды, улучшения и клетки`}>
            <YieldIcon kind="gold" size={22} />
            <b>{Math.floor(s.gold)}</b>
            <i className={s.goldPerTurn < 0 ? 'neg' : ''}>{signed(s.goldPerTurn)}</i>
          </button>
          <button className="res" onClick={() => onOpen('tech')} data-tip={`Наука: ${signed(s.sciencePerTurn)} за ход\nДают жители, библиотеки и университеты`}>
            <YieldIcon kind="science" size={22} />
            <b>{signed(s.sciencePerTurn)}</b>
          </button>
          <button className="res" onClick={() => onOpen('policy')} data-tip={`Культура: ${Math.floor(s.cultureStored)} из ${s.nextPolicyCost}\n${signed(s.culturePerTurn)} за ход${policyTurns !== null ? `\nНовая черта через ${policyTurns} х.` : ''}`}>
            <YieldIcon kind="culture" size={22} />
            <b>{Math.floor(s.cultureStored)}</b>
            <i>/ {s.nextPolicyCost}</i>
          </button>
          <button
            className={`res ${s.happiness < 0 ? 'bad' : ''}`}
            onClick={() => onOpen('empire')}
            data-tip={`Счастье: ${s.happiness}\nОснова ${signed(hb.base)}, роскошь ${signed(hb.luxuries)}, здания ${signed(hb.buildings)}, черты ${signed(hb.traits)}\nЖители −${hb.populationPenalty}, захваченные города −${hb.occupationPenalty}\n${s.happiness < 0 ? 'Города растут медленнее. Подключите роскошь или постройте арену' : 'Ниже нуля города растут медленнее'}`}
          >
            <Icon name={s.happiness >= 0 ? 'happy' : 'unhappy'} size={22} strokeWidth={2.2} style={{ color: s.happiness >= 0 ? 'var(--gold)' : 'var(--red)' }} />
            <b>{s.happiness}</b>
          </button>
          <button
            className={`res ${s.goldenAgeTurns > 0 ? 'golden' : ''}`}
            onClick={() => onOpen('empire')}
            data-tip={s.goldenAgeTurns > 0 ? `Золотой век: ещё ${s.goldenAgeTurns} х.\n+20% производства и культуры` : `До Золотого века: ${Math.floor(s.goldenAgePoints)} из ${s.goldenAgeNeeded}\nКопится от избытка счастья`}
          >
            <GameIcon name="goldenAge" size={22} color={s.goldenAgeTurns > 0 ? 'var(--ink)' : 'var(--gold)'} />
            <b>{s.goldenAgeTurns > 0 ? `${s.goldenAgeTurns} х.` : `${Math.min(99, Math.floor((s.goldenAgePoints / Math.max(1, s.goldenAgeNeeded)) * 100))}%`}</b>
          </button>
          {strategic.map((r) => (
            <span key={r} className="res" tabIndex={0} data-tip={`${RESOURCES[r].name}: свободно ${s.supply[r]!.available} из ${s.supply[r]!.total}`}>
              <GameIcon name={r} size={20} color="var(--ink-2)" />
              <b>{s.supply[r]!.available}</b>
            </span>
          ))}
        </div>
        <button className="panel research" onClick={() => onOpen('tech')} data-tip={tech ? `${tech.name}\nОткроет: ${tech.unlocksLabel}` : undefined}>
          <span className="research-icon" style={{ ['--p' as string]: `${tech ? Math.min(100, (prog / tech.cost) * 100) : 0}%` }}><GameIcon name={s.currentTech ?? 'science'} size={24} color="var(--sci)" /></span>
          <span className="research-body">
            <span className="research-title">
              {tech ? tech.name : 'Выберите исследование'}
            </span>
            {tech && <span className="research-sub">{techTurns === null ? 'науки пока нет' : `ещё ${turnsLabel(techTurns)}`}</span>}
          </span>
        </button>
      </div>

      <button className="panel nav-toggle" onClick={() => setOpen((o) => !o)} aria-label="Разделы" aria-expanded={open}>
        <Icon name={open ? 'close' : 'menu'} size={22} strokeWidth={2.4} />
        {pendingDeals > 0 && <em />}
      </button>
      <nav className={`panel top-nav ${open ? 'open' : ''}`} aria-label="Разделы">
        {nav.map((n) => (
          <button key={n.id} className={`nav-btn ${modal && groupOf(modal) === groupOf(n.id) ? 'active' : ''}`} onClick={() => go(() => onOpen(n.id))} aria-label={n.label} title={n.label}>
            <GameIcon name={n.icon} size={20} />
            <span>{n.label}</span>
            {n.badge ? <em>{n.badge}</em> : null}
          </button>
        ))}
        <button className={`nav-btn ${journalOpen ? 'active' : ''}`} onClick={() => go(onJournal)} aria-label="Летопись" title="Летопись">
          <GameIcon name="scroll" size={20} />
          <span>Летопись</span>
          {unread > 0 && <em className="soft">{unread > 99 ? '99+' : unread}</em>}
        </button>
        <button className={`nav-btn ${modal && groupOf(modal) === 'menu' ? 'active' : ''}`} onClick={() => go(() => onOpen('settings'))} aria-label="Меню" title="Меню и справка">
          <Icon name="menu" size={20} strokeWidth={2.4} />
          <span>Меню</span>
        </button>
      </nav>
    </>
  );
}
