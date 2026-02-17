require('dotenv').config();

const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const GameEngine = require('./game-engine');
const ClaudeService = require('./claude-service');

const PORT = process.env.PORT || 3000;
const STORY_PATH = path.resolve(__dirname, '../../COMPILED/zork1.z3');

const app = express();
app.use(express.static(path.join(__dirname, '../client')));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Shared game engine (single game session)
const gameEngine = new GameEngine(STORY_PATH);
const claude = new ClaudeService();

let currentMode = 'coop'; // advisory | coop | autonomous
let autoPlaying = false;
let autoTimer = null;
const AUTO_DELAY = 1500;

function broadcast(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      client.send(msg);
    }
  });
}

// Game engine callbacks
gameEngine.onOutput = (text) => {
  broadcast({ type: 'game_output', text });
};

gameEngine.onStatusLine = (text, v18, v17) => {
  broadcast({
    type: 'status_line',
    location: text.trim(),
    score: v18,
    moves: v17,
  });
};

gameEngine.onReadyForInput = () => {
  broadcast({ type: 'ready_for_input' });

  // In autonomous mode, trigger Claude after a delay
  if (currentMode === 'autonomous' && autoPlaying) {
    scheduleAutoPlay();
  }
};

function scheduleAutoPlay() {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(async () => {
    if (currentMode !== 'autonomous' || !autoPlaying) return;
    const transcript = gameEngine.getTranscriptText(30);
    const lastOutput = getLastGameOutput();
    const prompt = claude.buildAutonomousPrompt(lastOutput);
    await streamClaude(prompt, transcript);
  }, AUTO_DELAY);
}

function getLastGameOutput() {
  const entries = gameEngine.getTranscript(10);
  // Find the last output entry
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].type === 'output') return entries[i].text;
  }
  return '';
}

async function streamClaude(userMessage, transcript) {
  try {
    for await (const event of claude.streamResponse(userMessage, transcript, currentMode)) {
      if (event.type === 'token') {
        broadcast({ type: 'chat_token', text: event.text });
      } else if (event.type === 'done') {
        broadcast({ type: 'chat_done', fullResponse: event.fullResponse });

        // Execute play commands if mode allows
        if (currentMode !== 'advisory' && event.commands.length > 0) {
          for (const cmd of event.commands) {
            broadcast({ type: 'claude_command', command: cmd });
            gameEngine.sendCommand(cmd, 'claude');
          }
        }
      }
    }
  } catch (err) {
    console.error('Claude API error:', err.message);
    broadcast({
      type: 'chat_error',
      error: err.message || 'Claude API error',
    });
  }
}

wss.on('connection', (ws) => {
  console.log('Client connected');

  // Send current mode
  ws.send(JSON.stringify({ type: 'mode_update', mode: currentMode }));

  // Send existing transcript
  const transcript = gameEngine.getTranscript(100);
  for (const entry of transcript) {
    if (entry.type === 'output') {
      ws.send(JSON.stringify({ type: 'game_output', text: entry.text }));
    } else if (entry.type === 'input') {
      ws.send(JSON.stringify({
        type: 'game_output',
        text: `\n> ${entry.text}\n`,
        source: entry.source,
      }));
    }
  }

  // If the engine is waiting for input, let the new client know
  if (gameEngine.waitingForInput) {
    ws.send(JSON.stringify({ type: 'ready_for_input' }));
  }

  ws.on('message', async (raw) => {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    switch (data.type) {
      case 'game_command': {
        if (currentMode === 'autonomous' && autoPlaying) {
          // In auto mode, ignore game commands but allow chat
          ws.send(JSON.stringify({
            type: 'chat_error',
            error: 'Game input disabled during autonomous play. Use chat or pause first.',
          }));
          return;
        }
        gameEngine.sendCommand(data.command, 'user');
        break;
      }

      case 'chat_message': {
        const transcript = gameEngine.getTranscriptText(50);
        broadcast({ type: 'chat_user', text: data.text });
        await streamClaude(data.text, transcript);
        break;
      }

      case 'set_mode': {
        const oldMode = currentMode;
        currentMode = data.mode;
        broadcast({ type: 'mode_update', mode: currentMode });

        if (oldMode === 'autonomous') {
          autoPlaying = false;
          if (autoTimer) clearTimeout(autoTimer);
        }

        if (currentMode === 'autonomous') {
          autoPlaying = true;
          // Kick off autonomous play
          scheduleAutoPlay();
        }
        break;
      }

      case 'auto_pause': {
        autoPlaying = false;
        if (autoTimer) clearTimeout(autoTimer);
        broadcast({ type: 'auto_status', playing: false });
        break;
      }

      case 'auto_resume': {
        if (currentMode === 'autonomous') {
          autoPlaying = true;
          broadcast({ type: 'auto_status', playing: true });
          scheduleAutoPlay();
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected');
  });
});

// Start the game engine
gameEngine.start();

server.listen(PORT, () => {
  console.log(`Zork I + Claude running at http://localhost:${PORT}`);
});
