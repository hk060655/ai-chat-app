"""Read one approved story passage at a time using a local reference recording."""
import base64
from contextlib import redirect_stdout
import io
import json
import os
import sys
import traceback
import wave

import mlx.core as mx
from mlx_audio.tts.utils import load_model
import numpy as np


def send(message):
    print(json.dumps(message), flush=True)


def render(model, request):
    with wave.open(io.BytesIO(base64.b64decode(request["sample"], validate=True))) as sample:
        if (sample.getnchannels(), sample.getsampwidth(), sample.getframerate()) != (1, 2, 24000):
            raise ValueError("Invalid reference audio format")
        reference = np.frombuffer(sample.readframes(sample.getnframes()), dtype="<i2").astype(np.float32)
    reference = mx.array(reference / 32768.0)

    segments = model.generate(
        text=request["text"],
        ref_audio=reference,
        ref_text=request["transcript"],
        lang_code="english",
        temperature=0.65,
        max_tokens=240,
        verbose=False,
    )
    chunks = []
    sample_rate = 24000
    for segment in segments:
        sample_rate = segment.sample_rate
        chunks.append(np.array(segment.audio, dtype=np.float32).ravel())
    if not chunks:
        raise ValueError("Model generated no audio")
    audio = np.concatenate(chunks)
    if len(audio) < sample_rate or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 0.01:
        raise ValueError("Model generated invalid audio")
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2")
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm.tobytes())
    return base64.b64encode(output.getvalue()).decode("ascii")


def main():
    with redirect_stdout(sys.stderr):
        model = load_model(sys.argv[1])
    send({"ready": True})
    for line in sys.stdin:
        request = None
        try:
            request = json.loads(line)
            with redirect_stdout(sys.stderr):
                wav = render(model, request)
            send({"id": request["id"], "wav": wav})
        except Exception as error:
            if os.environ.get("VOICE_DEBUG") == "1":
                traceback.print_exc()
            else:
                print(type(error).__name__, file=sys.stderr, flush=True)
            send({"id": request.get("id") if request else None, "error": True})


if __name__ == "__main__":
    main()
