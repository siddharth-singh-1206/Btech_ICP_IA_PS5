import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { isDbConnected } from '../config/db.js';
import { AppError, sendSuccess } from './error.middleware.js';
import User, { USER_ROLES } from '../models/User.js';

export function signToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
      email: user.email,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret);
}

export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!token) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required'));
    }

    const decoded = verifyToken(token);
    if (isDbConnected()) {
      const user = await User.findById(decoded.sub);

      if (!user || !user.isActive) {
        return next(new AppError(401, 'UNAUTHORIZED', 'User account not found or inactive'));
      }

      req.user = user;
    } else if (env.nodeEnv !== 'production') {
      req.user = { _id: decoded.sub, role: decoded.role, email: decoded.email, isActive: true };
    } else {
      return next(new AppError(503, 'DB_UNAVAILABLE', 'Database connection is unavailable'));
    }
    next();
  } catch (err) {
    next(new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token'));
  }
}

export function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          403,
          'FORBIDDEN',
          `Role ${req.user.role} is not permitted to access this resource`
        )
      );
    }
    next();
  };
}

export function createAuthRouter() {
  const router = Router();

  router.post('/register', async (req, res, next) => {
    try {
      if (!isDbConnected()) {
        throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for registration');
      }
      const { name, email, phone, password, role = 'RIDER' } = req.body || {};
      if (!name || !email || !phone || !password) {
        throw new AppError(400, 'VALIDATION_ERROR', 'name, email, phone, and password are required');
      }
      if (typeof password !== 'string' || password.length < 6) {
        throw new AppError(400, 'VALIDATION_ERROR', 'password must be at least 6 characters');
      }
      if (!USER_ROLES.includes(role) || role === 'ADMIN') {
        throw new AppError(400, 'VALIDATION_ERROR', 'role must be RIDER or CAPTAIN');
      }

      const passwordHash = await User.hashPassword(password);
      const user = await User.create({ name, email, phone, passwordHash, role });
      const token = signToken(user);

      return sendSuccess(res, { user, token }, 'User registered successfully', 201);
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      if (!isDbConnected()) {
        throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for login');
      }
      const { email, password } = req.body || {};
      if (!email || !password) {
        throw new AppError(400, 'VALIDATION_ERROR', 'email and password are required');
      }

      const user = await User.findOne({ email: String(email).toLowerCase() }).select('+passwordHash');
      if (!user || !(await user.comparePassword(password))) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
      }
      if (!user.isActive) {
        throw new AppError(403, 'FORBIDDEN', 'Account is deactivated');
      }

      const token = signToken(user);
      return sendSuccess(res, { user, token }, 'Login successful');
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', authenticate, (req, res) => {
    return sendSuccess(res, { user: req.user }, 'Current user');
  });

  return router;
}
