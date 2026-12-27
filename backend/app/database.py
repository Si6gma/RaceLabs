from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from app.config import get_settings
from app.models import Base
from app.track_sectors_service import DRS_ZONES_VERSION

settings = get_settings()

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.DEBUG,
    future=True,
)

async_session = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        # Migration: add resampled_data column to imported_laps if missing
        await conn.execute(text("""
            ALTER TABLE imported_laps
            ADD COLUMN IF NOT EXISTS resampled_data JSONB
        """))

        # Migration: add nickname column to imported_laps if missing
        await conn.execute(text("""
            ALTER TABLE imported_laps
            ADD COLUMN IF NOT EXISTS nickname VARCHAR
        """))

        # Migration: add drs_zones column to track_sectors if missing
        await conn.execute(text("""
            ALTER TABLE track_sectors
            ADD COLUMN IF NOT EXISTS drs_zones JSONB
        """))

        # Migration: DRS zones learned before version 2 (from drs_allowed) were wrong; drop them once.
        await conn.execute(text("""
            ALTER TABLE track_sectors
            ADD COLUMN IF NOT EXISTS drs_zones_version INTEGER
        """))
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

        # Convert telemetry_samples to a TimescaleDB hypertable partitioned by time.
        # create_hypertable is idempotent when if_not_exists => TRUE.
        await conn.execute(text("""
            SELECT create_hypertable(
                'telemetry_samples', 'timestamp',
                if_not_exists => TRUE,
                migrate_data => TRUE
            )
        """))


async def get_db():
    async with async_session() as session:
        try:
            yield session
        finally:
            await session.close()
