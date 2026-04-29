import { prisma } from '../database/prisma';
import type {
  ApprovalSignalInput,
  CorrectionSignalInput,
  ImportedPaymentInput,
  PaymentWorkflowStatus,
} from './workflows';

export interface ImportedPaymentRecord extends ImportedPaymentInput {
  paymentId: string;
  importedAt: string;
  status: 'IMPORTED' | 'FISCAL_CORRECTION_APPLIED';
}

export interface FiscalValidationResult {
  status: 'validated' | 'rejected' | 'correctionRequired';
  reason?: string;
}

export interface ApplyFiscalCorrectionInput {
  payment: ImportedPaymentRecord;
  correction?: CorrectionSignalInput;
}

export interface PaymentExecutionResult {
  transactionId: string;
  paidAt: string;
}

export interface AuditInput {
  workflowId: string;
  runId?: string;
  payment: ImportedPaymentRecord;
  status: PaymentWorkflowStatus;
  firstApproval?: ApprovalSignalInput;
  secondApproval?: ApprovalSignalInput;
  paymentExecution?: PaymentExecutionResult;
  reason?: string;
}

export interface AuditResult {
  auditId: string;
  recordedAt: string;
}

type JsonValue =
  | string
  | number
  | boolean
  | Array<JsonValue | null>
  | { [key: string]: JsonValue | null };

const temporaryPaymentFailuresByPaymentId = new Map<string, number>();

export async function sayHello(name: string): Promise<string> {
  const greeting = await Promise.resolve(`Hello, ${name}!`);

  return greeting;
}

export async function registerImportedPayment(
  input: ImportedPaymentInput,
): Promise<ImportedPaymentRecord> {
  await Promise.resolve();

  const paymentId = [
    'payment',
    input.supplierTaxId,
    input.fiscalDocument,
    Number(input.amount).toFixed(2),
    input.dueDate,
  ].join('-');

  return {
    ...input,
    importedAt: new Date().toISOString(),
    paymentId,
    status: 'IMPORTED',
  };
}

export async function validateFiscalData(
  payment: ImportedPaymentRecord,
): Promise<FiscalValidationResult> {
  await Promise.resolve();

  if (payment.fiscalScenario === 'valid') {
    return { status: 'validated' };
  }

  if (payment.fiscalScenario === 'rejected') {
    return {
      reason: 'Documento fiscal inválido ou divergente para a POC.',
      status: 'rejected',
    };
  }

  return {
    reason: 'Pagamento aguardando correção fiscal manual.',
    status: 'correctionRequired',
  };
}

export async function applyFiscalCorrection({
  correction,
  payment,
}: ApplyFiscalCorrectionInput): Promise<ImportedPaymentRecord> {
  await Promise.resolve();

  return {
    ...payment,
    ...correction?.updates,
    fiscalScenario: correction?.fiscalScenario ?? 'valid',
    status: 'FISCAL_CORRECTION_APPLIED',
  };
}

export async function executeApprovedPayment(
  payment: ImportedPaymentRecord,
): Promise<PaymentExecutionResult> {
  await Promise.resolve();

  if (payment.paymentScenario === 'temporaryFailure') {
    const failures =
      temporaryPaymentFailuresByPaymentId.get(payment.paymentId) ?? 0;

    if (failures < 1) {
      temporaryPaymentFailuresByPaymentId.set(payment.paymentId, failures + 1);
      throw new Error('Banco temporariamente indisponível para a POC.');
    }
  }

  return {
    paidAt: new Date().toISOString(),
    transactionId: `tx-${payment.paymentId}`,
  };
}

export async function recordPaymentAudit(
  input: AuditInput,
): Promise<AuditResult> {
  const recordedAt = new Date();
  const payload = JSON.parse(JSON.stringify(input)) as JsonValue;

  const audit = await prisma.paymentAudit.upsert({
    create: {
      amount: input.payment.amount,
      failureReason: input.reason,
      finalStatus: input.status,
      firstApprovalComment: input.firstApproval?.comment,
      firstApprover: input.firstApproval?.approver,
      fiscalDocument: input.payment.fiscalDocument,
      finishedAt: recordedAt,
      importedAt: new Date(input.payment.importedAt),
      paymentId: input.payment.paymentId,
      payload,
      runId: input.runId,
      secondApprovalComment: input.secondApproval?.comment,
      secondApprover: input.secondApproval?.approver,
      supplierName: input.payment.supplierName,
      supplierTaxId: input.payment.supplierTaxId,
      transactionId: input.paymentExecution?.transactionId,
      workflowId: input.workflowId,
    },
    update: {},
    where: {
      workflowId_finalStatus: {
        finalStatus: input.status,
        workflowId: input.workflowId,
      },
    },
  });

  return {
    auditId: audit.id,
    recordedAt: audit.createdAt.toISOString(),
  };
}
