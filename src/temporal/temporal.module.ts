import { Module } from '@nestjs/common';
import { TemporalService } from './temporal.service';
import { WorkflowsController } from './workflows.controller';

@Module({
  controllers: [WorkflowsController],
  providers: [TemporalService],
})
export class TemporalModule {}
