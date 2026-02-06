// Workflow Controller - Express routes for workflow management
// Implements all required API endpoints

import { Router, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { WorkflowAgent } from '../agents/WorkflowAgent.js';
import { FormAgent } from '../agents/FormAgent.js';
import { ExecutionAgent } from '../agents/ExecutionAgent.js';
import { authenticate, authorize, AuthenticatedRequest, adminOnly, sanitizeError } from '../middleware/auth.js';
import { logger } from '../utils/logger.js';

// ============================================
// Request Validation Schemas
// ============================================

const GenerateWorkflowSchema = z.object({
    description: z.string().min(10, 'Description must be at least 10 characters'),
    context: z.record(z.unknown()).optional(),
});

const ExecuteWorkflowSchema = z.object({
    inputs: z.record(z.unknown()).optional(),
});

const SubmitFormSchema = z.object({
    formData: z.record(z.unknown()),
});

// ============================================
// Create Router
// ============================================

export function createWorkflowRouter(prisma: PrismaClient): Router {
    const router = Router();

    // Initialize agents
    const workflowAgent = new WorkflowAgent(prisma);
    const formAgent = new FormAgent(prisma);
    const executionAgent = new ExecutionAgent(prisma);

    // ==========================================
    // WORKFLOW ROUTES
    // ==========================================

    /**
     * POST /api/workflows/generate
     * Generate a new workflow from description
     * Requires: admin role
     */
    router.post(
        '/generate',
        authenticate,
        adminOnly,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                // Validate request body
                const validation = GenerateWorkflowSchema.safeParse(req.body);
                if (!validation.success) {
                    res.status(400).json({
                        error: 'Validation failed',
                        details: validation.error.errors,
                    });
                    return;
                }

                const { description, context } = validation.data;

                logger.info(`Generating workflow for user ${req.user!.userId}`);

                // Generate workflow
                const result = await workflowAgent.generate({
                    description,
                    userRole: req.user!.role,
                    userId: req.user!.userId,
                    context,
                });

                if (!result.success) {
                    res.status(422).json({
                        error: 'Workflow generation failed',
                        message: result.error,
                        validation: result.validation,
                    });
                    return;
                }

                // Generate forms for the workflow
                let forms: any[] = [];
                if (result.workflowId) {
                    const formResult = await formAgent.generateForWorkflow({
                        workflowId: result.workflowId,
                        userRole: req.user!.role,
                        userId: req.user!.userId,
                    });
                    forms = formResult.forms;
                }

                res.status(201).json({
                    success: true,
                    workflowId: result.workflowId,
                    workflow: result.workflow,
                    forms,
                    validation: result.validation,
                    confidence: result.confidence,
                    duration: result.duration,
                });

            } catch (error) {
                logger.error(`Workflow generation error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    /**
     * GET /api/workflows
     * List all workflows (filtered by role)
     */
    router.get(
        '/',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                const workflows = await workflowAgent.listWorkflows(
                    req.user!.userId,
                    req.user!.role
                );

                res.json({
                    success: true,
                    workflows,
                    count: workflows.length,
                });

            } catch (error) {
                logger.error(`List workflows error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    /**
     * GET /api/workflows/:id
     * Get a specific workflow
     */
    router.get(
        '/:id',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                const workflow = await workflowAgent.getWorkflow(req.params.id as string);

                if (!workflow) {
                    res.status(404).json({
                        error: 'Not found',
                        message: 'Workflow not found',
                    });
                    return;
                }

                // Get forms for this workflow
                const forms = await formAgent.getFormsForWorkflow(
                    req.params.id as string,
                    req.user!.role
                );

                res.json({
                    success: true,
                    workflow,
                    forms,
                });

            } catch (error) {
                logger.error(`Get workflow error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    /**
     * GET /api/workflows/:id/executions
     * Get all executions for a specific workflow
     */
    router.get(
        '/:id/executions',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                const executions = await executionAgent.listExecutionsForWorkflow(req.params.id as string);

                res.json({
                    success: true,
                    executions,
                    count: executions.length,
                });

            } catch (error) {
                logger.error(`List executions error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    /**
     * PUT /api/workflows/:id
     * Update an existing workflow
     */
    router.put(
        '/:id',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                // We use the same LogicJson validation logic but from request body
                const result = await workflowAgent.update(
                    req.params.id as string,
                    req.body,
                    req.user!.userId,
                    req.user!.role
                );

                if (!result.success) {
                    res.status(422).json({
                        error: 'Workflow update failed',
                        message: result.error,
                        validation: result.validation,
                    });
                    return;
                }

                res.json({
                    success: true,
                    workflowId: result.workflowId,
                    workflow: result.workflow,
                    validation: result.validation,
                    duration: result.duration,
                });

            } catch (error) {
                logger.error(`Update workflow error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    /**
     * POST /api/workflows/:id/validate
     * Validate an existing workflow
     */
    router.post(
        '/:id/validate',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                const validation = await workflowAgent.validateWorkflow(req.params.id as string);

                res.json({
                    success: validation.valid,
                    validation,
                });

            } catch (error) {
                logger.error(`Validate workflow error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    /**
     * POST /api/workflows/:id/execute
     * Start executing a workflow
     */
    router.post(
        '/:id/execute',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                // Validate request body
                const validation = ExecuteWorkflowSchema.safeParse(req.body);
                if (!validation.success) {
                    res.status(400).json({
                        error: 'Validation failed',
                        details: validation.error.errors,
                    });
                    return;
                }

                logger.info(`Starting execution for workflow ${req.params.id}`);

                const result = await executionAgent.execute({
                    workflowId: req.params.id as string,
                    userId: req.user!.userId,
                    userRole: req.user!.role,
                    inputs: validation.data.inputs,
                });

                if (!result.success) {
                    res.status(422).json({
                        error: 'Execution failed',
                        message: result.error,
                    });
                    return;
                }

                res.status(201).json({
                    success: true,
                    executionId: result.executionId,
                    status: result.context?.status,
                    currentStep: result.context?.currentStepId,
                    currentForm: result.currentForm,
                    isComplete: result.isComplete,
                });

            } catch (error) {
                logger.error(`Execute workflow error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    // ==========================================
    // EXECUTION ROUTES
    // ==========================================

    /**
     * GET /api/executions/:id
     * Get execution status
     */
    router.get(
        '/executions/:id',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                const execution = await executionAgent.getExecution(req.params.id as string);

                if (!execution) {
                    res.status(404).json({
                        error: 'Not found',
                        message: 'Execution not found',
                    });
                    return;
                }

                // Check user has access
                if (execution.userId !== req.user!.userId && req.user!.role !== 'admin') {
                    res.status(403).json({
                        error: 'Forbidden',
                        message: 'You do not have access to this execution',
                    });
                    return;
                }

                res.json({
                    success: true,
                    execution,
                });

            } catch (error) {
                logger.error(`Get execution error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    /**
     * POST /api/executions/:id/submit
     * Submit form data for an execution
     */
    router.post(
        '/executions/:id/submit',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                // Validate request body
                const validation = SubmitFormSchema.safeParse(req.body);
                if (!validation.success) {
                    res.status(400).json({
                        error: 'Validation failed',
                        details: validation.error.errors,
                    });
                    return;
                }

                logger.info(`Form submitted for execution ${req.params.id}`);

                const result = await executionAgent.submitForm({
                    executionId: req.params.id as string,
                    formData: validation.data.formData,
                    userId: req.user!.userId,
                });

                if (!result.success) {
                    res.status(422).json({
                        error: 'Form submission failed',
                        message: result.error,
                    });
                    return;
                }

                res.json({
                    success: true,
                    executionId: result.executionId,
                    status: result.context?.status,
                    currentStep: result.context?.currentStepId,
                    currentForm: result.currentForm,
                    isComplete: result.isComplete,
                });

            } catch (error) {
                logger.error(`Submit form error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    // ==========================================
    // FORM ROUTES
    // ==========================================

    /**
     * POST /api/workflows/:id/forms
     * Generate forms for a workflow
     */
    router.post(
        '/:id/forms',
        authenticate,
        authorize('admin', 'agent'),
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                const result = await formAgent.generateForWorkflow({
                    workflowId: req.params.id as string,
                    userRole: req.user!.role,
                    userId: req.user!.userId,
                });

                res.json({
                    success: result.success,
                    forms: result.forms,
                    errors: result.errors,
                    duration: result.duration,
                });

            } catch (error) {
                logger.error(`Generate forms error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    /**
     * GET /api/workflows/:id/forms
     * Get all forms for a workflow
     */
    router.get(
        '/:id/forms',
        authenticate,
        async (req: AuthenticatedRequest, res: Response): Promise<void> => {
            try {
                const forms = await formAgent.getFormsForWorkflow(
                    req.params.id as string,
                    req.user!.role
                );

                res.json({
                    success: true,
                    forms,
                    count: forms.length,
                });

            } catch (error) {
                logger.error(`Get forms error: ${error}`);
                res.status(500).json({
                    error: 'Internal server error',
                    message: sanitizeError(error),
                });
            }
        }
    );

    return router;
}
