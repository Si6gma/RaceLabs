import asyncio
import os
import unittest
from unittest import mock

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://x:x@localhost/x")

from app import udp_receiver
from app.config import get_settings
from app.udp_receiver import UDPReceiver


class UDPReceiverTest(unittest.IsolatedAsyncioTestCase):
    async def test_keeps_running_past_the_first_rate_report(self):
        receiver = UDPReceiver(port=0)

        async def ignore(data: bytes):
            pass

        with mock.patch.object(udp_receiver, "RATE_LOG_SECONDS", 0.01):
            task = asyncio.create_task(receiver.start(ignore))
            await asyncio.sleep(0.05)
            self.assertFalse(task.done())
            receiver.stop()
            await task

    async def test_packets_beyond_the_queue_are_counted_as_dropped(self):
        protocol = UDPReceiver.Protocol(asyncio.Queue(maxsize=1))
        for _ in range(3):
            protocol.datagram_received(b"x", ("127.0.0.1", 1))
        self.assertEqual(protocol.dropped, 2)

    def test_the_shared_receiver_listens_on_the_configured_port(self):
        self.assertEqual(udp_receiver.receiver.port, get_settings().UDP_PORT)
