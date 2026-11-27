# IRIS: conveyor belt damage monitoring

A camera watches a conveyor belt. When it sees a longitudinal tear, a hole or impact damage, the
operator gets an alarm with the picture, the position on the belt and what to do. When a tear is
confirmed, the belt is stopped through the PLC before the tear runs the length of the belt.

A belt that rips end to end can cost a mine days of production. The usual protection is a person
walking the belt, or rip-detection loops built into the belt. IRIS is a study of how far a small
camera system can go using only open tools and public pictures.

**Try it: https://iris-belt-monitor.vercel.app** (runs entirely in your browser; the Overview has a short guide, and "Test a picture" analyses your own belt photograph).

![The belt view after a confirmed tear has stopped the belt](docs/img/belt-stopped.png)

A 90-second narrated film of the station: [watch it](https://iris-belt-monitor.vercel.app/video/meet-iris.mp4) (the scripts that made it are in [`docs/video-source`](docs/video-source)).

> **What this is.** A working demonstration built on public belt-damage pictures, with every result
> measured on pictures the detector never trained on. It has not been installed on a belt, and it is
> not connected to any mine or company. The plant, the belts and the PLC in the demo are simulated.

## What is in here

| Folder | What it is | Built with |
|---|---|---|
| [`model/`](model) | The detector: data preparation, training, evaluation, export | Python, PyTorch |
| [`web/`](web) | The operator station: runs the detector in the browser, raises and manages alarms | TypeScript, React, ONNX Runtime Web |
| [`edge/`](edge) | The service that sits beside the belt: camera, detector, belt stop over Modbus TCP, journal | Python, ONNX Runtime, pymodbus |

The station and the edge service run the same model file and the same alarm rules. The rules are
written twice (TypeScript and Python) and both are tested against one shared file of scripted cases,
[`web/src/engine/fixtures/cases.json`](web/src/engine/fixtures/cases.json), so they cannot drift apart unnoticed.

## Measured results

Measured once, on 347 held-back test pictures. Full tables, method and weak points: [docs/MEASURED.md](docs/MEASURED.md).

| Kind of picture | Damaged pictures that raise an alarm | False alarms on undamaged belt |
|---|---|---|
| Test belt filmed from above (lab) | 64 of 67 | 0 of 29 |
| Mixed photographs and camera stills (field) | 74 of 90 | 0 of 15 |
| Hand-held photographs at an open-pit mine | 11 of 124 | 0 of 22 |
| **All** | **149 of 281** | **0 of 66** |

The third row is a failure, and it is reported as one. That source holds 44 photographs in all,
taken by hand from changing angles; 31 were available for training, and the detector does not carry
over from them to belts it has never seen. With a camera fixed above the belt, which is the job this
system is built for, the detector is useful. It raised no false alarm on any undamaged test picture.

Two things keep these numbers honest:

- **The split is by scene.** One source published every photograph as 21 rotated copies, another is
  consecutive video frames. Splitting picture by picture would put near-copies of the test pictures
  in the training set. All copies of a scene stay in one part.
- **Thresholds are chosen on the validation part and then frozen.** The test part is used once.

## The detector

A small centre-point detector written for this project ([`model/iris_model/net.py`](model/iris_model/net.py)):
a MobileNetV3 backbone from torchvision, a light top-down neck, and three heads that predict where
a defect's centre is, how big it is, and a sub-cell offset. There are no anchors and no non-maximum
suppression. The step that turns the maps into boxes is part of the exported file, so the browser,
the edge service and the evaluation all get finished boxes from one place.

- 11.6 MB as ONNX, 416 x 416 input, about 0.2 s a frame on one laptop processor core in the browser.
- Four classes: tear, hole, impact, joint. A joint (a mechanical splice or repair patch) is its own
  class because it is the thing most easily mistaken for damage. It is recorded and never alarms.
- Everything used is permissively licensed (PyTorch and torchvision, BSD).

## The alarm rules

One picture never raises an alarm. The rules use the vocabulary of ISA-18.2 alarm management:

- An alarm needs the same class of damage in 3 of the last 5 analysed frames.
- A belt stop needs a tear in 8 of the last 10 frames, at a higher score.
- The stop is latched. Restarting needs the alarm acknowledged and a written inspection note.
- An operator can mark an alarm "Not damage" with a reason; that class is then shelved on that belt for 10 minutes.
- A camera that is lost, dark, blurred or slow puts the belt in NOT MONITORED. The system never shows "healthy" for a belt it cannot see.

## The operator station

The screens follow ISA-101 high-performance HMI practice: calm greys while the plant is normal,
colour only for alarms, and every priority shown by shape and number as well as colour.

![Overview with three belts running](docs/img/overview.png)

The demo replays held-back test pictures as three camera feeds, and can also use a video file or
a webcam. Everything runs in the browser; no picture leaves the machine.

```
cd web
npm ci
npm run dev
```

## The edge service

Reads a camera or video, runs the detector and the alarm rules, and stops the belt by writing one
Modbus TCP coil, then reading it back. The stop only counts when the coil reads ON; otherwise it is
retried on every frame and the failure is written down. Every event goes into an append-only
journal in which each entry carries the hash of the one before, so a changed or removed entry shows.

```
cd edge
pip install -r requirements.txt
python -m iris_edge.sim_plc 5020
python -m iris_edge --source belt.mp4 --belt CV-101 --model ../web/public/model --plc 127.0.0.1:5020 --journal iris.db
```

See [edge/README.md](edge/README.md).

## Train it yourself

You need a free Roboflow account for the dataset downloads.

- **On a free Colab graphics card (about 50 minutes):** open [`model/IRIS_train.ipynb`](model/IRIS_train.ipynb) in Colab and run all.
- **Locally:**

```
cd model
pip install -r requirements.txt
ROBOFLOW_API_KEY=... python -m iris_model.data
python -m iris_model.train --out runs
python -m iris_model.evaluate runs/best.pt
python -m iris_model.report runs
```

The last step publishes the model into the station and rewrites `docs/MEASURED.md` from the measurements.

## Tests

```
cd web   && npx vitest run            # alarm rules, detector plumbing, camera health
cd edge  && python -m pytest tests -q # the same alarm cases, belt stop, journal, service
cd model && python -m pytest tests -q # box decoding, learning, export
```

## What it would take to put this on a real belt

- Footage from the belt itself, in its own light, including wet belt, night and loaded belt. None of that is in the public pictures.
- A fixed, lit camera position at a point where the belt runs empty, such as the return side.
- A real encoder input for position, and a stop circuit designed with the site's control engineers. A camera should add to the existing protection, not replace it.
- A trial period in which alarms are logged and reviewed before the stop is connected.

## Data and credits

The pictures come from three public datasets on Roboflow Universe, all under CC BY 4.0:
[conveyor-belt-damage](https://universe.roboflow.com/sample-wy2mp/conveyor-belt-damage),
[conveyor-belt-damage-ucjlj](https://universe.roboflow.com/test-yfiry/conveyor-belt-damage-ucjlj) and
[conveyor-belt-tear](https://universe.roboflow.com/samruddhi-uxs8x/conveyor-belt-tear).
The demo feeds in `web/public/feed` are test pictures from those sets.
