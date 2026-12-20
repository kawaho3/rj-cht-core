'use strict';

const { createFeatureRouter } = require('./create-feature-router');

const ALLOWED_REGIONS = new Set(['ap-south-1', 'eu-central-1', 'us-east-1', 'af-south-1', 'ap-southeast-1']);

const SPEC = {
  featureId: 'R39-F36',
  collection: 'regional_shards_f36',
  eventType: 'com.vitatalent.r39.active_active_multi_region_geo_replication.v1',
  requiredFields: ['homeRegion', 'replicaRegions', 'edgeTtfbMs'],
  transformCreate: (body) => {
    const homeRegion = String(body.homeRegion).trim().toLowerCase();
    if (!ALLOWED_REGIONS.has(homeRegion)) {
      const err = new Error(`Unsupported homeRegion: ${homeRegion}`);
      err.status = 400;
      err.code = 'INVALID_HOME_REGION';
      throw err;
    }
    if (!Array.isArray(body.replicaRegions) || body.replicaRegions.length < 1) {
      const err = new Error('At least one replicaRegion is required for active-active replication');
      err.status = 400;
      err.code = 'INVALID_REPLICA_REGIONS';
      throw err;
    }
    const replicaRegions = body.replicaRegions.map((r) => String(r).trim().toLowerCase());
    const invalidReplica = replicaRegions.find((r) => !ALLOWED_REGIONS.has(r));
    if (invalidReplica) {
      const err = new Error(`Unsupported replicaRegion: ${invalidReplica}`);
      err.status = 400;
      err.code = 'INVALID_REPLICA_REGION';
      throw err;
    }
    const edgeTtfbMs = Math.max(1, Number(body.edgeTtfbMs));
    const quorumSize = Math.floor((replicaRegions.length + 1) / 2) + 1;
    return {
      homeRegion,
      replicaRegions,
      edgeTtfbMs,
      quorumSize,
      slaMet: edgeTtfbMs < 80,
      status: 'active'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'failover_tested').trim()
  })
};

module.exports = {
  SPEC,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
