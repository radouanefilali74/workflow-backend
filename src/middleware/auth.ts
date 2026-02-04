// Authentication Middleware - JWT and Role-based Access Control
// Rule 9: Security First

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { logger } from '../utils/logger.js';

// ============================================
// Types
// ============================================

export interface JwtPayload {
    userId: string;
    email: string;
    role: 'admin' | 'agent' | 'customer';
    iat?: number;
    exp?: number;
}

export interface AuthenticatedRequest extends Request {
    user?: JwtPayload;
}

// ============================================
// JWT Configuration
// ============================================

const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key-change-in-production';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';

// ============================================
// Token Generation
// ============================================

export function generateToken(payload: Omit<JwtPayload, 'iat' | 'exp'>): string {
    return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

export function verifyToken(token: string): JwtPayload | null {
    try {
        return jwt.verify(token, JWT_SECRET) as JwtPayload;
    } catch (error) {
        return null;
    }
}

// ============================================
// Authentication Middleware
// ============================================

export function authenticate(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
): void {
    try {
        // Get token from header
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            res.status(401).json({
                error: 'Authentication required',
                message: 'No valid authorization header found',
            });
            return;
        }

        const token = authHeader.substring(7); // Remove 'Bearer '

        // Verify token
        const payload = verifyToken(token);

        if (!payload) {
            res.status(401).json({
                error: 'Invalid token',
                message: 'Token is invalid or expired',
            });
            return;
        }

        // Attach user to request
        req.user = payload;

        logger.debug(`Authenticated user: ${payload.userId} (${payload.role})`);
        next();

    } catch (error) {
        logger.error(`Authentication error: ${error}`);
        res.status(401).json({
            error: 'Authentication failed',
            message: 'An error occurred during authentication',
        });
    }
}

// ============================================
// Authorization Middleware (Role-based)
// ============================================

export function authorize(...allowedRoles: string[]) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
        if (!req.user) {
            res.status(401).json({
                error: 'Authentication required',
                message: 'You must be logged in to access this resource',
            });
            return;
        }

        const userRole = req.user.role;

        // Role hierarchy: admin > agent > customer
        const roleHierarchy: Record<string, number> = {
            admin: 3,
            agent: 2,
            customer: 1,
        };

        // Check if user's role is in allowed roles or higher
        const userLevel = roleHierarchy[userRole] || 0;
        const minRequiredLevel = Math.min(...allowedRoles.map(r => roleHierarchy[r] || 0));

        if (userLevel < minRequiredLevel && !allowedRoles.includes(userRole)) {
            logger.warn(`Access denied for user ${req.user.userId} (${userRole}) to resource requiring ${allowedRoles.join(' or ')}`);

            res.status(403).json({
                error: 'Forbidden',
                message: 'You do not have permission to access this resource',
                required: allowedRoles,
                current: userRole,
            });
            return;
        }

        next();
    };
}

// ============================================
// Admin-only Middleware
// ============================================

export const adminOnly = authorize('admin');

// ============================================
// Agent or higher Middleware
// ============================================

export const agentOrHigher = authorize('admin', 'agent');

// ============================================
// Optional Authentication (for public routes that benefit from auth)
// ============================================

export function optionalAuth(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
): void {
    const authHeader = req.headers.authorization;

    if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.substring(7);
        const payload = verifyToken(token);

        if (payload) {
            req.user = payload;
        }
    }

    next();
}

// ============================================
// Sanitize Error Messages (Rule 9)
// ============================================

export function sanitizeError(error: unknown): string {
    if (error instanceof Error) {
        // Remove sensitive information from error messages
        const message = error.message
            .replace(/password|secret|key|token/gi, '[REDACTED]')
            .replace(/\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+/g, '/[PATH]'); // Remove paths

        // Don't expose stack traces in production
        if (process.env.NODE_ENV === 'production') {
            return message.split('\n')[0]; // Only first line
        }

        return message;
    }

    return 'An unexpected error occurred';
}
