// Compare the union of reference strings measured in either report, grouping sizes of one face.
// A missing sample has no numeric gap, so report it separately from the largest measured gap.
export function compareWidths(left, right, showEqual = false) {
  const fonts = new Map();
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const font = key.slice(0, key.indexOf('|')).replace(/(^| )[\d.]+px /u, '$1');
    const group = fonts.get(font) ?? { count: 0, different: 0, missing: 0, max: 0 };
    fonts.set(font, group);
    group.count++;
    if (!Object.hasOwn(left, key) || !Object.hasOwn(right, key)) group.missing++;
    else if (left[key] !== right[key]) {
      group.different++;
      group.max = Math.max(group.max, Math.abs(left[key] - right[key]));
    }
  }
  const result = [];
  for (const [font, { count, different, missing, max }] of fonts) {
    const details = [];
    if (different) details.push(`${String(different)}/${String(count)} max ${max.toFixed(4)}`);
    if (missing) details.push(`${String(missing)} missing`);
    if (details.length || showEqual) result.push(`${font} ${details.join(', ') || 'same'}`);
  }
  return result;
}
