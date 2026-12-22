import { NATION_BY_ID, type NationId } from '@veka/content';
import type { PlayerView } from '@veka/protocol';
import type { SendCommand } from '../../state/commands';
import { Icon } from '../Icons';
import { GameIcon } from '../GameIcon';

export const VICTORY_LABELS: Record<string, string> = {
  science: 'победа наукой', culture: 'победа культурой', conquest: 'победа завоеванием', elimination: 'соперники уничтожены', score: 'победа по очкам',
};

export interface CelebrationItem {
  id: string;
  icon: string;
  tone: 'tech' | 'era' | 'wonder' | 'natural';
  kicker: string;
  title: string;
  detail: string;
  quote?: string;
}

export function Celebration({ item, onClose }: { item: CelebrationItem; onClose: () => void }) {
  return (
    <div className={`panel celebration ${item.tone}`} role="status">
      <span className="celebration-icon"><GameIcon name={item.icon} size={44} /></span>
      <div>
        <small>{item.kicker}</small>
        <h3>{item.title}</h3>
        <p>{item.detail}</p>
        {item.quote && <q>{item.quote}</q>}
      </div>
      <button className="panel-close" onClick={onClose} aria-label="Скрыть"><Icon name="close" size={16} strokeWidth={2.6} /></button>
    </div>
  );
}

export function WarDialog({ view, seatId, onConfirm, onCancel }: { view: PlayerView; seatId: string; onConfirm: () => void; onCancel: () => void }) {
  const seat = view.seats.find((s) => s.id === seatId);
  const nation = NATION_BY_ID[seat?.nation as NationId];
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-box dialog" role="alertdialog" aria-label="Объявление войны" onClick={(e) => e.stopPropagation()}>
        <span className="dialog-icon" style={{ background: nation?.color }}><GameIcon name="war" size={40} color="#fff" /></span>
        <h2>Объявить войну?</h2>
        <p>{nation?.name} сейчас с вами в мире. Война разорвёт все сделки, и их отряды смогут атаковать вас.</p>
        <div className="dialog-actions">
          <button className="btn" autoFocus onClick={onCancel}>Отмена</button>
          <button className="btn danger" onClick={onConfirm}>Объявить войну и атаковать</button>
        </div>
      </div>
    </div>
  );
}

export function DefeatDialog({ view, onHide, send }: { view: PlayerView; onHide: () => void; send: SendCommand }) {
  const bots = view.canTakeBot ? view.seats.filter((s) => s.alive && s.originallyBot && s.controller === 'bot') : [];
  return (
    <div className="modal-backdrop">
      <div className="modal-box dialog">
        <span className="dialog-icon"><GameIcon name="ruins" size={40} color="#fff" /></span>
        <h2>Ваша держава пала</h2>
        <p>{bots.length ? 'Можно один раз продолжить партию за державу бота или наблюдать за миром.' : 'Можно наблюдать, чем закончится партия.'}</p>
        <div className="dialog-actions wrap">
          {bots.map((s) => <button key={s.id} className="btn primary" onClick={() => send({ type: 'TAKE_BOT', targetSeat: s.id })}>Играть за: {NATION_BY_ID[s.nation as NationId]?.name}</button>)}
          <button className="btn" onClick={() => { send({ type: 'OBSERVE' }); onHide(); }}>Наблюдать</button>
        </div>
      </div>
    </div>
  );
}

export function ResultDialog({ view, onLeave }: { view: PlayerView; onLeave: () => void }) {
  const result = view.result!;
  const won = result.winners.includes(view.mySeatId);
  return (
    <div className="modal-backdrop">
      <div className="modal-box result">
        <div className="result-head">
          <GameIcon name="trophy" size={56} color={won ? 'var(--gold)' : 'var(--ink-2)'} />
          <div>
            <h2>{won ? 'Победа!' : 'Партия окончена'}</h2>
            <p>{result.winners.map((id) => NATION_BY_ID[view.seats.find((s) => s.id === id)?.nation as NationId]?.name ?? id).join(', ')}: {VICTORY_LABELS[result.reason] ?? result.reason}</p>
          </div>
          <button className="btn primary" onClick={onLeave}>Новая игра</button>
        </div>
        <p className="muted">Очки по разделам:</p>
        <table className="data-table">
          <thead><tr><th>Держава</th><th>Жители</th><th>Города</th><th>Технологии</th><th>Черты</th><th>Чудеса</th><th>Столицы</th><th>Очки</th></tr></thead>
          <tbody>
            {result.scores.slice().sort((a, b) => b.total - a.total).map((sc) => (
              <tr key={sc.seatId} className={sc.seatId === view.mySeatId ? 'me' : ''}>
                <td><b>{NATION_BY_ID[sc.nation as NationId]?.name}</b></td><td>{sc.population}</td><td>{sc.cities}</td><td>{sc.techs}</td><td>{sc.policies}</td><td>{sc.wonders}</td><td>{sc.foreignCapitals}</td><td><b>{sc.total}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
