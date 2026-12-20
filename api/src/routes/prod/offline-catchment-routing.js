'use strict';

const crypto = require('crypto');
const { createFeatureRouter } = require('./create-feature-router');

const httpError = (status, code, message) => {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
};

const haversineKm = (a, b) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
};

const planNearestNeighborTsp = (stops) => {
  const remaining = stops.slice(1);
  const ordered = [stops[0]];
  let totalKm = 0;
  while (remaining.length > 0) {
    const curr = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestDist = haversineKm(curr, remaining[0]);
    for (let i = 1; i < remaining.length; i += 1) {
      const dist = haversineKm(curr, remaining[i]);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    totalKm += bestDist;
    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }
  return { ordered, totalDistanceKm: Number(totalKm.toFixed(2)) };
};

const SPEC = {
  featureId: 'R39-F61',
  collection: 'catchment_routing_f61',
  eventType: 'com.vitatalent.r39.offline_mbtiles_catchment_routing_visit_map.v1',
  requiredFields: ['mbtilesRegion', 'stops', 'householdVisitLiftPct'],
  transformCreate: (body) => {
    const mbtilesRegion = String(body.mbtilesRegion).trim();
    const householdVisitLiftPct = Number(body.householdVisitLiftPct);

    if (body.localGpsOnly === false) {
      throw httpError(403, 'LOCAL_GPS_ONLY_REQUIRED', 'Catchment routing enforces local-only GPS coordinates');
    }
    if (!Array.isArray(body.stops) || body.stops.length < 1) {
      throw httpError(400, 'INVALID_STOPS', 'stops must be a non-empty array of coordinates');
    }
    for (const stop of body.stops) {
      if (!stop || !Number.isFinite(Number(stop.lat)) || !Number.isFinite(Number(stop.lon))) {
        throw httpError(400, 'INVALID_STOP_COORDS', 'Each stop requires numeric lat and lon');
      }
    }
    if (!Number.isFinite(householdVisitLiftPct) || householdVisitLiftPct < 0 || householdVisitLiftPct > 100) {
      throw httpError(400, 'INVALID_LIFT_PCT', 'householdVisitLiftPct must be between 0 and 100');
    }

    const normalizedStops = body.stops.map((s) => ({
      id: String(s.id || 'stop'),
      lat: Number(s.lat),
      lon: Number(s.lon)
    }));
    const { ordered, totalDistanceKm } = planNearestNeighborTsp(normalizedStops);
    const routeDigest = crypto
      .createHash('sha256')
      .update(`${mbtilesRegion}:${ordered.map((s) => s.id).join('>')}:${totalDistanceKm}`)
      .digest('hex');

    return {
      mbtilesRegion,
      orderedStops: ordered,
      stopCount: ordered.length,
      totalDistanceKm,
      localGpsOnly: true,
      householdVisitLiftPct,
      kpiMet: householdVisitLiftPct >= 22,
      routeDigest,
      status: 'planned'
    };
  },
  transformUpdate: (body) => ({
    status: String(body.status || 'completed').trim()
  })
};

module.exports = {
  SPEC,
  planNearestNeighborTsp,
  createRouter: (deps) => createFeatureRouter(SPEC, deps)
};
