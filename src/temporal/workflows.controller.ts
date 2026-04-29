import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  SignalWorkflowResponse,
  StartHelloWorkflowResponse,
  StartImportedPaymentWorkflowResponse,
  TemporalService,
} from './temporal.service';
import type {
  ApprovalSignalInput,
  CorrectionSignalInput,
  ImportedPaymentInput,
} from './workflows';

interface StartHelloWorkflowBody {
  name?: string;
}

@Controller('workflows')
export class WorkflowsController {
  constructor(private readonly temporalService: TemporalService) {}

  @Post('hello')
  startHelloWorkflow(
    @Body() body: StartHelloWorkflowBody = {},
  ): Promise<StartHelloWorkflowResponse> {
    return this.temporalService.startHelloWorkflow(body.name ?? 'Temporal');
  }

  @Post('imported-payments')
  startImportedPaymentWorkflow(
    @Body() body: ImportedPaymentInput,
  ): Promise<StartImportedPaymentWorkflowResponse> {
    return this.temporalService.startImportedPaymentWorkflow(body);
  }

  @Post('imported-payments/:workflowId/first-approval')
  submitFirstApproval(
    @Param('workflowId') workflowId: string,
    @Body() body: ApprovalSignalInput,
  ): Promise<SignalWorkflowResponse> {
    return this.temporalService.submitFirstApproval(workflowId, body);
  }

  @Post('imported-payments/:workflowId/second-approval')
  submitSecondApproval(
    @Param('workflowId') workflowId: string,
    @Body() body: ApprovalSignalInput,
  ): Promise<SignalWorkflowResponse> {
    return this.temporalService.submitSecondApproval(workflowId, body);
  }

  @Post('imported-payments/:workflowId/correction')
  submitFiscalCorrection(
    @Param('workflowId') workflowId: string,
    @Body() body: CorrectionSignalInput,
  ): Promise<SignalWorkflowResponse> {
    return this.temporalService.submitFiscalCorrection(workflowId, body);
  }
}
