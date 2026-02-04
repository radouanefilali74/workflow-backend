// FormSchema - Dynamic Form Definition Model
// Used by FormAgent to generate forms from workflow decision points

import { z } from 'zod';

// ============================================
// Field Types (Constrained - no hallucinations)
// ============================================

export const FieldTypeEnum = z.enum([
    'text',
    'email',
    'password',
    'number',
    'currency',
    'phone',
    'date',
    'datetime',
    'select',
    'multiselect',
    'checkbox',
    'radio',
    'textarea',
    'file',
    'hidden',
]);

// ============================================
// Validation Rule Schema
// ============================================

export const ValidationRuleSchema = z.object({
    type: z.enum([
        'required',
        'minLength',
        'maxLength',
        'min',
        'max',
        'pattern',
        'email',
        'phone',
        'custom',
    ]),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    message: z.string(),
});

// ============================================
// Conditional Visibility Schema
// ============================================

export const ConditionalVisibilitySchema = z.object({
    dependsOn: z.string(), // Field ID
    operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'empty', 'notEmpty']),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
});

// ============================================
// Select Option Schema
// ============================================

export const SelectOptionSchema = z.object({
    label: z.string(),
    value: z.union([z.string(), z.number()]),
    disabled: z.boolean().optional(),
    description: z.string().optional(),
});

// ============================================
// Form Field Schema
// ============================================

export const FormFieldSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    label: z.string(),
    type: FieldTypeEnum,

    // Value configuration
    defaultValue: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
    placeholder: z.string().optional(),

    // For select/radio/checkbox fields
    options: z.array(SelectOptionSchema).optional(),

    // For number/currency fields
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().optional(),

    // For text fields
    minLength: z.number().optional(),
    maxLength: z.number().optional(),
    pattern: z.string().optional(), // Regex pattern

    // Validation
    required: z.boolean().default(false),
    validations: z.array(ValidationRuleSchema).optional(),

    // Conditional visibility
    showIf: ConditionalVisibilitySchema.optional(),
    hideIf: ConditionalVisibilitySchema.optional(),

    // UI hints
    helpText: z.string().optional(),
    className: z.string().optional(),
    disabled: z.boolean().optional(),
    readonly: z.boolean().optional(),

    // Role-based visibility
    visibleTo: z.array(z.enum(['admin', 'agent', 'customer'])).optional(),

    // Metadata
    metadata: z.record(z.unknown()).optional(),
});

// ============================================
// Form Section Schema (for grouping fields)
// ============================================

export const FormSectionSchema = z.object({
    id: z.string(),
    title: z.string(),
    description: z.string().optional(),
    fields: z.array(z.string()), // Field IDs
    collapsible: z.boolean().optional(),
    defaultCollapsed: z.boolean().optional(),
});

// ============================================
// Main FormSchema
// ============================================

export const FormSchemaDefinition = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
    version: z.string().default('1.0'),

    // Reference to workflow
    workflowId: z.string(),
    stepId: z.string(),

    // Form configuration
    fields: z.array(FormFieldSchema).min(1),
    sections: z.array(FormSectionSchema).optional(),

    // Layout
    layout: z.enum(['vertical', 'horizontal', 'grid']).default('vertical'),
    columns: z.number().min(1).max(4).optional(),

    // Submission
    submitLabel: z.string().default('Submit'),
    cancelLabel: z.string().default('Cancel'),
    showCancel: z.boolean().default(true),

    // Target role
    targetRole: z.enum(['admin', 'agent', 'customer']).default('customer'),

    // Metadata
    metadata: z.object({
        createdAt: z.string().optional(),
        updatedAt: z.string().optional(),
    }).optional(),
});

// ============================================
// TypeScript Types
// ============================================

export type FieldType = z.infer<typeof FieldTypeEnum>;
export type ValidationRule = z.infer<typeof ValidationRuleSchema>;
export type ConditionalVisibility = z.infer<typeof ConditionalVisibilitySchema>;
export type SelectOption = z.infer<typeof SelectOptionSchema>;
export type FormField = z.infer<typeof FormFieldSchema>;
export type FormSection = z.infer<typeof FormSectionSchema>;
export type FormSchema = z.infer<typeof FormSchemaDefinition>;

// ============================================
// Validation Helper
// ============================================

export function validateFormSchema(data: unknown): {
    valid: boolean;
    data?: FormSchema;
    errors?: z.ZodError;
} {
    const result = FormSchemaDefinition.safeParse(data);
    if (result.success) {
        return { valid: true, data: result.data };
    }
    return { valid: false, errors: result.error };
}

// ============================================
// Factory Functions
// ============================================

export function createField(
    id: string,
    name: string,
    label: string,
    type: FieldType,
    config: Partial<FormField> = {}
): FormField {
    return {
        id,
        name,
        label,
        type,
        required: false,
        ...config,
    };
}

export function createTextField(
    id: string,
    label: string,
    config: Partial<FormField> = {}
): FormField {
    return createField(id, id, label, 'text', config);
}

export function createEmailField(
    id: string,
    label: string,
    config: Partial<FormField> = {}
): FormField {
    return createField(id, id, label, 'email', {
        validations: [{ type: 'email', message: 'Please enter a valid email address' }],
        ...config,
    });
}

export function createSelectField(
    id: string,
    label: string,
    options: SelectOption[],
    config: Partial<FormField> = {}
): FormField {
    return createField(id, id, label, 'select', { options, ...config });
}

export function createNumberField(
    id: string,
    label: string,
    config: Partial<FormField> = {}
): FormField {
    return createField(id, id, label, 'number', config);
}
