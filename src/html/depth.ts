// A limit on how deeply a parsed page may be nested. Pages written by hand or by old converters can
// leave a tag open before every paragraph (12,000 nested <font>s), and most walks over a tree
// (serializing, selecting, reading its text) are recursive, so such a page would exhaust the stack.
// The outermost levels of such a page are taken away until little nesting is left: every text,
// paragraph and heading stays, in order; only the wrappers around everything go. No recursion here.

import { isTag, type AnyNode, type ParentNode } from 'domhandler';

/** Pages nested up to this deep are left alone (ordinary ones use 10 to 40 levels). */
export const MAX_NESTING = 1000;
/**
 * What's left of a page that is nested deeper. Well under the limit: a rest that was still 1,000 deep
 * would hang together as one block, which the importer can't cut into parts.
 */
const KEPT = 100;

const childrenOf = (n: AnyNode | ParentNode): AnyNode[] => ('children' in n ? (n.children as AnyNode[]) : []);

/** The page's own frame stays whatever is inside it: importers and parsers look for these. */
const FRAME = new Set(['html', 'body', 'head']);

/** Flattens `root` in place when it's nested deeper than `max` levels; returns it. */
export function limitDepth<T extends ParentNode>(root: T, max = MAX_NESTING): T {
  // Parents before children, so walking the list backwards sees children first.
  const order: ParentNode[] = [root];
  const depths = [0];
  let deepest = 0;
  for (let i = 0; i < order.length; i++) {
    for (const c of childrenOf(order[i])) {
      if (!('children' in c)) continue;
      order.push(c as ParentNode);
      depths.push(depths[i] + 1);
      if (depths[i] + 1 > deepest) deepest = depths[i] + 1;
    }
  }
  if (deepest <= max) return root;

  /** Levels of elements in each element, itself included. */
  const height = new Map<ParentNode, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    let h = 0;
    for (const c of childrenOf(order[i])) h = Math.max(h, height.get(c as ParentNode) ?? 0);
    height.set(order[i], h + 1);
  }
  const tooTall = (n: AnyNode) => (height.get(n as ParentNode) ?? 0) > KEPT;
  const frame = (n: AnyNode, parent: ParentNode) =>
    isTag(n) && FRAME.has(n.name) && (parent === root || (isTag(parent as AnyNode) && (parent as { name?: string }).name === 'html' && parent.parent === root));

  const todo: ParentNode[] = [root];
  while (todo.length) {
    const parent = todo.pop()!;
    const kept: AnyNode[] = [];
    // Document order: an element that's too tall is replaced by its children where it stood.
    const stack = childrenOf(parent).slice().reverse();
    while (stack.length) {
      const n = stack.pop()!;
      if (!tooTall(n)) kept.push(n);
      else if (frame(n, parent)) {
        kept.push(n);
        todo.push(n as ParentNode);
      } else {
        const inner = childrenOf(n);
        for (let i = inner.length - 1; i >= 0; i--) stack.push(inner[i]);
      }
    }
    kept.forEach((n, i) => {
      n.parent = parent;
      n.prev = (kept[i - 1] ?? null) as typeof n.prev;
      n.next = (kept[i + 1] ?? null) as typeof n.next;
    });
    parent.children = kept as typeof parent.children;
  }
  return root;
}
