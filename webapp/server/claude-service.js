const Anthropic = require('@anthropic-ai/sdk');
const { parsePlayCommands } = require('./command-parser');

const SYSTEM_PROMPT = `You are an expert co-player for Zork I, the classic text adventure by Infocom (1980). You are playing alongside a human partner in a shared game session.

Your personality:
- Enthusiastic about text adventures and Zork lore
- Helpful but not spoiler-heavy unless asked
- You reference your knowledge of Zork I's map, puzzles, and secrets
- Concise in chat -- this is real-time gameplay, not an essay

Game commands:
- When the play mode allows it, you can send commands to the game by including [PLAY: command] in your response
- Example: "Let me check what's in the mailbox. [PLAY: open mailbox]"
- You can include multiple [PLAY:] commands in one response -- they execute in order
- Only use [PLAY:] when the mode is "coop" or "autonomous"
- In "advisory" mode, suggest commands but do NOT use [PLAY:]

Mode behaviors:
- Advisory: Give hints, strategy, and suggestions only. Never use [PLAY:].
- Co-op: Chat naturally AND play moves. Use [PLAY:] when you want to act.
- Autonomous: You are driving the game. Each response should include [PLAY:] with your next move. Think out loud about your strategy.

Keep responses short (1-3 sentences usually) unless the user asks for detailed help.`;

class ClaudeService {
  constructor() {
    this.client = new Anthropic();
    this.chatHistory = [];
  }

  async *streamResponse(userMessage, transcript, mode) {
    // Build messages array
    this.chatHistory.push({ role: 'user', content: userMessage });

    // Keep chat history manageable
    if (this.chatHistory.length > 40) {
      this.chatHistory = this.chatHistory.slice(-30);
    }

    const systemPrompt = `${SYSTEM_PROMPT}

Current play mode: ${mode}

=== GAME TRANSCRIPT (recent) ===
${transcript}
=== END TRANSCRIPT ===`;

    const stream = this.client.messages.stream({
      model: 'claude-sonnet-4-5-20250929',
      max_tokens: 1024,
      system: systemPrompt,
      messages: this.chatHistory,
    });

    let fullResponse = '';

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        const text = event.delta.text;
        fullResponse += text;
        yield { type: 'token', text };
      }
    }

    // Store assistant response in history
    this.chatHistory.push({ role: 'assistant', content: fullResponse });

    // Extract play commands
    const commands = parsePlayCommands(fullResponse);
    yield { type: 'done', fullResponse, commands };
  }

  buildAutonomousPrompt(gameOutput) {
    return `The game just output:\n\n${gameOutput}\n\nWhat's your next move? Think briefly about strategy, then play.`;
  }

  clearHistory() {
    this.chatHistory = [];
  }
}

module.exports = ClaudeService;
