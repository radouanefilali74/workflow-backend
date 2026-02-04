import { LogicJson } from '../../models/LogicJson.js';
import { FormSchema } from '../../models/FormSchema.js';

export interface GenerationResult<T> {
    success: boolean;
    data?: T;
    error?: string;
    confidence: number;
    reasoning: string;
    duration: number;
    retries: number;
}

export interface WorkflowIntent {
    description: string;
    userRole: 'admin' | 'agent' | 'customer';
    context?: Record<string, unknown>;
}

export interface FormGenerationRequest {
    workflow: LogicJson;
    stepId: string;
    userRole: 'admin' | 'agent' | 'customer';
}

export interface IAIService {
    generateWorkflow(intent: WorkflowIntent): Promise<GenerationResult<LogicJson>>;
    generateForm(request: FormGenerationRequest): Promise<GenerationResult<FormSchema>>;
}

export enum AIProvider {
    CLAUDE = 'claude',
    GEMINI = 'gemini'
}
