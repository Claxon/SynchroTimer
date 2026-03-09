const express = require('express');
const { createServer } = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const path = require('path');
const QRCode = require('qrcode');

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

// --- Timer Store ---
const timers = new Map();
const usedCodes = new Set();

function generateCode() {
  let code;
  let attempts = 0;
  do {
    code = String(Math.floor(Math.random() * 100000)).padStart(5, '0');
    attempts++;
    if (attempts > 1000) {
      cleanupTimers(true);
      attempts = 0;
    }
  } while (usedCodes.has(code));
  return code;
}

function cleanupTimers(force = false) {
  const now = Date.now();
  const maxAge = force ? 30 * 60 * 1000 : 2 * 60 * 60 * 1000;
  for (const [code, timer] of timers) {
    if (now - timer.createdAt > maxAge && timer.clients.size === 0) {
      timers.delete(code);
      usedCodes.delete(code);
    }
  }
}

setInterval(() => cleanupTimers(), 10 * 60 * 1000);

// --- Express ---
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

app.post('/api/create', (req, res) => {
  const code = generateCode();
  const hostToken = crypto.randomBytes(16).toString('hex');

  timers.set(code, {
    id: code,
    hostToken,
    duration: 120000,
    endTime: null,
    state: 'idle',
    remainingWhenStopped: null,
    createdAt: Date.now(),
    clients: new Set()
  });
  usedCodes.add(code);

  res.json({ id: code, hostToken });
});

app.get('/api/timer/:id', (req, res) => {
  const timer = timers.get(req.params.id);
  if (!timer) return res.status(404).json({ error: 'Timer not found' });
  res.json({
    id: timer.id,
    duration: timer.duration,
    state: timer.state,
    endTime: timer.endTime,
    remainingWhenStopped: timer.remainingWhenStopped
  });
});

// QR code endpoint - returns SVG
app.get('/api/qr/:id', async (req, res) => {
  const code = req.params.id;
  const baseUrl = req.query.base || `${req.protocol}://${req.get('host')}`;
  const url = `${baseUrl}/${code}`;
  try {
    const svg = await QRCode.toString(url, {
      type: 'svg',
      color: { dark: '#00e5ff', light: '#0d0d24' },
      margin: 1,
      width: 140
    });
    res.type('image/svg+xml').send(svg);
  } catch (e) {
    res.status(500).json({ error: 'QR generation failed' });
  }
});

// Serve timer page for 5-digit codes
app.get('/:code([0-9]{5})', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'timer.html'));
});

// --- Socket.IO ---
io.on('connection', (socket) => {
  let currentTimer = null;
  let isHost = false;

  socket.on('join-timer', ({ timerId, hostToken }) => {
    const timer = timers.get(timerId);
    if (!timer) {
      socket.emit('error-msg', { message: 'Timer not found' });
      return;
    }

    currentTimer = timer;
    isHost = !!(hostToken && timer.hostToken === hostToken);

    socket.join(timerId);
    timer.clients.add(socket.id);

    socket.emit('timer-state', {
      id: timer.id,
      duration: timer.duration,
      state: timer.state,
      endTime: timer.endTime,
      remainingWhenStopped: timer.remainingWhenStopped,
      isHost,
      serverTime: Date.now()
    });

    io.to(timerId).emit('viewer-count', timer.clients.size);
  });

  socket.on('set-duration', ({ duration }) => {
    if (!currentTimer || !isHost) return;
    if (currentTimer.state !== 'idle') return;

    currentTimer.duration = Math.max(1000, Math.min(duration, 24 * 60 * 60 * 1000));

    io.to(currentTimer.id).emit('duration-updated', {
      duration: currentTimer.duration
    });
  });

  socket.on('start-timer', () => {
    if (!currentTimer || !isHost) return;

    const timer = currentTimer;

    if (timer.state === 'stopped' && timer.remainingWhenStopped) {
      timer.endTime = Date.now() + timer.remainingWhenStopped;
      timer.remainingWhenStopped = null;
    } else if (timer.state === 'idle') {
      timer.endTime = Date.now() + timer.duration;
    } else {
      return;
    }

    timer.state = 'running';

    io.to(timer.id).emit('timer-started', {
      endTime: timer.endTime,
      serverTime: Date.now()
    });
  });

  socket.on('stop-timer', () => {
    if (!currentTimer || !isHost) return;
    if (currentTimer.state !== 'running') return;

    currentTimer.remainingWhenStopped = Math.max(0, currentTimer.endTime - Date.now());
    currentTimer.endTime = null;
    currentTimer.state = 'stopped';

    io.to(currentTimer.id).emit('timer-stopped', {
      remaining: currentTimer.remainingWhenStopped,
      serverTime: Date.now()
    });
  });

  socket.on('reset-timer', () => {
    if (!currentTimer || !isHost) return;

    currentTimer.endTime = null;
    currentTimer.remainingWhenStopped = null;
    currentTimer.state = 'idle';

    io.to(currentTimer.id).emit('timer-reset', {
      duration: currentTimer.duration
    });
  });

  socket.on('disconnect', () => {
    if (currentTimer) {
      currentTimer.clients.delete(socket.id);
      io.to(currentTimer.id).emit('viewer-count', currentTimer.clients.size);
    }
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`SynchroTimer running on http://localhost:${PORT}`);
});
