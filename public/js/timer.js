(() => {
  // --- Constants ---
  const CIRCUMFERENCE = 2 * Math.PI * 120; // ~753.98
  const TICK_THRESHOLD = 10; // play tick in last N seconds

  // --- DOM refs ---
  const $ = (sel) => document.querySelector(sel);
  const timerDigits   = $('#timerDigits');
  const minutesDisp   = $('#minutesDisplay');
  const secondsDisp   = $('#secondsDisplay');
  const progressBar   = $('#progressBar');
  const timerStatus   = $('#timerStatus');
  const timerDisplay  = $('#timerDisplay');
  const hostControls  = $('#hostControls');
  const startBtn      = $('#startBtn');
  const stopBtn       = $('#stopBtn');
  const resetBtn      = $('#resetBtn');
  const timerCode     = $('#timerCode');
  const shareCode     = $('#shareCode');
  const shareLink     = $('#shareLink');
  const viewerCount   = $('#viewerCount');
  const errorOverlay  = $('#errorOverlay');
  const timerContainer = $('#timerContainer');

  // --- State ---
  const state = {
    id: null,
    isHost: false,
    timerState: 'idle', // idle | running | stopped | finished
    duration: 120000,
    localEndTime: null,
    remainingWhenStopped: null,
    clockOffset: 0
  };

  let animFrameId = null;
  let lastTickSecond = -1;
  let audioCtx = null;

  // --- Extract timer ID from URL ---
  const timerId = window.location.pathname.replace(/^\//, '');
  const hostToken = localStorage.getItem(`synchro_host_${timerId}`);
  const isPopup = new URLSearchParams(window.location.search).has('popup');

  if (isPopup) document.body.classList.add('popup-mode');

  // --- Socket connection ---
  const socket = io();

  socket.on('connect', () => {
    socket.emit('join-timer', { timerId, hostToken });
  });

  socket.on('error-msg', ({ message }) => {
    errorOverlay.style.display = 'flex';
    timerContainer.style.display = 'none';
  });

  // --- Initial state from server ---
  socket.on('timer-state', (data) => {
    state.id = data.id;
    state.isHost = data.isHost;
    state.duration = data.duration;
    state.timerState = data.state;
    state.clockOffset = data.serverTime - Date.now();

    updateTimerCode();
    generateQR();
    highlightPreset(data.duration);

    if (data.state === 'running' && data.endTime) {
      state.localEndTime = data.endTime - state.clockOffset;
      startRenderLoop();
    } else if (data.state === 'stopped' && data.remainingWhenStopped) {
      state.remainingWhenStopped = data.remainingWhenStopped;
      renderTime(data.remainingWhenStopped);
      renderProgress(data.remainingWhenStopped / state.duration);
      updateColors(data.remainingWhenStopped / state.duration);
    } else {
      renderTime(state.duration);
      renderProgress(1);
      updateColors(1);
    }

    updateUI();
  });

  // --- Real-time events ---
  socket.on('timer-started', (data) => {
    state.clockOffset = data.serverTime - Date.now();
    state.localEndTime = data.endTime - state.clockOffset;
    state.timerState = 'running';
    state.remainingWhenStopped = null;
    lastTickSecond = -1;
    startRenderLoop();
    updateUI();
  });

  socket.on('timer-stopped', (data) => {
    state.clockOffset = data.serverTime - Date.now();
    state.timerState = 'stopped';
    state.localEndTime = null;
    state.remainingWhenStopped = data.remaining;
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
    renderTime(data.remaining);
    renderProgress(data.remaining / state.duration);
    updateColors(data.remaining / state.duration);
    updateUI();
  });

  socket.on('timer-reset', (data) => {
    state.timerState = 'idle';
    state.localEndTime = null;
    state.remainingWhenStopped = null;
    state.duration = data.duration;
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
    lastTickSecond = -1;
    restoreTimerDigits();
    renderTime(state.duration);
    renderProgress(1);
    updateColors(1);
    timerDisplay.classList.remove('finished');
    updateUI();
  });

  socket.on('duration-updated', (data) => {
    state.duration = data.duration;
    highlightPreset(data.duration);
    if (state.timerState === 'idle') {
      renderTime(data.duration);
    }
  });

  socket.on('viewer-count', (count) => {
    viewerCount.textContent = count;
  });

  // --- Render functions ---

  function renderProgress(fraction) {
    const f = Math.max(0, Math.min(1, fraction));
    progressBar.style.strokeDashoffset = CIRCUMFERENCE * (1 - f);
  }

  function updateColors(fraction) {
    timerDisplay.classList.remove('warning', 'critical');
    if (fraction <= 0.15) {
      timerDisplay.classList.add('critical');
    } else if (fraction <= 0.35) {
      timerDisplay.classList.add('warning');
    }
  }

  function restoreTimerDigits() {
    timerDigits.innerHTML =
      '<span class="minutes" id="minutesDisplay">00</span>' +
      '<span class="colon">:</span>' +
      '<span class="seconds" id="secondsDisplay">00</span>';
  }

  // --- Render loop ---
  function startRenderLoop() {
    if (animFrameId) cancelAnimationFrame(animFrameId);

    function loop() {
      if (state.timerState !== 'running') return;

      const now = Date.now();
      const remaining = Math.max(0, state.localEndTime - now);

      if (remaining <= 0) {
        onTimerFinished();
        return;
      }

      // Tick sound for last N seconds
      const sec = Math.ceil(remaining / 1000);
      if (sec <= TICK_THRESHOLD && sec !== lastTickSecond) {
        lastTickSecond = sec;
        playTick();
      }

      renderTimeFromMs(remaining);
      renderProgress(remaining / state.duration);
      updateColors(remaining / state.duration);

      animFrameId = requestAnimationFrame(loop);
    }

    loop();
  }

  function renderTimeFromMs(ms) {
    const totalSeconds = Math.ceil(ms / 1000);
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;

    const mEl = document.getElementById('minutesDisplay');
    const sEl = document.getElementById('secondsDisplay');
    if (mEl) mEl.textContent = String(m).padStart(2, '0');
    if (sEl) sEl.textContent = String(s).padStart(2, '0');

    document.title = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} - SynchroTimer`;
  }

  // Use renderTimeFromMs everywhere (it re-queries DOM, safe after restore)
  function renderTime(ms) { renderTimeFromMs(ms); }

  // --- Finished (stream delay phase) ---
  function onTimerFinished() {
    state.timerState = 'finished';
    cancelAnimationFrame(animFrameId);
    animFrameId = null;

    renderProgress(0);
    timerDisplay.classList.remove('warning', 'critical');
    timerDisplay.classList.add('finished');

    playAlarm();

    // Show stream delay countdown
    startStreamDelay();
  }

  function startStreamDelay() {
    let delaySeconds = 5;

    timerDigits.innerHTML =
      '<span class="stream-delay-label">STREAM DELAY</span>' +
      '<span class="stream-delay-count">' + delaySeconds + '</span>';
    timerStatus.textContent = 'STREAM DELAY';
    document.title = `STREAM DELAY ${delaySeconds}s - SynchroTimer`;

    updateUI();

    const delayInterval = setInterval(() => {
      delaySeconds--;

      if (delaySeconds <= 0) {
        clearInterval(delayInterval);
        // Show final TIME'S UP
        timerDigits.innerHTML = '<span class="times-up">TIME\'S UP!</span>';
        timerStatus.textContent = 'FINISHED';
        document.title = "TIME'S UP! - SynchroTimer";
        playAlarm();
        return;
      }

      const countEl = document.querySelector('.stream-delay-count');
      if (countEl) countEl.textContent = delaySeconds;
      document.title = `STREAM DELAY ${delaySeconds}s - SynchroTimer`;
      playTick();
    }, 1000);
  }

  // --- Audio ---
  function getAudioCtx() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    return audioCtx;
  }

  function playTick() {
    try {
      const ctx = getAudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.value = 880;
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.start(now);
      osc.stop(now + 0.06);
    } catch (e) { /* ignore */ }
  }

  function playAlarm() {
    try {
      const ctx = getAudioCtx();
      const now = ctx.currentTime;

      // Three rising beeps
      [880, 1047, 1319].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.value = freq;
        const t = now + i * 0.18;
        gain.gain.setValueAtTime(0.25, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        osc.start(t);
        osc.stop(t + 0.16);
      });

      // Final sustained note
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.value = 1568;
      const t = now + 0.6;
      gain.gain.setValueAtTime(0.3, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
      osc.start(t);
      osc.stop(t + 0.7);
    } catch (e) { /* ignore */ }
  }

  // --- UI updates ---
  function updateUI() {
    if (state.isHost) {
      hostControls.style.display = '';

      const s = state.timerState;
      const presets = document.getElementById('durationPresets');
      const customDur = document.querySelector('.custom-duration');

      startBtn.style.display = (s === 'idle' || s === 'stopped') ? '' : 'none';
      stopBtn.style.display  = (s === 'running') ? '' : 'none';
      resetBtn.style.display = (s !== 'idle') ? '' : 'none';

      // Show/hide duration controls based on state
      const canSetDuration = (s === 'idle');
      presets.style.opacity = canSetDuration ? '1' : '0.3';
      presets.style.pointerEvents = canSetDuration ? '' : 'none';
      customDur.style.opacity = canSetDuration ? '1' : '0.3';
      customDur.style.pointerEvents = canSetDuration ? '' : 'none';

      if (s === 'stopped') {
        startBtn.innerHTML =
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg> Resume';
      } else {
        startBtn.innerHTML =
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg> Start';
      }
    } else {
      hostControls.style.display = 'none';
    }

    // Status text
    if (state.timerState !== 'finished') {
      const statusMap = {
        idle:    state.isHost ? 'READY' : 'WAITING FOR HOST',
        running: 'RUNNING',
        stopped: 'PAUSED'
      };
      timerStatus.textContent = statusMap[state.timerState] || '';
    }
  }

  function updateTimerCode() {
    const id = state.id || timerId;
    timerCode.textContent = id;
    shareCode.textContent = id;
    const url = `${window.location.origin}/${id}`;
    shareLink.value = url;
  }

  function highlightPreset(duration) {
    document.querySelectorAll('.preset').forEach(btn => {
      const d = parseInt(btn.dataset.duration) * 1000;
      btn.classList.toggle('active', d === duration);
    });
  }

  // --- QR Code ---
  function generateQR() {
    const id = state.id || timerId;
    const img = document.getElementById('qrCode');
    if (img) {
      img.src = `/api/qr/${id}`;
    }
  }

  // --- Host controls ---
  startBtn.addEventListener('click', () => socket.emit('start-timer'));
  stopBtn.addEventListener('click', () => socket.emit('stop-timer'));
  resetBtn.addEventListener('click', () => socket.emit('reset-timer'));

  // Duration presets
  document.querySelectorAll('.preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const duration = parseInt(btn.dataset.duration) * 1000;
      socket.emit('set-duration', { duration });
    });
  });

  // Custom duration
  $('#setCustomBtn').addEventListener('click', () => {
    const min = parseInt($('#customMin').value) || 0;
    const sec = parseInt($('#customSec').value) || 0;
    const duration = (min * 60 + sec) * 1000;
    if (duration >= 1000) {
      socket.emit('set-duration', { duration });
    }
  });

  // Copy link
  $('#copyLinkBtn').addEventListener('click', () => {
    const btn = $('#copyLinkBtn');
    navigator.clipboard.writeText(shareLink.value).then(() => {
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = 'Copy'; }, 2000);
    });
  });

  // Pop out
  $('#popoutBtn').addEventListener('click', () => {
    const sep = window.location.search ? '&' : '?';
    const url = window.location.href + sep + 'popup=true';
    window.open(url, 'synchro-popup', 'width=420,height=700,resizable=yes');
  });

  // Allow Enter in custom duration fields
  ['#customMin', '#customSec'].forEach(sel => {
    $(sel).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('#setCustomBtn').click();
    });
  });
})();
