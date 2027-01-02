# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy"]
# ///
"""Makes the sound of a notice out of arithmetic alone: uv run scripts/sound.py App/notice.wav"""
import sys, wave
import numpy as np

RATE = 48_000
LOUD, PEAK = -16.0, -1.5   # the loudest 400 ms in LUFS, as two speakers play it, and the true peak in dBTP
rng = np.random.default_rng(7)

def clock(seconds): return np.arange(int(seconds * RATE)) / RATE
def shape(x, gain):
    """A filter by its gain at each frequency. The silence after keeps the end from coming round to the start."""
    size = 2 * len(x)
    return np.fft.irfft(np.fft.rfft(x, size) * gain(np.fft.rfftfreq(size, 1 / RATE) + 1e-9), size)[:len(x)]
def high(cut, order=2): return lambda f: 1 / np.sqrt(1 + (cut / f) ** (2 * order))
def low(cut, order=2): return lambda f: 1 / np.sqrt(1 + (f / cut) ** (2 * order))
def noise(seconds, *filters):
    x = rng.standard_normal(int(seconds * RATE))
    for gain in filters: x = shape(x, gain)
    return x / np.abs(x).max()
def mix(length, *parts):
    out = np.zeros(int(length * RATE))
    for at, gain, x in parts:
        i = int(at * RATE)
        out[i:i + len(x)] += gain * x[:len(out) - i]
    return out
def rung(pitch, modes, seconds, attack=0.003):
    """A thing that is struck: each mode is a pitch ratio, a level and the time it takes to fall by 60 dB."""
    t = clock(seconds)
    return (1 - np.exp(-t / attack * 3)) * sum(a * np.sin(2 * np.pi * pitch * r * t) * 10 ** (-3 * t / fall) for r, a, fall in modes)
def room(x, seconds=0.22, wet=0.12, cut=5000):
    """A small room."""
    t = clock(seconds)
    tail = noise(seconds, high(500), low(cut)) * 10 ** (-3 * t / seconds)
    tail[:int(0.006 * RATE)] = 0
    size = len(x) + len(tail)
    back = np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(tail / np.sqrt(np.sum(tail ** 2)), size), size)[:len(x)]
    return x + wet * back

def push():
    """A card that is pushed: air that gathers under the finger, and the soft knock of it going through."""
    t = clock(0.26)
    run = t / 0.26
    air = np.zeros(len(t))
    for i, centre in enumerate(np.geomspace(500, 3200, 14)):
        band = noise(0.26, lambda f: np.exp(-(np.log2(f / centre) / 0.28) ** 2))
        air += band * np.exp(-((run * 13 - i) / 1.6) ** 2)
    air *= run ** 1.6 * np.interp(t, [0, 0.245, 0.26], [1, 1, 0])
    turn = 2 * np.pi * np.cumsum(330 * 2 ** (1.25 * run ** 2)) / RATE
    slide = (np.sin(turn) + 0.45 * np.sin(2 * turn) + 0.2 * np.sin(3 * turn)) * run ** 1.3 * np.interp(t, [0, 0.01, 0.235, 0.26], [0, 1, 1, 0])
    knock = mix(0.75, (0, 1, rung(784, [(1, 1, .40), (2, .28, .3), (3, .14, .2), (5.4, .07, .05)], 0.75, 0.004)),
                      (0.045, .75, rung(1174.7, [(1, 1, .55), (2, .2, .3), (3, .08, .15)], 0.7, 0.005)))
    return mix(1.1, (0, .55, air), (0, .30, slide), (.25, 1, knock))

def weigh(f):
    """The gain of the two filters of ITU-R BS.1770, which hear as an ear does."""
    z = np.exp(-2j * np.pi * np.minimum(f, RATE / 2) / RATE)
    a = (1.53512485958697 - 2.69169618940638 * z + 1.19839281085285 * z ** 2) / (1 - 1.69065929318241 * z + 0.73248077421585 * z ** 2)
    return np.abs(a * (1 - z) ** 2 / (1 - 1.99004745483398 * z + 0.99007225036621 * z ** 2))
def loudness(x):
    power = np.cumsum(np.pad(shape(np.pad(x, RATE // 2), weigh) ** 2, (1, 0)))
    span = int(0.4 * RATE)
    return -0.691 + 10 * np.log10(2 * (power[span:] - power[:-span]).max() / span)
def peak(x):
    """Four times as many samples, to see what the ones in between reach."""
    return 20 * np.log10(np.abs(np.fft.irfft(np.fft.rfft(x), 4 * len(x)) * 4).max())
def limit(x, top):
    """Turns down what goes over the top, 2 ms before it comes, and lets go slowly."""
    need = np.minimum(1, top / np.maximum(np.abs(x), 1e-9))
    ahead = int(0.002 * RATE)
    held = np.lib.stride_tricks.sliding_window_view(np.pad(need, ahead, constant_values=1), 2 * ahead + 1).min(1)
    gain, now, back = np.empty(len(x)), 1.0, 1 - np.exp(-1 / (0.04 * RATE))
    for i, g in enumerate(held):
        now = min(g, now + (1 - now) * back)
        gain[i] = now
    return x * np.convolve(np.pad(gain, ahead, mode='edge'), np.hanning(2 * ahead + 3)[1:-1] / (ahead + 1), 'valid')

def master(x):
    """No low end that a phone cannot play, no edge, the loudness it was asked for, and silence at both ends."""
    x = shape(shape(room(x), high(300, 3)), low(8500, 2))
    x *= np.interp(np.arange(len(x)), [0, 0.001 * RATE, len(x) - 0.08 * RATE, len(x) - 1], [0, 1, 1, 0])
    gain = 1.0
    for _ in range(5):
        y = limit(x * gain, 10 ** ((PEAK - 0.3) / 20))
        gain *= 10 ** ((LOUD - loudness(y)) / 20)
    y = limit(x * gain, 10 ** ((PEAK - 0.3) / 20))
    assert abs(loudness(y) - LOUD) < 0.3 and peak(y) <= PEAK and abs(y[0]) < 1e-3 and abs(y[-1]) < 1e-3
    return y

if __name__ == '__main__':
    x = master(push())
    with wave.open(sys.argv[1], 'wb') as out:
        out.setparams((1, 2, RATE, 0, 'NONE', ''))
        # The dither goes under the 16 bits, so the tail fades instead of breaking up.
        out.writeframes(np.round(x * 32767 + rng.triangular(-1, 0, 1, len(x))).astype('<i2').tobytes())
