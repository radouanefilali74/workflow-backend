// HandlerRegistry - Central registry for all workflow handlers
// Follows Rule 1: Only registered handlers can be used (no hallucinations)

import { z } from 'zod';
import { logger } from '../utils/logger.js';

// ============================================
// Handler Types
// ============================================

export interface HandlerSpec {
    name: string;           // e.g., "EmailService.validate"
    service: string;        // e.g., "EmailService"
    method: string;         // e.g., "validate"
    description: string;
    inputSchema: z.ZodType;
    inputDescription: string;  // For AI: describe required fields
    outputSchema: z.ZodType;
    outputDescription: string; // For AI: describe returned data
    timeout: number;        // ms
    retryCount: number;
}

export interface HandlerResult<T = unknown> {
    success: boolean;
    data?: T;
    error?: string;
    duration: number;
}

export type HandlerFunction<I = unknown, O = unknown> = (
    input: I
) => Promise<HandlerResult<O>>;

// ============================================
// Handler Registry Class
// ============================================

class HandlerRegistryClass {
    private handlers: Map<string, HandlerSpec> = new Map();
    private implementations: Map<string, HandlerFunction> = new Map();

    // Register a handler with its specification and implementation
    register<I, O>(
        spec: Omit<HandlerSpec, 'inputSchema' | 'outputSchema'> & {
            inputSchema: z.ZodType<I>;
            outputSchema: z.ZodType<O>;
        },
        implementation: HandlerFunction<I, O>
    ): void {
        const fullName = `${spec.service}.${spec.method}`;
        if (this.handlers.has(fullName)) {
            logger.warn(`Handler ${fullName} already registered, overwriting`);
        }
        this.handlers.set(fullName, { ...spec, name: fullName });
        this.implementations.set(fullName, implementation as HandlerFunction);
        logger.info(`Registered handler: ${fullName}`);
    }

    // Get handler specification
    getSpec(name: string): HandlerSpec | undefined {
        return this.handlers.get(name);
    }

    // Check if handler exists
    exists(name: string): boolean {
        return this.handlers.has(name);
    }

    // Execute a handler
    async execute<I = unknown, O = unknown>(
        name: string,
        input: I
    ): Promise<HandlerResult<O>> {
        const startTime = Date.now();
        const spec = this.handlers.get(name);
        const impl = this.implementations.get(name);

        if (!spec || !impl) {
            return {
                success: false,
                error: `Handler not found: ${name}`,
                duration: Date.now() - startTime,
            };
        }

        // Validate input
        const inputValidation = spec.inputSchema.safeParse(input);
        if (!inputValidation.success) {
            return {
                success: false,
                error: `Invalid input: ${inputValidation.error.message}`,
                duration: Date.now() - startTime,
            };
        }

        try {
            // Execute with timeout
            const timeoutPromise = new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('Handler timeout')), spec.timeout)
            );

            const result = await Promise.race([
                impl(inputValidation.data),
                timeoutPromise,
            ]);

            // Validate output
            if (result.success && result.data) {
                const outputValidation = spec.outputSchema.safeParse(result.data);
                if (!outputValidation.success) {
                    return {
                        success: false,
                        error: `Invalid output: ${outputValidation.error.message}`,
                        duration: Date.now() - startTime,
                    };
                }
            }

            return {
                ...result,
                duration: Date.now() - startTime,
            } as HandlerResult<O>;
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            logger.error(`Handler ${name} failed: ${message}`);
            return {
                success: false,
                error: message,
                duration: Date.now() - startTime,
            };
        }
    }

    // Get all registered handlers
    getAllHandlers(): HandlerSpec[] {
        return Array.from(this.handlers.values());
    }

    // Get handlers by service
    getHandlersByService(service: string): HandlerSpec[] {
        return this.getAllHandlers().filter(h => h.service === service);
    }

    getConstraintDocument(): string {
        const handlers = this.getAllHandlers();
        return handlers
            .map(h => `- ${h.name}: ${h.description}\n  Inputs: ${h.inputDescription}\n  Outputs: ${h.outputDescription}`)
            .join('\n');
    }
}

// Singleton instance
export const HandlerRegistry = new HandlerRegistryClass();

// ============================================
// Pre-registered Handlers (5 as required)
// ============================================

// 1. EmailService.validate - Validate email format
HandlerRegistry.register(
    {
        service: 'EmailService',
        method: 'validate',
        name: 'EmailService.validate',
        description: 'Validates email format and optionally checks if email exists',
        inputSchema: z.object({
            email: z.string().email(),
            checkExists: z.boolean().optional(),
        }),
        inputDescription: 'email (string, required), checkExists (boolean, optional)',
        outputSchema: z.object({
            valid: z.boolean(),
            email: z.string(),
            reason: z.string().optional(),
        }),
        outputDescription: 'valid (boolean), email (string), reason (string, optional)',
        timeout: 2000,
        retryCount: 3,
    } as any,
    async (input) => {
        // Simulated email validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        const valid = emailRegex.test(input.email);
        return {
            success: true,
            data: {
                valid,
                email: input.email,
                reason: valid ? undefined : 'Invalid email format',
            },
        };
    }
);

// 2. CreditService.check - Check credit score
HandlerRegistry.register(
    {
        service: 'CreditService',
        method: 'check',
        name: 'CreditService.check',
        description: 'Checks credit score for a user by SSN or user ID',
        inputSchema: z.object({
            userId: z.string().optional(),
            ssn: z.string().optional(),
        }),
        inputDescription: 'userId (string, optional), ssn (string, optional)',
        outputSchema: z.object({
            score: z.number().min(300).max(850),
            tier: z.enum(['excellent', 'good', 'fair', 'poor']),
            approved: z.boolean(),
        }),
        outputDescription: 'score (number), tier (string), approved (boolean)',
        timeout: 3000,
        retryCount: 2,
    } as any,
    async (input) => {
        // Simulated credit check (random score for demo)
        const score = Math.floor(Math.random() * 250) + 600; // 600-850
        const tier = score >= 750 ? 'excellent' : score >= 700 ? 'good' : score >= 650 ? 'fair' : 'poor';
        return {
            success: true,
            data: {
                score,
                tier,
                approved: score >= 650,
                //approved: true,
            },
        };
    }
);

// 3. NotificationService.send - Send notifications
HandlerRegistry.register(
    {
        service: 'NotificationService',
        method: 'send',
        name: 'NotificationService.send',
        description: 'Sends email, SMS, or push notification to user',
        inputSchema: z.object({
            userId: z.string(),
            type: z.enum(['email', 'sms', 'push']),
            subject: z.string().optional(),
            message: z.string(),
            template: z.string().optional(),
        }),
        inputDescription: 'userId (string), type ("email"|"sms"|"push"), subject (string, optional), message (string), template (string, optional)',
        outputSchema: z.object({
            sent: z.boolean(),
            notificationId: z.string(),
            channel: z.string(),
        }),
        outputDescription: 'sent (boolean), notificationId (string), channel (string)',
        timeout: 5000,
        retryCount: 3,
    } as any,
    async (input) => {
        // Simulated notification
        const notificationId = `notif_${Date.now()}`;
        return {
            success: true,
            data: {
                sent: true,
                notificationId,
                channel: input.type,
            },
        };
    }
);

// 4. LoanService.approve - Approve loan applications
HandlerRegistry.register(
    {
        service: 'LoanService',
        method: 'approve',
        name: 'LoanService.approve',
        description: 'Approves a loan application based on credit score and amount',
        inputSchema: z.object({
            applicationId: z.string(),
            userId: z.string(),
            amount: z.number().positive(),
            creditScore: z.number().min(300).max(850),
            loanType: z.enum(['personal', 'mortgage', 'auto', 'business']).optional(),
        }),
        inputDescription: 'applicationId (string), userId (string), amount (number), creditScore (number), loanType (string, optional)',
        outputSchema: z.object({
            approved: z.boolean(),
            loanId: z.string().optional(),
            approvedAmount: z.number().optional(),
            interestRate: z.number().optional(),
            reason: z.string().optional(),
        }),
        outputDescription: 'approved (boolean), loanId (string, optional), approvedAmount (number, optional), interestRate (number, optional), reason (string, optional)',
        timeout: 3000,
        retryCount: 2,
    } as any,
    async (input) => {
        // Simulated loan approval logic
        const approved = input.creditScore >= 650 && input.amount <= 100000;
        console.log("input", input);
        return {
            success: true,
            data: {
                approved,
                loanId: approved ? `loan_${Date.now()}` : undefined,
                approvedAmount: approved ? input.amount : undefined,
                interestRate: approved ? (input.creditScore >= 750 ? 5.5 : 7.5) : undefined,
                reason: approved ? undefined : 'Credit score too low or amount too high',
            },
        };
    }
);

// 5. EscalationService.create - Create escalation tickets
HandlerRegistry.register(
    {
        service: 'EscalationService',
        method: 'create',
        name: 'EscalationService.create',
        description: 'Creates an escalation ticket for agent review',
        inputSchema: z.object({
            type: z.enum(['review', 'exception', 'fraud', 'compliance']),
            priority: z.enum(['low', 'medium', 'high', 'urgent']),
            userId: z.string(),
            workflowId: z.string().optional(),
            executionId: z.string().optional(),
            reason: z.string(),
            data: z.record(z.unknown()).optional(),
        }),
        inputDescription: 'type ("review"|"exception"|"fraud"|"compliance"), priority ("low"|"medium"|"high"|"urgent"), userId (string), reason (string), workflowId (string, optional), executionId (string, optional)',
        outputSchema: z.object({
            ticketId: z.string(),
            assignedTo: z.string().optional(),
            estimatedResponseTime: z.string(),
        }),
        outputDescription: 'ticketId (string), assignedTo (string, optional), estimatedResponseTime (string)',
        timeout: 2000,
        retryCount: 3,
    } as any,
    async (input) => {
        // Simulated escalation ticket creation
        const ticketId = `ESC-${Date.now()}`;
        const responseTime = input.priority === 'urgent' ? '1 hour' : input.priority === 'high' ? '4 hours' : '24 hours';
        return {
            success: true,
            data: {
                ticketId,
                assignedTo: undefined, // Will be assigned by queue
                estimatedResponseTime: responseTime,
            },
        };
    }
);

// Export for use in constraints
export const AVAILABLE_HANDLERS = HandlerRegistry.getAllHandlers().map(h => h.name);
