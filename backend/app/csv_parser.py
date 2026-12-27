"""Validates telemetry CSV files and parses them into typed rows."""
import csv
import logging
from dataclasses import dataclass, field
from typing import Any, Dict, Iterator, List, Optional

logger = logging.getLogger(__name__)

REQUIRED_COLUMNS = {
    "carId", "trackId", "trackLength", "lapIndex", "lapNum",
    "binIndex", "world_position_X", "world_position_Y", "world_position_Z",
    "velocity_X", "velocity_Y", "velocity_Z",
    "throttle", "brake", "steering", "gear", "rpm"
}

OPTIONAL_COLUMNS = {
    "lapFlag", "validBin", "lap_time",
    "world_right_X", "world_right_Y", "world_right_Z",
    "gforce_Y", "race_position"
}

ALL_COLUMNS = REQUIRED_COLUMNS | OPTIONAL_COLUMNS


TRUE_VALUES = ("1", "true", "yes", "1.0")


@dataclass
class CSVValidationResult:
    valid: bool
    headers: List[str] = field(default_factory=list)
    missing_required: List[str] = field(default_factory=list)
    unknown_columns: List[str] = field(default_factory=list)
    row_count: int = 0
    sample_rows: List[Dict[str, Any]] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)


def _open_reader(lines: List[str]) -> csv.DictReader:
    """A reader using the delimiter the first lines suggest, comma when unclear."""
    try:
        delimiter = csv.Sniffer().sniff("\n".join(lines[:5]), delimiters=",;\t").delimiter
    except csv.Error:
        delimiter = ","
    return csv.DictReader(lines, delimiter=delimiter)


def validate_csv_headers(headers: List[str]) -> CSVValidationResult:
    """Compare the headers with the expected columns."""
    header_set = set(headers)
    missing_required = list(REQUIRED_COLUMNS - header_set)
    return CSVValidationResult(
        valid=not missing_required,
        headers=headers,
        missing_required=missing_required,
        unknown_columns=list(header_set - ALL_COLUMNS),
    )


def validate_csv_preview(file_content: str, max_rows: int = 10) -> CSVValidationResult:
    """Check the headers, count the rows and parse the first few."""
    try:
        lines = file_content.splitlines()
        if not lines:
            return CSVValidationResult(valid=False, missing_required=list(REQUIRED_COLUMNS), errors=["Empty file"])

        reader = _open_reader(lines)
        result = validate_csv_headers(reader.fieldnames or [])
        for row in reader:
            if result.row_count < max_rows:
                parsed = _parse_row(row)
                if parsed:
                    result.sample_rows.append(parsed)
            result.row_count += 1
        return result
    except Exception as e:
        logger.error(f"CSV validation error: {e}")
        return CSVValidationResult(valid=False, missing_required=list(REQUIRED_COLUMNS), errors=[str(e)])


_NUMERIC_FIELDS = {
    "trackLength": float, "lapIndex": int, "lapNum": int,
    "binIndex": int, "world_position_X": float, "world_position_Y": float,
    "world_position_Z": float, "world_right_X": float, "world_right_Y": float,
    "world_right_Z": float, "velocity_X": float, "velocity_Y": float,
    "velocity_Z": float, "gforce_Y": float, "race_position": int,
    "throttle": float, "brake": float, "steering": float,
    "gear": int, "rpm": int, "lap_time": float,
}


def _parse_number(raw: Optional[str], number_type: type) -> Optional[float]:
    """The value as a number, or None when it is blank, malformed or the -1 "no data" marker."""
    try:
        value = number_type(raw)
    except (ValueError, TypeError):
        return None
    return None if value == -1 else value


def _parse_flag(raw: Optional[str], default: bool) -> bool:
    text = (raw or "").strip().lower()
    return text in TRUE_VALUES if text else default


def _parse_row(row: Dict[str, str]) -> Optional[Dict[str, Any]]:
    """Convert a CSV row to typed values."""
    try:
        result: Dict[str, Any] = {}
        for name in ("carId", "trackId"):
            if row.get(name):
                result[name] = row[name].strip()
        for name, number_type in _NUMERIC_FIELDS.items():
            result[name] = _parse_number(row.get(name), number_type)
        result["validBin"] = _parse_flag(row.get("validBin"), default=True)
        result["lapFlag"] = _parse_flag(row.get("lapFlag"), default=False)
        return result
    except Exception as e:
        logger.warning(f"Row parse error: {e}")
        return None


def is_row_valid(row: Dict[str, Any]) -> bool:
    """Whether the row has any telemetry; rows logged in the garage are all "no data"."""
    key_fields = ("world_position_X", "velocity_X", "throttle", "gear", "rpm")
    return any(row.get(name) is not None for name in key_fields)


def stream_csv_rows(file_content: str, chunk_size: int = 1000) -> Iterator[List[Dict[str, Any]]]:
    """Yield the parsed rows in chunks, leaving out rows without telemetry."""
    lines = file_content.splitlines()
    if not lines:
        return

    chunk = []
    for row in _open_reader(lines):
        parsed = _parse_row(row)
        if parsed is not None and is_row_valid(parsed):
            chunk.append(parsed)
        if len(chunk) >= chunk_size:
            yield chunk
            chunk = []

    if chunk:
        yield chunk
