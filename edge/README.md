# IRIS edge service

A small Python program that sits next to the conveyor. It reads the camera, finds damage with the
same model the browser station uses, runs the same alarm rules (`iris_edge/engine.py` is a port of
`web/src/engine/engine.ts`), and when a longitudinal tear is confirmed it stops the belt through
the PLC. Everything it sees and does goes into a tamper-evident journal (`iris.db`).

The stop is one Modbus TCP coil (00017). It is written AND read back: the stop only counts as
done when the coil reads ON. If the PLC cannot be reached, the monitor writes a failure to the
journal, prints a loud message on stderr, and tries again on every following frame until it is
confirmed.

## Run it against a video file

Install once: `pip install -r requirements.txt`. Then, from this folder, in two terminals:

```
python -m iris_edge.sim_plc 5020
python -m iris_edge --source path/to/belt.mp4 --belt CV-101 --model path/to/model-folder --plc 127.0.0.1:5020 --journal iris.db --rate 4
```

`--source` can also be an `rtsp://` address or a webcam number (`0`). Add `--loop` to replay a video
file. `--model` is the folder holding `model.json` and the `.onnx` file. One plain line is printed
per journal entry. The simulated PLC never resets the coil; stop it with Ctrl+C.

## Run the tests

```
python -m pytest tests -q
```

The engine tests replay `../web/src/engine/fixtures/cases.json`, the same file the web tests use.
The service tests use fake cameras and detectors and a simulated PLC on local ports 5521 and 5531-5535.
