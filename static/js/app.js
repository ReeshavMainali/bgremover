/* BgDrop — frontend logic */

const dropzone     = document.getElementById('dropzone');
const fileInput    = document.getElementById('fileInput');
const queueSection = document.getElementById('queueSection');
const queueCount   = document.getElementById('queueCount');
const fileList     = document.getElementById('fileList');
const processBtn   = document.getElementById('processBtn');
const clearBtn     = document.getElementById('clearBtn');
const overallProg  = document.getElementById('overallProgress');
const progressFill = document.getElementById('progressFill');
const progressFrac = document.getElementById('progressFrac');
const resultsSection = document.getElementById('resultsSection');
const resultsGrid  = document.getElementById('resultsGrid');
const downloadAllBtn = document.getElementById('downloadAllBtn');

let queue = [];          // { id, file, thumb }
let currentJobId = null;
let pollInterval = null;
let processing = false;

/* ── Drag & drop ─────────────────────────────────────────────── */
['dragenter', 'dragover'].forEach(e =>
  dropzone.addEventListener(e, ev => { ev.preventDefault(); dropzone.classList.add('over'); }));
['dragleave', 'drop'].forEach(e =>
  dropzone.addEventListener(e, () => dropzone.classList.remove('over')));

dropzone.addEventListener('drop', ev => {
  ev.preventDefault();
  const files = [...ev.dataTransfer.files].filter(f => f.type.startsWith('image/'));
  addToQueue(files);
});

dropzone.addEventListener('click', e => {
  if (e.target !== fileInput) fileInput.click();
});
fileInput.addEventListener('change', () => {
  addToQueue([...fileInput.files]);
  fileInput.value = '';
});

/* ── Queue management ────────────────────────────────────────── */
function addToQueue(files) {
  files.forEach(file => {
    const id = crypto.randomUUID();
    const thumb = URL.createObjectURL(file);
    queue.push({ id, file, thumb });
    renderFileItem({ id, file, thumb });
  });
  if (queue.length) {
    queueSection.style.display = 'block';
    queueCount.textContent = queue.length;
  }
}

function renderFileItem({ id, file, thumb }) {
  const li = document.createElement('li');
  li.className = 'file-item';
  li.dataset.id = id;
  li.innerHTML = `
    <img class="file-thumb" src="${thumb}" alt="" />
    <div class="file-info">
      <div class="file-name">${escHtml(file.name)}</div>
      <div class="file-size">${formatSize(file.size)}</div>
    </div>
    <span class="file-status status-waiting">waiting</span>
    <button class="file-remove-btn" title="Remove" onclick="removeItem('${id}')">✕</button>
  `;
  fileList.appendChild(li);
}

function removeItem(id) {
  if (processing) return;
  queue = queue.filter(q => q.id !== id);
  const el = fileList.querySelector(`[data-id="${id}"]`);
  if (el) el.remove();
  queueCount.textContent = queue.length;
  if (!queue.length) queueSection.style.display = 'none';
}

clearBtn.addEventListener('click', () => {
  if (processing) return;
  queue = [];
  fileList.innerHTML = '';
  queueCount.textContent = 0;
  queueSection.style.display = 'none';
  resetResults();
});

/* ── Processing ──────────────────────────────────────────────── */
processBtn.addEventListener('click', startProcessing);

async function startProcessing() {
  if (!queue.length || processing) return;
  processing = true;
  processBtn.disabled = true;
  clearBtn.disabled = true;
  resetResults();

  // Mark all items as processing — shows the swing bar immediately
  queue.forEach(q => setItemStatus(q.id, 'processing', 'processing…'));

  // Build FormData
  const fd = new FormData();
  queue.forEach(q => fd.append('files', q.file));

  // Show overall progress bar
  overallProg.style.display = 'block';
  updateOverall(0, queue.length);

  let res;
  try {
    res = await fetch('/api/upload', { method: 'POST', body: fd });
    if (!res.ok) throw new Error('Upload failed');
  } catch (err) {
    showUploadError(err);
    return;
  }

  const { job_id } = await res.json();
  currentJobId = job_id;
  pollProgress(job_id);
}

function pollProgress(jobId) {
  let prevDone = 0;
  pollInterval = setInterval(async () => {
    let data;
    try {
      const r = await fetch(`/api/status/${jobId}`);
      data = await r.json();
    } catch { return; }

    const { total, done, failed, complete, results, errors } = data;
    const processed = done + failed;

    // Mark completed items by filename (order-safe, idempotent)
    results.forEach(r => {
      const q = queue.find(x => x.file.name === r.original);
      if (q && !q._done) {
        q._done = true;
        setItemStatus(q.id, 'done', '✓ done');
        setItemBar(q.id, 100);
      }
    });
    // Mark failures by filename
    errors.forEach(e => {
      const q = queue.find(x => x.file.name === e.original);
      if (q && !q._done) {
        q._done = true;
        setItemStatus(q.id, 'error', '✗ failed');
        setItemBar(q.id, 0);
      }
    });
    prevDone = done;

    updateOverall(processed, total);

    if (complete) {
      clearInterval(pollInterval);
      processing = false;
      processBtn.disabled = false;
      clearBtn.disabled = false;
      renderResults(results, jobId);
    }
  }, 600);
}

function updateOverall(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  progressFill.style.width = pct + '%';
  progressFrac.textContent = `${done} / ${total}`;
}

function setItemStatus(id, state, label) {
  const li = fileList.querySelector(`[data-id="${id}"]`);
  if (!li) return;
  const span = li.querySelector('.file-status');
  span.className = `file-status status-${state}`;
  span.textContent = label;
}

function setItemBar(id, pct) {
  // no-op: per-file bars removed
}

/* ── Results ─────────────────────────────────────────────────── */
function renderResults(results, jobId) {
  if (!results.length) return;
  resultsSection.style.display = 'block';

  results.forEach(r => {
    const card = document.createElement('div');
    card.className = 'result-card';
    const previewUrl = `/api/download/${r.output}`;
    card.innerHTML = `
      <div class="result-preview-wrap">
        <img class="result-preview" src="${previewUrl}" alt="${escHtml(r.original)}" loading="lazy" />
      </div>
      <div class="result-info">
        <div class="result-name" title="${escHtml(r.original)}">${escHtml(r.original)}</div>
        <button class="btn-dl" onclick="downloadFile('${escHtml(r.output)}')">↓ Download PNG</button>
      </div>
    `;
    resultsGrid.appendChild(card);
  });

  downloadAllBtn.onclick = () => {
    window.location.href = `/api/download-zip/${jobId}`;
  };
}

function downloadFile(filename) {
  window.location.href = `/api/download/${filename}`;
}

function resetResults() {
  resultsSection.style.display = 'none';
  resultsGrid.innerHTML = '';
  overallProg.style.display = 'none';
}

function showUploadError(err) {
  processing = false;
  processBtn.disabled = false;
  clearBtn.disabled = false;
  alert('Upload error: ' + err.message);
}

/* ── Helpers ──────────────────────────────────────────────────── */
function escHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}