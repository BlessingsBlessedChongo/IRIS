"""Joins the recorded scenes, lays the narration over them and puts the music underneath.
Usage: python assemble.py     (needs imageio-ffmpeg and numpy)"""
import json, subprocess, sys
from pathlib import Path
import imageio_ffmpeg

HERE = Path(__file__).parent
FF = imageio_ffmpeg.get_ffmpeg_exe()
FADE = 0.4
LEAD = 0.55

scenes = json.loads((HERE / 'scenes.json').read_text())
parts = [(s['name'], s['length'] + (1.2 if s['name'] == 'close' else 0)) for s in scenes]

cmd = [FF, '-y', '-loglevel', 'error']
for name, _ in parts:
    cmd += ['-i', str(HERE / 'clips' / f'{name}.webm')]
for name, _ in parts:
    cmd += ['-i', str(HERE / 'audio' / f'{name}.mp3')]

starts, at = [], 0.0
for _, length in parts:
    starts.append(at)
    at += length - FADE
total = at + FADE

music = HERE / 'music.wav'
subprocess.run([sys.executable, str(HERE / 'music.py'), f'{total:.2f}', str(music)], check=True)
cmd += ['-i', str(music)]

graph = []
for i, (_, length) in enumerate(parts):
    graph.append(f'[{i}:v]fps=30,scale=1280:720:flags=lanczos,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=40,'
                 f'trim=duration={length:.3f},setpts=PTS-STARTPTS[v{i}]')
previous = 'v0'
for i in range(1, len(parts)):
    graph.append(f'[{previous}][v{i}]xfade=transition=fade:duration={FADE}:offset={starts[i]:.3f}[x{i}]')
    previous = f'x{i}'
graph.append(f'[{previous}]fade=t=in:st=0:d=0.5,fade=t=out:st={total - 0.9:.2f}:d=0.9[video]')

n = len(parts)
voices = []
for k in range(n):
    ms = int((starts[k] + LEAD) * 1000)
    graph.append(f'[{n + k}:a]aresample=44100,aformat=channel_layouts=stereo,volume=1.35,adelay={ms}|{ms}[n{k}]')
    voices.append(f'[n{k}]')
graph.append(f'[{2 * n}:a]volume=0.13[bed]')
graph.append(''.join(voices) + f'[bed]amix=inputs={n + 1}:normalize=0,alimiter=limit=0.95,atrim=duration={total:.3f}[audio]')

out = HERE / 'meet-iris.mp4'
cmd += ['-filter_complex', ';'.join(graph), '-map', '[video]', '-map', '[audio]', '-r', '30', '-c:v', 'libx264', '-preset', 'medium',
        '-crf', '22', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-c:a', 'aac', '-b:a', '160k', '-t', f'{total:.3f}', '-movflags', '+faststart', str(out)]
subprocess.run(cmd, check=True)
print('video', round(total, 1), 's ->', out, round(out.stat().st_size / 1048576, 1), 'MB')
