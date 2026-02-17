/**
 * Extracts [PLAY: command] directives from Claude's response text.
 * Returns an array of commands found.
 */
function parsePlayCommands(text) {
  const commands = [];
  const regex = /\[PLAY:\s*(.+?)\]/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    commands.push(match[1].trim());
  }
  return commands;
}

module.exports = { parsePlayCommands };
