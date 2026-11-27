"""A stand-in PLC for the bench: a Modbus TCP server with 64 coils, all OFF.

Usage: python -m iris_edge.sim_plc [port]      (default 5020)
The edge service latches coil 00017 to stop the belt. Nothing here resets it:
on a real belt the reset is a deliberate act at the panel.
"""
from __future__ import annotations

import asyncio
import sys
import threading

from pymodbus.datastore import ModbusDeviceContext, ModbusSequentialDataBlock, ModbusServerContext
from pymodbus.server import ModbusTcpServer


class SimPlc:
    """Runs the server on a background thread so tests and the bench can start and stop it."""

    def __init__(self, port: int = 5020, host: str = '127.0.0.1'):
        self.host, self.port = host, port
        # The library offsets requests by one, so the block starts at 1 to serve wire address 0.
        self.coils = ModbusSequentialDataBlock(1, [False] * 64)
        self._context = ModbusServerContext(devices=ModbusDeviceContext(co=self.coils), single=True)
        self._loop: asyncio.AbstractEventLoop | None = None
        self._server: ModbusTcpServer | None = None
        self._ready = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def _run(self) -> None:
        self._loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self._loop)

        async def serve() -> None:
            self._server = ModbusTcpServer(self._context, address=(self.host, self.port))
            task = asyncio.ensure_future(self._server.serve_forever())
            await asyncio.sleep(0.2)
            self._ready.set()
            await task

        try:
            self._loop.run_until_complete(serve())
        except (asyncio.CancelledError, RuntimeError):
            pass

    def start(self) -> 'SimPlc':
        self._thread.start()
        self._ready.wait(5)
        return self

    def stop(self) -> None:
        if self._loop and self._server:
            asyncio.run_coroutine_threadsafe(self._server.shutdown(), self._loop).result(5)
        self._thread.join(5)


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5020
    plc = SimPlc(port).start()
    print(f'Simulated PLC listening on 127.0.0.1:{port}. Coil 00017 is the belt stop. Ctrl+C to quit.')
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        plc.stop()
