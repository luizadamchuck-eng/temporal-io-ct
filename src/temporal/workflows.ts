import {
  condition,
  defineSignal,
  proxyActivities,
  setHandler,
  workflowInfo,
} from '@temporalio/workflow';
import type * as activities from './activities';

export interface HelloWorkflowInput {
  name: string;
}

export interface HelloWorkflowResult {
  greeting: string;
}

const { sayHello } = proxyActivities<typeof activities>({
  startToCloseTimeout: '1 minute',
});

const paymentActivities = proxyActivities<typeof activities>({
  startToCloseTimeout: '1 minute',
});

const retryablePaymentActivities = proxyActivities<typeof activities>({
  retry: {
    backoffCoefficient: 1,
    initialInterval: '2 seconds',
    maximumAttempts: 3,
  },
  startToCloseTimeout: '1 minute',
});

export type FiscalScenario = 'valid' | 'rejected' | 'correctionRequired';

export type PaymentScenario = 'success' | 'temporaryFailure';

export type PaymentWorkflowStatus =
  | 'PAID'
  | 'FISCAL_REJECTED'
  | 'FIRST_APPROVAL_REJECTED'
  | 'SECOND_APPROVAL_REJECTED'
  | 'PAYMENT_FAILED_MANUAL_REVIEW';

export interface ImportedPaymentInput {
  supplierName: string;
  supplierTaxId: string;
  amount: number;
  dueDate: string;
  fiscalDocument: string;
  costCenter: string;
  bankAccount: {
    bank: string;
    agency: string;
    account: string;
    pixKey?: string;
  };
  fiscalScenario: FiscalScenario;
  paymentScenario: PaymentScenario;
}

export interface ApprovalSignalInput {
  approved: boolean;
  approver: string;
  comment?: string;
}

export interface CorrectionSignalInput {
  correctedBy: string;
  comment?: string;
  fiscalScenario?: FiscalScenario;
  updates?: Partial<
    Pick<
      ImportedPaymentInput,
      | 'supplierName'
      | 'supplierTaxId'
      | 'amount'
      | 'dueDate'
      | 'fiscalDocument'
      | 'costCenter'
      | 'bankAccount'
    >
  >;
}

export interface ImportedPaymentWorkflowResult {
  paymentId: string;
  status: PaymentWorkflowStatus;
  auditId: string;
  reason?: string;
  transactionId?: string;
}

export const firstApprovalSignal = defineSignal<[ApprovalSignalInput]>(
  'submitFirstApproval',
);

export const secondApprovalSignal = defineSignal<[ApprovalSignalInput]>(
  'submitSecondApproval',
);

export const fiscalCorrectionSignal = defineSignal<[CorrectionSignalInput]>(
  'submitFiscalCorrection',
);

export async function helloWorkflow(
  input: HelloWorkflowInput,
): Promise<HelloWorkflowResult> {
  const greeting = await sayHello(input.name);

  return { greeting };
}

export async function importedPaymentWorkflow(
  input: ImportedPaymentInput,
): Promise<ImportedPaymentWorkflowResult> {
  const { runId, workflowId } = workflowInfo();
  const auditContext = { runId, workflowId };
  let firstApproval: ApprovalSignalInput | undefined;
  let secondApproval: ApprovalSignalInput | undefined;
  let fiscalCorrection: CorrectionSignalInput | undefined;

  setHandler(firstApprovalSignal, (approval) => {
    if (firstApproval !== undefined) {
      return;
    }

    firstApproval = approval;
  });

  setHandler(secondApprovalSignal, (approval) => {
    if (secondApproval !== undefined) {
      return;
    }

    secondApproval = approval;
  });

  setHandler(fiscalCorrectionSignal, (correction) => {
    fiscalCorrection = correction;
  });

  let payment = await paymentActivities.registerImportedPayment(input);

  while (true) {
    const validation = await paymentActivities.validateFiscalData(payment);

    if (validation.status === 'validated') {
      break;
    }

    if (validation.status === 'rejected') {
      const audit = await paymentActivities.recordPaymentAudit({
        ...auditContext,
        payment,
        status: 'FISCAL_REJECTED',
        reason: validation.reason,
      });

      return {
        auditId: audit.auditId,
        paymentId: payment.paymentId,
        reason: validation.reason,
        status: 'FISCAL_REJECTED',
      };
    }

    await condition(() => fiscalCorrection !== undefined);

    payment = await paymentActivities.applyFiscalCorrection({
      correction: fiscalCorrection,
      payment,
    });
    fiscalCorrection = undefined;
  }

  await condition(() => firstApproval !== undefined);

  if (firstApproval === undefined) {
    throw new Error('First approval signal was not received.');
  }

  const resolvedFirstApproval = firstApproval;

  if (!resolvedFirstApproval.approved) {
    const audit = await paymentActivities.recordPaymentAudit({
      ...auditContext,
      firstApproval: resolvedFirstApproval,
      payment,
      reason: resolvedFirstApproval.comment,
      status: 'FIRST_APPROVAL_REJECTED',
    });

    return {
      auditId: audit.auditId,
      paymentId: payment.paymentId,
      reason: resolvedFirstApproval.comment,
      status: 'FIRST_APPROVAL_REJECTED',
    };
  }

  await condition(() => secondApproval !== undefined);

  if (secondApproval === undefined) {
    throw new Error('Second approval signal was not received.');
  }

  const resolvedSecondApproval = secondApproval;

  if (!resolvedSecondApproval.approved) {
    const audit = await paymentActivities.recordPaymentAudit({
      ...auditContext,
      firstApproval: resolvedFirstApproval,
      payment,
      reason: resolvedSecondApproval.comment,
      secondApproval: resolvedSecondApproval,
      status: 'SECOND_APPROVAL_REJECTED',
    });

    return {
      auditId: audit.auditId,
      paymentId: payment.paymentId,
      reason: resolvedSecondApproval.comment,
      status: 'SECOND_APPROVAL_REJECTED',
    };
  }

  try {
    const paymentExecution =
      await retryablePaymentActivities.executeApprovedPayment(payment);
    const audit = await paymentActivities.recordPaymentAudit({
      ...auditContext,
      firstApproval: resolvedFirstApproval,
      payment,
      paymentExecution,
      secondApproval: resolvedSecondApproval,
      status: 'PAID',
    });

    return {
      auditId: audit.auditId,
      paymentId: payment.paymentId,
      status: 'PAID',
      transactionId: paymentExecution.transactionId,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Payment failed';
    const audit = await paymentActivities.recordPaymentAudit({
      ...auditContext,
      firstApproval: resolvedFirstApproval,
      payment,
      reason,
      secondApproval: resolvedSecondApproval,
      status: 'PAYMENT_FAILED_MANUAL_REVIEW',
    });

    return {
      auditId: audit.auditId,
      paymentId: payment.paymentId,
      reason,
      status: 'PAYMENT_FAILED_MANUAL_REVIEW',
    };
  }
}
