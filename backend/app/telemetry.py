"""
Telemetry processing pipeline: decodes packets, keeps a short frame buffer and a live
session summary, and feeds the player's merged state to the live recorder.
"""
import asyncio
import logging
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Callable, Deque, Dict, List, Optional

from app.decoder import DriverStatus, F1Decoder, PitStatus, ResultStatus
from app.live_recorder import TIME_TRIAL_TYPE_ID
from app.sector_bounds import DrsZoneLearner, SectorBoundaryLearner
from app.track_sectors_service import TrackSectorsService

logger = logging.getLogger(__name__)

# Keys carrying data for all 22 cars, kept only on the live WebSocket stream.
_MULTICAR_KEYS = frozenset({
    "motion_all", "lap_all", "telemetry_all", "status_all", "damage_all", "participants",
})
# Player-car sub-dicts merged into the latest-state snapshot handed to the recorder.
_PLAYER_KEYS = ("lap", "telemetry", "motion", "status", "session")
# Per-car arrays the DRS learner needs together; they arrive in separate packets.
_DRS_KEYS = ("lap_all", "telemetry_all")
# Learned sector lines are written at most this often per track.
_SECTOR_SAVE_INTERVAL = 1.0

TRACK_NAMES = {
    0: "Melbourne", 1: "Paul Ricard", 2: "Shanghai", 3: "Sakhir", 4: "Catalunya",
    5: "Monaco", 6: "Montreal", 7: "Silverstone", 8: "Hockenheim", 9: "Hungaroring",
    10: "Spa", 11: "Monza", 12: "Singapore", 13: "Suzuka", 14: "Abu Dhabi",
    15: "Texas", 16: "Brazil", 17: "Austria", 18: "Sochi", 19: "Mexico",
    20: "Baku", 21: "Sakhir Short", 22: "Silverstone Short", 23: "Texas Short",
    24: "Suzuka Short", 25: "Hanoi", 26: "Zandvoort", 27: "Imola", 28: "Portimao",
    29: "Jeddah", 30: "Miami", 31: "Las Vegas", 32: "Losail",
}
SESSION_TYPE_NAMES = {
    0: "Unknown", 1: "P1", 2: "P2", 3: "P3", 4: "Short P",
    5: "Q1", 6: "Q2", 7: "Q3", 8: "Short Q", 9: "One-Shot Q",
    10: "Race", 11: "Race 2", 12: "Race 3", 13: "Time Trial",
}


def track_name(track_id: int) -> str:
    return TRACK_NAMES.get(track_id, f"Track_{track_id}")


def session_type_name(session_type: int) -> str:
    return SESSION_TYPE_NAMES.get(session_type, f"Session_{session_type}")


def car_sample(lap: Dict[str, Any], tel: Dict[str, Any], motion: Dict[str, Any], status: Dict[str, Any], session_time: float) -> Dict[str, Any]:
    """One car's latest state, flattened the way the recorder stores it."""
    return {
        "session_time": session_time,
        "lap_num": lap.get("current_lap_num", 0),
        "lap_distance": lap.get("lap_distance", 0.0),
        "total_distance": lap.get("total_distance", 0.0),
        "current_lap_time_ms": lap.get("current_lap_time_ms", 0),
        "sector": lap.get("sector", 0),
        "current_lap_invalid": bool(lap.get("current_lap_invalid", False)),
        "driver_status": lap.get("driver_status", 0),
        "pit_status": lap.get("pit_status", 0),
        "result_status": lap.get("result_status", 0),
        "sector1_ms": lap.get("sector1_time_minutes", 0) * 60000 + lap.get("sector1_time_ms", 0),
        "sector2_ms": lap.get("sector2_time_minutes", 0) * 60000 + lap.get("sector2_time_ms", 0),
        "last_lap_time_ms": lap.get("last_lap_time_ms", 0),
        "speed": tel.get("speed", 0),
        "throttle": tel.get("throttle", 0.0),
        "brake": tel.get("brake", 0.0),
        "steer": tel.get("steer", 0.0),
        "gear": tel.get("gear", 0),
        "rpm": tel.get("engine_rpm", 0),
        "drs": tel.get("drs", 0),
        "ers_store_energy": status.get("ers_store_energy", 0.0),
        "g_force_lat": motion.get("g_force_lat", 0.0),
        "g_force_lon": motion.get("g_force_lon", 0.0),
        "g_force_vert": motion.get("g_force_vert", 0.0),
        "world_pos_x": motion.get("world_pos_x", 0.0),
        "world_pos_y": motion.get("world_pos_y", 0.0),
        "world_pos_z": motion.get("world_pos_z", 0.0),
        "car_position": lap.get("car_position", 0),
        "tyre_compound": status.get("tyre_compound", 0),
    }


def _at(cars: List[Dict[str, Any]], index: int) -> Dict[str, Any]:
    return cars[index] if index < len(cars) else {}


@dataclass
class SessionState:
    session_id: str
    # Header session_uid of the game session this summary belongs to.
    session_uid: str = ""
    track: str = "Unknown"
    session_type: str = "Unknown"
    session_type_id: int = 0
    current_lap: int = 0
    best_lap_time: Optional[int] = None
    total_laps: int = 0
    current_frame: Optional[Dict[str, Any]] = None
    is_active: bool = False
    weather: int = 0
    track_temp: int = 0
    air_temp: int = 0
    track_id: int = -1
    track_length: int = 0
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    driver_status: int = DriverStatus.IN_GARAGE
    pit_status: int = PitStatus.NONE
    in_pits: bool = False
    current_lap_invalid: bool = False
    # True once any frame of the lap being driven was flagged invalid.
    lap_invalid_seen: bool = False
    num_pit_stops: int = 0
    car_position: int = 0
    car_team_ids: List[int] = field(default_factory=list)
    participants: List[Dict[str, Any]] = field(default_factory=list)
    player_car_index: int = 0


class TelemetryPipeline:
    def __init__(self, max_buffer_size: int = 1000, recorder=None, session_factory=None):
        self.decoder = F1Decoder()
        self.frame_buffer: Deque[Dict[str, Any]] = deque(maxlen=max_buffer_size)
        self.current_frame: Optional[Dict[str, Any]] = None
        self.session_state: Optional[SessionState] = None
        self.recorder = recorder
        self.sector_learner = SectorBoundaryLearner()
        self.drs_learner = DrsZoneLearner()
        self._multicar: Dict[str, List[Dict[str, Any]]] = {}
        self._session_factory = session_factory
        self._sector_tasks: Dict[int, asyncio.Task] = {}
        self._sector_saved_at: Dict[int, float] = {}
        self._player: Dict[str, Any] = {}
        self._listeners: List[Callable[[Dict[str, Any]], None]] = []
        self._lock = asyncio.Lock()
        self._recording = False

    def set_recorder(self, recorder):
        self.recorder = recorder

    def set_session_factory(self, session_factory):
        self._session_factory = session_factory

    def add_listener(self, callback: Callable[[Dict[str, Any]], None]):
        """Call `callback` with every decoded frame."""
        self._listeners.append(callback)

    async def process_packet(self, data: bytes) -> Optional[Dict[str, Any]]:
        frame = self.decoder.decode_packet(data)
        if not frame:
            return None

        frame["timestamp"] = time.time()

        async with self._lock:
            # The buffer follows the player only; per-car arrays would make it about 22 times larger.
            self.frame_buffer.append({k: v for k, v in frame.items() if k not in _MULTICAR_KEYS})
            self.current_frame = frame

            if self.session_state is None:
                self.session_state = SessionState(session_id=f"sess_{int(time.time())}")
                self.session_state.is_active = True

            if frame.get("car_team_ids"):
                self.session_state.car_team_ids = frame["car_team_ids"]
            if frame.get("participants"):
                self.session_state.participants = frame["participants"]
            if "player_car_index" in frame:
                self.session_state.player_car_index = frame["player_car_index"]

            # Re-attach persisted team IDs to every frame so the frontend always has them
            if self.session_state.car_team_ids and "car_team_ids" not in frame:
                frame["car_team_ids"] = self.session_state.car_team_ids

            self._player["session_uid"] = frame.get("session_uid")
            self._track_session_uid(frame.get("session_uid"))
            for key in _PLAYER_KEYS:
                if key in frame:
                    self._player[key] = frame[key]

            if "session" in frame:
                self._update_session(frame["session"])

            if "lap" in frame:
                self._update_lap(frame["lap"])

            if "motion_all" in frame:
                self._multicar["motion_all"] = frame["motion_all"]

            if "lap_all" in frame:
                self._learn_sectors(frame["lap_all"])
                if self._recording and self.recorder:
                    self.recorder.on_lap_all(frame["lap_all"], frame.get("session_time", 0.0))
                    self._feed_ghosts(frame["lap_all"], frame.get("session_time", 0.0))

            for key in _DRS_KEYS:
                if key in frame:
                    self._multicar[key] = frame[key]
                    self._learn_drs()

            if "status_all" in frame:
                self._multicar["status_all"] = frame["status_all"]

            event_code = (frame.get("event") or {}).get("code")
            if event_code and self._recording and self.recorder:
                self.recorder.on_event(event_code)

        for listener in self._listeners:
            try:
                listener(frame)
            except Exception as e:
                logger.error(f"Listener error: {e}")

        return frame

    def _start_session(self, previous: Optional[SessionState] = None) -> SessionState:
        """Replace the live summary with a fresh one. Track and type fields carry over
        from `previous` so a restart does not show "Unknown" until the next session packet."""
        if previous is not None:
            previous.is_active = False
        state = SessionState(session_id=f"sess_{int(time.time())}")
        state.is_active = True
        if previous is not None:
            state.session_uid = previous.session_uid
            state.track = previous.track
            state.track_id = previous.track_id
            state.track_length = previous.track_length
            state.session_type = previous.session_type
            state.session_type_id = previous.session_type_id
            state.total_laps = previous.total_laps
            state.car_team_ids = previous.car_team_ids
            state.participants = previous.participants
            state.player_car_index = previous.player_car_index
        self.session_state = state
        return state

    def _track_session_uid(self, raw_uid: Any):
        """A new header session_uid means the game started a new session (restart,
        new event). Lap counters and best lap must not survive it."""
        uid = str(raw_uid) if raw_uid not in (None, "", 0) else ""
        state = self.session_state
        if not uid:
            return
        if state.session_uid and uid != state.session_uid:
            state = self._start_session(previous=state)
        state.session_uid = uid

    def _update_session(self, s: Dict[str, Any]):
        state = self.session_state
        new_track = track_name(s.get("track_id", -1))
        new_type = session_type_name(s.get("session_type", 0))
        if state.track != "Unknown" and state.session_type != "Unknown":
            if new_track != state.track or new_type != state.session_type:
                state = self._start_session(previous=state)
        state.track = new_track
        state.track_id = s.get("track_id", -1)
        state.track_length = s.get("track_length", 0)
        state.session_type = new_type
        state.session_type_id = s.get("session_type", 0)
        state.total_laps = s.get("total_laps", 0)
        state.weather = s.get("weather", 0)
        state.track_temp = s.get("track_temperature", 0)
        state.air_temp = s.get("air_temperature", 0)
        state.updated_at = time.time()

    def _update_lap(self, lap_info: Dict[str, Any]):
        state = self.session_state
        lap_num = lap_info.get("current_lap_num", 0)

        state.driver_status = lap_info.get("driver_status", DriverStatus.IN_GARAGE)
        state.pit_status = lap_info.get("pit_status", PitStatus.NONE)
        state.in_pits = lap_info.get("is_in_pits", False)
        state.current_lap_invalid = lap_info.get("current_lap_invalid", False)
        state.num_pit_stops = lap_info.get("num_pit_stops", 0)
        state.car_position = lap_info.get("car_position", 0)

        if lap_num <= 0:
            return

        if lap_num != state.current_lap:
            # The lap just finished: its time arrives as last_lap_time_ms on the new lap.
            if lap_num == state.current_lap + 1 and state.current_lap > 0 and not state.lap_invalid_seen:
                last = lap_info.get("last_lap_time_ms", 0)
                if last > 0 and (state.best_lap_time is None or last < state.best_lap_time):
                    state.best_lap_time = last
            state.current_lap = lap_num
            state.lap_invalid_seen = False
        state.lap_invalid_seen = state.lap_invalid_seen or state.current_lap_invalid

        result_status = lap_info.get("result_status", ResultStatus.INVALID)
        if result_status in (ResultStatus.INVALID, ResultStatus.INACTIVE):
            return

        if self._recording and self.recorder:
            self.recorder.on_sample(self._player_sample(lap_info), self._recorder_meta())

    def _learn_sectors(self, lap_all: List[Dict[str, Any]]):
        track_id = self.session_state.track_id
        if track_id < 0:
            return
        if self.sector_learner.update(lap_all, track_id):
            self._schedule_sector_save(track_id)

    def _learn_drs(self):
        track_id = self.session_state.track_id
        if track_id < 0 or any(key not in self._multicar for key in _DRS_KEYS):
            return
        if self.drs_learner.update(*(self._multicar[key] for key in _DRS_KEYS), track_id):
            self._schedule_sector_save(track_id)

    def _schedule_sector_save(self, track_id: int):
        """Persist both learners' state for a track in the background, at most once a second.
        A pending task picks up any further lowering before it runs."""
        if self._session_factory is None or track_id in self._sector_tasks:
            return
        wait = max(0.0, self._sector_saved_at.get(track_id, 0.0) + _SECTOR_SAVE_INTERVAL - time.monotonic())
        task = asyncio.create_task(self._save_sectors(track_id, wait))
        self._sector_tasks[track_id] = task

    async def _save_sectors(self, track_id: int, wait: float):
        try:
            if wait > 0:
                await asyncio.sleep(wait)
            s1, s2 = self.sector_learner.bounds(track_id)
            zones = self.drs_learner.zones(track_id)
            async with self._session_factory() as db:
                stored = await TrackSectorsService(db).merge(track_id, s1, s2, zones)
            self.sector_learner.seed(track_id, *stored["sectors"])
            self.drs_learner.seed(track_id, stored["drs_zones"])
        except Exception:
            logger.exception(f"Failed to save sector bounds for track {track_id}")
        finally:
            self._sector_saved_at[track_id] = time.monotonic()
            self._sector_tasks.pop(track_id, None)

    def _player_sample(self, lap: Dict[str, Any]) -> Dict[str, Any]:
        return car_sample(
            lap,
            self._player.get("telemetry") or {},
            self._player.get("motion") or {},
            self._player.get("status") or {},
            (self.current_frame or {}).get("session_time", 0.0),
        )

    def _feed_ghosts(self, lap_all: List[Dict[str, Any]], session_time: float):
        """Time trial only: every other slot on track is a ghost, handed to the recorder
        with its own telemetry and position. The recorder keeps the ones that move."""
        if self.session_state is None or self.session_state.session_type_id != TIME_TRIAL_TYPE_ID:
            return
        player = self.session_state.player_car_index
        tel_all = self._multicar.get("telemetry_all") or []
        motion_all = self._multicar.get("motion_all") or []
        status_all = self._multicar.get("status_all") or []
        meta = self._recorder_meta()
        for index, lap in enumerate(lap_all):
            if index == player or float(lap.get("lap_distance") or 0) <= 0:
                continue
            sample = car_sample(lap, _at(tel_all, index), _at(motion_all, index), _at(status_all, index), session_time)
            self.recorder.on_ghost_sample(index, sample, meta)

    def _recorder_meta(self) -> Dict[str, Any]:
        state = self.session_state
        return {
            "session_uid": self._player.get("session_uid"),
            "track_id": state.track_id,
            "track": state.track,
            "track_length": state.track_length,
            "session_type_id": state.session_type_id,
            "session_type": state.session_type,
            "total_laps": state.total_laps,
            "weather": state.weather,
            "track_temp": state.track_temp,
            "air_temp": state.air_temp,
            "player_car_index": state.player_car_index,
            "participants": state.participants,
            "car_team_ids": state.car_team_ids,
        }

    def get_current_frame(self) -> Optional[Dict[str, Any]]:
        return self.current_frame

    def get_session_summary(self) -> Dict[str, Any]:
        if not self.session_state:
            return {}
        session = self.session_state
        recorded_laps = self.recorder.status()["recorded_laps"] if self.recorder else 0
        return {
            "session_id": session.session_id,
            "session_uid": session.session_uid,
            "track": session.track,
            "track_id": session.track_id,
            "session_type": session.session_type,
            "current_lap": session.current_lap,
            "best_lap_time": session.best_lap_time,
            "total_laps": session.total_laps,
            "weather": session.weather,
            "track_temp": session.track_temp,
            "air_temp": session.air_temp,
            "recorded_laps": recorded_laps,
            "driver_status": session.driver_status,
            "pit_status": session.pit_status,
            "in_pits": session.in_pits,
            "num_pit_stops": session.num_pit_stops,
            "car_position": session.car_position,
            "sector_bounds": list(self.sector_learner.bounds(session.track_id)),
            "drs_zones": self.drs_learner.zones(session.track_id),
            "is_active": session.is_active,
            "created_at": session.created_at,
            "updated_at": session.updated_at,
            "status": "active",
        }

    @property
    def is_recording(self) -> bool:
        return self._recording

    def start_recording(self):
        if self.recorder:
            self.recorder.start()
        self._recording = True

    def stop_recording(self):
        self._recording = False
        if self.recorder:
            self.recorder.stop()


pipeline = TelemetryPipeline()
