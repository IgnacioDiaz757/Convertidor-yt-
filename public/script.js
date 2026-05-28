const urlInput = document.getElementById('urlInput');
const searchBtn = document.getElementById('searchBtn');
const searchBtnText = document.getElementById('searchBtnText');
const searchSpinner = document.getElementById('searchSpinner');
const errorMsg = document.getElementById('errorMsg');
const videoCard = document.getElementById('videoCard');

let currentUrl = '';
let currentTitle = '';
let currentDuration = 60;
let currentTab = 'mp3';
let animReq = null;
let animTimers = [];
let downloading = false;

checkReady();
urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') fetchInfo(); });

document.querySelectorAll('#pane-mp3 .quality-option').forEach(opt => {
  opt.addEventListener('click', () => {
    document.querySelectorAll('#pane-mp3 .quality-option').forEach(o => o.classList.remove('selected'));
    opt.classList.add('selected');
  });
});

async function checkReady() {
  try {
    const res = await fetch('/api/ready');
    const { ready } = await res.json();
    if (!ready) {
      showError('Servidor iniciando (descargando yt-dlp)... espera unos segundos y recarga.');
      setTimeout(checkReady, 4000);
    } else {
      hideError();
    }
  } catch {}
}

function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.classList.remove('hidden');
  videoCard.classList.add('hidden');
}
function hideError() { errorMsg.classList.add('hidden'); }

function fmtTime(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`
    : `${m}:${String(sec).padStart(2,'0')}`;
}
function fmtViews(n) {
  if (n >= 1e6) return (n/1e6).toFixed(1)+'M vistas';
  if (n >= 1e3) return Math.round(n/1e3)+'K vistas';
  return n+' vistas';
}

async function fetchInfo() {
  const url = urlInput.value.trim();
  if (!url) return showError('Pega un link de YouTube primero.');
  hideError();
  videoCard.classList.add('hidden');
  document.getElementById('howItWorks')?.classList.remove('hidden');
  document.getElementById('statsBar')?.classList.remove('hidden');
  searchBtn.disabled = true;
  searchBtnText.textContent = 'Buscando...';
  searchSpinner.classList.remove('hidden');

  try {
    const res = await fetch(`/api/info?url=${encodeURIComponent(url)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    currentUrl = url;
    currentTitle = data.title;
    currentDuration = data.duration || 60;

    document.getElementById('thumbnail').src = data.thumbnail;
    document.getElementById('videoTitle').textContent = data.title;
    document.getElementById('videoAuthor').textContent = '🎵 ' + data.author;
    document.getElementById('videoDuration').textContent = '⏱ ' + fmtTime(data.duration);
    document.getElementById('videoViews').textContent = '👁 ' + fmtViews(data.views);

    buildMp4Qualities(data.resolutions || [1080, 720, 480, 360]);
    switchTab('mp3');
    videoCard.classList.remove('hidden');
    document.getElementById('howItWorks')?.classList.add('hidden');
    document.getElementById('statsBar')?.classList.add('hidden');
  } catch (err) {
    showError(err.message || 'No se pudo obtener el video. Verifica el link.');
  } finally {
    searchBtn.disabled = false;
    searchBtnText.textContent = 'Buscar';
    searchSpinner.classList.add('hidden');
  }
}

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('pane-mp3').classList.toggle('hidden', tab !== 'mp3');
  document.getElementById('pane-mp4').classList.toggle('hidden', tab !== 'mp4');
}

const MP4_LABELS = {
  2160: '4K Ultra HD', 1440: '2K QHD', 1080: 'Full HD',
  720: 'HD 720p', 480: 'SD 480p', 360: '360p', 240: '240p', 144: '144p'
};

function buildMp4Qualities(resolutions) {
  const grid = document.getElementById('mp4Grid');
  const opts = [
    { value: 'best', main: 'Mejor disponible', sub: 'Automático', badge: true },
    ...resolutions.slice(0, 5).map(h => ({ value: String(h), main: MP4_LABELS[h] || `${h}p`, sub: `${h}p` }))
  ];
  grid.innerHTML = opts.map((o, i) => `
    <label class="quality-option ${i === 0 ? 'selected' : ''}">
      <input type="radio" name="mp4q" value="${o.value}" ${i === 0 ? 'checked' : ''}>
      <div class="quality-card">
        <span class="q-main">${o.main}</span>
        <span class="q-sub">${o.sub}</span>
        ${o.badge ? '<span class="q-badge">Mejor</span>' : ''}
      </div>
    </label>`).join('');

  grid.querySelectorAll('.quality-option').forEach(opt => {
    opt.addEventListener('click', () => {
      grid.querySelectorAll('.quality-option').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
    });
  });
}

async function startDownload() {
  if (!currentUrl || downloading) return;
  downloading = true;

  const quality = currentTab === 'mp3'
    ? (document.querySelector('input[name="mp3q"]:checked')?.value || '192K')
    : (document.querySelector('input[name="mp4q"]:checked')?.value || 'best');

  const label = currentTab === 'mp3'
    ? quality.replace('K', ' kbps')
    : (quality === 'best' ? 'Mejor calidad' : quality + 'p');

  showOverlay(`${currentTab.toUpperCase()} · ${label}`);
  startFakeProgress();

  try {
    const params = new URLSearchParams({
      url: currentUrl,
      format: currentTab,
      quality,
      title: currentTitle,
    });

    const res = await fetch(`/api/download?${params}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error al descargar');

    stopFakeProgress();
    setProgress(100);
    setStatus('¡Listo! Guardando archivo...');

    // Disparar descarga del navegador
    const a = document.createElement('a');
    a.href = `/api/serve/${data.fileId}?filename=${encodeURIComponent(data.filename)}`;
    a.download = data.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    setTimeout(showSuccess, 700);
  } catch (err) {
    stopFakeProgress();
    hideOverlay();
    showError(err.message || 'Error al descargar. Intenta de nuevo.');
  } finally {
    downloading = false;
  }
}

// ── Animación de progreso falsa pero fluida ──────────────────────────────
function startFakeProgress() {
  stopFakeProgress();
  let current = 3;
  setProgress(current);
  setStatus('Conectando con YouTube...');
  clearSpeedEta();

  // Estimamos el tiempo total: ~3s por cada minuto de video, mínimo 8s
  const estMs = Math.max(currentDuration * 3000, 8000);

  // El progreso avanza de 3% → 82% durante "estMs" usando ease-out
  const startTime = performance.now();

  const STAGES = [
    { at: 8,  msg: 'Conectando con YouTube...' },
    { at: 18, msg: 'Descargando audio...' },
    { at: 35, msg: 'Descargando video...' },
    { at: 58, msg: 'Descargando...' },
    { at: 72, msg: 'Procesando con ffmpeg...' },
    { at: 82, msg: 'Casi listo...' },
  ];
  let stageIdx = 0;

  function tick(now) {
    const elapsed = now - startTime;
    const t = Math.min(elapsed / estMs, 1);
    // ease-out cuadrática → arranca rápido, frena cerca del límite
    const eased = 1 - Math.pow(1 - t, 2.2);
    current = 3 + eased * 79; // 3% → 82%
    setProgress(current);

    // Actualizar mensaje según etapa
    while (stageIdx < STAGES.length && current >= STAGES[stageIdx].at) {
      setStatus(STAGES[stageIdx].msg);
      stageIdx++;
    }

    if (t < 1) animReq = requestAnimationFrame(tick);
  }

  animReq = requestAnimationFrame(tick);
}

function stopFakeProgress() {
  if (animReq) { cancelAnimationFrame(animReq); animReq = null; }
  animTimers.forEach(clearTimeout);
  animTimers = [];
}

// ── Overlay ──────────────────────────────────────────────────────────────
function setStatus(msg) { document.getElementById('overlayStatus').textContent = msg; }
function clearSpeedEta() {
  document.getElementById('progressSpeed').textContent = '';
  document.getElementById('progressEta').textContent = '';
}

function setProgress(pct) {
  const v = Math.min(Math.max(pct, 3), 100);
  document.getElementById('progressFill').style.width = `${v}%`;
  document.getElementById('progressPercent').textContent = `${Math.round(pct)}%`;
}

function showOverlay(title) {
  document.getElementById('overlayTitle').textContent = title;
  document.getElementById('overlayStatus').textContent = 'Iniciando...';
  document.getElementById('successState').classList.add('hidden');
  document.getElementById('cancelBtn').classList.remove('hidden');
  document.getElementById('overlayNote').classList.remove('hidden');
  document.querySelectorAll('.waveform span').forEach(s => {
    s.style.animationPlayState = 'running';
    s.style.transform = '';
  });
  setProgress(3);
  clearSpeedEta();

  const ov = document.getElementById('downloadOverlay');
  ov.classList.remove('hidden');
  requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('visible')));
}

function hideOverlay() {
  const ov = document.getElementById('downloadOverlay');
  ov.classList.remove('visible');
  setTimeout(() => ov.classList.add('hidden'), 380);
}

function showSuccess() {
  document.querySelectorAll('.waveform span').forEach(s => {
    s.style.animationPlayState = 'paused';
    s.style.transform = 'scaleY(0.25)';
  });
  document.getElementById('cancelBtn').classList.add('hidden');
  document.getElementById('overlayNote').classList.add('hidden');
  document.getElementById('successState').classList.remove('hidden');
  setTimeout(hideOverlay, 3500);
}

function cancelDownload() {
  if (downloading) return; // no cancelar durante descarga activa
  hideOverlay();
}
