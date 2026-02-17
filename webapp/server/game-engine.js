const fs = require('fs');
const path = require('path');
const JSZM = require('jszm');

class GameEngine {
  constructor(storyPath) {
    this.storyPath = storyPath;
    this.transcript = [];
    this.outputBuffer = '';
    this.inputResolve = null;
    this.commandQueue = [];
    this.running = false;
    this.waitingForInput = false;
    this.onOutput = null;        // callback(text)
    this.onStatusLine = null;    // callback(text, v1, v2)
    this.onReadyForInput = null; // callback()
  }

  start() {
    const story = new Uint8Array(fs.readFileSync(this.storyPath));
    this.game = new JSZM(story);
    this.running = true;

    this.game.print = this._createPrint();
    this.game.read = this._createRead();
    this.game.save = this._createSave();
    this.game.restore = this._createRestore();
    this.game.updateStatusLine = this._createStatusLine();

    // Drive the generator
    this._drive(this.game.run());
  }

  _drive(gen) {
    const step = (value) => {
      try {
        const result = gen.next(value);
        if (result.done) {
          this.running = false;
          return;
        }
        // If the yielded value is a Promise (from our read bridge), await it
        if (result.value && typeof result.value.then === 'function') {
          result.value.then(
            (val) => step(val),
            (err) => { console.error('Game engine error:', err); }
          );
        } else {
          // Immediately continue for non-promise yields (print, etc.)
          step(result.value);
        }
      } catch (err) {
        console.error('Game engine exception:', err);
      }
    };
    step(undefined);
  }

  _createPrint() {
    const self = this;
    // JSZM expects a generator function for print
    return function* (text) {
      self.outputBuffer += text;
    };
  }

  _createRead() {
    const self = this;
    // JSZM expects a generator function for read
    // We yield a Promise that resolves when a command arrives
    return function* () {
      // First, flush accumulated output
      self._flushOutput();

      // Signal ready for input
      self.waitingForInput = true;
      if (self.onReadyForInput) {
        self.onReadyForInput();
      }

      // Wait for input via Promise
      const input = yield new Promise((resolve) => {
        self.inputResolve = resolve;
        // Check if there's already a queued command
        self._processQueue();
      });
      self.waitingForInput = false;
      return input;
    };
  }

  _createSave() {
    return function* () {
      // Save not supported in web version
      return false;
    };
  }

  _createRestore() {
    return function* () {
      // Restore not supported in web version
      return null;
    };
  }

  _createStatusLine() {
    const self = this;
    return function* (text, v18, v17) {
      if (self.onStatusLine) {
        self.onStatusLine(text, v18, v17);
      }
    };
  }

  _flushOutput() {
    if (this.outputBuffer.length > 0) {
      const text = this.outputBuffer;
      this.outputBuffer = '';
      this.transcript.push({ type: 'output', text });
      if (this.onOutput) {
        this.onOutput(text);
      }
    }
  }

  _processQueue() {
    if (this.inputResolve && this.commandQueue.length > 0) {
      const cmd = this.commandQueue.shift();
      const resolve = this.inputResolve;
      this.inputResolve = null;
      this.transcript.push({ type: 'input', text: cmd.text, source: cmd.source });
      resolve(cmd.text);
    }
  }

  sendCommand(text, source = 'user') {
    this.commandQueue.push({ text, source });
    this._processQueue();
    return source;
  }

  getTranscript(maxEntries = 50) {
    return this.transcript.slice(-maxEntries);
  }

  getTranscriptText(maxEntries = 50) {
    const entries = this.getTranscript(maxEntries);
    return entries.map(e => {
      if (e.type === 'input') {
        return `> ${e.text}`;
      }
      return e.text;
    }).join('');
  }
}

module.exports = GameEngine;
