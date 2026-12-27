"""
WebSocket telemetry broadcaster
Manages client connections and streams telemetry data
"""
import asyncio
import logging
from typing import Set, Dict, Any, Optional
import msgpack
from fastapi import WebSocket

logger = logging.getLogger(__name__)

# Broadcasts are awaited by the packet worker, so a client that stops reading holds up
# telemetry and recording. Past this it is dropped.
SEND_TIMEOUT_SECONDS = 1.0


class ConnectionManager:
    def __init__(self):
        self.active_connections: Set[WebSocket] = set()
        self.subscriptions: Dict[str, Set[WebSocket]] = {
            "live": set(),
            "replay": set(),
            "session": set(),
        }
        self._closing: Set[asyncio.Task] = set()
        self._lock = asyncio.Lock()

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        async with self._lock:
            self.active_connections.add(websocket)
        logger.info(f"Client connected. Total: {len(self.active_connections)}")

    async def disconnect(self, websocket: WebSocket):
        async with self._lock:
            self.active_connections.discard(websocket)
            for sub in self.subscriptions.values():
                sub.discard(websocket)
        logger.info(f"Client disconnected. Total: {len(self.active_connections)}")

    async def subscribe(self, websocket: WebSocket, channel: str):
        async with self._lock:
            if channel in self.subscriptions:
                self.subscriptions[channel].add(websocket)
        logger.info(f"Client subscribed to {channel}")

    async def unsubscribe(self, websocket: WebSocket, channel: str):
        async with self._lock:
            if channel in self.subscriptions:
                self.subscriptions[channel].discard(websocket)

    async def broadcast(self, message: Dict[str, Any], channel: Optional[str] = None):
        data = msgpack.packb(message, default=str, use_bin_type=True)
        targets = self.subscriptions.get(channel, self.active_connections) if channel else self.active_connections

        for connection in list(targets):
            try:
                await asyncio.wait_for(connection.send_bytes(data), SEND_TIMEOUT_SECONDS)
            except Exception:
                await self.disconnect(connection)
                # In the background: closing a stalled socket can stall too. Closing it
                # makes the browser reconnect instead of showing a frozen dashboard.
                task = asyncio.create_task(self._close(connection))
                self._closing.add(task)
                task.add_done_callback(self._closing.discard)

    @staticmethod
    async def _close(websocket: WebSocket):
        try:
            await websocket.close()
        except Exception as e:
            logger.debug(f"Closing a dropped client failed: {e!r}")


manager = ConnectionManager()
