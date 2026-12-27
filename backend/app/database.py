"""Database engine and sessions, and the schema setup that runs at startup."""
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import get_settings
from app.models import Base
from app.track_sectors_service import DRS_ZONES_VERSION

settings = get_settings()

engine = create_async_engine(settings.DATABASE_URL, echo=settings.DEBUG)

async_session = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)

# Columns added after their table first shipped: create_all does not alter existing tables.
_ADDED_COLUMNS = (
    ("imported_laps", "resampled_data", "JSONB"),
    ("imported_laps", "nickname", "VARCHAR"),
    ("track_sectors", "drs_zones", "JSONB"),
    ("track_sectors", "drs_zones_version", "INTEGER"),
)


async def init_db():
    """Create or update the schema. Every statement is safe to repeat."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        for table, column, column_type in _ADDED_COLUMNS:
            await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {column_type}"))

        # Zones written by an older learner are wrong; drop them so they are learned again.
        await conn.execute(text(f"""
            UPDATE track_sectors
            SET drs_zones = NULL, drs_zones_version = {DRS_ZONES_VERSION}
            WHERE drs_zones_version IS DISTINCT FROM {DRS_ZONES_VERSION}
        """))

        # Laps are read, deleted and foreign-key checked by these; without them each scans every sample.
        for column in ("session_id", "lap_id"):
            await conn.execute(text(
                f"CREATE INDEX IF NOT EXISTS ix_telemetry_samples_{column} ON telemetry_samples ({column})"
            ))

        await conn.execute(text("""
            SELECT create_hypertable(
                'telemetry_samples', 'timestamp',
                if_not_exists => TRUE,
                migrate_data => TRUE
            )
        """))


async def get_db():
    async with async_session() as session:
        yield session
