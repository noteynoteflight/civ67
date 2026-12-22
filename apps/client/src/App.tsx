import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ERAS, ERA_QUOTES, MAX_TURNS, NATION_BY_ID, TECHS, TECH_QUOTES, UNIT_TYPES, WONDERS, WONDER_QUOTES,
  type EraId, type NationId, type UnitTypeId,
} from '@veka/content';
import {
  DEFAULT_GAME_MODIFIERS,
  type Command, type Coord, type FeedEntryView, type GameModifiers, type PlayerView, type RoomLobbyInfo, type ServerWsMessage, type TileView, type UnitView,
} from '@veka/protocol';
import { sfx } from './audio/sfx';
import { HexMapCanvas, type CameraState, type MapLayers, type MapPulse } from './map/HexMapCanvas';
import { HEX_DIRS, axialToPixel, getCityEnemiesInRange, hexDist, previewCityShotDamage, previewCombatForecast, previewSettleInfo, previewUnitPath, suggestCitySites, tileKey } from './map/hexMath';
import { VekaWsClient } from './network/wsClient';
import type { CommandInput } from './state/commands';
import { useUnitOrders } from './state/useUnitOrders';
import { CustomLobbyScreen, EntryFolioScreen } from './ui/EntryAndLobby';
import { GameModals, type ModalId } from './ui/GameModals';
import { Advisor } from './ui/hud/Advisor';
import { CityPanel } from './ui/hud/CityPanel';
import { Forecast, HudTips, MapHover } from './ui/hud/MapHover';
import { Journal, NoticeStack, feedLook, isImportant, type Notice } from './ui/hud/Notices';
import { Celebration, DefeatDialog, ResultDialog, WarDialog, VICTORY_LABELS, type CelebrationItem } from './ui/hud/Overlays';
import { ForeignCityPanel, TilePanel } from './ui/hud/TilePanel';
import { TopHud } from './ui/hud/TopHud';
import { TurnDock, type PrimaryAction, type Todo } from './ui/hud/TurnDock';
import { UnitPanel, type UnitActions } from './ui/hud/UnitPanel';

const STORAGE_TOKEN = 'veka_session_token';
const STORAGE_ROOM = 'veka_room_id';
const STORAGE_INVITE = 'veka_invite_code';
const STORAGE_PREFS = 'veka_prefs';

interface Prefs { sound: boolean; scale: number; layers: MapLayers }
const DEFAULT_PREFS: Prefs = { sound: true, scale: 1, layers: { borders: true, resources: true, yields: false, threats: true, grid: false } };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(STORAGE_PREFS) ?? '{}') as Partial<Prefs>;
    return { ...DEFAULT_PREFS, ...p, layers: { ...DEFAULT_PREFS.layers, ...p.layers } };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Крупные события получают карточку со звуком, остальные только звук. */
function celebrate(ev: FeedEntryView, view: PlayerView): CelebrationItem | null {
  const low = ev.text.toLowerCase();
  const quoted = ev.text.match(/«([^»]+)»/)?.[1];
  if (low.includes('чудо природы')) {
    sfx.naturalWonder();
    return { id: ev.id, tone: 'natural', icon: 'mountain', kicker: 'Чудо природы', title: quoted ?? 'Великая находка', detail: ev.text };
  }
  if (low.includes('новая эпоха:')) {
    sfx.era();
    const quote = ERA_QUOTES[view.self.era as EraId];
    return { id: ev.id, tone: 'era', icon: 'goldenAge', kicker: 'Новая эпоха', title: ERAS[view.self.era as EraId]?.name ?? 'Новая эпоха', detail: 'Открылись новые технологии, отряды и чудеса.', ...(quote ? { quote } : {}) };
  }
  if (low.includes('технология изучена:')) {
    sfx.tech();
    const tech = TECHS.find((t) => t.name === quoted);
    return { id: ev.id, tone: 'tech', icon: tech?.id ?? 'science', kicker: 'Технология изучена', title: tech?.name ?? quoted ?? 'Новая технология', detail: tech ? `Открыто: ${tech.unlocksLabel}` : ev.text, ...(tech ? { quote: TECH_QUOTES[tech.id] } : {}) };
  }
  if (ev.kind === 'wonder' && !low.includes('руин')) {
    const wonder = WONDERS.find((w) => ev.text.includes(w.name));
    if (wonder) {
      sfx.wonder();
      return { id: ev.id, tone: 'wonder', icon: wonder.id, kicker: 'Чудо света', title: wonder.name, detail: ev.text, quote: WONDER_QUOTES[wonder.id] };
    }
  }
  if (low.includes('руин')) sfx.ruins();
  else if (low.includes('золотой век')) sfx.goldenAge();
  else if (low.includes('обстрелял')) sfx.cityShot();
  else if (low.includes('куплено') || low.includes('нанят') || low.includes('построено')) sfx.build();
  else if (low.includes('дипломатический контакт') || low.includes('заключили мир')) sfx.diplomacy();
  return null;
}

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(STORAGE_TOKEN));
  const [, setRoomId] = useState<string | null>(() => localStorage.getItem(STORAGE_ROOM));
  const [inviteCode, setInviteCode] = useState<string | null>(() => localStorage.getItem(STORAGE_INVITE));
  const [mySeatId, setMySeatId] = useState<string | null>(null);
  const [lobby, setLobby] = useState<RoomLobbyInfo | null>(null);
  const [view, setView] = useState<PlayerView | null>(null);
  const [connected, setConnected] = useState(false);

  // Форма входа
  const [playerName, setPlayerName] = useState('Игрок');
  const [pickedNation, setPickedNation] = useState<NationId>('rome');
  const [botCount, setBotCount] = useState(3);
  const [maxTurns, setMaxTurns] = useState<number>(MAX_TURNS);
  const [seed, setSeed] = useState<string>('ATLAS1');
  const [modifiers, setModifiers] = useState<GameModifiers>({ ...DEFAULT_GAME_MODIFIERS });
  const [joinRoomId, setJoinRoomId] = useState(() => new URLSearchParams(window.location.search).get('room') ?? '');
  const [joinInvite, setJoinInvite] = useState(() => new URLSearchParams(window.location.search).get('invite') ?? '');
  const [busy, setBusy] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);

  // Выбор и режимы
  const [selectedTile, setSelectedTile] = useState<Coord | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [selectedCityId, setSelectedCityId] = useState<string | null>(null);
  const [hoveredTile, setHoveredTile] = useState<Coord | null>(null);
  const [touchTarget, setTouchTarget] = useState<Coord | null>(null);
  const [cityShotMode, setCityShotMode] = useState(false);
  const [moveMode, setMoveMode] = useState(false);
  const [warTarget, setWarTarget] = useState<{ seat: string; unit: UnitView; coord: Coord } | null>(null);
  const [modal, setModal] = useState<ModalId>(null);
  const [journalOpen, setJournalOpen] = useState(false);
  const [observing, setObserving] = useState(false);
  /** Дела, которые игрок уже посмотрел в этот ход: главная кнопка не предлагает их снова. */
  const [asked, setAsked] = useState<Set<string>>(() => new Set());

  // Сообщения
  const [notices, setNotices] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const [celebrations, setCelebrations] = useState<CelebrationItem[]>([]);
  const [turnBanner, setTurnBanner] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Карта и настройки
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [cameraRaw, setCameraRaw] = useState<CameraState>({ x: 0, y: 0, zoom: 1.25 });
  const [viewport, setViewport] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [focusPulse, setFocusPulse] = useState<MapPulse | null>(null);

  const wsRef = useRef<VekaWsClient | null>(null);
  const cmdCounterRef = useRef(1);
  const pulseCounterRef = useRef(1);
  const centeredOnceRef = useRef(false);
  const lastTurnRef = useRef(0);
  const lastMatchIdRef = useRef<string | null>(null);
  const seenFeedIdsRef = useRef<Set<string>>(new Set());
  const journalOpenRef = useRef(false);
  const viewRef = useRef<PlayerView | null>(null);
  /** Команда движения к отряду: отказ сервера отменяет дальний маршрут. */
  const moveCommandsRef = useRef(new Map<string, string>());
  const dropRouteRef = useRef<(unitId: string) => void>(() => {});
  /** Игрок сам отменил готовность, предупреждать его об этом не нужно. */
  const cancelledReadyRef = useRef(false);
  /** Отряд, получивший приказ: когда ходы кончатся, выбор перейдёт к следующему. */
  const orderedUnitRef = useRef<string | null>(null);
  journalOpenRef.current = journalOpen;
  viewRef.current = view;

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 3200);
  }, []);

  const resetHud = () => {
    setModal(null);
    setJournalOpen(false);
    setNotices([]);
    setCelebrations([]);
    setUnread(0);
    setSelectedUnitId(null);
    setSelectedCityId(null);
    setSelectedTile(null);
    setCityShotMode(false);
    setMoveMode(false);
    setObserving(false);
    setAsked(new Set());
  };

  useEffect(() => {
    sfx.enabled = prefs.sound;
    localStorage.setItem(STORAGE_PREFS, JSON.stringify(prefs));
  }, [prefs]);

  // Карточки событий показываются по одной
  const celebration = celebrations[0] ?? null;
  const closeCelebration = useCallback(() => setCelebrations((c) => c.slice(1)), []);
  useEffect(() => {
    if (!celebration) return;
    const id = window.setTimeout(closeCelebration, 7000);
    return () => window.clearTimeout(id);
  }, [celebration, closeCelebration]);

  useEffect(() => {
    if (turnBanner === null) return;
    const id = window.setTimeout(() => setTurnBanner(null), 1600);
    return () => window.clearTimeout(id);
  }, [turnBanner]);

  const bounds = useMemo(() => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const t of view?.tiles ?? []) {
      const p = axialToPixel(t.q, t.r);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    return { minX, maxX, minY, maxY };
    // Сетка карты не меняется в течение партии
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view?.matchId, view?.tiles.length]);

  /** Камера не уезжает за край карты дальше, чем нужно, чтобы край не закрывали панели. */
  const setCamera = useCallback(
    (next: CameraState | ((c: CameraState) => CameraState)) =>
      setCameraRaw((prev) => {
        const c = typeof next === 'function' ? next(prev) : next;
        if (!Number.isFinite(bounds.minX)) return c;
        const axis = (v: number, lo: number, hi: number, half: number, before: number, after: number) => {
          const a = lo - before / c.zoom + half, b = hi + after / c.zoom - half;
          return a > b ? (a + b) / 2 : Math.max(a, Math.min(b, v));
        };
        return {
          zoom: c.zoom,
          x: axis(c.x, bounds.minX, bounds.maxX, viewport.w / 2 / c.zoom, 460, 420),
          y: axis(c.y, bounds.minY, bounds.maxY, viewport.h / 2 / c.zoom, 200, viewport.w < 820 ? viewport.h * 0.7 : 260),
        };
      }),
    [bounds, viewport],
  );
  const camera = cameraRaw;

  useEffect(() => {
    if (!token) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }
    const client = new VekaWsClient(
      token,
      (msg: ServerWsMessage) => {
        if (msg.kind === 'LOBBY') {
          setLobby(msg.lobby);
          setMySeatId(msg.mySeatId);
        } else if (msg.kind === 'SNAPSHOT' || msg.kind === 'PATCH') {
          const next = msg.view;
          const prev = viewRef.current;
          if (prev?.self.ready && !next.self.ready && prev.matchId === next.matchId && prev.turn === next.turn && !cancelledReadyRef.current) {
            sfx.error();
            showToast('На вас напали, поэтому ход снова открыт. Ответьте или завершите его ещё раз');
          }
          if (!next.self.ready) cancelledReadyRef.current = false;
          const isNewMatch = lastMatchIdRef.current !== next.matchId;
          if (isNewMatch) {
            lastMatchIdRef.current = next.matchId;
            seenFeedIdsRef.current.clear();
            lastTurnRef.current = 0;
            setNotices([]);
            setCelebrations([]);
            setUnread(0);
          }
          setView(next);
          setMySeatId(next.mySeatId);
          setLobby(null);

          if (!centeredOnceRef.current) {
            const home = next.cities.find((c) => c.isCapital) ?? next.cities[0] ?? next.units.find((u) => u.owner === next.mySeatId);
            if (home) {
              const p = axialToPixel(home.q, home.r);
              setCameraRaw({ x: p.x, y: p.y, zoom: 1.25 });
              centeredOnceRef.current = true;
            }
          }

          const live = msg.kind === 'PATCH' && !isNewMatch;
          const events = [...next.feed, ...(msg.kind === 'PATCH' ? msg.events ?? [] : [])];
          const fresh = events.filter((ev, i) => !seenFeedIdsRef.current.has(ev.id) && events.findIndex((e) => e.id === ev.id) === i);
          for (const ev of fresh) seenFeedIdsRef.current.add(ev.id);
          if (live && fresh.length) {
            const cards = fresh.map((ev) => celebrate(ev, next)).filter((c) => c !== null);
            if (cards.length) setCelebrations((cur) => [...cur, ...cards].slice(-3));
            // О событиях с карточкой второй раз не сообщаем
            const shown = new Set(cards.map((c) => c.id));
            const add = fresh.filter((ev) => !shown.has(ev.id) && isImportant(ev)).map((ev): Notice => ({ id: ev.id, text: ev.text, turn: ev.turn, ...feedLook(ev.kind, ev.text), ...(ev.coord ? { coord: ev.coord } : {}) }));
            setNotices((cur) => [...add.reverse(), ...cur].filter((n) => n.turn >= next.turn - 1).slice(0, 12));
            if (!journalOpenRef.current) setUnread((c) => c + fresh.length);
          }

          if (lastTurnRef.current > 0 && next.turn > lastTurnRef.current) {
            sfx.turn();
            setTurnBanner(next.turn);
            setAsked(new Set());
            setMoveMode(false);
            setNotices((cur) => cur.filter((n) => n.turn >= next.turn - 1));
          }
          if (next.phase === 'ended' && next.result && viewRef.current?.phase === 'active') sfx.victory();
          lastTurnRef.current = next.turn;
        } else if (msg.kind === 'RECEIPT') {
          const unitId = moveCommandsRef.current.get(msg.receipt.id);
          moveCommandsRef.current.delete(msg.receipt.id);
          if (!msg.receipt.ok) {
            // Приказ опоздал к закрытию хода: игроку это не ошибка, маршрут продолжится на новом ходу
            if (msg.receipt.error === 'TURN_CLOSED') return;
            if (unitId) dropRouteRef.current(unitId);
            sfx.error();
            showToast(msg.receipt.message ?? msg.receipt.error ?? 'Приказ отклонён');
          }
        } else if (msg.kind === 'ERROR') {
          if (msg.code === 'UNAUTHORIZED') {
            localStorage.removeItem(STORAGE_TOKEN);
            setToken(null);
            setView(null);
            setLobby(null);
          } else {
            sfx.error();
            showToast(msg.message);
          }
        } else if (msg.kind === 'REPLACED') {
          showToast(msg.message);
        }
      },
      setConnected,
    );
    wsRef.current = client;
    return () => {
      client.close();
      wsRef.current = null;
    };
  }, [token, showToast]);

  const send = useCallback((cmd: CommandInput): string | null => {
    const v = viewRef.current;
    if (!v || !wsRef.current) return null;
    const id = `c-${Date.now()}-${cmdCounterRef.current++}`;
    if (cmd.type === 'MOVE_PATH' || cmd.type === 'MOVE') moveCommandsRef.current.set(id, cmd.unit);
    wsRef.current.send({ kind: 'COMMAND', command: { ...cmd, id, turn: v.turn } as Command });
    return id;
  }, []);

  const onRouteStopped = useCallback((u: UnitView, reason: string) => showToast(`${u.displayName} остановился: ${reason}`), [showToast]);
  const orders = useUnitOrders(view, send, onRouteStopped);
  const { awaiting, routes, setRoute } = orders;
  dropRouteRef.current = (id) => setRoute(id, null);
  const awaitingIds = useMemo(() => new Set(awaiting.map((u) => u.id)), [awaiting]);

  const createRoom = async (quickStart: boolean) => {
    setBusy(true);
    setEntryError(null);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: playerName || 'Игрок',
          nation: pickedNation,
          botCount,
          maxTurns,
          seed: seed.trim() || undefined,
          modifiers,
          quickStart,
          // В одиночной партии спешить некуда: ход закрывает сам игрок
          ...(quickStart ? { firstHalfSec: 300, secondHalfSec: 300 } : {}),
        }),
      });
      const rawText = await res.text();
      let data: Record<string, any> = {};
      try { data = JSON.parse(rawText); } catch { /* non-json error */ }
      if (!res.ok) throw new Error(data.error ?? `Ошибка сервера (${res.status})`);
      localStorage.setItem(STORAGE_TOKEN, data.resumeToken);
      localStorage.setItem(STORAGE_ROOM, data.roomId);
      localStorage.setItem(STORAGE_INVITE, data.inviteCode);
      centeredOnceRef.current = false;
      lastMatchIdRef.current = null;
      seenFeedIdsRef.current.clear();
      resetHud();
      setRoomId(data.roomId);
      setInviteCode(data.inviteCode);
      setLobby(data.lobby);
      setMySeatId(data.seatId);
      setToken(data.resumeToken);
      sfx.click();
    } catch (err) {
      setEntryError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const joinExisting = async () => {
    if (!joinRoomId.trim()) {
      setEntryError('Введите код комнаты');
      return;
    }
    setBusy(true);
    setEntryError(null);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(joinRoomId.trim())}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: playerName || 'Игрок',
          nation: pickedNation,
          inviteCode: joinInvite.trim() || undefined,
        }),
      });
      const rawText = await res.text();
      let data: Record<string, any> = {};
      try { data = JSON.parse(rawText); } catch { /* non-json error */ }
      if (!res.ok) throw new Error(data.error ?? `Не удалось войти (${res.status})`);
      localStorage.setItem(STORAGE_TOKEN, data.resumeToken);
      localStorage.setItem(STORAGE_ROOM, data.roomId);
      centeredOnceRef.current = false;
      lastMatchIdRef.current = null;
      seenFeedIdsRef.current.clear();
      resetHud();
      setRoomId(data.roomId);
      setLobby(data.lobby);
      setMySeatId(data.seatId);
      setToken(data.resumeToken);
      sfx.click();
    } catch (err) {
      setEntryError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const leaveRoom = () => {
    wsRef.current?.close();
    localStorage.removeItem(STORAGE_TOKEN);
    localStorage.removeItem(STORAGE_ROOM);
    localStorage.removeItem(STORAGE_INVITE);
    setToken(null);
    setRoomId(null);
    setInviteCode(null);
    setView(null);
    setLobby(null);
    resetHud();
    lastMatchIdRef.current = null;
    seenFeedIdsRef.current.clear();
    centeredOnceRef.current = false;
  };

  const tileMap = useMemo(() => new Map<string, TileView>((view?.tiles ?? []).map((t) => [tileKey(t.q, t.r), t])), [view]);
  const tileAt = (c: Coord | null) => (c ? tileMap.get(tileKey(c[0], c[1])) ?? null : null);
  const selectedUnit = view?.units.find((u) => u.id === selectedUnitId) ?? null;
  const selectedCity = view?.cities.find((c) => c.id === selectedCityId) ?? null;
  const ownUnit = view && selectedUnit?.owner === view.mySeatId ? selectedUnit : null;
  const locked = !view || view.self.ready || view.paused || view.phase !== 'active' || !view.self.alive;

  // На узком экране панели занимают низ, поэтому нужная клетка встаёт выше центра
  const lift = viewport.w < 820 ? viewport.h * 0.14 : 0;

  const jumpTo = useCallback((coord: Coord, color = '#ffe9a0') => {
    const p = axialToPixel(coord[0], coord[1]);
    setCamera((c) => ({ ...c, x: p.x, y: p.y + lift / c.zoom }));
    setFocusPulse({ id: pulseCounterRef.current++, coord, color });
  }, [setCamera, lift]);

  /** Двигает камеру, только если клетка у края или под панелями: лишние рывки утомляют. */
  const reveal = useCallback((coord: Coord) => {
    const p = axialToPixel(coord[0], coord[1]);
    setCamera((c) => {
      const sx = (p.x - c.x) * c.zoom, sy = (p.y - c.y) * c.zoom + lift;
      return Math.abs(sx) < viewport.w * 0.27 && Math.abs(sy) < viewport.h * 0.24 ? c : { ...c, x: p.x, y: p.y + lift / c.zoom };
    });
  }, [setCamera, viewport, lift]);

  const clearModes = () => {
    setMoveMode(false);
    setCityShotMode(false);
    setTouchTarget(null);
  };
  const selectUnit = useCallback((u: UnitView) => {
    setSelectedUnitId(u.id);
    setSelectedCityId(null);
    setSelectedTile([u.q, u.r]);
    setMoveMode(false);
    setCityShotMode(false);
    setTouchTarget(null);
    orderedUnitRef.current = null;
    reveal([u.q, u.r]);
  }, [reveal]);
  const openCity = useCallback((c: { id: string; q: number; r: number }) => {
    setAsked((s) => new Set(s).add(`city:${c.id}`));
    setSelectedCityId(c.id);
    setSelectedUnitId(null);
    setSelectedTile([c.q, c.r]);
    setMoveMode(false);
    setCityShotMode(false);
    setTouchTarget(null);
    setModal(null);
    // Панель города занимает правый край, поэтому город ставим левее центра
    const p = axialToPixel(c.q, c.r);
    setCamera((cam) => ({ ...cam, x: p.x + (lift ? 0 : Math.min(230, viewport.w * 0.16)) / cam.zoom, y: p.y + (lift * 2.3) / cam.zoom }));
  }, [setCamera, viewport.w, lift]);
  const deselect = useCallback(() => {
    setSelectedUnitId(null);
    setSelectedCityId(null);
    setSelectedTile(null);
    clearModes();
  }, []);
  const openModal = (m: ModalId) => {
    sfx.click();
    setJournalOpen(false);
    setModal((cur) => (cur === m ? null : m));
  };
  const markAsked = (key: string) => setAsked((s) => new Set(s).add(key));

  const nextUnit = useCallback(() => {
    if (!awaiting.length) return false;
    const i = awaiting.findIndex((u) => u.id === selectedUnitId);
    selectUnit(awaiting[(i + 1) % awaiting.length]!);
    return true;
  }, [awaiting, selectedUnitId, selectUnit]);

  // После приказа выбор сам переходит к следующему отряду, который ждёт
  useEffect(() => {
    const id = orderedUnitRef.current;
    if (!id || id !== selectedUnitId || awaitingIds.has(id) || locked) return;
    const timer = window.setTimeout(() => {
      if (orderedUnitRef.current !== id) return;
      orderedUnitRef.current = null;
      if (awaiting[0]) selectUnit(awaiting[0]);
    }, 550);
    return () => window.clearTimeout(timer);
  }, [view, awaiting, awaitingIds, selectedUnitId, selectUnit, locked]);

  // Новый ход начинается с отряда, которому нужен приказ
  const greetedTurn = useRef(0);
  useEffect(() => {
    if (!view || locked || greetedTurn.current === view.turn) return;
    greetedTurn.current = view.turn;
    if (modal || selectedCityId || (selectedUnitId && awaitingIds.has(selectedUnitId))) return;
    const first = awaiting[0];
    if (first) selectUnit(first);
  }, [view, locked, modal, selectedCityId, selectedUnitId, awaiting, awaitingIds, selectUnit]);

  // ——— Приказы отрядам ———
  const issue = (u: UnitView, cmd: CommandInput) => {
    orderedUnitRef.current = u.id;
    return send(cmd);
  };
  const moveTo = (u: UnitView, to: Coord): boolean => {
    if (!view) return false;
    const path = previewUnitPath(view, tileMap, u, to);
    if (!path.length) {
      const t = tileAt(to);
      const owner = view.seats.find((s) => s.id === t?.ownerSeat);
      sfx.error();
      showToast(
        !t || t.state === 'hidden' ? 'Туда ещё нельзя проложить путь: место не разведано'
        : owner && owner.id !== view.mySeatId && owner.relation !== 'war' ? 'Граница закрыта: нужны открытые границы или война'
        : t.terrain === 'mountain' ? 'Горы непроходимы'
        : t.terrain === 'coast' || t.terrain === 'ocean' ? 'По воде отряды пойдут после технологии «Навигация»'
        : 'Пути туда нет',
      );
      return false;
    }
    sfx.move();
    setRoute(u.id, path[path.length - 1]!.turnNum > 1 || u.moves <= 0 ? to : null);
    if (u.moves > 0) issue(u, { type: 'MOVE_PATH', unit: u.id, revision: u.revision, to });
    else showToast('Отряд пойдёт на следующем ходу');
    setSelectedTile(to);
    return true;
  };
  const attack = (u: UnitView, coord: Coord, kind: 'unit' | 'city', id: string, revision: number) => {
    if (u.ranged > 0) sfx.ranged();
    else sfx.attack();
    setRoute(u.id, null);
    issue(u, { type: 'ATTACK', unit: u.id, revision: u.revision, targetKind: kind, targetId: id, targetRevision: revision });
    setSelectedTile(coord);
  };
  /** Приказ по клетке: идти, атаковать или подойти к врагу. */
  const orderTo = (u: UnitView, coord: Coord) => {
    if (!view) return;
    if (locked) {
      showToast(view.paused ? 'Партия на паузе' : 'Ход завершён. Отмените готовность, чтобы отдавать приказы');
      return;
    }
    if (u.q === coord[0] && u.r === coord[1]) return;
    const enemy = view.units.filter((x) => x.q === coord[0] && x.r === coord[1] && x.owner !== view.mySeatId).sort((a, b) => Number(a.civilian) - Number(b.civilian))[0];
    const city = tileAt(coord)?.city;
    const target = city && city.owner !== view.mySeatId ? { kind: 'city' as const, id: city.id, owner: city.owner, revision: 0 }
      : enemy ? { kind: 'unit' as const, id: enemy.id, owner: enemy.owner, revision: enemy.revision } : null;
    if (!target || u.civilian) {
      moveTo(u, coord);
      return;
    }
    if (view.seats.find((s) => s.id === target.owner)?.relation !== 'war') {
      setWarTarget({ seat: target.owner, unit: u, coord });
      return;
    }
    const f = previewCombatForecast(view, tileMap, u, target.kind, target.id);
    if (f?.canAttack) {
      attack(u, coord, target.kind, target.id, target.revision);
      return;
    }
    if (f?.reason !== 'Вне дальности') {
      sfx.error();
      showToast(f?.reason ?? 'Атаковать нельзя');
      return;
    }
    // Далеко: подходим на ближайшую клетку, с которой достанем
    const reach = Math.max(1, u.ranged > 0 ? u.range : 1);
    let best: { to: Coord; cost: number } | null = null;
    const ring = reach > 1 ? view.tiles.map((t): Coord => [t.q, t.r]).filter((c) => hexDist(c, coord) === reach) : HEX_DIRS.map(([dq, dr]): Coord => [coord[0] + dq, coord[1] + dr]);
    for (const c of ring) {
      if (view.units.some((x) => x.q === c[0] && x.r === c[1] && !x.civilian)) continue;
      const path = previewUnitPath(view, tileMap, u, c);
      if (path.length && (!best || path.length < best.cost)) best = { to: c, cost: path.length };
    }
    if (best && moveTo(u, best.to)) showToast('Подходим к врагу');
    else if (!best) showToast('К врагу не подобраться');
  };

  const unitActions: UnitActions = {
    move: () => { sfx.click(); setMoveMode((m) => !m); },
    cancelRoute: () => { if (ownUnit) { sfx.click(); setRoute(ownUnit.id, null); } },
    fortify: () => {
      if (!ownUnit) return;
      sfx.fortify();
      setRoute(ownUnit.id, null);
      issue(ownUnit, { type: 'FORTIFY', unit: ownUnit.id, revision: ownUnit.revision });
    },
    explore: () => {
      if (!ownUnit) return;
      sfx.click();
      setRoute(ownUnit.id, null);
      issue(ownUnit, { type: 'AUTO_EXPLORE', unit: ownUnit.id, revision: ownUnit.revision, enabled: !ownUnit.autoExplore });
    },
    skip: () => {
      if (!ownUnit) return;
      sfx.click();
      issue(ownUnit, { type: 'SKIP', unit: ownUnit.id, revision: ownUnit.revision });
    },
    sleep: () => {
      if (!ownUnit) return;
      sfx.click();
      const on = !orders.sleeping.has(ownUnit.id);
      orders.setSleeping(ownUnit.id, on);
      if (on) orderedUnitRef.current = ownUnit.id;
    },
    found: () => {
      if (!ownUnit) return;
      sfx.found();
      send({ type: 'FOUND', unit: ownUnit.id, revision: ownUnit.revision });
    },
    upgrade: (to) => { if (ownUnit) { sfx.coin(); send({ type: 'UPGRADE', unit: ownUnit.id, revision: ownUnit.revision, targetType: to }); } },
    disband: () => { if (ownUnit) { sfx.click(); send({ type: 'DISBAND', unit: ownUnit.id, revision: ownUnit.revision }); } },
    center: () => { if (selectedUnit) jumpTo([selectedUnit.q, selectedUnit.r]); },
    close: deselect,
    diplomacy: () => openModal('diplomacy'),
  };

  const shoot = (coord: Coord): boolean => {
    if (!view || !selectedCity?.canShoot || locked) return false;
    const target = getCityEnemiesInRange(view, selectedCity).find((u) => u.q === coord[0] && u.r === coord[1]);
    if (!target) return false;
    sfx.cityShot();
    send({ type: 'CITY_SHOT', city: selectedCity.id, targetUnit: target.id, targetRevision: target.revision });
    setCityShotMode(false);
    return true;
  };

  // ——— Клики по карте ———
  const handleTileClick = (coord: Coord, touch: boolean) => {
    if (!view) return;
    const t = tileAt(coord);
    if (cityShotMode) {
      if (!shoot(coord)) { setCityShotMode(false); showToast('Прицел отменён'); }
      return;
    }
    if (moveMode && ownUnit) {
      setMoveMode(false);
      orderTo(ownUnit, coord);
      return;
    }
    if (!t || t.state === 'hidden') { deselect(); return; }
    const here = view.units.filter((u) => u.q === coord[0] && u.r === coord[1]);
    const mine = here.filter((u) => u.owner === view.mySeatId);
    const city = view.cities.find((c) => c.q === coord[0] && c.r === coord[1]);

    // Касание: первое показывает путь и прогноз боя, второе по той же клетке подтверждает
    if (touch && ownUnit && !mine.length && !city && !locked) {
      if (touchTarget && tileKey(...touchTarget) === tileKey(...coord)) {
        setTouchTarget(null);
        orderTo(ownUnit, coord);
        return;
      }
      if (previewUnitPath(view, tileMap, ownUnit, coord).length || here.length || t.city) {
        sfx.click();
        setTouchTarget(coord);
        return;
      }
    }
    sfx.click();
    setTouchTarget(null);
    // Город и отряды на одной клетке перебираются повторными кликами
    const stack = [...mine.filter((u) => awaitingIds.has(u.id)), ...(city ? [city] : []), ...mine.filter((u) => !awaitingIds.has(u.id))];
    if (stack.length) {
      const pick = stack[(stack.findIndex((x) => x.id === selectedUnitId || x.id === selectedCityId) + 1) % stack.length]!;
      if ('netFood' in pick) openCity(pick);
      else {
        selectUnit(pick);
      }
      return;
    }
    setSelectedTile(coord);
    setSelectedUnitId(!t.city && here[0] ? here[0].id : null);
    // Клетки рядом с открытым городом настраиваются, не закрывая его
    if (!selectedCity || here.length || hexDist([selectedCity.q, selectedCity.r], coord) > 3) setSelectedCityId(null);
  };

  const handleTileRightClick = (coord: Coord) => {
    setMoveMode(false);
    if (ownUnit) orderTo(ownUnit, coord);
    else if (selectedCity) {
      if (!shoot(coord)) setCityShotMode(false);
    } else deselect();
  };

  const confirmWar = () => {
    if (!view || !warTarget) return;
    const { seat, unit, coord } = warTarget;
    setWarTarget(null);
    sfx.attack();
    send({ type: 'WAR', targetSeat: seat });
    const city = tileAt(coord)?.city;
    const enemy = view.units.find((x) => x.q === coord[0] && x.r === coord[1] && x.owner === seat);
    if (hexDist([unit.q, unit.r], coord) > Math.max(1, unit.range) || unit.moves <= 0) return;
    if (city?.owner === seat) attack(unit, coord, 'city', city.id, 0);
    else if (enemy) attack(unit, coord, 'unit', enemy.id, enemy.revision);
  };

  const endTurn = () => {
    sfx.click();
    send({ type: 'READY', value: true });
    setMoveMode(false);
    setModal(null);
  };

  /** Все незавершённые дела по порядку важности. Первое уходит на главную кнопку, остальные стоят кружками над ней. */
  const todos = ((): PrimaryAction[] => {
    if (!view || view.phase === 'ended' || view.paused || !view.self.alive || view.self.ready) return [];
    const list: PrimaryAction[] = [];
    const todo = (id: string, label: string, hint: string, icon: string, run: () => void) => list.push({ id, label, hint, icon, tone: 'todo', run: () => { sfx.click(); run(); } });
    if (!view.self.course) todo('course', 'Выбрать курс', 'Бесплатный бонус на всю партию', 'scroll', () => openModal('policy'));
    if (!view.self.currentTech && view.self.techs.length < TECHS.length) todo('tech', 'Выбрать исследование', 'Сейчас наука простаивает', 'science', () => openModal('tech'));
    const shooter = view.cities.find((c) => c.canShoot && !asked.has(`shot:${c.id}`) && getCityEnemiesInRange(view, c).length > 0);
    if (shooter) todo('shot', 'Обстрелять врага', `Город ${shooter.name}`, 'target', () => { markAsked(`shot:${shooter.id}`); openCity(shooter); setCityShotMode(true); });
    const promo = view.units.find((u) => u.owner === view.mySeatId && u.promotionsReady > 0 && !asked.has(`promo:${u.id}`));
    if (promo) todo('promo', 'Повысить отряд', promo.displayName, 'promote', () => { markAsked(`promo:${promo.id}`); selectUnit(promo); });
    if (view.self.cultureStored >= view.self.nextPolicyCost && !asked.has('policy') && Object.values(view.self.policies).reduce((a, b) => a + b, 0) < 15) {
      todo('policy', 'Принять черту', 'Накопилась культура', 'culture', () => { markAsked('policy'); openModal('policy'); });
    }
    const deal = view.deals.find((d) => d.state === 'pending' && d.toSeat === view.mySeatId && !asked.has(`deal:${d.id}`));
    if (deal) todo('deal', 'Ответить на сделку', view.seats.find((s) => s.id === deal.fromSeat)?.displayName ?? '', 'deal', () => { markAsked(`deal:${deal.id}`); openModal('diplomacy'); });
    for (const c of view.cities) {
      if (!c.queue.length && !orders.autoCities.has(c.id) && !asked.has(`city:${c.id}`)) todo('city', 'Выбрать постройку', `Город ${c.name}`, 'production', () => openCity(c));
    }
    for (const u of awaiting) todo('unit', 'Отряд ждёт приказа', u.displayName, u.type, () => selectUnit(u));
    return list;
  })();

  /** Главная кнопка: сначала ведёт по незавершённым делам, затем закрывает ход. */
  const primary = ((): PrimaryAction => {
    if (!view) return { id: 'none', label: '', icon: 'skip', tone: 'wait', run: () => {} };
    if (view.phase === 'ended') return { id: 'ended', label: 'Партия окончена', icon: 'trophy', tone: 'wait', run: () => {} };
    if (view.paused) return { id: 'resume', label: 'Продолжить партию', hint: 'Сейчас пауза', icon: 'skip', tone: 'pause', run: () => send({ type: 'PAUSE', paused: false }) };
    if (!view.self.alive) return { id: 'observe', label: 'Наблюдение', icon: 'explore', tone: 'wait', run: () => {} };
    if (view.self.ready) {
      const alive = view.seats.filter((s) => s.alive);
      return { id: 'waiting', label: 'Ждём соперников', hint: `Готовы ${alive.filter((s) => s.ready).length} из ${alive.length}. Нажмите, чтобы вернуться`, icon: 'sleep', tone: 'wait', run: () => { sfx.click(); cancelledReadyRef.current = true; send({ type: 'READY', value: false }); } };
    }
    if (todos[0]?.id === 'unit') return { ...todos[0], hint: awaiting.length > 1 ? `Осталось отрядов: ${awaiting.length}` : todos[0].hint!, run: () => { sfx.click(); nextUnit(); } };
    if (todos[0]) return todos[0];
    return { id: 'end', label: 'Завершить ход', hint: 'Все дела сделаны', icon: 'skip', tone: 'end', run: endTurn };
  })();

  const unitDot = todos.findIndex((t) => t.id === 'unit');
  const dots: Todo[] = todos.map((t, i) => ({
    key: `${t.id}:${i}`, icon: t.icon, label: `${t.label}. ${t.hint}`, run: t.run,
    active: t.id === 'unit' && unitDot === 0 ? awaiting[i]?.id === selectedUnitId : i === 0,
  }));

  // ——— Клавиатура ———
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e) => {
    const el = e.target as HTMLElement | null;
    if (!view || e.ctrlKey || e.metaKey || e.altKey) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName ?? '') && e.key !== 'Escape') return;
    if (e.key === 'Escape') {
      if (warTarget) setWarTarget(null);
      else if (modal) setModal(null);
      else if (moveMode || cityShotMode || touchTarget) clearModes();
      else if (journalOpen) setJournalOpen(false);
      else deselect();
      return;
    }
    if (modal || warTarget || view.phase !== 'active') return;
    const run = (fn: () => void) => { e.preventDefault(); fn(); };
    if (e.key === 'Tab' && (el === document.body || el?.tagName === 'CANVAS' || !el)) {
      run(() => { if (!nextUnit()) showToast('Все отряды получили приказы'); });
      return;
    }
    if (e.key === 'Enter') {
      // Кнопка под фокусом нажмётся сама
      if (el?.tagName === 'BUTTON' && el.matches(':focus-visible') && !e.shiftKey) return;
      run(() => { if (e.shiftKey && !locked) endTurn(); else primary.run(); });
      return;
    }
    if (e.repeat) return;
    switch (e.code) {
      case 'KeyC': run(() => { const t = selectedUnit ?? selectedCity ?? view.cities[0]; if (t) jumpTo([t.q, t.r]); }); return;
      case 'KeyG': run(() => { const c = view.cities.find((x) => x.isCapital) ?? view.cities[0]; if (c) openCity(c); }); return;
      case 'KeyY': run(() => setPrefs((p) => ({ ...p, layers: { ...p.layers, yields: !p.layers.yields } }))); return;
      case 'KeyT': run(() => openModal('tech')); return;
      case 'KeyL': run(() => { setJournalOpen((o) => !o); setUnread(0); }); return;
    }
    if (!ownUnit || locked) return;
    switch (e.code) {
      case 'KeyM': if (ownUnit.moves > 0) run(unitActions.move); break;
      case 'KeyF':
      case 'KeyH': run(ownUnit.civilian ? unitActions.sleep : unitActions.fortify); break;
      case 'KeyE': if (!ownUnit.civilian) run(unitActions.explore); break;
      case 'KeyB': if (ownUnit.type === 'settler') run(unitActions.found); break;
      case 'Space': if (ownUnit.moves > 0) run(unitActions.skip); break;
      case 'KeyU': {
        const to = UNIT_TYPES[ownUnit.type as UnitTypeId]?.upgradesTo.find((t) => { const d = UNIT_TYPES[t]; return !d.tech || view.self.techs.includes(d.tech); });
        if (to) run(() => unitActions.upgrade(to));
      }
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyHandler.current(e);
    // Клик мышью не должен оставлять фокус на кнопке, иначе Пробел и Tab уходят ей
    const blur = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') window.setTimeout(() => { const a = document.activeElement; if (a instanceof HTMLButtonElement) a.blur(); });
    };
    window.addEventListener('keydown', on);
    window.addEventListener('pointerup', blur);
    return () => {
      window.removeEventListener('keydown', on);
      window.removeEventListener('pointerup', blur);
    };
  }, []);

  // Плавный сдвиг камеры: WASD и стрелки, в любой раскладке
  const panEnabled = Boolean(view) && !modal && !warTarget;
  useEffect(() => {
    if (!panEnabled) return;
    const dirs: Record<string, [number, number]> = {
      KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
    };
    const held = new Set<string>();
    let raf = 0;
    let last = 0;
    const tick = (ts: number) => {
      const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
      last = ts;
      let dx = 0, dy = 0;
      for (const k of held) { dx += dirs[k]![0]; dy += dirs[k]![1]; }
      const len = Math.hypot(dx, dy);
      if (len) setCamera((c) => ({ ...c, x: c.x + (dx / len) * (760 / c.zoom) * dt, y: c.y + (dy / len) * (760 / c.zoom) * dt }));
      raf = held.size ? requestAnimationFrame(tick) : 0;
    };
    const down = (e: KeyboardEvent) => {
      if (!dirs[e.code] || e.ctrlKey || e.metaKey || e.altKey) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement | null)?.tagName ?? '')) return;
      if (e.code.startsWith('Arrow')) e.preventDefault();
      held.add(e.code);
      if (!raf) { last = 0; raf = requestAnimationFrame(tick); }
    };
    const up = (e: KeyboardEvent) => held.delete(e.code);
    const stop = () => held.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', stop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', stop);
    };
  }, [panEnabled, setCamera]);

  const hasCitySite = useMemo(() => Boolean(view && ownUnit?.type === 'settler' && suggestCitySites(view, tileMap, ownUnit).length), [view, ownUnit, tileMap]);
  const aim = touchTarget ?? hoveredTile;
  const forecast = useMemo(() => {
    if (!view || !ownUnit || ownUnit.civilian || !aim) return null;
    const t = tileMap.get(tileKey(aim[0], aim[1]));
    const enemy = view.units.find((u) => u.q === aim[0] && u.r === aim[1] && u.owner !== view.mySeatId);
    const f = t?.city && t.city.owner !== view.mySeatId ? previewCombatForecast(view, tileMap, ownUnit, 'city', t.city.id)
      : enemy ? previewCombatForecast(view, tileMap, ownUnit, 'unit', enemy.id) : null;
    // С мирной державой вместо прогноза нужна обычная подсказка о клетке
    return f && (f.reason !== 'Нужна война' || touchTarget) ? f : null;
  }, [view, ownUnit, aim, touchTarget, tileMap]);

  // --- SCREEN 1: Entry Form (Warm Illuminated Parchment Atlas) ---
  if (!token) {
    return (
      <EntryFolioScreen
        playerName={playerName}
        setPlayerName={setPlayerName}
        pickedNation={pickedNation}
        setPickedNation={setPickedNation}
        botCount={botCount}
        setBotCount={setBotCount}
        maxTurns={maxTurns}
        setMaxTurns={setMaxTurns}
        seed={seed}
        setSeed={setSeed}
        modifiers={modifiers}
        setModifiers={setModifiers}
        joinRoomId={joinRoomId}
        setJoinRoomId={setJoinRoomId}
        joinInvite={joinInvite}
        setJoinInvite={setJoinInvite}
        busy={busy}
        entryError={entryError}
        onCreateRoom={createRoom}
        onJoinExisting={joinExisting}
      />
    );
  }

  // --- SCREEN 2: Custom Lobby (Warm Parchment Atlas) ---
  if (lobby && !view) {
    const shareUrl = `${window.location.origin}/?room=${lobby.roomId}${inviteCode ? `&invite=${inviteCode}` : ''}`;
    return (
      <CustomLobbyScreen
        lobby={lobby}
        mySeatId={mySeatId}
        inviteCode={inviteCode}
        connected={connected}
        toast={toast}
        onSelectNation={(nationId) => wsRef.current?.send({ kind: 'LOBBY_SELECT_NATION', nation: nationId })}
        onConfig={(patch) => wsRef.current?.send({ kind: 'LOBBY_CONFIG', ...patch })}
        onToggleReady={(ready) => wsRef.current?.send({ kind: 'LOBBY_SET_READY', ready })}
        onStart={() => wsRef.current?.send({ kind: 'LOBBY_START' })}
        onLeave={leaveRoom}
        onCopyLink={() => {
          void navigator.clipboard?.writeText(shareUrl);
          showToast('Ссылка скопирована');
        }}
      />
    );
  }

  if (!view) {
    return (
      <div className="lobby-page">
        <div className="lobby-card small">
          <h2>Готовим карту…</h2>
          <button className="btn" onClick={leaveRoom}>Вернуться в меню</button>
        </div>
      </div>
    );
  }

  const tile = tileAt(selectedTile);
  const foreignCity = tile?.city && tile.city.owner !== view.mySeatId && !selectedUnit ? tile : null;
  const showTile = tile && tile.state !== 'hidden' && !tile.city && !selectedUnit;
  const shotTarget = cityShotMode && selectedCity && aim ? getCityEnemiesInRange(view, selectedCity).find((u) => u.q === aim[0] && u.r === aim[1]) : undefined;
  const claim = view.phase !== 'ended' ? view.victoryClaims[0] : undefined;
  const settler = view.units.find((u) => u.owner === view.mySeatId && u.type === 'settler');
  const scout = view.units.find((u) => u.owner === view.mySeatId && u.type === 'scout') ?? view.units.find((u) => u.owner === view.mySeatId && !u.civilian);

  return (
    <>
      <HexMapCanvas
        view={view}
        selectedTile={selectedTile}
        selectedUnitId={selectedUnitId}
        selectedCityId={selectedCityId}
        hoveredTile={aim}
        cityShotMode={cityShotMode}
        moveMode={moveMode}
        awaitingUnits={awaitingIds}
        routes={routes}
        focusPulse={focusPulse}
        layers={prefs.layers}
        camera={camera}
        onCameraChange={setCamera}
        onViewportSize={(w, h) => setViewport({ w, h })}
        onTileClick={handleTileClick}
        onTileRightClick={handleTileRightClick}
        onTileHover={setHoveredTile}
      />
      <MapHover view={view} tile={tileAt(hoveredTile)} forecast={touchTarget ? null : forecast} shotDamage={shotTarget && selectedCity ? previewCityShotDamage(view, tileMap, selectedCity, shotTarget) : null} enabled={!modal} />

      <div className={`hud ${selectedCity ? 'with-city' : ''}`} style={{ zoom: prefs.scale, ['--z' as string]: prefs.scale }}>
        <TopHud view={view} modal={modal} journalOpen={journalOpen} unread={unread} pendingDeals={view.deals.filter((d) => d.state === 'pending' && d.toSeat === view.mySeatId).length} onOpen={openModal} onJournal={() => { sfx.click(); setJournalOpen((o) => !o); setUnread(0); }} />

        <div className="banners">
          {!connected && <div className="panel banner bad">Связь потеряна, переподключаемся…</div>}
          {claim && <div className="panel banner bad"><b>{NATION_BY_ID[claim.nation as NationId]?.name}</b> близка к победе: {VICTORY_LABELS[claim.kind] ?? claim.kind}, город {claim.cityName}</div>}
          {cityShotMode && <div className="panel banner">Выберите врага в двух клетках от города. Esc отменит</div>}
          {moveMode && <div className="panel banner">Выберите клетку, куда идти. Esc отменит</div>}
          {turnBanner !== null && <div className="panel banner turn">Ход {turnBanner}</div>}
          {celebration && !modal && <Celebration item={celebration} onClose={closeCelebration} />}
        </div>

        {!selectedCity && !celebration && (
          <Advisor
            view={view}
            routesActive={routes.size > 0}
            actions={{
              course: () => openModal('policy'),
              tech: () => openModal('tech'),
              city: () => view.cities[0] && openCity(view.cities[0]),
              scout: () => { if (scout) { selectUnit(scout); showToast('Нажмите «Разведка», и отряд пойдёт открывать карту сам'); } },
              settle: () => {
                if (settler) { selectUnit(settler); showToast('Зелёные знаки на карте: хорошие места. Отправьте туда поселенцев и нажмите «Основать»'); }
                else if (view.cities[0]) openCity(view.cities[0]);
              },
              improve: () => {
                const best = view.tiles.filter((t) => t.ownerSeat === view.mySeatId && !t.improvement && !t.city && t.workedByCity).sort((a, b) => Number(Boolean(b.resource)) - Number(Boolean(a.resource)))[0];
                if (best) { deselect(); setSelectedTile([best.q, best.r]); jumpTo([best.q, best.r]); }
              },
            }}
          />
        )}

        {journalOpen
          ? <Journal view={view} onJump={(c) => { sfx.click(); jumpTo(c); }} onClose={() => setJournalOpen(false)} />
          : <NoticeStack notices={notices} onOpen={(n) => { sfx.click(); if (n.coord) jumpTo(n.coord, n.tone === 'war' ? '#ff7a66' : '#ffe9a0'); else setJournalOpen(true); setNotices((c) => c.filter((x) => x.id !== n.id)); }} onDismiss={(id) => setNotices((c) => c.filter((x) => x.id !== id))} onClear={() => setNotices([])} />}

        {selectedCity && (
          <CityPanel
            key={selectedCity.id}
            view={view}
            city={selectedCity}
            auto={orders.autoCities.has(selectedCity.id)}
            shotMode={cityShotMode}
            enemies={getCityEnemiesInRange(view, selectedCity).length}
            onAuto={(on) => orders.setAutoCity(selectedCity.id, on)}
            onShot={() => setCityShotMode((m) => !m)}
            onSelect={openCity}
            onClose={deselect}
            send={send}
          />
        )}

        <div className="bottom">
          <div className="bottom-left">
            {touchTarget && forecast && ownUnit && (
              <Forecast f={forecast} onCancel={() => setTouchTarget(null)} onAttack={() => { const to = touchTarget; setTouchTarget(null); orderTo(ownUnit, to); }} />
            )}
            {selectedUnit && (
              <UnitPanel
                view={view}
                unit={selectedUnit}
                moveMode={moveMode}
                route={routes.get(selectedUnit.id)}
                sleeping={orders.sleeping.has(selectedUnit.id)}
                siteFound={selectedUnit.type === 'settler' && hasCitySite}
                settle={selectedUnit.type === 'settler' ? previewSettleInfo(view, tileMap, selectedUnit.q, selectedUnit.r) : null}
                touchHint={touchTarget ? 'Нажмите на ту же клетку ещё раз, чтобы подтвердить' : null}
                actions={unitActions}
                send={send}
              />
            )}
            {foreignCity && <ForeignCityPanel view={view} tile={foreignCity} onClose={deselect} onDiplomacy={() => openModal('diplomacy')} />}
            {showTile && <TilePanel view={view} tile={tile} selectedCity={selectedCity} onClose={() => setSelectedTile(selectedCity ? [selectedCity.q, selectedCity.r] : null)} onDiplomacy={() => openModal('diplomacy')} send={send} />}
          </div>

          <TurnDock
            view={view}
            camera={camera}
            viewport={viewport}
            layers={prefs.layers}
            action={primary}
            todos={dots}
            canEndEarly={primary.tone === 'todo'}
            onCamera={setCamera}
            onLayers={(fn) => setPrefs((p) => ({ ...p, layers: fn(p.layers) }))}
            onEndTurn={endTurn}
          />
        </div>
      </div>

      {toast && <div className="toast" role="alert">{toast}</div>}
      {view.self.goldenAgeTurns > 0 && <div className="golden-age-vignette" />}
      <HudTips />

      <div style={{ zoom: prefs.scale, ['--z' as string]: prefs.scale }}>
        <GameModals
          modal={modal}
          view={view}
          soundEnabled={prefs.sound}
          hudScale={prefs.scale}
          onToggleSound={(sound) => setPrefs((p) => ({ ...p, sound }))}
          onHudScale={(scale) => setPrefs((p) => ({ ...p, scale }))}
          onClose={() => setModal(null)}
          onTab={setModal}
          onSend={send}
          onSelectUnit={(id) => { const u = view.units.find((x) => x.id === id); if (u) { setModal(null); selectUnit(u); } }}
          onSelectCity={(id) => { const c = view.cities.find((x) => x.id === id); if (c) openCity(c); }}
          onLeaveRoom={leaveRoom}
        />
        {warTarget && <WarDialog view={view} seatId={warTarget.seat} onConfirm={confirmWar} onCancel={() => setWarTarget(null)} />}
        {!view.self.alive && view.phase !== 'ended' && !observing && <DefeatDialog view={view} onHide={() => setObserving(true)} send={send} />}
        {view.phase === 'ended' && view.result && <ResultDialog view={view} onLeave={leaveRoom} />}
      </div>
    </>
  );
}
