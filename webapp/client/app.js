(function () {
  'use strict';

  const gameOutput = document.getElementById('game-output');
  const gameInput = document.getElementById('game-input');
  const chatMessages = document.getElementById('chat-messages');
  const chatInput = document.getElementById('chat-input');
  const chatSend = document.getElementById('chat-send');
  const statusLocation = document.getElementById('status-location');
  const statusScore = document.getElementById('status-score');
  const connectionStatus = document.getElementById('connection-status');
  const modeButtons = document.querySelectorAll('.mode-btn');
  const autoControls = document.getElementById('auto-controls');
  const autoPause = document.getElementById('auto-pause');
  const autoResume = document.getElementById('auto-resume');

  let ws = null;
  let currentMode = 'coop';
  let streamingEl = null;  // Current Claude streaming message element
  let reconnectDelay = 1000;

  // --- WebSocket ---

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}`);

    ws.onopen = () => {
      connectionStatus.textContent = 'connected';
      connectionStatus.style.color = '#33ff33';
      reconnectDelay = 1000;
    };

    ws.onclose = () => {
      connectionStatus.textContent = 'disconnected';
      connectionStatus.style.color = '#e94560';
      // Reconnect with backoff
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 10000);
    };

    ws.onerror = () => {
      ws.close();
    };

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      handleMessage(data);
    };
  }

  function send(data) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  // --- Message handlers ---

  function handleMessage(data) {
    switch (data.type) {
      case 'game_output':
        appendGameOutput(data.text, data.source);
        break;

      case 'status_line':
        statusLocation.textContent = data.location;
        statusScore.textContent = `Score: ${data.score}   Moves: ${data.moves}`;
        break;

      case 'ready_for_input':
        gameInput.disabled = (currentMode === 'autonomous');
        if (!gameInput.disabled) {
          gameInput.focus();
        }
        break;

      case 'chat_user':
        addChatMessage(data.text, 'user');
        break;

      case 'chat_token':
        appendStreamToken(data.text);
        break;

      case 'chat_done':
        finalizeStream(data.fullResponse);
        break;

      case 'chat_error':
        addChatMessage(data.error, 'error');
        streamingEl = null;
        break;

      case 'claude_command':
        appendGameOutput(`\n> ${data.command}\n`, 'claude');
        break;

      case 'mode_update':
        setMode(data.mode);
        break;

      case 'auto_status':
        // Update pause/resume visibility
        break;
    }
  }

  // --- Game output ---

  function appendGameOutput(text, source) {
    if (source === 'claude') {
      const span = document.createElement('span');
      span.className = 'claude-cmd';
      span.textContent = text;
      gameOutput.appendChild(span);
    } else {
      gameOutput.appendChild(document.createTextNode(text));
    }
    gameOutput.scrollTop = gameOutput.scrollHeight;
  }

  // --- Chat ---

  function addChatMessage(text, role) {
    const div = document.createElement('div');
    div.className = `chat-msg ${role}`;
    // Highlight [PLAY: ...] commands
    div.innerHTML = formatChatText(text);
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return div;
  }

  function formatChatText(text) {
    // Escape HTML first
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    // Highlight [PLAY: ...] commands
    return escaped.replace(
      /\[PLAY:\s*(.+?)\]/gi,
      '<span class="play-cmd">[PLAY: $1]</span>'
    );
  }

  function appendStreamToken(text) {
    if (!streamingEl) {
      streamingEl = document.createElement('div');
      streamingEl.className = 'chat-msg claude';
      streamingEl.textContent = '';
      chatMessages.appendChild(streamingEl);
    }
    streamingEl.textContent += text;
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function finalizeStream(fullResponse) {
    if (streamingEl) {
      streamingEl.innerHTML = formatChatText(fullResponse);
      streamingEl = null;
    }
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  // --- Mode ---

  function setMode(mode) {
    currentMode = mode;
    modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    autoControls.classList.toggle('visible', mode === 'autonomous');
    gameInput.disabled = (mode === 'autonomous');

    if (mode !== 'autonomous') {
      gameInput.focus();
    }
  }

  // --- Event listeners ---

  gameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const cmd = gameInput.value.trim();
      if (!cmd) return;
      gameInput.value = '';
      send({ type: 'game_command', command: cmd });
    }
  });

  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChat();
    }
  });

  chatSend.addEventListener('click', sendChat);

  function sendChat() {
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    send({ type: 'chat_message', text });
  }

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      send({ type: 'set_mode', mode: btn.dataset.mode });
    });
  });

  autoPause.addEventListener('click', () => {
    send({ type: 'auto_pause' });
  });

  autoResume.addEventListener('click', () => {
    send({ type: 'auto_resume' });
  });

  // --- Init ---

  connect();
  gameInput.focus();
})();
