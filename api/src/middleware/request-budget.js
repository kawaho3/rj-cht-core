const { RateLimiterMemory, RateLimiterRes } = require('rate-limiter-flexible');
const serverUtils = require('../server-utils');

// Leave room for a 512-read sync batch and page assets behind one shared gateway.
// Limits are per API process. Failed-login quotas remain independent and much smaller.
const requests = new RateLimiterMemory({ points: 1200, duration: 1, keyPrefix: 'cht-request' });

module.exports = async (req, res, next) => {
  // CHT nginx appends the remote peer to X-Forwarded-For. Earlier entries can come from the client.
  // Use the direct address if the request did not pass through a trusted proxy.
  const peer = req.ips?.at(-1) || req.ip;
  try {
    await requests.consume(peer);
  } catch (err) {
    if (!(err instanceof RateLimiterRes)) {
      return next(err);
    }
    res.set('Retry-After', String(Math.max(1, Math.ceil(err.msBeforeNext / 1000))));
    return serverUtils.rateLimited(req, res);
  }
  return next();
};
