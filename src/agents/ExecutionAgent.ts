// ExecutionAgent - Executes workflows at runtime
// Rule 3: Only executes, cannot generate or modify workflows

import { v4 as uuidv4 } from 'uuid';
import { PrismaClient, ExecutionStatus as PrismaExecutionStatus, UserRole } from '@prisma/client';
import { LogicJson, WorkflowStep } from '../models/LogicJson.js';
import {
    ExecutionContext,
    createExecutionContext,
    updateContextStatus,
    updateCurrentStep,
    addStepResult,
    setPendingForm,
    submitForm as submitFormToContext,
    setVariable,
    setError,
    StepResult,
    FormState,
} from '../models/ExecutionContext.js';
import { FormSchema } from '../models/FormSchema.js';
import { HandlerRegistry } from '../services/HandlerRegistry.js';
import { logger } from '../utils/logger.js';

// ============================================
// Types
// ============================================

export interface StartExecutionRequest {
    workflowId: string;
    userId: string;
    userRole: 'admin' | 'agent' | 'customer';
    inputs?: Record<string, unknown>;
}

export interface ExecutionResult {
    success: boolean;
    executionId?: string;
    context?: ExecutionContext;
    currentForm?: FormSchema;
    error?: string;
    isComplete?: boolean;
}

export interface SubmitFormRequest {
    executionId: string;
    formData: Record<string, unknown>;
    userId: string;
}

// ============================================
// ExecutionAgent Class
// ============================================

export class ExecutionAgent {
    private prisma: PrismaClient;

    constructor(prisma: PrismaClient) {
        this.prisma = prisma;
    }

    // Start a new workflow execution
    async execute(request: StartExecutionRequest): Promise<ExecutionResult> {
        const startTime = Date.now();

        logger.info(`ExecutionAgent: Starting execution for workflow ${request.workflowId}`);

        try {
            // Get workflow from database
            const workflowRecord = await this.prisma.workflow.findUnique({
                where: { id: request.workflowId },
            });

            if (!workflowRecord) {
                return { success: false, error: 'Workflow not found' };
            }

            const workflow = workflowRecord.logicJson as unknown as LogicJson;

            // Create execution context
            const executionId = uuidv4();

            // Ensure userId and userRole are always available in inputs
            const enrichedInputs = {
                userId: request.userId,
                userRole: request.userRole,
                ...request.inputs || {}
            };

            let context = createExecutionContext(
                executionId,
                request.workflowId,
                request.userId,
                request.userRole,
                enrichedInputs
            );

            // Save initial execution state
            await this.saveExecution(context);

            // Start executing from the first step
            context = updateContextStatus(context, 'running');
            context = updateCurrentStep(context, workflow.startStep, 0);

            // Run the execution loop
            const result = await this.runExecutionLoop(context, workflow);

            // Audit
            await this.audit(request.userId, request.userRole, 'execute', {
                workflowId: request.workflowId,
                executionId,
                status: result.context?.status,
                duration: Date.now() - startTime,
            });

            return result;

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            logger.error(`ExecutionAgent: Execution failed - ${message}`);

            return { success: false, error: message };
        }
    }

    // Submit form and continue execution
    async submitForm(request: SubmitFormRequest): Promise<ExecutionResult> {
        logger.info(`ExecutionAgent: Form submitted for execution ${request.executionId}`);

        try {
            // Get current execution state
            const executionRecord = await this.prisma.execution.findUnique({
                where: { id: request.executionId },
            });

            if (!executionRecord) {
                return { success: false, error: 'Execution not found' };
            }

            let context = executionRecord.context as unknown as ExecutionContext;

            if (context.status !== 'waiting_input') {
                return { success: false, error: 'Execution is not waiting for input' };
            }

            // Get workflow
            const workflowRecord = await this.prisma.workflow.findUnique({
                where: { id: context.workflowId },
            });

            if (!workflowRecord) {
                return { success: false, error: 'Workflow not found' };
            }

            const workflow = workflowRecord.logicJson as unknown as LogicJson;

            // Submit form data to context
            context = submitFormToContext(context, request.formData);

            // Save form submission
            if (context.formSubmissions.length > 0) {
                const lastSubmission = context.formSubmissions[context.formSubmissions.length - 1];

                let dbFormId = lastSubmission.formId;
                const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dbFormId);

                if (!isUuid) {
                    const formRecord = await this.prisma.form.findUnique({
                        where: {
                            workflowId_stepId: {
                                workflowId: context.workflowId,
                                stepId: lastSubmission.stepId
                            }
                        }
                    });
                    if (formRecord) {
                        dbFormId = formRecord.id;
                    } else {
                        logger.error(`ExecutionAgent: Could not resolve form DB ID for step ${lastSubmission.stepId} in workflow ${context.workflowId}`);
                        throw new Error(`Could not find form record for step ${lastSubmission.stepId}`);
                    }
                }

                logger.debug(`ExecutionAgent: Verifying existence of execution ${request.executionId} and form ${dbFormId}`);

                const [executionExists, formExists] = await Promise.all([
                    this.prisma.execution.findUnique({ where: { id: request.executionId }, select: { id: true } }),
                    this.prisma.form.findUnique({ where: { id: dbFormId }, select: { id: true } })
                ]);

                if (!executionExists) {
                    logger.error(`ExecutionAgent: FK Error - Execution ${request.executionId} does not exist in DB`);
                }
                if (!formExists) {
                    logger.error(`ExecutionAgent: FK Error - Form ${dbFormId} does not exist in DB`);
                }

                if (!executionExists || !formExists) {
                    throw new Error(`Cannot create form submission: Missing parent record (Execution: ${!!executionExists}, Form: ${!!formExists})`);
                }

                await this.prisma.formSubmission.create({
                    data: {
                        execution: { connect: { id: request.executionId } },
                        form: { connect: { id: dbFormId } },
                        data: request.formData as any,
                        validated: true,
                    },
                });
            }

            // Continue execution from next step
            const currentStep = workflow.steps.find(s => s.id === context.currentStepId);
            if (currentStep?.nextStep) {
                const nextIndex = workflow.steps.findIndex(s => s.id === currentStep.nextStep);
                context = updateCurrentStep(context, currentStep.nextStep, nextIndex);
            } else {
                // Move to next step in sequence
                const nextIndex = context.currentStepIndex + 1;
                if (nextIndex < workflow.steps.length) {
                    context = updateCurrentStep(context, workflow.steps[nextIndex].id, nextIndex);
                }
            }

            // Continue execution loop
            const result = await this.runExecutionLoop(context, workflow);

            // Audit
            await this.audit(request.userId, context.userRole, 'submit_form', {
                executionId: request.executionId,
                formData: Object.keys(request.formData),
            });

            return result;

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            logger.error(`ExecutionAgent: Form submission failed - ${message}`);

            return { success: false, error: message };
        }
    }

    // Get execution status
    async getExecution(executionId: string): Promise<ExecutionContext | null> {
        const execution = await this.prisma.execution.findUnique({
            where: { id: executionId },
            include: {
                stepResults: {
                    orderBy: { createdAt: 'asc' }
                },
                formSubmissions: true,
            },
        });

        if (!execution) {
            return null;
        }

        // Merge DB results into context if needed, but context usually has everything
        return {
            ...(execution.context as unknown as ExecutionContext),
            dbResults: execution.stepResults,
            dbSubmissions: execution.formSubmissions
        } as any;
    }

    // List all executions for a workflow
    async listExecutionsForWorkflow(workflowId: string): Promise<any[]> {
        return this.prisma.execution.findMany({
            where: { workflowId },
            orderBy: { startedAt: 'desc' },
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        email: true
                    }
                },
                stepResults: {
                    orderBy: { createdAt: 'asc' }
                }
            }
        });
    }

    // Main execution loop
    private async runExecutionLoop(
        context: ExecutionContext,
        workflow: LogicJson
    ): Promise<ExecutionResult> {
        const maxIterations = workflow.steps.length * 3; // Prevent infinite loops
        let iterations = 0;

        while (context.status === 'running' && iterations < maxIterations) {
            const currentStep = workflow.steps.find(s => s.id === context.currentStepId);

            if (!currentStep) {
                // No more steps - workflow complete
                context = updateContextStatus(context, 'completed');
                break;
            }

            try {
                // Execute the current step
                const stepResult = await this.executeStep(currentStep, context);
                context = addStepResult(context, stepResult);

                if (stepResult.status === 'failed') {
                    context = setError(context, stepResult.error || 'Step failed', currentStep.id);
                    break;
                }

                // Store step output in variables
                if (stepResult.output) {
                    for (const [key, value] of Object.entries(stepResult.output)) {
                        context = setVariable(context, `${currentStep.id}.${key}`, value);
                    }
                }

                // Check if step requires form input
                if (currentStep.type === 'form') {
                    const formRecord = await this.getFormForStep(context.workflowId, currentStep.id);
                    if (formRecord) {
                        const schema = formRecord.schema as unknown as FormSchema;
                        const formState: FormState = {
                            formId: formRecord.id, // Store the DB UUID
                            stepId: currentStep.id,
                            status: 'displayed',
                            displayedAt: new Date().toISOString(),
                        };
                        context = setPendingForm(context, formState);
                        await this.saveExecution(context);

                        return {
                            success: true,
                            executionId: context.executionId,
                            context,
                            currentForm: schema,
                            isComplete: false,
                        };
                    }
                }

                // Determine next step
                const nextStepId = await this.determineNextStep(currentStep, context, workflow);

                if (nextStepId) {
                    const nextIndex = workflow.steps.findIndex(s => s.id === nextStepId);
                    context = updateCurrentStep(context, nextStepId, nextIndex);
                } else {
                    // No next step - workflow complete
                    context = updateContextStatus(context, 'completed');
                }

            } catch (error) {
                const message = error instanceof Error ? error.message : 'Step execution failed';
                context = setError(context, message, currentStep.id);
                break;
            }

            iterations++;
            await this.saveExecution(context);
        }

        // Save final state
        await this.saveExecution(context);

        return {
            success: context.status === 'completed',
            executionId: context.executionId,
            context,
            isComplete: context.status === 'completed' || context.status === 'failed',
            error: context.error || undefined,
        };
    }

    // Execute a single step
    private async executeStep(step: WorkflowStep, context: ExecutionContext): Promise<StepResult> {
        const startTime = Date.now();

        const result: StepResult = {
            stepId: step.id,
            stepName: step.name,
            status: 'running',
            startTime: new Date().toISOString(),
            input: {},
            retryCount: 0,
        };

        try {
            if (step.type === 'action' && step.handler) {
                // Resolve parameters
                const input = this.resolveParameters(step, context);
                result.input = input;

                // Execute handler with retries
                const maxRetries = step.retry?.maxAttempts || 3;
                let lastError: string | undefined;

                for (let attempt = 0; attempt <= maxRetries; attempt++) {
                    result.retryCount = attempt;

                    const handlerResult = await HandlerRegistry.execute(step.handler, input);

                    if (handlerResult.success) {
                        result.status = 'completed';
                        result.output = handlerResult.data as Record<string, unknown>;
                        result.duration = Date.now() - startTime;
                        result.endTime = new Date().toISOString();
                        return result;
                    }

                    lastError = handlerResult.error;

                    if (attempt < maxRetries) {
                        const delay = (step.retry?.backoffMs || 1000) * Math.pow(step.retry?.backoffMultiplier || 2, attempt);
                        await new Promise(resolve => setTimeout(resolve, delay));
                    }
                }

                result.status = 'failed';
                result.error = lastError;

            } else if (step.type === 'condition') {
                // Condition steps just pass through - branching is handled in determineNextStep
                result.status = 'completed';
                result.output = { evaluated: true };

            } else if (step.type === 'form') {
                // Form steps wait for user input
                result.status = 'completed';
                result.output = { awaitingInput: true };

            } else if (step.type === 'wait') {
                // Wait steps pause execution
                result.status = 'completed';
                result.output = { waited: true };

            } else if (step.type === 'parallel') {
                // Execute parallel steps (simplified - sequential for now)
                result.status = 'completed';
                result.output = { parallelComplete: true };
            }

            result.endTime = new Date().toISOString();
            result.duration = Date.now() - startTime;

        } catch (error) {
            result.status = 'failed';
            result.error = error instanceof Error ? error.message : 'Unknown error';
            result.endTime = new Date().toISOString();
            result.duration = Date.now() - startTime;
        }

        // Save step result to database
        await this.prisma.stepResult.create({
            data: {
                executionId: context.executionId,
                stepId: result.stepId,
                status: result.status,
                input: result.input as any,
                output: result.output as any,
                error: result.error,
                duration: result.duration,
            },
        });

        return result;
    }

    // Resolve step parameters from context
    private resolveParameters(step: WorkflowStep, context: ExecutionContext): Record<string, unknown> {
        const resolved: Record<string, unknown> = {};

        if (!step.parameters) {
            return resolved;
        }

        for (const param of step.parameters) {
            switch (param.source) {
                case 'literal':
                    resolved[param.name] = param.value;
                    break;
                case 'context':
                    // Use param.value as the context path (e.g., "checkCredit.data.score")
                    resolved[param.name] = this.getValueFromContext(String(param.value), context);
                    break;
                case 'input':
                    resolved[param.name] = context.inputs[param.name] ?? this.getValueFromContext(param.name, context);
                    break;
                case 'previous_step':
                    if (param.stepRef) {
                        // Use "{stepRef}.{param.value}" or "{stepRef}.{param.name}" as the key
                        const valueKey = param.value ? String(param.value) : param.name;
                        resolved[param.name] = context.variables[`${param.stepRef}.${valueKey}`];
                    } else {
                        resolved[param.name] = this.getValueFromContext(param.name, context);
                    }
                    break;
            }
        }

        return resolved;
    }

    // Helper to find a value in context with fallback logic
    // Supports dot-notation paths like "inputs.userId" or "checkCredit.data.score"
    private getValueFromContext(field: string, context: ExecutionContext): any {
        console.log(`[getValueFromContext] Looking up field: "${field}"`);
        console.log(`[getValueFromContext] context.variables:`, JSON.stringify(context.variables, null, 2));
        console.log(`[getValueFromContext] context.stepResults:`, JSON.stringify(context.stepResults.map(r => ({ stepId: r.stepId, outputKeys: r.output ? Object.keys(r.output as object) : [], output: r.output })), null, 2));

        // Handle dot-notation paths
        const parts = field.split('.');

        // Special case: path starts with "inputs."
        if (parts[0] === 'inputs' && parts.length > 1) {
            const inputKey = parts.slice(1).join('.');
            const value = this.navigatePath(context.inputs, inputKey);
            if (value !== undefined) return value;
        }

        // Check if referencing a step result like "stepId.data.fieldName"
        if (parts.length >= 2) {
            const stepId = parts[0];
            const restPath = parts.slice(1).join('.');

            // First try the variables with the full path
            const fullPathValue = context.variables[field];
            if (fullPathValue !== undefined) return fullPathValue;

            // Check if step result exists and navigate into it
            const stepResult = context.stepResults.find(r => r.stepId === stepId);
            if (stepResult && stepResult.output) {
                const value = this.navigatePath(stepResult.output as Record<string, unknown>, restPath);
                if (value !== undefined) return value;

                // FALLBACK: If path is "stepId.data.fieldName", also try "stepId.fieldName"
                // This handles the mismatch where AI generates "checkCredit.data.score" 
                // but the handler output is { score: 656 } (no .data wrapper)
                if (parts[1] === 'data' && parts.length > 2) {
                    const pathWithoutData = parts.slice(2).join('.');
                    console.log(`[getValueFromContext] Trying fallback without .data: "${pathWithoutData}"`);
                    const fallbackValue = this.navigatePath(stepResult.output as Record<string, unknown>, pathWithoutData);
                    if (fallbackValue !== undefined) return fallbackValue;
                }
            }

            // Also check variables for step-prefixed keys
            const stepPrefixed = context.variables[`${stepId}.${restPath}`];
            if (stepPrefixed !== undefined) return stepPrefixed;

            // FALLBACK: Try without .data in variables too
            if (parts[1] === 'data' && parts.length > 2) {
                const pathWithoutData = `${stepId}.${parts.slice(2).join('.')}`;
                console.log(`[getValueFromContext] Trying variable fallback: "${pathWithoutData}"`);
                const fallbackVarValue = context.variables[pathWithoutData];
                if (fallbackVarValue !== undefined) return fallbackVarValue;
            }
        }

        // 1. Exact match in variables
        if (context.variables[field] !== undefined) return context.variables[field];

        // 2. Exact match in inputs
        if (context.inputs[field] !== undefined) return context.inputs[field];

        // 3. Check if this is a top-level context property (e.g., "userId", "userRole")
        if (field === 'userId') return context.userId;
        if (field === 'userRole') return context.userRole;
        if (field === 'executionId') return context.executionId;
        if (field === 'workflowId') return context.workflowId;

        // 4. Search for prefixed variable (e.g. "step1.score" when field is "score")
        // Check stepPath in reverse to get the most recent one
        for (let i = context.stepPath.length - 1; i >= 0; i--) {
            const stepId = context.stepPath[i];
            const prefixedKey = `${stepId}.${field}`;
            if (context.variables[prefixedKey] !== undefined) {
                return context.variables[prefixedKey];
            }
        }

        // 5. Case-insensitive or common alias check (Optional/Future)
        // For example if looking for "creditScore" but only "score" exists
        const scoreAliases = ['score', 'creditScore', 'credit_score'];
        if (scoreAliases.includes(field)) {
            for (const alias of scoreAliases) {
                if (alias === field) continue;
                const result = this.getValueFromContext(alias, context);
                if (result !== undefined) return result;
            }
        }

        return undefined;
    }

    // Navigate a dot-notation path through an object
    private navigatePath(obj: Record<string, unknown>, path: string): unknown {
        if (!obj || typeof obj !== 'object') return undefined;

        const parts = path.split('.');
        let current: any = obj;

        for (const part of parts) {
            if (current === null || current === undefined) return undefined;
            if (typeof current !== 'object') return undefined;
            current = current[part];
        }

        return current;
    }

    // Determine next step based on current step type
    private async determineNextStep(
        step: WorkflowStep,
        context: ExecutionContext,
        workflow: LogicJson
    ): Promise<string | null> {
        if (step.type === 'condition' && step.condition) {
            // Evaluate condition
            const fieldValue = this.getValueFromContext(step.condition.field, context);
            console.log("fieldValue", fieldValue);
            const conditionMet = this.evaluateCondition(fieldValue, step.condition.operator, step.condition.value);
            console.log("conditionMet", conditionMet, step.condition.field, step.condition.operator, step.condition.value);
            return conditionMet ? (step.onTrue || null) : (step.onFalse || null);
        }

        // Default: use nextStep or next in sequence
        if (step.nextStep) {
            return step.nextStep;
        }

        // Move to next step in array
        const currentIndex = workflow.steps.findIndex(s => s.id === step.id);
        if (currentIndex >= 0 && currentIndex < workflow.steps.length - 1) {
            return workflow.steps[currentIndex + 1].id;
        }

        return null;
    }

    // Evaluate a condition
    private evaluateCondition(value: unknown, operator: string, compareValue: unknown): boolean {
        switch (operator) {
            case 'eq': return value === compareValue;
            case 'ne': return value !== compareValue;
            case 'gt': return Number(value) > Number(compareValue);
            case 'gte': return Number(value) >= Number(compareValue);
            case 'lt': return Number(value) < Number(compareValue);
            case 'lte': return Number(value) <= Number(compareValue);
            case 'contains': return String(value).includes(String(compareValue));
            case 'exists': return value !== undefined && value !== null;
            default: return false;
        }
    }

    // Get form for a step (returns full DB record)
    private async getFormForStep(workflowId: string, stepId: string) {
        return this.prisma.form.findUnique({
            where: {
                workflowId_stepId: { workflowId, stepId },
            },
        });
    }

    // Save execution state
    private async saveExecution(context: ExecutionContext): Promise<void> {
        const status = this.mapStatus(context.status);

        await this.prisma.execution.upsert({
            where: { id: context.executionId },
            create: {
                id: context.executionId,
                workflowId: context.workflowId,
                userId: context.userId,
                status,
                currentStepId: context.currentStepId,
                context: context as any,
                startedAt: new Date(context.startedAt),
                completedAt: context.completedAt ? new Date(context.completedAt) : null,
                error: context.error,
            },
            update: {
                status,
                currentStepId: context.currentStepId,
                context: context as any,
                completedAt: context.completedAt ? new Date(context.completedAt) : null,
                error: context.error,
            },
        });
    }

    // Map status to Prisma enum
    private mapStatus(status: string): PrismaExecutionStatus {
        const map: Record<string, PrismaExecutionStatus> = {
            'pending': PrismaExecutionStatus.PENDING,
            'running': PrismaExecutionStatus.RUNNING,
            'waiting_input': PrismaExecutionStatus.WAITING_INPUT,
            'completed': PrismaExecutionStatus.COMPLETED,
            'failed': PrismaExecutionStatus.FAILED,
            'cancelled': PrismaExecutionStatus.CANCELLED,
            'timeout': PrismaExecutionStatus.FAILED,
        };
        return map[status] || PrismaExecutionStatus.PENDING;
    }

    // Audit logging
    private async audit(userId: string, userRole: string, operation: string, data: any): Promise<void> {
        try {
            await this.prisma.auditLog.create({
                data: {
                    userId,
                    userRole: userRole.toUpperCase() as UserRole,
                    agent: 'EXECUTION_AGENT',
                    operation,
                    resource: 'execution',
                    input: data,
                    status: 'success',
                    duration: 0,
                },
            });
        } catch (error) {
            logger.error(`Failed to create audit log: ${error}`);
        }
    }
}
