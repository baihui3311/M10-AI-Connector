export function pad(n: number | string, w = 2): string {
  n = String(n);
  while (n.length < w) n = '0' + n;
  return n;
}
