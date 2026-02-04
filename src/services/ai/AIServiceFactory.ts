import { IAIService, AIProvider } from './IAIService.js';
import { ClaudeService } from './ClaudeService.js';
import { GeminiService } from './GeminiService.js';
import { logger } from '../../utils/logger.js';

export function getAIService(provider?: AIProvider): IAIService {
    const selectedProvider = provider ?? getDefaultProvider();

    logger.info(`Using AI Provider: ${selectedProvider}`);

    switch (selectedProvider) {
        case AIProvider.GEMINI:
            return GeminiService;
        case AIProvider.CLAUDE:
        default:
            return ClaudeService;
    }
}

function getDefaultProvider(): AIProvider {
    const env = process.env.AI_PROVIDER?.toLowerCase();

    if (env === 'gemini') {
        return AIProvider.GEMINI;
    }

    return AIProvider.CLAUDE;
}
