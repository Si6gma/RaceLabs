# RaceLabs

Live telemetry, lap recording and lap comparison for F1 23, self-hosted and viewed in the browser.

## Architecture

```
F1 23 UDP telemetry (port 20777)
        ↓
UDP receiver → decoder → telemetry pipeline
        ├─→ WebSocket (msgpack) → live dashboard
        ├─→ lap recorder ──────→ PostgreSQL / TimescaleDB ← CSV import
        ├─→ sector and DRS zone learners ──↑
        └─→ race lights → Home Assistant (optional)
```

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Zustand, HTML5 Canvas
- **Backend:** Python 3.11, FastAPI, SQLAlchemy (async), PostgreSQL with TimescaleDB
- **Infrastructure:** Docker Compose, NGINX

## Features

- **Live:** track map with the whole grid, driver inputs, tyres, ERS, timing tower with sector colours
  and gaps, and a telemetry trace of the current lap. Any car in the session can be viewed.
- **Recording:** press REC and every completed lap is saved, along with every car's laps and positions.
  In time trial the ghosts' laps are recorded too. The switch survives restarts.
- **Recorded:** sessions grouped by race week, with up to six laps overlaid. Shows delta, segment times,
  corner speeds and braking points, and results for the grid.
- **Replay:** play a recorded session back through the live page.
- **CSV:** import laps from a CSV file and export any session.
- **Race lights:** flags, sector colours and session events on two lamps through Home Assistant.

## Quick Start

You need Docker with Docker Compose, and F1 23.

### Run with Docker

```bash
docker compose up -d
```

- App: http://localhost (or http://localhost:3000 without the proxy)
- Backend API: http://localhost:8000

### Configure the game

In Settings → Telemetry Settings, turn UDP telemetry on, set the IP to the machine running RaceLabs,
the port to `20777` and the format to `2023`. The decoder follows the F1 23 packet layout
(see `DataOutput Guide.md`), so other formats are not read correctly.

### Settings

| Variable | Where | Purpose |
|----------|-------|---------|
| `CONTROL_KEY` | `.env` | When set, recording, lights, imports, renames and deletes need this key, entered on the Config page. **Without it, anyone who can reach the server can make changes.** |
| `HA_TOKEN` | `.env.lights` | Home Assistant token. Race lights stay off without it. |
| `HA_LIGHT_LEFT`, `HA_LIGHT_RIGHT` | `.env.lights` | The two light entities. |

PostgreSQL is published on this machine only (`127.0.0.1:5432`).

### Development

The backend needs a TimescaleDB database, which `docker compose up -d postgres` provides.

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

```bash
cd frontend
npm install
npm run dev
```

The dev server sends API calls to `http://localhost:8000`. Set `VITE_PROXY_TARGET` in
`frontend/.env.local` to use another backend.

### Checks

```bash
cd backend && python -m unittest discover -s tests -t .
cd frontend && npm run lint && npm run build
```

### Deployment

`systemd/` holds a timer that runs `scripts/auto-deploy.sh` every 2 minutes. It pulls `main` and rebuilds
the containers when there are new commits, so a push to `main` goes live.

## License

MIT
