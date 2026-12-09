const sessions = require('../services/authSessions');
const PUBLIC_TOKEN_ROUTE = /^\/(?:api\/)?(?:document-upload|sanction-decision|esign)\//;
async function verifyTenantSession(req, res, next) {
  if (req.user) {
    try { req.user = await sessions.verifySession(req.user); }
    catch (error) {
      req.user = null;
      if (PUBLIC_TOKEN_ROUTE.test(req.path || req.originalUrl || '')) return next();
      return next(error);
    }
  }
  next();
}
module.exports = verifyTenantSession;
module.exports.clearSessionCache = () => {};
