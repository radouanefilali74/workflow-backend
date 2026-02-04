import { HandlerRegistry } from '../HandlerRegistry.js';
import { WorkflowIntent, FormGenerationRequest } from './IAIService.js';
import { LogicJson } from '../../models/LogicJson.js';

export class PromptBuilder {
    static buildConstraintDocument(): string {
        const handlers = HandlerRegistry.getAllHandlers();

        return `
# Constraint Document for Workflow Generation

## Available Handlers (ONLY USE THESE)
${handlers.map(h => `- ${h.name}: ${h.description}`).join('\n')}

## Allowed Step Types
- action: Execute a registered handler
- condition: Branch based on a condition (requires onTrue/onFalse)
- form: Display a form to collect user input
- parallel: Execute multiple steps in parallel
- wait: Wait for an external event

## Required Workflow Structure
{
  "version": "1.0",
  "type": "sequential" | "parallel" | "conditional",
  "name": "string",
  "description": "string (optional)",
  "startStep": "step_id",
  "steps": [
    {
      "id": "unique_step_id",
      "name": "Step Display Name",
      "type": "action" | "condition" | "form",
      "handler": "ServiceName.methodName (for action steps)",
      "parameters": [{ "name": "param", "value": "value", "source": "literal" | "context" | "input" }],
      "nextStep": "next_step_id (optional)",
      "condition": { "field": "fieldName", "operator": "eq|ne|gt|lt", "value": "compareValue" },
      "onTrue": "step_id (for condition steps)",
      "onFalse": "step_id (for condition steps)",
      "timeout": 2000
    }
  ]
}

## RULES (MUST FOLLOW)
1. ONLY use handlers from the list above
2. NEVER invent new handler names
3. All step IDs must be unique
4. All step references must point to existing steps
5. Condition steps MUST have onTrue and onFalse
6. Action steps MUST have a valid handler
`;
    }

    static buildWorkflowPrompt(intent: WorkflowIntent): string {
        const constraintDoc = this.buildConstraintDocument();
        return `
You are a workflow generator. Generate a LogicJson workflow based on the user's description.

${constraintDoc}

## User Request
Description: ${intent.description}
User Role: ${intent.userRole}
${intent.context ? `Context: ${JSON.stringify(intent.context)}` : ''}

## Output Format
Respond with a JSON object containing:
1. "workflow": The complete LogicJson workflow
2. "confidence": A number 0-1 indicating your confidence
3. "reasoning": Brief explanation of your design choices

IMPORTANT: Output ONLY valid JSON. No markdown, no explanations outside the JSON.

Example response:
{
  "workflow": { ... },
  "confidence": 0.95,
  "reasoning": "Created a 3-step workflow with email validation and notification"
}
`;
    }

    static buildFormPrompt(request: FormGenerationRequest): string {
        const step = request.workflow.steps.find(s => s.id === request.stepId);
        if (!step) {
            throw new Error(`Step ${request.stepId} not found in workflow`);
        }

        return `
You are a form generator. Generate a FormSchema for the given workflow step.

## Workflow Context
Workflow Name: ${request.workflow.name}
Step ID: ${step.id}
Step Name: ${step.name}
Step Type: ${step.type}
Target Role: ${request.userRole}

## Handler (if action step)
${(step as any).handler ? `Handler: ${(step as any).handler}` : 'No handler (form step)'}

## Allowed Field Types
text, email, password, number, currency, phone, date, datetime, select, multiselect, checkbox, radio, textarea, file, hidden

## Required Form Structure
{
  "id": "form_${step.id}",
  "name": "Form Name",
  "workflowId": "${request.workflow.name}",
  "stepId": "${step.id}",
  "targetRole": "${request.userRole}",
  "fields": [
    {
      "id": "field_id",
      "name": "field_name", 
      "label": "Field Label",
      "type": "text|email|number|select|etc",
      "required": true|false,
      "placeholder": "optional",
      "helpText": "optional"
    }
  ],
  "submitLabel": "Submit",
  "layout": "vertical"
}

## Output Format
Respond with JSON containing:
1. "form": The complete FormSchema
2. "confidence": A number 0-1
3. "reasoning": Brief explanation

IMPORTANT: Output ONLY valid JSON.
`;
    }
}
