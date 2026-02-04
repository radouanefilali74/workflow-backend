// Prisma Seed File - Create initial data for development
import { PrismaClient, UserRole, HandlerStatus } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
    console.log('🌱 Seeding database...');

    // Create test users
    const adminPassword = await bcrypt.hash('admin123', 12);
    const agentPassword = await bcrypt.hash('agent123', 12);
    const customerPassword = await bcrypt.hash('customer123', 12);

    const admin = await prisma.user.upsert({
        where: { email: 'admin@workflow.dev' },
        update: {},
        create: {
            email: 'admin@workflow.dev',
            password: adminPassword,
            name: 'Admin User',
            role: UserRole.ADMIN,
        },
    });
    console.log(`✅ Created admin user: ${admin.email}`);

    const agent = await prisma.user.upsert({
        where: { email: 'agent@workflow.dev' },
        update: {},
        create: {
            email: 'agent@workflow.dev',
            password: agentPassword,
            name: 'Agent User',
            role: UserRole.AGENT,
        },
    });
    console.log(`✅ Created agent user: ${agent.email}`);

    const customer = await prisma.user.upsert({
        where: { email: 'customer@workflow.dev' },
        update: {},
        create: {
            email: 'customer@workflow.dev',
            password: customerPassword,
            name: 'Customer User',
            role: UserRole.CUSTOMER,
        },
    });
    console.log(`✅ Created customer user: ${customer.email}`);

    // Seed handlers in database
    const handlers = [
        {
            name: 'EmailService.validate',
            service: 'EmailService',
            method: 'validate',
            description: 'Validates email format and optionally checks if email exists',
            inputSchema: { type: 'object', properties: { email: { type: 'string' }, checkExists: { type: 'boolean' } } },
            outputSchema: { type: 'object', properties: { valid: { type: 'boolean' }, email: { type: 'string' } } },
            timeout: 2000,
            retryCount: 3,
        },
        {
            name: 'CreditService.check',
            service: 'CreditService',
            method: 'check',
            description: 'Checks credit score for a user by SSN or user ID',
            inputSchema: { type: 'object', properties: { userId: { type: 'string' }, ssn: { type: 'string' } } },
            outputSchema: { type: 'object', properties: { score: { type: 'number' }, tier: { type: 'string' }, approved: { type: 'boolean' } } },
            timeout: 3000,
            retryCount: 2,
        },
        {
            name: 'NotificationService.send',
            service: 'NotificationService',
            method: 'send',
            description: 'Sends email, SMS, or push notification to user',
            inputSchema: { type: 'object', properties: { userId: { type: 'string' }, type: { type: 'string' }, message: { type: 'string' } } },
            outputSchema: { type: 'object', properties: { sent: { type: 'boolean' }, notificationId: { type: 'string' } } },
            timeout: 5000,
            retryCount: 3,
        },
        {
            name: 'LoanService.approve',
            service: 'LoanService',
            method: 'approve',
            description: 'Approves a loan application based on credit score and amount',
            inputSchema: { type: 'object', properties: { applicationId: { type: 'string' }, userId: { type: 'string' }, amount: { type: 'number' }, creditScore: { type: 'number' } } },
            outputSchema: { type: 'object', properties: { approved: { type: 'boolean' }, loanId: { type: 'string' }, approvedAmount: { type: 'number' } } },
            timeout: 3000,
            retryCount: 2,
        },
        {
            name: 'EscalationService.create',
            service: 'EscalationService',
            method: 'create',
            description: 'Creates an escalation ticket for agent review',
            inputSchema: { type: 'object', properties: { type: { type: 'string' }, priority: { type: 'string' }, userId: { type: 'string' }, reason: { type: 'string' } } },
            outputSchema: { type: 'object', properties: { ticketId: { type: 'string' }, estimatedResponseTime: { type: 'string' } } },
            timeout: 2000,
            retryCount: 3,
        },
    ];

    for (const handler of handlers) {
        await prisma.handler.upsert({
            where: { name: handler.name },
            update: handler,
            create: {
                ...handler,
                status: HandlerStatus.ACTIVE,
            },
        });
        console.log(`✅ Created handler: ${handler.name}`);
    }

    console.log('\n🎉 Seeding completed!');
    console.log('\n📋 Test Credentials:');
    console.log('  Admin:    admin@workflow.dev / admin123');
    console.log('  Agent:    agent@workflow.dev / agent123');
    console.log('  Customer: customer@workflow.dev / customer123');
}

main()
    .catch((e) => {
        console.error('❌ Seeding failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
