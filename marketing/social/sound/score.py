#!/usr/bin/env python3
"""Sound for "The line" films.

Every sound here is made from scratch with maths (no samples, no music library),
so the audio is ours to use anywhere, including TikTok business accounts.

The shape works like a short trailer:
  a quiet, detailed opening  ->  a drop when time starts to fly
  ->  a steady pulse while the day runs  ->  a release when she sits down
  ->  a rising swell as her line straightens  ->  one hit on the Chairline name, then a long tail.
Sound effects sit on the moments in the picture (taps, the text, the shop bell, the bus doors).

Usage (from marketing/social):
  python3 sound/score.py 09 10 11        # writes the sound into export/videos/NN-*.mp4
  python3 sound/score.py 09 --wav a.wav  # only write the WAV

Needs: numpy, scipy (pip install numpy scipy) and ffmpeg.
"""
import os
import re
import subprocess
import sys
import tempfile

import numpy as np
import scipy.signal as sg
from scipy.io import wavfile
from scipy.ndimage import minimum_filter1d

SR = 48000
RNG = np.random.default_rng(11)
HERE = os.path.dirname(os.path.abspath(__file__))
VIDEOS = os.path.join(HERE, '..', 'export', 'videos')


def N(sec):
    return int(round(sec * SR))


def ts(n):
    return np.arange(n) / SR


def hz(m):
    return 440.0 * 2 ** ((np.asarray(m, dtype=float) - 69) / 12)


_PC = {'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'Gb': 6,
       'G': 7, 'G#': 8, 'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11}


def m(name):
    g = re.fullmatch(r'([A-G][#b]?)(-?\d)', name)
    return _PC[g[1]] + 12 * (int(g[2]) + 1)


def ch(s):
    return [m(x) for x in s.split()]


def lp(x, fc, order=2):
    return sg.sosfilt(sg.butter(order, fc, 'low', fs=SR, output='sos'), x, axis=0)


def hp(x, fc, order=2):
    return sg.sosfilt(sg.butter(order, fc, 'high', fs=SR, output='sos'), x, axis=0)


def bp(x, lo, hi, order=2):
    return sg.sosfilt(sg.butter(order, [lo, hi], 'band', fs=SR, output='sos'), x, axis=0)


def ramp(n, a, r):
    """Smooth (raised-cosine) attack a and release r, in seconds, over n samples."""
    e = np.ones(n)
    na, nr = min(n, max(1, N(a))), min(n, max(1, N(r)))
    e[:na] = 0.5 - 0.5 * np.cos(np.pi * np.arange(na) / na)
    e[n - nr:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(nr) / nr)
    return e


def noise(n):
    return RNG.standard_normal(n)


def pink(n):
    X = np.fft.rfft(noise(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    X /= np.maximum(f, 20) ** 0.5
    y = np.fft.irfft(X, n)
    return y / (np.std(y) + 1e-12)


# ---------------------------------------------------------------- instruments

def _saw(f, n, fc, cap=36):
    """Band-limited, soft-filtered saw made from sines."""
    t = ts(n)
    out = np.zeros(n)
    k = 1
    while k * f < min(fc * 3, 15000) and k <= cap:
        a = (1 / k) / np.sqrt(1 + (k * f / fc) ** 4)
        out += a * np.sin(2 * np.pi * k * f * t + RNG.uniform(0, 2 * np.pi))
        k += 1
    return out


def pad(notes, dur, fc=1200, a=1.2, r=1.6, air=0.0):
    """Warm, slowly moving chord. Stereo: each side is detuned the other way."""
    n = N(dur)
    t = ts(n)
    L, R = np.zeros(n), np.zeros(n)
    for mn in notes:
        f = float(hz(mn))
        L += _saw(f * 2 ** (-5 / 1200), n, fc) + 0.5 * _saw(f * 2 ** (3 / 1200), n, fc)
        R += _saw(f * 2 ** (5 / 1200), n, fc) + 0.5 * _saw(f * 2 ** (-3 / 1200), n, fc)
    lfo = 1 + 0.07 * np.sin(2 * np.pi * 0.21 * t + RNG.uniform(0, 6))
    e = ramp(n, a, r) * lfo / (len(notes) * 1.6)
    st = np.stack([L * e, R * e], 1)
    if air:
        h = hp(np.stack([pink(n), pink(n)], 1), 5000) * 0.04 * air
        st += h * e[:, None]
    return st


def pluck(mn, dur=2.6, dec=1.1, bright=0.55):
    """Soft felt-piano / mallet note."""
    f = float(hz(mn))
    n = N(dur)
    t = ts(n)
    out = np.zeros(n)
    for k in range(1, 9):
        fk = k * f * np.sqrt(1 + 0.00035 * k * k)
        if fk > 15000:
            break
        a = (1 / k ** 1.5) * bright ** (k - 1)
        out += a * np.sin(2 * np.pi * fk * t + RNG.uniform(0, 6)) * np.exp(-t * (1 + 0.8 * (k - 1)) / dec)
    out *= np.minimum(1, t / 0.004)
    out += lp(noise(n), 2400) * np.exp(-t / 0.004) * 0.08
    return out * ramp(n, 0.0005, 0.05)


def bell(mn, dur=3.0, dec=1.3):
    """Glassy bell; used for the text and for the Chairline motif."""
    f = float(hz(mn))
    n = N(dur)
    t = ts(n)
    parts = [(1, 1, 1), (2.0, 0.42, 0.7), (3.01, 0.2, 0.45), (4.22, 0.1, 0.3), (5.41, 0.05, 0.22)]
    out = sum(a * np.sin(2 * np.pi * f * r * t + RNG.uniform(0, 6)) * np.exp(-t / (dec * d))
              for r, a, d in parts if f * r < 9000)
    return out * np.minimum(1, t / 0.002) * ramp(n, 0.0005, 0.05)


def tap():
    """A finger tap on a phone screen."""
    n = N(0.06)
    t = ts(n)
    nz = bp(noise(n), 1800, 6000) * np.exp(-t / 0.0025)
    blip = np.sin(2 * np.pi * 1650 * t) * np.exp(-t / 0.010) * 0.5
    return (nz * 0.6 + blip) * ramp(n, 0.0003, 0.01)


def tick(accent=False):
    """Clock tick for the fast-forward."""
    n = N(0.03)
    t = ts(n)
    nz = lp(hp(noise(n), 3000), 9000) * np.exp(-t / 0.0016)
    tone = np.sin(2 * np.pi * (4200 if accent else 3600) * t) * np.exp(-t / 0.004) * 0.4
    return (nz + tone) * (1 if accent else 0.6)


def kick(f0=44, f1=115):
    """Soft, round heartbeat kick."""
    n = N(0.7)
    t = ts(n)
    f = f0 + (f1 - f0) * np.exp(-t / 0.035)
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = (np.sin(ph) + 0.35 * np.sin(2 * ph) + 0.12 * np.sin(3 * ph)) * np.exp(-t / 0.26)
    click = lp(noise(n), 1500) * np.exp(-t / 0.003) * 0.18
    return (body + click) * np.minimum(1, t / 0.0008) * ramp(n, 0.0005, 0.05)


def bass(mn, dur=0.25):
    f = float(hz(mn))
    n = N(dur)
    t = ts(n)
    s = np.sin(2 * np.pi * f * t) + 0.32 * np.sin(2 * np.pi * 2 * f * t) + 0.1 * np.sin(2 * np.pi * 3 * f * t)
    return s * np.minimum(1, t / 0.006) * np.exp(-t / 0.13) * ramp(n, 0.001, 0.03)


def sub(mn, dur, a=0.6, r=1.0):
    n = N(dur)
    return 0.45 * np.sin(2 * np.pi * float(hz(mn)) * ts(n)) * ramp(n, a, r)


def _sweep(n, f0, f1, width=0.45, curve=1.0):
    x = noise(n)
    f, tt, Z = sg.stft(x, SR, nperseg=2048)
    prog = np.clip(tt / (n / SR), 0, 1) ** curve
    fc = f0 * (f1 / f0) ** prog
    W = np.exp(-0.5 * (np.log(np.maximum(f[:, None], 1) / fc[None, :]) / width) ** 2)
    _, y = sg.istft(Z * W, SR, nperseg=2048)
    y = y[:n] if len(y) >= n else np.pad(y, (0, n - len(y)))
    return y / (np.abs(y).max() + 1e-12)


def riser(dur, f0=250, f1=6500, tone=None):
    """Noise that rises in pitch and level into a hit; tone=(from, to) adds a gliding note."""
    n = N(dur)
    e = np.linspace(0, 1, n) ** 2.4
    L, R = _sweep(n, f0, f1) * e, _sweep(n, f0, f1) * e
    if tone:
        mm = tone[0] + (tone[1] - tone[0]) * np.linspace(0, 1, n) ** 1.6
        g = np.sin(2 * np.pi * np.cumsum(hz(mm)) / SR) * e * 0.35
        L, R = L + g, R + g
    st = np.stack([L, R], 1)
    return st * ramp(n, 0.05, 0.004)[:, None]


def whoosh(dur=0.45, up=True):
    """A card sliding in (up) or out."""
    n = N(dur)
    f0, f1 = (350, 2600) if up else (2600, 350)
    y = _sweep(n, f0, f1, width=0.6)
    return y * np.sin(np.pi * np.linspace(0, 1, n)) ** 2


def impact(dur=4.5):
    """The hit on the Chairline name: a deep drop, a short thump and some air."""
    n = N(dur)
    t = ts(n)
    f = 31 + 40 * np.exp(-t / 0.22)
    ph = 2 * np.pi * np.cumsum(f) / SR
    low = (np.sin(ph) + 0.4 * np.sin(2 * ph) + 0.15 * np.sin(3 * ph)) * np.exp(-t / 1.2)
    body = lp(noise(n), 700) * np.exp(-t / 0.22) * 0.55
    thump = lp(noise(n), 3500) * np.exp(-t / 0.018) * 0.4
    return (low + body + thump) * np.minimum(1, t / 0.0015) * ramp(n, 0.0005, 0.5)


def drop():
    """Smaller hit for the moment time starts to fly."""
    n = N(2.2)
    t = ts(n)
    f = 36 + 30 * np.exp(-t / 0.15)
    ph = 2 * np.pi * np.cumsum(f) / SR
    low = (np.sin(ph) + 0.4 * np.sin(2 * ph)) * np.exp(-t / 0.7)
    return (low + lp(noise(n), 500) * np.exp(-t / 0.12) * 0.3) * np.minimum(1, t / 0.001) * ramp(n, 0.0005, 0.3)


def shop_bell():
    """The little bell over a salon door."""
    out = np.zeros(N(1.6))
    for i, (note, g) in enumerate([('E7', 1), ('B6', 0.8), ('E7', 0.6), ('B6', 0.45), ('E7', 0.3), ('B6', 0.2)]):
        b = bell(m(note), 1.2, 0.35) * g
        k = N(i * 0.075)
        out[k:k + len(b)] += b[:len(out) - k]
    return out


def buzz():
    """A phone vibrating twice."""
    n = N(0.62)
    t = ts(n)
    gate = (((t > 0.0) & (t < 0.2)) | ((t > 0.3) & (t < 0.5))).astype(float)
    gate = lp(gate, 45)
    s = np.sin(2 * np.pi * 172 * t) + 0.45 * np.sin(2 * np.pi * 344 * t + 1) + 0.2 * np.sin(2 * np.pi * 516 * t + 2)
    s *= 1 + 0.35 * np.sin(2 * np.pi * 31 * t)
    return lp(s, 1400) * gate


def clink():
    """A cup set down on a saucer."""
    n = N(0.5)
    t = ts(n)
    out = sum(a * np.sin(2 * np.pi * f * t) * np.exp(-t / d) for f, a, d in
              [(2390, 1, 0.12), (5130, 0.6, 0.06), (7340, 0.35, 0.04), (3610, 0.4, 0.08)])
    return (out + hp(noise(n), 3000) * np.exp(-t / 0.003) * 0.5) * np.minimum(1, t / 0.0005)


def snip():
    """Scissors."""
    out = np.zeros(N(0.12))
    for k0 in (0, N(0.045)):
        n = N(0.05)
        t = ts(n)
        s = bp(noise(n), 3000, 9000) * np.exp(-t / 0.004) + np.sin(2 * np.pi * 4300 * t) * np.exp(-t / 0.006) * 0.3
        out[k0:k0 + n] += s
    return out


def hiss(dur=0.7):
    """Bus doors opening."""
    n = N(dur)
    t = ts(n)
    return hp(noise(n), 2200) * np.minimum(1, t / 0.01) * np.exp(-t / 0.25)


def chirp():
    """One small morning bird."""
    out = np.zeros(N(0.5))
    for i in range(RNG.integers(2, 4)):
        n = N(0.07)
        t = ts(n)
        f = 3300 + 1500 * (t / t[-1]) ** 0.7 + RNG.uniform(-200, 200)
        s = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * t / t[-1]) ** 2
        k = N(i * 0.11)
        out[k:k + n] += s
    return out


def scan():
    """The phone reading the poster's code."""
    n = N(0.16)
    t = ts(n)
    f = np.where(t < 0.06, 1320, 1760)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * ramp(n, 0.003, 0.03) * np.exp(-t / 0.12)


def car(dur=1.3):
    n = N(dur)
    y = lp(bp(pink(n), 120, 2400), 1800)
    return y * np.exp(-0.5 * ((ts(n) - dur / 2) / (dur / 5)) ** 2)


def engine(dur, f_of_t):
    """Bus engine; f_of_t gives its pitch (Hz) over time."""
    n = N(dur)
    f = f_of_t(ts(n))
    ph = 2 * np.pi * np.cumsum(f) / SR
    s = sum((1 / k) * np.sin(k * ph + RNG.uniform(0, 6)) for k in range(1, 14))
    s *= 1 + 0.5 * np.sin(ph / 3)
    return lp(s, 380)


def street(dur):
    n = N(dur)
    t = ts(n)
    L, R = lp(pink(n), 260), lp(pink(n), 260)
    am = 1 + 0.3 * np.sin(2 * np.pi * 0.13 * t)
    return np.stack([L * am, R * am], 1)


def night(dur):
    n = N(dur)
    return np.stack([lp(pink(n), 600), lp(pink(n), 600)], 1)


def reverb_ir(dur=2.8, rt=2.4):
    n = N(dur)
    t = ts(n)
    e = np.exp(-6.9 * t / rt)
    w = np.clip(t / 1.3, 0, 1)
    sides = []
    for _ in range(2):
        x = noise(n)
        sides.append((lp(x, 3800) * (1 - w) + lp(x, 900) * w * 1.5) * e)
    ir = np.stack(sides, 1)
    ir[:N(0.012)] *= np.linspace(0, 1, N(0.012))[:, None]
    ir = np.concatenate([np.zeros((N(0.022), 2)), ir])
    return ir / np.sqrt((ir ** 2).sum() / 2)


# ---------------------------------------------------------------- mixing

class Mix:
    def __init__(self, dur):
        self.dur = dur
        self.n = N(dur)
        self.bus = {b: np.zeros((self.n, 2)) for b in ('music', 'fx', 'amb', 'low')}
        self.send = np.zeros((self.n, 2))
        self.duck = np.ones(self.n)

    def put(self, sig, t, g=1.0, pan=0.0, rev=0.15, bus='fx'):
        if sig.ndim == 1:
            th = (pan + 1) * np.pi / 4
            sig = np.stack([sig * np.cos(th), sig * np.sin(th)], 1) * np.sqrt(2)
        i = N(t)
        if i < 0:
            sig, i = sig[-i:], 0
        j = min(self.n, i + len(sig))
        if j <= i:
            return
        x = sig[:j - i] * g
        self.bus[bus][i:j] += x
        self.send[i:j] += x * rev

    def pump(self, t, depth=0.45, rel=0.16):
        """Sidechain: the music dips under each kick."""
        i = N(t)
        k = ts(N(rel * 4))
        d = 1 - depth * np.minimum(1, k / 0.004) * np.exp(-k / rel)
        j = min(self.n, i + len(d))
        if j > i:
            self.duck[i:j] = np.minimum(self.duck[i:j], d[:j - i])

    def render(self, wet=0.32):
        out = self.bus['music'] * self.duck[:, None] + self.bus['fx'] + self.bus['amb'] + self.bus['low']
        ir = reverb_ir()
        rv = np.stack([sg.fftconvolve(self.send[:, c], ir[:, c])[:self.n] for c in range(2)], 1)
        out = out + rv * wet
        out = hp(out, 26, 2)
        out = out - 0.4 * lp(out, 60, 2)          # ease off the deep bass phone speakers can't play
        out[:N(0.01)] *= np.linspace(0, 1, N(0.01))[:, None]
        out[-N(0.4):] *= np.linspace(1, 0, N(0.4))[:, None] ** 2
        return out


def lufs(x):
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
        p = f.name
    write_wav(p, x)
    r = subprocess.run(['ffmpeg', '-nostats', '-i', p, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                       capture_output=True, text=True).stderr
    os.unlink(p)
    return float(re.findall(r'I:\s+(-?[\d.]+) LUFS', r)[-1])


def limit(x, ceil):
    g = np.minimum(1, ceil / np.maximum(np.abs(x).max(1), 1e-9))
    g = minimum_filter1d(g, 481)
    g = np.convolve(g, np.ones(241) / 241, mode='same')
    return x * g[:, None]


def master(x, target=-14.0, ceil_db=-1.2):
    ceil = 10 ** (ceil_db / 20)
    x = x / (np.abs(x).max() + 1e-12) * 0.5
    for _ in range(3):
        x = limit(x * 10 ** ((target - lufs(x)) / 20), ceil)
    return limit(x, ceil)


def write_wav(path, x):
    wavfile.write(path, SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))


# ---------------------------------------------------------------- the score
# Home key: G major / E minor. The same chords and the same three-note "line" motif (B-D-G)
# in every film, so the series has one sound.

EM9 = ch('E2 B2 G3 D4 F#4')
CMAJ9 = ch('C2 G2 E3 B3 D4')
CLOW = ch('C2 G2 E3 B3')
D69 = ch('D2 A2 E3 F#3 B3')
GADD9 = ch('G2 D3 A3 B3 D4')
GMAJ9 = ch('G2 D3 F#3 A3 B3 D4')
EMLOW = ch('E2 B2 G3')
MOTIF = ['B4', 'D5', 'G5']
PENTA = ['E5', 'G5', 'A5', 'B5', 'D6', 'E6', 'D6', 'B5', 'G5']


def grid(a, b, step=0.25):
    k0 = int(np.ceil(a / step - 1e-9))
    return [k * step for k in range(k0, int(np.floor(b / step + 1e-9)) + 1) if a - 1e-9 <= k * step < b]


def ff_ticks(M, a, b, g=0.10):
    for x in grid(a, b):
        M.put(tick(abs(x * 2 - round(x * 2)) < 1e-6), x, g, pan=0.25, rev=0.05)


def pulse(M, a, b, roots, kick_g=0.75, bass_g=0.22, eighths=True):
    """Heartbeat kick every half second, bass on the eighths; roots = [(time, midi), ...]."""
    for x in grid(a, b, 0.25 if eighths else 0.5):
        on_beat = abs(x * 2 - round(x * 2)) < 1e-6
        if on_beat:
            M.put(kick(), x, kick_g, rev=0.04, bus='low')
            M.pump(x)
        root = [r for (tt, r) in roots if tt <= x + 1e-6][-1]
        M.put(bass(root), x, bass_g * (1 if on_beat else 0.7), rev=0.02, bus='low')


def motif(M, t, g=0.30, octave=0, gap=0.11, rev=0.35):
    for i, note in enumerate(MOTIF):
        mn = m(note) + 12 * octave
        M.put(pluck(mn, 3.2, 1.4), t + i * gap, g, pan=(-0.25, 0, 0.25)[i], rev=rev)
        M.put(bell(mn + (0 if octave else 12), 3.0, 1.0), t + i * gap, g * 0.32, pan=(-0.25, 0, 0.25)[i], rev=rev + 0.15)


def text_chime(M, t, g=0.30):
    M.put(bell(m('A5'), 2.4, 0.9), t, g, pan=0.15, rev=0.3)
    M.put(bell(m('E6'), 2.4, 0.9), t + 0.1, g * 0.85, pan=0.15, rev=0.3)


def booked_chime(M, t, g=0.20):
    M.put(bell(m('G5'), 2.0, 0.8), t, g, pan=0.2, rev=0.3)
    M.put(bell(m('D6'), 2.0, 0.8), t + 0.07, g * 0.8, pan=0.2, rev=0.3)


def ending(M, fade, straight, fin, dur):
    """Shared ending: the world fades, a swell rises while her line straightens, one hit on the name."""
    M.put(pad(CLOW, fin - fade + 0.4, fc=750, a=0.9, r=0.5), fade, 0.42, bus='music', rev=0.3)
    M.put(riser(fin - straight + 0.9, 220, 7000, tone=(m('G4'), m('G5'))), straight - 0.9, 0.16, rev=0.25)
    M.put(impact(), fin, 0.8, rev=0.35, bus='low')
    M.put(sub(m('G1'), dur - fin, 0.02, 2.5), fin, 0.30, bus='low', rev=0)
    M.put(pad(GMAJ9, dur - fin + 0.3, fc=1700, a=0.06, r=2.6, air=1), fin, 0.55, bus='music', rev=0.4)
    motif(M, fin, 0.30, octave=1, gap=0.13, rev=0.5)
    M.put(pluck(m('D6'), 2.5, 1.2), fin + 0.6, 0.10, pan=-0.3, rev=0.5)    # tagline
    M.put(bell(m('B5'), 2.5, 0.8), fin + 1.2, 0.07, pan=0.3, rev=0.5)      # call to action


def film_09():
    """After hours: Friday night, Saturday books itself while everyone sleeps."""
    D = 17.6
    M = Mix(D)
    M.put(night(D), 0, 0.016, bus='amb', rev=0)
    # Friday 11pm: she books from her sofa
    M.put(pad(EM9, 4.2, fc=1100, a=0.5, r=0.35), 0, 0.6, bus='music', rev=0.35)
    M.put(pluck(m('E4'), 3, 1.6), 0.3, 0.10, pan=-0.2, rev=0.5)
    M.put(bell(m('G5'), 1.6, 0.6), 1.25, 0.10, rev=0.3)          # her phone lights up
    M.put(whoosh(0.45), 1.22, 0.08, rev=0.1)
    for x in (1.75, 2.0, 2.25):
        M.put(tap(), x, 0.22, pan=0.35, rev=0.08)
    booked_chime(M, 2.45)
    M.put(pluck(m('B4'), 2.5, 1.2), 3.05, 0.20, pan=-0.3, rev=0.35)  # her block lands on Saturday
    M.put(whoosh(0.45, up=False), 3.75, 0.07, rev=0.1)
    M.put(riser(0.75, 400, 5000), 3.2, 0.10, rev=0.1)
    # The night flies by: drop, a low drone, the clock racing, bookings landing one by one
    M.put(drop(), 3.95, 0.6, bus='low', rev=0.25)
    M.put(pad(EMLOW, 3.95, fc=520, a=0.08, r=0.6), 3.95, 0.5, bus='music', rev=0.4)
    M.put(sub(m('E1'), 3.9, 0.05, 0.6), 3.95, 0.22, bus='low', rev=0)
    ff_ticks(M, 3.95, 9.8)
    lands = [4.8, 5.25, 5.7, 6.3, 7.0, 7.65, 8.4, 8.85, 9.25]
    for i, (x, note) in enumerate(zip(lands, PENTA)):
        M.put(pluck(m(note), 2.4, 1.0), x, 0.17, pan=((i % 3) - 1) * 0.35, rev=0.35)
    for x in (4.1, 5.0, 5.3, 7.65, 7.85, 8.05):                   # lights off for the night, on in the morning
        M.put(tap(), x, 0.05, pan=-0.4, rev=0.1)
    # Morning: the pulse starts, birds, the door sign flips to OPEN
    M.put(riser(0.9, 300, 6000), 6.75, 0.12, rev=0.1)
    M.put(pad(CMAJ9, 2.2, fc=1500, a=0.1, r=0.4, air=0.6), 7.65, 0.45, bus='music', rev=0.35)
    M.put(pad(D69, 1.75, fc=1500, a=0.08, r=0.4, air=0.6), 9.65, 0.45, bus='music', rev=0.35)
    pulse(M, 7.65, 11.15, [(7.65, m('C2')), (9.65, m('D2'))])
    for x in (7.9, 8.3, 8.75, 9.4):
        M.put(chirp(), x, 0.035, pan=float(RNG.uniform(-0.7, 0.7)), rev=0.35)
    M.put(shop_bell(), 9.05, 0.12, pan=0.1, rev=0.3)
    # 10:00, she's in Ella's chair
    motif(M, 11.15)
    M.put(pad(GADD9, 1.6, fc=1600, a=0.05, r=0.8, air=0.6), 11.15, 0.5, bus='music', rev=0.4)
    M.put(sub(m('G1'), 1.4, 0.05, 0.8), 11.15, 0.25, bus='low', rev=0)
    ending(M, 12.3, 13.4, 14.25, D)
    return M


def film_10():
    """Running late: stuck at a red light, one tap, the chair waits."""
    D = 16.8
    M = Mix(D)
    M.put(street(D), 0, 0.03, bus='amb', rev=0)
    M.put(engine(6.75, lambda t: 31 + 0 * t) * ramp(N(6.75), 0.4, 0.05), 0.2, 0.03, pan=0.2, rev=0.05, bus='amb')
    M.put(engine(2.6, lambda t: 31 + 14 * np.clip(t / 1.4, 0, 1)) * ramp(N(2.6), 0.05, 0.3), 6.75, 0.04, pan=0.2, rev=0.05, bus='amb')
    M.put(engine(1.4, lambda t: 38 + 10 * t) * ramp(N(1.4), 0.1, 1.0), 9.0, 0.035, pan=0.2, rev=0.05, bus='amb')
    # Waiting at the red light: every second counts
    M.put(pad(EM9, 5.3, fc=1000, a=0.5, r=0.3), 0, 0.6, bus='music', rev=0.35)
    for x in grid(0.5, 5.05, 0.5):
        M.put(tick(True), x, 0.06, pan=-0.3, rev=0.15)
    M.put(whoosh(0.45), 1.2, 0.08, rev=0.1)
    M.put(tap(), 2.4, 0.24, pan=-0.2, rev=0.08)
    M.put(bell(m('G5'), 1.6, 0.6), 2.55, 0.08, rev=0.3)
    booked_chime(M, 2.65, 0.17)                                    # "Ella knows you're running late."
    M.put(whoosh(0.45, up=False), 3.75, 0.07, rev=0.1)
    M.put(riser(1.15, 300, 5500), 3.9, 0.12, rev=0.1)
    # Time flies: Ella's afternoon rearranges itself
    M.put(drop(), 5.05, 0.6, bus='low', rev=0.25)
    M.put(pad(CLOW, 1.6, fc=600, a=0.08, r=0.3), 5.05, 0.5, bus='music', rev=0.4)
    M.put(sub(m('C2'), 1.5, 0.05, 0.3), 5.05, 0.2, bus='low', rev=0)
    ff_ticks(M, 5.05, 9.6)
    n = N(0.6)
    gl = np.sin(2 * np.pi * np.cumsum(hz(m('D5') + 2 * np.linspace(0, 1, n) ** 0.6)) / SR) * ramp(n, 0.02, 0.2)
    M.put(gl, 5.3, 0.07, pan=-0.2, rev=0.35)                       # her 4:00 slides to 4:10
    M.put(pluck(m('E5'), 2, 1.0), 5.8, 0.15, pan=-0.2, rev=0.3)    # LATE +10
    M.put(pluck(m('G5'), 2, 1.0), 6.25, 0.17, pan=0.1, rev=0.3)    # Lucy drops into the gap
    M.put(pluck(m('G3'), 2, 0.6), 6.25, 0.12, rev=0.2)
    # Green light: everything moves
    M.put(bell(m('B5'), 1.8, 0.7), 6.5, 0.10, pan=0.3, rev=0.3)
    for i, x in enumerate((6.6, 6.75, 6.9, 7.05)):
        M.put(car(1.3), x, 0.10, pan=(-0.6, 0.6)[i % 2], rev=0.1)
    M.put(pad(CMAJ9, 2.0, fc=1500, a=0.08, r=0.4, air=0.6), 6.5, 0.45, bus='music', rev=0.35)
    M.put(pad(D69, 1.6, fc=1500, a=0.08, r=0.4, air=0.6), 8.5, 0.45, bus='music', rev=0.35)
    pulse(M, 6.5, 10.1, [(6.5, m('C2')), (8.5, m('D2'))])
    for x in (7.7, 8.05, 8.4, 8.75, 9.05):                         # Ella's quick fringe trim
        M.put(snip(), x, 0.05, pan=-0.15, rev=0.2)
    M.put(hiss(0.7), 8.78, 0.05, pan=0.3, rev=0.2)                 # bus doors
    # 4:10, she's in the chair
    motif(M, 10.1)
    M.put(pad(GADD9, 1.6, fc=1600, a=0.05, r=0.8, air=0.6), 10.1, 0.5, bus='music', rev=0.4)
    M.put(sub(m('G1'), 1.4, 0.05, 0.8), 10.1, 0.25, bus='low', rev=0)
    ending(M, 11.3, 12.4, 13.25, D)
    return M


def film_11():
    """First free: she doesn't mind who, so she gets the first free chair."""
    D = 16.8
    M = Mix(D)
    M.put(street(D), 0, 0.022, bus='amb', rev=0)
    M.put(pad(EM9, 6.6, fc=1100, a=0.5, r=0.3), 0, 0.58, bus='music', rev=0.35)
    for i, x in enumerate(grid(0.5, 6.3, 0.5)):                    # a light walking figure
        M.put(pluck(m(['E4', 'B4', 'D5', 'B4'][i % 4]), 1.5, 0.6, 0.45), x, 0.06, pan=0.2, rev=0.3)
    M.put(bell(m('G5'), 1.6, 0.6), 2.2, 0.08, rev=0.3)
    M.put(scan(), 2.35, 0.10, pan=0.2, rev=0.2)
    M.put(whoosh(0.45), 2.4, 0.08, rev=0.1)
    M.put(tap(), 3.35, 0.22, pan=-0.3, rev=0.08)                   # First free
    M.put(tap(), 3.85, 0.22, pan=-0.3, rev=0.08)                   # Take my place
    booked_chime(M, 3.95)
    M.put(whoosh(0.45, up=False), 4.25, 0.07, rev=0.1)
    for i, note in enumerate(['E5', 'G5', 'A5']):                  # a thread to each chair
        M.put(pluck(m(note), 2.2, 1.0), 4.45 + i * 0.12, 0.14, pan=(-0.45, 0, 0.45)[i], rev=0.4)
    M.put(clink(), 6.5, 0.06, pan=0.3, rev=0.25)                   # coffee
    # Time flies while she has her coffee
    M.put(drop(), 6.35, 0.55, bus='low', rev=0.25)
    M.put(pad(CMAJ9, 1.95, fc=1100, a=0.08, r=0.15), 6.35, 0.45, bus='music', rev=0.35)
    ff_ticks(M, 6.35, 8.2)
    pulse(M, 6.35, 8.2, [(6.35, m('C2'))])
    M.put(riser(0.85, 400, 6000), 7.35, 0.10, rev=0.1)
    # The one text: everything stops for it
    M.put(buzz(), 8.2, 0.10, pan=0.1, rev=0.1)
    text_chime(M, 8.22)
    M.put(pad(CMAJ9, 1.3, fc=1700, a=0.03, r=0.6, air=0.8), 8.2, 0.42, bus='music', rev=0.45)
    M.put(pluck(m('B5'), 2.2, 1.2), 8.45, 0.12, pan=0.4, rev=0.4)  # Sam's thread holds
    M.put(pad(D69, 1.75, fc=1400, a=0.4, r=0.4, air=0.5), 8.75, 0.45, bus='music', rev=0.35)
    pulse(M, 8.75, 10.3, [(8.75, m('D2'))], kick_g=0.55, eighths=False)
    # 11:40, she's in Sam's chair
    motif(M, 10.3)
    M.put(pad(GADD9, 1.6, fc=1600, a=0.05, r=0.8, air=0.6), 10.3, 0.5, bus='music', rev=0.4)
    M.put(sub(m('G1'), 1.4, 0.05, 0.8), 10.3, 0.25, bus='low', rev=0)
    ending(M, 11.3, 12.4, 13.25, D)
    return M


# ---------------------------------------------------------------- shared moments

def opening(M, dur, chord=EM9, g=0.6, fc=1100):
    M.put(pad(chord, dur, fc=fc, a=0.5, r=0.3), 0, g, bus='music', rev=0.35)


def walking(M, a, b, g=0.06):
    """A light walking figure under the opening."""
    for i, x in enumerate(grid(a, b, 0.5)):
        M.put(pluck(m(['E4', 'B4', 'D5', 'B4'][i % 4]), 1.5, 0.6, 0.45), x, g, pan=0.2, rev=0.3)


def phone_in(M, t):
    M.put(whoosh(0.45), t - 0.08, 0.08, rev=0.1)


def phone_out(M, t):
    M.put(whoosh(0.45, up=False), t - 0.1, 0.07, rev=0.1)


def taps(M, *times, pan=0.3, g=0.22):
    for x in times:
        M.put(tap(), x, g, pan=pan, rev=0.08)


def ping(M, t, note='G5', g=0.08, pan=0.0):
    M.put(bell(m(note), 1.6, 0.6), t, g, pan=pan, rev=0.3)


def sigh(M, t, g=0.10, pan=0.0):
    """Someone sees the queue and gives up: two soft notes falling."""
    M.put(pluck(m('D5'), 1.6, 0.7, 0.4), t, g, pan=pan, rev=0.35)
    M.put(pluck(m('A4'), 1.8, 0.8, 0.4), t + 0.16, g * 0.9, pan=pan, rev=0.35)


def time_flies(M, t, dur, chord=CLOW, root='C2', fc=600, g=0.6):
    """The drop when the clock starts racing: a hit, a low chord, the deep note."""
    M.put(drop(), t, g, bus='low', rev=0.25)
    M.put(pad(chord, dur, fc=fc, a=0.08, r=0.3), t, 0.5, bus='music', rev=0.4)
    M.put(sub(m(root) - 12, dur, 0.05, 0.3), t, 0.2, bus='low', rev=0)


def the_text(M, t, hold=1.3):
    """The one text: the phone buzzes, the chime, a bright chord over the stop."""
    M.put(buzz(), t, 0.10, pan=0.1, rev=0.1)
    text_chime(M, t + 0.02)
    if hold:
        M.put(pad(CMAJ9, hold, fc=1700, a=0.03, r=0.6, air=0.8), t, 0.42, bus='music', rev=0.45)


def heading_back(M, a, b, root='D2'):
    """She walks back: a lifted chord and a calm heartbeat until she sits."""
    M.put(pad(D69, b - a + 0.2, fc=1400, a=0.4, r=0.4, air=0.5), a, 0.45, bus='music', rev=0.35)
    pulse(M, a, b, [(a, m(root))], kick_g=0.55, eighths=False)


def seated(M, t):
    """She sits down: the three-note Chairline motif over the home chord."""
    motif(M, t)
    M.put(pad(GADD9, 1.6, fc=1600, a=0.05, r=0.8, air=0.6), t, 0.5, bus='music', rev=0.4)
    M.put(sub(m('G1'), 1.4, 0.05, 0.8), t, 0.25, bus='low', rev=0)


def place_moves(M, times, notes=('E5', 'G5', 'A5', 'B5')):
    """Her place in line moves up."""
    for i, x in enumerate(times):
        M.put(pluck(m(notes[i % len(notes)]), 2.2, 1.0), x, 0.15, pan=(-0.3, 0.3)[i % 2], rev=0.35)


def thud(M, t, g=0.16):
    """A block landing on the day."""
    n = N(0.4)
    tt = ts(n)
    f = 60 + 60 * np.exp(-tt / 0.02)
    M.put(np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt / 0.09) * ramp(n, 0.001, 0.05), t, g, rev=0.1, bus='low')


def typing(M, a, b, g=0.05):
    """Typing at an office keyboard."""
    x = a
    while x < b:
        n = N(0.03)
        tt = ts(n)
        k = bp(noise(n), 900, 4000) * np.exp(-tt / 0.004)
        M.put(k, x, g * float(RNG.uniform(0.6, 1)), pan=-0.25, rev=0.05)
        x += float(RNG.uniform(0.07, 0.16)) + (0.35 if RNG.random() < 0.12 else 0)


def rewind(M, a, b):
    """Time running backwards: a falling sweep and the clock ticking in reverse, faster and faster."""
    n = N(b - a)
    y = _sweep(n, 6000, 250, width=0.5, curve=0.7) * np.sin(np.pi * np.linspace(0, 1, n)) ** 0.8
    mm = m('G5') - 24 * np.linspace(0, 1, n) ** 1.3
    g = np.sin(2 * np.pi * np.cumsum(hz(mm)) / SR) * np.sin(np.pi * np.linspace(0, 1, n)) * 0.3
    M.put(y + g, a, 0.30, rev=0.3)
    M.put(pad(EMLOW, b - a + 0.1, fc=500, a=0.05, r=0.2), a, 0.35, bus='music', rev=0.3)
    x, step = a, 0.2
    while x < b - 0.02:
        M.put(tick(), x, 0.10, pan=-0.25, rev=0.05)
        x += step
        step = max(0.045, step * 0.8)


# ---------------------------------------------------------------- films 01-08

def film_01():
    """Saturday: a full nail bar. She takes her place, has a coffee, gets one text, walks back in."""
    D = 17.5
    M = Mix(D)
    M.put(street(D), 0, 0.022, bus='amb', rev=0)
    opening(M, 6.3)
    walking(M, 0.5, 5.9)
    sigh(M, 1.75, pan=0.35)                                        # someone gives up and leaves
    ping(M, 2.28)                                                  # she sees the full room
    M.put(scan(), 3.08, 0.10, pan=0.2, rev=0.2)
    phone_in(M, 3.45)
    booked_chime(M, 3.62)                                          # 4th in line
    M.put(clink(), 6.1, 0.06, pan=0.3, rev=0.25)
    time_flies(M, 6.0, 2.8)
    ff_ticks(M, 6.0, 8.8)
    pulse(M, 6.5, 8.8, [(6.5, m('C2'))])
    place_moves(M, (7.2, 8.3))
    M.put(riser(0.85, 400, 6000), 7.95, 0.10, rev=0.1)
    the_text(M, 8.8)
    heading_back(M, 9.3, 11.6)
    place_moves(M, (9.85,), ('A5',))                               # YOU'RE NEXT
    ping(M, 10.3, 'B5', 0.09)                                      # it's her turn
    seated(M, 11.6)
    phone_out(M, 11.75)
    ending(M, 12.0, 13.4, 14.25, D)
    return M


def film_02():
    """The U-turn: a morning of people turning away, rewound, then the same day with the poster."""
    D = 18.5
    M = Mix(D)
    M.put(street(D), 0, 0.022, bus='amb', rev=0)
    opening(M, 6.05, fc=900)
    ff_ticks(M, 0.7, 5.7, g=0.08)
    pulse(M, 1.0, 5.7, [(1.0, m('E2'))], kick_g=0.35, bass_g=0.12, eighths=False)
    for i, a in enumerate((0.7, 1.25, 1.8, 2.35, 2.9, 3.45)):      # each one reaches the door and shakes their head
        sigh(M, a + 1.0, g=0.09, pan=(-0.4, 0.4)[i % 2])
    rewind(M, 6.0, 7.0)
    # The same day, with the poster
    M.put(drop(), 7.0, 0.55, bus='low', rev=0.25)
    ping(M, 7.1, 'B5', 0.10)
    M.put(pad(CMAJ9, 2.5, fc=1400, a=0.1, r=0.4, air=0.6), 7.0, 0.45, bus='music', rev=0.35)
    M.put(pad(D69, 2.05, fc=1400, a=0.1, r=0.4, air=0.6), 9.4, 0.45, bus='music', rev=0.35)
    M.put(pad(GADD9, 2.2, fc=1500, a=0.1, r=0.6, air=0.6), 11.35, 0.42, bus='music', rev=0.35)
    ff_ticks(M, 7.4, 13.35, g=0.08)
    pulse(M, 7.5, 13.35, [(7.5, m('C2')), (9.4, m('D2')), (11.35, m('G1'))])
    for i, (x, note) in enumerate(zip((8.25, 8.75, 9.25, 9.75, 10.25), ('E5', 'G5', 'A5', 'B5', 'D6'))):
        M.put(scan(), x, 0.06, pan=0.2, rev=0.2)                   # each one scans instead
        M.put(pluck(m(note), 2.0, 1.0), x + 0.05, 0.13, pan=(-0.3, 0.3)[i % 2], rev=0.35)
    for i, (x, note) in enumerate(zip((11.35, 11.85, 12.35, 12.85), ('G5', 'B5', 'D6', 'B5'))):
        M.put(bell(m(note), 2.0, 0.8), x, 0.08, pan=(-0.3, 0.3)[i % 2], rev=0.35)
    seated(M, 13.35)
    ending(M, 13.8, 15.0, 15.95, D)
    return M


def film_03():
    """The gap: Mia's day as blocks. Bookings stay put, walk-ins fill the gaps, Kim gets her time."""
    D = 17.0
    M = Mix(D)
    opening(M, 2.5)
    for x, note in ((1.32, 'B4'), (1.62, 'D5')):                   # the two bookings drop in
        thud(M, x)
        M.put(bell(m(note), 2.0, 0.8), x, 0.10, pan=0.2, rev=0.35)
    thud(M, 2.32, 0.12)
    M.put(pluck(m('G4'), 2.0, 0.9), 2.32, 0.13, pan=-0.2, rev=0.3) # Amy, a walk-in
    time_flies(M, 2.2, 4.05, chord=EMLOW, root='E2', fc=520)
    ff_ticks(M, 2.2, 8.5, g=0.08)
    ff_ticks(M, 8.5, 12.2, g=0.05)
    thud(M, 4.19, 0.12)
    M.put(pluck(m('A4'), 2.0, 0.9), 4.19, 0.13, pan=-0.2, rev=0.3) # Priya
    ping(M, 5.3, 'G5', 0.08)                                       # Kim walks in
    thud(M, 5.4, 0.2)                                              # her block hits Hannah's booking: it won't fit
    M.put(pluck(m('F3'), 0.6, 0.25, 0.3), 5.4, 0.18, rev=0.15)
    M.put(pluck(m('B3'), 0.6, 0.25, 0.3), 5.4, 0.14, rev=0.15)
    n = N(0.45)
    gl = np.sin(2 * np.pi * np.cumsum(hz(m('E5') + 3 * np.linspace(0, 1, n) ** 0.7)) / SR) * ramp(n, 0.03, 0.15)
    M.put(gl, 5.6, 0.07, pan=0.2, rev=0.35)                        # it slides on to the next free hour
    thud(M, 6.25)
    M.put(pluck(m('G5'), 2.4, 1.1), 6.25, 0.18, rev=0.35)          # and drops in
    M.put(pluck(m('E5'), 2.0, 0.9), 6.3, 0.10, pan=-0.3, rev=0.3)  # Ivy, the small gap
    M.put(pad(CMAJ9, 1.4, fc=1400, a=0.08, r=0.4, air=0.6), 6.25, 0.45, bus='music', rev=0.35)
    pulse(M, 6.5, 7.45, [(6.5, m('C2'))])
    M.put(pad(D69, 1.25, fc=1400, a=0.08, r=0.4, air=0.6), 7.45, 0.45, bus='music', rev=0.35)
    pulse(M, 7.5, 8.5, [(7.5, m('D2'))])
    seated(M, 8.5)                                                 # Kim, back at 3:00
    M.put(pad(GMAJ9, 2.2, fc=1200, a=0.6, r=0.6), 9.6, 0.38, bus='music', rev=0.35)
    pulse(M, 9.5, 12.2, [(9.5, m('G1'))], kick_g=0.4, bass_g=0.15, eighths=False)
    thud(M, 10.3, 0.1)
    M.put(bell(m('D5'), 2.0, 0.8), 10.3, 0.08, pan=0.2, rev=0.35) # Zoe, on time for her booking
    M.put(whoosh(0.8), 12.55, 0.07, rev=0.3)                       # the blocks fold into one line
    ending(M, 12.3, 13.45, 14.25, D)
    return M


def film_04():
    """Same time next month: she rebooks from the chair, a month flies by, one reminder, back in the same chair."""
    D = 16.0
    M = Mix(D)
    M.put(night(D), 0, 0.010, bus='amb', rev=0)
    opening(M, 5.6)
    for x in (0.6, 1.25, 1.8, 2.3, 3.1, 3.6):                      # Ella at work
        M.put(snip(), x, 0.05, pan=-0.1, rev=0.2)
    M.put(scan(), 2.75, 0.10, pan=0.2, rev=0.2)                    # the card at the mirror
    phone_in(M, 2.9)
    taps(M, 3.25, 3.5)
    booked_chime(M, 3.85)
    walking(M, 4.5, 5.4)
    phone_out(M, 4.9)
    time_flies(M, 5.4, 2.6, chord=CMAJ9, fc=900)                   # a month in three seconds
    ff_ticks(M, 5.4, 8.0)
    pulse(M, 5.5, 8.0, [(5.5, m('C2'))])
    notes = ['E5', 'G5', 'A5', 'B5', 'D6']
    for i, x in enumerate(np.arange(5.55, 7.9, 0.19)):             # other clients come and go
        M.put(pluck(m(notes[int(RNG.integers(0, 5))]), 1.2, 0.5, 0.45), float(x), 0.05, pan=float(RNG.uniform(-0.6, 0.6)), rev=0.4)
    M.put(riser(0.8, 400, 6000), 7.2, 0.10, rev=0.1)
    the_text(M, 8.0)                                               # the reminder, an hour before
    heading_back(M, 8.6, 10.2)
    seated(M, 10.2)
    ending(M, 10.7, 11.9, 12.85, D)
    return M


def film_05():
    """Founding: the owner sends one DM at closing; next morning we set the salon up."""
    D = 15.5
    M = Mix(D)
    M.put(night(D), 0, 0.012, bus='amb', rev=0)
    opening(M, 2.1, fc=1000)
    M.put(pad(EMLOW, 2.3, fc=700, a=0.1, r=0.3), 1.95, 0.5, bus='music', rev=0.4)
    walking(M, 0.5, 1.9)
    M.put(tap(), 1.95, 0.06, pan=-0.4, rev=0.1)                    # lights off
    phone_in(M, 2.05)
    for i in range(8):                                             # F-O-U-N-D-I-N-G
        M.put(tap(), 2.45 + i / 13, 0.10, pan=0.25, rev=0.05)
    taps(M, 3.1, g=0.2)
    M.put(whoosh(0.35), 3.12, 0.07, rev=0.1)                       # sent
    booked_chime(M, 3.2, 0.18)
    ping(M, 3.65, 'D6', 0.06)                                      # seen
    phone_out(M, 3.95)
    time_flies(M, 4.15, 0.95, chord=EMLOW, root='E2', fc=480)      # overnight
    ff_ticks(M, 4.15, 5.0)
    M.put(tap(), 4.85, 0.06, pan=-0.4, rev=0.1)                    # lights on
    for x in (5.0, 5.4, 5.8):
        M.put(chirp(), x, 0.03, pan=float(RNG.uniform(-0.7, 0.7)), rev=0.35)
    # Morning: we arrive and set up
    M.put(pad(CMAJ9, 2.25, fc=1500, a=0.1, r=0.4, air=0.6), 5.0, 0.45, bus='music', rev=0.35)
    M.put(pad(D69, 2.2, fc=1500, a=0.1, r=0.4, air=0.6), 7.15, 0.45, bus='music', rev=0.35)
    pulse(M, 5.0, 9.25, [(5.0, m('C2')), (7.15, m('D2'))])
    ping(M, 5.15, 'G5', 0.08)
    thud(M, 6.0, 0.12)
    M.put(bell(m('B5'), 2.0, 0.8), 6.0, 0.10, pan=0.2, rev=0.35)  # the poster goes up
    thud(M, 6.85, 0.12)
    M.put(bell(m('D6'), 2.0, 0.8), 6.85, 0.10, pan=-0.3, rev=0.35) # the screen goes on the wall
    M.put(shop_bell(), 7.75, 0.10, pan=0.1, rev=0.3)               # the owner comes in
    for i, x in enumerate((8.5, 8.95)):                            # the first clients scan
        M.put(scan(), x, 0.07, pan=(0.2, -0.2)[i], rev=0.2)
        M.put(pluck(m(('E5', 'G5')[i]), 2.0, 1.0), x + 0.05, 0.12, pan=(0.2, -0.2)[i], rev=0.35)
    seated(M, 9.25)
    ending(M, 9.9, 10.9, 11.85, D)
    return M


def film_06():
    """Lunch hour: she joins from her office desk and keeps working; one text; back at her desk by 1:50."""
    D = 19.0
    M = Mix(D)
    M.put(night(D), 0, 0.010, bus='amb', rev=0)
    opening(M, 4.0)
    typing(M, 0.3, 1.05)
    phone_in(M, 1.15)
    taps(M, 2.0)
    booked_chime(M, 2.25)                                          # her place waits on the salon's bench
    ping(M, 2.3, 'D6', 0.07, pan=-0.3)
    ping(M, 3.55, 'D6', 0.06, pan=-0.3)
    time_flies(M, 3.8, 1.75)
    ff_ticks(M, 3.8, 7.55)
    typing(M, 4.0, 7.4, g=0.035)                                   # she keeps working
    M.put(pad(CMAJ9, 2.2, fc=1300, a=0.1, r=0.2), 5.45, 0.45, bus='music', rev=0.35)
    pulse(M, 5.5, 7.55, [(5.5, m('C2'))])
    place_moves(M, (5.45, 7.0))
    M.put(riser(0.75, 400, 6000), 6.85, 0.10, rev=0.1)
    the_text(M, 7.6)
    heading_back(M, 8.0, 10.8)
    place_moves(M, (9.0,), ('A5',))
    ping(M, 9.45, 'D6', 0.07)                                      # she reaches her place
    ping(M, 10.1, 'B5', 0.09)                                      # her turn
    seated(M, 10.8)                                                # desk 1 with Mia
    ff_ticks(M, 10.85, 12.4, g=0.06)
    M.put(pad(GMAJ9, 2.6, fc=1300, a=0.6, r=0.6, air=0.4), 11.6, 0.4, bus='music', rev=0.35)
    pulse(M, 11.5, 13.75, [(11.5, m('G1'))], kick_g=0.42, bass_g=0.14, eighths=False)
    for x, note in zip((12.25, 12.33, 12.41, 12.49), ('B6', 'D7', 'E7', 'G7')):
        M.put(bell(m(note), 1.2, 0.4), x, 0.05, pan=float(RNG.uniform(-0.5, 0.5)), rev=0.45)   # the shine
    walking(M, 12.5, 13.8, g=0.05)
    ending(M, 13.9, 14.85, 15.7, D)
    return M


def film_07():
    """The empty desk: Hannah cancels from the reminder; her 2:00 finds Priya, waiting at the café."""
    D = 17.5
    M = Mix(D)
    M.put(street(D), 0, 0.020, bus='amb', rev=0)
    opening(M, 5.35)
    the_text(M, 1.45, hold=0)                                    # the reminder, an hour before
    M.put(clink(), 1.8, 0.05, pan=0.35, rev=0.25)                  # Priya at the café
    taps(M, 2.45)
    phone_in(M, 2.85)
    taps(M, 3.55)                                                  # Cancel booking
    M.put(bell(m('D6'), 2.0, 0.8), 3.8, 0.12, pan=0.2, rev=0.3)    # cancelled
    M.put(bell(m('G5'), 2.0, 0.8), 3.88, 0.10, pan=0.2, rev=0.3)
    phone_out(M, 4.75)
    n = N(0.95)
    gl = np.sin(2 * np.pi * np.cumsum(hz(m('D5') + 5 * np.linspace(0, 1, n) ** 0.8)) / SR) * ramp(n, 0.05, 0.2)
    M.put(gl, 4.35, 0.08, pan=0.3, rev=0.35)                       # the 2:00 lets go and finds Priya
    ping(M, 4.95, 'B5', 0.09, pan=0.3)
    M.put(pluck(m('G5'), 2.4, 1.1), 5.3, 0.16, pan=0.3, rev=0.35)  # it's hers
    time_flies(M, 5.15, 1.3)
    ff_ticks(M, 5.15, 8.15)
    M.put(pad(CMAJ9, 1.85, fc=1300, a=0.1, r=0.2), 6.4, 0.45, bus='music', rev=0.35)
    pulse(M, 6.5, 8.15, [(6.5, m('C2'))])
    M.put(riser(0.75, 400, 6000), 7.45, 0.10, rev=0.1)
    the_text(M, 8.2)                                               # Priya's text
    heading_back(M, 8.75, 11.05)
    seated(M, 11.05)                                               # 2:00, Mia's desk is never empty
    ending(M, 12.4, 13.3, 14.15, D)
    return M


def film_08():
    """The window: the live wait on the street. She scans, goes to the bookshop, one text, back in."""
    D = 17.0
    M = Mix(D)
    M.put(street(D), 0, 0.022, bus='amb', rev=0)
    opening(M, 6.2)
    walking(M, 0.5, 2.6)
    ping(M, 2.6)                                                   # she stops at the window
    phone_in(M, 2.75)
    M.put(scan(), 3.95, 0.10, pan=0.2, rev=0.2)
    booked_chime(M, 4.55)                                          # her name joins the list on the screen
    taps(M, 4.85, g=0.08)
    phone_out(M, 5.45)
    time_flies(M, 6.0, 0.6)
    ff_ticks(M, 6.0, 8.4)
    M.put(pad(CMAJ9, 1.95, fc=1300, a=0.1, r=0.2), 6.5, 0.45, bus='music', rev=0.35)
    pulse(M, 6.5, 8.4, [(6.5, m('C2'))])
    for x, pan in ((6.8, 0.4), (7.62, -0.4)):                      # others stop and scan too
        M.put(scan(), x, 0.06, pan=pan, rev=0.2)
        M.put(pluck(m('E5' if pan > 0 else 'G5'), 2.0, 1.0), x + 0.05, 0.10, pan=pan, rev=0.35)
    M.put(riser(0.75, 400, 6000), 7.65, 0.10, rev=0.1)
    the_text(M, 8.4)
    heading_back(M, 9.0, 10.85)
    seated(M, 10.85)
    ending(M, 11.8, 12.9, 13.75, D)
    return M



# ---------------------------------------------------------------- films 12-14

def dryer(dur):
    """A hairdryer across the room: pink noise in a band, with a slow wobble as it moves."""
    n = N(dur)
    tt = ts(n)
    y = bp(pink(n), 260, 3200) * (1 + 0.18 * np.sin(2 * np.pi * 0.7 * tt))
    return y * ramp(n, 0.15, 0.04)


def ripple(M, t, g=0.07, notes=('E5', 'G5', 'B5')):
    """Someone lets go of their place: a quick run down the line, left to right."""
    for i, note in enumerate(notes):
        M.put(pluck(m(note), 1.4, 0.5, 0.5), t + i * 0.08, g, pan=-0.5 + i * 0.5, rev=0.4)


def film_12():
    """Same second: two people, one last 3:00, both press Book at 9:14:07. Only one gets it."""
    D = 17.5
    M = Mix(D)
    M.put(night(8.8) * ramp(N(8.8), 0.3, 1.5)[:, None], 0, 0.016, bus='amb', rev=0)
    M.put(street(D - 8.4) * ramp(N(D - 8.4), 1.2, 0.5)[:, None], 8.4, 0.022, bus='amb', rev=0)
    opening(M, 4.45, fc=1000)
    for x in (1.0, 2.0, 3.0):                                      # the seconds tick by
        M.put(tick(True), x, 0.05 + 0.025 * x, pan=-0.2, rev=0.12)
    phone_in(M, 1.0)
    taps(M, 1.9, pan=-0.4)                                         # Chloe picks 3:00
    taps(M, 2.15, pan=0.4)                                         # so does Amy
    M.put(riser(1.0, 300, 4500), 3.0, 0.10, rev=0.1)               # the push-in
    M.put(sub(m('E1'), 1.0, 0.6, 0.05), 3.0, 0.16, bus='low', rev=0)
    taps(M, 3.98, pan=-0.45, g=0.26)                               # both press Book, same second
    taps(M, 3.98, pan=0.45, g=0.26)
    M.put(tick(True), 4.0, 0.16, pan=-0.2, rev=0.15)               # :07
    for pan in (-0.5, 0.5):                                        # two threads race for one slot
        M.put(riser(0.47, 900, 7000), 3.98, 0.07, pan=pan, rev=0.15)
    M.put(impact(1.6), 4.45, 0.45, rev=0.3, bus='low')             # one wins
    M.put(pad(CMAJ9, 2.1, fc=1400, a=0.04, r=0.5, air=0.5), 4.45, 0.45, bus='music', rev=0.4)
    booked_chime(M, 4.6)                                           # "You're booked."
    M.put(pluck(m('D5'), 1.6, 0.7, 0.4), 4.55, 0.07, pan=0.45, rev=0.35)   # Amy's thread falls back
    M.put(pluck(m('A4'), 1.8, 0.8, 0.4), 4.7, 0.06, pan=0.45, rev=0.35)
    taps(M, 4.95, pan=0.4)                                         # she takes 3:30 instead
    taps(M, 5.25, pan=0.4)
    M.put(riser(0.35, 900, 5000), 5.3, 0.05, pan=0.4, rev=0.15)
    booked_chime(M, 5.65, 0.13)
    phone_out(M, 6.3)
    time_flies(M, 6.5, 2.1)                                        # Thursday night to Saturday
    ff_ticks(M, 6.5, 8.55)
    pulse(M, 6.5, 8.55, [(6.5, m('C2'))])
    M.put(riser(0.85, 400, 6000), 7.7, 0.10, rev=0.1)
    the_text(M, 8.6)                                               # her reminder
    heading_back(M, 9.95, 11.2)
    seated(M, 11.2)                                                # 3:00, Mia's desk
    ping(M, 12.4, 'D5', 0.06, pan=0.35)                            # 3:30, Amy sits down too
    ending(M, 12.6, 13.4, 14.25, D)
    return M


def film_13():
    """Moved up: Jade gives up her place from the café, and everyone behind her moves up at once."""
    D = 17.5
    M = Mix(D)
    M.put(street(D), 0, 0.022, bus='amb', rev=0)
    for x in (0.9, 1.6, 2.4, 9.3):                                 # the park
        M.put(chirp(), x, 0.03, pan=float(RNG.uniform(0.1, 0.7)), rev=0.35)
    opening(M, 5.3)
    walking(M, 1.5, 5.2, 0.05)
    phone_in(M, 1.75)                                              # her ticket: 6th
    phone_in(M, 2.75)                                              # Jade's phone, in the café
    taps(M, 3.55, pan=-0.2)                                        # "Give it up"
    ping(M, 3.9, 'D5', 0.07, pan=-0.2)                             # "Place released."
    phone_out(M, 4.65)
    flips = [4.75, 6.1, 6.85, 7.85, 9.1]                           # 6th > 5th > 4th > 3rd > 2nd > 1st
    for w in (4.45, 5.8, 6.55, 7.55, 8.8):
        ripple(M, w)
    place_moves(M, flips, ('E5', 'G5', 'A5', 'B5', 'D6'))
    time_flies(M, 5.3, 2.9)
    ff_ticks(M, 5.3, 8.2)
    pulse(M, 5.6, 8.2, [(5.6, m('C2'))])
    M.put(riser(0.85, 400, 6000), 7.35, 0.10, rev=0.1)
    the_text(M, 8.2)                                               # nearly up
    heading_back(M, 9.05, 10.95)
    ping(M, 9.95, 'B5', 0.09)                                      # it's her turn
    seated(M, 10.95)                                               # 3:10, not 3:40
    phone_out(M, 11.3)
    ending(M, 12.4, 13.3, 14.15, D)
    return M


def film_14():
    """One phone: no screen on the wall. Ella runs the whole line from the phone on her station."""
    D = 17.5
    M = Mix(D)
    M.put(street(D), 0, 0.022, bus='amb', rev=0)
    M.put(dryer(3.8), 0, 0.022, pan=0.1, rev=0.1, bus='amb')      # Lou's blow-dry, until Finished
    opening(M, 5.0)
    walking(M, 1.6, 3.9, 0.05)
    phone_in(M, 1.2)                                               # Ella's phone: the board
    M.put(scan(), 2.6, 0.10, pan=0.2, rev=0.2)                     # Nia scans the poster
    booked_chime(M, 2.7, 0.17)                                     # and she's on Ella's phone
    M.put(clink(), 3.95, 0.06, pan=0.35, rev=0.25)                 # coffee
    # Ella's three taps, every client: Finished, Call, Seat
    for a, b, c in ((3.8, 4.35, 4.85), (5.95, 6.35, 6.85)):
        taps(M, a, b, c, pan=-0.3)
        ping(M, a + 0.05, 'E5', 0.06, pan=-0.3)
        ping(M, b + 0.05, 'G5', 0.06, pan=-0.3)
        ping(M, c + 0.05, 'A5', 0.06, pan=-0.3)
    for x in (5.05, 5.3, 5.55, 5.8):                               # Sofia's fringe
        M.put(snip(), x, 0.04, pan=0.05, rev=0.2)
    for x in (7.1, 7.45, 7.8, 8.9, 9.15):                          # Ama's cut
        M.put(snip(), x, 0.04, pan=0.05, rev=0.2)
    time_flies(M, 5.0, 3.15)
    ff_ticks(M, 5.0, 8.15)
    pulse(M, 5.0, 8.15, [(5.0, m('C2'))])
    M.put(riser(0.85, 400, 6000), 7.35, 0.10, rev=0.1)
    the_text(M, 8.2)                                               # Nia's one text
    heading_back(M, 9.3, 10.75)
    taps(M, 9.35, 9.75, 10.55, pan=-0.3)                           # Finished, Call Nia, Seat
    ping(M, 9.4, 'E5', 0.06, pan=-0.3)
    ping(M, 9.8, 'G5', 0.07, pan=-0.3)
    seated(M, 10.75)
    phone_out(M, 11.3)
    ending(M, 12.4, 13.3, 14.15, D)
    return M



# ---------------------------------------------------------------- the 45-second demo (marketing/sales)

def film_demo():
    """The 45-second sales film (marketing/sales/demo/compose.html). Every cue comes from the page itself
    (window.CUES, saved to marketing/sales/demo/sound.json), so each hit lands on the real cut or tap."""
    import json
    c = json.load(open(os.path.join(HERE, '..', '..', 'sales', 'demo', 'sound.json')))
    D = c['end']
    M = Mix(D)
    M.put(street(D), 0, 0.008, bus='amb', rev=0)

    # 1 · Saturday, full: low and tense, a clock in the background
    M.put(pad(EMLOW, 5.6, fc=650, a=0.4, r=0.6), 0, 0.5, bus='music', rev=0.35)
    M.put(sub(m('E1'), 5.4, 0.3, 0.8), 0, 0.18, bus='low', rev=0)
    for x in grid(0.25, 5.2, 0.5):
        M.put(tick(abs(x - round(x)) < 1e-6), x, 0.05, pan=0.3, rev=0.05)
    M.put(shop_bell(), c['door'], 0.16, pan=-0.2, rev=0.35)          # she walks in
    ping(M, c['q'], 'D5', 0.06, pan=-0.1)                              # looks around
    sigh(M, c['walkOut'] + 0.05, 0.11, pan=0.1)                        # and gives up
    thud(M, c['money'], 0.30)                                          # money out the door
    M.put(sub(m('E1'), 1.2, 0.01, 0.8), c['money'], 0.22, bus='low', rev=0)

    # 2 · Now: she scans the poster, the camera dives in
    M.put(pad(CMAJ9, 4.2, fc=1500, a=0.5, r=0.4, air=0.6), c['rose'], 0.42, bus='music', rev=0.4)
    ping(M, c['scan'], 'G5', 0.10, pan=0.2)
    M.put(riser(c['reveal'] - c['zoom'] - 0.9, 250, 6000, tone=(m('G4'), m('D5'))), c['zoom'], 0.14, rev=0.2)
    M.put(whoosh(0.5), c['reveal'] - 2.0, 0.10, rev=0.1)
    M.put(scan(), c['lock'], 0.12, pan=-0.1, rev=0.2)
    ping(M, c['pill'], 'E6', 0.05, pan=-0.1)
    taps(M, c['link'], pan=-0.1, g=0.22)
    M.put(whoosh(0.5, up=False), c['reveal'] - 0.05, 0.12, rev=0.1)

    # 3 · The beat: from the moment the phone appears to the moment she sits
    beat_a, beat_b = 9.5, c['plan2']
    roots = [(beat_a, m('C2')), (c['punch'], m('E2')), (17.4, m('C2')), (c['whips'][1], m('D2')), (c['whips'][2], m('E2')), (c['rise'], m('C2')), (c['turn'], m('G2'))]
    pulse(M, beat_a, 17.4, roots, kick_g=0.42, bass_g=0.14, eighths=False)
    pulse(M, 17.4, c['whips'][1], roots, kick_g=0.48, bass_g=0.16, eighths=True)    # the taps: busier
    pulse(M, c['whips'][1], beat_b, roots, kick_g=0.42, bass_g=0.14, eighths=False)
    for (a, b, ch_, fc) in [(9.2, c['punch'], CMAJ9, 1300), (c['punch'], 17.4, EM9, 1400), (17.4, c['whips'][1], CMAJ9, 1500),
                            (c['whips'][1], c['whips'][2], D69, 1500), (c['whips'][2], c['rise'], EM9, 1400), (c['rise'], c['turn'], CMAJ9, 1300),
                            (c['turn'], beat_b, GADD9, 1700)]:
        M.put(pad(ch_, b - a + 0.5, fc=fc, a=0.15, r=0.5, air=0.5), a, 0.30, bus='music', rev=0.38)

    # her taps, and typing in between
    taps(M, *c['gTaps'], pan=-0.15, g=0.20)
    typing(M, c['gTaps'][0] + 0.15, c['gTaps'][1] - 0.1, 0.045)
    typing(M, c['gTaps'][1] + 0.15, c['gTaps'][1] + 0.75, 0.045)
    M.put(drop(), c['punch'], 0.5, bus='low', rev=0.25)                # 3rd in line
    booked_chime(M, c['punch'] + 0.02, 0.22)
    for w in c['whips']:
        M.put(whoosh(0.4), w - 0.05, 0.12, rev=0.08)
    ping(M, c['boardSees'], 'B5', 0.08, pan=0.2)

    # the nail tech's taps: Finished, Call, Seat each ring a note
    for i, t in enumerate(c['bTaps']):
        taps(M, t, pan=0.15, g=0.24)
        M.put(pluck(m(('E5', 'G5', 'B5')[i % 3]), 1.8, 0.9), t, 0.12, pan=(-0.2, 0, 0.2)[i % 3], rev=0.35)

    # 4 · The one text
    the_text(M, c['note'], hold=1.6)
    # 5 · The screen moves up
    place_moves(M, (c['tvMove'],), ('A5',))
    M.put(bell(m('E6'), 1.6, 0.6), c['tvMove'] + 0.12, 0.05, pan=0.2, rev=0.4)
    # 6 · Call: the tap travels, her phone lights up
    M.put(whoosh(0.5), c['rise'] - 0.05, 0.10, rev=0.1)
    M.put(riser(c['turn'] - c['call'], 600, 7000, tone=(m('B4'), m('B5'))), c['call'], 0.16, rev=0.25)
    M.put(impact(2.5), c['turn'], 0.45, rev=0.3, bus='low')
    ping(M, c['turn'], 'B5', 0.12, pan=0.2)
    M.put(bell(m('D6'), 2.2, 0.9), c['turn'] + 0.09, 0.08, pan=0.25, rev=0.4)
    seated(M, c['seated'])

    # 7 · The room again, then the name
    M.put(pad(D69, c['line'] - c['plan2'] + 0.5, fc=1400, a=0.3, r=0.5, air=0.6), c['plan2'], 0.40, bus='music', rev=0.4)
    M.put(whoosh(0.5, up=False), c['plan2'] - 0.1, 0.09, rev=0.1)
    ping(M, c['sit'], 'G5', 0.08, pan=0.25)
    ending(M, c['line'] - 0.3, c['line'], c['fin'], D)
    return M


# ---------------------------------------------------------------- the 3 tester ads (export/testers)

def film_15():
    """Nº 15 · Hands full. A full Saturday: Mia's phone won't stop and people turn away at the door.
    Time runs back, and the same Saturday plays again with the poster on the door."""
    D = 17.5
    M = Mix(D)
    M.put(street(D), 0, 0.02, bus='amb', rev=0)
    # 1 · The first Saturday: a low, uneasy room, the clock racing, her phone going off again and again
    M.put(pad(EMLOW, 7.1, fc=600, a=0.6, r=0.3), 0, 0.5, bus='music', rev=0.35)
    M.put(sub(m('E1'), 6.9, 0.8, 0.3), 0, 0.16, bus='low', rev=0)
    phone_in(M, 1.2)
    notes = (1.55, 2.25, 2.85, 3.35, 3.85, 4.3, 4.7, 5.05, 5.4, 5.72, 6.02, 6.3)
    for i, x in enumerate(notes):
        M.put(buzz(), x, 0.06 + 0.05 * i / len(notes), pan=-0.05, rev=0.1)
        M.put(bell(m(('A5', 'E6')[i % 2]), 0.8, 0.25), x + 0.02, 0.04 + 0.03 * i / len(notes), pan=-0.05, rev=0.2)
    ff_ticks(M, 2.0, 6.9, 0.07)
    pulse(M, 2.0, 6.9, [(2.0, m('E2')), (4.5, m('C2'))], kick_g=0.45, bass_g=0.13, eighths=False)
    for x in (3.1, 4.65, 6.05):                                     # someone sees the bench and leaves
        sigh(M, x, 0.10, pan=0.1)
    M.put(riser(1.2, 300, 5000), 5.75, 0.10, rev=0.1)
    # 2 · Back to 11:40
    rewind(M, 6.95, 7.7)
    # 3 · The same Saturday with the poster: lighter, and her phone stays quiet
    M.put(pad(CMAJ9, 3.2, fc=1400, a=0.3, r=0.5, air=0.6), 7.6, 0.42, bus='music', rev=0.4)
    ping(M, 7.75, 'E6', 0.08, pan=0.2)                              # the poster
    walking(M, 7.8, 10.2, 0.05)
    for x, note in ((8.75, 'G5'), (9.8, 'A5'), (10.55, 'B5')):     # people scan it and get on with their day
        M.put(scan(), x, 0.08, pan=0.25, rev=0.2)
        ping(M, x + 0.08, note, 0.05, pan=-0.2)
    booked_chime(M, 8.8, 0.14)                                      # Priya, on Mia's phone
    ff_ticks(M, 8.8, 10.15, 0.06)
    M.put(clink(), 10.0, 0.06, pan=0.35, rev=0.25)                  # coffee
    the_text(M, 10.2)
    heading_back(M, 10.75, 11.8)
    taps(M, 10.85, 11.2, 11.75, pan=-0.2)                           # Finished, Call, Seat
    ping(M, 10.9, 'E5', 0.06, pan=-0.2)
    ping(M, 11.25, 'G5', 0.07, pan=-0.2)
    seated(M, 11.8)
    ending(M, 12.5, 13.3, 14.15, D)
    return M


def printer(dur):
    """A small receipt printer: the motor whine and the paper feeding in short steps."""
    n = N(dur)
    t = ts(n)
    gate = lp(((t * 26) % 1 < 0.55).astype(float), 300)
    body = bp(noise(n), 1400, 5200) * gate + 0.25 * np.sin(2 * np.pi * 410 * t) * gate
    return body * ramp(n, 0.01, 0.05)


def stamp():
    """A rubber stamp hitting paper on a counter."""
    n = N(0.5)
    t = ts(n)
    f = 70 + 90 * np.exp(-t / 0.015)
    return (np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.08) + lp(noise(n), 2500) * np.exp(-t / 0.02) * 0.8) * ramp(n, 0.0005, 0.05)


def strike(dur=0.25):
    """A pen struck through a price."""
    n = N(dur)
    t = ts(n)
    return _sweep(n, 1800, 4200, width=0.6) * np.sin(np.pi * t / t[-1]) ** 0.5


def film_v7():
    """V7 · The receipt. Cues match window.CUES in src/v7-receipt.html."""
    D = 20.0
    M = Mix(D)
    M.put(street(D), 0, 0.012, bus='amb', rev=0)
    # 1 · The walk-in who left: a tense room, the receipt prints, the stamp, the total goes to nothing
    M.put(pad(EMLOW, 4.4, fc=650, a=0.4, r=0.4), 0, 0.45, bus='music', rev=0.35)
    for x in grid(0.25, 4.2, 0.5):
        M.put(tick(abs(x - round(x)) < 1e-6), x, 0.05, pan=0.3, rev=0.05)
    M.put(whoosh(0.35), 0.5, 0.05, rev=0.1)
    M.put(printer(1.4), 0.8, 0.07, pan=-0.05, rev=0.1)
    M.put(stamp(), 2.75, 0.5, rev=0.15, bus='low')
    M.put(sub(m('E1'), 1.2, 0.01, 0.8), 2.75, 0.2, bus='low', rev=0)
    M.put(strike(), 3.15, 0.07, pan=0.1, rev=0.1)
    sigh(M, 3.35, 0.11, pan=0.1)
    # 2 · A month of Chairline: brighter, a calm heartbeat, the second receipt prints
    M.put(whoosh(0.5), 4.2, 0.09, rev=0.1)
    M.put(pad(CMAJ9, 3.8, fc=1400, a=0.4, r=0.5, air=0.5), 4.3, 0.40, bus='music', rev=0.4)
    pulse(M, 4.5, 7.9, [(4.5, m('C2'))], kick_g=0.4, bass_g=0.12, eighths=False)
    M.put(printer(1.6), 5.0, 0.07, pan=0.2, rev=0.1)
    booked_chime(M, 6.65, 0.12)
    # 3 · Keep one walk-in: the scales. A breath, both land, the stamp lifts, the money comes back, it tips
    M.put(whoosh(0.5, up=False), 8.1, 0.09, rev=0.1)
    M.put(riser(0.7, 300, 3000), 8.2, 0.07, rev=0.15)
    thud(M, 8.9, 0.22)
    thud(M, 8.93, 0.16)
    M.put(whoosh(0.4), 9.25, 0.08, rev=0.1)
    M.put(drop(), 9.45, 0.4, bus='low', rev=0.25)
    booked_chime(M, 9.47, 0.22)
    M.put(pluck(m('B4'), 1.8, 0.9), 9.75, 0.10, pan=-0.3, rev=0.35)
    M.put(pad(D69, 2.5, fc=1600, a=0.1, r=0.5, air=0.6), 9.45, 0.42, bus='music', rev=0.4)
    pulse(M, 9.5, 11.75, [(9.5, m('D2'))], kick_g=0.45, bass_g=0.14, eighths=True)
    # 4 · The founding offer: one note for each line
    M.put(whoosh(0.5, up=False), 11.7, 0.08, rev=0.1)
    M.put(pad(GADD9, 3.8, fc=1700, a=0.2, r=0.4, air=0.6), 12.0, 0.40, bus='music', rev=0.4)
    pulse(M, 12.0, 15.6, [(12.0, m('G2')), (14.0, m('E2'))], kick_g=0.45, bass_g=0.14, eighths=True)
    for i, x in enumerate((12.6, 13.02, 13.44, 13.86, 14.28)):
        M.put(pluck(m(('E5', 'G5', 'A5', 'B5', 'D6')[i]), 2.0, 0.9), x + 0.1, 0.12, pan=(-0.3, -0.1, 0.1, 0.3, 0)[i], rev=0.35)
    ending(M, 15.4, 15.6, 16.0, D)
    return M


def film_pov():
    """Tester 2 · POV, from the real app recording. Cues match window.CUES in marketing/sales/demo/pov.html."""
    D = 16.5
    M = Mix(D)
    M.put(street(D), 0, 0.03, bus='amb', rev=0)
    # 1 · At the door, camera up to the poster
    M.put(pad(EMLOW, 2.6, fc=800, a=0.3, r=0.2), 0, 0.42, bus='music', rev=0.35)
    M.put(scan(), 1.35, 0.12, pan=-0.1, rev=0.2)
    ping(M, 1.75, 'E6', 0.05, pan=-0.1)
    taps(M, 2.15, pan=-0.1, g=0.22)
    M.put(riser(1.0, 300, 6000, tone=(m('G4'), m('D5'))), 1.4, 0.12, rev=0.2)
    M.put(whoosh(0.4), 2.3, 0.12, rev=0.1)
    # 2 · Her screen: a steady beat from here until her turn
    roots = [(2.4, m('C2')), (5.95, m('E2')), (8.6, m('D2')), (11.0, m('G2'))]
    pulse(M, 2.4, 13.35, roots, kick_g=0.45, bass_g=0.14, eighths=True)
    for a, b, chd, fc in ((2.4, 5.95, CMAJ9, 1300), (5.95, 8.6, EM9, 1400), (8.6, 11.0, D69, 1500), (11.0, 13.35, GADD9, 1700)):
        M.put(pad(chd, b - a + 0.4, fc=fc, a=0.15, r=0.4, air=0.5), a, 0.32, bus='music', rev=0.38)
    taps(M, 3.313, 4.244, 5.84, pan=-0.15, g=0.20)
    typing(M, 3.45, 3.95, 0.045)                                    # Priya
    typing(M, 4.38, 5.1, 0.045)                                     # 07700 900123
    for x in (5.95, 8.6, 11.0):
        M.put(whoosh(0.35), x - 0.06, 0.09, rev=0.08)
    M.put(drop(), 5.98, 0.45, bus='low', rev=0.25)                  # 3rd in line
    booked_chime(M, 6.0, 0.2)
    the_text(M, 8.72, hold=1.4)                                     # the one text
    M.put(impact(2.5), 11.0, 0.4, rev=0.3, bus='low')               # it's your turn
    ping(M, 11.02, 'B5', 0.12, pan=0.2)
    M.put(bell(m('D6'), 2.2, 0.9), 11.1, 0.08, pan=0.25, rev=0.4)
    motif(M, 11.6, 0.18)
    ending(M, 12.9, 13.0, 13.6, D)
    return M


# ---------------------------------------------------------------- the main ad (export/main)

def nope(M, t, g=0.10, pan=0.0):
    """Something that doesn't fit: two low notes, close together."""
    M.put(pluck(m('A3'), 1.0, 0.35, 0.3), t, g, pan=pan, rev=0.2)
    M.put(pluck(m('G#3'), 1.0, 0.35, 0.3), t + 0.09, g * 0.9, pan=pan, rev=0.2)


def film_main():
    """The main Chairline ad (src/main-ad.html). Every cue comes from the page (window.CUES → sound/main-cues.json)."""
    import json
    c = json.load(open(os.path.join(HERE, 'main-cues.json')))
    D = c['end']
    M = Mix(D)
    M.put(street(D), 0, 0.01, bus='amb', rev=0)

    # 1 · Busy is good: her lock screen fills up, faster and faster
    M.put(pad(EMLOW, 2.9, fc=650, a=0.3, r=0.3), 0, 0.5, bus='music', rev=0.35)
    M.put(sub(m('E1'), 2.8, 0.4, 0.3), 0, 0.16, bus='low', rev=0)
    for i, x in enumerate(c['notes']):
        k = i / len(c['notes'])
        M.put(buzz(), x, 0.05 + 0.06 * k, pan=-0.05, rev=0.1)
        M.put(bell(m(('A5', 'E6', 'B5')[i % 3]), 0.7, 0.22), x + 0.02, 0.035 + 0.035 * k, pan=(-0.2, 0.2)[i % 2], rev=0.2)
    M.put(riser(1.2, 300, 5000), 1.4, 0.09, rev=0.15)
    M.put(whoosh(0.45, up=False), c['shrink'] - 0.05, 0.10, rev=0.1)
    # …turning people away isn't: the room, the clock racing, people at the door turning round
    time_flies(M, c['room'] + 0.1, 4.2, chord=CLOW, root='C2', fc=600, g=0.45)
    ff_ticks(M, 3.0, 6.9, 0.06)
    pulse(M, 3.0, 6.9, [(3.0, m('C2')), (5.0, m('E2'))], kick_g=0.42, bass_g=0.12, eighths=False)
    for x in c['desk']:
        M.put(buzz(), x, 0.035, pan=-0.1, rev=0.1)
    for x in c['uturns']:
        ping(M, x, 'D5', 0.05, pan=0.1)
    for x in c['sighs']:
        sigh(M, x + 0.05, 0.09, pan=0.1)
    # So: the poster goes up, the camera dives into it
    ping(M, c['poster'], 'E6', 0.09, pan=0.2)
    booked_chime(M, c['poster'] + 0.05, 0.14)
    M.put(riser(c['meet'] - c['dive'], 250, 7000, tone=(m('G4'), m('D5'))), c['dive'], 0.15, rev=0.2)
    M.put(whoosh(0.5), c['meet'] - 0.35, 0.10, rev=0.1)

    # 2 · Meet Chairline
    M.put(impact(3.0), c['meet'], 0.5, rev=0.35, bus='low')
    M.put(pad(GMAJ9, c['rise'] - c['meet'] + 0.4, fc=1800, a=0.05, r=0.5, air=1), c['meet'], 0.5, bus='music', rev=0.4)
    motif(M, c['wm'], 0.28, octave=1, gap=0.13, rev=0.5)
    M.put(pluck(m('D6'), 2.5, 1.2), c['tag'], 0.10, pan=-0.3, rev=0.5)
    M.put(whoosh(0.5), c['rise'] - 0.05, 0.11, rev=0.1)

    # 3 · How it works: a steady beat from here to the offer
    b0 = c['rise'] + 0.25
    roots = [(b0, m('C2')), (c['punch'], m('E2')), (c['note'], m('D2')), (c['turn'], m('G2')),
             (c['whipB'], m('C2')), (c['bTaps'][0], m('E2')), (c['bTaps'][2], m('D2')), (c['tvIn'], m('C2'))]
    pulse(M, b0, c['whipB'], roots, kick_g=0.42, bass_g=0.13, eighths=False)
    for a, b, chd, fc in ((b0, c['punch'], CMAJ9, 1300), (c['punch'], c['note'], EM9, 1400), (c['note'], c['turn'], D69, 1500), (c['turn'], c['whipB'], GADD9, 1700)):
        M.put(pad(chd, b - a + 0.4, fc=fc, a=0.15, r=0.4, air=0.5), a, 0.30, bus='music', rev=0.38)
    M.put(scan(), c['lock'], 0.12, pan=-0.1, rev=0.2)
    ping(M, c['pill'], 'E6', 0.05, pan=-0.1)
    taps(M, c['link'], pan=-0.1, g=0.22)
    M.put(whoosh(0.4, up=False), c['reveal'], 0.08, rev=0.1)
    taps(M, *c['gTaps'], pan=-0.15, g=0.20)
    typing(M, c['gTaps'][0] + 0.12, c['gTaps'][1] - 0.08, 0.045)
    typing(M, c['gTaps'][1] + 0.12, c['gTaps'][2] - 0.25, 0.045)
    M.put(drop(), c['punch'], 0.45, bus='low', rev=0.25)
    booked_chime(M, c['punch'] + 0.02, 0.2)
    M.put(whoosh(0.45, up=False), c['shrinkPh'], 0.08, rev=0.1)
    walking(M, c['out'], c['cafe'] + 0.2, 0.05)
    M.put(clink(), c['cafe'] + 0.1, 0.06, pan=0.35, rev=0.25)
    the_text(M, c['note'], hold=1.5)
    walking(M, c['back'], c['turn'], 0.05)
    M.put(impact(2.5), c['turn'], 0.35, rev=0.3, bus='low')
    ping(M, c['turn'] + 0.02, 'B5', 0.11, pan=0.2)
    M.put(bell(m('D6'), 2.2, 0.9), c['turn'] + 0.1, 0.07, pan=0.25, rev=0.4)
    seated(M, c['sit'])

    # 4 · Your team: busier, every tap rings
    M.put(whoosh(0.4), c['whipB'] - 0.05, 0.12, rev=0.08)
    pulse(M, c['whipB'], c['tvOut'], roots, kick_g=0.46, bass_g=0.14, eighths=True)
    for a, b, chd, fc in ((c['whipB'], c['bTaps'][0], CMAJ9, 1400), (c['bTaps'][0], c['bTaps'][2], EM9, 1500), (c['bTaps'][2], c['tvIn'], D69, 1500), (c['tvIn'], c['tvOut'], CMAJ9, 1400)):
        M.put(pad(chd, b - a + 0.4, fc=fc, a=0.12, r=0.4, air=0.5), a, 0.30, bus='music', rev=0.38)
    for i, x in enumerate(c['bTaps']):
        taps(M, x, pan=0.15, g=0.24)
        M.put(pluck(m(('E5', 'G5', 'B5')[i % 3]), 1.8, 0.9), x, 0.13, pan=(-0.2, 0, 0.2)[i % 3], rev=0.35)
    M.put(whoosh(0.4), c['tvIn'] - 0.05, 0.11, rev=0.08)
    place_moves(M, (c['tvMove'],), ('A5',))
    M.put(whoosh(0.45, up=False), c['tvOut'], 0.09, rev=0.1)

    # 5 · Bookings: blocks land, one doesn't fit, two people press Book in the same second
    d0 = c['dayIn']
    M.put(pad(EM9, c['race'] - d0 + 0.3, fc=1200, a=0.3, r=0.4, air=0.4), d0, 0.32, bus='music', rev=0.38)
    pulse(M, d0 + 0.05, 41.0, [(d0, m('E2')), (c['race'], m('C2')), (c['raceHit'] + 0.2, m('G2'))], kick_g=0.38, bass_g=0.12, eighths=False)
    for x in c['drops']:
        thud(M, x + 0.3, 0.18)
        ping(M, x + 0.3, 'G5', 0.04, pan=0.2)
    thud(M, c['leah'][0] + 0.27, 0.16)
    nope(M, c['leah'][1], 0.09, pan=0.2)
    M.put(whoosh(0.35), c['leah'][1] + 0.2, 0.05, rev=0.1)
    thud(M, c['leah'][2] + 0.25, 0.18)
    taps(M, c['race'] - 0.05, c['race'] - 0.04, pan=0.0, g=0.24)
    M.put(riser(c['raceHit'] - c['race'], 400, 6000, tone=(m('B4'), m('B5'))), c['race'], 0.12, rev=0.2)
    M.put(impact(1.6), c['raceHit'], 0.3, rev=0.25, bus='low')
    booked_chime(M, c['raceHit'] + 0.2, 0.2)
    nope(M, c['raceHit'] + 0.06, 0.08, pan=0.3)
    M.put(whoosh(0.35), c['zoe'][0], 0.05, rev=0.1)
    thud(M, c['zoe'][1] + 0.25, 0.16)
    booked_chime(M, c['zoe'][1] + 0.27, 0.14)
    M.put(pad(GADD9, 41.3 - c['raceHit'], fc=1600, a=0.2, r=0.4, air=0.5), c['raceHit'], 0.32, bus='music', rev=0.4)

    # 6 · What changes: one hit for each line
    w = c['why']
    M.put(whoosh(0.4), w[0] - 0.25, 0.08, rev=0.1)
    pulse(M, w[0], c['pay'], [(w[0], m('C2')), (w[2], m('D2')), (w[4], m('E2'))], kick_g=0.46, bass_g=0.14, eighths=True)
    for a, b, chd in ((w[0], w[2], CMAJ9), (w[2], w[4], D69), (w[4], c['pay'], EM9)):
        M.put(pad(chd, b - a + 0.4, fc=1500, a=0.1, r=0.4, air=0.5), a, 0.30, bus='music', rev=0.38)
    for i, x in enumerate(w):
        M.put(pluck(m(('E5', 'G5', 'A5', 'B5', 'D6')[i]), 2.0, 0.9), x, 0.14, pan=(-0.3, -0.1, 0.1, 0.3, 0)[i], rev=0.35)
        M.put(bell(m(('E6', 'G6', 'A6', 'B6', 'D7')[i]), 1.2, 0.4), x + 0.02, 0.03, rev=0.4)
    for i in range(7):
        M.put(whoosh(0.25), c['clear'] + i * 0.04, 0.025, pan=0.3, rev=0.05)
    M.put(drop(), c['pay'], 0.4, bus='low', rev=0.25)
    M.put(pad(D69, c['offer'] - c['pay'] + 0.3, fc=1700, a=0.05, r=0.4, air=0.8), c['pay'], 0.38, bus='music', rev=0.45)
    booked_chime(M, c['pay'] + 0.55, 0.12)

    # 7 · The founding offer, then the name
    M.put(whoosh(0.4, up=False), c['offer'] - 0.2, 0.08, rev=0.1)
    pulse(M, c['offer'], c['line'] - 0.6, [(c['offer'], m('G2')), (c['offer'] + 2.0, m('E2'))], kick_g=0.44, bass_g=0.14, eighths=True)
    M.put(pad(GADD9, c['line'] - c['offer'], fc=1700, a=0.15, r=0.4, air=0.6), c['offer'], 0.36, bus='music', rev=0.4)
    for i, x in enumerate(c['offerItems']):
        M.put(pluck(m(('E5', 'G5', 'A5', 'B5')[i]), 2.0, 0.9), x + 0.1, 0.12, pan=(-0.3, -0.1, 0.1, 0.3)[i], rev=0.35)
    ending(M, c['line'] - 0.7, c['line'], c['fin'], D)
    return M


FILMS = {
    'main': (film_main, os.path.join('..', 'main', 'chairline-main-ad.mp4')),
    '15': (film_15, os.path.join('..', 'testers', 'tester-1-hands-full.mp4')),
    'pov': (film_pov, os.path.join('..', 'testers', 'tester-2-pov.mp4')),
    'v7': (film_v7, os.path.join('..', 'testers', 'tester-3-the-receipt.mp4')),
    '01': (film_01, '01-saturday.mp4'),
    '02': (film_02, '02-the-u-turn.mp4'),
    '03': (film_03, '03-the-gap.mp4'),
    '04': (film_04, '04-same-time-next-month.mp4'),
    '05': (film_05, '05-founding.mp4'),
    '06': (film_06, '06-lunch-hour.mp4'),
    '07': (film_07, '07-the-empty-desk.mp4'),
    '08': (film_08, '08-the-window.mp4'),
    '09': (film_09, '09-after-hours.mp4'),
    '10': (film_10, '10-running-late.mp4'),
    '11': (film_11, '11-first-free.mp4'),
    '12': (film_12, '12-same-second.mp4'),
    '13': (film_13, '13-moved-up.mp4'),
    '14': (film_14, '14-one-phone.mp4'),
    'demo': (film_demo, os.path.join('..', '..', '..', 'sales', 'chairline-demo-45s.mp4')),
}


def mux(video, wav):
    tmp = video + '.tmp.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', video, '-i', wav, '-map', '0:v:0', '-map', '1:a:0',
                    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', str(SR), '-shortest',
                    '-movflags', '+faststart', tmp], check=True)
    os.replace(tmp, video)


def main(argv):
    wav_out = None
    if '--wav' in argv:
        i = argv.index('--wav')
        wav_out = argv[i + 1]
        argv = argv[:i] + argv[i + 2:]
    for key in argv:
        fn, video = FILMS[key]
        x = master(fn().render())
        path = wav_out or os.path.join(tempfile.gettempdir(), f'line-{key}.wav')
        write_wav(path, x)
        print(f'{key}: {lufs(x):.1f} LUFS, peak {20 * np.log10(np.abs(x).max()):.1f} dBFS')
        if not wav_out:
            mux(os.path.join(VIDEOS, video), path)
            os.unlink(path)
            print(f'    sound added to export/videos/{video}')


if __name__ == '__main__':
    main(sys.argv[1:] or [k for k in FILMS if k not in ('demo', 'main', '15', 'pov', 'v7')])
