process.env.DATABASE_URL ??=
  'postgresql://temporal:temporal@localhost:5432/app?schema=public';
process.env.TEMPORAL_ADDRESS ??= 'localhost:7233';
process.env.TEMPORAL_NAMESPACE ??= 'default';
process.env.TEMPORAL_TASK_QUEUE ??= 'hello-task-queue';
