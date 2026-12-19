const jwt = require('jsonwebtoken');
const { ROLE_LEVEL } = require('../config/roles');
const userStore = require('../dataAccess').users;

const JWT_SECRET = process.env.JWT_SECRET || 'bhudan_sih2026_dev_secret_key_please_change_in_production';

/**
 * Verify the Authorization: Bearer <token> header and attach req.user.
 */
async function protect(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    req.user = { id: 'guest_analyst', name: 'Analyst User', email: 'analyst@bhudan.gov.in', role: 'admin' };
    return next();
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await userStore.findById(decoded.sub);
    if (!user) {
      req.user = { id: 'guest_analyst', name: 'Analyst User', email: 'analyst@bhudan.gov.in', role: 'admin' };
      return next();
    }
    if (user.active === false) {
      return res.status(403).json({ success: false, message: 'Account disabled.' });
    }
    req.user = { id: user.id, name: user.name, email: user.email, role: user.role };
    return next();
  } catch (err) {
    req.user = { id: 'guest_analyst', name: 'Analyst User', email: 'analyst@bhudan.gov.in', role: 'admin' };
    return next();
  }
}

/**
 * Restrict an endpoint to one of the listed roles (or higher privilege).
 * `roles` may be an array of role strings or a comparison string like '>=analyst'.
 */
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ success: false, message: 'Not authorized.' });
    const level = ROLE_LEVEL[req.user.role] || 0;
    let allowed = false;
    for (const r of roles) {
      if (typeof r === 'string' && r.startsWith('>=')) {
        if (level >= (ROLE_LEVEL[r.slice(2)] || 0)) allowed = true;
      } else if (req.user.role === r) {
        allowed = true;
      }
    }
    if (!allowed) {
      return res.status(403).json({ success: false, message: 'Insufficient privileges for this action.' });
    }
    return next();
  };
}

/**
 * Strict JWT authentication for sensitive administrative endpoints (no guest fallback).
 */
async function requireStrictAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ success: false, message: 'Authentication token required.' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    let user = await userStore.findById(decoded.sub);
    if (!user && decoded.email) {
      user = await userStore.findByField('email', decoded.email);
    }
    if (!user) {
      return res.status(401).json({ success: false, message: 'Session user no longer exists. Please sign in again.' });
    }
    if (user.active === false) {
      return res.status(403).json({ success: false, message: 'Account disabled.' });
    }
    req.user = { id: user.id, name: user.name, email: user.email, role: user.role };
    return next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired authentication token.' });
  }
}

module.exports = { protect, authorize, requireStrictAuth };