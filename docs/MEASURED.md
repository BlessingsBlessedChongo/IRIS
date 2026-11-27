# Measured results

Every number on this page comes from pictures the detector never saw while it was being trained
or tuned. They are produced by `python -m iris_model.evaluate` and written here by `python -m iris_model.report`;
nothing is typed in by hand.

> **What this does and does not show.** The pictures are public belt-damage datasets, not footage
> from a working mine. The numbers say how well the detector separates damage from sound belt on
> those pictures. They do not say how it would perform on a particular belt, camera or light.

## The pictures

| Source | What it is | Pictures | Licence |
|---|---|---|---|
| [mine](https://universe.roboflow.com/sample-wy2mp/conveyor-belt-damage) | Belts at an open-pit mine, photographed from the walkway. | 922 | CC BY 4.0 |
| [lab](https://universe.roboflow.com/test-yfiry/conveyor-belt-damage-ucjlj) | A test belt filmed from above, with cut holes, tears and a mechanical joint. | 651 | CC BY 4.0 |
| [field](https://universe.roboflow.com/samruddhi-uxs8x/conveyor-belt-tear) | Mixed photographs and camera stills of torn and undamaged belts. | 699 | CC BY 4.0 |

| Part | Pictures | Scenes | Used for |
|---|---|---|---|
| train | 1624 | 500 | training |
| val | 301 | 107 | choosing the best epoch and the thresholds |
| test | 347 | 108 | the results below, once |

The split is by scene, not by picture. One source published every photograph as 21 rotated and
stretched copies, and another is made of consecutive video frames. Had those been split picture by
picture, near-copies of the test pictures would have sat in the training set and every score below
would be inflated. All copies of a scene are kept in one part.

## Per defect

A found defect is a box of the right class that overlaps the labelled one by at least half (IoU 0.5).

| Class | Labelled | Found | Missed | Wrong boxes | Recall | Precision | AP50 |
|---|---|---|---|---|---|---|---|
| tear | 480 | 186 | 294 | 66 | 38.8% | 73.8% | 0.416 |
| hole | 125 | 110 | 15 | 3 | 88.0% | 97.4% | 0.953 |
| impact | 20 | 0 | 20 | 0 | 0.0% | n/a | 0.000 |
| joint | 167 | 53 | 114 | 37 | 31.7% | 58.9% | 0.321 |

Mean AP50 over the classes: **0.423**.

A joint (a mechanical splice or a repair patch) is a class of its own because it is the thing most
easily mistaken for damage. It is recorded and never raises an alarm.

## Per picture: would the alarm be right?

| | Pictures | Alarm raised | Rate |
|---|---|---|---|
| Damaged (a tear, hole or impact is labelled) | 281 | 149 | 53.0% found |
| Undamaged | 66 | 0 | 0.0% false alarms |

This is the single-picture rate. The station does not alarm on one picture: it needs the same
class in 3 of the last 5 analysed frames, and a belt stop needs a tear in 8 of the last 10.

## By source: where it works and where it does not

The three sources are very different kinds of picture, and the average above hides that.

| Source | Test pictures | Scenes | Damaged pictures that raise an alarm | False alarms on undamaged | Defects found (right class, IoU 0.5) |
|---|---|---|---|---|---|
| field | 105 | 97 | 74/90 (82.2%) | 0/15 | tear 75/159 |
| lab | 96 | 4 | 64/67 (95.5%) | 0/29 | tear 111/113, hole 110/125, joint 29/29 |
| mine | 146 | 7 | 11/124 (8.9%) | 0/22 | tear 0/208, impact 0/20, joint 24/138 |

The detector does not work on the **mine** source: 11 of 124 damaged pictures raise an alarm.
That source has only 31 scenes to train on, photographed by hand from changing angles, and every scene in the
test part is one the detector has never seen. It raises no false alarms there, but it misses nearly all the damage.
The honest reading: with a camera fixed above the belt (the lab and field sources, and the job this system
is built for) the detector is useful; on hand-held photographs of a belt it has never seen, it is not.

## Thresholds

Chosen on the validation part (the score with the best balance of found and wrong boxes), then frozen.

| Class | Score needed |
|---|---|
| tear | 0.32 |
| hole | 0.49 |
| impact | 0.38 |
| joint | 0.37 |

## The model

- Input: 416 x 416 pixels. File size: 11.6 MB.
- Best epoch: 75 (validation mean AP50 0.5913).
- Speed: 202.2 ms a frame on the processor of the machine that ran the evaluation.

## Known weak points

- The weakest class is **impact** (AP50 0.000).
- The mine source, as described above: too few scenes to learn from.
- The lab source is consecutive video frames of a few scenes, so its high scores come from a handful of belts and lighting set-ups.
- Some classes have few test examples (impact: 20, hole: 125, joint: 167, tear: 480), so their figures move a lot with a handful of pictures.
- Labels in the public sets are loose in places (a box around a whole worn area), which costs overlap score.
- No night footage, no wet belt, no belt carrying ore: the detector has not been measured on those.
