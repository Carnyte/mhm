// A well-formedness check for generated XML: tags closed in order, attributes quoted and not
// repeated, no bare & or <. Returns what's wrong, or null.

export function XMLValidator(xml: string): string | null {
  const open: string[] = [];
  const re = /<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*="[^"<]*")*)\s*(\/?)>|([^<]+)|(<)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[6]) return `stray < at ${m.index}: ${xml.slice(m.index, m.index + 60)}`;
    const amp = (m[5] ?? m[3] ?? '').match(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i);
    if (amp) return `bare & near ${m.index}`;
    if (!m[2]) continue;
    const names = [...(m[3] ?? '').matchAll(/\s([A-Za-z_][\w:.-]*)=/g)].map((a) => a[1]);
    if (new Set(names).size !== names.length) return `attribute twice in <${m[2]}>`;
    if (m[1]) {
      if (open.pop() !== m[2]) return `</${m[2]}> closes the wrong element`;
    } else if (!m[4]) open.push(m[2]);
  }
  return open.length ? `never closed: ${open.join(' ')}` : null;
}
