import { HandlerRegistry } from '../HandlerRegistry.js';
import { WorkflowIntent, FormGenerationRequest } from './IAIService.js';
import { LogicJson } from '../../models/LogicJson.js';

export class PromptBuilder {
    static buildConstraintDocument(): string {
        const handlers = HandlerRegistry.getAllHandlers();

        // Build detailed handler documentation including input requirements
        const handlerDocs = handlers.map(h => {
            return `### ${h.name}
- Description: ${h.description}
- Required Inputs: ${h.inputDescription}
- Returns: ${h.outputDescription}`;
        }).join('\n\n');

        return `
# Constraint Document for Workflow Generation

## Available Handlers (ONLY USE THESE)
${handlerDocs}

## Allowed Step Types
- action: Execute a registered handler (MUST include all required parameters)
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
      "parameters": [{ "name": "param", "value": "value or context.path", "source": "literal" | "context" | "input" }],
      "nextStep": "next_step_id (optional)",
      "condition": { "field": "fieldName", "operator": "eq|ne|gt|lt", "value": "compareValue" },
      "onTrue": "step_id (for condition steps)",
      "onFalse": "step_id (for condition steps)",
      "timeout": 2000
    }
  ]
}

## CRITICAL PARAMETER RULES
1. EVERY action step MUST include parameters for ALL required inputs listed in the handler documentation
2. For "source": "literal" - the "value" is the actual value (e.g., "review", 100, true)
3. For "source": "context" - the "value" is the PATH to look up (e.g., "checkCredit.data.score", "inputs.userId")
4. For "source": "input" - the "value" is the input field name to use

## Parameter Examples
- Literal string: { "name": "type", "value": "review", "source": "literal" }
- Literal number: { "name": "amount", "value": 50000, "source": "literal" }
- From previous step: { "name": "creditScore", "value": "checkCredit.data.score", "source": "context" }
- From user input: { "name": "email", "value": "email", "source": "input" }
- From context variable: { "name": "userId", "value": "inputs.userId", "source": "context" }

## RULES (MUST FOLLOW)
1. ONLY use handlers from the list above
2. NEVER invent new handler names
3. All step IDs must be unique
4. All step references must point to existing steps
5. Condition steps MUST have onTrue and onFalse
6. Action steps MUST have a valid handler AND all required parameters
7. When data comes from a previous step, use source: "context" with the path like "stepId.data.fieldName"
8. Always include "inputs.userId" or similar for userId parameters if not collected elsewhere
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

## Critical Reminders
- EVERY action step MUST have parameters array with ALL required inputs from the handler documentation
- If a handler needs userId, include it: { "name": "userId", "value": "inputs.userId", "source": "context" }
- If a handler needs data from a previous step, reference it: { "name": "score", "value": "stepId.data.score", "source": "context" }
- For enum values like type/priority, use literal source with valid enum value

## Complete EscalationService.create Example (FOLLOW THIS PATTERN)
When using EscalationService.create, you MUST include ALL of these parameters:
{
  "id": "escalate_step",
  "name": "Escalate for Review",
  "type": "action",
  "handler": "EscalationService.create",
  "parameters": [
    { "name": "type", "value": "review", "source": "literal" },
    { "name": "priority", "value": "high", "source": "literal" },
    { "name": "userId", "value": "inputs.userId", "source": "context" },
    { "name": "reason", "value": "Requires manual review", "source": "literal" }
  ]
}

## Complete LoanService.approve Example
When using LoanService.approve, you MUST include ALL of these parameters:
{
  "id": "approve_loan",
  "name": "Approve Loan",
  "type": "action",
  "handler": "LoanService.approve",
  "parameters": [
    { "name": "applicationId", "value": "inputs.applicationId", "source": "context" },
    { "name": "userId", "value": "inputs.userId", "source": "context" },
    { "name": "amount", "value": "inputs.amount", "source": "context" },
    { "name": "creditScore", "value": "checkCredit.data.score", "source": "context" }
  ]
}

## Complete NotificationService.send Example
When using NotificationService.send, you MUST include ALL of these parameters:
{
  "id": "notify_user",
  "name": "Send Notification",
  "type": "action",
  "handler": "NotificationService.send",
  "parameters": [
    { "name": "userId", "value": "inputs.userId", "source": "context" },
    { "name": "type", "value": "email", "source": "literal" },
    { "name": "template", "value": "loan_approved", "source": "literal" },
    { "name": "data", "value": {}, "source": "literal" }
  ]
}

## Output Format
Respond with a JSON object containing:
1. "workflow": The complete LogicJson workflow with ALL handler parameters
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
