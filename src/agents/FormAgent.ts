// FormAgent - Generates forms from workflow decision points
// Rule 3: Only generates forms, cannot execute workflows

import { v4 as uuidv4 } from 'uuid';
import { PrismaClient, UserRole } from '@prisma/client';
import { LogicJson, WorkflowStep } from '../models/LogicJson.js';
import { FormSchema, validateFormSchema, FormField, createTextField, createEmailField, createSelectField, createNumberField } from '../models/FormSchema.js';
import { getAIService } from '../services/ai/index.js';
import { logger } from '../utils/logger.js';

// ============================================
// Types
// ============================================

export interface GenerateFormsRequest {
    workflowId: string;
    userRole: 'admin' | 'agent' | 'customer';
    userId: string;
}

export interface GenerateFormsResult {
    success: boolean;
    forms: FormSchema[];
    errors?: string[];
    duration: number;
}

export interface DecisionPoint {
    stepId: string;
    stepName: string;
    stepType: string;
    handlerInputs?: string[];
    conditionField?: string;
}

// ============================================
// FormAgent Class
// ============================================

export class FormAgent {
    private prisma: PrismaClient;

    constructor(prisma: PrismaClient) {
        this.prisma = prisma;
    }

    // Generate all forms for a workflow
    async generateForWorkflow(request: GenerateFormsRequest): Promise<GenerateFormsResult> {
        const startTime = Date.now();

        logger.info(`FormAgent: Generating forms for workflow ${request.workflowId}`);

        try {
            // Get workflow from database
            const workflowRecord = await this.prisma.workflow.findUnique({
                where: { id: request.workflowId },
            });

            if (!workflowRecord) {
                return {
                    success: false,
                    forms: [],
                    errors: ['Workflow not found'],
                    duration: Date.now() - startTime,
                };
            }

            const workflow = workflowRecord.logicJson as unknown as LogicJson;

            // Find all decision points that need forms
            const decisionPoints = this.findDecisionPoints(workflow, request.userRole);

            if (decisionPoints.length === 0) {
                logger.info('FormAgent: No decision points found requiring forms');
                return {
                    success: true,
                    forms: [],
                    duration: Date.now() - startTime,
                };
            }

            // Generate form for each decision point
            const forms: FormSchema[] = [];
            const errors: string[] = [];

            for (const point of decisionPoints) {
                try {
                    const form = await this.generateFormForStep(workflow, point, request);
                    if (form) {
                        forms.push(form);
                        await this.saveForm(form, request.workflowId, request.userRole);
                    }
                } catch (error) {
                    const message = error instanceof Error ? error.message : 'Unknown error';
                    errors.push(`Failed to generate form for step ${point.stepId}: ${message}`);
                    logger.warn(`FormAgent: ${message}`);
                }
            }

            // Audit
            await this.audit(request.userId, request.userRole, 'generate_forms', {
                workflowId: request.workflowId,
                formsGenerated: forms.length,
                errors: errors.length,
            });

            return {
                success: errors.length === 0,
                forms,
                errors: errors.length > 0 ? errors : undefined,
                duration: Date.now() - startTime,
            };

        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            logger.error(`FormAgent: Generation failed - ${message}`);

            return {
                success: false,
                forms: [],
                errors: [message],
                duration: Date.now() - startTime,
            };
        }
    }

    // Get form by ID
    async getForm(formId: string): Promise<FormSchema | null> {
        const form = await this.prisma.form.findUnique({
            where: { id: formId },
        });

        if (!form) {
            return null;
        }

        return form.schema as unknown as FormSchema;
    }

    // Get forms for a workflow
    async getFormsForWorkflow(workflowId: string, userRole?: string): Promise<FormSchema[]> {
        const where: any = { workflowId };

        if (userRole) {
            where.targetRole = userRole.toUpperCase();
        }

        const forms = await this.prisma.form.findMany({ where });
        return forms.map(f => f.schema as unknown as FormSchema);
    }

    // Find decision points that need user input
    private findDecisionPoints(workflow: LogicJson, userRole: string): DecisionPoint[] {
        const points: DecisionPoint[] = [];

        for (const step of workflow.steps) {
            // Form steps always need a form
            if (step.type === 'form') {
                // Check role visibility
                if (step.targetRole && step.targetRole !== userRole && userRole !== 'admin') {
                    continue;
                }

                points.push({
                    stepId: step.id,
                    stepName: step.name,
                    stepType: step.type,
                });
            }

            // Action steps may need input collection
            if (step.type === 'action' && step.parameters) {
                const inputParams = step.parameters.filter(p => p.source === 'input');
                if (inputParams.length > 0) {
                    points.push({
                        stepId: step.id,
                        stepName: step.name,
                        stepType: step.type,
                        handlerInputs: inputParams.map(p => p.name),
                    });
                }
            }

            // Condition steps may show options to user
            if (step.type === 'condition' && step.condition) {
                // Check if condition field comes from user input
                if (workflow.inputs?.some(i => i.name === step.condition?.field)) {
                    points.push({
                        stepId: step.id,
                        stepName: step.name,
                        stepType: step.type,
                        conditionField: step.condition.field,
                    });
                }
            }
        }

        return points;
    }

    // Generate form for a specific step
    private async generateFormForStep(
        workflow: LogicJson,
        point: DecisionPoint,
        request: GenerateFormsRequest
    ): Promise<FormSchema | null> {
        const step = workflow.steps.find(s => s.id === point.stepId);
        if (!step) {
            return null;
        }

        // Try AI generation first
        try {
            const aiService = getAIService();
            const result = await aiService.generateForm({
                workflow,
                stepId: point.stepId,
                userRole: request.userRole,
            });

            if (result.success && result.data) {
                const validation = validateFormSchema(result.data);
                if (validation.valid) {
                    return result.data;
                }
                logger.warn(`AI-generated form failed validation: ${validation.errors}`);
            }
        } catch (error) {
            logger.warn(`AI form generation failed, falling back to template: ${error}`);
        }

        // Fallback to template-based generation
        return this.generateFormFromTemplate(workflow, step, point, request);
    }

    // Template-based form generation (fallback)
    private generateFormFromTemplate(
        workflow: LogicJson,
        step: WorkflowStep,
        point: DecisionPoint,
        request: GenerateFormsRequest
    ): FormSchema {
        const fields: FormField[] = [];

        // Generate fields based on step type
        if (point.handlerInputs) {
            for (const inputName of point.handlerInputs) {
                const field = this.inferFieldFromName(inputName);
                fields.push(field);
            }
        } else if (point.conditionField) {
            fields.push(createSelectField(
                point.conditionField,
                this.formatLabel(point.conditionField),
                [
                    { label: 'Yes', value: 'true' },
                    { label: 'No', value: 'false' },
                ],
                { required: true }
            ));
        } else {
            // Generic form step - add placeholder fields
            fields.push(createTextField('input', 'Your Input', { required: true }));
        }

        return {
            id: `form_${step.id}`,
            name: `${step.name} Form`,
            description: `Input form for ${step.name}`,
            version: '1.0',
            workflowId: request.workflowId,
            stepId: step.id,
            fields,
            layout: 'vertical',
            submitLabel: 'Continue',
            cancelLabel: 'Cancel',
            showCancel: true,
            targetRole: request.userRole as 'admin' | 'agent' | 'customer',
        };
    }

    // Infer field type from name
    private inferFieldFromName(name: string): FormField {
        const lowerName = name.toLowerCase();

        if (lowerName.includes('email')) {
            return createEmailField(name, this.formatLabel(name), { required: true });
        }
        if (lowerName.includes('amount') || lowerName.includes('price') || lowerName.includes('score')) {
            return createNumberField(name, this.formatLabel(name), { required: true, min: 0 });
        }
        if (lowerName.includes('phone')) {
            return createTextField(name, this.formatLabel(name), {
                required: true,
                pattern: '^[0-9+\\-\\s()]+$',
            });
        }
        if (lowerName.includes('type') || lowerName.includes('category')) {
            return createSelectField(name, this.formatLabel(name), [
                { label: 'Option 1', value: 'option1' },
                { label: 'Option 2', value: 'option2' },
            ], { required: true });
        }

        return createTextField(name, this.formatLabel(name), { required: true });
    }

    // Format field name as label
    private formatLabel(name: string): string {
        return name
            .replace(/([A-Z])/g, ' $1')
            .replace(/[_-]/g, ' ')
            .replace(/^\s/, '')
            .split(' ')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
            .join(' ');
    }

    // Save form to database
    private async saveForm(form: FormSchema, workflowId: string, userRole: string): Promise<string> {
        const id = uuidv4();

        await this.prisma.form.upsert({
            where: {
                workflowId_stepId: {
                    workflowId,
                    stepId: form.stepId,
                },
            },
            create: {
                id,
                workflowId,
                stepId: form.stepId,
                name: form.name,
                description: form.description,
                schema: form as any,
                targetRole: userRole.toUpperCase() as UserRole,
            },
            update: {
                name: form.name,
                description: form.description,
                schema: form as any,
                targetRole: userRole.toUpperCase() as UserRole,
            },
        });

        return id;
    }

    // Audit logging
    private async audit(userId: string, userRole: string, operation: string, data: any): Promise<void> {
        try {
            await this.prisma.auditLog.create({
                data: {
                    userId,
                    userRole: userRole.toUpperCase() as UserRole,
                    agent: 'FORM_AGENT',
                    operation,
                    resource: 'form',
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
