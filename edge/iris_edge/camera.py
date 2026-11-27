"""The camera: an RTSP URL, a video file or a webcam index behind one `read()`.

`read()` never raises and never waits more than about two seconds. A failed read
drops the connection and the next reads try to reopen it, with a back-off that
grows from a quarter of a second to two seconds, so a dead camera cannot make
the monitor hang or spin.
"""
from __future__ import annotations

import time

import cv2
import numpy as np

MAX_BLOCK_MS = 2000  # no open or read may hold the monitor longer than this
BACKOFF_FIRST = 0.25
BACKOFF_MAX = 2.0


class Camera:
    def __init__(self, source: str | int, loop: bool = False):
        text = str(source)
        self.source: str | int = int(text) if text.isdigit() else source
        self.is_file = isinstance(self.source, str) and '://' not in self.source
        self.loop = loop
        self.finished = False  # a non-looping file has been played to its end
        self._cap: cv2.VideoCapture | None = None
        self._backoff = BACKOFF_FIRST
        self._retry_at = 0.0

    def _open(self) -> bool:
        try:
            if isinstance(self.source, str) and '://' in self.source:
                # Network streams can hang on open/read: bound both. Naming the FFmpeg backend keeps
                # OpenCV from retrying the same address with other backends that reject these options.
                params = [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, MAX_BLOCK_MS, cv2.CAP_PROP_READ_TIMEOUT_MSEC, MAX_BLOCK_MS]
                cap = cv2.VideoCapture(self.source, cv2.CAP_FFMPEG, params)
            else:
                cap = cv2.VideoCapture(self.source)
            if cap.isOpened():
                self._cap = cap
                return True
            cap.release()
        except Exception:
            pass
        return False

    def _fail(self) -> None:
        if self._cap is not None:
            try:
                self._cap.release()
            except Exception:
                pass
            self._cap = None
        self._retry_at = time.monotonic() + self._backoff
        self._backoff = min(self._backoff * 2, BACKOFF_MAX)

    def read(self) -> np.ndarray | None:
        """One BGR frame, or None when there is no picture right now."""
        try:
            if self.finished:
                return None
            if self._cap is None:
                if time.monotonic() < self._retry_at:
                    return None
                if not self._open():
                    self._fail()
                    return None
            ok, frame = self._cap.read()
            if not ok and self.is_file and self.loop:
                self._cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                ok, frame = self._cap.read()
            if not ok or frame is None:
                if self.is_file and not self.loop:
                    self.finished = True  # the end of the file is not a fault to reconnect from
                    self.close()
                    return None
                self._fail()
                return None
            self._backoff = BACKOFF_FIRST
            return frame
        except Exception:
            self._fail()
            return None

    def close(self) -> None:
        if self._cap is not None:
            try:
                self._cap.release()
            except Exception:
                pass
            self._cap = None
