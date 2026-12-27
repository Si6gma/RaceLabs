import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()


class ImportedSession(Base):
    """A stored session, imported from CSV or recorded live (see `source`)."""
    __tablename__ = "imported_sessions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String, nullable=False)
    track = Column(String, nullable=False)
    track_id = Column(String)
    track_length = Column(Float)
    car_id = Column(String)
    session_type = Column(String, default="Imported")
    source = Column(String, default="csv")  # csv or live
    file_name = Column(String)
    created_at = Column(DateTime, default=datetime.utcnow)
    imported_at = Column(DateTime, default=datetime.utcnow)
    sample_count = Column(BigInteger, default=0)
    lap_count = Column(Integer, default=0)
    best_lap_time_ms = Column(Integer)
    extra_data = Column(JSON, default=dict)
    status = Column(String, default="active")

    laps = relationship("ImportedLap", back_populates="session", cascade="all, delete-orphan")
    samples = relationship("TelemetrySample", back_populates="session", cascade="all, delete-orphan")


class ImportedLap(Base):
    __tablename__ = "imported_laps"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(UUID(as_uuid=True), ForeignKey("imported_sessions.id"), nullable=False)
    lap_number = Column(Integer, nullable=False)
    lap_index = Column(Integer, default=0)
    lap_time_ms = Column(Integer)
    valid = Column(Boolean, default=True)
    valid_bin_count = Column(Integer, default=0)
    total_bin_count = Column(Integer, default=0)
    sector1_ms = Column(Integer)
    sector2_ms = Column(Integer)
    sector3_ms = Column(Integer)
    max_speed = Column(Float)
    avg_speed = Column(Float)
    min_speed = Column(Float)
    extra_data = Column(JSON, default=dict)
    resampled_data = Column(JSON)
    nickname = Column(String)

    session = relationship("ImportedSession", back_populates="laps")
    samples = relationship("TelemetrySample", back_populates="lap")


class TelemetrySample(Base):
    __tablename__ = "telemetry_samples"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(UUID(as_uuid=True), ForeignKey("imported_sessions.id"), nullable=False)
    lap_id = Column(UUID(as_uuid=True), ForeignKey("imported_laps.id"), nullable=True)

    # Position
    bin_index = Column(Integer)
    normalized_track_position = Column(Float)
    world_position_x = Column(Float)
    world_position_y = Column(Float)
    world_position_z = Column(Float)
    world_right_x = Column(Float)
    world_right_y = Column(Float)
    world_right_z = Column(Float)

    # Motion
    velocity_x = Column(Float)
    velocity_y = Column(Float)
    velocity_z = Column(Float)
    speed = Column(Float)
    speed_kmh = Column(Float)
    gforce_lat = Column(Float)
    gforce_lon = Column(Float)
    gforce_vert = Column(Float)

    # Inputs
    throttle = Column(Float)
    brake = Column(Float)
    steering = Column(Float)
    gear = Column(Integer)
    rpm = Column(Integer)

    # Race
    race_position = Column(Integer)

    # Timing
    lap_time = Column(Float)
    delta_time = Column(Float)
    sector = Column(Integer)

    # Computed
    cumulative_distance = Column(Float)
    trajectory_curvature = Column(Float)

    timestamp = Column(DateTime, primary_key=True, default=datetime.utcnow)

    session = relationship("ImportedSession", back_populates="samples")
    lap = relationship("ImportedLap", back_populates="samples")


class SessionField(Base):
    """Where the whole field was during one of the player's recorded laps: a list of
    {"t": session_time, "cars": [[lap_distance, car_position, current_lap_num] x 22]} at up to 10 Hz."""
    __tablename__ = "session_fields"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(UUID(as_uuid=True), ForeignKey("imported_sessions.id"), nullable=False)
    lap_number = Column(Integer, nullable=False)
    frames = Column(JSONB)


class GridLap(Base):
    """A lap completed by any car in a live-recorded session."""
    __tablename__ = "grid_laps"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(UUID(as_uuid=True), ForeignKey("imported_sessions.id"), nullable=False)
    car_index = Column(Integer, nullable=False)
    lap_number = Column(Integer, nullable=False)
    lap_time_ms = Column(Integer, nullable=False)
    sector1_ms = Column(Integer)
    sector2_ms = Column(Integer)
    sector3_ms = Column(Integer)
    valid = Column(Boolean, default=True)


class TrackAlias(Base):
    """A user-chosen display name, keyed by a race week (`week:...`) or a session's track_id."""
    __tablename__ = "track_aliases"

    track_id = Column(String, primary_key=True)
    nickname = Column(String, nullable=False)


class TrackSectors(Base):
    """Learned sector line positions (metres of lap_distance) for a game track_id."""
    __tablename__ = "track_sectors"

    track_id = Column(Integer, primary_key=True)
    sector1_m = Column(Float)
    sector2_m = Column(Float)
    # Learned DRS zones as a list of {"start": m, "end": m | null}.
    drs_zones = Column(JSON)
    # Which learner wrote drs_zones; older versions are purged at startup.
    drs_zones_version = Column(Integer)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
