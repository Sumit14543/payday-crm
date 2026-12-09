const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { createHash } = require('crypto');
// Bound legacy sanction token discovery before any cross-company DB lookup.
// Matches the existing anonymous API budget, without changing staff API limits.
const publicSanctionLimiter = rateLimit({
  windowMs: 60 * 1000, max: 60,
  keyGenerator: req => ipKeyGenerator(req.ip),
  validate: { ip: false }, standardHeaders: true, legacyHeaders: false,
  handler: createRateLimitHandler('Too many sanction link requests. Please retry in a minute.', 60),
});
const otpVerifyLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, max: 10,
  keyGenerator: req => ipKeyGenerator(req.ip) + ':' + createHash('sha256').update(String(req.body?.tempToken || '')).digest('hex'),
  standardHeaders: true, legacyHeaders: false,
  handler: createRateLimitHandler('Too many OTP verification attempts. Please log in again.', 300),
});
const customerCheckoutLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, max: 10,
  keyGenerator: req => ipKeyGenerator(req.ip) + ':' + createHash('sha256').update(String(req.body?.challengeToken || req.body?.applicationId || '')).digest('hex'),
  standardHeaders: true, legacyHeaders: false,
  handler: createRateLimitHandler('Too many checkout verification requests. Please retry later.', 300),
});

/**
 * Standard JSON response for rate limit violations
 */
function createRateLimitHandler(message, retrySeconds) {
  return (req, res) => {
    res.status(429).json({
      success: false,
      message: message || 'Too many requests. Please slow down and try again later.',
      retryAfterSeconds: retrySeconds || 60,
    });
  };
}

// 1. General API rate limiter:
// - Authenticated staff: 300 requests per 1 minute (tracked per user account so shared office Wi-Fi does not choke)
// - Anonymous / Public visitors: 60 requests per 1 minute (strictly tracked per IP)
const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: (req) => {
    if (req.user && req.user.email) {
      return 300;
    }
    return 60;
  },
  keyGenerator: (req) => {
    if (req.user && req.user.email) {
      return `user:${req.user.email.toLowerCase()}`;
    }
    return ipKeyGenerator(req.ip);
  },
  validate: {
    ip: false,
  },
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler('Too many API requests. Please wait a moment before retrying.', 60),
});

// 2. Strict Authentication rate limiter: 5 attempts per 15 minutes per IP
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 login attempts
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  handler: createRateLimitHandler('Too many login attempts. Account access is temporarily throttled for security. Please try again after 15 minutes.', 900),
});

// 3. Strict Resend OTP rate limiter: 2 attempts per 5 minutes per IP
const otpResendLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 2, // Maximum 2 OTP resends in 5 minutes
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler('Too many OTP resend requests. Please wait 5 minutes before requesting a new code.', 300),
});

// 4. Strict Public Lead Creation limiter: 5 submissions per 15 minutes per IP
const publicLeadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler('Too many lead submission requests. Please try again in 15 minutes.', 900),
});

// 5. Document Upload limiter: 60 uploads per 15 minutes per IP (supports batched multi-document submissions)
const publicUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: async (req, res) => {
    try { await require('../utils/drainRequest').drainRequest(req); } catch {}
    res.status(429).json({
      success: false,
      message: 'Upload rate limit reached. Please wait a few minutes before uploading more documents.',
      retryAfterSeconds: 300,
    });
  },
});

// 6. Public Tracking limiter: 10 queries per 10 minutes per IP
const trackingLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler('Too many tracking lookups. Please try again after 10 minutes.', 600),
});

// 7. Webhook rate limiter: 60 requests per 1 minute
const webhookLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler('Webhook rate limit exceeded.', 60),
});

// 11. Account Aggregator Protection Limiter:
// Protects CRIF orchestrator credits, email quota, and prevents bots/scripts from rapid burning:
// Max 10 requests per 5 minutes per staff user.
const accountAggregatorLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => {
    if (req.user && req.user.email) {
      return `aa:user:${req.user.email.toLowerCase()}`;
    }
    return `aa:ip:${ipKeyGenerator(req.ip)}`;
  },
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler('Too many Account Aggregator requests. Rate limit active to protect API credits. Please wait 5 minutes before trying again.', 300),
});

module.exports = {
  publicSanctionLimiter,
  customerCheckoutLimiter,
  otpVerifyLimiter,
  apiLimiter,
  authLimiter,
  otpResendLimiter,
  publicLeadLimiter,
  publicUploadLimiter,
  trackingLimiter,
  webhookLimiter,
  accountAggregatorLimiter,
};
