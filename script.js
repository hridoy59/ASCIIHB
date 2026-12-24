const canvas = document.getElementById("asciiCanvas");
const ctx = canvas.getContext("2d");

const audioToggle = document.getElementById("audioToggle");
const audioFileInput = document.getElementById("audioFile");
const camToggle = document.getElementById("camToggle");
const easterNote = document.getElementById("easterNote");
const easterTitle = document.getElementById("easterTitle");
const easterText = document.getElementById("easterText");

// Single custom character set derived from "Happy Birthday Sumi" (light -> dense)
const CUSTOM_CHARSET = " .iIaAruhtmbdSYBH";

const FG_CELL_SIZE = 7; // Slightly wider so birthday letters stay legible
const BG_CELL_SIZE = 15; // Wider-spaced background aura layer
const DEFAULT_AUDIO_SRC = "music.mp3";

const EASTER_EGGS = [
  { x: 0.5, y: 0.22, title: "Happy Birthday", text: "Wishing you the best year ahead, Sumi." },
  { x: 0.35, y: 0.62, title: "Note", text: "Hold down anywhere to peel back the real photo." },
  { x: 0.72, y: 0.82, title: "Memory", text: "Still my favorite portrait of you." }
];

const img = new Image();
img.src = "portrait.jpg";

// Offscreen buffers for sampling photo or webcam frames
const sampleCanvas = document.createElement("canvas");
const sampleCtx = sampleCanvas.getContext("2d");

let bgParticles = [];
let fgParticles = [];
let revealRadius = 0;
let maxRadius = 0;
let pointer = { x: -9999, y: -9999, down: false };

// Morph state
let introBlurProgress = 0;
const PEEK_RADIUS = 115;

// Webcam state
let videoEl = null;
let camStream = null;
let usingCam = false;

// Audio state
let audioCtx = null;
let analyser = null;
let freqData = null;
let audioEl = new Audio(DEFAULT_AUDIO_SRC);
audioEl.loop = true;
audioEl.crossOrigin = "anonymous";
let audioSourceConnected = false;
let isPlaying = false;
let bassEnergy = 0;

function buildParticlesFromSource(source, sourceWidth, sourceHeight, skipSweep = false) {
  const maxHeight = window.innerHeight * 0.85;
  const maxWidth = window.innerWidth * 0.92;
  const scale = Math.min(maxHeight / sourceHeight, maxWidth / sourceWidth);

  canvas.width = Math.max(1, Math.floor(sourceWidth * scale));
  canvas.height = Math.max(1, Math.floor(sourceHeight * scale));

  sampleCanvas.width = canvas.width;
  sampleCanvas.height = canvas.height;
  sampleCtx.clearRect(0, 0, canvas.width, canvas.height);

  if (usingCam) {
    // Mirror webcam horizontally for natural framing
    sampleCtx.save();
    sampleCtx.translate(canvas.width, 0);
    sampleCtx.scale(-1, 1);
    sampleCtx.drawImage(source, 0, 0, canvas.width, canvas.height);
    sampleCtx.restore();
  } else {
    sampleCtx.drawImage(source, 0, 0, canvas.width, canvas.height);
  }

  const data = sampleCtx.getImageData(0, 0, canvas.width, canvas.height).data;
  const charset = CUSTOM_CHARSET;

  const nextBg = [];
  const nextFg = [];

  // 1. Background aura layer (wider spacing, soft ambient glow)
  for (let y = 0; y < canvas.height; y += BG_CELL_SIZE) {
    for (let x = 0; x < canvas.width; x += BG_CELL_SIZE) {
      const i = (y * canvas.width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

      if (a > 20 && luma > 0.03) {
        const idx = Math.min(charset.length - 1, Math.floor(Math.pow(luma, 0.8) * charset.length));
        nextBg.push({ x, y, char: charset[idx], r, g, b, phase: Math.random() * Math.PI * 2 });
      }
    }
  }

  // 2. Foreground subject layer (tighter grid, higher contrast)
  for (let y = 0; y < canvas.height; y += FG_CELL_SIZE) {
    for (let x = 0; x < canvas.width; x += FG_CELL_SIZE) {
      const i = (y * canvas.width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

      if (a > 30 && luma > 0.08) {
        const idx = Math.min(charset.length - 1, Math.floor(Math.pow(luma, 0.85) * charset.length));
        nextFg.push({
          baseX: x,
          baseY: y,
          x,
          y,
          char: charset[idx],
          r,
          g,
          b,
          phase: Math.random() * Math.PI * 2
        });
      }
    }
  }

  bgParticles = nextBg;
  fgParticles = nextFg;

  const originX = canvas.width / 2;
  const originY = canvas.height * 0.25;
  maxRadius = Math.hypot(
    Math.max(originX, canvas.width - originX),
    Math.max(originY, canvas.height - originY)
  );

  if (!skipSweep) {
    revealRadius = 0;
    introBlurProgress = 0;
  } else {
    revealRadius = maxRadius;
    introBlurProgress = 1;
  }
}

function setupAudioGraph() {
  if (audioCtx) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  audioCtx = new AudioContextClass();
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  freqData = new Uint8Array(analyser.frequencyBinCount);

  if (!audioSourceConnected) {
    const source = audioCtx.createMediaElementSource(audioEl);
    source.connect(analyser);
    analyser.connect(audioCtx.destination);
    audioSourceConnected = true;
  }
}

audioToggle.addEventListener("click", async () => {
  try {
    setupAudioGraph();
    if (audioCtx.state === "suspended") await audioCtx.resume();
    if (!isPlaying) {
      await audioEl.play();
      isPlaying = true;
      audioToggle.textContent = "Mute Music";
    } else {
      audioEl.pause();
      isPlaying = false;
      audioToggle.textContent = "Play Music";
    }
  } catch {
    audioToggle.textContent = "No music.mp3 (Pick Audio)";
  }
});

audioFileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  audioEl.src = URL.createObjectURL(file);
  setupAudioGraph();
  if (audioCtx.state === "suspended") await audioCtx.resume();
  await audioEl.play();
  isPlaying = true;
  audioToggle.textContent = "Mute Music";
});

camToggle.addEventListener("click", async () => {
  if (!usingCam) {
    try {
      camStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      videoEl = document.createElement("video");
      videoEl.srcObject = camStream;
      videoEl.muted = true;
      await videoEl.play();
      usingCam = true;
      camToggle.textContent = "Photo Mode";
    } catch {
      camToggle.textContent = "Cam Blocked";
    }
  } else {
    camStream?.getTracks().forEach((t) => t.stop());
    camStream = null;
    videoEl = null;
    usingCam = false;
    camToggle.textContent = "Live Cam";
    if (img.complete && img.naturalWidth > 0) {
      buildParticlesFromSource(img, img.naturalWidth, img.naturalHeight, false);
    }
  }
});

function updatePointer(e) {
  pointer.x = e.clientX;
  pointer.y = e.clientY;
}

window.addEventListener("pointermove", updatePointer);
window.addEventListener("pointerdown", (e) => {
  pointer.down = true;
  updatePointer(e);
});
window.addEventListener("pointerup", () => {
  pointer.down = false;
});
window.addEventListener("pointerleave", () => {
  pointer.down = false;
  pointer.x = -9999;
  pointer.y = -9999;
  easterNote.classList.remove("visible");
});

img.onload = () => {
  buildParticlesFromSource(img, img.naturalWidth, img.naturalHeight, false);
  requestAnimationFrame(animate);
};

function getBassEnergy() {
  if (!analyser || !freqData || !isPlaying) return 0;
  analyser.getByteFrequencyData(freqData);
  let sum = 0;
  const bins = 16;
  for (let i = 0; i < bins; i++) sum += freqData[i];
  return sum / (bins * 255);
}

function updateEasterEggs(rect, now) {
  if (usingCam) {
    easterNote.classList.remove("visible");
    return;
  }

  let activeEgg = null;
  let activeDist = 42;

  for (const egg of EASTER_EGGS) {
    const ex = egg.x * canvas.width;
    const ey = egg.y * canvas.height;
    const pulse = 0.55 + 0.45 * Math.sin(now * 0.004 + egg.x * 10);

    ctx.save();
    ctx.beginPath();
    ctx.arc(ex, ey, 4 + pulse * 2.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.28 + pulse * 0.45})`;
    ctx.fill();
    ctx.restore();

    const px = pointer.x - rect.left;
    const py = pointer.y - rect.top;
    const dist = Math.hypot(px - ex, py - ey);
    if (dist < activeDist) {
      activeDist = dist;
      activeEgg = { ...egg, screenX: rect.left + ex, screenY: rect.top + ey };
    }
  }

  if (activeEgg) {
    easterTitle.textContent = activeEgg.title;
    easterText.textContent = activeEgg.text;
    easterNote.style.left = `${activeEgg.screenX}px`;
    easterNote.style.top = `${activeEgg.screenY}px`;
    easterNote.classList.add("visible");
  } else {
    easterNote.classList.remove("visible");
  }
}

function animate(now = 0) {
  if (usingCam && videoEl && videoEl.readyState >= 2) {
    buildParticlesFromSource(videoEl, videoEl.videoWidth, videoEl.videoHeight, true);
  }

  ctx.fillStyle = "#050505";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const targetBass = getBassEnergy();
  bassEnergy += (targetBass - bassEnergy) * 0.22;

  revealRadius = Math.min(maxRadius, revealRadius + 7.5);
  if (revealRadius >= maxRadius) {
    introBlurProgress = Math.min(1, introBlurProgress + 0.02);
  }

  // 1. Base blurred photo (photo mode only)
  if (!usingCam && img.complete && img.naturalWidth > 0) {
    ctx.save();
    ctx.filter = `blur(${Math.max(2, 14 * (1 - introBlurProgress))}px)`;
    ctx.globalAlpha = 0.85 - introBlurProgress * 0.72;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  const originX = canvas.width / 2;
  const originY = canvas.height * 0.25;
  const rect = canvas.getBoundingClientRect();
  const px = pointer.x - rect.left;
  const py = pointer.y - rect.top;
  const time = now * 0.003;
  const boost = 1 + bassEnergy * 0.35;

  // 2. Background aura layer
  ctx.font = `400 ${(BG_CELL_SIZE + 2).toFixed(1)}px monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const auraAlpha = 0.22 + bassEnergy * 0.14;

  for (let i = 0; i < bgParticles.length; i++) {
    const b = bgParticles[i];
    const distOrigin = Math.hypot(b.x - originX, b.y - originY);
    if (distOrigin > revealRadius) continue;

    const driftX = Math.sin(time * 0.7 + b.phase) * 2.2;
    const driftY = Math.cos(time * 0.6 + b.phase) * 2.2;
    ctx.fillStyle = `rgba(${b.r}, ${b.g}, ${b.b}, ${auraAlpha})`;
    ctx.fillText(b.char, b.x + driftX, b.y + driftY);
  }

  // 3. Foreground subject layer
  const fontSize = FG_CELL_SIZE + 2 + bassEnergy * 3.2;
  ctx.font = `600 ${fontSize.toFixed(2)}px monospace`;

  for (let i = 0; i < fgParticles.length; i++) {
    const p = fgParticles[i];
    const distOrigin = Math.hypot(p.baseX - originX, p.baseY - originY);
    if (distOrigin > revealRadius) continue;

    const dx = px - p.x;
    const dy = py - p.y;
    const distMouse = Math.hypot(dx, dy);
    const maxDist = 72;

    if (distMouse > 0 && distMouse < maxDist) {
      const force = (maxDist - distMouse) / maxDist;
      p.x -= (dx / distMouse) * force * 8;
      p.y -= (dy / distMouse) * force * 8;
    } else {
      p.x += (p.baseX - p.x) * 0.14;
      p.y += (p.baseY - p.y) * 0.14;
    }

    const jitter = Math.sin(time + p.phase) * (0.25 + bassEnergy * 1.4);
    const r = Math.min(255, Math.round(p.r * boost));
    const g = Math.min(255, Math.round(p.g * boost));
    const b = Math.min(255, Math.round(p.b * boost));

    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillText(p.char, p.x + jitter, p.y);
  }

  // 4. Hold-to-peek lens (photo mode)
  if (!usingCam && pointer.down && px >= 0 && py >= 0 && px <= canvas.width && py <= canvas.height) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, PEEK_RADIUS, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, PEEK_RADIUS, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // 5. Easter eggs
  updateEasterEggs(rect, now);

  requestAnimationFrame(animate);
}