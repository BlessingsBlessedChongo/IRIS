"""The belt stop: one Modbus TCP coil, written and then read back.

A trip that is sent but not confirmed is the dangerous case, so `stop()` never
reports success on the write alone. It reads the coil back and only then says
the belt was told to stop. Every attempt is returned for the journal.

Modbus numbers coils from 1 on drawings (coil 00017) and from 0 on the wire
(address 16). `coil` here is the drawing number.
"""
from __future__ import annotations

import time
from dataclasses import asdict, dataclass

from pymodbus.client import ModbusTcpClient


@dataclass
class StopResult:
    confirmed: bool
    coil: int
    attempts: int
    milliseconds: float
    detail: str

    def as_dict(self) -> dict:
        return asdict(self)


class BeltStop:
    def __init__(self, host: str, port: int = 502, coil: int = 17, device: int = 1, attempts: int = 3, timeout: float = 1.0):
        self.host, self.port, self.coil, self.device = host, port, coil, device
        self.attempts, self.timeout = attempts, timeout

    def _client(self) -> ModbusTcpClient:
        return ModbusTcpClient(self.host, port=self.port, timeout=self.timeout, retries=0)

    def stop(self) -> StopResult:
        """Latches the stop coil. Tries again on any failure, up to `attempts` times."""
        started, detail = time.perf_counter(), ''
        for attempt in range(1, self.attempts + 1):
            client = self._client()
            try:
                if not client.connect():
                    detail = 'no connection to the PLC'
                    continue
                written = client.write_coil(self.coil - 1, True, device_id=self.device)
                if written.isError():
                    detail = f'PLC refused the write: {written}'
                    continue
                back = client.read_coils(self.coil - 1, count=1, device_id=self.device)
                if back.isError() or not back.bits[0]:
                    detail = 'coil did not read back as ON'
                    continue
                return StopResult(True, self.coil, attempt, round((time.perf_counter() - started) * 1000, 1), 'coil written and read back ON')
            except Exception as error:  # a dead network must never crash the monitor
                detail = f'{type(error).__name__}: {error}'
            finally:
                client.close()
        return StopResult(False, self.coil, self.attempts, round((time.perf_counter() - started) * 1000, 1), detail)

    def is_stopped(self) -> bool | None:
        """The coil's present state, or None when the PLC cannot be reached."""
        client = self._client()
        try:
            if not client.connect():
                return None
            back = client.read_coils(self.coil - 1, count=1, device_id=self.device)
            return None if back.isError() else bool(back.bits[0])
        except Exception:
            return None
        finally:
            client.close()
