import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NativeConnection, Worker } from '@temporalio/worker';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { prisma as prismaClient } from '../src/database/prisma.js';
import * as activities from '../src/temporal/activities.js';

interface PaymentAuditRecord {
  finalStatus: string;
  firstApprover: string | null;
  fiscalDocument: string;
  paymentId: string;
  secondApprover: string | null;
  supplierName: string;
  supplierTaxId: string;
  transactionId: string | null;
  workflowId: string;
}

interface PrismaClientLike {
  paymentAudit: {
    count: (args: {
      where: {
        finalStatus: string;
        workflowId: string;
      };
    }) => Promise<number>;
    findFirst: (args: {
      where: {
        finalStatus: string;
        workflowId: string;
      };
    }) => Promise<PaymentAuditRecord | null>;
  };
  $disconnect: () => Promise<void>;
}

jest.setTimeout(30_000);

const prisma = prismaClient as unknown as PrismaClientLike;

const waitFor = async <T>(
  callback: () => Promise<T | null>,
  timeoutMs = 15_000,
  intervalMs = 500,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const result = await callback();

    if (result) {
      return result;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(`Condition was not met within ${timeoutMs}ms.`);
};

describe('Imported payment workflow (e2e)', () => {
  let app: INestApplication<App>;
  let connection: NativeConnection;
  let worker: Worker;
  let workerRun: Promise<void> | undefined;

  beforeAll(async () => {
    connection = await NativeConnection.connect({
      address: process.env.TEMPORAL_ADDRESS!,
    });

    worker = await Worker.create({
      activities,
      connection,
      namespace: process.env.TEMPORAL_NAMESPACE!,
      taskQueue: process.env.TEMPORAL_TASK_QUEUE!,
      workflowsPath: require.resolve('../src/temporal/workflows'),
    });
    workerRun = worker.run();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('processa um pagamento importado aprovado e grava auditoria no Postgres', async () => {
    const fiscalDocument = `NF-E2E-SUCCESS-${Date.now()}`;
    const importedPaymentPayload = {
      amount: 2500,
      bankAccount: {
        account: '98765-0',
        agency: '1234',
        bank: '001',
        pixKey: 'financeiro@fornecedor.com',
      },
      costCenter: 'ENG',
      dueDate: '2026-05-10',
      fiscalDocument,
      fiscalScenario: 'valid',
      paymentScenario: 'success',
      supplierName: 'Fornecedor E2E',
      supplierTaxId: '12345678000190',
    };

    const startResponse = await request(app.getHttpServer())
      .post('/workflows/imported-payments')
      .send(importedPaymentPayload)
      .expect(201);

    const workflowId = startResponse.body.workflowId as string;
    expect(workflowId).toEqual(expect.stringContaining('imported-payment-'));
    expect(startResponse.body.reused).toBe(false);

    const duplicateStartResponse = await request(app.getHttpServer())
      .post('/workflows/imported-payments')
      .send(importedPaymentPayload)
      .expect(201);

    expect(duplicateStartResponse.body.workflowId).toBe(workflowId);
    expect(duplicateStartResponse.body.reused).toBe(true);

    await request(app.getHttpServer())
      .post(`/workflows/imported-payments/${workflowId}/first-approval`)
      .send({
        approved: true,
        approver: 'gestor.area',
        comment: 'Despesa validada pelo centro de custo.',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/workflows/imported-payments/${workflowId}/first-approval`)
      .send({
        approved: false,
        approver: 'gestor.reenvio',
        comment: 'Reenvio duplicado deve ser ignorado.',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/workflows/imported-payments/${workflowId}/second-approval`)
      .send({
        approved: true,
        approver: 'financeiro',
        comment: 'Pagamento liberado.',
      })
      .expect(201);

    const audit = await waitFor(() =>
      prisma.paymentAudit.findFirst({
        where: {
          finalStatus: 'PAID',
          workflowId,
        },
      }),
    );

    expect(audit).toMatchObject({
      finalStatus: 'PAID',
      firstApprover: 'gestor.area',
      fiscalDocument,
      secondApprover: 'financeiro',
      supplierName: 'Fornecedor E2E',
      supplierTaxId: '12345678000190',
      workflowId,
    });
    expect(audit.transactionId).toEqual(expect.stringContaining(audit.paymentId));

    await expect(
      prisma.paymentAudit.count({
        where: {
          finalStatus: 'PAID',
          workflowId,
        },
      }),
    ).resolves.toBe(1);
  });

  afterAll(async () => {
    await app?.close();
    worker?.shutdown();
    if (workerRun) {
      await workerRun;
    }
    await connection?.close();
    await prisma.$disconnect();
  });
});
