// LogicJson - Workflow Definition Model
// This is the core data structure for AI-generated workflows

import { z } from 'zod';

// ============================================
// Enums (Constrained - no hallucinations)
// ============================================

export const StepTypeEnum = z.enum([
    'action',      // Execute a handler
    'condition',   // Branch based on condition
    'form',        // Show form to user
    'parallel',    // Execute multiple steps in parallel
    'wait',        // Wait for external event
]);

export const WorkflowTypeEnum = z.enum([
    'sequential',
    'parallel',
    'conditional',
]);

// ============================================
// Step Configuration Schemas
// ============================================

export const ParameterSchema = z.object({
    name: z.string(),
    value: z.union([z.string(), z.number(), z.boolean()]),
    source: z.enum(['literal', 'context', 'input', 'previous_step']).default('literal'),
    stepRef: z.string().optional(), // Reference to previous step if source is 'previous_step'
});

export const ConditionSchema = z.object({
    field: z.string(),
    operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'exists']),
    value: z.union([z.string(), z.number(), z.boolean()]),
});

export const RetryConfigSchema = z.object({
    maxAttempts: z.number().min(0).max(5).default(3),
    backoffMs: z.number().min(100).max(10000).default(1000),
    backoffMultiplier: z.number().min(1).max(3).default(2),
});

// ============================================
// Workflow Step Schema
// ============================================

export const WorkflowStepSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    type: StepTypeEnum,
    description: z.string().optional(),

    // For action steps
    handler: z.string().optional(), // e.g., "EmailService.validate"
    parameters: z.array(ParameterSchema).optional(),

    // For condition steps
    condition: ConditionSchema.optional(),
    onTrue: z.string().optional(),  // Step ID to go to if true
    onFalse: z.string().optional(), // Step ID to go to if false

    // For form steps
    formId: z.string().optional(),
    targetRole: z.enum(['admin', 'agent', 'customer']).optional(),

    // For parallel steps
    parallelSteps: z.array(z.string()).optional(),

    // Common configuration
    timeout: z.number().min(100).max(300000).default(2000), // ms
    retry: RetryConfigSchema.optional(),
    nextStep: z.string().optional(), // Default next step

    // Metadata
    metadata: z.record(z.unknown()).optional(),
});

// ============================================
// Main LogicJson Schema
// ============================================

export const LogicJsonSchema = z.object({
    version: z.string().default('1.0'),
    type: WorkflowTypeEnum,
    name: z.string().min(1),
    description: z.string().optional(),

    // Entry point
    startStep: z.string(),

    // All steps
    steps: z.array(WorkflowStepSchema).min(1),

    // Input requirements
    inputs: z.array(z.object({
        name: z.string(),
        type: z.enum(['string', 'number', 'boolean', 'object', 'array']),
        required: z.boolean().default(true),
        description: z.string().optional(),
    })).optional(),

    // Output definition
    outputs: z.array(z.object({
        name: z.string(),
        type: z.enum(['string', 'number', 'boolean', 'object', 'array']),
        source: z.string(), // Step ID where output comes from
    })).optional(),

    // Global configuration
    config: z.object({
        maxDuration: z.number().default(300000), // 5 minutes max
        enableAudit: z.boolean().default(true),
        allowParallelExecution: z.boolean().default(false),
    }).optional(),

    // Metadata
    metadata: z.object({
        createdBy: z.string().optional(),
        createdAt: z.string().optional(),
        tags: z.array(z.string()).optional(),
        visual: z.object({
            positions: z.record(z.object({
                x: z.number(),
                y: z.number()
            }))
        }).optional()
    }).optional(),
})

// ============================================
// TypeScript Types (derived from schemas)
// ============================================

export type StepType = z.infer<typeof StepTypeEnum>;
export type WorkflowType = z.infer<typeof WorkflowTypeEnum>;
export type Parameter = z.infer<typeof ParameterSchema>;
export type Condition = z.infer<typeof ConditionSchema>;
export type RetryConfig = z.infer<typeof RetryConfigSchema>;
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;
export type LogicJson = z.infer<typeof LogicJsonSchema>;

// ============================================
// Validation Helper
// ============================================

export function validateLogicJson(data: unknown): {
    valid: boolean;
    data?: LogicJson;
    errors?: z.ZodError;
} {
    const result = LogicJsonSchema.safeParse(data);
    if (result.success) {
        return { valid: true, data: result.data };
    }
    return { valid: false, errors: result.error };
}

// ============================================
// Factory Functions
// ============================================

export function createStep(
    id: string,
    name: string,
    type: StepType,
    config: Partial<WorkflowStep> = {}
): WorkflowStep {
    return {
        id,
        name,
        type,
        timeout: 2000,
        ...config,
    };
}

export function createActionStep(
    id: string,
    name: string,
    handler: string,
    parameters: Parameter[] = []
): WorkflowStep {
    return createStep(id, name, 'action', { handler, parameters });
}

export function createConditionStep(
    id: string,
    name: string,
    condition: Condition,
    onTrue: string,
    onFalse: string
): WorkflowStep {
    return createStep(id, name, 'condition', { condition, onTrue, onFalse });
}

export function createFormStep(
    id: string,
    name: string,
    formId: string,
    targetRole: 'admin' | 'agent' | 'customer' = 'customer'
): WorkflowStep {
    return createStep(id, name, 'form', { formId, targetRole });
}
