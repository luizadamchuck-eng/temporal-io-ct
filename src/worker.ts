import { NativeConnection, Worker } from '@temporalio/worker';
import * as activities from './temporal/activities';
import {
  TEMPORAL_ADDRESS,
  TEMPORAL_NAMESPACE,
  TEMPORAL_TASK_QUEUE,
} from './temporal/temporal.constants';

const RETRY_ATTEMPTS = 30;
const RETRY_DELAY_MS = 2_000;

async function connectWithRetry(): Promise<NativeConnection> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await NativeConnection.connect({
        address: TEMPORAL_ADDRESS,
      });
    } catch (error) {
      lastError = error;
      console.log(
        `Temporal connection failed, retrying (${attempt}/${RETRY_ATTEMPTS})...`,
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }

  throw lastError;
}

async function bootstrapWorker(): Promise<void> {
  const connection = await connectWithRetry();

  const worker = await Worker.create({
    activities,
    connection,
    namespace: TEMPORAL_NAMESPACE,
    taskQueue: TEMPORAL_TASK_QUEUE,
    workflowsPath: require.resolve('./temporal/workflows'),
  });

  console.log(
    `Temporal worker listening on "${TEMPORAL_TASK_QUEUE}" at ${TEMPORAL_ADDRESS}`,
  );

  await worker.run();
}

bootstrapWorker().catch((error: unknown) => {
  console.error('Temporal worker failed to start', error);
  process.exit(1);
});
