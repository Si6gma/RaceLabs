"""
Turns parsed CSV rows into laps with derived metrics: speed, track position,
curvature, sector and delta to the best lap.
"""
import math
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

# A lap with fewer samples than this is incomplete, so its last lap_time is not a lap time.
MIN_SAMPLES_FOR_LAP_TIME = 100


@dataclass
class NormalizedSample:
    bin_index: int
    lap_index: int
    lap_num: int
    valid_bin: bool
    lap_flag: bool

    # Position
    world_position_x: float
    world_position_y: float
    world_position_z: float
    world_right_x: Optional[float]
    world_right_y: Optional[float]
    world_right_z: Optional[float]

    # Velocity
    velocity_x: float
    velocity_y: float
    velocity_z: float
    speed: float  # m/s
    speed_kmh: float

    # Inputs
    throttle: float
    brake: float
    steering: float
    gear: int
    rpm: int

    # G-Force
    gforce_lat: float
    gforce_lon: float
    gforce_vert: float

    # Race
    race_position: int

    # Timing
    lap_time: Optional[float]
    delta_time: float = 0.0
    sector: int = 1

    # Computed
    normalized_track_position: float = 0.0
    cumulative_distance: float = 0.0
    trajectory_curvature: float = 0.0


@dataclass
class NormalizedLap:
    lap_index: int          # Sequential lap index from CSV (0, 1, 2, ...)
    lap_number: int         # Timed lap number (may differ from lap_index)
    lap_time_ms: Optional[int]
    valid: bool
    samples: List[NormalizedSample]

    # Lap classification
    is_out_lap: bool = False
    is_flying_lap: bool = False
    is_in_lap: bool = False

    # Statistics
    max_speed: float = 0.0
    avg_speed: float = 0.0
    min_speed: float = 0.0
    valid_bin_count: int = 0
    total_bin_count: int = 0


def compute_speed(velocity_x: float, velocity_y: float, velocity_z: float) -> Tuple[float, float]:
    """Compute speed in m/s and km/h from velocity vectors."""
    speed_ms = math.sqrt(velocity_x ** 2 + velocity_y ** 2 + velocity_z ** 2)
    return speed_ms, speed_ms * 3.6


def compute_cumulative_distance(samples: List[NormalizedSample]) -> None:
    """Compute cumulative distance along trajectory."""
    if not samples:
        return

    samples[0].cumulative_distance = 0.0

    for i in range(1, len(samples)):
        dx = samples[i].world_position_x - samples[i-1].world_position_x
        dy = samples[i].world_position_y - samples[i-1].world_position_y
        dz = samples[i].world_position_z - samples[i-1].world_position_z
        dist = math.sqrt(dx**2 + dy**2 + dz**2)
        samples[i].cumulative_distance = samples[i-1].cumulative_distance + dist


def compute_normalized_track_position(samples: List[NormalizedSample], track_length: float) -> None:
    """Compute normalized track position [0.0, 1.0] based on cumulative distance."""
    if not samples or track_length <= 0:
        return

    compute_cumulative_distance(samples)
    total_dist = samples[-1].cumulative_distance

    for sample in samples:
        sample.normalized_track_position = sample.cumulative_distance / total_dist if total_dist > 0 else 0.0

    samples[-1].normalized_track_position = 1.0


def compute_trajectory_curvature(samples: List[NormalizedSample]) -> None:
    """Compute trajectory curvature using three-point method."""
    if len(samples) < 3:
        return

    for i in range(1, len(samples) - 1):
        p1 = (samples[i-1].world_position_x, samples[i-1].world_position_z)
        p2 = (samples[i].world_position_x, samples[i].world_position_z)
        p3 = (samples[i+1].world_position_x, samples[i+1].world_position_z)

        dx1 = p2[0] - p1[0]
        dz1 = p2[1] - p1[1]
        dx2 = p3[0] - p2[0]
        dz2 = p3[1] - p2[1]

        cross = abs(dx1 * dz2 - dz1 * dx2)
        denom = (math.sqrt(dx1**2 + dz1**2) * math.sqrt(dx2**2 + dz2**2)) + 1e-10

        samples[i].trajectory_curvature = cross / denom

    # The end points have only one neighbour, so they take its curvature.
    samples[0].trajectory_curvature = samples[1].trajectory_curvature
    samples[-1].trajectory_curvature = samples[-2].trajectory_curvature


def detect_sectors(samples: List[NormalizedSample]) -> None:
    """Detect sectors based on normalized track position."""
    for sample in samples:
        pos = sample.normalized_track_position
        if pos < 0.33:
            sample.sector = 1
        elif pos < 0.66:
            sample.sector = 2
        else:
            sample.sector = 3


def compute_delta_times(samples: List[NormalizedSample], best_lap_samples: List[NormalizedSample]) -> None:
    """Compute delta time to the best lap, matching positions in steps of 1 % of the lap."""
    best_lookup = {}
    for s in best_lap_samples:
        key = round(s.normalized_track_position, 2)
        if key not in best_lookup:
            best_lookup[key] = s.lap_time or 0

    for sample in samples:
        key = round(sample.normalized_track_position, 2)
        best_time = best_lookup.get(key, sample.lap_time or 0)
        current_time = sample.lap_time or 0
        sample.delta_time = current_time - best_time


def normalize_samples(raw_rows: List[Dict[str, Any]]) -> List[NormalizedSample]:
    """Convert raw CSV rows to normalized samples."""
    samples = []

    for row in raw_rows:
        vx = row.get("velocity_X", 0) or 0
        vy = row.get("velocity_Y", 0) or 0
        vz = row.get("velocity_Z", 0) or 0
        speed_ms, speed_kmh = compute_speed(vx, vy, vz)

        sample = NormalizedSample(
            bin_index=row.get("binIndex", 0) or 0,
            lap_index=row.get("lapIndex", 0) or 0,
            lap_num=row.get("lapNum", 0) or 0,
            valid_bin=row.get("validBin", True),
            lap_flag=row.get("lapFlag", False),
            world_position_x=row.get("world_position_X", 0) or 0,
            world_position_y=row.get("world_position_Y", 0) or 0,
            world_position_z=row.get("world_position_Z", 0) or 0,
            world_right_x=row.get("world_right_X"),
            world_right_y=row.get("world_right_Y"),
            world_right_z=row.get("world_right_Z"),
            velocity_x=vx,
            velocity_y=vy,
            velocity_z=vz,
            speed=speed_ms,
            speed_kmh=speed_kmh,
            throttle=row.get("throttle", 0) or 0,
            brake=row.get("brake", 0) or 0,
            steering=row.get("steering", 0) or 0,
            gear=row.get("gear", 0) or 0,
            rpm=row.get("rpm", 0) or 0,
            gforce_lat=row.get("gforce_Y", 0) or 0,
            gforce_lon=0.0,
            gforce_vert=0.0,
            race_position=row.get("race_position", 0) or 0,
            lap_time=row.get("lap_time"),
        )
        samples.append(sample)

    return samples


def classify_lap(lap_samples: List[NormalizedSample]) -> Tuple[bool, bool, bool]:
    """Classify a lap as out lap, flying lap, or in lap based on lapFlag and speed patterns.

    Returns: (is_out_lap, is_flying_lap, is_in_lap)
    """
    # lapFlag marks an out lap; without it the speeds decide.
    if any(s.lap_flag for s in lap_samples):
        return True, False, False

    speeds = [s.speed_kmh for s in lap_samples]
    avg_speed = sum(speeds) / len(speeds)
    max_speed = max(speeds)

    # Very low average speed suggests pit/garage (not a flying lap)
    if avg_speed < 30:
        return False, False, False

    # High max speed with reasonable average = flying lap
    if max_speed > 100 and avg_speed > 60:
        return False, True, False

    # At moderate speed, a lap that builds up is an out lap and one that drops off an in lap.
    if avg_speed < 60:
        first_third = speeds[:len(speeds)//3]
        last_third = speeds[-len(speeds)//3:]
        if first_third and last_third:
            first_avg = sum(first_third) / len(first_third)
            last_avg = sum(last_third) / len(last_third)
            if first_avg < last_avg * 0.7:
                return True, False, False
            if last_avg < first_avg * 0.7:
                return False, False, True

    return False, True, False


def segment_laps(samples: List[NormalizedSample]) -> List[NormalizedLap]:
    """Segment samples into laps based on lapIndex (not lapNum).

    lapIndex is the sequential lap counter and is more reliable than lapNum
    which may repeat values (e.g., both out lap and first flying lap can have lapNum=0).
    """
    lap_groups = defaultdict(list)

    for sample in samples:
        lap_groups[sample.lap_index].append(sample)

    laps = []
    for lap_index in sorted(lap_groups.keys()):
        lap_samples = lap_groups[lap_index]

        lap_samples.sort(key=lambda s: s.bin_index)

        is_out, is_flying, is_in = classify_lap(lap_samples)

        lap_time_ms = None
        if len(lap_samples) > MIN_SAMPLES_FOR_LAP_TIME:
            last_time = lap_samples[-1].lap_time
            if last_time is not None and last_time > 0:
                lap_time_ms = int(last_time * 1000)

        speeds = [s.speed_kmh for s in lap_samples]
        laps.append(NormalizedLap(
            lap_index=lap_index,
            lap_number=lap_samples[0].lap_num,
            lap_time_ms=lap_time_ms,
            valid=all(s.valid_bin for s in lap_samples),
            samples=lap_samples,
            is_out_lap=is_out,
            is_flying_lap=is_flying,
            is_in_lap=is_in,
            max_speed=max(speeds),
            avg_speed=sum(speeds) / len(speeds),
            min_speed=min(speeds),
            valid_bin_count=sum(1 for s in lap_samples if s.valid_bin),
            total_bin_count=len(lap_samples),
        ))

    return laps


def find_best_lap(laps: List[NormalizedLap]) -> Optional[NormalizedLap]:
    """The fastest valid flying lap, or the fastest valid lap when none is a flying lap."""
    timed = [lap for lap in laps if lap.valid and lap.lap_time_ms]
    candidates = [lap for lap in timed if lap.is_flying_lap] or timed
    return min(candidates, key=lambda lap: lap.lap_time_ms, default=None)


def normalize_telemetry_data(raw_rows: List[Dict[str, Any]], track_length: float = 0) -> Tuple[List[NormalizedLap], Dict[str, Any]]:
    """Convert parsed rows to laps with derived metrics, and summarise the session."""
    if not raw_rows:
        return [], {}

    laps = segment_laps(normalize_samples(raw_rows))
    best_lap = find_best_lap(laps)

    for lap in laps:
        lap_track_length = track_length
        if lap_track_length <= 0:
            compute_cumulative_distance(lap.samples)
            lap_track_length = lap.samples[-1].cumulative_distance

        compute_normalized_track_position(lap.samples, lap_track_length)
        compute_trajectory_curvature(lap.samples)
        detect_sectors(lap.samples)

    # Deltas are matched by track position, so every lap needs its positions first.
    if best_lap:
        for lap in laps:
            compute_delta_times(lap.samples, best_lap.samples)

    def first_value(column: str, default: Any) -> Any:
        return next((row[column] for row in raw_rows if row.get(column)), default)

    return laps, {
        "car_id": first_value("carId", "unknown"),
        "track_id": first_value("trackId", "unknown"),
        "track_length": first_value("trackLength", track_length),
        "total_samples": len(raw_rows),
        "lap_count": len(laps),
        "flying_lap_count": sum(lap.is_flying_lap for lap in laps),
        "out_lap_count": sum(lap.is_out_lap for lap in laps),
        "in_lap_count": sum(lap.is_in_lap for lap in laps),
        "best_lap_time_ms": best_lap.lap_time_ms if best_lap else None,
        "best_lap_number": best_lap.lap_number if best_lap else None,
        "best_lap_index": best_lap.lap_index if best_lap else None,
    }
