// GeminiService - AI Integration for Workflow Generation
import { GoogleGenerativeAI } from '@google/generative-ai';
import { LogicJson } from '../../models/LogicJson.js';
import { FormSchema } from '../../models/FormSchema.js';
import { logger } from '../../utils/logger.js';
import { IAIService, GenerationResult, WorkflowIntent, FormGenerationRequest } from './IAIService.js';
import { PromptBuilder } from './prompts.js';

class GeminiServiceClass implements IAIService {
    private genAI: GoogleGenerativeAI | null = null;
    private readonly MAX_RETRIES = 3;
    private readonly RETRY_DELAY_MS = 1000;
    private readonly MODEL_NAME = 'gemini-2.0-flash';

    private getClient(): GoogleGenerativeAI {
        if (!this.genAI) {
            const apiKey = process.env.GOOGLE_AI_API_KEY;
            if (!apiKey) {
                throw new Error('GOOGLE_AI_API_KEY environment variable is not set');
            }
            this.genAI = new GoogleGenerativeAI(apiKey);
        }
        return this.genAI;
    }

    async generateWorkflow(intent: WorkflowIntent): Promise<GenerationResult<LogicJson>> {
        const startTime = Date.now();
        let retries = 0;

        while (retries <= this.MAX_RETRIES) {
            try {
                const result = await this.attemptWorkflowGeneration(intent);
                return {
                    ...result,
                    duration: Date.now() - startTime,
                    retries,
                };
            } catch (error) {
                retries++;
                logger.warn(`Gemini workflow generation attempt ${retries} failed: ${error}`);

                if (retries <= this.MAX_RETRIES) {
                    await this.delay(this.RETRY_DELAY_MS * retries);
                }
            }
        }

        return {
            success: false,
            error: 'Max retries exceeded for workflow generation',
            confidence: 0,
            reasoning: 'Failed after multiple attempts',
            duration: Date.now() - startTime,
            retries,
        };
    }

    private async attemptWorkflowGeneration(
        intent: WorkflowIntent
    ): Promise<Omit<GenerationResult<LogicJson>, 'duration' | 'retries'>> {
        const prompt = PromptBuilder.buildWorkflowPrompt(intent);

        const genAI = this.getClient();
        const model = genAI.getGenerativeModel({ model: this.MODEL_NAME });

        const result = await model.generateContent(prompt);
        const text = result.response.text();

        const { workflow, confidence, reasoning } = this.parseResponse(text, 'workflow');

        return {
            success: true,
            data: workflow,
            confidence,
            reasoning,
        };
    }

    async generateForm(request: FormGenerationRequest): Promise<GenerationResult<FormSchema>> {
        const startTime = Date.now();
        let retries = 0;

        while (retries <= this.MAX_RETRIES) {
            try {
                const result = await this.attemptFormGeneration(request);
                return {
                    ...result,
                    duration: Date.now() - startTime,
                    retries,
                };
            } catch (error) {
                retries++;
                logger.warn(`Gemini form generation attempt ${retries} failed: ${error}`);

                if (retries <= this.MAX_RETRIES) {
                    await this.delay(this.RETRY_DELAY_MS * retries);
                }
            }
        }

        return {
            success: false,
            error: 'Max retries exceeded for form generation',
            confidence: 0,
            reasoning: 'Failed after multiple attempts',
            duration: Date.now() - startTime,
            retries,
        };
    }

    private async attemptFormGeneration(
        request: FormGenerationRequest
    ): Promise<Omit<GenerationResult<FormSchema>, 'duration' | 'retries'>> {
        const prompt = PromptBuilder.buildFormPrompt(request);

        const genAI = this.getClient();
        const model = genAI.getGenerativeModel({ model: this.MODEL_NAME });

        const result = await model.generateContent(prompt);
        const text = result.response.text();

        const { form, confidence, reasoning } = this.parseResponse(text, 'form');

        return {
            success: true,
            data: form,
            confidence,
            reasoning,
        };
    }

    private parseResponse(text: string, key: string): any {
        try {
            // Find the JSON block
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                throw new Error('No JSON found in response');
            }

            const parsed = JSON.parse(jsonMatch[0]);
            return parsed;
        } catch (error) {
            logger.error(`Failed to parse Gemini response for ${key}: ${error}`);
            throw error;
        }
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

export const GeminiService = new GeminiServiceClass();
