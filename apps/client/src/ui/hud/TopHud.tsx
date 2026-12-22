import { NATION_BY_ID, RESOURCES, TECH_BY_ID, type NationId, type ResourceId, type TechId } from '@veka/content';
import type { PlayerView } from '@veka/protocol';
import { GameIcon, YieldIcon } from '../GameIcon';
import type { ModalId } from '../GameModals';
import { Icon } from '../Icons';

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
  const s = view.self;
  const nation = NATION_BY_ID[s.nation as NationId];
  const tech = s.currentTech ? TECH_BY_ID[s.currentTech as TechId] : null;
  const prog = s.currentTech ? (s.techProgress[s.currentTech] ?? 0) + s.scienceStored : 0;
  const techTurns = tech && s.sciencePerTurn > 0 ? Math.max(1, Math.ceil((tech.cost - prog) / s.sciencePerTurn)) : null;
  const hb = s.happinessBreakdown;
  const policyTurns = s.culturePerTurn > 0 ? Math.max(0, Math.ceil((s.nextPolicyCost - s.cultureStored) / s.culturePerTurn)) : null;
  const strategic = (['iron', 'horses', 'oil'] as ResourceId[]).filter((r) => (s.supply[r]?.total ?? 0) > 0);

  const nav: { id: Exclude<ModalId, null>; label: string; icon: string; badge?: number }[] = [
    { id: 'empire', label: 'Города', icon: 'city' },
    { id: 'army', label: 'Войска', icon: 'army' },
    { id: 'diplomacy', label: 'Дипломатия', icon: 'deal', badge: pendingDeals },
    { id: 'victory', label: 'Победа', icon: 'trophy' },
    { id: 'chat', label: 'Чат', icon: 'chat' },
  ];

  return (
    <>
      <div className="top-left">
        <div className="panel res-bar">
          <button className="res-nation" style={{ background: nation?.color, borderColor: nation?.secondaryColor }} onClick={() => onOpen('empire')} data-tip={`${nation?.name}\n${nation?.traitName}: ${nation?.traitDescription}`}>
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
            <b>{Math.floor(s.cultureStored)}<small>/{s.nextPolicyCost}</small></b>
            <i>{signed(s.culturePerTurn)}</i>
          </button>
          <button
            className={`res ${s.happiness < 0 ? 'bad' : ''}`}
            onClick={() => onOpen('empire')}
            data-tip={`Счастье: ${s.happiness}\nОснова ${signed(hb.base)}, роскошь ${signed(hb.luxuries)}, здания ${signed(hb.buildings)}, черты ${signed(hb.traits)}\nЖители −${hb.populationPenalty}, захваченные города −${hb.occupationPenalty}\n${s.happiness < 0 ? 'Города растут медленнее. Подключите роскошь или постройте арену' : 'Ниже нуля города растут медленнее'}`}
          >
            <Icon name={s.happiness >= 0 ? 'happy' : 'unhappy'} size={22} strokeWidth={2.2} style={{ color: s.happiness >= 0 ? '#ffd95e' : '#ff8a78' }} />
            <b>{s.happiness}</b>
          </button>
          <button
            className={`res ${s.goldenAgeTurns > 0 ? 'golden' : ''}`}
            onClick={() => onOpen('empire')}
            data-tip={s.goldenAgeTurns > 0 ? `Золотой век: ещё ${s.goldenAgeTurns} х.\n+20% производства и культуры` : `До Золотого века: ${Math.floor(s.goldenAgePoints)} из ${s.goldenAgeNeeded}\nКопится от избытка счастья`}
          >
            <GameIcon name="goldenAge" size={22} color={s.goldenAgeTurns > 0 ? '#2a1d04' : '#ffc861'} />
            <b>{s.goldenAgeTurns > 0 ? `${s.goldenAgeTurns} х.` : `${Math.min(99, Math.floor((s.goldenAgePoints / Math.max(1, s.goldenAgeNeeded)) * 100))}%`}</b>
          </button>
          {strategic.map((r) => (
            <span key={r} className="res" tabIndex={0} data-tip={`${RESOURCES[r].name}: свободно ${s.supply[r]!.available} из ${s.supply[r]!.total}`}>
              <GameIcon name={r} size={20} color="#d6dde2" />
              <b>{s.supply[r]!.available}</b>
            </span>
          ))}
        </div>
        <button className="panel research" onClick={() => onOpen('tech')}>
          <span className="research-icon"><GameIcon name={s.currentTech ?? 'science'} size={28} color="#d8f0ff" /></span>
          <span className="research-body">
            <span className="research-title">
              <b>{tech ? tech.name : 'Выберите исследование'}</b>
              {techTurns !== null && <span>{techTurns} х.</span>}
            </span>
            <span className="bar science"><span style={{ width: `${tech ? Math.min(100, (prog / tech.cost) * 100) : 0}%` }} /></span>
            {tech && <span className="research-sub">Откроет: {tech.unlocksLabel}</span>}
          </span>
        </button>
      </div>

      <nav className="panel top-nav" aria-label="Разделы">
        {nav.map((n) => (
          <button key={n.id} className={`nav-btn ${modal === n.id ? 'active' : ''}`} onClick={() => onOpen(n.id)} aria-label={n.label} title={n.label}>
            <GameIcon name={n.icon} size={22} />
            <span>{n.label}</span>
            {n.badge ? <em>{n.badge}</em> : null}
          </button>
        ))}
        <button className={`nav-btn ${journalOpen ? 'active' : ''}`} onClick={onJournal} aria-label="Летопись" title="Летопись">
          <GameIcon name="scroll" size={22} />
          <span>Летопись</span>
          {unread > 0 && <em className="soft">{unread > 99 ? '99+' : unread}</em>}
        </button>
        <button className={`nav-btn ${modal === 'help' ? 'active' : ''}`} onClick={() => onOpen('help')} aria-label="Справка" title="Справка">
          <Icon name="help" size={22} strokeWidth={2.2} />
          <span>Справка</span>
        </button>
        <button className={`nav-btn ${modal === 'settings' ? 'active' : ''}`} onClick={() => onOpen('settings')} aria-label="Меню" title="Меню">
          <GameIcon name="settings" size={22} />
          <span>Меню</span>
        </button>
      </nav>
    </>
  );
}
