# n8n Design Patterns and Best Practices

**Analysis based on commit:** [`ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739)

## Introduction

Building a maintainable, scalable codebase requires more than just writing code—it demands consistent patterns, architectural discipline, and shared conventions. n8n's codebase demonstrates how thoughtful application of design patterns and best practices can keep a large monorepo (45 packages, 400+ nodes) manageable and extensible.

In this post, we'll explore the core patterns that make n8n's architecture robust: dependency injection for loose coupling, the controller-service-repository pattern for clean separation of concerns, event-driven architecture for extensibility, TypeScript best practices for type safety, sophisticated error handling, and comprehensive testing strategies.

Whether you're contributing to n8n or building similar systems, these patterns provide valuable blueprints for maintainable software architecture.

## Dependency Injection: The Foundation

### Custom DI Container

n8n uses [`@n8n/di`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/di/src/di.ts), a lightweight dependency injection container built on top of TypeScript decorators and reflection metadata:

```typescript
// packages/@n8n/di/src/di.ts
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
    await this.workflowRepository.update(workflowId, workflow);
    this.eventService.emit('workflow-saved', { user, workflow });
    return workflow;
  }
}
```

**Key features:**

1. **Automatic dependency resolution** - Constructor parameters are auto-injected
2. **Singleton pattern by default** - Services are instantiated once
3. **Circular dependency detection** - Prevents runtime failures
4. **Type-safe** - Full TypeScript support

### The Container Implementation

The DI container is elegantly simple ([`di.ts#L50-L137`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/di/src/di.ts#L50-L137)):

```typescript
class ContainerClass {
  private readonly resolutionStack: ServiceIdentifier[] = [];

  get<T>(type: ServiceIdentifier<T>): T {
    const metadata = instances.get(type);

    // Return cached instance if exists
    if (metadata?.instance) return metadata.instance;

    // Detect circular dependencies
    resolutionStack.push(type);

    // Get constructor parameter types via reflection
    const paramTypes = Reflect.getMetadata('design:paramtypes', type) ?? [];

    // Recursively resolve dependencies
    const dependencies = paramTypes.map(paramType => this.get(paramType));

    // Create instance with factory or constructor
    const instance = metadata?.factory
      ? metadata.factory(...dependencies)
      : new type(...dependencies);

    // Cache and return
    instances.set(type, { ...metadata, instance });
    resolutionStack.pop();

    return instance;
  }
}

export const Container = new ContainerClass();
```

**Why DI?**

- **Testability**: Mock dependencies easily with `Container.set(Service, mockInstance)`
- **Loose coupling**: Services depend on abstractions, not concrete implementations
- **Single Responsibility**: Each service focuses on one concern
- **Clear dependency graphs**: Constructor shows all dependencies explicitly

### Testing with DI

Testing becomes straightforward:

```typescript
import { Container } from '@n8n/di';
import { mock } from 'jest-mock-extended';

describe('WorkflowService', () => {
  let workflowService: WorkflowService;
  let mockRepository: WorkflowRepository;

  beforeEach(() => {
    Container.reset(); // Clear all instances

    // Inject mocks
    mockRepository = mock<WorkflowRepository>();
    Container.set(WorkflowRepository, mockRepository);

    workflowService = Container.get(WorkflowService);
  });

  it('should update workflow', async () => {
    mockRepository.update.mockResolvedValue(workflow);
    await workflowService.update(user, workflow, '123');
    expect(mockRepository.update).toHaveBeenCalledWith('123', workflow);
  });
});
```

## Controller-Service-Repository Pattern

### Three-Tier Architecture

The backend follows a clean separation of concerns:

```
┌─────────────────────────────────────────┐
│         Controller Layer                │
│  - HTTP routing & request validation    │
│  - Maps DTOs to domain models           │
│  - Authorization decorators             │
└────────────────┬────────────────────────┘
                 │
┌────────────────▼────────────────────────┐
│         Service Layer                   │
│  - Business logic orchestration         │
│  - Transaction management               │
│  - Event emission                       │
│  - Cross-cutting concerns               │
└────────────────┬────────────────────────┘
                 │
┌────────────────▼────────────────────────┐
│         Repository Layer                │
│  - Database access (TypeORM)            │
│  - Query builders                       │
│  - Data persistence                     │
└─────────────────────────────────────────┘
```

### Controller Example

Controllers handle HTTP concerns ([`workflows.controller.ts#L65-L136`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/workflows/workflows.controller.ts#L65-L136)):

```typescript
@RestController('/workflows')
export class WorkflowsController {
  constructor(
    private readonly logger: Logger,
    private readonly workflowService: WorkflowService,
    private readonly tagService: TagService,
    private readonly eventService: EventService,
  ) {}

  @Post('/')
  async create(req: WorkflowRequest.Create) {
    delete req.body.id; // Sanitize input

    const newWorkflow = new WorkflowEntity();
    Object.assign(newWorkflow, req.body);

    await this.externalHooks.run('workflow.create', [newWorkflow]);

    const workflow = await this.workflowService.create(
      req.user,
      newWorkflow,
      req.body.projectId
    );

    this.eventService.emit('workflow-created', {
      user: req.user,
      workflow
    });

    return workflow;
  }

  @Patch('/:workflowId')
  @ProjectScope('workflow:update')  // ← Declarative RBAC!
  async update(req: WorkflowRequest.Update) {
    const workflow = await this.workflowService.update(
      req.user,
      req.body,
      req.params.workflowId
    );

    return workflow;
  }

  @Delete('/:workflowId')
  @ProjectScope('workflow:delete')
  async delete(req: WorkflowRequest.Delete) {
    await this.workflowService.delete(req.user, req.params.workflowId);
    return { success: true };
  }
}
```

**Controller responsibilities:**
- Route HTTP requests to appropriate handlers
- Validate and transform request data
- Apply authorization via decorators (`@ProjectScope`, `@GlobalScope`)
- Return appropriate HTTP responses
- **NOT responsible for business logic**

### Service Example

Services contain business logic:

```typescript
@Service()
export class WorkflowService {
  constructor(
    private readonly workflowRepository: WorkflowRepository,
    private readonly sharedWorkflowRepository: SharedWorkflowRepository,
    private readonly activeWorkflowManager: ActiveWorkflowManager,
    private readonly eventService: EventService,
  ) {}

  async create(
    user: User,
    workflow: WorkflowEntity,
    projectId: string
  ): Promise<WorkflowEntity> {
    // Business logic: Validate workflow
    validateEntity(workflow);

    // Generate unique name if needed
    if (!workflow.name || workflow.name === 'My Workflow') {
      workflow.name = await this.namingService.getUniqueWorkflowName(
        workflow.name
      );
    }

    // Persist workflow
    const savedWorkflow = await this.workflowRepository.save(workflow);

    // Create sharing relationship
    await this.sharedWorkflowRepository.save({
      workflowId: savedWorkflow.id,
      projectId,
      role: 'workflow:owner',
    });

    // Emit event for other systems
    this.eventService.emit('workflow-created', {
      user,
      workflow: savedWorkflow
    });

    return savedWorkflow;
  }

  async update(
    user: User,
    workflowData: Partial<WorkflowEntity>,
    workflowId: string
  ): Promise<WorkflowEntity> {
    // Load existing workflow
    const existing = await this.workflowRepository.findOne({
      where: { id: workflowId }
    });

    if (!existing) {
      throw new NotFoundError('Workflow not found');
    }

    // Update workflow
    Object.assign(existing, workflowData);
    const updated = await this.workflowRepository.save(existing);

    // If workflow is active, reload it
    if (updated.active) {
      await this.activeWorkflowManager.reload(workflowId);
    }

    // Emit event
    this.eventService.emit('workflow-updated', { user, workflow: updated });

    return updated;
  }
}
```

**Service responsibilities:**
- Orchestrate business logic
- Coordinate between multiple repositories
- Manage transactions
- Emit domain events
- Enforce business rules
- **NOT responsible for HTTP concerns or data access**

### Repository Pattern

Repositories abstract database access:

```typescript
@Repository(WorkflowEntity)
export class WorkflowRepository extends Repository<WorkflowEntity> {
  async findById(id: string, relations: string[] = []): Promise<WorkflowEntity | null> {
    return await this.findOne({
      where: { id },
      relations,
    });
  }

  async findByProject(projectId: string): Promise<WorkflowEntity[]> {
    return await this.createQueryBuilder('workflow')
      .innerJoin('workflow.shared', 'shared')
      .where('shared.projectId = :projectId', { projectId })
      .orderBy('workflow.updatedAt', 'DESC')
      .getMany();
  }

  async getActiveTriggerWorkflows(): Promise<WorkflowEntity[]> {
    return await this.find({
      where: {
        active: true,
        // Workflows with trigger nodes
      },
      relations: ['shared', 'tags'],
    });
  }
}
```

**Repository responsibilities:**
- Encapsulate database queries
- Provide domain-specific query methods
- Abstract persistence technology (TypeORM)
- **NOT responsible for business logic**

## Event-Driven Architecture

### The Event Service

n8n uses an event-driven architecture to decouple components ([`event.service.ts#L1-L12`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/events/event.service.ts#L1-L12)):

```typescript
// packages/cli/src/events/event.service.ts
type EventMap = RelayEventMap & QueueMetricsEventMap & AiEventMap;

@Service()
export class EventService extends TypedEmitter<EventMap> {}
```

This simple service provides type-safe event emission and subscription throughout the application.

### Event Maps

Events are strongly typed:

```typescript
// packages/cli/src/events/maps/relay.event-map.ts
export interface RelayEventMap {
  'workflow-created': { user: User; workflow: WorkflowEntity };
  'workflow-updated': { user: User; workflow: WorkflowEntity };
  'workflow-deleted': { user: User; workflowId: string };
  'workflow-saved': { user: User; workflow: WorkflowEntity };

  'credentials-created': { user: User; credentialId: string };
  'credentials-deleted': { user: User; credentialId: string };

  'execution-started': { executionId: string; workflowId: string };
  'execution-finished': { executionId: string; success: boolean };
}
```

### Publishing Events

Services emit events after operations:

```typescript
@Service()
export class WorkflowService {
  async update(user: User, workflow: WorkflowEntity, workflowId: string) {
    const updated = await this.workflowRepository.update(workflowId, workflow);

    // Emit event for subscribers
    this.eventService.emit('workflow-updated', {
      user,
      workflow: updated
    });

    return updated;
  }
}
```

### Subscribing to Events

Multiple systems can subscribe independently:

```typescript
// Telemetry system
@Service()
export class TelemetryService {
  constructor(private readonly eventService: EventService) {
    this.eventService.on('workflow-updated', this.trackWorkflowUpdate);
    this.eventService.on('execution-finished', this.trackExecution);
  }

  private trackWorkflowUpdate = async ({ user, workflow }) => {
    await this.track('workflow_updated', {
      userId: user.id,
      workflowId: workflow.id,
      nodeCount: workflow.nodes.length,
    });
  };
}

// Audit logging system
@Service()
export class AuditService {
  constructor(private readonly eventService: EventService) {
    this.eventService.on('workflow-updated', this.logWorkflowChange);
    this.eventService.on('credentials-deleted', this.logCredentialDeletion);
  }

  private logWorkflowChange = async ({ user, workflow }) => {
    await this.auditLog.create({
      userId: user.id,
      action: 'workflow.update',
      resourceId: workflow.id,
      timestamp: new Date(),
    });
  };
}

// Search indexing system
@Service()
export class SearchIndexService {
  constructor(private readonly eventService: EventService) {
    this.eventService.on('workflow-updated', this.reindexWorkflow);
  }

  private reindexWorkflow = async ({ workflow }) => {
    await this.searchIndex.update(workflow.id, {
      name: workflow.name,
      tags: workflow.tags.map(t => t.name),
      nodeTypes: workflow.nodes.map(n => n.type),
    });
  };
}
```

**Benefits:**
- **Loose coupling**: Subscribers don't depend on publishers
- **Extensibility**: Add new features without modifying existing code
- **Single Responsibility**: Each subscriber handles one concern
- **Testability**: Easy to test in isolation

## TypeScript Best Practices

### No `any` Type

n8n strictly avoids `any`:

```typescript
// ❌ BAD - Loses type safety
function processData(data: any) {
  return data.value.toLowerCase();  // Runtime error if data.value isn't a string!
}

// ✅ GOOD - Use proper types
function processData(data: { value: string }) {
  return data.value.toLowerCase();
}

// ✅ GOOD - Use unknown when type truly unknown
function processData(data: unknown) {
  if (typeof data === 'object' && data !== null && 'value' in data) {
    const obj = data as { value: unknown };
    if (typeof obj.value === 'string') {
      return obj.value.toLowerCase();
    }
  }
  throw new Error('Invalid data format');
}
```

### Type Guards and Predicates

Instead of type assertions (`as`), use type guards:

```typescript
// packages/workflow/src/type-guards.ts
export function isINodeExecutionData(data: unknown): data is INodeExecutionData {
  return (
    typeof data === 'object' &&
    data !== null &&
    'json' in data &&
    typeof (data as INodeExecutionData).json === 'object'
  );
}

// Usage
function processData(data: unknown) {
  if (isINodeExecutionData(data)) {
    // TypeScript knows data is INodeExecutionData here
    return data.json.fieldName;
  }
}
```

### Zod for Runtime Validation

n8n uses Zod for runtime type validation in the configuration system:

```typescript
// packages/@n8n/config/src/configs/database.config.ts
import { z } from 'zod';

const databaseSchema = z.object({
  type: z.enum(['postgres', 'mysql', 'sqlite']).default('sqlite'),
  tablePrefix: z.string().default(''),
  postgresHost: z.string().default('localhost'),
  postgresPort: z.number().int().positive().default(5432),
});

@Config
export class DatabaseConfig {
  @Env('DB_TYPE')
  type: 'postgres' | 'mysql' | 'sqlite' = 'sqlite';

  @Env('DB_TABLE_PREFIX')
  tablePrefix: string = '';

  @Env('DB_POSTGRES_HOST')
  postgresHost: string = 'localhost';

  // Schema validated at runtime on startup
  static validate(config: unknown) {
    return databaseSchema.parse(config);
  }
}
```

**Benefits:**
- Catches configuration errors at startup, not runtime
- Self-documenting configuration
- Type-safe throughout the application

### Discriminated Unions

For complex type scenarios:

```typescript
// packages/workflow/src/interfaces.ts
export type NodeParameterValue =
  | { type: 'string'; value: string }
  | { type: 'number'; value: number }
  | { type: 'boolean'; value: boolean }
  | { type: 'options'; value: string; options: string[] }
  | { type: 'collection'; value: NodeParameterValue[] };

function renderParameter(param: NodeParameterValue): string {
  // TypeScript narrows type based on discriminant
  switch (param.type) {
    case 'string':
      return param.value;  // TypeScript knows this is string
    case 'number':
      return param.value.toString();  // TypeScript knows this is number
    case 'options':
      return `${param.value} (${param.options.join(', ')})`;
    case 'collection':
      return param.value.map(renderParameter).join(', ');
  }
}
```

## Error Handling Patterns

### Error Hierarchy

n8n has deprecated `ApplicationError` in favor of specific error types ([`application.error.ts#L6-L9`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/errors/src/application.error.ts#L6-L9)):

```typescript
/**
 * @deprecated Use `UserError`, `OperationalError` or `UnexpectedError` instead.
 */
export class ApplicationError extends Error {
  level: ErrorLevel;
  tags: Record<string, string>;
}
```

The new error classes provide better semantics:

```typescript
// packages/workflow/src/errors/

// User-caused errors (invalid input, permissions, etc.)
export class UserError extends Error {
  constructor(message: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'UserError';
  }
}

// Operational errors (network failures, rate limits, etc.) - retryable
export class OperationalError extends Error {
  constructor(message: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'OperationalError';
  }
}

// Unexpected errors (bugs, programming errors) - not retryable
export class UnexpectedError extends Error {
  constructor(message: string, options?: { cause?: Error }) {
    super(message, options);
    this.name = 'UnexpectedError';
  }
}
```

### Error Usage Examples

```typescript
// UserError - for invalid user input or permissions
if (!workflow.nodes || workflow.nodes.length === 0) {
  throw new UserError('Workflow must contain at least one node');
}

if (!hasPermission(user, workflow, 'update')) {
  throw new UserError('You do not have permission to update this workflow');
}

// OperationalError - for transient failures (can retry)
try {
  await httpRequest(url);
} catch (error) {
  if (error.code === 'ECONNREFUSED') {
    throw new OperationalError('Service temporarily unavailable', {
      cause: error
    });
  }
  throw error;
}

// UnexpectedError - for programming errors (should not happen)
if (typeof value !== 'string') {
  throw new UnexpectedError(
    `Expected string but got ${typeof value}. This is a bug.`
  );
}
```

### Node-Specific Errors

Nodes have specialized error types:

```typescript
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

// NodeApiError - for API failures with detailed context
try {
  const response = await this.helpers.httpRequest(options);
} catch (error) {
  throw new NodeApiError(this.getNode(), error, {
    message: 'Failed to fetch data from API',
    description: 'Check your API credentials and try again',
    httpCode: error.statusCode,
  });
}

// NodeOperationError - for node configuration/operation errors
const itemIndex = 0;
const field = this.getNodeParameter('field', itemIndex) as string;

if (!item.json[field]) {
  throw new NodeOperationError(
    this.getNode(),
    `Field "${field}" not found in item`,
    { itemIndex }
  );
}
```

### Global Error Handler

Centralized error handling in Express:

```typescript
// packages/cli/src/error-handler.ts
app.use((error: Error, req: Request, res: Response, next: NextFunction) => {
  if (error instanceof UserError) {
    return res.status(400).json({
      error: error.message,
      type: 'UserError',
    });
  }

  if (error instanceof OperationalError) {
    // Log for monitoring but return user-friendly message
    logger.warn('Operational error', { error, url: req.url });
    return res.status(503).json({
      error: 'Service temporarily unavailable. Please try again.',
      type: 'OperationalError',
    });
  }

  if (error instanceof UnexpectedError) {
    // Log with full stack trace for debugging
    logger.error('Unexpected error', { error, stack: error.stack });
    // Don't leak internal details to user
    return res.status(500).json({
      error: 'An unexpected error occurred',
      type: 'InternalError',
    });
  }

  // Unknown error - treat as unexpected
  logger.error('Unknown error', { error });
  return res.status(500).json({
    error: 'An error occurred',
  });
});
```

## Testing Patterns

### Test Organization

n8n co-locates tests with source code:

```
packages/cli/src/
  workflows/
    workflow.service.ts
    workflow.service.test.ts        ← Unit tests
    workflows.controller.ts
    workflows.controller.test.ts
    __tests__/
      workflow-integration.test.ts  ← Integration tests
```

### Unit Testing with Mocks

```typescript
// packages/cli/src/workflows/workflow.service.test.ts
import { Container } from '@n8n/di';
import { mock } from 'jest-mock-extended';

describe('WorkflowService', () => {
  let workflowService: WorkflowService;
  let mockWorkflowRepository: jest.Mocked<WorkflowRepository>;
  let mockEventService: jest.Mocked<EventService>;

  beforeEach(() => {
    Container.reset();

    // Create mocks
    mockWorkflowRepository = mock<WorkflowRepository>();
    mockEventService = mock<EventService>();

    // Inject mocks
    Container.set(WorkflowRepository, mockWorkflowRepository);
    Container.set(EventService, mockEventService);

    // Get service with mocked dependencies
    workflowService = Container.get(WorkflowService);
  });

  describe('create', () => {
    it('should create workflow and emit event', async () => {
      const user = createUser();
      const workflow = createWorkflow();

      mockWorkflowRepository.save.mockResolvedValue(workflow);

      const result = await workflowService.create(user, workflow, 'project-id');

      expect(mockWorkflowRepository.save).toHaveBeenCalledWith(workflow);
      expect(mockEventService.emit).toHaveBeenCalledWith(
        'workflow-created',
        { user, workflow }
      );
      expect(result).toEqual(workflow);
    });

    it('should generate unique name if not provided', async () => {
      const workflow = createWorkflow({ name: 'My Workflow' });

      mockWorkflowRepository.save.mockResolvedValue(workflow);

      await workflowService.create(user, workflow, 'project-id');

      expect(workflow.name).not.toBe('My Workflow');
      expect(workflow.name).toMatch(/^My Workflow \d+$/);
    });
  });
});
```

### Integration Testing

```typescript
// packages/cli/src/workflows/__tests__/workflows.integration.test.ts
import { setupTestServer } from '@test/integration/utils';
import * as testDb from '@test/integration/test-db';

describe('Workflows API', () => {
  let app: Application;
  let testDbName: string;

  beforeAll(async () => {
    const setup = await setupTestServer({
      endpointGroups: ['workflows']
    });
    app = setup.app;
    testDbName = setup.testDbName;
  });

  afterAll(async () => {
    await testDb.terminate(testDbName);
  });

  describe('POST /workflows', () => {
    it('should create workflow', async () => {
      const workflow = {
        name: 'Test Workflow',
        nodes: [
          {
            name: 'Start',
            type: 'n8n-nodes-base.start',
            position: [250, 300],
            parameters: {},
          },
        ],
        connections: {},
      };

      const response = await authAgent(app)
        .post('/workflows')
        .send(workflow)
        .expect(200);

      expect(response.body.name).toBe('Test Workflow');
      expect(response.body.id).toBeDefined();

      // Verify in database
      const saved = await testDb.getWorkflowById(response.body.id);
      expect(saved.name).toBe('Test Workflow');
    });
  });
});
```

### Node Testing Pattern

Nodes have a special testing pattern using workflow JSON:

```typescript
// packages/nodes-base/nodes/HttpRequest/test/HttpRequest.node.test.ts
import { executeWorkflow } from '@test/nodes/ExecuteWorkflow';

describe('HTTP Request Node', () => {
  it('should make GET request', async () => {
    const workflow = {
      nodes: [
        {
          name: 'Start',
          type: 'n8n-nodes-base.start',
          parameters: {},
          position: [100, 200],
        },
        {
          name: 'HTTP Request',
          type: 'n8n-nodes-base.httpRequest',
          parameters: {
            method: 'GET',
            url: 'https://api.example.com/users',
          },
          position: [300, 200],
        },
      ],
      connections: {
        Start: {
          main: [[{ node: 'HTTP Request', type: 'main', index: 0 }]],
        },
      },
    };

    // Mock HTTP request
    nock('https://api.example.com')
      .get('/users')
      .reply(200, { users: [{ id: 1, name: 'John' }] });

    const result = await executeWorkflow(workflow);

    expect(result.finished).toBe(true);
    expect(result.data.resultData.runData['HTTP Request'][0].data.main[0][0].json)
      .toEqual({ users: [{ id: 1, name: 'John' }] });
  });
});
```

### Test Utilities

n8n provides comprehensive test utilities:

```typescript
// packages/cli/test/integration/utils.ts

// Database utilities
export const createUser = async (attrs?: Partial<User>): Promise<User> => {
  return await Container.get(UserRepository).save({
    email: randomEmail(),
    firstName: 'Test',
    lastName: 'User',
    password: await hashPassword('password'),
    ...attrs,
  });
};

export const createWorkflow = async (
  attrs?: Partial<WorkflowEntity>
): Promise<WorkflowEntity> => {
  return await Container.get(WorkflowRepository).save({
    name: 'Test Workflow',
    active: false,
    nodes: [],
    connections: {},
    ...attrs,
  });
};

// HTTP utilities
export const authAgent = (app: Application) => {
  const agent = request.agent(app);
  // Attach auth cookies
  return agent;
};

// Assertion utilities
export const expectWorkflowExecution = (
  result: IRun,
  expectedData: Partial<IRun>
) => {
  expect(result.finished).toBe(true);
  expect(result.data.resultData.error).toBeUndefined();
  // ... more assertions
};
```

## Code Organization

### Module Structure

n8n follows a feature-based module structure:

```
packages/cli/src/
  workflows/              ← Feature module
    workflow.entity.ts
    workflow.repository.ts
    workflow.service.ts
    workflow.service.ee.ts  ← Enterprise features
    workflows.controller.ts
    workflow.request.ts     ← DTOs
    workflow-history/       ← Sub-feature
      workflow-history.service.ts
      workflow-history.controller.ts
    __tests__/
      workflow.service.test.ts
      workflows.controller.test.ts
```

### Backend Module Guide

n8n has a comprehensive module guide ([`backend-module.guide.md`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/scripts/backend-module/backend-module.guide.md)) for creating new features:

**Module Checklist:**
1. Create feature directory under `src/`
2. Define entity with TypeORM decorators
3. Create repository extending TypeORM Repository
4. Create service with `@Service()` decorator
5. Create controller with `@RestController()` decorator
6. Define request DTOs
7. Add unit and integration tests
8. Register module in `src/server.ts`

### Naming Conventions

```typescript
// Entities - singular, PascalCase
WorkflowEntity
UserEntity
ExecutionEntity

// Repositories - Entity name + "Repository"
WorkflowRepository
UserRepository

// Services - Feature name + "Service"
WorkflowService
AuthService
EmailService

// Controllers - Feature name + "Controller"
WorkflowsController  // Note: plural for REST endpoints
UsersController

// DTOs - Context + Feature + "Dto"
CreateWorkflowDto
UpdateUserDto
WorkflowRequest.Create  // Namespaced alternative
```

## Key Takeaways

1. **Dependency Injection** provides loose coupling, testability, and clear dependency graphs—use it consistently
2. **Controller-Service-Repository** pattern separates HTTP, business logic, and data access concerns
3. **Event-driven architecture** enables extensibility without tight coupling between features
4. **TypeScript best practices** (no `any`, type guards, Zod validation) prevent runtime errors
5. **Specific error types** (UserError, OperationalError, UnexpectedError) enable better error handling
6. **Co-located tests** with comprehensive mocking make the codebase maintainable
7. **Feature-based modules** with clear naming conventions improve discoverability
8. **DI Container** simplifies testing by allowing easy mock injection

## What's Next

In the next post, we'll dive into **n8n's node development system**—exploring how to build integration nodes, the INodeType interface, node versioning, credential management, parameter definitions, and testing strategies for nodes.

---

**Code References:**
- [DI Container](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/di/src/di.ts)
- [WorkflowsController](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/workflows/workflows.controller.ts)
- [EventService](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/src/events/event.service.ts)
- [Error classes](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/%40n8n/errors)
- [Backend Module Guide](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/cli/scripts/backend-module/backend-module.guide.md)

This analysis is based on commit `ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739` from the n8n repository.
