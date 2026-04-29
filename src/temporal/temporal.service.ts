import { Injectable, OnModuleDestroy } from '@nestjs/common';
import {
  Client,
  Connection,
  WorkflowExecutionAlreadyStartedError,
} from '@temporalio/client';
import { createHash } from 'node:crypto';
import {
  TEMPORAL_ADDRESS,
  TEMPORAL_NAMESPACE,
  TEMPORAL_TASK_QUEUE,
} from './temporal.constants';
import type {
  ApprovalSignalInput,
  CorrectionSignalInput,
  ImportedPaymentInput,
} from './workflows';

export interface StartHelloWorkflowResponse {
  workflowId: string;
  runId: string;
  taskQueue: string;
  namespace: string;
}

export interface StartImportedPaymentWorkflowResponse {
  workflowId: string;
  runId: string;
  taskQueue: string;
  namespace: string;
  reused: boolean;
}

export interface SignalWorkflowResponse {
  workflowId: string;
  signal: string;
  accepted: boolean;
}

const IMPORTED_PAYMENT_WORKFLOW_ID_PREFIX = 'imported-payment';

function normalizeNaturalKeyPart(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase();
}

function normalizeAmount(amount: number): string {
  return Number(amount).toFixed(2);
}

function buildImportedPaymentWorkflowId(input: ImportedPaymentInput): string {
  const naturalKey = JSON.stringify({
    amount: normalizeAmount(input.amount),
    dueDate: normalizeNaturalKeyPart(input.dueDate),
    fiscalDocument: normalizeNaturalKeyPart(input.fiscalDocument),
    supplierTaxId: normalizeNaturalKeyPart(input.supplierTaxId),
  });
  const digest = createHash('sha256').update(naturalKey).digest('hex');

  return `${IMPORTED_PAYMENT_WORKFLOW_ID_PREFIX}-${digest}`;
}

@Injectable()
export class TemporalService implements OnModuleDestroy {
  private connection?: Connection;
  private client?: Client;

  async startHelloWorkflow(name: string): Promise<StartHelloWorkflowResponse> {
    const client = await this.getClient();
    const workflowId = `hello-${Date.now()}`;

    const handle = await client.workflow.start('helloWorkflow', {
      args: [{ name }],
      taskQueue: TEMPORAL_TASK_QUEUE,
      workflowId,
    });

    return {
      workflowId: handle.workflowId,
      runId: handle.firstExecutionRunId,
      taskQueue: TEMPORAL_TASK_QUEUE,
      namespace: TEMPORAL_NAMESPACE,
    };
  }

  async startImportedPaymentWorkflow(
    input: ImportedPaymentInput,
  ): Promise<StartImportedPaymentWorkflowResponse> {
    const client = await this.getClient();
    const workflowId = buildImportedPaymentWorkflowId(input);

    try {
      const handle = await client.workflow.start('importedPaymentWorkflow', {
        args: [input],
        taskQueue: TEMPORAL_TASK_QUEUE,
        workflowId,
        workflowIdReusePolicy: 'REJECT_DUPLICATE',
      });

      return {
        workflowId: handle.workflowId,
        runId: handle.firstExecutionRunId,
        taskQueue: TEMPORAL_TASK_QUEUE,
        namespace: TEMPORAL_NAMESPACE,
        reused: false,
      };
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) {
        throw error;
      }

      const handle = client.workflow.getHandle(workflowId);
      const description = await handle.describe();

      return {
        workflowId,
        runId: description.runId,
        taskQueue: TEMPORAL_TASK_QUEUE,
        namespace: TEMPORAL_NAMESPACE,
        reused: true,
      };
    }
  }

  async submitFirstApproval(
    workflowId: string,
    approval: ApprovalSignalInput,
  ): Promise<SignalWorkflowResponse> {
    return this.signalWorkflow(workflowId, 'submitFirstApproval', approval);
  }

  async submitSecondApproval(
    workflowId: string,
    approval: ApprovalSignalInput,
  ): Promise<SignalWorkflowResponse> {
    return this.signalWorkflow(workflowId, 'submitSecondApproval', approval);
  }

  async submitFiscalCorrection(
    workflowId: string,
    correction: CorrectionSignalInput,
  ): Promise<SignalWorkflowResponse> {
    return this.signalWorkflow(
      workflowId,
      'submitFiscalCorrection',
      correction,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection?.close();
  }

  private async getClient(): Promise<Client> {
    if (this.client) {
      return this.client;
    }

    this.connection = await Connection.connect({
      address: TEMPORAL_ADDRESS,
    });

    this.client = new Client({
      connection: this.connection,
      namespace: TEMPORAL_NAMESPACE,
    });

    return this.client;
  }

  private async signalWorkflow(
    workflowId: string,
    signal: string,
    input: ApprovalSignalInput | CorrectionSignalInput,
  ): Promise<SignalWorkflowResponse> {
    const client = await this.getClient();
    const handle = client.workflow.getHandle(workflowId);

    await handle.signal(signal, input);

    return {
      workflowId,
      signal,
      accepted: true,
    };
  }
}
