import crypto from "crypto";
import { UserService } from "./auth/user-service.js";
import { AuthProviderType } from "./auth/types.js";

const SESSION_COOKIE_NAME = "oc_ui_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

// Login rate limit configuration
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS =
  Number(process.env.OPENCHAMBER_RATE_LIMIT_MAX_ATTEMPTS) || 10;
const RATE_LIMIT_LOCKOUT_MS = 15 * 60 * 1000;
const RATE_LIMIT_CLEANUP_MS = 60 * 60 * 1000;
const RATE_LIMIT_NO_IP_MAX_ATTEMPTS =
  Number(process.env.OPENCHAMBER_RATE_LIMIT_NO_IP_MAX_ATTEMPTS) || 3;

// Rate limit tracker: IP -> { count, lastAttempt, lockedUntil }
const loginRateLimiter = new Map();
let rateLimitCleanupTimer = null;

// Concurrency control: key -> Promise<void>
const rateLimitLocks = new Map();

const getClientIp = (req) => {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") {
    const ip = forwarded.split(",")[0].trim();
    if (ip.startsWith("::ffff:")) {
      return ip.substring(7);
    }
    return ip;
  }

  const ip = req.ip || req.connection?.remoteAddress;
  if (ip) {
    if (ip.startsWith("::ffff:")) {
      return ip.substring(7);
    }
    return ip;
  }
  return null;
};

const getRateLimitKey = (req) => {
  const ip = getClientIp(req);
  if (ip) return ip;
  return "rate-limit:no-ip";
};

const getRateLimitConfig = (key) => {
  if (key === "rate-limit:no-ip") {
    return {
      maxAttempts: RATE_LIMIT_NO_IP_MAX_ATTEMPTS,
      windowMs: RATE_LIMIT_WINDOW_MS,
    };
  }
  return {
    maxAttempts: RATE_LIMIT_MAX_ATTEMPTS,
    windowMs: RATE_LIMIT_WINDOW_MS,
  };
};

const acquireRateLimitLock = async (key) => {
  const prev = rateLimitLocks.get(key) || Promise.resolve();
  const curr = prev.then(() => rateLimitLocks.delete(key));
  rateLimitLocks.set(key, curr);
  await curr;
};

const checkRateLimit = async (req) => {
  const key = getRateLimitKey(req);
  await acquireRateLimitLock(key);

  const now = Date.now();
  const { maxAttempts } = getRateLimitConfig(key);

  let record;
  try {
    record = loginRateLimiter.get(key);
  } catch (err) {
    console.error("[RateLimit] Failed to get record", {
      key,
      error: err.message,
    });
    return {
      allowed: true,
      limit: maxAttempts,
      remaining: maxAttempts,
      reset: Math.ceil((now + RATE_LIMIT_WINDOW_MS) / 1000),
    };
  }

  if (record?.lockedUntil && now < record.lockedUntil) {
    return {
      allowed: false,
      retryAfter: Math.ceil((record.lockedUntil - now) / 1000),
      locked: true,
      limit: maxAttempts,
      remaining: 0,
      reset: Math.ceil(record.lockedUntil / 1000),
    };
  }

  if (record?.lockedUntil && now >= record.lockedUntil) {
    try {
      loginRateLimiter.delete(key);
    } catch (err) {
      console.error("[RateLimit] Failed to delete expired record", {
        key,
        error: err.message,
      });
    }
  }

  if (!record || now - record.lastAttempt > RATE_LIMIT_WINDOW_MS) {
    return {
      allowed: true,
      limit: maxAttempts,
      remaining: maxAttempts,
      reset: Math.ceil((now + RATE_LIMIT_WINDOW_MS) / 1000),
    };
  }

  if (record.count >= maxAttempts) {
    const lockedUntil = now + RATE_LIMIT_LOCKOUT_MS;
    try {
      loginRateLimiter.set(key, {
        count: record.count + 1,
        lastAttempt: now,
        lockedUntil,
      });
    } catch (err) {
      console.error("[RateLimit] Failed to set lockout", {
        key,
        error: err.message,
      });
    }
    return {
      allowed: false,
      retryAfter: Math.ceil(RATE_LIMIT_LOCKOUT_MS / 1000),
      locked: true,
      limit: maxAttempts,
      remaining: 0,
      reset: Math.ceil(lockedUntil / 1000),
    };
  }

  const remaining = maxAttempts - record.count;
  const reset = Math.ceil((record.lastAttempt + RATE_LIMIT_WINDOW_MS) / 1000);
  return {
    allowed: true,
    limit: maxAttempts,
    remaining,
    reset,
  };
};

const recordFailedAttempt = async (req) => {
  const key = getRateLimitKey(req);
  await acquireRateLimitLock(key);

  const now = Date.now();
  const { maxAttempts } = getRateLimitConfig(key);
  const record = loginRateLimiter.get(key);

  if (!record || now - record.lastAttempt > RATE_LIMIT_WINDOW_MS) {
    try {
      loginRateLimiter.set(key, { count: 1, lastAttempt: now });
    } catch (err) {
      console.error("[RateLimit] Failed to record attempt", {
        key,
        error: err.message,
      });
    }
  } else {
    const newCount = record.count + 1;
    try {
      loginRateLimiter.set(key, { count: newCount, lastAttempt: now });
    } catch (err) {
      console.error("[RateLimit] Failed to record attempt", {
        key,
        error: err.message,
      });
    }
  }
};

const clearRateLimit = async (req) => {
  const key = getRateLimitKey(req);
  await acquireRateLimitLock(key);

  try {
    loginRateLimiter.delete(key);
  } catch (err) {
    console.error("[RateLimit] Failed to clear", { key, error: err.message });
  }
};

const cleanupRateLimitRecords = () => {
  const now = Date.now();
  for (const [key, record] of loginRateLimiter.entries()) {
    const isExpired = record.lockedUntil && now >= record.lockedUntil;
    const isStale = now - record.lastAttempt > RATE_LIMIT_CLEANUP_MS;
    if (isExpired || isStale) {
      try {
        loginRateLimiter.delete(key);
      } catch (err) {
        console.error("[RateLimit] Cleanup failed", {
          key,
          error: err.message,
        });
      }
    }
  }
};

const startRateLimitCleanup = () => {
  if (!rateLimitCleanupTimer) {
    rateLimitCleanupTimer = setInterval(
      cleanupRateLimitRecords,
      RATE_LIMIT_CLEANUP_MS,
    );
    if (
      rateLimitCleanupTimer &&
      typeof rateLimitCleanupTimer.unref === "function"
    ) {
      rateLimitCleanupTimer.unref();
    }
  }
};

const stopRateLimitCleanup = () => {
  if (rateLimitCleanupTimer) {
    clearInterval(rateLimitCleanupTimer);
    rateLimitCleanupTimer = null;
  }
};

const isSecureRequest = (req) => {
  if (req.secure) {
    return true;
  }
  const forwardedProto = req.headers["x-forwarded-proto"];
  if (typeof forwardedProto === "string") {
    const firstProto = forwardedProto.split(",")[0]?.trim().toLowerCase();
    return firstProto === "https";
  }
  return false;
};

const parseCookies = (cookieHeader) => {
  if (!cookieHeader || typeof cookieHeader !== "string") {
    return {};
  }

  return cookieHeader.split(";").reduce((acc, segment) => {
    const [name, ...rest] = segment.split("=");
    if (!name) {
      return acc;
    }
    const key = name.trim();
    if (!key) {
      return acc;
    }
    const value = rest.join("=").trim();
    acc[key] = decodeURIComponent(value || "");
    return acc;
  }, {});
};

const buildCookie = ({ name, value, maxAge, secure }) => {
  const attributes = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
  ];

  if (typeof maxAge === "number") {
    attributes.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  }

  const expires =
    maxAge === 0
      ? "Thu, 01 Jan 1970 00:00:00 GMT"
      : new Date(Date.now() + maxAge * 1000).toUTCString();

  attributes.push(`Expires=${expires}`);

  if (secure) {
    attributes.push("Secure");
  }

  return attributes.join("; ");
};

const normalizePassword = (candidate) => {
  if (typeof candidate !== "string") {
    return "";
  }
  return candidate.normalize().trim();
};

export const createUiAuth = ({
  password,
  cookieName = SESSION_COOKIE_NAME,
  sessionTtlMs = SESSION_TTL_MS,
} = {}) => {
  const userService = new UserService({
    sessionTtlMs,
    cookieName,
    providers: {
      credentials: { password },
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        redirectUri: process.env.GOOGLE_REDIRECT_URI,
      },
    },
  });

  const setSessionCookie = (req, res, token) => {
    const secure = isSecureRequest(req);
    const maxAgeSeconds = Math.floor(sessionTtlMs / 1000);
    const header = buildCookie({
      name: cookieName,
      value: encodeURIComponent(token),
      maxAge: maxAgeSeconds,
      secure,
    });
    res.setHeader("Set-Cookie", header);
  };

  const clearSessionCookie = (req, res) => {
    const secure = isSecureRequest(req);
    const header = buildCookie({
      name: cookieName,
      value: "",
      maxAge: 0,
      secure,
    });
    res.setHeader("Set-Cookie", header);
  };

  const getTokenFromRequest = (req) => {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[cookieName]) return cookies[cookieName];
    return null;
  };

  startRateLimitCleanup();

  const respondUnauthorized = (req, res) => {
    res.status(401);
    const acceptsJson = req.headers.accept?.includes("application/json");
    if (acceptsJson || req.path.startsWith("/api")) {
      res.json({ error: "UI authentication required", locked: true });
    } else {
      res.type("text/plain").send("Authentication required");
    }
  };

  const requireAuth = (req, res, next) => {
    next();
  };

  const handleSessionStatus = (req, res) => {
    res.json({ authenticated: true });
  };

  const handleSessionCreate = async (req, res) => {
    const rateLimitResult = await checkRateLimit(req);

    res.setHeader("X-RateLimit-Limit", rateLimitResult.limit);
    res.setHeader("X-RateLimit-Remaining", rateLimitResult.remaining);
    res.setHeader("X-RateLimit-Reset", rateLimitResult.reset);

    if (!rateLimitResult.allowed) {
      res.setHeader("Retry-After", rateLimitResult.retryAfter);
      res.status(429).json({
        error: "Too many login attempts, please try again later",
        retryAfter: rateLimitResult.retryAfter,
      });
      return;
    }

    if (!userService.isProviderEnabled(AuthProviderType.CREDENTIALS)) {
      return res.status(400).json({ error: "UI password not configured" });
    }

    const candidate =
      typeof req.body?.password === "string" ? req.body.password : "";

    const result = await userService.authenticate(
      AuthProviderType.CREDENTIALS,
      { password: candidate },
    );

    if (!result.success) {
      await recordFailedAttempt(req); // Call global helper
      clearSessionCookie(req, res);
      res.status(401).json({ error: result.error });
      return;
    }

    await clearRateLimit(req);

    const token = userService.createSession(result.user);
    const previousToken = getTokenFromRequest(req);
    if (previousToken) userService.revokeSession(previousToken);

    setSessionCookie(req, res, token);
    res.json({ authenticated: true });
  };

  const handleGoogleLogin = (req, res) => {
    if (!userService.isProviderEnabled(AuthProviderType.GOOGLE)) {
      return res.status(500).json({ error: "Google Auth not configured" });
    }

    const state = crypto.randomBytes(16).toString("hex");
    const stateCookie = buildCookie({
      name: "oauth_state",
      value: state,
      maxAge: 300,
      secure: isSecureRequest(req),
    });
    res.setHeader("Set-Cookie", stateCookie);

    const url = userService.getGoogleAuthUrl(state);
    res.json({ url });
  };

  const handleGoogleCallback = async (req, res) => {
    const { code, state, error } = req.body || req.query;

    if (error) return res.redirect("/?error=auth_failed");

    const cookies = parseCookies(req.headers.cookie);
    const storedState = cookies["oauth_state"];

    const clearState = buildCookie({
      name: "oauth_state",
      value: "",
      maxAge: 0,
      secure: isSecureRequest(req),
    });

    if (!state || !storedState || state !== storedState) {
      res.setHeader("Set-Cookie", clearState);
      return res.status(400).json({ error: "Invalid state parameter" });
    }

    const result = await userService.authenticate(AuthProviderType.GOOGLE, {
      code,
      req,
    });

    if (!result.success) {
      return res.redirect("/?error=auth_failed");
    }

    if (!result.user) {
      return res.redirect("/?error=auth_failed");
    }

    const token = userService.createSession(result.user);
    const previousToken = getTokenFromRequest(req);
    if (previousToken) userService.revokeSession(previousToken);

    // Handle multiple cookies (State clear + Session set)
    const sessionCookie = buildCookie({
      name: cookieName,
      value: encodeURIComponent(token),
      maxAge: Math.floor(sessionTtlMs / 1000),
      secure: isSecureRequest(req),
    });

    res.setHeader("Set-Cookie", [clearState, sessionCookie]);
    res.json({ authenticated: true, user: result.user?.email });
  };

  return {
    enabled: false,
    requireAuth,
    handleSessionStatus,
    handleSessionCreate,
    handleGoogleLogin,
    handleGoogleCallback,
    ensureSessionToken: (req, _res) => {
      const token = getTokenFromRequest(req);
      return userService.validateSession(token) ? token : null;
    },
    dispose: () => {
      stopRateLimitCleanup();
      userService.dispose();
    },
  };
};
