// Auth Controller - Authentication routes
import { Router, Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { generateToken, authenticate, AuthenticatedRequest } from '../middleware/auth.js';
import { logger } from '../utils/logger.js';

// ============================================
// Request Validation Schemas
// ============================================

const RegisterSchema = z.object({
    email: z.string().email('Invalid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    name: z.string().min(2, 'Name must be at least 2 characters'),
    role: z.enum(['admin', 'agent', 'customer']).optional(),
});

const LoginSchema = z.object({
    email: z.string().email('Invalid email address'),
    password: z.string().min(1, 'Password is required'),
});

// ============================================
// Create Router
// ============================================

export function createAuthRouter(prisma: PrismaClient): Router {
    const router = Router();

    /**
     * POST /api/auth/register
     * Register a new user
     */
    router.post('/register', async (req: Request, res: Response): Promise<void> => {
        try {
            // Validate request body
            const validation = RegisterSchema.safeParse(req.body);
            if (!validation.success) {
                res.status(400).json({
                    error: 'Validation failed',
                    details: validation.error.errors,
                });
                return;
            }

            const { email, password, name, role } = validation.data;

            // Check if user exists
            const existingUser = await prisma.user.findUnique({
                where: { email },
            });

            if (existingUser) {
                res.status(409).json({
                    error: 'Conflict',
                    message: 'User with this email already exists',
                });
                return;
            }

            // Hash password
            const hashedPassword = await bcrypt.hash(password, 12);

            // Create user
            const user = await prisma.user.create({
                data: {
                    email,
                    password: hashedPassword,
                    name,
                    role: (role?.toUpperCase() || 'CUSTOMER') as 'ADMIN' | 'AGENT' | 'CUSTOMER',
                },
                select: {
                    id: true,
                    email: true,
                    name: true,
                    role: true,
                    createdAt: true,
                },
            });

            // Generate token
            const token = generateToken({
                userId: user.id,
                email: user.email,
                role: user.role.toLowerCase() as 'admin' | 'agent' | 'customer',
            });

            logger.info(`User registered: ${user.email}`);

            res.status(201).json({
                success: true,
                user: {
                    id: user.id,
                    email: user.email,
                    name: user.name,
                    role: user.role.toLowerCase(),
                },
                token,
            });

        } catch (error) {
            logger.error(`Registration error: ${error}`);
            res.status(500).json({
                error: 'Internal server error',
                message: 'Failed to register user',
            });
        }
    });

    /**
     * POST /api/auth/login
     * Authenticate user and get token
     */
    router.post('/login', async (req: Request, res: Response): Promise<void> => {
        try {
            // Validate request body
            const validation = LoginSchema.safeParse(req.body);
            if (!validation.success) {
                res.status(400).json({
                    error: 'Validation failed',
                    details: validation.error.errors,
                });
                return;
            }

            const { email, password } = validation.data;

            // Find user
            const user = await prisma.user.findUnique({
                where: { email },
            });

            if (!user) {
                res.status(401).json({
                    error: 'Unauthorized',
                    message: 'Invalid email or password',
                });
                return;
            }

            // Verify password
            const isValidPassword = await bcrypt.compare(password, user.password);

            if (!isValidPassword) {
                res.status(401).json({
                    error: 'Unauthorized',
                    message: 'Invalid email or password',
                });
                return;
            }

            // Generate token
            const token = generateToken({
                userId: user.id,
                email: user.email,
                role: user.role.toLowerCase() as 'admin' | 'agent' | 'customer',
            });

            logger.info(`User logged in: ${user.email}`);

            res.json({
                success: true,
                user: {
                    id: user.id,
                    email: user.email,
                    name: user.name,
                    role: user.role.toLowerCase(),
                },
                token,
            });

        } catch (error) {
            logger.error(`Login error: ${error}`);
            res.status(500).json({
                error: 'Internal server error',
                message: 'Failed to authenticate',
            });
        }
    });

    /**
     * GET /api/auth/me
     * Get current user info
     */
    router.get(
        '/me',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                const user = await prisma.user.findUnique({
                    where: { id: req.user!.userId },
                    select: {
                        id: true,
                        email: true,
                        name: true,
                        role: true,
                        createdAt: true,
                        updatedAt: true,
                    },
                });

                if (!user) {
                    res.status(404).json({
                        error: 'Not found',
                        message: 'User not found',
                    });
                    return;
                }

                res.json({
                    success: true,
                    user: {
                        ...user,
                        role: user.role.toLowerCase(),
                    },
                });

            } catch (error) {
                logger.error(`Get user error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: 'Failed to get user info',
                });
            }
        }
    );

    /**
     * POST /api/auth/refresh
     * Refresh JWT token
     */
    router.post(
        '/refresh',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                // Generate new token
                const token = generateToken({
                    userId: req.user!.userId,
                    email: req.user!.email,
                    role: req.user!.role,
                });

                res.json({
                    success: true,
                    token,
                });

            } catch (error) {
                logger.error(`Token refresh error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: 'Failed to refresh token',
                });
            }
        }
    );

    return router;
}
