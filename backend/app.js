const express = require('express');
const zlib = require('zlib');
require('./config/env');
const apiRoutes = require('./routes');
const cashfreeWebhookController = require('./controllers/cashfreeWebhookController');
const cors = require('./middleware/cors');
const securityHeaders = require('./middleware/securityHeaders');
const { apiLimiter, webhookLimiter, publicSanctionLimiter } = require('./middleware/rateLimiter');
const { authOptional } = require('./middleware/auth');
const asyncHandler = require('./utils/asyncHandler');
const errorHandler = require('./middleware/errorHandler');
const logger = require('./middleware/logger');
const notFound = require('./middleware/notFound');
const { DEFAULT_UPLOADS_ROOT, GCS_CACHE_ROOT, STAGING_ROOT, UPLOADS_ROOT } = require('./config/uploads');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', require('./config/trustedProxies'));

app.use(securityHeaders);
app.use(cors);


app.use('/api/cashfree/webhook', express.raw({ type: 'application/json', limit: '2mb' }));

app.use(['/api/webhooks/billdesk-emandate', '/api/webhooks/razorpay-emandate'], express.text({ type: ['application/jose', 'text/plain'], limit: '2mb' }));
app.use(express.json({ limit: '20mb', verify: (req, res, bytes) => { if (['/api/webhooks/cashfree-emandate', '/api/webhooks/razorpay-emandate'].includes(req.path)) req.rawBody = bytes; } }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

const tenantMiddleware = require('./middleware/tenantMiddleware');
const verifyTenantSession = require('./middleware/verifyTenantSession');
app.use('/api/sanction-decision', publicSanctionLimiter);
app.use(tenantMiddleware);
app.use(authOptional);
app.use(asyncHandler(verifyTenantSession));
app.post('/api/cashfree/webhook', webhookLimiter, asyncHandler(require('./utils/transactionalHandler')(cashfreeWebhookController.receiveCashfreeWebhook)));

// Apply general API rate limiting to all /api routes (differentiates authenticated users vs anonymous)
app.use('/api', apiLimiter);

const tallyRoutes = require('./routes/tallyRoutes');
app.use('/api/tally', tallyRoutes);
app.use(logger);
app.use('/uploads', (req, res, next) => {
  req.documentPath = '/uploads' + req.path;
  const normalizedPath = String(req.path || '').toLowerCase().replace(/\\/g, '/');

  // Block directory traversal attempts immediately
  if (normalizedPath.includes('..')) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden document path.',
    });
  }

  // Only public branding assets (logos) can be accessed without authentication
  const isPublicBrandAsset = normalizedPath.startsWith('/brand/') || normalizedPath === '/brand';
  if (isPublicBrandAsset || req.user || req.documentCapability) {
    res.setHeader('Cache-Control', 'private, no-store');
    return next();
  }

  return res.status(401).json({
    success: false,
    message: 'Authentication is required to access this document.',
  });
});
app.use('/uploads', asyncHandler(require('./middleware/documentAccess')));
const staticUploadOptions = {
  maxAge: 0,
  setHeaders: res => res.setHeader('Cache-Control', 'private, no-store'),
  etag: true,
  lastModified: true,
};
// GCS-primary fetch: when GCS is configured, serve all CRM documents directly from GCS (skip /brand/ assets)
app.use('/uploads', async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path === '/brand' || req.path.startsWith('/brand/')) return next();
  const gcs = require('./config/gcs');
  if (typeof gcs.isGCSConfigured === 'function' && gcs.isGCSConfigured()) {
    if (await gcs.streamFromGCS(`/uploads${req.path}`, res)) return;
  }
  return next();
});
app.use('/uploads', express.static(UPLOADS_ROOT, staticUploadOptions));
app.use('/uploads', express.static(STAGING_ROOT, staticUploadOptions));
app.use('/uploads', express.static(GCS_CACHE_ROOT, staticUploadOptions));
if (UPLOADS_ROOT !== DEFAULT_UPLOADS_ROOT) {
  app.use('/uploads', express.static(DEFAULT_UPLOADS_ROOT, staticUploadOptions));
}

// GCS Cloud Fallback: If file is missing locally even when GCS_PREFIX/bucket lookup is custom, try GCS
app.use('/uploads', async (req, res, next) => {
  if (req.path === '/brand' || req.path.startsWith('/brand/')) return next();
  const gcs = require('./config/gcs');
  if (await gcs.streamFromGCS(`/uploads${req.path}`, res)) return;
  return next();
});



app.get('/403.shtml', (req, res) => res.status(403).json({ success: false, message: 'Access Forbidden' }));
app.get('/404.shtml', (req, res) => res.status(404).json({ success: false, message: 'Not Found' }));

app.get('/', (req, res) => {
  res.json({
    success: true,
    service: 'payday-loan-crm-api',
    message: 'Backend is running. Use /api/health, /api/leads, or /api/dashboard/stats.',
  });
});

app.use('/api', (req, res, next) => {
  if (req.method === 'HEAD') return next();
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) return next();

  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (res.headersSent || body === undefined) return origJson(body);
    let jsonText;
    try {
      jsonText = JSON.stringify(body);
    } catch {
      return origJson(body);
    }
    if (Buffer.byteLength(jsonText) < 1024) return origJson(body);
    zlib.gzip(jsonText, (err, gz) => {
      if (err || res.headersSent) {
        if (!res.headersSent) origJson(body);
        return;
      }
      res.setHeader('Content-Encoding', 'gzip');
      if (typeof res.vary === 'function') res.vary('Accept-Encoding');
      else res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.removeHeader('Content-Length');
      res.end(gz);
    });
    return res;
  };
  next();
});
app.use('/api', apiRoutes);



app.use(notFound);
app.use(errorHandler);

module.exports = app;
