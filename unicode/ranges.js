export function mergeRanges(ranges) {
  const merged = [];
  for (const [lo, hi] of ranges.toSorted(([a], [b]) => a - b)) {
    const last = merged.at(-1);
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else merged.push([lo, hi]);
  }
  return merged;
}

export function characterClass(ranges) {
  const codePointEscape = (point) => `\\u{${point.toString(16)}}`;
  const body = ranges.map(([first, last]) =>
    first === last
      ? codePointEscape(first)
      : `${codePointEscape(first)}-${codePointEscape(last)}`,
  );
  return `[${body.join("")}]`;
}

export function withCharacters(ranges, { add }) {
  const result = [...ranges];
  for (const character of add) {
    const point = character.codePointAt(0);
    if (!result.some(([first, last]) => first <= point && point <= last)) {
      result.push([point, point]);
    }
  }
  return result.sort(([a], [b]) => a - b);
}

export function identifierTable(start, continuation) {
  const kinds = new Uint8Array(0x110000);
  for (const [first, last] of continuation) kinds.fill(1, first, last + 1);
  for (const [first, last] of start) kinds.fill(2, first, last + 1);
  const rows = [];
  const ascii = kinds.slice(0, 128);
  let first = ascii.length;
  for (let point = first + 1; point <= kinds.length; point++) {
    if (kinds[point] === kinds[first]) continue;
    if (kinds[first]) rows.push([first, point - 1, kinds[first]]);
    first = point;
  }
  return { ascii, ranges: rows };
}

export function rangeRows(ranges) {
  return ranges.map(([lo, hi, kind]) => {
    const suffix = kind === undefined ? "" : `, ${kind}`;
    return `  {0x${lo.toString(16)}, 0x${hi.toString(16)}${suffix}},`;
  });
}
