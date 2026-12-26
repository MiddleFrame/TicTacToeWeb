function flipPath(end, mate, parent) {
  while (end !== -1) {
    const start = parent[end];
    const next = mate[start];
    mate[start] = end;
    mate[end] = start;
    end = next;
  }
}

function shrinkBlossom(a, b, mate, parent, base, frontier) {
  const above = i => base[parent[mate[i]]];
  const ancestors = new Set();
  for (let i = base[a];; i = above(i)) {
    ancestors.add(i);
    if (mate[i] === -1) break;
  }
  let stem = base[b];
  while (!ancestors.has(stem)) stem = above(stem);

  const cycle = new Set();
  function markArm(vertex, from) {
    while (base[vertex] !== stem) {
      cycle.add(base[vertex]);
      cycle.add(base[mate[vertex]]);
      parent[vertex] = from;
      from = mate[vertex];
      vertex = parent[from];
    }
  }
  markArm(a, b);
  markArm(b, a);
  for (let i = 0; i < base.length; i++) {
    if (cycle.has(base[i])) {
      base[i] = stem;
      frontier.add(i);
    }
  }
}

function augment(root, neighbors, mate) {
  const base = [...neighbors.keys()];
  const parent = Array(neighbors.length).fill(-1);
  const frontier = new Set([root]);
  for (const a of frontier) {
    for (const b of neighbors[a]) {
      if (base[a] === base[b] || mate[a] === b) continue;
      if (frontier.has(b)) {
        shrinkBlossom(a, b, mate, parent, base, frontier);
      } else if (parent[b] === -1) {
        parent[b] = a;
        if (mate[b] === -1) {
          flipPath(b, mate, parent);
          return true;
        }
        frontier.add(mate[b]);
      }
    }
  }
  return false;
}

export function completePairing(neighbors) {
  const mate = Array(neighbors.length).fill(-1);
  for (let a = 0; a < neighbors.length; a++) {
    if (mate[a] !== -1) continue;
    const b = neighbors[a].find(i => mate[i] === -1);
    if (b !== undefined) {
      mate[a] = b;
      mate[b] = a;
    } else if (!augment(a, neighbors, mate)) return null;
  }
  return mate;
}
