const replication = require('../services/replication/replication');
const serverUtils = require('../server-utils');
const fieldSync = require('../../../core/offline-first/offline_first_chw_field_sync_hardening_schema');

module.exports = {
  getDocIds: async (req, res) => {
    try {
      const context = await replication.getContext(req.userCtx, res);
      const docIdsRevs = await replication.getDocIdsRevPairs(context.docIds);
      const ticket = fieldSync.offer(req.userCtx, docIdsRevs, context.lastSeq);
      return res.json({
        ...(ticket && { field_sync: ticket }),
        doc_ids_revs: docIdsRevs,
        warn_docs: context.warnDocIds.length,
        last_seq: context.lastSeq,
        warn: context.warn,
        limit: context.limit,
      });
    } catch (err) {
      return serverUtils.serverError(err, req, res);
    }
  },
  getDocIdsToDelete: async (req, res) => {
    const docIds = req.body?.doc_ids;
    try {
      const docIdsToDelete = await replication.getDocIdsToDelete(req.userCtx, docIds);
      return res.json({ doc_ids: docIdsToDelete });
    } catch (err) {
      return serverUtils.serverError(err, req, res);
    }
  },
};
