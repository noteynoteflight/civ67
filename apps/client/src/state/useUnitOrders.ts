import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Coord, PlayerView, UnitView } from '@veka/protocol';
import { hexDist } from '../map/hexMath';
import type { SendCommand } from './commands';

interface StoredOrders {
  matchId: string | null;
  routes: [string, Coord][];
  sleeping: string[];
  autoCities: string[];
}

const EMPTY: StoredOrders = { matchId: null, routes: [], sleeping: [], autoCities: [] };
const storageKey = (matchId: string) => `veka_orders_${matchId}`;

function load(matchId: string): StoredOrders {
  try {
    return { ...EMPTY, ...(JSON.parse(localStorage.getItem(storageKey(matchId)) ?? '{}') as Partial<StoredOrders>), matchId };
  } catch {
    return { ...EMPTY, matchId };
  }
}

/**
 * Приказы, которые действуют дольше одного хода: дальний маршрут, сон мирного отряда и город под управлением советника.
 * Живут в браузере, на сервер уходят обычные команды MOVE_PATH, поэтому правила матча не меняются.
 */
export function useUnitOrders(view: PlayerView | null, send: SendCommand, onRouteStopped: (unit: UnitView, reason: string) => void) {
  const [orders, setOrders] = useState<StoredOrders>(EMPTY);
  const matchId = view?.matchId ?? null;
  const routedTurn = useRef(0);

  useEffect(() => {
    if (!matchId) return;
    routedTurn.current = 0;
    setOrders(load(matchId));
  }, [matchId]);

  const update = useCallback(
    (fn: (o: StoredOrders) => StoredOrders) => {
      setOrders((prev) => {
        const next = fn(prev);
        if (matchId && next.matchId === matchId) localStorage.setItem(storageKey(matchId), JSON.stringify(next));
        return next;
      });
    },
    [matchId],
  );

  const setRoute = useCallback(
    (unitId: string, goal: Coord | null) =>
      update((o) => ({
        ...o,
        routes: [...o.routes.filter(([id]) => id !== unitId), ...(goal ? ([[unitId, goal]] as [string, Coord][]) : [])],
        sleeping: o.sleeping.filter((id) => id !== unitId),
      })),
    [update],
  );
  const setSleeping = useCallback(
    (unitId: string, on: boolean) =>
      update((o) => ({
        ...o,
        routes: o.routes.filter(([id]) => id !== unitId),
        sleeping: on ? [...new Set([...o.sleeping, unitId])] : o.sleeping.filter((id) => id !== unitId),
      })),
    [update],
  );
  const setAutoCity = useCallback(
    (cityId: string, on: boolean) =>
      update((o) => ({ ...o, autoCities: on ? [...new Set([...o.autoCities, cityId])] : o.autoCities.filter((id) => id !== cityId) })),
    [update],
  );

  // В начале каждого хода отряды продолжают путь; при встрече с врагом останавливаются
  useEffect(() => {
    if (!view || orders.matchId !== view.matchId || view.paused || view.phase !== 'active' || view.self.ready || !view.self.alive) return;
    if (routedTurn.current === view.turn) return;
    routedTurn.current = view.turn;
    if (!orders.routes.length) return;
    const war = new Set(view.seats.filter((s) => s.relation === 'war').map((s) => s.id));
    for (const [id, goal] of orders.routes) {
      const u = view.units.find((x) => x.id === id && x.owner === view.mySeatId);
      if (!u || (u.q === goal[0] && u.r === goal[1])) {
        setRoute(id, null);
        continue;
      }
      if (view.units.some((e) => war.has(e.owner) && !e.civilian && hexDist([u.q, u.r], [e.q, e.r]) <= 2)) {
        setRoute(id, null);
        onRouteStopped(u, 'рядом враг');
        continue;
      }
      if (u.moves > 0) send({ type: 'MOVE_PATH', unit: u.id, revision: u.revision, to: goal });
    }
  }, [view, orders.matchId, orders.routes, send, setRoute, onRouteStopped]);

  // Дошедший отряд снова ждёт приказа
  useEffect(() => {
    if (!view) return;
    for (const [id, goal] of orders.routes) {
      const u = view.units.find((x) => x.id === id);
      if (!u || (u.q === goal[0] && u.r === goal[1])) setRoute(id, null);
    }
  }, [view, orders.routes, setRoute]);

  const routes = useMemo(() => new Map(orders.routes), [orders.routes]);
  const sleeping = useMemo(() => new Set(orders.sleeping), [orders.sleeping]);
  const autoCities = useMemo(() => new Set(orders.autoCities), [orders.autoCities]);

  const awaiting = useMemo(() => {
    if (!view || !view.self.alive) return [];
    return view.units.filter(
      (u) => u.owner === view.mySeatId && u.moves > 0 && !u.skipped && !u.fortified && !u.autoExplore && !routes.has(u.id) && !sleeping.has(u.id),
    );
  }, [view, routes, sleeping]);

  return { routes, sleeping, autoCities, awaiting, setRoute, setSleeping, setAutoCity };
}
