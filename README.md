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
- **Race lights:** flags, sector colours and session events on two lamps through Home Assistant. See [docs/race-lights.md](docs/race-lights.md).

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

Compose reads these from two untracked files in the repo root, and sets the rest itself:

| Variable | File | Purpose |
|----------|------|---------|
| `CONTROL_KEY` | `.env` | When set, recording, lights, imports, renames and deletes need this key, entered on the Config page. **Without it, anyone who can reach the server can make changes.** |
| `HA_TOKEN` | `.env.lights` | Home Assistant token. Race lights stay off without it. |
| `HA_LIGHT_LEFT`, `HA_LIGHT_RIGHT` | `.env.lights` | The two light entities. Default `light.left` and `light.right`. |

The other backend settings (`backend/app/config.py`) matter when running without Docker, where they can
also go in `backend/.env`:

| Variable | Default | Purpose |
|----------|---------|---------|
| `DATABASE_URL` | `postgresql+asyncpg://postgres:postgres@localhost:5432/telemetry` | Database connection |
| `UDP_PORT` | `20777` | Port the game sends to |
| `HA_URL` | empty | Home Assistant address, such as `http://localhost:8123` |
| `LIGHTS_STATE_FILE` | `lights_state.json` | Where the lights switch and brightness are kept |
| `RECORDING_STATE_FILE` | `recording_state.json` | Where the recording switch is kept |
| `DEBUG` | `false` | Logs every SQL statement |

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

The dev server uses the backend at `localhost:8000`. For another one, set both `VITE_PROXY_TARGET`
(API, such as `http://host:8000`) and `VITE_WS_URL` (telemetry, such as `ws://host:8000/ws`) in
`frontend/.env.local`.

`python3 scripts/lights_demo.py [host] [port]` sends a scripted one-minute race as UDP packets, which
exercises the live page and the race lights without the game.

### Checks

```bash
cd backend && python -m unittest discover -s tests -t .
cd frontend && npm run lint && npm run build
```

### Deployment

`systemd/` holds a timer that runs `scripts/auto-deploy.sh` every 2 minutes. It pulls `main` and rebuilds
the containers when there are new commits, so a push to `main` goes live.

## Code Guide

### Backend (`backend/app`)

| Module | Responsibility |
|--------|----------------|
| `main.py` | HTTP endpoints, WebSocket endpoint, startup and shutdown |
| `udp_receiver.py`, `decoder.py` | Receive F1 23 packets and decode them to dictionaries |
| `telemetry.py` | Merges packets into the current state and passes each frame to its listeners |
| `websocket.py` | Broadcasts frames to connected browsers |
| `live_recorder.py` | Stores completed laps while recording is on |
| `csv_parser.py`, `csv_normalizer.py`, `csv_import_service.py` | Validate, group and store imported laps |
| `resampler.py` | Puts laps on a fixed distance grid so they can be compared |
| `sector_bounds.py`, `track_sectors_service.py` | Learn and store sector lines and DRS zones per track |
| `track_alias_service.py` | Custom names for tracks and race weeks |
| `race_lights.py`, `ha_lights.py`, `lights_demo.py` | Decide what the lamps show, send it, and test it |
| `models.py`, `database.py`, `config.py` | Tables, connection and settings |

### Frontend (`frontend/src`)

| Folder | Contents |
|--------|----------|
| `pages/` | Live, Recorded and Config |
| `components/` | Panels and canvases; `recorded/` holds the Recorded page's parts |
| `stores/` | Live telemetry, replay and per-browser settings (Zustand) |
| `hooks/` | WebSocket connection, session loading, graph cursor and zoom |
| `utils/` | Lap analysis, race gaps, sector timing and formatting |
| `data/track_outlines.json` | Track shapes, generated by `scripts/precompute_tracks.py` |

### API

Interactive documentation is at http://localhost:8000/docs.

- `/api/recording`: recording switch and status
- `/api/import`: validate and import CSV files; list, rename, export and delete sessions; read lap samples
- `/api/tracks`: track names, sector lines and DRS zones
- `/api/lights`: race lights switch, brightness and test
- `/api/session`, `/api/telemetry`: the current session and frame
- `/ws`: send `{"action": "subscribe", "channel": "live"}` to receive frames as binary msgpack. Each
  message holds only the parts that changed.

### CSV format

`ExampleImport.csv` is a sample. Columns can be separated by commas, semicolons or tabs, and `-1` means no
data. The required and optional columns are listed at the top of `backend/app/csv_parser.py`.

## License

MIT
