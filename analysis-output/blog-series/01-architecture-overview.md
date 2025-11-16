# Understanding n8n: Architecture and Core Concepts

**Analysis based on commit:** [`ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739)

## Introduction

n8n is a sophisticated workflow automation platform that has evolved into a production-ready, enterprise-grade system serving thousands of users. Built entirely in TypeScript, it demonstrates how a modern monorepo can elegantly separate concerns while maintaining cohesive functionality. This first post in our technical series explores n8n's architectural foundations, design decisions, and core abstractions that make it both powerful and maintainable.

Whether you're considering contributing to n8n, building similar workflow systems, or simply interested in modern TypeScript architecture, this deep dive will illuminate the patterns and practices that make n8n tick.

## High-Level Architecture

### The Monorepo Structure

n8n is organized as a **pnpm workspace monorepo** containing **45 packages** orchestrated by **Turbo**. This isn't just code organization—it's a deliberate architectural choice that enables:

- **Independent package development** with clear boundaries
- **Parallel builds** and incremental compilation
- **Shared code** without duplication
- **Type safety** across the entire stack

```mermaid
graph TB
    subgraph "Frontend Layer"
        UI[editor-ui<br/>Vue 3 Application]
        DS[@n8n/design-system<br/>Component Library]
        I18N[@n8n/i18n<br/>Internationalization]
    end

    subgraph "Backend Layer"
        CLI[n8n/cli<br/>Express Server]
        CORE[n8n-core<br/>Execution Engine]
    end

    subgraph "Foundation Layer"
        WF[n8n-workflow<br/>Core Types & Logic]
        API[@n8n/api-types<br/>Shared Interfaces]
        CFG[@n8n/config<br/>Configuration]
        DI[@n8n/di<br/>Dependency Injection]
    end

    subgraph "Integration Layer"
        NODES[n8n-nodes-base<br/>400+ Nodes]
        LC[@n8n/nodes-langchain<br/>AI Integrations]
    end

    UI --> DS
    UI --> I18N
    UI --> API
    CLI --> CORE
    CORE --> WF
    UI --> WF
    NODES --> WF
    LC --> WF
    CLI --> DI
    CLI --> CFG

    style WF fill:#e1f5ff
    style API fill:#e1f5ff
```

### Package Categories

The monorepo is thoughtfully organized into logical groupings:

**Core Packages** (Foundation)
- [`n8n-workflow`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow) - Workflow interfaces, execution context, expression evaluation
- [`n8n-core`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core) - Workflow execution engine, node execution
- [`packages/cli`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli) - Express server, REST API, CLI commands

**@n8n Scoped Packages** (32 packages providing infrastructure)
- [`@n8n/api-types`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/api-types) - TypeScript contracts between frontend and backend
- [`@n8n/config`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/config) - Zod-based configuration management
- [`@n8n/di`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/di) - Dependency injection container
- [`@n8n/db`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/db) - TypeORM database layer

**Frontend Packages**
- [`editor-ui`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/editor-ui) - Vue 3 workflow editor
- [`@n8n/design-system`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/%40n8n/design-system) - 88 reusable Vue components
- [`@n8n/stores`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/%40n8n/stores) - Pinia state management

**Integration Packages**
- [`n8n-nodes-base`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/nodes-base) - 400+ built-in integration nodes
- [`@n8n/nodes-langchain`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/nodes-langchain) - AI/LangChain nodes (40+ LangChain packages)

## Core Design Decisions

### 1. The Workflow as a Directed Graph

At its heart, n8n represents workflows as **directed graphs** where:
- **Nodes** are execution units (API calls, transformations, triggers)
- **Connections** define data flow between nodes
- **Execution** traverses the graph based on runtime conditions

The brilliance lies in the simplicity of the core abstractions. Here's the [`Workflow` class](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/workflow.ts#L61-L137):

```typescript
// packages/workflow/src/workflow.ts
export class Workflow {
  id: string;
  name: string | undefined;
  nodes: INodes = {};
  connectionsBySourceNode: IConnections = {};
  connectionsByDestinationNode: IConnections = {};  // ← Bidirectional mapping!
  nodeTypes: INodeTypes;
  expression: Expression;
  active: boolean;
  settings: IWorkflowSettings = {};
  staticData: IDataObject;
  pinData?: IPinData;
}
```

**Key insight:** Bidirectional connection maps enable O(1) traversal in both directions—critical for features like:
- Partial execution (running from any node to a specific destination)
- Dependency analysis
- Reverse data lineage tracking

### 2. Dual Module System for Universal Compatibility

One of the most interesting architectural choices is in [`n8n-workflow`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/package.json#L7-L8):

```json
{
  "main": "dist/index.js",      // CommonJS for Node.js
  "module": "dist/index.mjs",    // ESM for bundlers
  "exports": {
    ".": {
      "import": "./dist/index.mjs",
      "require": "./dist/index.js"
    }
  }
}
```

This package is consumed by:
- **Backend** (Node.js) - uses CommonJS
- **Frontend** (Vite) - uses ESM
- **External tools** - can use either

The dual build ensures n8n's core logic is universally accessible while maintaining optimal bundling for each environment.

### 3. Type Safety as a First-Class Concern

The [`@n8n/api-types`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/api-types) package serves as the **single source of truth** for API contracts:

```typescript
// @n8n/api-types/src/push/workflow.ts
export namespace PushPayload {
  export type ExecutionStarted = {
    executionId: string;
    mode: WorkflowExecuteMode;
    startedAt: Date;
    retryOf?: string;
    workflowId: string;
    workflowName?: string;
  };

  export type ExecutionFinished = {
    executionId: string;
    data: IRun;
    retryOf?: string;
  };
}
```

This pattern prevents the common monorepo pitfall of **API drift**—where frontend and backend diverge because they maintain separate type definitions.

### 4. Configuration as Code with Runtime Validation

The [`@n8n/config`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/config) package uses **Zod schemas** for configuration:

```typescript
// @n8n/config/src/configs/database.config.ts
@Config
export class DatabaseConfig {
  @Env('DB_TYPE')
  type: 'postgres' | 'mysql' | 'sqlite' = 'sqlite';

  @Env('DB_TABLE_PREFIX')
  tablePrefix: string = '';

  @Env('DB_POSTGRES_HOST')
  postgresHost: string = 'localhost';
}
```

**Benefits:**
- Type-safe access throughout the codebase
- Runtime validation catches configuration errors early
- Environment variable mapping in one place
- Self-documenting configuration

### 5. Dependency Injection for Testability

n8n uses [`@n8n/di`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/di) (wrapping TypeDI) extensively:

```typescript
// packages/cli/src/workflows/workflow.service.ts
@Service()
export class WorkflowService {
  constructor(
    private readonly logger: Logger,
    private readonly workflowRepository: WorkflowRepository,
    private readonly sharedWorkflowRepository: SharedWorkflowRepository,
    private readonly activeWorkflowManager: ActiveWorkflowManager,
    private readonly eventService: EventService,
  ) {}

  async update(user: User, workflow: WorkflowEntity, workflowId: string) {
    await this.workflowRepository.update(workflowId, updatePayload);
    this.eventService.emit('workflow-saved', { user, workflow });
    return updatedWorkflow;
  }
}
```

This enables:
- **Loose coupling** between components
- **Easy mocking** in tests via `mockInstance()`
- **Lifecycle management** with `@OnShutdown()` decorators
- **Clear dependency graphs**

## Key Architectural Patterns

### 1. Controller-Service-Repository (Backend)

The backend follows a clean three-tier architecture:

```
Controller (REST endpoints)
    ↓ validates & routes
Service (Business logic)
    ↓ orchestrates
Repository (Data access)
```

**Example:** [`WorkflowsController`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/workflows/workflows.controller.ts#L1)

```typescript
@RestController('/workflows')
export class WorkflowsController {
  constructor(
    private readonly workflowService: WorkflowService,
    private readonly tagService: TagService,
  ) {}

  @Post('/')
  async create(req: WorkflowRequest.Create) {
    const workflow = await this.workflowService.create(req.body, req.user);
    return workflow;
  }

  @Patch('/:workflowId')
  @ProjectScope('workflow:update')
  async update(req: WorkflowRequest.Update) {
    return await this.workflowService.update(req.user, req.body, req.params.workflowId);
  }
}
```

Decorators like `@ProjectScope()` provide declarative **role-based access control** (RBAC).

### 2. Event-Driven Architecture

The [`EventService`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/events/event.service.ts) enables **loose coupling** between features:

```typescript
// Service emits event
this.eventService.emit('workflow-saved', { user, workflow });

// Other features subscribe
this.eventService.on('workflow-saved', async ({ workflow }) => {
  await this.updateSearchIndex(workflow);
});
```

This pattern powers:
- Telemetry and analytics
- Search indexing
- Audit logging
- External webhooks

### 3. Context-Based Execution

Node execution uses **context objects** that encapsulate all execution state:

```typescript
// packages/core/src/execution-engine/node-execution-context/execute-context.ts
export class ExecuteContext implements IExecuteFunctions {
  getInputData(): INodeExecutionData[]
  getNodeParameter(name: string, itemIndex: number): NodeParameterValueType
  helpers: {
    httpRequest(options: IHttpRequestOptions): Promise<any>
    getBinaryDataBuffer(itemIndex: number, propertyName: string): Promise<Buffer>
  }
  // ... 50+ methods
}
```

Nodes receive rich context with helpers, making node development straightforward while keeping the execution engine flexible.

### 4. Expression Language with Security Sandboxing

n8n's expression system (`{{ $json.field }}`) uses JavaScript Proxies for lazy evaluation:

```typescript
// packages/workflow/src/workflow-data-proxy.ts
export class WorkflowDataProxy {
  getDataProxy(): IWorkflowDataProxyData {
    return {
      $json: {},                    // Current item data
      $node: this.nodeGetter(),     // Access other nodes
      $input: this.inputGetter(),   // Input data
      $now: DateTime.now(),         // Current time
      // ... comprehensive context
    };
  }
}
```

**Security:** Dangerous globals are blocked ([`expression.ts#L54-L101`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/expression.ts#L54-L101)):

```typescript
// Blocked for security
data.eval = {};
data.Function = {};
data.setTimeout = {};
data.fetch = {};
data.Promise = {};
```

This allows powerful expressions while preventing code execution vulnerabilities.

## Technology Stack Deep Dive

### Frontend Stack

| Technology | Version | Purpose |
|------------|---------|---------|
| **Vue** | 3.5.13 | UI framework (Composition API) |
| **Vite** | Latest | Build tool (using Rolldown) |
| **Pinia** | 2.2.4 | State management |
| **TypeScript** | 5.9.2 | Type safety |
| **@vue-flow/core** | Latest | Workflow canvas |
| **Element Plus** | 2.4.3 | Base UI components |
| **CodeMirror** | 6 | Code editing |

**Why Vue 3?** The Composition API enables better code organization and reuse through composables, critical for the complex workflow editor.

**Why Vite?** Fast HMR during development and optimized production builds. n8n even uses the experimental **Rolldown** bundler (Rust-based) for faster builds.

### Backend Stack

| Technology | Version | Purpose |
|------------|---------|---------|
| **Node.js** | ≥ 22.16 | Runtime |
| **Express** | 5.1.0 | HTTP server |
| **TypeORM** | 0.3.20-15 | Database ORM (custom fork) |
| **Bull** | 4.16.4 | Job queues (Redis) |
| **TypeScript** | 5.9.2 | Type safety |
| **Winston** | Latest | Logging |

**Why Express 5?** Modern async/await support and better error handling.

**Why a TypeORM fork?** n8n maintains patches for specific workflow-related needs, showing commitment to stability over bleeding-edge dependencies.

### Build & Development

| Tool | Version | Purpose |
|------|---------|---------|
| **pnpm** | 10.18.3 | Package management |
| **Turbo** | 2.5.4 | Build orchestration |
| **Biome** | 1.9.0 | Formatting |
| **ESLint** | 9.29.0 | Linting |
| **Jest** | 29.6.2 | Backend testing |
| **Vitest** | 3.1.3 | Frontend testing |
| **Playwright** | Latest | E2E testing |

The use of **pnpm catalogs** ensures version consistency:

```yaml
# pnpm-workspace.yaml
catalog:
  typescript: 5.9.2
  vue: ^3.5.13
```

Any package can reference catalog versions, preventing drift.

## Development Workflow & Developer Experience

### Local Development

```bash
# Start full stack with hot reload
pnpm dev

# Backend only
pnpm dev:be

# Frontend only
pnpm dev:fe

# Build all packages (with logging)
pnpm build > build.log 2>&1
```

**Hot Module Replacement (HMR):**
- Frontend: Vite HMR with custom i18n plugin
- Backend: `tsc-watch` + `nodemon` for auto-restart
- Design system: Independent Storybook dev server

### Testing Strategy

```bash
# Run all tests
pnpm test

# Only changed packages
pnpm test:affected

# Type checking
pnpm typecheck
```

**Testing Pyramid:**
- **Unit tests** (Jest/Vitest): Co-located with source
- **Integration tests**: Database operations, API endpoints
- **E2E tests** (Playwright): Full workflow scenarios with Docker containers

n8n achieves **comprehensive test coverage** through:
- Backend: Jest with database test containers
- Frontend: Vitest with Testing Library
- E2E: Playwright with multiple database backends
- Node tests: Workflow JSON files for integration scenarios

### Git Hooks with Lefthook

Pre-commit hooks ensure quality:

```yaml
# lefthook.yml
pre-commit:
  commands:
    biome_check:
      run: pnpm biome check --write
      stage_fixed: true

    prettier_check:
      run: pnpm prettier --write
      stage_fixed: true
```

Auto-formatting on commit keeps the codebase consistent without manual effort.

## Scalability & Production Architecture

### Deployment Modes

**Single Instance** (Development/Small Teams)
```
┌─────────────────────┐
│   n8n Instance      │
│ ┌─────────────────┐ │
│ │  HTTP Server    │ │
│ ├─────────────────┤ │
│ │  Workflow Exec  │ │
│ ├─────────────────┤ │
│ │  SQLite DB      │ │
│ └─────────────────┘ │
└─────────────────────┘
```

**Queue Mode** (Production)
```
┌──────────────┐      ┌──────────────┐      ┌──────────────┐
│ Main Process │      │   Worker 1   │      │   Worker 2   │
│  (HTTP/UI)   │◄────►│  (Executor)  │      │  (Executor)  │
└──────┬───────┘      └──────┬───────┘      └──────┬───────┘
       │                     │                     │
       └─────────────────────┴─────────────────────┘
                             │
                    ┌────────▼────────┐
                    │  Redis (Bull)   │
                    │   PostgreSQL    │
                    └─────────────────┘
```

**Multi-Main Mode** (High Availability)
```
┌──────────────┐    ┌──────────────┐    ┌──────────────┐
│   Main 1     │    │   Main 2     │    │   Main 3     │
│  (Leader)    │◄──►│  (Standby)   │◄──►│  (Standby)   │
└──────┬───────┘    └──────┬───────┘    └──────┬───────┘
       │                   │                   │
       └───────────────────┴───────────────────┘
                           │
                  ┌────────▼────────┐
                  │  Redis PubSub   │
                  │   PostgreSQL    │
                  └─────────────────┘
```

### Scaling Mechanisms

1. **Horizontal Worker Scaling**: Add workers to process more executions in parallel
2. **Redis-Based Coordination**: Bull queues distribute work across workers
3. **Leader Election**: One main handles triggers, others are standby
4. **Database Read Replicas**: Separate read traffic from writes (supported via TypeORM)

## Trade-offs and Design Constraints

### Chosen Trade-offs

**Monorepo vs. Polyrepo**
- ✅ Atomic changes across frontend/backend
- ✅ Shared tooling and dependencies
- ❌ Larger repository size
- ❌ More complex CI pipeline

**TypeORM vs. Prisma/Drizzle**
- ✅ Mature with extensive features
- ✅ Multi-database support (SQLite, PostgreSQL, MySQL)
- ❌ Custom fork needed for specific needs
- ❌ Heavier than newer alternatives

**Vue vs. React**
- ✅ Composition API excellent for complex state
- ✅ Easier learning curve for contributors
- ❌ Smaller ecosystem than React

**Expression Language (Custom) vs. JSONata**
- ✅ JavaScript-familiar syntax
- ✅ Full control over security sandboxing
- ❌ Non-standard (users must learn n8n-specific syntax)

### Constraints

**Browser Compatibility**: Must support modern browsers while avoiding cutting-edge features that may break

**Database Migrations**: Must maintain backward compatibility for existing n8n instances during upgrades

**Node Versioning**: Workflows store node versions, so n8n must maintain all historical node versions

## Key Takeaways

1. **Monorepo architecture** with clear package boundaries enables independent development while sharing code
2. **Type safety** through `@n8n/api-types` prevents frontend-backend drift
3. **Dependency injection** makes the codebase testable and maintainable
4. **Event-driven** patterns enable extensibility without tight coupling
5. **Dual module builds** (ESM + CJS) ensure universal compatibility
6. **Configuration as code** with Zod validation catches errors early
7. **Horizontal scaling** via queue-based architecture supports production workloads
8. **Security-first** expression evaluation prevents code injection

## What's Next

In the next post, we'll dive deep into n8n's **workflow execution engine**—exploring how workflows are parsed, executed, and optimized. We'll examine:

- The stack-based execution algorithm
- Partial execution for canvas testing
- Expression evaluation and data passing
- Error handling and retry mechanisms
- Performance optimizations

Understanding these internals will illuminate how n8n efficiently executes complex workflows with hundreds of nodes.

---

**Further Reading:**
- [n8n GitHub Repository](https://github.com/n8n-io/n8n)
- [Workflow interface definition](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/workflow.ts)
- [n8n Documentation](https://docs.n8n.io)

This analysis is based on commit `ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739` from the n8n repository.
