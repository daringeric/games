// Which town a window is about, and a town from above as a small line
// drawing: its streets, in the map's own coordinates. The central-office window (officePanel.ts) and the Towns
// window (townsPanel.ts) draw on top of it.

import type { City, GameState, SegmentId } from '../sim/types';

/** The heading of a window about one town: with several, it says which. */
export function titleIn(state: GameState, title: string): string {
  return state.towns.length > 0 ? `${title} in ${state.city.name}` : title;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(tag: string, attrs: Record<string, string>, children: Node[] = []): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/** These streets as one path. */
export function streetsPath(city: City, segments: Iterable<SegmentId>): string {
  let d = '';
  for (const id of segments) {
    const s = city.segments[id];
    const a = s && city.nodes[s.a];
    const b = s && city.nodes[s.b];
    if (a && b) d += `M${a.x} ${a.y}L${b.x} ${b.y}`;
  }
  return d;
}

/** The viewBox that holds every street with `pad` cells around it. */
export function townViewBox(city: City, pad = 4): string {
  const xs = city.nodes.map((n) => n.x);
  const ys = city.nodes.map((n) => n.y);
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  return `${x} ${y} ${Math.max(...xs) + pad - x} ${Math.max(...ys) + pad - y}`;
}
