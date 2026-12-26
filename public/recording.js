const SAMPLE_RATE = 24000;

export async function prepareSample(blob) {
  if (blob.size > 20 * 1024 * 1024) {
    throw new Error("录音文件太大，请选 30 秒以内的一段。");
  }
  const AudioContext = window.AudioContext ?? window.webkitAudioContext;
  const OfflineAudioContext = window.OfflineAudioContext ?? window.webkitOfflineAudioContext;
  if (!AudioContext || !OfflineAudioContext) {
    throw new Error("请用 Safari、Chrome 或系统浏览器打开。");
  }

  const decoder = new AudioContext();
  let decoded;
  try {
    decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error("无法读取这段录音，请改用 M4A、WAV 或重新录音。");
  } finally {
    await decoder.close();
  }
  if (decoded.duration < 4 || decoded.duration > 30.5) {
    throw new Error("请使用 4–30 秒的录音，念完整段示例效果更好。");
  }
  const resampler = new OfflineAudioContext(1, Math.ceil(decoded.duration * SAMPLE_RATE), SAMPLE_RATE);
  const source = resampler.createBufferSource();
  source.buffer = decoded;
  source.connect(resampler.destination);
  source.start();
  const result = await resampler.startRendering();
  const channel = result.getChannelData(0);
  let energy = 0;
  for (const sample of channel) energy += sample * sample;
  if (Math.sqrt(energy / channel.length) < 0.003) {
    throw new Error("这段录音太轻，请靠近手机再录一次。");
  }

  return { blob: waveFile(channel), duration: result.duration };
}

function waveFile(samples) {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  for (const [offset, label] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]]) {
    for (let index = 0; index < label.length; index++) {
      data.setUint8(offset + index, label.charCodeAt(index));
    }
  }
  data.setUint32(4, data.byteLength - 8, true);
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, SAMPLE_RATE, true);
  data.setUint32(28, SAMPLE_RATE * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  data.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index++) {
    const scaled = Math.round(samples[index] * 32768);
    data.setInt16(44 + index * 2, Math.max(-32768, Math.min(32767, scaled)), true);
  }
  return new Blob([data.buffer], { type: "audio/wav" });
}

let database;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("yiqidu", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("recordings");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  return database;
}

export async function readVoice() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("recordings").objectStore("recordings").get("family");
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

export async function storeVoice(voice) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("recordings", "readwrite");
    const store = transaction.objectStore("recordings");
    if (voice) store.put(voice, "family");
    else store.delete("family");
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.toBase64) return bytes.toBase64();
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}
