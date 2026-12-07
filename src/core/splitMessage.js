/** Splits long text into chunks no longer than `max`, preferring paragraph, then line, then word breaks. */
export function splitMessage(text, max) {
  const chunks = [];
  let rest = String(text ?? '');
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf('\n\n');
    if (cut < max * 0.5) cut = window.lastIndexOf('\n');
    if (cut < max * 0.5) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = max;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.length || !chunks.length) chunks.push(rest);
  return chunks;
}
