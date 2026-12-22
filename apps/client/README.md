# @veka/client

Браузерный клиент. React управляет панелями, Canvas 2D рисует карту. Хранить только доступное игроку представление.

Каталоги модуля

- src/map
- src/ui
- src/network
- src/state
- public/assets/terrain
- public/assets/units
- public/assets/icons

## Устройство интерфейса
- `src/App.tsx` — соединение, выбор, приказы, клавиши и главная кнопка хода.
- `src/state/useUnitOrders.ts` — приказы дольше одного хода: дальний маршрут, сон мирного отряда, город под управлением советника. Хранятся в браузере и превращаются в обычные команды `MOVE_PATH`.
- `src/ui/hud/` — панели поверх карты. `src/ui/GameModals.tsx` — окна разделов. Стили партии в `src/hud.css`, входа и лобби в `src/styles.css`.
- `src/map/terrainPainter.ts` — рельеф, ресурсы, улучшения и города на отдельном кешируемом слое. `src/map/HexMapCanvas.tsx` — отряды, маршруты, эффекты и ввод.

## Значки
`src/ui/gameIconPaths.ts` содержит контуры с [game-icons.net](https://game-icons.net), авторы Lorc, Delapouite и другие, лицензия [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Указание авторов есть в справке игры.
