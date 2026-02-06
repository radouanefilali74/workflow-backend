// WorkflowAgent - Generates and validates workflows
// Rule 3: Only generates & validates, cannot execute

import { v4 as uuidv4 } from 'uuid';
import { PrismaClient, WorkflowStatus, WorkflowType, UserRole } from '@prisma/client';
import { LogicJson, validateLogicJson } from '../models/LogicJson.js';
import { ValidationService, ValidationResult } from '../services/ValidationService.js';
import { getAIService, WorkflowIntent } from '../services/ai/index.js';
import { logger } from '../utils/logger.js';

// ============================================
// Types
// ============================================

export interface GenerateWorkflowRequest {
    description: string;
    userRole: 'admin' | 'agent' | 'customer';
    userId: string;
    context?: Record<string, unknown>;
}

export interface GenerateWorkflowResult {
    success: boolean;
    workflowId?: string;
    workflow?: LogicJson;
    validation?: ValidationResult;
    error?: string;
    duration: number;
    confidence?: number;
}

export interface AuditEntry {
    userId: string;
    userRole: string;
    agent: 'WORKFLOW_AGENT';
    operation: string;
    input: unknown;
    output?: unknown;
    status: 'success' | 'error';
    duration: number;
    error?: string;
}

// ============================================
// WorkflowAgent Class
// ============================================

export class WorkflowAgent {
    private prisma: PrismaClient;

    constructor(prisma: PrismaClient) {
        this.prisma = prisma;
    }

    // Main generation method
    async generate(request: GenerateWorkflowRequest): Promise<GenerateWorkflowResult> {
        const startTime = Date.now();

        logger.info(`WorkflowAgent: Generating workflow for user ${request.userId}`);

        // Check user role - only admins can create workflows
        if (request.userRole !== 'admin') {
            await this.audit({
                userId: request.userId,
                userRole: request.userRole,
                agent: 'WORKFLOW_AGENT',
                operation: 'generate',
                input: { description: request.description },
                status: 'error',
                duration: Date.now() - startTime,
                error: 'Insufficient permissions',
            });

            return {
                success: false,
                error: 'Only admins can create workflows',
                duration: Date.now() - startTime,
            };
        }

        try {
            // Step 1: Generate workflow using Claude
            const intent: WorkflowIntent = {
                description: request.description,
                userRole: request.userRole,
                context: request.context,
            };

            const aiService = getAIService();
            const generationResult = await aiService.generateWorkflow(intent);

            if (!generationResult.success || !generationResult.data) {
                throw new Error(generationResult.error || 'Failed to generate workflow');
            }

            const workflow = generationResult.data;

            // Step 2: Validate through all 6 layers
            const validationResult = await ValidationService.validate(workflow);

            if (!validationResult.valid) {
                logger.warn(`Workflow validation failed at layer ${validationResult.layersPassed + 1}`);

                await this.audit({
                    userId: request.userId,
                    userRole: request.userRole,
                    agent: 'WORKFLOW_AGENT',
                    operation: 'generate',
                    input: { description: request.description },
                    output: { validation: validationResult },
                    status: 'error',
                    duration: Date.now() - startTime,
                    error: `Validation failed: ${validationResult.errors.map(e => e.message).join(', ')}`,
                });

                return {
                    success: false,
                    workflow,
                    validation: validationResult,
                    error: `Validation failed at layer ${validationResult.layersPassed + 1}`,
                    duration: Date.now() - startTime,
                    confidence: generationResult.confidence,
                };
            }

            // Step 3: Save to database
            const workflowId = await this.saveWorkflow(workflow, request.userId);

            // Step 4: Audit success
            await this.audit({
                userId: request.userId,
                userRole: request.userRole,
                agent: 'WORKFLOW_AGENT',
                operation: 'generate',
                input: { description: request.description },
                output: { workflowId, validation: validationResult },
                status: 'success',
                duration: Date.now() - startTime,
            });

            logger.info(`WorkflowAgent: Successfully generated workflow ${workflowId}`);

            return {
                success: true,
                workflowId,
                workflow,
                validation: validationResult,
                duration: Date.now() - startTime,
                confidence: generationResult.confidence,
            };

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            logger.error(`WorkflowAgent: Generation failed - ${message}`);

            await this.audit({
                userId: request.userId,
                userRole: request.userRole,
                agent: 'WORKFLOW_AGENT',
                operation: 'generate',
                input: { description: request.description },
                status: 'error',
                duration: Date.now() - startTime,
                error: message,
            });

            return {
                success: false,
                error: message,
                duration: Date.now() - startTime,
            };
        }
    }

    // Get workflow by ID
    async getWorkflow(workflowId: string): Promise<LogicJson | null> {
        const workflow = await this.prisma.workflow.findUnique({
            where: { id: workflowId },
        });

        if (!workflow) {
            return null;
        }

        return workflow.logicJson as unknown as LogicJson;
    }

    // List workflows for a user
    async listWorkflows(userId: string, role: string): Promise<any[]> {
        const where = role === 'admin'
            ? {}
            : { createdBy: userId };

        return this.prisma.workflow.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                name: true,
                description: true,
                status: true,
                createdAt: true,
                updatedAt: true,
            },
        });
    }

    // Update an existing workflow
    async update(workflowId: string, workflow: LogicJson, userId: string, userRole: string): Promise<GenerateWorkflowResult> {
        const startTime = Date.now();
        logger.info(`WorkflowAgent: Updating workflow ${workflowId} for user ${userId}`);

        // Check if workflow exists and user has access
        const existing = await this.prisma.workflow.findUnique({
            where: { id: workflowId }
        });

        if (!existing) {
            return {
                success: false,
                error: 'Workflow not found',
                duration: Date.now() - startTime,
            };
        }

        if (userRole !== 'admin' && existing.createdBy !== userId) {
            return {
                success: false,
                error: 'Insufficient permissions to update this workflow',
                duration: Date.now() - startTime,
            };
        }

        try {
            // Step 1: Validate through all 6 layers
            const validationResult = await ValidationService.validate(workflow);

            if (!validationResult.valid) {
                await this.audit({
                    userId,
                    userRole,
                    agent: 'WORKFLOW_AGENT',
                    operation: 'update',
                    input: { workflowId, workflow },
                    output: { validation: validationResult },
                    status: 'error',
                    duration: Date.now() - startTime,
                    error: `Validation failed: ${validationResult.errors.map(e => e.message).join(', ')}`,
                });

                return {
                    success: false,
                    workflow,
                    validation: validationResult,
                    error: `Validation failed at layer ${validationResult.layersPassed + 1}`,
                    duration: Date.now() - startTime,
                };
            }

            // Step 2: Update in database
            await this.prisma.workflow.update({
                where: { id: workflowId },
                data: {
                    name: workflow.name,
                    description: workflow.description || null,
                    version: workflow.version,
                    type: this.mapWorkflowType(workflow.type),
                    logicJson: workflow as any,
                },
            });

            // Step 3: Audit success
            await this.audit({
                userId,
                userRole,
                agent: 'WORKFLOW_AGENT',
                operation: 'update',
                input: { workflowId, workflow },
                output: { success: true },
                status: 'success',
                duration: Date.now() - startTime,
            });

            return {
                success: true,
                workflowId,
                workflow,
                validation: validationResult,
                duration: Date.now() - startTime,
            };

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            logger.error(`WorkflowAgent: Update failed - ${message}`);
            return {
                success: false,
                error: message,
                duration: Date.now() - startTime,
            };
        }
    }

    // Validate an existing workflow
    async validateWorkflow(workflowId: string): Promise<ValidationResult> {
        const workflow = await this.getWorkflow(workflowId);
        if (!workflow) {
            return {
                valid: false,
                errors: [{ layer: 0, layerName: 'Pre-check', code: 'NOT_FOUND', message: 'Workflow not found' }],
                duration: 0,
                layersPassed: 0,
            };
        }

        return ValidationService.validate(workflow);
    }

    // Private: Save workflow to database
    private async saveWorkflow(workflow: LogicJson, userId: string): Promise<string> {
        const id = uuidv4();

        await this.prisma.workflow.create({
            data: {
                id,
                name: workflow.name,
                description: workflow.description || null,
                version: workflow.version,
                type: this.mapWorkflowType(workflow.type),
                status: WorkflowStatus.DRAFT,
                logicJson: workflow as any,
                createdBy: userId,
            },
        });

        return id;
    }

    // Private: Map workflow type to Prisma enum
    private mapWorkflowType(type: string): WorkflowType {
        switch (type) {
            case 'parallel': return WorkflowType.PARALLEL;
            case 'conditional': return WorkflowType.CONDITIONAL;
            default: return WorkflowType.SEQUENTIAL;
        }
    }

    // Private: Create audit log entry
    private async audit(entry: AuditEntry): Promise<void> {
        try {
            await this.prisma.auditLog.create({
                data: {
                    userId: entry.userId,
                    userRole: entry.userRole.toUpperCase() as UserRole,
                    agent: 'WORKFLOW_AGENT',
                    operation: entry.operation,
                    resource: 'workflow',
                    input: entry.input as any,
                    output: entry.output as any,
                    status: entry.status,
                    duration: entry.duration,
                    error: entry.error,
                },
            });
        } catch (error) {
            logger.error(`Failed to create audit log: ${error}`);
        }
    }
}
