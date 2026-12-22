import { useState } from 'react';
import { NATION_BY_ID, PROMOTIONS, UNIT_TYPES, getUpgradePrice, type NationId, type PromotionId, type UnitTypeId } from '@veka/content';
import type { Coord, PlayerView, UnitView } from '@veka/protocol';
import type { SendCommand } from '../../state/commands';
import { Icon } from '../Icons';
import { GameIcon } from '../GameIcon';
import { sfx } from '../../audio/sfx';

const MOVE_HINT = window.matchMedia('(pointer: coarse)').matches
  ? 'Нажмите на клетку, чтобы идти или атаковать'
  : 'ПКМ по клетке: идти или атаковать';

function Action({ icon, label, hotkey, tip, tone, active, disabled, onClick }: {
  icon: string; label: string; hotkey?: string; tip?: string; tone?: 'main' | 'danger' | 'gold' | 'compact'; active?: boolean; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button className={`unit-action ${tone ?? ''} ${active ? 'active' : ''}`} disabled={disabled} onClick={onClick} data-tip={tip} aria-label={label}>
      <GameIcon name={icon} size={26} />
      {tone !== 'compact' && <span>{label}</span>}
      {hotkey && <kbd>{hotkey}</kbd>}
    </button>
  );
}

export interface UnitActions {
  move: () => void;
  cancelRoute: () => void;
  fortify: () => void;
  explore: () => void;
  skip: () => void;
  sleep: () => void;
  found: () => void;
  upgrade: (to: UnitTypeId) => void;
  disband: () => void;
  center: () => void;
  close: () => void;
  diplomacy: () => void;
}

export function UnitPanel({ view, unit, moveMode, route, sleeping, settle, siteFound, touchHint, actions, send }: {
  view: PlayerView;
  unit: UnitView;
  moveMode: boolean;
  route: Coord | undefined;
  sleeping: boolean;
  /** На карте отмечено хотя бы одно хорошее место под город. */
  siteFound: boolean;
  settle: { ok: boolean; reason?: string } | null;
  touchHint: string | null;
  actions: UnitActions;
  send: SendCommand;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const own = unit.owner === view.mySeatId;
  const seat = view.seats.find((s) => s.id === unit.owner);
  const nation = NATION_BY_ID[seat?.nation as NationId];
  const def = UNIT_TYPES[unit.type as UnitTypeId];
  const lasting = unit.promotions.filter((p) => p !== 'instant_heal');
  const upgrades = own ? def.upgradesTo.filter((t) => { const d = UNIT_TYPES[t]; return !d.tech || view.self.techs.includes(d.tech); }) : [];
  const locked = view.self.ready || view.phase !== 'active';
  const status = !own ? (seat?.relation === 'war' ? 'Враг' : 'Нейтральный отряд')
    : route ? 'Идёт по маршруту'
    : unit.autoExplore ? 'Разведывает сам'
    : sleeping ? 'Спит'
    : unit.fortified ? `Укреплён, защита +${unit.fortifiedTurns >= 2 ? 40 : 20}%`
    : unit.moves <= 0 || unit.skipped ? 'Ход закончен'
    : 'Ждёт приказа';

  // Постоянная подсказка нужна только в начале партии
  const hint = touchHint
    ?? (settle && !settle.ok ? `${settle.reason}. ${siteFound ? 'Хорошие места отмечены на карте зелёным' : 'Разведайте карту, чтобы найти место'}`
    : view.turn <= 10 && !moveMode && unit.moves > 0 ? MOVE_HINT : null);

  return (
    <section className="panel unit-panel" aria-label="Отряд" data-unit={unit.id}>
      <button className="panel-close" onClick={actions.close} aria-label="Снять выбор"><Icon name="close" size={16} strokeWidth={2.6} /></button>
      {own && unit.promotionsReady > 0 && (
        <div className="unit-promos">
          <b>Выберите повышение</b>
          {(['assault', 'entrench', 'instant_heal'] as PromotionId[]).map((id) => (
            <button key={id} disabled={locked} onClick={() => { sfx.promote(); send({ type: 'PROMOTE', unit: unit.id, revision: unit.revision, promotion: id }); }}>
              {PROMOTIONS[id].name}<small>{PROMOTIONS[id].description}</small>
            </button>
          ))}
        </div>
      )}
      <div className="unit-main">
        <button className="unit-portrait" style={{ background: nation?.color }} onClick={actions.center} title="Показать на карте (C)">
          <GameIcon name={unit.type} size={56} color="#fff" />
        </button>
        <div className="unit-info">
          <h3>{unit.displayName}</h3>
          <span className={`unit-status ${status === 'Враг' ? 'war' : status === 'Ждёт приказа' ? 'wait' : ''}`}>{own ? status : `${nation?.name}. ${status}`}</span>
          <span className={`bar hp ${unit.hp < 35 ? 'low' : ''}`}><span style={{ width: `${unit.hp}%` }} /></span>
          <div className="unit-stats">
            <span data-tip="Здоровье. Укреплённый отряд лечится быстрее"><GameIcon name="heal" size={16} color="var(--food)" /> {unit.hp}</span>
            {!unit.civilian && <span data-tip="Сила в ближнем бою"><GameIcon name="war" size={16} color="var(--ink-2)" /> {unit.melee}</span>}
            {unit.ranged > 0 && <span data-tip={`Сила стрельбы, дальность ${unit.range}`}><GameIcon name="arrow" size={16} color="var(--ink-2)" /> {unit.ranged}</span>}
            <span data-tip="Осталось очков движения. Лес, холм и река тратят больше"><GameIcon name="boots" size={16} color="var(--ink-2)" /> {unit.moves}/{unit.maxMoves}</span>
            {!unit.civilian && own && <span data-tip="Опыт до следующего повышения"><GameIcon name="promote" size={16} color="var(--gold)" /> {unit.xp}{unit.nextPromoXp > 0 ? `/${unit.nextPromoXp}` : ''}</span>}
          </div>
          {unit.supplyPenalty && <p className="warn-text">Не хватает ресурса: сила снижена на 25%</p>}
          {lasting.length > 0 && <p className="muted">{lasting.map((p) => PROMOTIONS[p as PromotionId]?.name ?? p).join(', ')}</p>}
        </div>
        {own && (
          <div className="unit-actions">
            {unit.type === 'settler' && (
              <Action icon="found" label="Основать" hotkey="B" tone="main" disabled={locked || !settle?.ok} tip={settle?.ok ? 'Основать город на этой клетке' : `Здесь нельзя: ${settle?.reason ?? ''}`} onClick={actions.found} />
            )}
            {route
              ? <Action icon="cancel" label="Стоп" tip="Отменить маршрут" onClick={actions.cancelRoute} />
              : <Action icon="move" label="Идти" hotkey="M" active={moveMode} disabled={locked || unit.moves <= 0} tip="Нажмите, затем выберите клетку. Дальний путь продолжится на следующих ходах" onClick={actions.move} />}
            {!unit.civilian && <Action icon={unit.hp < 100 ? 'heal' : 'shield'} label={unit.hp < 100 ? 'Лечить' : 'Укрепить'} hotkey="F" active={unit.fortified} disabled={locked} tip="Стоять в обороне: защита +20%, со второго хода +40%, и быстрое лечение" onClick={actions.fortify} />}
            {!unit.civilian && <Action icon="explore" label={unit.autoExplore ? 'Хватит' : 'Разведка'} hotkey="E" active={unit.autoExplore} disabled={locked} tip="Отряд сам открывает карту каждый ход" onClick={actions.explore} />}
            {unit.civilian && <Action icon="sleep" label={sleeping ? 'Разбудить' : 'Спать'} hotkey="F" active={sleeping} tip="Не напоминать об отряде, пока вы его не разбудите" onClick={actions.sleep} />}
            <Action icon="skip" label="Пропуск" disabled={locked || unit.moves <= 0} tip="Ничего не делать в этот ход. Клавиша Пробел" onClick={actions.skip} />
            {upgrades.map((t) => {
              const price = getUpgradePrice(def.cost, UNIT_TYPES[t].cost);
              const poor = view.self.gold < price;
              return <Action key={t} icon="upgrade" label={`${UNIT_TYPES[t].name}, ${price} зол.`} hotkey="U" tone="gold" disabled={locked || poor} tip={poor ? `Не хватает ${Math.ceil(price - view.self.gold)} золота` : `Перевооружить в отряд «${UNIT_TYPES[t].name}» на своей земле`} onClick={() => actions.upgrade(t)} />;
            })}
            <Action
              icon="disband"
              label={confirmId === unit.id ? 'Точно?' : 'Распустить'}
              tone={confirmId === unit.id ? 'danger' : 'compact'}
              disabled={locked}
              tip="Распустить отряд навсегда. Нажмите дважды"
              onClick={() => (confirmId === unit.id ? (setConfirmId(null), actions.disband()) : setConfirmId(unit.id))}
            />
          </div>
        )}
      </div>
      {own ? hint && <p className="unit-hint">{hint}</p> : (
        <div className="panel-row">
          <span className="muted">{seat?.relation === 'war' ? 'Выберите свой отряд и нажмите ПКМ по врагу, чтобы атаковать.' : 'Вы в мире с этой державой.'}</span>
          <button className="btn" onClick={actions.diplomacy}>Дипломатия</button>
        </div>
      )}
    </section>
  );
}
