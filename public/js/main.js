document.getElementById('createBtn').addEventListener('click', async () => {
  const btn = document.getElementById('createBtn');
  btn.disabled = true;
  btn.textContent = 'Creating...';

  try {
    const res = await fetch('/api/create', { method: 'POST' });
    const data = await res.json();

    localStorage.setItem(`synchro_host_${data.id}`, data.hostToken);
    window.location.href = `/${data.id}`;
  } catch (e) {
    btn.disabled = false;
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> Create Timer';
    alert('Failed to create timer. Please try again.');
  }
});

const joinCode = document.getElementById('joinCode');
const joinBtn = document.getElementById('joinBtn');
const joinError = document.getElementById('joinError');

joinBtn.addEventListener('click', () => attemptJoin());
joinCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') attemptJoin();
});

// Only allow digits
joinCode.addEventListener('input', () => {
  joinCode.value = joinCode.value.replace(/\D/g, '');
});

async function attemptJoin() {
  const code = joinCode.value.trim();
  if (code.length !== 5) {
    showError('Please enter a 5-digit code');
    return;
  }

  joinBtn.disabled = true;
  joinBtn.textContent = 'Joining...';

  try {
    const res = await fetch(`/api/timer/${code}`);
    if (!res.ok) {
      showError('Timer not found. Check the code and try again.');
      return;
    }
    window.location.href = `/${code}`;
  } catch (e) {
    showError('Connection error. Please try again.');
  } finally {
    joinBtn.disabled = false;
    joinBtn.textContent = 'Join';
  }
}

function showError(msg) {
  joinError.textContent = msg;
  joinError.style.display = '';
  setTimeout(() => { joinError.style.display = 'none'; }, 4000);
}
