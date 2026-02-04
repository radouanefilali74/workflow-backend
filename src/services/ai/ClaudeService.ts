// ClaudeService - AI Integration for Workflow Generation
import Anthropic from '@anthropic-ai/sdk';
import { LogicJson } from '../../models/LogicJson.js';
import { FormSchema } from '../../models/FormSchema.js';
import { logger } from '../../utils/logger.js';
import { IAIService, GenerationResult, WorkflowIntent, FormGenerationRequest } from './IAIService.js';
import { PromptBuilder } from './prompts.js';

class ClaudeServiceClass implements IAIService {
    private client: Anthropic | null = null;
    private readonly MAX_RETRIES = 3;
    private readonly RETRY_DELAY_MS = 1000;

    private getClient(): Anthropic {
        if (!this.client) {
            const apiKey = process.env.ANTHROPIC_API_KEY;
            if (!apiKey) {
                throw new Error('ANTHROPIC_API_KEY environment variable is not set');
            }
            this.client = new Anthropic({ apiKey });
        }
        return this.client;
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
                logger.warn(`Claude workflow generation attempt ${retries} failed: ${error}`);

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

        const client = this.getClient();
        const response = await client.messages.create({
            model: 'claude-3-5-sonnet-20241022',
            max_tokens: 4096,
            messages: [{ role: 'user', content: prompt }],
        });

        const content = response.content[0];
        if (content.type !== 'text') {
            throw new Error('Unexpected response type');
        }

        const { workflow, confidence, reasoning } = this.parseWorkflowResponse(content.text);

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
                logger.warn(`Claude form generation attempt ${retries} failed: ${error}`);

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

        const client = this.getClient();
        const response = await client.messages.create({
            model: 'claude-3-5-sonnet-20241022',
            max_tokens: 2048,
            messages: [{ role: 'user', content: prompt }],
        });

        const content = response.content[0];
        if (content.type !== 'text') {
            throw new Error('Unexpected response type');
        }

        const { form, confidence, reasoning } = this.parseFormResponse(content.text);

        return {
            success: true,
            data: form,
            confidence,
            reasoning,
        };
    }

    private parseWorkflowResponse(text: string): {
        workflow: LogicJson;
        confidence: number;
        reasoning: string;
    } {
        try {
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                throw new Error('No JSON found in response');
            }

            const parsed = JSON.parse(jsonMatch[0]);

            return {
                workflow: parsed.workflow,
                confidence: parsed.confidence || 0.5,
                reasoning: parsed.reasoning || 'No reasoning provided',
            };
        } catch (error) {
            logger.error(`Failed to parse workflow response: ${error}`);
            throw error;
        }
    }

    private parseFormResponse(text: string): {
        form: FormSchema;
        confidence: number;
        reasoning: string;
    } {
        try {
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            if (!jsonMatch) {
                throw new Error('No JSON found in response');
            }

            const parsed = JSON.parse(jsonMatch[0]);

            return {
                form: parsed.form,
                confidence: parsed.confidence || 0.5,
                reasoning: parsed.reasoning || 'No reasoning provided',
            };
        } catch (error) {
            logger.error(`Failed to parse form response: ${error}`);
            throw error;
        }
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

export const ClaudeService = new ClaudeServiceClass();
