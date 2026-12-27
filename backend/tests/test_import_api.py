import os
import unittest
from datetime import datetime
from unittest import mock

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://x:x@localhost/x")

from fastapi.testclient import TestClient

import app.main as main
from app.csv_import_service import utc_iso
from app.csv_normalizer import normalize_telemetry_data
from app.csv_parser import REQUIRED_COLUMNS, validate_csv_preview


class ImportEndpointTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)

    def test_a_malformed_id_is_422_not_a_server_error(self):
        for path in ("sessions/nope", "sessions/nope/field", "laps/nope/resampled"):
            self.assertEqual(self.client.get(f"/api/import/{path}").status_code, 422, path)

    def test_an_unusable_csv_is_a_400_with_the_reason(self):
        for body, reason in ((b"", "missing"), (b"a,b\n1,2", "missing"),
                             (",".join(sorted(REQUIRED_COLUMNS)).encode(), "No valid data")):
            response = self.client.post("/api/import/csv", files={"file": ("a.csv", body)})
            self.assertEqual(response.status_code, 400, body)
            self.assertIn(reason, response.json()["detail"])

    def test_an_empty_file_is_reported_by_the_preview(self):
        response = self.client.post("/api/import/validate", files={"file": ("a.csv", b"")})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["valid"])
        self.assertEqual(response.json()["errors"], ["Empty file"])

    def test_the_session_name_typed_in_the_import_form_reaches_the_service(self):
        seen = {}

        async def fake_import(service, text, file_name, session_name=None):
            seen["name"] = session_name
            return {"status": "complete"}

        with mock.patch.object(main.CSVImportService, "import_csv", fake_import):
            response = self.client.post(
                "/api/import/csv", files={"file": ("a.csv", b"x")}, data={"session_name": "Quali sim"},
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(seen["name"], "Quali sim")


class SerialisationTest(unittest.TestCase):
    def test_stored_utc_times_say_they_are_utc(self):
        self.assertEqual(utc_iso(datetime(2026, 11, 7, 20, 30)), "2026-11-07T20:30:00Z")
        self.assertIsNone(utc_iso(None))


def csv_rows(lap_index: int, seconds: float, bins: int = 120):
    return [{
        "carId": "Ferrari", "trackId": "Spa", "trackLength": 1000.0, "lapIndex": lap_index, "lapNum": lap_index,
        "binIndex": i, "validBin": True, "lapFlag": False, "lap_time": seconds * (i + 1) / bins,
        "world_position_X": float(i), "world_position_Y": 0.0, "world_position_Z": 0.0,
        "velocity_X": 50.0, "velocity_Y": 0.0, "velocity_Z": 0.0,
    } for i in range(bins)]


class CsvTest(unittest.TestCase):
    def test_laps_before_the_best_one_get_a_delta_too(self):
        laps, _ = normalize_telemetry_data(csv_rows(0, 100.0) + csv_rows(1, 90.0), 1000.0)
        middle = laps[0].samples[60].delta_time
        # Half of the 10 s gap; laps are matched in 1 % steps, worth up to a second here.
        self.assertAlmostEqual(middle, 5.0, delta=1.0)
        self.assertEqual(laps[1].samples[-1].delta_time, 0.0)

    def test_preview_counts_every_data_row(self):
        headers = sorted(REQUIRED_COLUMNS)
        text = "\n".join([",".join(headers)] + [",".join("1" for _ in headers)] * 3)
        self.assertEqual(validate_csv_preview(text).row_count, 3)
