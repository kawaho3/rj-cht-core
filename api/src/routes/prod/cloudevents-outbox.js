'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const hasDagCycle = (nodes, edges) => {
  const adj = new Map();
  for (const n of nodes) {
    adj.set(n, []);
  }
  for (const edge of edges) {
    if (!adj.has(edge.from)) {
      adj.set(edge.from, []);
    }
    adj.get(edge.from).push(edge.to);
  }
  const visiting = new Set();
  const visited = new Set();

  const dfs = (node) => {
    if (visiting.has(node)) {
      return true;
    }
    if (visited.has(node)) {
      return false;
    }
    visiting.add(node);
    const nextList = adj.get(node) || [];
    for (const next of nextList) {
      if (dfs(next)) {
        return true;
      }
    }
    visiting.delete(node);
    visited.add(node);
    return false;
  };

  for (const node of adj.keys()) {
    if (dfs(node)) {
      return true;
    }
  }
  return false;
};

const VALID_DELIVERY_STATES = new Set(['enqueued', 'dispatched', 'acked', 'dead_letter']);

const SPEC = {
  featureId: 'R39-F13',
  collection: 'cloudevents_outbox_f13',
  eventType: 'com.vitatalent.r39.r03_cloudevents_durable_workflow_bridge.v1',
  requiredFields: ['workflowId', 'sourceEventType', 'dagNodes', 'dagEdges'],
  transformCreate: (body, ctx) => {
    const dagNodes = Array.isArray(body.dagNodes) ? body.dagNodes : [];
    const dagEdges = Array.isArray(body.dagEdges) ? body.dagEdges : [];
    if (hasDagCycle(dagNodes, dagEdges)) {
      const err = new Error('Workflow DAG contains a cycle and cannot be enqueued');
      err.status = 400;
      err.code = 'DAG_CYCLE_DETECTED';
      throw err;
    }
    const payload = JSON.stringify({
      tenantId: ctx.tenantId,
      workflowId: String(body.workflowId).trim(),
      sourceEventType: String(body.sourceEventType).trim(),
      dagNodes,
      dagEdges
    });
    const payloadHmacSha256 = crypto.createHash('sha256').update(payload).digest('hex');
    return {
      workflowId: String(body.workflowId).trim(),
      sourceEventType: String(body.sourceEventType).trim(),
      dagNodeCount: dagNodes.length,
      dagEdgeCount: dagEdges.length,
      payloadHmacSha256,
      deliveryState: 'enqueued',
      attemptCount: 0,
      status: 'enqueued'
    };
  },
  transformUpdate: (body) => {
    const next = String(body.deliveryState || 'dispatched').trim();
    if (!VALID_DELIVERY_STATES.has(next)) {
      const err = new Error(`Invalid outbox delivery state: ${next}`);
      err.status = 400;
      err.code = 'INVALID_DELIVERY_STATE';
      throw err;
    }
    return {
      deliveryState: next,
      attemptCount: Math.max(0, Number(body.attemptCount || 1)),
      status: next
    };
  }
};

module.exports = {
  SPEC,
  hasDagCycle,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
