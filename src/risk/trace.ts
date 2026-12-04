import type { Graph, GEdge, GNode, RootDep } from '../lock/graph.js';

export interface TraceStep { node: GNode; depName: string; via: RootDep['kind'] }
export interface TracePath { root: RootDep; chain: TraceStep[] } // chain[0] = direct dependency, last = flagged leaf

/** Reverse BFS from the flagged nodes up to every direct dependency of the root project (shortest path per root). */
export function traceToRoots(graph: Graph, leafIds: string[]): TracePath[] {
  const next = new Map<string, GEdge | null>(); // node -> edge towards the leaf
  const queue: string[] = [];
  for (const id of leafIds) { next.set(id, null); queue.push(id); }
  const found = new Map<string, TracePath>();

  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    const root = graph.roots.get(cur);
    const curNode = graph.nodes.get(cur);
    if (root && curNode && !found.has(root.id)) {
      const chain: TraceStep[] = [{ node: curNode, depName: root.name, via: root.kind }];
      let at = cur, e = next.get(at);
      let broken = false;
      while (e) {
        const toNode = graph.nodes.get(e.to);
        if (!toNode) { broken = true; break; }
        chain.push({ node: toNode, depName: e.name, via: e.kind });
        at = e.to;
        e = next.get(at);
      }
      if (!broken) found.set(root.id, { root, chain });
    }
    for (const e of graph.inn.get(cur) ?? []) {
      if (e.from === '' || next.has(e.from)) continue;
      next.set(e.from, e);
      queue.push(e.from);
    }
  }
  return [...found.values()].sort((a, b) => a.chain.length - b.chain.length || a.root.name.localeCompare(b.root.name));
}

export const formatPath = (chain: TraceStep[]) =>
  chain.map((s, i) => (i === chain.length - 1 ? `${s.node.name}@${s.node.version}` : s.node.name));
