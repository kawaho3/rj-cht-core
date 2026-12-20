'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const computeRrfFusion = (lexicalIds, vectorIds, k = 60) => {
  const scores = new Map();
  lexicalIds.forEach((docId, idx) => {
    const prev = scores.get(docId) || 0;
    scores.set(docId, prev + 1 / (k + idx + 1));
  });
  vectorIds.forEach((docId, idx) => {
    const prev = scores.get(docId) || 0;
    scores.set(docId, prev + 1 / (k + idx + 1));
  });
  return Array.from(scores.entries())
    .map(([docId, score]) => ({ docId, rrfScore: Number(score.toFixed(6)) }))
    .sort((a, b) => b.rrfScore - a.rrfScore);
};

const SPEC = {
  featureId: 'R39-F14',
  collection: 'search_checkpoints_f14',
  eventType: 'com.vitatalent.r39.r24_hybrid_lexical_vector_search_adapter.v1',
  requiredFields: ['indexName', 'queryText', 'lexicalIds', 'vectorIds'],
  transformCreate: (body) => {
    const lexicalIds = Array.isArray(body.lexicalIds) ? body.lexicalIds.map(String) : [];
    const vectorIds = Array.isArray(body.vectorIds) ? body.vectorIds.map(String) : [];
    const rrfK = Math.max(1, Number(body.rrfK || 60));
    const fused = computeRrfFusion(lexicalIds, vectorIds, rrfK);
    const queryHashSha256 = crypto
      .createHash('sha256')
      .update(String(body.queryText))
      .digest('hex');
    return {
      indexName: String(body.indexName).trim(),
      queryHashSha256,
      rrfK,
      fusedCount: fused.length,
      topResults: fused.slice(0, 10),
      status: 'synced'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'reindexed').trim()
  })
};

module.exports = {
  SPEC,
  computeRrfFusion,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
