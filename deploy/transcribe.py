# /// script
# requires-python = ">=3.11"
# dependencies = ["onnx-asr[cpu,hub]==0.13.0", "faster-whisper==1.2.1"]
# ///
"""Speech to text on this machine, with the OpenAI transcription endpoint: `uv run transcribe.py [port]`.

Parakeet TDT 0.6B v3 (NVIDIA, CC-BY-4.0, 25 European languages) writes down what is said. A request with a `prompt`
goes to Whisper base (OpenAI, MIT), which follows it and does better with one or two words. About 800 MB on the first run.
"""
import json
import sys
import wave
from email import message_from_bytes
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO

import numpy as np
import onnx_asr
import onnxruntime
from faster_whisper import WhisperModel

options = onnxruntime.SessionOptions()
options.intra_op_num_threads = 4
model = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3", quantization="int8", sess_options=options)
whisper = WhisperModel("base", device="cpu", compute_type="int8", cpu_threads=4)


def write_down(sound: np.ndarray, prompt: str, language: str) -> str:
    if not prompt:
        return model.recognize(sound, sample_rate=16000)
    parts, _ = whisper.transcribe(sound, language=language or None, initial_prompt=prompt, beam_size=1,
                                  condition_on_previous_text=False, without_timestamps=True)
    return " ".join(part.text.strip() for part in parts)


def read(data: bytes) -> np.ndarray:
    with wave.open(BytesIO(data)) as sound:
        if (sound.getframerate(), sound.getnchannels(), sound.getsampwidth()) != (16000, 1, 2):
            raise ValueError("send 16 kHz mono 16-bit WAV")
        return np.frombuffer(sound.readframes(sound.getnframes()), np.int16).astype(np.float32) / 32768


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            body = self.rfile.read(min(int(self.headers["content-length"]), 4 << 20))
            form = message_from_bytes(b"Content-Type: " + self.headers["content-type"].encode() + b"\r\n\r\n" + body)
            parts = {p.get_param("name", header="content-disposition"): p.get_payload(decode=True) for p in form.get_payload()}
            text = write_down(read(parts["file"]), parts.get("prompt", b"").decode(), parts.get("language", b"").decode())
            status, reply = 200, {"text": text}
        except Exception as error:
            print(f"{type(error).__name__}: {error}", file=sys.stderr)
            status, reply = 400, {"error": "bad request"}
        data = json.dumps(reply).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


HTTPServer(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 4182), Handler).serve_forever()
