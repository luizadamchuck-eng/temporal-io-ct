# temporal-io

POC mínima com NestJS, Temporal.io e Postgres usando Docker Compose.

## Funcionalidades da POC

- API NestJS para iniciar workflows no Temporal.
- Worker Temporal executando a task queue `hello-task-queue`.
- Workflow simples `helloWorkflow` para validar a integração API -> Temporal -> Worker.
- Workflow `importedPaymentWorkflow` simulando pagamento importado com validação fiscal, aprovações, execução de pagamento e auditoria.
- Signals para primeira aprovação, segunda aprovação e correção fiscal manual.
- Cenários de negócio para sucesso, rejeição fiscal, correção fiscal manual, rejeição de aprovações e falha temporária com retry automático.
- Persistência da auditoria final do workflow na tabela `PaymentAudit` do Postgres da aplicação.
- Collection Postman com chamadas prontas para executar os principais cenários.

## Serviços

- `app`: API NestJS em `http://localhost:3000`
- `worker`: worker Temporal que executa workflows da task queue `hello-task-queue`
- `temporal`: Temporal Server em `localhost:7233`
- `temporal-ui`: UI do Temporal em `http://localhost:8080`
- `postgres`: Postgres compartilhado pela POC, com os databases `temporal` e `app`

## Rodando com Docker

```bash
docker compose up --build -d
```

Na primeira criação do volume, o Postgres cria:

- `temporal`: database interno usado pelo Temporal Server.
- `app`: database da aplicação, usado para a tabela de auditoria.

Aplique o schema Prisma no database da aplicação:

```bash
docker compose exec app pnpm prisma:push
```

Dispare um workflow:

```bash
curl -X POST http://localhost:3000/workflows/hello \
  -H "Content-Type: application/json" \
  -d '{"name":"Luiz"}'
```

### Auditoria no Postgres

Quando o workflow de pagamento chega a um status final, a activity `recordPaymentAudit` grava uma linha na tabela `PaymentAudit` do database `app`.

Consulte as auditorias:

```bash
docker compose exec postgres psql -U temporal -d app \
  -c 'SELECT "workflowId", "paymentId", "finalStatus", "supplierName", "amount", "createdAt" FROM "PaymentAudit" ORDER BY "createdAt" DESC;'
```

O Temporal continua sendo o responsável por orquestrar o fluxo, retries e espera por signals. O Postgres da aplicação guarda a visão de negócio consultável da auditoria.

Se o volume `temporal-postgres-data` já existia antes dessa POC, o script de criação do database `app` não roda automaticamente. Para recriar tudo em ambiente local:

```bash
docker compose down -v
docker compose up --build -d
docker compose exec app pnpm prisma:push
```

Veja a execução no Temporal UI:

```text
http://localhost:8080
```

## Usando o Postman

A collection está no arquivo `postman_collection.json`.

Para importar:

1. Abra o Postman.
2. Clique em `Import`.
3. Selecione o arquivo `postman_collection.json`.
4. Confirme que a variável da collection `baseUrl` está como `http://localhost:3000`.

Com os containers rodando e o schema Prisma aplicado, execute as requests da collection:

1. `Health Check - Hello Workflow`: inicia o workflow simples.
2. `Pagamento Importado - Iniciar Fluxo com Sucesso`: inicia o workflow de pagamento e salva automaticamente o `workflowId` na variável da collection.
3. `Pagamento Importado - Primeira Aprovação`: envia o primeiro signal de aprovação usando `{{workflowId}}`.
4. `Pagamento Importado - Segunda Aprovação`: envia o segundo signal de aprovação usando `{{workflowId}}`.

Para os cenários alternativos, execute primeiro uma request de início de fluxo que também preenche `workflowId`, depois envie os signals necessários:

- Rejeição fiscal: `Pagamento Importado - Iniciar com Rejeição Fiscal`.
- Falha temporária com retry: `Pagamento Importado - Iniciar com Falha Temporária no Pagamento`, depois envie primeira e segunda aprovação.
- Correção fiscal manual: `Pagamento Importado - Iniciar Aguardando Correção Fiscal`, depois `Pagamento Importado - Enviar Correção Fiscal`, primeira aprovação e segunda aprovação.
- Reprovação na primeira aprovação: inicie um fluxo válido e depois execute `Pagamento Importado - Reprovar Primeira Aprovação`.
- Reprovação na segunda aprovação: inicie um fluxo válido, aprove a primeira etapa e depois execute `Pagamento Importado - Reprovar Segunda Aprovação`.

## POC: Pagamento importado

Inicie um pagamento importado:

```bash
curl -X POST http://localhost:3000/workflows/imported-payments \
  -H "Content-Type: application/json" \
  -d '{
    "supplierName": "Fornecedor POC",
    "supplierTaxId": "12345678000190",
    "amount": 2500,
    "dueDate": "2026-05-10",
    "fiscalDocument": "NF-1000",
    "costCenter": "ENG",
    "bankAccount": {
      "bank": "001",
      "agency": "1234",
      "account": "98765-0",
      "pixKey": "financeiro@fornecedor.com"
    },
    "fiscalScenario": "valid",
    "paymentScenario": "success"
  }'
```

O retorno contém o `workflowId`. Use esse valor para enviar as aprovações:

```bash
curl -X POST http://localhost:3000/workflows/imported-payments/<workflowId>/first-approval \
  -H "Content-Type: application/json" \
  -d '{
    "approved": true,
    "approver": "gestor.area",
    "comment": "Despesa validada pelo centro de custo."
  }'
```

```bash
curl -X POST http://localhost:3000/workflows/imported-payments/<workflowId>/second-approval \
  -H "Content-Type: application/json" \
  -d '{
    "approved": true,
    "approver": "financeiro",
    "comment": "Pagamento liberado."
  }'
```

### Cenário: rejeição fiscal

Para encerrar o workflow antes das aprovações, inicie o pagamento com:

```json
{
  "fiscalScenario": "rejected",
  "paymentScenario": "success"
}
```

### Cenário: falha temporária no pagamento

Para demonstrar retry automático na activity de pagamento, inicie o pagamento com:

```json
{
  "fiscalScenario": "valid",
  "paymentScenario": "temporaryFailure"
}
```

Depois envie as duas aprovações normalmente. A primeira tentativa de pagamento falha com erro temporário e o Temporal executa retry até concluir o pagamento.

### Cenário: correção fiscal manual

Para pausar o workflow aguardando ajuste manual, inicie o pagamento com `fiscalScenario` igual a `correctionRequired`. Depois envie a correção:

```bash
curl -X POST http://localhost:3000/workflows/imported-payments/<workflowId>/correction \
  -H "Content-Type: application/json" \
  -d '{
    "correctedBy": "analista.fiscal",
    "comment": "Documento fiscal corrigido.",
    "fiscalScenario": "valid",
    "updates": {
      "fiscalDocument": "NF-1000-CORRIGIDA"
    }
  }'
```

## Rodando localmente

Instale as dependências:

```bash
pnpm install
```

Suba Temporal e Postgres:

```bash
docker compose up postgres temporal temporal-ui -d
```

Configure a variável de ambiente para o Prisma:

```bash
export DATABASE_URL="postgresql://temporal:temporal@localhost:5432/app?schema=public"
pnpm prisma:push
```

Em um terminal, rode a API:

```bash
pnpm start:dev
```

Em outro terminal, rode o worker:

```bash
pnpm start:worker
```

## Validação

```bash
pnpm lint
pnpm build
pnpm test
```

### Teste e2e do fluxo feliz

O teste e2e em `test/app.e2e-spec.ts` executa um fluxo parecido com a collection do Postman: inicia um pagamento importado, envia as duas aprovações e valida no Postgres se a auditoria foi gravada com status `PAID`.

Para rodar, suba o Postgres e o Temporal:

```bash
docker compose up postgres temporal temporal-ui -d
```

Aplique o schema Prisma:

```bash
export DATABASE_URL="postgresql://temporal:temporal@localhost:5432/app?schema=public"
pnpm prisma:push
```

Execute o e2e:

```bash
pnpm test:e2e
```

O teste sobe a API Nest em memória e inicia um worker Temporal dentro do próprio Jest para processar o workflow.
