import type { CombatForecast } from '@veka/protocol';
import type { NationDef } from '@veka/content';
import { Icon, UnitGlyph } from './Icons';
import { armyColors } from './armyColors';

interface BattleProps {
  forecast: CombatForecast;
  pinned: boolean;
  stale: boolean;
  canRefresh: boolean;
  busy: boolean;
  locked: string;
  confirmWar: boolean;
  attackerNation: NationDef;
  targetNation: NationDef | null;
  attackerMaxHp: number | undefined;
  targetMaxHp: number | undefined;
  attackerType: string | undefined;
  targetType: string | undefined;
  onCancel: () => void;
  onRefresh: () => void;
  onDeclare: () => void;
  onAttack: () => void;
}

function Flank({ nation, name, type, power, after, loss, maxHp = 100, own }: {
  nation: NationDef | null; name: string; type: string | undefined; power: number; after: number; loss: number; maxHp: number | undefined; own?: boolean;
}) {
  const { fill, ink } = armyColors(nation);
  return <div className={'battle-flank ' + (own ? 'attacker' : 'defender')} title={name}>
    <span className="battle-piece" style={{ background: fill, color: ink }} aria-label={name}>
      {type ? <UnitGlyph type={type} size={26}/> : <Icon name="city" size={25}/>}
    </span>
    <div className="battle-stats">
      <div className="battle-line">
        <strong>{nation?.name ?? name}</strong>
        <span className="battle-strength" title={own ? 'Сила атаки' : 'Сила защиты'}>
          <Icon name={own ? 'war' : 'shield'} size={16}/>{power.toLocaleString('ru')}
        </span>
      </div>
      <div className="battle-bar" aria-hidden="true"><i style={{ width: Math.min(100, after / maxHp * 100) + '%' }}/></div>
      <div className="battle-line">
        <span>{after + loss} → <b>{after}</b></span>
        <span className={loss ? 'battle-loss' : 'battle-safe'}>{loss ? '−' + loss : 'Без потерь'}</span>
      </div>
    </div>
  </div>;
}

export function BattlePanel({ forecast: f, pinned, stale, canRefresh, busy, locked, confirmWar,
  attackerNation, targetNation, attackerMaxHp, targetMaxHp, attackerType, targetType, onCancel, onRefresh, onDeclare, onAttack }: BattleProps) {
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
    {pinned && <button className="battle-close" aria-label="Закрыть прогноз" title="Закрыть прогноз (Esc)" onClick={onCancel}>
      <Icon name="close" size={17}/>
    </button>}
    {stale ? <div className="battle-stale" role="status">
      <div><strong>Цель изменилась</strong>
        <p>{canRefresh ? 'Проверьте новый расчёт перед ударом.' : 'Выберите другую цель на карте.'}</p>
      </div>
      <button className="btn" onClick={canRefresh ? onRefresh : onCancel}>{canRefresh ? 'Обновить прогноз' : 'К карте'}</button>
    </div> : <>
      <Flank nation={attackerNation} name={f.attackerName} type={attackerType}
        maxHp={attackerMaxHp} power={f.attackerStrength} after={f.attackerHpAfter} loss={f.defenderDamage} own/>
      <div className="battle-orders">
        {!pinned ? <>
          <strong>{peace ? 'Сейчас мир' : result}</strong>
          <span>{peace ? 'ЛКМ — условия войны' : f.reason || 'ЛКМ — закрепить · ПКМ — удар'}</span>
        </> : peace ? <>
          <button className="battle-attack" disabled={disabled} onClick={confirmWar ? onDeclare : onAttack}>
            {confirmWar ? 'Объявить войну' : 'К объявлению войны'}
          </button>
          <span>{locked || (confirmWar ? 'Договоры будут разорваны. Удар отдельным приказом.' : 'Сейчас мир. Нужно подтверждение.')}</span>
        </> : <>
          <button className="battle-attack" disabled={disabled || !f.canAttack} onClick={onAttack} title={result}>
            <Icon name={f.ranged ? 'target' : 'war'} size={20}/>{busy ? 'Отправлено' : attack}
          </button>
          <span>{locked || f.reason || (city && f.ranged ? 'Захват только в ближнем бою' : <><kbd>ПКМ</kbd> Быстрый удар</>)}</span>
        </>}
      </div>
      <Flank nation={targetNation} name={f.targetName} type={targetType}
        maxHp={targetMaxHp} power={f.defenderStrength} after={f.defenderHpAfter} loss={f.attackerDamage}/>
      {(bonuses || (pinned && (risk || victory))) && <div className="battle-factors">
        {pinned && (risk || victory) && <b className={risk ? 'battle-loss' : 'battle-safe'}>{result}</b>}
        {bonuses}
      </div>}
    </>}
  </section>;
}
