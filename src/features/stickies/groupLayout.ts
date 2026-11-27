export function stickyGroupHeight(expanded: number, mini: number, collapsed: boolean): number {
  if (collapsed || expanded + mini === 0) return 44;
  return 44 + 18 + expanded * 144 + mini * 44 + (expanded + mini - 1) * 8;
}
