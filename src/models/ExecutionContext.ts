// ExecutionContext - Runtime State Model
// Tracks the state of a workflow execution

import { z } from 'zod';
import type { WorkflowStep } from './LogicJson.js';

// ============================================
// Execution Status Enum
// ============================================

export const ExecutionStatusEnum = z.enum([
    'pending',        // Not started
    'running',        // Currently executing
    'waiting_input',  // Waiting for user input (form)
    'completed',      // Successfully completed
    'failed',         // Failed with error
    'cancelled',      // Cancelled by user
    'timeout',        // Exceeded max duration
]);

// ============================================
// Step Result Schema
// ============================================

export const StepResultSchema = z.object({
    stepId: z.string(),
    stepName: z.string(),
    status: z.enum(['pending', 'running', 'completed', 'failed', 'skipped']),
    startTime: z.string().optional(),
    endTime: z.string().optional(),
    duration: z.number().optional(), // ms
    input: z.record(z.unknown()).optional(),
    output: z.record(z.unknown()).optional(),
    error: z.string().optional(),
    retryCount: z.number().default(0),
});

// ============================================
// Form State Schema
// ============================================

export const FormStateSchema = z.object({
    formId: z.string(),
    stepId: z.string(),
    status: z.enum(['pending', 'displayed', 'submitted', 'validated', 'error']),
    displayedAt: z.string().optional(),
    submittedAt: z.string().optional(),
    data: z.record(z.unknown()).optional(),
    errors: z.array(z.object({
        field: z.string(),
        message: z.string(),
    })).optional(),
});

// ============================================
// Main Execution Context Schema
// ============================================

export const ExecutionContextSchema = z.object({
    // Identifiers
    executionId: z.string(),
    workflowId: z.string(),
    userId: z.string(),
    userRole: z.enum(['admin', 'agent', 'customer']),

    // Status
    status: ExecutionStatusEnum,
    currentStepId: z.string().nullable(),
    currentStepIndex: z.number(),

    // Timestamps
    startedAt: z.string(),
    updatedAt: z.string(),
    completedAt: z.string().nullable(),

    // Data storage
    variables: z.record(z.unknown()), // Shared variables between steps
    inputs: z.record(z.unknown()),    // Initial inputs
    outputs: z.record(z.unknown()),   // Final outputs

    // Step tracking
    stepResults: z.array(StepResultSchema),
    stepPath: z.array(z.string()), // Ordered list of executed step IDs

    // Form tracking
    pendingForm: FormStateSchema.nullable(),
    formSubmissions: z.array(FormStateSchema),

    // Error handling
    error: z.string().nullable(),
    errorStep: z.string().nullable(),
    retryCount: z.number().default(0),

    // Metadata
    metadata: z.record(z.unknown()).optional(),
});

// ============================================
// TypeScript Types
// ============================================

export type ExecutionStatus = z.infer<typeof ExecutionStatusEnum>;
export type StepResult = z.infer<typeof StepResultSchema>;
export type FormState = z.infer<typeof FormStateSchema>;
export type ExecutionContext = z.infer<typeof ExecutionContextSchema>;

// ============================================
// Factory Functions
// ============================================

export function createExecutionContext(
    executionId: string,
    workflowId: string,
    userId: string,
    userRole: 'admin' | 'agent' | 'customer',
    inputs: Record<string, unknown> = {}
): ExecutionContext {
    const now = new Date().toISOString();
    return {
        executionId,
        workflowId,
        userId,
        userRole,
        status: 'pending',
        currentStepId: null,
        currentStepIndex: 0,
        startedAt: now,
        updatedAt: now,
        completedAt: null,
        variables: {},
        inputs,
        outputs: {},
        stepResults: [],
        stepPath: [],
        pendingForm: null,
        formSubmissions: [],
        error: null,
        errorStep: null,
        retryCount: 0,
    };
}

// ============================================
// Context Update Helpers
// ============================================

export function updateContextStatus(
    context: ExecutionContext,
    status: ExecutionStatus
): ExecutionContext {
    return {
        ...context,
        status,
        updatedAt: new Date().toISOString(),
        completedAt: ['completed', 'failed', 'cancelled', 'timeout'].includes(status)
            ? new Date().toISOString()
            : context.completedAt,
    };
}

export function updateCurrentStep(
    context: ExecutionContext,
    stepId: string,
    stepIndex: number
): ExecutionContext {
    return {
        ...context,
        currentStepId: stepId,
        currentStepIndex: stepIndex,
        updatedAt: new Date().toISOString(),
    };
}

export function addStepResult(
    context: ExecutionContext,
    result: StepResult
): ExecutionContext {
    return {
        ...context,
        stepResults: [...context.stepResults, result],
        stepPath: [...context.stepPath, result.stepId],
        updatedAt: new Date().toISOString(),
    };
}

export function setVariable(
    context: ExecutionContext,
    name: string,
    value: unknown
): ExecutionContext {
    return {
        ...context,
        variables: { ...context.variables, [name]: value },
        updatedAt: new Date().toISOString(),
    };
}

export function setPendingForm(
    context: ExecutionContext,
    formState: FormState
): ExecutionContext {
    return {
        ...context,
        status: 'waiting_input',
        pendingForm: formState,
        updatedAt: new Date().toISOString(),
    };
}

export function submitForm(
    context: ExecutionContext,
    formData: Record<string, unknown>
): ExecutionContext {
    if (!context.pendingForm) {
        throw new Error('No pending form to submit');
    }

    const submittedForm: FormState = {
        ...context.pendingForm,
        status: 'submitted',
        submittedAt: new Date().toISOString(),
        data: formData,
    };

    return {
        ...context,
        status: 'running',
        pendingForm: null,
        formSubmissions: [...context.formSubmissions, submittedForm],
        variables: { ...context.variables, ...formData },
        updatedAt: new Date().toISOString(),
    };
}

export function setError(
    context: ExecutionContext,
    error: string,
    stepId?: string
): ExecutionContext {
    return {
        ...context,
        status: 'failed',
        error,
        errorStep: stepId || context.currentStepId,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };
}
