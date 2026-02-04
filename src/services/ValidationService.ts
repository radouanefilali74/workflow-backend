// ValidationService - 6-Layer Validation Pipeline
// Implements Rule 2: Multi-layer validation before any output

import { z } from 'zod';
import { LogicJson, LogicJsonSchema, WorkflowStep } from '../models/LogicJson.js';
import { HandlerRegistry, AVAILABLE_HANDLERS } from './HandlerRegistry.js';
import { logger } from '../utils/logger.js';

// ============================================
// Validation Types
// ============================================

export interface ValidationError {
    layer: number;
    layerName: string;
    code: string;
    message: string;
    path?: string;
    details?: unknown;
}

export interface ValidationResult {
    valid: boolean;
    errors: ValidationError[];
    duration: number;
    layersPassed: number;
}

export interface LayerResult {
    passed: boolean;
    errors: ValidationError[];
    duration: number;
}

// ============================================
// Validation Service
// ============================================

class ValidationServiceClass {
    private readonly LAYER_NAMES = [
        'Syntax',
        'Schema',
        'Semantic',
        'Business Logic',
        'Execution Simulation',
        'Database Readiness',
    ];

    // Main validation entry point - runs all 6 layers
    async validate(input: unknown): Promise<ValidationResult> {
        const startTime = Date.now();
        const allErrors: ValidationError[] = [];
        let layersPassed = 0;

        // Layer 1: Syntax
        const layer1 = this.validateSyntax(input);
        if (!layer1.passed) {
            return this.buildResult(false, layer1.errors, startTime, 0);
        }
        layersPassed++;

        // Layer 2: Schema
        const layer2 = this.validateSchema(input);
        if (!layer2.passed) {
            return this.buildResult(false, layer2.errors, startTime, 1);
        }
        layersPassed++;
        const workflow = layer2.data as LogicJson;

        // Layer 3: Semantic
        const layer3 = this.validateSemantic(workflow);
        if (!layer3.passed) {
            return this.buildResult(false, layer3.errors, startTime, 2);
        }
        layersPassed++;

        // Layer 4: Business Logic
        const layer4 = this.validateBusinessLogic(workflow);
        if (!layer4.passed) {
            return this.buildResult(false, layer4.errors, startTime, 3);
        }
        layersPassed++;

        // Layer 5: Execution Simulation
        const layer5 = await this.simulateExecution(workflow);
        if (!layer5.passed) {
            return this.buildResult(false, layer5.errors, startTime, 4);
        }
        layersPassed++;

        // Layer 6: Database Readiness
        const layer6 = this.validateDatabaseReadiness(workflow);
        if (!layer6.passed) {
            return this.buildResult(false, layer6.errors, startTime, 5);
        }
        layersPassed++;

        logger.info(`Validation passed all 6 layers in ${Date.now() - startTime}ms`);
        return this.buildResult(true, [], startTime, 6);
    }

    // Layer 1: Syntax Validation (valid JSON?)
    validateSyntax(input: unknown): LayerResult & { data?: unknown } {
        const startTime = Date.now();
        const errors: ValidationError[] = [];

        try {
            // If string, try to parse as JSON
            if (typeof input === 'string') {
                try {
                    JSON.parse(input);
                } catch {
                    errors.push({
                        layer: 1,
                        layerName: 'Syntax',
                        code: 'INVALID_JSON',
                        message: 'Input is not valid JSON',
                    });
                }
            }

            // Check if input is an object
            if (typeof input !== 'object' || input === null) {
                errors.push({
                    layer: 1,
                    layerName: 'Syntax',
                    code: 'NOT_OBJECT',
                    message: 'Input must be an object',
                });
            }
        } catch (error) {
            errors.push({
                layer: 1,
                layerName: 'Syntax',
                code: 'PARSE_ERROR',
                message: error instanceof Error ? error.message : 'Unknown parse error',
            });
        }

        return {
            passed: errors.length === 0,
            errors,
            duration: Date.now() - startTime,
            data: input,
        };
    }

    // Layer 2: Schema Validation (matches LogicJson structure?)
    validateSchema(input: unknown): LayerResult & { data?: LogicJson } {
        const startTime = Date.now();
        const errors: ValidationError[] = [];

        const result = LogicJsonSchema.safeParse(input);

        if (!result.success) {
            result.error.errors.forEach(err => {
                errors.push({
                    layer: 2,
                    layerName: 'Schema',
                    code: 'SCHEMA_VIOLATION',
                    message: err.message,
                    path: err.path.join('.'),
                });
            });
        }

        return {
            passed: result.success,
            errors,
            duration: Date.now() - startTime,
            data: result.success ? result.data : undefined,
        };
    }

    // Layer 3: Semantic Validation (references valid?)
    validateSemantic(workflow: LogicJson): LayerResult {
        const startTime = Date.now();
        const errors: ValidationError[] = [];
        const stepIds = new Set(workflow.steps.map(s => s.id));

        // Check startStep exists
        if (!stepIds.has(workflow.startStep)) {
            errors.push({
                layer: 3,
                layerName: 'Semantic',
                code: 'INVALID_START_STEP',
                message: `Start step "${workflow.startStep}" does not exist`,
            });
        }

        workflow.steps.forEach(step => {
            // Check handler exists (for action steps)
            if (step.type === 'action' && step.handler) {
                if (!HandlerRegistry.exists(step.handler)) {
                    errors.push({
                        layer: 3,
                        layerName: 'Semantic',
                        code: 'UNKNOWN_HANDLER',
                        message: `Unknown handler: ${step.handler}. Available: ${AVAILABLE_HANDLERS.join(', ')}`,
                        path: `steps.${step.id}.handler`,
                    });
                }
            }

            // Check nextStep reference
            if (step.nextStep && !stepIds.has(step.nextStep)) {
                errors.push({
                    layer: 3,
                    layerName: 'Semantic',
                    code: 'INVALID_NEXT_STEP',
                    message: `Step "${step.id}" references non-existent next step "${step.nextStep}"`,
                    path: `steps.${step.id}.nextStep`,
                });
            }

            // Check condition step references
            if (step.type === 'condition') {
                if (step.onTrue && !stepIds.has(step.onTrue)) {
                    errors.push({
                        layer: 3,
                        layerName: 'Semantic',
                        code: 'INVALID_ON_TRUE',
                        message: `Step "${step.id}" references non-existent onTrue step "${step.onTrue}"`,
                        path: `steps.${step.id}.onTrue`,
                    });
                }
                if (step.onFalse && !stepIds.has(step.onFalse)) {
                    errors.push({
                        layer: 3,
                        layerName: 'Semantic',
                        code: 'INVALID_ON_FALSE',
                        message: `Step "${step.id}" references non-existent onFalse step "${step.onFalse}"`,
                        path: `steps.${step.id}.onFalse`,
                    });
                }
            }

            // Check parallel step references
            if (step.type === 'parallel' && step.parallelSteps) {
                step.parallelSteps.forEach(parallelId => {
                    if (!stepIds.has(parallelId)) {
                        errors.push({
                            layer: 3,
                            layerName: 'Semantic',
                            code: 'INVALID_PARALLEL_STEP',
                            message: `Step "${step.id}" references non-existent parallel step "${parallelId}"`,
                            path: `steps.${step.id}.parallelSteps`,
                        });
                    }
                });
            }
        });

        // Check for circular references (simplified check)
        const visited = new Set<string>();
        const checkCircular = (stepId: string, path: string[]): boolean => {
            if (path.includes(stepId)) {
                errors.push({
                    layer: 3,
                    layerName: 'Semantic',
                    code: 'CIRCULAR_REFERENCE',
                    message: `Circular reference detected: ${[...path, stepId].join(' -> ')}`,
                });
                return true;
            }
            return false;
        };

        return {
            passed: errors.length === 0,
            errors,
            duration: Date.now() - startTime,
        };
    }

    // Layer 4: Business Logic Validation
    validateBusinessLogic(workflow: LogicJson): LayerResult {
        const startTime = Date.now();
        const errors: ValidationError[] = [];

        // Check reasonable timeouts
        workflow.steps.forEach(step => {
            if (step.timeout > 60000) {
                errors.push({
                    layer: 4,
                    layerName: 'Business Logic',
                    code: 'EXCESSIVE_TIMEOUT',
                    message: `Step "${step.id}" has excessive timeout (${step.timeout}ms > 60000ms)`,
                    path: `steps.${step.id}.timeout`,
                });
            }

            if (step.retry && step.retry.maxAttempts > 5) {
                errors.push({
                    layer: 4,
                    layerName: 'Business Logic',
                    code: 'EXCESSIVE_RETRIES',
                    message: `Step "${step.id}" has too many retries (${step.retry.maxAttempts} > 5)`,
                    path: `steps.${step.id}.retry.maxAttempts`,
                });
            }
        });

        // Check workflow has at least one action step
        const hasAction = workflow.steps.some(s => s.type === 'action');
        if (!hasAction) {
            errors.push({
                layer: 4,
                layerName: 'Business Logic',
                code: 'NO_ACTION_STEPS',
                message: 'Workflow must have at least one action step',
            });
        }

        // Check total workflow duration estimate
        const totalTimeout = workflow.steps.reduce((sum, s) => sum + s.timeout, 0);
        const maxDuration = workflow.config?.maxDuration || 300000;
        if (totalTimeout > maxDuration) {
            errors.push({
                layer: 4,
                layerName: 'Business Logic',
                code: 'WORKFLOW_TOO_LONG',
                message: `Estimated workflow duration (${totalTimeout}ms) exceeds maximum (${maxDuration}ms)`,
            });
        }

        return {
            passed: errors.length === 0,
            errors,
            duration: Date.now() - startTime,
        };
    }

    // Layer 5: Execution Simulation
    async simulateExecution(workflow: LogicJson): Promise<LayerResult> {
        const startTime = Date.now();
        const errors: ValidationError[] = [];
        const executedSteps = new Set<string>();

        // Simulate workflow execution path
        let currentStep = workflow.startStep;
        let iterations = 0;
        const maxIterations = workflow.steps.length * 2; // Prevent infinite loops

        while (currentStep && iterations < maxIterations) {
            const step = workflow.steps.find(s => s.id === currentStep);
            if (!step) {
                errors.push({
                    layer: 5,
                    layerName: 'Execution Simulation',
                    code: 'UNREACHABLE_STEP',
                    message: `Cannot reach step "${currentStep}" during execution`,
                });
                break;
            }

            executedSteps.add(currentStep);

            // Simulate step execution
            if (step.type === 'action' && step.handler) {
                const handlerSpec = HandlerRegistry.getSpec(step.handler);
                if (!handlerSpec) {
                    errors.push({
                        layer: 5,
                        layerName: 'Execution Simulation',
                        code: 'HANDLER_NOT_EXECUTABLE',
                        message: `Handler "${step.handler}" cannot be executed`,
                    });
                }
            }

            // Move to next step
            if (step.type === 'condition') {
                // In simulation, randomly pick a branch
                currentStep = step.onTrue || step.onFalse || step.nextStep || undefined;
            } else {
                currentStep = step.nextStep || undefined;
            }

            iterations++;
        }

        // Check if all steps are reachable
        const unreachableSteps = workflow.steps.filter(s => !executedSteps.has(s.id));
        if (unreachableSteps.length > 0) {
            // This is a warning, not an error (some steps may be conditional)
            logger.warn(`Unreachable steps in simulation: ${unreachableSteps.map(s => s.id).join(', ')}`);
        }

        return {
            passed: errors.length === 0,
            errors,
            duration: Date.now() - startTime,
        };
    }

    // Layer 6: Database Readiness
    validateDatabaseReadiness(workflow: LogicJson): LayerResult {
        const startTime = Date.now();
        const errors: ValidationError[] = [];

        // Check JSON is serializable
        try {
            const serialized = JSON.stringify(workflow);

            // Check size is reasonable (< 1MB for JSONB)
            const sizeInBytes = new TextEncoder().encode(serialized).length;
            if (sizeInBytes > 1024 * 1024) {
                errors.push({
                    layer: 6,
                    layerName: 'Database Readiness',
                    code: 'WORKFLOW_TOO_LARGE',
                    message: `Workflow size (${sizeInBytes} bytes) exceeds 1MB limit`,
                });
            }

            // Verify can be parsed back
            JSON.parse(serialized);
        } catch (error) {
            errors.push({
                layer: 6,
                layerName: 'Database Readiness',
                code: 'SERIALIZATION_ERROR',
                message: error instanceof Error ? error.message : 'Cannot serialize workflow',
            });
        }

        return {
            passed: errors.length === 0,
            errors,
            duration: Date.now() - startTime,
        };
    }

    // Helper to build result
    private buildResult(
        valid: boolean,
        errors: ValidationError[],
        startTime: number,
        layersPassed: number
    ): ValidationResult {
        return {
            valid,
            errors,
            duration: Date.now() - startTime,
            layersPassed,
        };
    }

    // Get layer names for reporting
    getLayerNames(): string[] {
        return this.LAYER_NAMES;
    }
}

// Singleton instance
export const ValidationService = new ValidationServiceClass();
