import asyncio
import unittest
from unittest import mock

from app import websocket
from app.websocket import ConnectionManager


class FakeSocket:
    def __init__(self, stalled: bool = False):
        self.stalled = stalled
        self.sent = 0
        self.closed = False

    async def accept(self):
        pass

    async def send_bytes(self, data: bytes):
        if self.stalled:
            await asyncio.Event().wait()
        self.sent += 1

    async def close(self, code: int = 1000):
        self.closed = True


class BroadcastTest(unittest.IsolatedAsyncioTestCase):
    async def test_a_stalled_client_is_dropped_and_the_others_still_get_frames(self):
        manager = ConnectionManager()
        stalled, healthy = FakeSocket(stalled=True), FakeSocket()
        for socket in (stalled, healthy):
            await manager.connect(socket)
            await manager.subscribe(socket, "live")

        with mock.patch.object(websocket, "SEND_TIMEOUT_SECONDS", 0.02):
            await asyncio.wait_for(manager.broadcast({"packet_id": 1}, channel="live"), timeout=1)
            await asyncio.wait_for(manager.broadcast({"packet_id": 2}, channel="live"), timeout=1)
        await asyncio.sleep(0)

        self.assertEqual(healthy.sent, 2)
        self.assertEqual(manager.active_connections, {healthy})
        self.assertTrue(stalled.closed)
