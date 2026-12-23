export function pastel(hue: number, alpha = 1): string {
  return `oklch(0.8 0.1 ${hue} / ${alpha})`;
}
