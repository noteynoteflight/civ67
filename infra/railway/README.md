# Railway Deployment · Века

Один сервис, одна реплика, `Dockerfile` в корне репозитория.

## Параметры
- **Volume**: `/data` (постоянный том для SQLite)
- **Переменные среды**:
  - `VEKA_DB_PATH=/data/veka.sqlite` (опционально, подхватывается автоматически при наличии `/data`)
  - `PORT` — задаётся Railway автоматически; сервер слушает `0.0.0.0:${PORT}`
- **Healthcheck**: `GET /healthz` (проверяет доступность SQLite и возвращает `200`)
- **WebSocket**: `wss://<domain>/ws?token=<resumeToken>` на том же домене
