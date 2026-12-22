// .NET's custom number formats `0.###` and `0.000`, as TJAParser's labels and messages use them:
// the number's fifteen leading decimal digits, rounded (halves away from zero) to `most`
// decimals, of which at least `least` are written.

export function formatDecimals(value: number, least: number, most: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (!Number.isFinite(value)) return value < 0 ? '-Infinity' : 'Infinity'
  // Fifteen digits and the exponent of the first: `1.23450000000000e+2`.
  const scientific = Math.abs(value).toExponential(14)
  const e = scientific.indexOf('e')
  let digits = scientific[0] + scientific.slice(2, e)
  // Digits before the decimal point.
  let point = Number(scientific.slice(e + 1)) + 1
  if (point <= 0) {
    digits = '0'.repeat(1 - point) + digits
    point = 1
  }
  if (digits.length > point + most) {
    const kept = digits.slice(0, point + most)
    const up = digits.charCodeAt(point + most) >= 0x35
    digits = up ? String(BigInt(kept) + 1n).padStart(kept.length, '0') : kept
    // A carry past the first digit moves the point.
    point += digits.length - kept.length
  }
  digits = digits.padEnd(point + least, '0')
  let end = digits.length
  while (end > point + least && digits[end - 1] === '0') end--
  const sign = value < 0 || Object.is(value, -0) ? '-' : ''
  return sign + digits.slice(0, point) + (end > point ? '.' + digits.slice(point, end) : '')
}
