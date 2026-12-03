import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { isDbConnected } from '../config/db.js';
import { AppError, sendSuccess } from './error.middleware.js';
import User, { USER_ROLES } from '../models/User.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_USERS_FILE = path.resolve(__dirname, '../../data/local-users.json');

function sanitizeLocalUser(user) {
  if (!user) return null;
  const { passwordHash, ...safeUser } = user;
  return safeUser;
}

async function readLocalUsers() {
  if (!fs.existsSync(LOCAL_USERS_FILE)) {
    fs.mkdirSync(path.dirname(LOCAL_USERS_FILE), { recursive: true });
    const now = new Date().toISOString();
    const seeded = [
      {
        _id: '65f000000000000000000099',
        name: 'Demo Rider',
        email: 'rider@rapido.local',
        phone: '9000000099',
        passwordHash: await User.hashPassword('Rider@123'),
        role: 'RIDER',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: '65f000000000000000000101',
        name: 'Captain Arjun',
        email: 'captain1@rapido.local',
        phone: '9000000001',
        passwordHash: await User.hashPassword('Captain@123'),
        role: 'CAPTAIN',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        _id: '65f000000000000000000000',
        name: 'Rapido Admin',
        email: 'admin@rapido.local',
        phone: '9000000000',
        passwordHash: await User.hashPassword('Admin@123'),
        role: 'ADMIN',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ];
    fs.writeFileSync(LOCAL_USERS_FILE, JSON.stringify(seeded, null, 2), 'utf8');
    return seeded;
  }

  try {
    const raw = fs.readFileSync(LOCAL_USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    const now = new Date().toISOString();
    const quickAccounts = [
      { _id: '65f000000000000000000301', name: 'Rider', email: 'rider', phone: '9000000301', plain: 'rider', role: 'RIDER' },
      { _id: '65f000000000000000000302', name: 'Captain', email: 'captain', phone: '9000000302', plain: 'captain', role: 'CAPTAIN' },
      { _id: '65f000000000000000000303', name: 'Admin', email: 'admin', phone: '9000000303', plain: 'admin', role: 'ADMIN' },
    ];
    let changed = false;
    for (const acc of quickAccounts) {
      if (!list.some((u) => u.email === acc.email)) {
        list.push({
          _id: acc._id,
          name: acc.name,
          email: acc.email,
          phone: acc.phone,
          passwordHash: await User.hashPassword(acc.plain),
          role: acc.role,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });
        changed = true;
      }
    }
    if (changed) writeLocalUsers(list);
    return list;
  } catch {
    return [];
  }
}

function writeLocalUsers(users) {
  fs.mkdirSync(path.dirname(LOCAL_USERS_FILE), { recursive: true });
  fs.writeFileSync(LOCAL_USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
}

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
      const localUsers = await readLocalUsers();
      const matched = localUsers.find((u) => String(u._id) === String(decoded.sub));
      if (matched) {
        if (!matched.isActive) {
          return next(new AppError(401, 'UNAUTHORIZED', 'User account is inactive'));
        }
        req.user = sanitizeLocalUser(matched);
      } else {
        req.user = { _id: decoded.sub, role: decoded.role, email: decoded.email, isActive: true };
      }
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

      if (!isDbConnected()) {
        if (env.nodeEnv === 'production') {
          throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for registration');
        }
        const normalizedEmail = String(email).toLowerCase().trim();
        const normalizedPhone = String(phone).trim();
        const users = await readLocalUsers();
        const duplicate = users.find(
          (u) => u.email === normalizedEmail || u.phone === normalizedPhone
        );
        if (duplicate) {
          throw new AppError(409, 'DUPLICATE_ENTRY', 'An account with this email or phone already exists');
        }

        const now = new Date().toISOString();
        const newUser = {
          _id: String(new mongoose.Types.ObjectId()),
          name: String(name).trim(),
          email: normalizedEmail,
          phone: normalizedPhone,
          passwordHash: await User.hashPassword(password),
          role,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };
        users.push(newUser);
        writeLocalUsers(users);
        const token = signToken(newUser);
        return sendSuccess(res, { user: sanitizeLocalUser(newUser), token }, 'User registered successfully (local DB)', 201);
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
      const { email, password } = req.body || {};
      if (!email || !password) {
        throw new AppError(400, 'VALIDATION_ERROR', 'email and password are required');
      }

      if (!isDbConnected()) {
        if (env.nodeEnv === 'production') {
          throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for login');
        }
        const normalizedEmail = String(email).toLowerCase().trim();
        const users = await readLocalUsers();
        const localUser = users.find((u) => u.email === normalizedEmail);
        if (!localUser || !(await bcrypt.compare(password, localUser.passwordHash))) {
          throw new AppError(401, 'UNAUTHORIZED', 'Invalid email or password');
        }
        if (!localUser.isActive) {
          throw new AppError(403, 'FORBIDDEN', 'Account is deactivated');
        }
        const token = signToken(localUser);
        return sendSuccess(res, { user: sanitizeLocalUser(localUser), token }, 'Login successful (local DB)');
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
