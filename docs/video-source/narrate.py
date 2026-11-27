"""Records the narration for each scene and writes the scene lengths to scenes.json.
Usage: python narrate.py <path to ffmpeg>     (with a Python that has edge-tts installed)"""
import asyncio, json, re, subprocess, sys
from pathlib import Path
import edge_tts

HERE = Path(__file__).parent
FFMPEG = sys.argv[1]

SCENES = [
    ('hero', "Meet IRIS. A camera system that watches a conveyor belt, and stops it before a tear can run the whole length."),
    ('overview', "This is the operator station. Three belts, each watched by a camera. While everything is normal, the screen stays calm and grey. Colour only ever means one thing: something needs you."),
    ('tear', "Now a tear passes the camera. One picture is never enough. The detector has to see it in eight of ten frames. Then IRIS raises a priority one alarm, and stops the belt by itself."),
    ('trip', "The operator sees the picture, where on the belt it happened, and the command sent to the P L C. The belt stays stopped until someone acknowledges the alarm, and writes down what they found."),
    ('blind', "And if a camera goes dark, IRIS says so. A belt that nobody can see is never shown as healthy."),
    ('test', "You can test it yourself. Pick a sample, or upload your own photograph, and see exactly what the detector finds."),
    ('honest', "The detector was written and trained for this project, and every number is measured on pictures it never saw. No false alarms on undamaged belt. And where it fails, on hand held photographs, the results say so."),
    ('close', "IRIS. Open tools, public pictures, honest numbers. Try it in your browser."),
]


def duration(path):
    out = subprocess.run([FFMPEG, '-hide_banner', '-i', str(path)], capture_output=True, text=True).stderr
    h, m, s = re.search(r'Duration: (\d+):(\d+):([\d.]+)', out).groups()
    return int(h) * 3600 + int(m) * 60 + float(s)


async def main():
    (HERE / 'audio').mkdir(exist_ok=True)
    scenes = []
    for name, text in SCENES:
        path = HERE / 'audio' / f'{name}.mp3'
        for attempt in range(5):
            try:
                # Written as a name so the voice says "eye-ris", not the four letters.
                await edge_tts.Communicate(text.replace('IRIS', 'Iris'), 'en-US-AvaNeural', rate='-4%').save(str(path))
                break
            except Exception as failed:
                print('retry', name, str(failed)[:80])
                await asyncio.sleep(3)
        spoken = duration(path)
        scenes.append({'name': name, 'spoken': round(spoken, 2), 'length': round(spoken + 1.5, 2)})
        print(name, round(spoken, 1))
    (HERE / 'scenes.json').write_text(json.dumps(scenes, indent=1))
    print('total', round(sum(s['length'] for s in scenes), 1))

asyncio.run(main())
