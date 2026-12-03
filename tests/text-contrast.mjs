// WCAG text contrast for computed RGB/RGBA colors, including one translucent background.
export function textContrast(foreground, background, underlay = 'rgb(255, 255, 255)') {
  const rgba = (s) => { const m = /^rgba?\(([^)]+)\)$/.exec(s); if (!m) throw new Error('Unsupported computed color: ' + s); const n = m[1].match(/\d+(?:\.\d+)?/g).map(Number); return [n[0], n[1], n[2], n[3] ?? 1]; };
  const over = (top, bottom) => top.slice(0, 3).map((c, i) => c * top[3] + bottom[i] * (1 - top[3]));
  const bg = over(rgba(background), rgba(underlay));
  const fg = over(rgba(foreground), bg);
  const l = (rgb) => rgb.map((n) => n / 255).map((n) => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
  const a = l(fg), b = l(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
