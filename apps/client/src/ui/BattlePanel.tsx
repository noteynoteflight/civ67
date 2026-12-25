import type { CombatForecast } from '@veka/protocol';
import { Icon } from './Icons';

interface BattleProps {
  forecast: CombatForecast;
  pinned: boolean;
  stale: boolean;
  canRefresh: boolean;
  busy: boolean;
  locked: string;
  confirmWar: boolean;
  nation: string;
  onCancel: () => void;
  onRefresh: () => void;
  onDeclare: () => void;
  onAttack: () => void;
}

function LossRow({ name, power, after, loss, own }: {
  name: string; power: number; after: number; loss: number; own?: boolean;
}) {
  return <div className={'battle-row' + (own ? ' own' : '')}>
    <span className="battle-name" title={name}>{name}</span>
    <span className="battle-strength" title={own ? 'Сила атаки' : 'Сила защиты'}>
      <Icon name={own ? 'war' : 'shield'} size={14}/>{power.toLocaleString('ru')}
    </span>
    <span className="battle-bar" aria-hidden="true">
      <i style={{ width: after + '%' }}/><b style={{ width: loss + '%' }}/>
    </span>
    <strong>{after + loss} → {after}</strong>
    <span className={loss ? 'battle-loss' : 'battle-safe'}>{loss ? '−' + loss : 'Без потерь'}</span>
  </div>;
}

export function BattlePanel({ forecast: f, pinned, stale, canRefresh, busy, locked, confirmWar,
  nation, onCancel, onRefresh, onDeclare, onAttack }: BattleProps) {
  const city = f.targetKind === 'city';
  const victory = !f.defenderHpAfter && !!f.attackerHpAfter;
  const risk = !f.attackerHpAfter;
  const peace = f.blockedBy === 'peace';
  const attack = f.attackerKind === 'city' ? 'Обстрелять' : 'Атаковать';
  const result = risk ? (!f.defenderHpAfter ? 'Оба отряда погибнут' : 'Ваш отряд погибнет')
    : victory ? (city ? 'Захват города' : 'Цель будет уничтожена')
    : city && f.ranged ? 'Обстрел города' : f.ranged ? 'Без ответного удара' : 'Ближний бой';
  const bonuses = [
    f.flankingBonusPct && 'Фланг +' + f.flankingBonusPct + '%',
    f.attackerPromoPct && 'Атака +' + f.attackerPromoPct + '%',
    f.attackerTerritory && 'Своя земля +10%',
    f.attackerUnsupplied && 'Снабжение −25%',
    f.siegeBonus && 'Осада ×2',
    f.terrainBonusPct && f.terrainLabel + ' +' + f.terrainBonusPct + '%',
    f.riverPenalty && 'Переправа +20% к защите',
    f.garrisonBonus && 'Гарнизон +20%',
    f.fortifyBonusPct && 'Укрепление +' + f.fortifyBonusPct + '%',
    f.defenderPromoPct && 'Защита +' + f.defenderPromoPct + '%',
    f.defenderTerritory && 'Земля цели +10%',
    f.defenderUnsupplied && 'Цель без снабжения −25%',
  ].filter(Boolean).join(' · ');
  const disabled = !!locked || busy;
  return <section className={'hud-panel battle-panel tabular' + (pinned ? ' pinned' : ' preview')}
    aria-label="Прогноз боя" data-pinned={pinned} data-stale={stale}>
    <div className="battle-heading">
      <Icon name="target" size={19}/>
      <strong className={risk || stale ? 'battle-loss' : ''}>{stale ? 'Цель изменилась' : result}</strong>
      <span>{nation}</span>
      {pinned && <button className="plain-icon" aria-label="Закрыть прогноз" title="Закрыть прогноз (Esc)" onClick={onCancel}>
        <Icon name="close" size={16}/>
      </button>}
    </div>
    {stale ? <p role="status">{canRefresh ? 'Обстановка изменилась. Проверьте новый расчёт перед ударом.'
      : 'Прежняя цель недоступна. Выберите другую на карте.'}</p> : <>
      <LossRow name={f.attackerName} power={f.attackerStrength} after={f.attackerHpAfter} loss={f.defenderDamage} own/>
      <LossRow name={f.targetName} power={f.defenderStrength} after={f.defenderHpAfter} loss={f.attackerDamage}/>
      {bonuses && <p className="battle-factors">{bonuses}</p>}
    </>}
    <div className="battle-orders">
      {!pinned ? <span>{peace ? 'Сейчас мир. ЛКМ — условия войны' : f.reason || 'ЛКМ — закрепить прогноз · ПКМ — ' + attack.toLowerCase()}</span>
        : stale ? <button className="btn" onClick={canRefresh ? onRefresh : onCancel}>{canRefresh ? 'Обновить прогноз' : 'К карте'}</button>
        : peace ? <>
          <span>{locked || (confirmWar ? 'Договоры будут разорваны. Удар — отдельным приказом.' : 'Сейчас мир. Война потребует подтверждения.')}</span>
          <button className="btn danger" disabled={disabled} onClick={confirmWar ? onDeclare : onAttack}>
            {confirmWar ? 'Объявить войну' : 'К объявлению войны'}
          </button>
        </> : <>
          <span>{locked || f.reason || (city && f.ranged ? 'Захват возможен в ближнем бою' : 'ПКМ по цели — быстрый удар')}</span>
          <button className="btn danger battle-attack" disabled={disabled || !f.canAttack} onClick={onAttack}>
            <Icon name={f.ranged ? 'target' : 'war'} size={17}/>{busy ? 'Приказ отправлен' : attack}
          </button>
        </>}
    </div>
  </section>;
}
