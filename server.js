const express = require('express');
const YTDlpWrap = require('yt-dlp-wrap').default;
const ffmpegStatic = require('ffmpeg-static');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');

const app = express();
const PORT = process.env.PORT || 3000;
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

const ffmpegDir = path.dirname(ffmpegStatic);
let ytDlp = null;
let ready = false;

async function init() {
  let binaryPath;

  if (process.platform === 'win32') {
    // Windows: descarga local
    binaryPath = path.join(__dirname, 'yt-dlp.exe');
    if (!fs.existsSync(binaryPath)) {
      console.log('Descargando yt-dlp para Windows...');
      await YTDlpWrap.downloadFromGithub(binaryPath);
    }
  } else {
    // Linux/Mac: busca yt-dlp instalado por pip primero
    try {
      binaryPath = execSync('which yt-dlp', { encoding: 'utf8' }).trim();
      console.log('yt-dlp del sistema encontrado en:', binaryPath);
    } catch {
      // Fallback: descarga a /tmp
      binaryPath = '/tmp/yt-dlp';
      if (!fs.existsSync(binaryPath)) {
        console.log('Descargando yt-dlp a /tmp...');
        await YTDlpWrap.downloadFromGithub(binaryPath);
        fs.chmodSync(binaryPath, 0o755);
      }
    }
  }

  ytDlp = new YTDlpWrap(binaryPath);
  ready = true;
  console.log('✅ yt-dlp listo:', binaryPath);
}

function sanitize(name) {
  return (name || 'video').replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim().substring(0, 100) || 'video';
}

// Limpia archivos temporales viejos cada 10 min
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  fs.readdir(os.tmpdir(), (err, files) => {
    if (err) return;
    files.filter(f => f.startsWith('ytdl-')).forEach(f => {
      const fp = path.join(os.tmpdir(), f);
      fs.stat(fp, (e, s) => { if (!e && s.mtimeMs < cutoff) fs.unlink(fp, () => {}); });
    });
  });
}, 10 * 60 * 1000);

app.get('/api/ready', (req, res) => res.json({ ready }));

// Flags para evitar bloqueo de YouTube en servidores cloud
const YT_BYPASS = [
  '--extractor-args', 'youtube:player_client=android,web',
  '--user-agent', 'Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36',
  '--no-warnings',
];

app.get('/api/info', async (req, res) => {
  if (!ready) return res.status(503).json({ error: 'Servidor iniciando, espera un momento...' });
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'URL requerida' });
  try {
    const raw = await ytDlp.execPromise([url, '--dump-json', '--no-playlist', ...YT_BYPASS]);
    const data = JSON.parse(raw);
    const resolutions = [...new Set(
      (data.formats || [])
        .filter(f => f.height && f.vcodec && f.vcodec !== 'none')
        .map(f => f.height)
        .filter(h => h >= 144)
    )].sort((a, b) => b - a);

    res.json({
      title: data.title,
      thumbnail: data.thumbnail,
      duration: data.duration,
      author: data.uploader || data.channel || '',
      views: data.view_count || 0,
      resolutions: resolutions.length ? resolutions : [1080, 720, 480, 360],
    });
  } catch (err) {
    console.error('Info error:', err.message);
    const msg = err.message?.includes('Sign in') || err.message?.includes('bot')
      ? 'YouTube está bloqueando la solicitud. Intenta de nuevo en unos segundos.'
      : 'No se pudo obtener el video. Verifica el link.';
    res.status(400).json({ error: msg });
  }
});

// Descarga: procesa con yt-dlp y devuelve el fileId listo para servir
app.get('/api/download', async (req, res) => {
  if (!ready) return res.status(503).json({ error: 'Servidor iniciando...' });
  const { url, format, quality, title } = req.query;
  if (!url || !format) return res.status(400).json({ error: 'Parámetros faltantes' });
  if (!['mp3', 'mp4'].includes(format)) return res.status(400).json({ error: 'Formato inválido' });

  const ext = format === 'mp3' ? 'mp3' : 'mp4';
  const fileId = `ytdl-${Date.now()}.${ext}`;
  const tmpFile = path.join(os.tmpdir(), fileId);
  const filename = sanitize(title || 'video') + '.' + ext;

  const speedFlags = [
    '--concurrent-fragments', '5',
    '--retries', '3',
    '--fragment-retries', '3',
    '--no-playlist',
    ...YT_BYPASS,
  ];

  let args;
  if (format === 'mp3') {
    const q = quality || '192K';
    args = [url,
      '-f', 'bestaudio[ext=m4a]/bestaudio',  // solo audio, sin video
      '-x', '--audio-format', 'mp3', '--audio-quality', q,
      '--ffmpeg-location', ffmpegDir, '-o', tmpFile,
      ...speedFlags,
    ];
  } else {
    const h = quality || 'best';
    // Siempre streams separados para garantizar la calidad solicitada
    const fmt = h === 'best'
      ? 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best'
      : `bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio`;
    args = [url,
      '-f', fmt,
      '--ffmpeg-location', ffmpegDir,
      '--merge-output-format', 'mp4',
      '-o', tmpFile,
      ...speedFlags,
    ];
  }

  try {
    await ytDlp.execPromise(args);
    res.json({ fileId, filename });
  } catch (err) {
    console.error('Download error:', err.message);
    fs.unlink(tmpFile, () => {});
    res.status(500).json({ error: 'Error al procesar el video. Intenta de nuevo.' });
  }
});

// Sirve el archivo descargado
app.get('/api/serve/:fileId', (req, res) => {
  const { fileId } = req.params;
  if (!/^ytdl-\d+\.(mp3|mp4)$/.test(fileId)) return res.status(400).end();
  const tmpFile = path.join(os.tmpdir(), fileId);
  const filename = req.query.filename || fileId;
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  const stream = fs.createReadStream(tmpFile);
  stream.pipe(res);
  stream.on('close', () => fs.unlink(tmpFile, () => {}));
  stream.on('error', () => { if (!res.headersSent) res.status(404).end(); });
});

init().then(() => {
  app.listen(PORT, () => console.log(`\n✅ Servidor listo en http://localhost:${PORT}\n`));
}).catch(err => { console.error('Fatal:', err.message); process.exit(1); });
