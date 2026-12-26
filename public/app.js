import { base64, prepareSample, readVoice, storeVoice } from "./recording.js";

const byId = (id) => document.getElementById(id);
const storyPlayer = byId("story-player");
const dialog = byId("voice-dialog");
const samplePlayer = byId("sample-player");
const sampleText = byId("sample-text").textContent.trim();
const recordControl = byId("start-record");
const fileControl = byId("audio-file");
const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

let books = [];
let currentBook = null;
let pageIndex = 0;
let familyVoice = null;
let preferFamily = true;
let engineState = "unknown";
let secureRecordingUrl = null;
let toastTimer;
let generation = null;
let playbackKey = null;
const audioCache = new Map();

let recording = null;
let recordingTimer;
let recorderSequence = 0;
let recorderBusy = false;
let draft = null;
let draftUrl = null;

const coverPath = (book, index) => `/art/${book.id}-${index + 1}.webp`;
const isRecordingPreview = () => engineState === "recording-preview";
const selectedVoice = () => preferFamily && (engineState === "ready" || engineState === "starting")
  ? familyVoice : null;

function setToast(message) {
  const toast = byId("toast");
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = window.setTimeout(() => { toast.hidden = true; }, 3500);
}

function setPlayStatus(message = "") {
  const status = byId("play-status");
  status.textContent = message;
  status.hidden = !message;
}

function setPlayerState(state) {
  const labels = {
    idle: ["播放本页", "#play"],
    loading: ["正在生成…", "#waves"],
    playing: ["暂停", "#pause"],
    paused: ["继续播放", "#play"],
    ended: ["再听一遍", "#play"]
  };
  const [label, icon] = labels[state];
  byId("play-label").textContent = label;
  byId("play-icon").setAttribute("href", icon);
  byId("play-page").disabled = state === "loading";
}

function stopPlayback() {
  const pending = generation;
  generation = null;
  pending?.abort();
  playbackKey = null;
  storyPlayer.pause();
  storyPlayer.removeAttribute("src");
  storyPlayer.load();
  setPlayerState("idle");
  setPlayStatus();
}

function clearAudioCache() {
  for (const url of audioCache.values()) URL.revokeObjectURL(url);
  audioCache.clear();
}

function applyVoice() {
  const voice = selectedVoice();
  byId("voice-nav-label").textContent = familyVoice ? `${familyVoice.role}的声音` : "家人声音";
  byId("hero-action-label").textContent = familyVoice ? "管理家人声音" : "录家人声音";
  byId("hero-note").textContent = voice
    ? `已录好${voice.role}的声音。选一本绘本，开始共读。`
    : "长辈录一段中文，孩子就能听英文绘本。";
  byId("shelf-note").textContent = voice ? "英文原文，逐页播放。" : "点开一本，就能试听英文朗读。";
  byId("voice-choice-label").textContent = voice ? `${voice.role} · AI 朗读` : "示例朗读";
  if (isRecordingPreview()) {
    byId("hero-title").textContent = "录下家人的声音";
    byId("hero-note").textContent = familyVoice
      ? `${familyVoice.role}的声音已保存在这个浏览器。可以选一本绘本试听。`
      : "用手机录一段中文，也可以试听两本英文绘本。";
  }
  if (familyVoice && preferFamily && engineState === "unavailable") {
    setPlayStatus("声音已保存。语音引擎暂时无法使用，当前播放示例朗读。");
  }
}

function makeBookCard(book) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "book-card";
  button.setAttribute("aria-label", `打开《${book.subtitle}》`);
  const cover = document.createElement("img");
  cover.className = "cover";
  cover.src = coverPath(book, 0);
  cover.alt = "";
  const details = document.createElement("span");
  details.className = "book-details";
  const words = document.createElement("span");
  const title = document.createElement("span");
  title.className = "book-title";
  title.lang = "en";
  title.textContent = book.title;
  const meta = document.createElement("span");
  meta.className = "book-meta";
  meta.textContent = `${book.subtitle} · ${book.pages.length} 页`;
  const play = document.createElement("span");
  play.className = "cover-button";
  play.setAttribute("aria-hidden", "true");
  play.innerHTML = '<svg class="icon"><use href="#play"></use></svg>';
  words.append(title, meta);
  details.append(words, play);
  button.append(cover, details);
  button.addEventListener("click", () => showBook(book, 0, "push"));
  return button;
}

function showShelf({ updateLocation = true, focus = true } = {}) {
  const lastBook = currentBook;
  stopPlayback();
  currentBook = null;
  byId("shelf-view").hidden = false;
  byId("reader").hidden = true;
  if (updateLocation && location.hash) history.pushState(null, "", location.pathname);
  if (focus && lastBook) {
    const index = books.indexOf(lastBook);
    byId("books").children[index]?.focus();
  }
}

function showBook(book, index, route = "replace") {
  const opening = currentBook !== book;
  stopPlayback();
  currentBook = book;
  pageIndex = index;
  const page = book.pages[index];
  const last = index === book.pages.length - 1;
  byId("shelf-view").hidden = true;
  byId("reader").hidden = false;
  byId("reader-title").textContent = book.title;
  byId("page-count").textContent = `${index + 1} / ${book.pages.length} 页`;
  byId("page-art").src = coverPath(book, index);
  byId("page-art").alt = page.alt;
  byId("page-text").textContent = page.text;
  byId("previous-page").disabled = index === 0;
  byId("next-label").textContent = last ? "读完了" : "下一页";

  if (opening) {
    const dots = book.pages.map((_, dotIndex) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "dot-button";
      button.setAttribute("aria-label", `第 ${dotIndex + 1} 页`);
      button.addEventListener("click", () => {
        if (dotIndex !== pageIndex) showBook(book, dotIndex);
      });
      return button;
    });
    byId("page-dots").replaceChildren(...dots);
  }
  for (const [dotIndex, dot] of Array.from(byId("page-dots").children).entries()) {
    if (dotIndex === index) dot.setAttribute("aria-current", "page");
    else dot.removeAttribute("aria-current");
  }

  if (route !== "none") {
    const url = `#${book.id}/${index + 1}`;
    if (route === "push") history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }
  applyVoice();
  if (opening) byId("reader-title").focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function readRoute() {
  const [bookId, page] = location.hash.slice(1).split("/");
  const book = books.find((entry) => entry.id === bookId);
  const index = Number(page) - 1;
  if (book && Number.isInteger(index) && index >= 0 && index < book.pages.length) {
    showBook(book, index, "none");
  } else {
    showShelf({ updateLocation: false, focus: false });
  }
}

async function checkEngine() {
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    const status = response.ok ? await response.json() : {};
    engineState = status.voice ?? "unavailable";
    if (isRecordingPreview()) {
      byId("saved-voice-purpose").textContent = "这段录音保存在当前浏览器。";
      byId("voice-privacy-note").textContent = "录音保存在当前浏览器，由你随时删除。绘本使用示例声音。";
      byId("voice-consent-text").textContent = "我是录音本人，我同意在这个浏览器保存这段声音。";
    }
    if (!window.isSecureContext && status.recordingUrl) {
      secureRecordingUrl = status.recordingUrl;
      byId("secure-recording-link").href = secureRecordingUrl;
    }
  } catch {
    engineState = "unavailable";
  }
  if (dialog.open) {
    refreshDialog();
    refreshRecordControls();
  }
}

async function playPage() {
  if (!currentBook || generation) return;
  if (!storyPlayer.paused) {
    storyPlayer.pause();
    return;
  }
  const voice = selectedVoice();
  const book = currentBook;
  const index = pageIndex;
  const key = `${voice?.id ?? "demo"}:${book.id}:${index}`;
  setPlayStatus();
  if (playbackKey !== key) {
    let url = audioCache.get(key);
    if (!voice) url = `/demo/${book.id}-${index + 1}.wav`;
    if (!url) {
      const request = new AbortController();
      generation = request;
      setPlayerState("loading");
      setPlayStatus(`正在用${voice.role}的声音生成英文朗读，第一次可能需要稍等。`);
      try {
        const response = await fetch("/api/narrate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            book: book.id, page: index, transcript: voice.transcript, sample: await base64(voice.blob), consent: true
          }),
          signal: request.signal
        });
        if (!response.ok) {
          const detail = await response.json().catch(() => ({}));
          throw new Error(detail.error || "这页暂时无法生成，请再点一次播放。");
        }
        const audio = await response.blob();
        if (generation !== request) return;
        url = URL.createObjectURL(audio);
        audioCache.set(key, url);
        engineState = "ready";
        setPlayStatus();
      } catch (error) {
        if (generation !== request) return;
        setPlayerState("idle");
        setPlayStatus(error.name === "TypeError" ? "连接中断，请确认试用电脑仍在运行后重试。" : error.message);
        return;
      } finally {
        if (generation === request) generation = null;
      }
    }
    storyPlayer.src = url;
    playbackKey = key;
  }
  try {
    await storyPlayer.play();
    if (playbackKey === key) setPlayerState("playing");
  } catch (error) {
    if (playbackKey !== key) return;
    setPlayerState("idle");
    setPlayStatus(error.name === "NotAllowedError" ? "朗读已准备好，请再点一次播放。" : "这段音频无法播放，请再试一次。");
    if (error.name !== "NotAllowedError") playbackKey = null;
  }
}

function refreshDialog() {
  byId("saved-voice").hidden = !familyVoice;
  byId("saved-label").textContent = familyVoice ? `已保存${familyVoice.role}的声音` : "";
  byId("use-demo").hidden = !familyVoice || isRecordingPreview();
  byId("use-demo").textContent = preferFamily ? "切换到示例朗读" : `用${familyVoice?.role ?? "家人"}的声音朗读`;
}

function recordStatus(message, error = false) {
  const status = byId("record-status");
  status.textContent = message;
  status.dataset.error = String(error);
}

function refreshRecordControls() {
  const active = Boolean(recording);
  recordControl.disabled = (!canRecord && !secureRecordingUrl) || (recorderBusy && !active);
  recordControl.dataset.recording = String(active);
  byId("record-icon").setAttribute("href", active ? "#stop" : "#mic");
  byId("record-label").textContent = active ? "结束录音"
    : secureRecordingUrl ? "开启网页录音"
    : draft ? "重新录音" : "开始录音";
  fileControl.disabled = active || recorderBusy;
  const needsTranscript = draft?.imported && byId("transcript").value.trim().length < 4;
  byId("save-voice").disabled = !draft || recorderBusy || active || needsTranscript || !byId("consent").checked;
}

function clearDraft() {
  draft = null;
  samplePlayer.pause();
  samplePlayer.removeAttribute("src");
  samplePlayer.load();
  samplePlayer.hidden = true;
  if (draftUrl) URL.revokeObjectURL(draftUrl);
  draftUrl = null;
  fileControl.value = "";
  byId("transcript-field").hidden = true;
  byId("transcript").value = "";
}

function openVoiceDialog() {
  stopPlayback();
  clearDraft();
  byId("voice-role").value = familyVoice?.role ?? "奶奶";
  byId("consent").checked = false;
  refreshDialog();
  refreshRecordControls();
  byId("recording-setup").hidden = true;
  recordStatus(canRecord
    ? "建议录 6–20 秒。"
    : "在手机上使用 HTTPS 试用链接即可直接录音。");
  dialog.showModal();
}

async function acceptSample(blob, imported, sequence) {
  recorderBusy = true;
  refreshRecordControls();
  recordStatus("正在准备录音…");
  try {
    const sample = await prepareSample(blob);
    if (sequence !== recorderSequence || !dialog.open) return;
    draft = { ...sample, imported };
    draftUrl = URL.createObjectURL(sample.blob);
    samplePlayer.src = draftUrl;
    samplePlayer.hidden = false;
    byId("transcript-field").hidden = !imported;
    if (imported) byId("transcript").value = sampleText;
    recordStatus(`已录好 ${Math.round(sample.duration)} 秒，可以先试听。`);
  } catch (error) {
    if (sequence === recorderSequence && dialog.open) recordStatus(error.message, true);
  } finally {
    if (sequence === recorderSequence) {
      recorderBusy = false;
      refreshRecordControls();
    }
  }
}

async function recordOrStop() {
  if (recording) {
    if (recording.state === "recording") recording.stop();
    return;
  }
  if (recorderBusy) return;
  if (!canRecord) {
    if (secureRecordingUrl) {
      byId("recording-setup").hidden = false;
      byId("secure-recording-link").focus();
    }
    return;
  }
  const sequence = ++recorderSequence;
  let stream;
  const chunks = [];
  clearDraft();
  recorderBusy = true;
  refreshRecordControls();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
    if (sequence !== recorderSequence || !dialog.open) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    const types = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus"];
    const mimeType = types.find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      for (const track of stream.getTracks()) track.stop();
      if (sequence !== recorderSequence) return;
      clearInterval(recordingTimer);
      recording = null;
      void acceptSample(new Blob(chunks, { type: recorder.mimeType }), false, sequence);
    };
    recorder.onerror = () => {
      if (sequence !== recorderSequence) return;
      ++recorderSequence;
      clearInterval(recordingTimer);
      recording = null;
      recorderBusy = false;
      for (const track of stream.getTracks()) track.stop();
      refreshRecordControls();
      recordStatus("录音中断，请再点一次「开始录音」。", true);
    };
    recorder.start();
    recording = recorder;
    refreshRecordControls();
    const started = performance.now();
    const update = () => {
      const seconds = Math.floor((performance.now() - started) / 1000);
      recordStatus(`正在录音  0:${String(seconds).padStart(2, "0")}`);
      if (seconds >= 30 && recorder.state === "recording") recorder.stop();
    };
    update();
    recordingTimer = window.setInterval(update, 200);
  } catch (error) {
    if (stream) for (const track of stream.getTracks()) track.stop();
    if (sequence !== recorderSequence) return;
    recorderBusy = false;
    refreshRecordControls();
    recordStatus(error.name === "NotAllowedError"
      ? "请在浏览器的网站设置中允许麦克风，然后再试。"
      : "麦克风暂时无法使用，请用 Safari 或 Chrome 重新打开。", true);
  }
}

dialog.addEventListener("close", () => {
  ++recorderSequence;
  clearInterval(recordingTimer);
  if (recording?.state === "recording") recording.stop();
  recording = null;
  recorderBusy = false;
  clearDraft();
  applyVoice();
});

fileControl.addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (!file) return;
  clearDraft();
  void acceptSample(file, true, ++recorderSequence);
});

byId("save-voice").addEventListener("click", async () => {
  if (byId("save-voice").disabled || !draft) return;
  const sequence = recorderSequence;
  const transcript = draft.imported ? byId("transcript").value.trim() : sampleText;
  const voice = {
    id: globalThis.crypto.randomUUID?.() ?? String(Date.now()),
    role: byId("voice-role").value,
    blob: draft.blob,
    transcript
  };
  byId("save-voice").disabled = true;
  let persisted = true;
  try {
    await storeVoice(voice);
  } catch {
    persisted = false;
  }
  stopPlayback();
  clearAudioCache();
  familyVoice = voice;
  preferFamily = true;
  if (dialog.open && sequence === recorderSequence) dialog.close();
  else if (dialog.open) refreshDialog();
  applyVoice();
  setToast(persisted ? `已保存${voice.role}的声音` : "声音已保存到本次会话");
});

byId("remove-voice").addEventListener("click", async () => {
  if (!familyVoice || !window.confirm("删除保存在这个浏览器里的录音？")) return;
  try {
    await storeVoice(null);
  } catch {
    recordStatus("无法删除保存的录音，请重试。", true);
    return;
  }
  stopPlayback();
  clearAudioCache();
  familyVoice = null;
  refreshDialog();
  applyVoice();
});

byId("use-demo").addEventListener("click", () => {
  preferFamily = !preferFamily;
  stopPlayback();
  dialog.close();
});

for (const id of ["voice-nav", "hero-record", "voice-choice"]) {
  byId(id).addEventListener("click", openVoiceDialog);
}
byId("close-voice").addEventListener("click", () => dialog.close());
byId("start-record").addEventListener("click", recordOrStop);
byId("consent").addEventListener("change", refreshRecordControls);
byId("transcript").addEventListener("input", refreshRecordControls);
byId("play-page").addEventListener("click", playPage);
byId("back-to-shelf").addEventListener("click", () => showShelf());
byId("home-link").addEventListener("click", (event) => {
  event.preventDefault();
  showShelf();
  window.scrollTo(0, 0);
});
byId("previous-page").addEventListener("click", () => {
  if (currentBook && pageIndex > 0) showBook(currentBook, pageIndex - 1);
});
byId("next-page").addEventListener("click", () => {
  if (!currentBook) return;
  if (pageIndex + 1 === currentBook.pages.length) showShelf();
  else showBook(currentBook, pageIndex + 1);
});
storyPlayer.addEventListener("pause", () => {
  if (playbackKey && storyPlayer.paused && !storyPlayer.ended) setPlayerState("paused");
});
storyPlayer.addEventListener("ended", () => {
  if (playbackKey) setPlayerState("ended");
});
window.addEventListener("popstate", readRoute);

const loadBooks = fetch("/books.json").then(async (response) => {
  if (!response.ok) throw new Error("Books could not be loaded");
  books = await response.json();
  byId("books").replaceChildren(...books.map(makeBookCard));
  readRoute();
}).catch(() => { byId("shelf-error").hidden = false; });

await Promise.allSettled([
  loadBooks,
  checkEngine(),
  readVoice().then((savedVoice) => { familyVoice = savedVoice; })
]);
applyVoice();
if (location.hash === "#record" && canRecord) {
  history.replaceState(null, "", location.pathname);
  openVoiceDialog();
}
