/**
 * task-runner/styles.cjs
 *
 * Zero-dependency ANSI color, box-drawing, and layout helpers (owned by your repo).
 * Edit the RGB values below to match your project's brand palette.
 */

const colors = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  italic: "\x1b[3m",
  underline: "\x1b[4m",
  inverse: "\x1b[7m",
  hidden: "\x1b[8m",

  accentBright: "\x1b[38;2;255;215;130m",
  accentPrimary: "\x1b[38;2;220;109;157m",
  accentDeep: "\x1b[38;2;184;74;122m",
  accentDark: "\x1b[38;2;130;50;90m",
  accentMuted: "\x1b[38;2;180;140;160m",

  white: "\x1b[38;2;245;245;245m",
  gray: "\x1b[38;2;130;130;130m",
  darkGray: "\x1b[38;2;80;80;80m",
  success: "\x1b[38;2;75;215;130m",
  error: "\x1b[38;2;255;85;85m",
  cyan: "\x1b[38;2;0;210;220m",
  magenta: "\x1b[38;2;220;120;255m",
};

const symbols = {
  pointer: "❯",
  bullet: "●",
  circle: "○",
  check: "✔",
  cross: "✖",
  sparkle: "✨",
  box: {
    tl: "┌",
    tr: "┐",
    bl: "└",
    br: "┘",
    h: "─",
    v: "│",
    vl: "├",
    vr: "┤",
    tt: "┬",
    bt: "┴",
  },
};

function stripAnsi(str) {
  return String(str || "").replace(/\x1b\[[0-9;]*m/g, "");
}

function padEndVisual(str, targetLength) {
  const visibleLen = stripAnsi(str).length;
  const padding = targetLength > visibleLen ? " ".repeat(targetLength - visibleLen) : "";
  return str + padding;
}

function truncateVisual(str, maxLength) {
  const visible = stripAnsi(str);
  if (visible.length <= maxLength) return str;
  return visible.slice(0, Math.max(0, maxLength - 1)) + "…";
}

function renderBanner(width, { title = "TASK HUB", subtitle = "" } = {}) {
  const titleText = ` ${symbols.sparkle} ${title} `;
  const subtitleText = subtitle ? ` ${subtitle} ` : "";
  const fillH = symbols.box.h.repeat(Math.max(0, width - 2));

  const lines = [];
  lines.push(`${colors.accentDark}${symbols.box.tl}${fillH}${symbols.box.tr}${colors.reset}`);

  const inner1 = subtitleText
    ? `${colors.bold}${colors.accentBright}${titleText}${colors.reset}${colors.accentMuted}│${colors.dim}${subtitleText}${colors.reset}`
    : `${colors.bold}${colors.accentBright}${titleText}${colors.reset}`;
  const pad1 = Math.max(0, width - 2 - stripAnsi(inner1).length);
  lines.push(
    `${colors.accentDark}${symbols.box.v}${colors.reset} ${inner1}${" ".repeat(Math.max(0, pad1 - 1))}${colors.accentDark}${symbols.box.v}${colors.reset}`,
  );

  const helpText = `${colors.accentMuted}↑/↓: Navigate  │  Enter: Run  │  Tab: Category  │  Type: Filter  │  Esc: Quit${colors.reset}`;
  const pad2 = Math.max(0, width - 2 - stripAnsi(helpText).length);
  lines.push(
    `${colors.accentDark}${symbols.box.v}${colors.reset} ${helpText}${" ".repeat(Math.max(0, pad2 - 1))}${colors.accentDark}${symbols.box.v}${colors.reset}`,
  );

  lines.push(`${colors.accentDark}${symbols.box.bl}${fillH}${symbols.box.br}${colors.reset}`);
  return lines;
}

function renderCard(title, contentLines, width) {
  const lines = [];
  const titleStr = ` ${title} `;
  const titleLen = stripAnsi(titleStr).length;
  const borderTop =
    symbols.box.tl +
    symbols.box.h +
    titleStr +
    symbols.box.h.repeat(Math.max(0, width - 3 - titleLen)) +
    symbols.box.tr;

  lines.push(`${colors.accentDark}${borderTop}${colors.reset}`);

  for (const line of contentLines) {
    const visibleLen = stripAnsi(line).length;
    const padding = Math.max(0, width - 4 - visibleLen);
    lines.push(
      `${colors.accentDark}${symbols.box.v}${colors.reset}  ${line}${" ".repeat(padding)}${colors.accentDark}${symbols.box.v}${colors.reset}`,
    );
  }

  const borderBottom =
    symbols.box.bl + symbols.box.h.repeat(Math.max(0, width - 2)) + symbols.box.br;
  lines.push(`${colors.accentDark}${borderBottom}${colors.reset}`);

  return lines;
}

module.exports = {
  colors,
  symbols,
  stripAnsi,
  padEndVisual,
  truncateVisual,
  renderBanner,
  renderCard,
};
