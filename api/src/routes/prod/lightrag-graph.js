'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const collectMultiHopReachable = (seedEntity, edges, maxHops) => {
  const adj = new Map();
  for (const edge of edges) {
    if (!adj.has(edge.from)) {
      adj.set(edge.from, []);
    }
    adj.get(edge.from).push(edge.to);
  }
  const visited = new Set([seedEntity]);
  let frontier = [seedEntity];
  for (let hop = 0; hop < maxHops && frontier.length > 0; hop += 1) {
    const nextFrontier = [];
    for (const node of frontier) {
      for (const neighbor of adj.get(node) || []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          nextFrontier.push(neighbor);
        }
      }
    }
    frontier = nextFrontier;
  }
  return Array.from(visited).sort();
};

const SPEC = {
  featureId: 'R39-F28',
  collection: 'graph_rag_entities_f28',
  eventType: 'com.vitatalent.r39.r42_lightrag_multi_hop_context_enrichment.v1',
  requiredFields: ['graphNamespace', 'seedEntity', 'entities', 'edges'],
  transformCreate: (body) => {
    const maxHops = Number(body.maxHops || 2);
    if (!Number.isInteger(maxHops) || maxHops < 1 || maxHops > 4) {
      const err = new Error('maxHops must be an integer between 1 and 4');
      err.status = 400;
      err.code = 'INVALID_MAX_HOPS';
      throw err;
    }
    const entities = Array.isArray(body.entities) ? body.entities.map(String) : [];
    const edges = Array.isArray(body.edges) ? body.edges : [];
    const reachableEntities = collectMultiHopReachable(String(body.seedEntity).trim(), edges, maxHops);
    const graphDigestSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify({ entities: entities.sort(), edges }))
      .digest('hex');
    return {
      graphNamespace: String(body.graphNamespace).trim(),
      entityCount: entities.length,
      edgeCount: edges.length,
      maxHops,
      reachableEntities,
      graphDigestSha256,
      status: 'indexed'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'compacted').trim()
  })
};

module.exports = {
  SPEC,
  collectMultiHopReachable,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
