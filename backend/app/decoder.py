"""
Decodes F1 23 UDP packets (packet format 2023) into plain dictionaries.

Layouts follow "DataOutput Guide.md". All packets are little-endian and unpadded; `x` in a
format skips bytes the app does not use.
"""
import logging
import struct
from enum import IntEnum
from typing import Any, Callable, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

NUM_CARS = 22


class PacketType(IntEnum):
    MOTION = 0
    SESSION = 1
    LAP_DATA = 2
    EVENT = 3
    PARTICIPANTS = 4
    CAR_TELEMETRY = 6
    CAR_STATUS = 7
    CAR_DAMAGE = 10


class DriverStatus(IntEnum):
    IN_GARAGE = 0
    FLYING_LAP = 1
    IN_LAP = 2
    OUT_LAP = 3
    ON_TRACK = 4


class PitStatus(IntEnum):
    NONE = 0
    PITTING = 1
    IN_PIT_AREA = 2


class ResultStatus(IntEnum):
    INVALID = 0
    INACTIVE = 1
    ACTIVE = 2
    FINISHED = 3
    DID_NOT_FINISH = 4
    DISQUALIFIED = 5
    NOT_CLASSIFIED = 6
    RETIRED = 7


# Per-car blocks, one per slot after the header.
_MOTION = struct.Struct("<3f24x6f")
_LAP = struct.Struct("<2IHBHB2H2f4x9B2x4B2Hx")
_TELEMETRY = struct.Struct("<H3fBbH2B2x4H4B4BH4f4B")
_STATUS = struct.Struct("<4xB3fH3xB3x2Bb8xfB3fx")
_DAMAGE = struct.Struct("<4f4B4x6B2x2B8x")

# Session fields around the 21 marshal zones of 5 bytes each.
_SESSION = struct.Struct("<B2bBHBbx2H6x105xB")

_PHASE_BY_DRIVER_STATUS = {
    DriverStatus.OUT_LAP: "out_lap",
    DriverStatus.IN_LAP: "in_lap",
    DriverStatus.FLYING_LAP: "flying_lap",
    DriverStatus.ON_TRACK: "on_track",
}
_PHASE_BY_RESULT_STATUS = {
    ResultStatus.INVALID: "invalid",
    ResultStatus.INACTIVE: "inactive",
}


def _lap_phase(driver_status: int, in_pits: bool, pit_lane_timer_active: int, result_status: int) -> str:
    if driver_status == DriverStatus.IN_GARAGE:
        return "garage"
    if in_pits:
        return "pitting"
    if pit_lane_timer_active:
        return "pit_lane"
    return _PHASE_BY_DRIVER_STATUS.get(driver_status) or _PHASE_BY_RESULT_STATUS.get(result_status, "unknown")


def _motion(v: Tuple) -> Dict[str, Any]:
    return dict(zip((
        "world_pos_x", "world_pos_y", "world_pos_z",
        "g_force_lat", "g_force_lon", "g_force_vert", "yaw", "pitch", "roll",
    ), v))


def _lap(v: Tuple) -> Dict[str, Any]:
    lap = dict(zip((
        "last_lap_time_ms", "current_lap_time_ms",
        "sector1_time_ms", "sector1_time_minutes", "sector2_time_ms", "sector2_time_minutes",
        "delta_to_car_in_front_ms", "delta_to_race_leader_ms", "lap_distance", "total_distance",
        "car_position", "current_lap_num", "pit_status", "num_pit_stops", "sector",
        "current_lap_invalid", "penalties", "total_warnings", "corner_cutting_warnings",
        "grid_position", "driver_status", "result_status", "pit_lane_timer_active",
        "pit_lane_time_in_lane_in_ms", "pit_stop_timer_in_ms",
    ), v))
    driver_status = lap["driver_status"]
    result_status = lap["result_status"]
    in_pits = lap["pit_status"] in (PitStatus.PITTING, PitStatus.IN_PIT_AREA)
    lap.update({
        "current_lap_invalid": lap["current_lap_invalid"] > 0,
        "lap_phase": _lap_phase(driver_status, in_pits, lap["pit_lane_timer_active"], result_status),
        "is_in_pits": in_pits,
        "is_on_flying_lap": driver_status == DriverStatus.FLYING_LAP,
        "is_out_lap": driver_status == DriverStatus.OUT_LAP,
        "is_in_lap": driver_status == DriverStatus.IN_LAP,
        "is_in_garage": driver_status == DriverStatus.IN_GARAGE,
        "is_on_track": driver_status == DriverStatus.ON_TRACK,
        "is_active": result_status in (ResultStatus.ACTIVE, ResultStatus.FINISHED),
    })
    return lap


def _telemetry(v: Tuple) -> Dict[str, Any]:
    speed, throttle, steer, brake, clutch, gear, engine_rpm, drs, rev_lights_percent = v[:9]
    return {
        "speed": speed,
        "throttle": round(throttle, 3),
        "steer": round(steer, 3),
        "brake": round(brake, 3),
        "clutch": clutch,
        "gear": gear,
        "engine_rpm": engine_rpm,
        "drs": drs,
        "rev_lights_percent": rev_lights_percent,
        "brakes_temp": list(v[9:13]),
        "tyres_surface_temp": list(v[13:17]),
        "tyres_inner_temp": list(v[17:21]),
        "engine_temp": v[21],
        "tyres_pressure": [round(p, 2) for p in v[22:26]],
        "surface_type": list(v[26:30]),
    }


def _status(v: Tuple) -> Dict[str, Any]:
    (pit_limiter, fuel_in_tank, fuel_capacity, fuel_remaining_laps, max_rpm, drs_allowed,
     visual_compound, tyres_age_laps, fia_flags, ers_store_energy, ers_deploy_mode,
     harvested_mguk, harvested_mguh, deployed) = v
    return {
        "fuel_in_tank": round(fuel_in_tank, 2),
        "fuel_capacity": round(fuel_capacity, 2),
        "fuel_remaining_laps": round(fuel_remaining_laps, 2),
        "drs_allowed": drs_allowed,
        "pit_limiter_status": pit_limiter,
        "tyre_compound": visual_compound,
        "tyres_age_laps": tyres_age_laps,
        "fia_flags": fia_flags,
        "ers_store_energy": round(ers_store_energy, 2),
        "ers_deploy_mode": ers_deploy_mode,
        "ers_harvested_this_lap_mguk": round(harvested_mguk, 2),
        "ers_harvested_this_lap_mguh": round(harvested_mguh, 2),
        "ers_deployed_this_lap": round(deployed, 2),
        "max_rpm": max_rpm,
    }


def _damage(v: Tuple) -> Dict[str, Any]:
    return {
        "tyres_wear": [round(w, 2) for w in v[:4]],
        "tyres_damage": list(v[4:8]),
        **dict(zip((
            "front_left_wing_damage", "front_right_wing_damage", "rear_wing_damage",
            "floor_damage", "diffuser_damage", "sidepod_damage", "gear_box_damage", "engine_damage",
        ), v[8:])),
    }


class F1Decoder:
    # packetFormat, gameYear, gameMajorVersion, gameMinorVersion, packetVersion, packetId, sessionUID,
    # sessionTime, frameIdentifier, overallFrameIdentifier, playerCarIndex, secondaryPlayerCarIndex
    HEADER_FORMAT = '<H5BQf2I2B'
    HEADER_SIZE = struct.calcsize(HEADER_FORMAT)

    # Packets holding one block per car: the frame key, the block and its conversion.
    _CAR_PACKETS: Dict[int, Tuple[str, struct.Struct, Callable[[Tuple], Dict[str, Any]]]] = {
        PacketType.MOTION: ("motion", _MOTION, _motion),
        PacketType.LAP_DATA: ("lap", _LAP, _lap),
        PacketType.CAR_TELEMETRY: ("telemetry", _TELEMETRY, _telemetry),
        PacketType.CAR_STATUS: ("status", _STATUS, _status),
        PacketType.CAR_DAMAGE: ("damage", _DAMAGE, _damage),
    }

    def decode_packet(self, data: bytes) -> Optional[Dict[str, Any]]:
        """The packet as a frame dictionary, or None when it is malformed.

        A frame holds the header fields and only what its packet type carries. Per-car packets
        give the player's car under `lap`, `telemetry` and so on, and all 22 under `*_all`.
        """
        try:
            header = struct.unpack_from(self.HEADER_FORMAT, data)
            packet_id, session_uid, session_time, frame_id, overall_frame_id, player_car = header[5:11]
            frame: Dict[str, Any] = {
                "packet_id": packet_id,
                "session_uid": session_uid,
                "session_time": session_time,
                "frame_identifier": frame_id,
                "overall_frame_identifier": overall_frame_id,
                "player_car_index": player_car,
            }

            if packet_id in self._CAR_PACKETS:
                key, block, convert = self._CAR_PACKETS[packet_id]
                cars = [
                    convert(block.unpack_from(data, self.HEADER_SIZE + i * block.size)) for i in range(NUM_CARS)
                ]
                frame[f"{key}_all"] = cars
                # Spectating with no player car reports index 255.
                frame[key] = cars[player_car if player_car < NUM_CARS else 0]
                if packet_id == PacketType.LAP_DATA:
                    frame["all_lap_distances"] = [round(car["lap_distance"], 1) for car in cars]
            elif packet_id == PacketType.PARTICIPANTS:
                frame["car_team_ids"], participants = self._decode_participants(data)
                if participants:
                    frame["participants"] = participants
            elif packet_id == PacketType.SESSION:
                frame["session"] = self._decode_session(data)
            elif packet_id == PacketType.EVENT:
                frame["event"] = self._decode_event(data)
            return frame
        except (struct.error, IndexError, UnicodeDecodeError) as e:
            logger.warning(f"Dropped a malformed packet of {len(data)} bytes: {e}")
            return None

    def _decode_participants(self, data: bytes) -> Tuple[List[int], List[Dict[str, Any]]]:
        """Team ids for all 22 slots, for the track map, and the active cars, for the driver selector."""
        num_active = data[self.HEADER_SIZE]
        # Game patches have changed the size of a participant block (56 to 58 bytes) but not the
        # offsets read here, so the size comes from the packet length.
        block_size = (len(data) - self.HEADER_SIZE - 1) // NUM_CARS
        team_ids: List[int] = []
        participants: List[Dict[str, Any]] = []
        for i in range(NUM_CARS):
            base = self.HEADER_SIZE + 1 + i * block_size
            ai_controlled, team_id, race_number, raw_name, your_telemetry = struct.unpack_from(
                "<B2xBxBx48sB", data, base
            )
            team_ids.append(team_id)
            if i < num_active:
                name = raw_name.split(b'\x00', 1)[0].decode('utf-8', errors='replace').strip()
                participants.append({
                    "index": i,
                    "name": name or f"Car {i + 1}",
                    "team_id": team_id,
                    "race_number": race_number,
                    "ai_controlled": bool(ai_controlled),
                    "telemetry_public": your_telemetry == 1,
                })
        return team_ids, participants

    def _decode_session(self, data: bytes) -> Dict[str, Any]:
        return dict(zip((
            "weather", "track_temperature", "air_temperature", "total_laps", "track_length",
            "session_type", "track_id", "session_time_left", "session_duration", "safety_car_status",
        ), _SESSION.unpack_from(data, self.HEADER_SIZE)))

    def _decode_event(self, data: bytes) -> Dict[str, Any]:
        """The four-letter event code, with details for the events that are used."""
        details = self.HEADER_SIZE + 4
        code = data[self.HEADER_SIZE:details].decode('ascii')
        event: Dict[str, Any] = {"code": code}
        if code == 'FTLP':
            event["vehicle_idx"], event["lap_time"] = struct.unpack_from('<Bf', data, details)
        elif code == 'PENA':
            event["penalty_type"], event["vehicle_idx"] = struct.unpack_from('<BxB', data, details)
        elif code == 'STLG':
            event["num_lights"] = data[details]
        return event
