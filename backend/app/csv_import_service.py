"""
Stored sessions: CSV import and export, and every query over imported and live-recorded laps.
"""
import csv
import io
import logging
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.csv_normalizer import NormalizedLap, normalize_telemetry_data
from app.csv_parser import stream_csv_rows, validate_csv_preview
from app.models import (
    GridLap,
    ImportedLap,
    ImportedSession,
    SessionField,
    TelemetrySample,
)
from app.resampler import CHANNELS, build_resampled_point_list, resample_lap

logger = logging.getLogger(__name__)

SAMPLE_FLUSH_SIZE = 2000

# TelemetrySample columns copied unchanged from a NormalizedSample.
_STORED_SAMPLE_FIELDS = (
    "bin_index", "normalized_track_position",
    "world_position_x", "world_position_y", "world_position_z",
    "world_right_x", "world_right_y", "world_right_z",
    "velocity_x", "velocity_y", "velocity_z", "speed", "speed_kmh",
    "gforce_lat", "gforce_lon", "gforce_vert",
    "throttle", "brake", "steering", "gear", "rpm", "race_position",
    "lap_time", "delta_time", "sector", "cumulative_distance", "trajectory_curvature",
)

# Sample fields returned by the lap and the session telemetry endpoints.
_LAP_TELEMETRY_FIELDS = (
    "bin_index", "normalized_track_position",
    "world_position_x", "world_position_y", "world_position_z",
    "velocity_x", "velocity_y", "velocity_z", "speed", "speed_kmh",
    "throttle", "brake", "steering", "gear", "rpm", "gforce_lat", "race_position",
    "lap_time", "delta_time", "sector", "cumulative_distance", "trajectory_curvature",
)
_SESSION_TELEMETRY_FIELDS = (
    "bin_index", "normalized_track_position",
    "world_position_x", "world_position_y", "world_position_z", "speed_kmh",
    "throttle", "brake", "steering", "gear", "rpm", "gforce_lat",
    "delta_time", "sector", "cumulative_distance",
)


def normalize_nickname(raw: str) -> Optional[str]:
    """Strip surrounding whitespace; an empty result means no nickname (None)."""
    stripped = raw.strip()
    return stripped or None


def utc_iso(value: Optional[datetime]) -> Optional[str]:
    """A stored (naive, UTC) time as ISO 8601 with its zone, or browsers read it as local time."""
    return f"{value.isoformat()}Z" if value else None


def _pick(source: Any, names: tuple) -> Dict[str, Any]:
    return {name: getattr(source, name) for name in names}


def _import_error(message: str) -> Dict[str, Any]:
    return {"status": "error", "progress": 0, "message": message}


def _lap_phase(lap: NormalizedLap) -> str:
    if lap.is_out_lap:
        return "out_lap"
    if lap.is_flying_lap:
        return "flying_lap"
    if lap.is_in_lap:
        return "in_lap"
    return "unknown"


class CSVImportService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def validate_upload(self, file_content: str) -> Dict[str, Any]:
        """Validate a CSV file and return preview info."""
        result = validate_csv_preview(file_content)

        return {
            "valid": result.valid,
            "headers": result.headers,
            "missing_required": result.missing_required,
            "unknown_columns": result.unknown_columns,
            "estimated_rows": result.row_count,
            "sample_rows": result.sample_rows[:5],
            "errors": result.errors,
        }

    async def import_csv(
        self,
        file_content: str,
        file_name: str,
        session_name: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Import a CSV file as a new session.

        Returns the outcome: `status` is "complete", with the new session, or "error".
        """
        validation = validate_csv_preview(file_content)
        if not validation.valid:
            return _import_error(f"Invalid CSV: missing {validation.missing_required}")

        rows = [row for chunk in stream_csv_rows(file_content, chunk_size=5000) for row in chunk]
        if not rows:
            return _import_error("No valid data found in file")

        laps, metadata = normalize_telemetry_data(rows, rows[0].get("trackLength") or 0)

        session = ImportedSession(
            id=uuid.uuid4(),
            name=session_name or file_name.replace(".csv", "").replace("_", " "),
            track=metadata["track_id"],
            track_id=metadata["track_id"],
            track_length=metadata["track_length"],
            car_id=metadata["car_id"],
            file_name=file_name,
            sample_count=metadata["total_samples"],
            lap_count=metadata["lap_count"],
            best_lap_time_ms=metadata["best_lap_time_ms"],
            extra_data={
                "import_version": "1.0",
                "source": "csv",
                "original_file": file_name,
                **metadata,
            },
        )
        self.db.add(session)
        await self._store_laps(session.id, laps)
        await self.db.commit()

        return {
            "status": "complete",
            "progress": 100,
            "message": f"Import complete: {len(laps)} laps, {metadata['total_samples']} samples",
            "session_id": str(session.id),
            "session": {
                "id": str(session.id),
                "name": session.name,
                "track": session.track,
                "lap_count": session.lap_count,
                "sample_count": session.sample_count,
                "best_lap_time_ms": session.best_lap_time_ms,
                "created_at": utc_iso(session.created_at),
            },
        }

    async def _store_laps(self, session_id: uuid.UUID, laps: List[NormalizedLap]) -> None:
        """Add the laps and their samples, flushing in batches to bound memory and round trips."""
        unflushed = 0
        for lap in laps:
            lap_record = ImportedLap(
                id=uuid.uuid4(),
                session_id=session_id,
                lap_number=lap.lap_number,
                lap_index=lap.lap_index,
                lap_time_ms=lap.lap_time_ms,
                valid=lap.valid,
                valid_bin_count=lap.valid_bin_count,
                total_bin_count=lap.total_bin_count,
                max_speed=lap.max_speed,
                avg_speed=lap.avg_speed,
                min_speed=lap.min_speed,
                extra_data={
                    "sample_count": len(lap.samples),
                    "is_out_lap": lap.is_out_lap,
                    "is_flying_lap": lap.is_flying_lap,
                    "is_in_lap": lap.is_in_lap,
                    "is_pit_lap": False,  # The CSV format does not say.
                    "phases_seen": [_lap_phase(lap)],
                },
                resampled_data=resample_lap(
                    [_pick(s, ("normalized_track_position", *CHANNELS)) for s in lap.samples]
                ),
            )
            self.db.add(lap_record)

            for sample in lap.samples:
                self.db.add(TelemetrySample(
                    id=uuid.uuid4(),
                    session_id=session_id,
                    lap_id=lap_record.id,
                    **_pick(sample, _STORED_SAMPLE_FIELDS),
                ))
                unflushed += 1
                if unflushed >= SAMPLE_FLUSH_SIZE:
                    await self.db.flush()
                    unflushed = 0

    async def get_sessions(self) -> List[Dict[str, Any]]:
        """Get all imported sessions."""
        result = await self.db.execute(
            select(ImportedSession).order_by(ImportedSession.created_at.desc())
        )
        sessions = result.scalars().all()

        return [self._session_to_dict(s) for s in sessions]

    async def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        """Get a single session with its laps."""
        session = await self.db.get(ImportedSession, uuid.UUID(session_id))
        if not session:
            return None

        laps_result = await self.db.execute(
            select(ImportedLap).where(ImportedLap.session_id == uuid.UUID(session_id))
            .order_by(ImportedLap.lap_number)
        )
        laps = laps_result.scalars().all()

        return {**self._session_to_dict(session), "laps": [self._lap_to_dict(lap) for lap in laps]}

    async def rename_session(self, session_id: str, name: str) -> Optional[Dict[str, Any]]:
        """Rename a session. Returns the updated session dict, or None if it does not exist."""
        session = await self.db.get(ImportedSession, uuid.UUID(session_id))
        if not session:
            return None
        session.name = name
        await self.db.commit()
        return await self.get_session(session_id)

    @staticmethod
    def _session_to_dict(session: ImportedSession) -> Dict[str, Any]:
        return {
            "id": str(session.id),
            "name": session.name,
            "track": session.track,
            "track_id": session.track_id,
            "track_length": session.track_length,
            "car_id": session.car_id,
            "session_type": session.session_type,
            "source": session.source,
            "file_name": session.file_name,
            "created_at": utc_iso(session.created_at),
            "sample_count": session.sample_count,
            "lap_count": session.lap_count,
            "best_lap_time_ms": session.best_lap_time_ms,
            "status": session.status,
            "extra_data": session.extra_data,
        }

    @staticmethod
    def _lap_to_dict(lap: ImportedLap) -> Dict[str, Any]:
        extra = lap.extra_data or {}
        return {
            "id": str(lap.id),
            "lap_number": lap.lap_number,
            "lap_index": lap.lap_index,
            "lap_time_ms": lap.lap_time_ms,
            "sector1_ms": lap.sector1_ms,
            "sector2_ms": lap.sector2_ms,
            "sector3_ms": lap.sector3_ms,
            "valid": bool(lap.valid),
            "partial": bool(extra.get("partial_start", False)),
            "pit_lap": bool(extra.get("pit_lap", extra.get("is_pit_lap", False))),
            # Time-trial ghost laps: {"car_index", "lap_time_ms"}, None for the player's own.
            "ghost": extra.get("ghost"),
            "valid_bin_count": lap.valid_bin_count,
            "total_bin_count": lap.total_bin_count,
            "max_speed": lap.max_speed,
            "avg_speed": lap.avg_speed,
            "min_speed": lap.min_speed,
            "nickname": lap.nickname,
            "extra_data": extra,
        }

    async def get_session_field(self, session_id: str) -> Optional[Dict[str, Any]]:
        """Field positions recorded during each of the player's laps, with who was in the session.
        Empty lists for sessions that were not live-recorded; None if the session is unknown."""
        sid = uuid.UUID(session_id)
        session = await self.db.get(ImportedSession, sid)
        if not session:
            return None
        extra = session.extra_data or {}
        result = await self.db.execute(
            select(SessionField).where(SessionField.session_id == sid).order_by(SessionField.lap_number)
        )
        return {
            "player_car_index": extra.get("player_car_index"),
            "participants": extra.get("participants") or [],
            "car_team_ids": extra.get("car_team_ids") or [],
            "laps": [
                {"lap_number": row.lap_number, "frames": row.frames or []}
                for row in result.scalars().all()
            ],
        }

    async def get_session_grid(self, session_id: str) -> Optional[Dict[str, Any]]:
        """Every car's completed laps in a live-recorded session, by car then lap."""
        sid = uuid.UUID(session_id)
        session = await self.db.get(ImportedSession, sid)
        if not session:
            return None
        result = await self.db.execute(
            select(GridLap).where(GridLap.session_id == sid).order_by(GridLap.car_index, GridLap.lap_number)
        )
        return {
            "participants": (session.extra_data or {}).get("participants") or [],
            "laps": [
                {
                    "car_index": row.car_index,
                    "lap_number": row.lap_number,
                    "lap_time_ms": row.lap_time_ms,
                    "sector1_ms": row.sector1_ms,
                    "sector2_ms": row.sector2_ms,
                    "sector3_ms": row.sector3_ms,
                    "valid": bool(row.valid),
                }
                for row in result.scalars().all()
            ],
        }

    async def set_lap_nickname(self, lap_id: str, nickname: str) -> Optional[Dict[str, Any]]:
        """Set a lap's nickname; an empty string clears it. Returns the lap dict, or None if unknown."""
        lap = await self.db.get(ImportedLap, uuid.UUID(lap_id))
        if not lap:
            return None
        lap.nickname = normalize_nickname(nickname)
        await self.db.commit()
        return self._lap_to_dict(lap)

    async def get_lap_telemetry(self, lap_id: str) -> List[Dict[str, Any]]:
        """Get all telemetry samples for a lap."""
        result = await self.db.execute(
            select(TelemetrySample)
            .where(TelemetrySample.lap_id == uuid.UUID(lap_id))
            .order_by(TelemetrySample.bin_index)
        )
        return [_pick(s, _LAP_TELEMETRY_FIELDS) for s in result.scalars().all()]

    async def _session_samples(self, session_id: uuid.UUID, lap_numbers: Optional[List[int]]) -> List[TelemetrySample]:
        """A session's samples in lap order, optionally only for some lap numbers."""
        query = select(TelemetrySample).where(TelemetrySample.session_id == session_id)
        if lap_numbers:
            query = query.where(TelemetrySample.lap_id.in_(
                select(ImportedLap.id).where(
                    ImportedLap.session_id == session_id, ImportedLap.lap_number.in_(lap_numbers)
                )
            ))
        result = await self.db.execute(query.order_by(TelemetrySample.lap_id, TelemetrySample.bin_index))
        return result.scalars().all()

    async def get_session_telemetry(self, session_id: str, lap_numbers: Optional[List[int]] = None) -> Dict[str, Any]:
        """Get telemetry for a session, optionally filtered by lap numbers."""
        session = await self.db.get(ImportedSession, uuid.UUID(session_id))
        if not session:
            return {}

        samples = await self._session_samples(session.id, lap_numbers)

        return {
            "session_id": session_id,
            "samples": [
                {"lap_id": str(s.lap_id) if s.lap_id else None, **_pick(s, _SESSION_TELEMETRY_FIELDS)}
                for s in samples
            ],
            "count": len(samples),
        }

    async def delete_session(self, session_id: str) -> bool:
        """Delete a session and all its data.

        Bulk deletes bypass the ORM cascades, so child rows go first, samples before the
        laps they reference.
        """
        sid = uuid.UUID(session_id)
        try:
            await self.db.execute(
                delete(TelemetrySample).where(TelemetrySample.session_id == sid)
            )
            await self.db.execute(
                delete(ImportedLap).where(ImportedLap.session_id == sid)
            )
            await self.db.execute(delete(SessionField).where(SessionField.session_id == sid))
            await self.db.execute(delete(GridLap).where(GridLap.session_id == sid))
            result = await self.db.execute(
                delete(ImportedSession).where(ImportedSession.id == sid)
            )
            await self.db.commit()
            return result.rowcount > 0
        except Exception as e:
            logger.error(f"Error deleting session: {e}")
            await self.db.rollback()
            return False

    async def get_lap_resampled(self, lap_id: str) -> Optional[List[Dict[str, Any]]]:
        """Get pre-computed resampled telemetry for a lap."""
        lap = await self.db.get(ImportedLap, uuid.UUID(lap_id))
        if not lap or not lap.resampled_data:
            return None
        return build_resampled_point_list(lap.resampled_data)

    async def export_session_csv(self, session_id: str, lap_numbers: Optional[List[int]] = None) -> str:
        """Export session data to CSV string."""
        session = await self.db.get(ImportedSession, uuid.UUID(session_id))
        if not session:
            return ""

        samples = await self._session_samples(session.id, lap_numbers)

        output = io.StringIO()
        fieldnames = [
            "session_id", "lap_id", "bin_index", "normalized_track_position",
            "world_position_X", "world_position_Y", "world_position_Z",
            "velocity_X", "velocity_Y", "velocity_Z",
            "speed", "speed_kmh", "throttle", "brake", "steering",
            "gear", "rpm", "gforce_lat", "delta_time", "sector",
            "cumulative_distance",
        ]

        writer = csv.DictWriter(output, fieldnames=fieldnames)
        writer.writeheader()

        for s in samples:
            writer.writerow({
                "session_id": str(s.session_id),
                "lap_id": str(s.lap_id) if s.lap_id else "",
                "bin_index": s.bin_index,
                "normalized_track_position": round(s.normalized_track_position, 6) if s.normalized_track_position else 0,
                "world_position_X": s.world_position_x,
                "world_position_Y": s.world_position_y,
                "world_position_Z": s.world_position_z,
                "velocity_X": s.velocity_x,
                "velocity_Y": s.velocity_y,
                "velocity_Z": s.velocity_z,
                "speed": round(s.speed, 4) if s.speed else 0,
                "speed_kmh": round(s.speed_kmh, 2) if s.speed_kmh else 0,
                "throttle": s.throttle,
                "brake": s.brake,
                "steering": s.steering,
                "gear": s.gear,
                "rpm": s.rpm,
                "gforce_lat": round(s.gforce_lat, 4) if s.gforce_lat else 0,
                "delta_time": round(s.delta_time, 4) if s.delta_time else 0,
                "sector": s.sector,
                "cumulative_distance": round(s.cumulative_distance, 4) if s.cumulative_distance else 0,
            })

        return output.getvalue()
