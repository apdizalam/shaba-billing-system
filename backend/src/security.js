// Authentication helpers for the Shaba API: signed JWT sessions, role checks and
// bcrypt password handling. Error messages never include secret values.
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const MIN_JWT_SECRET_LENGTH = 32;
const TOKEN_LIFETIME = '12h';
const BCRYPT_ROUNDS = 12;
const STAFF_ROLES = ['admin', 'manager'];

function jwtSecretProblem(secret = process.env.JWT_SECRET) {
  if (!secret) return 'JWT_SECRET is not set.';
  if (secret.length < MIN_JWT_SECRET_LENGTH) return `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters.`;
  return '';
}

/** Stops the process at startup when JWT_SECRET is missing or too short. */
function assertSecurityConfig() {
  const problem = jwtSecretProblem();
  if (!problem) return;
  console.error(`Configuration error: ${problem} Set it in backend/.env (see backend/.env.example).`);
  process.exit(1);
}

/** kind = which collection the account lives in: 'manager', 'customer' or 'user'. */
function signToken({ id, role, kind }) {
  return jwt.sign({ sub: String(id), role, kind }, process.env.JWT_SECRET, { expiresIn: TOKEN_LIFETIME });
}

function readToken(req) {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

/** Requires a valid session; sets req.auth = { id, role, kind }. */
function requireAuth(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ message: 'Sign in required' });
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (!payload || typeof payload.sub !== 'string' || !payload.role || !payload.kind) {
      return res.status(401).json({ message: 'Session is invalid or expired' });
    }
    req.auth = { id: payload.sub, role: payload.role, kind: payload.kind };
    return next();
  } catch (error) {
    return res.status(401).json({ message: 'Session is invalid or expired' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      return res.status(403).json({ message: 'You do not have permission to do this' });
    }
    return next();
  };
}

const requireStaff = [requireAuth, requireRole(...STAFF_ROLES)];
const requireAdmin = [requireAuth, requireRole('admin')];

const isStaff = (req) => Boolean(req.auth && STAFF_ROLES.includes(req.auth.role));

function isBcryptHash(value) {
  return typeof value === 'string' && /^\$2[aby]\$\d\d\$.{53}$/.test(value);
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), BCRYPT_ROUNDS);
}

/**
 * Checks a password. Old accounts may still hold a plaintext password from before
 * hashing was added; those still sign in once and are flagged for re-hashing.
 */
async function verifyPassword(stored, supplied) {
  if (typeof stored !== 'string' || !stored || supplied == null) return { ok: false, needsRehash: false };
  const password = String(supplied);
  if (isBcryptHash(stored)) return { ok: await bcrypt.compare(password, stored), needsRehash: false };
  const ok = stored === password || stored === password.trim();
  return { ok, needsRehash: ok };
}

function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters';
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Password must be no more than 72 bytes';
  return '';
}

module.exports = {
  MIN_JWT_SECRET_LENGTH,
  STAFF_ROLES,
  assertSecurityConfig,
  hashPassword,
  isBcryptHash,
  isStaff,
  jwtSecretProblem,
  passwordProblem,
  requireAdmin,
  requireAuth,
  requireRole,
  requireStaff,
  signToken,
  verifyPassword,
};
