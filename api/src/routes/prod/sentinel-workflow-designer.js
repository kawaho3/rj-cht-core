'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const verifyAcyclicDag = (nodes, edges) => {
  const nodeSet = new Set(nodes.map((n) => String(n).trim()));
  const inDegree = new Map();
  const adj = new Map();
  for (const n of nodeSet) {
    inDegree.set(n, 0);
    adj.set(n, []);
  }
  for (const edge of edges) {
    const from = String(edge && edge.from ? edge.from : '').trim();
    const to = String(edge && edge.to ? edge.to : '').trim();
    if (!nodeSet.has(from) || !nodeSet.has(to)) {
      throw httpError(400, 'INVALID_EDGE_NODE', `Edge references unknown node: ${from} -> ${to}`);
    }
    adj.get(from).push(to);
    inDegree.set(to, inDegree.get(to) + 1);
  }
  const queue = [];
  for (const [node, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(node);
    }
  }
  const order = [];
  while (queue.length > 0) {
    const curr = queue.shift();
    order.push(curr);
    for (const next of adj.get(curr)) {
      const nextDeg = inDegree.get(next) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        queue.push(next);
      }
    }
  }
  if (order.length !== nodeSet.size) {
    throw httpError(422, 'DAG_CYCLE_DETECTED', 'Sentinel workflow DAG contains a cycle');
  }
  return order;
};

const SPEC = {
  featureId: 'R39-F58',
  collection: 'sentinel_workflows_f58',
  eventType: 'com.vitatalent.r39.visual_no_code_sentinel_workflow_designer_r03.v1',
  requiredFields: ['workflowName', 'nodes', 'edges', 'setupMinutes'],
  transformCreate: (body) => {
    const workflowName = String(body.workflowName).trim();
    const setupMinutes = Number(body.setupMinutes);

    if (!Array.isArray(body.nodes) || body.nodes.length < 1) {
      throw httpError(400, 'INVALID_NODES', 'nodes must be a non-empty array');
    }
    if (!Array.isArray(body.edges)) {
      throw httpError(400, 'INVALID_EDGES', 'edges must be an array');
    }
    if (!Number.isFinite(setupMinutes) || setupMinutes <= 0) {
      throw httpError(400, 'INVALID_SETUP_MINUTES', 'setupMinutes must be a positive number');
    }

    const topologicalOrder = verifyAcyclicDag(body.nodes, body.edges);
    const compiledRuleDigest = crypto
      .createHash('sha256')
      .update(`${workflowName}:${topologicalOrder.join('>')}:${body.edges.length}`)
      .digest('hex');

    return {
      workflowName,
      nodeCount: topologicalOrder.length,
      edgeCount: body.edges.length,
      topologicalOrder,
      dagAcyclicVerified: true,
      setupMinutes,
      kpiMet: setupMinutes < 60,
      compiledRuleDigest,
      status: 'compiled'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'deployed').trim()
  })
};

module.exports = {
  SPEC,
  verifyAcyclicDag,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
