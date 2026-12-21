export function pad(n, w = 2) {
    n = String(n);
    while (n.length < w)
        n = '0' + n;
    return n;
}
