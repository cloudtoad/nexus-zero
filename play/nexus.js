const fs = require('fs');
const path = require('path');
const JSZM = require('jszm');
const { reskin, unreskin } = require('./reskin');

const STORY = path.resolve(__dirname, '../COMPILED/story.z3');
const SAVE_DIR = path.resolve(__dirname, 'saves');
const STATE_FILE = path.resolve(__dirname, 'game-state.json');
const LOG_FILE = path.resolve(__dirname, 'game-log.ansi');

if (!fs.existsSync(SAVE_DIR)) fs.mkdirSync(SAVE_DIR);

// Command comes from argv: node nexus.js "open terminal"
// With no args, starts/restarts the game.
const command = process.argv[2] || null;

// Load persisted command queue (previous inputs + outputs)
let state = { inputs: [], saveData: null };
if (fs.existsSync(STATE_FILE)) {
  state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
}

if (command === '--reset') {
  if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE);
  if (fs.existsSync(LOG_FILE)) fs.unlinkSync(LOG_FILE);
  console.log('Game reset. Start fresh with: node nexus.js');
  process.exit(0);
}

if (command === '--history') {
  console.log(JSON.stringify(state.inputs, null, 2));
  process.exit(0);
}

// If a new command is given, add it to the input list
if (command) {
  state.inputs.push(command);
}

// Replay all inputs to reconstruct game state, capture only the NEW output
const story = new Uint8Array(fs.readFileSync(STORY));
const game = new JSZM(story);

let allOutput = '';
let inputIndex = 0;
let inputResolve = null;
let lastStatusLine = '';
let lastScore = 0;
let lastMoves = 0;

game.print = function* (text) {
  allOutput += text;
};

game.read = function* () {
  if (inputIndex < state.inputs.length) {
    const cmd = state.inputs[inputIndex++];
    // Store the original (sci-fi) command for display, but send unreskinned to engine
    allOutput += `\n> ${cmd}\n`;
    return unreskin(cmd);
  }
  // No more commands -- we're done, print remaining output and exit
  yield new Promise(() => {
    // Print only new output (from the last command or initial)
    printNewOutput();
    saveState();
    process.exit(0);
  });
};

game.save = function* (buf) {
  const saveName = `save_${Date.now()}.dat`;
  const savePath = path.join(SAVE_DIR, saveName);
  fs.writeFileSync(savePath, Buffer.from(buf.buffer));
  state.saveData = saveName;
  allOutput += `[Game saved to ${saveName}]\n`;
  return true;
};

game.restore = function* () {
  if (state.saveData) {
    const savePath = path.join(SAVE_DIR, state.saveData);
    if (fs.existsSync(savePath)) {
      allOutput += `[Game restored from ${state.saveData}]\n`;
      return new Uint8Array(fs.readFileSync(savePath));
    }
  }
  allOutput += '[No save file found]\n';
  return null;
};

game.updateStatusLine = function* (text, v18, v17) {
  lastStatusLine = text.trim();
  lastScore = v18;
  lastMoves = v17;
};

function printNewOutput() {
  // For replay: find the output after the last replayed command
  // We want to show the output from the most recent command (or initial state)
  let output = allOutput;

  // Find the last "> command\n" to show only what came after it
  if (state.inputs.length > 0) {
    const lastCmd = state.inputs[state.inputs.length - 1];
    const marker = `\n> ${lastCmd}\n`;
    const idx = output.lastIndexOf(marker);
    if (idx !== -1) {
      output = output.substring(idx);
    }
  }

  // Apply reskin to game output (but not the "> command" echo lines)
  // Split on command echo lines, reskin only the game output parts
  const parts = output.split(/(\n> .+\n)/);
  output = parts.map((part, i) => {
    // Odd indices are the "> command" echo lines — leave them as-is
    if (part.match(/^\n> .+\n$/)) return part;
    return reskin(part);
  }).join('');

  // Print status line
  if (lastStatusLine) {
    console.log(`[${reskin(lastStatusLine)} | Score: ${lastScore} | Moves: ${lastMoves}]`);
  }
  console.log(output.trim());

  // Append to ANSI log: white for game text, light blue for player commands
  const BLUE = '\x1b[94m';
  const WHITE = '\x1b[97m';
  const RESET = '\x1b[0m';
  const GRAY = '\x1b[90m';
  let logEntry = '';
  if (lastStatusLine) {
    logEntry += `${GRAY}[${reskin(lastStatusLine)} | Score: ${lastScore} | Moves: ${lastMoves}]${RESET}\n`;
  }
  const logParts = output.split(/(\n> .+\n)/);
  for (const part of logParts) {
    if (part.match(/^\n> .+\n$/)) {
      logEntry += `${BLUE}${part}${RESET}`;
    } else {
      logEntry += `${WHITE}${part}${RESET}`;
    }
  }
  logEntry += '\n';
  fs.appendFileSync(LOG_FILE, logEntry);
}

function saveState() {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

// Drive the generator
function drive(gen) {
  function step(val) {
    try {
      const result = gen.next(val);
      if (result.done) {
        printNewOutput();
        saveState();
        process.exit(0);
      }
      if (result.value && typeof result.value.then === 'function') {
        result.value.then(v => step(v), err => {
          console.error('Error:', err);
          process.exit(1);
        });
      } else {
        step(result.value);
      }
    } catch (err) {
      console.error('Engine error:', err);
      process.exit(1);
    }
  }
  step(undefined);
}

// Deterministic RNG so replays produce identical game state
// Set seed AFTER init() via restarted callback, so every replay is identical
game.restarted = function* () {
  game.seed = 8675309;
};

drive(game.run());
