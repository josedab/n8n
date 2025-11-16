# Component Integration Testing (RFC-0005)

Component integration tests bridge the gap between unit tests and E2E tests:

- **Unit Tests**: Test isolated functions/methods (fast, but limited)
- **Integration Tests**: Test components with real stores/services (balanced)
- **E2E Tests**: Test full application flows (comprehensive, but slow)

## When to Use Integration Tests

Use integration tests when:
- Testing component interactions with stores
- Testing multiple components working together
- Verifying state management logic
- Testing API integration (with minimal mocking)
- Complex user flows that need more than unit tests

## Test Structure

```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { WorkflowFactory } from '@/testing/shared/factories';
import { useWorkflowsStore } from '@/stores/workflows.store';
import MyComponent from '../MyComponent.vue';

describe('MyComponent Integration', () => {
  beforeEach(() => {
    setActivePinia(createPinia()); // Fresh store for each test
  });

  it('should work with real store', async () => {
    const store = useWorkflowsStore();
    const testData = WorkflowFactory.withNodes(3);

    store.setWorkflow(testData);

    const wrapper = mount(MyComponent, {
      global: {
        plugins: [createPinia()],
      },
    });

    await wrapper.vm.$nextTick();

    // Assert both store and UI
    expect(store.workflow.nodes).toHaveLength(3);
    expect(wrapper.findAll('[data-test-id="node"]')).toHaveLength(3);
  });
});
```

## Using Test Factories

Test factories create consistent, realistic test data:

```typescript
import {
  WorkflowFactory,
  ExecutionFactory,
  UserFactory
} from '@/testing/shared/factories';

// Create basic workflow
const workflow = WorkflowFactory.create();

// Create workflow with 5 nodes
const workflowWithNodes = WorkflowFactory.withNodes(5);

// Create workflow with specific node types
const workflow = WorkflowFactory.withNodeTypes([
  'n8n-nodes-base.webhook',
  'n8n-nodes-base.httpRequest',
  'n8n-nodes-base.set',
]);

// Create active workflow
const activeWorkflow = WorkflowFactory.active();

// Create execution
const execution = ExecutionFactory.create({ workflowId: workflow.id });

// Create failed execution
const failedExecution = ExecutionFactory.failed(workflow.id);

// Create user
const user = UserFactory.create();
const admin = UserFactory.admin();
```

## Integration vs Unit Tests

**Unit Test Example:**
```typescript
// Tests isolated function
it('should calculate total', () => {
  expect(calculateTotal([1, 2, 3])).toBe(6);
});
```

**Integration Test Example:**
```typescript
// Tests component with store
it('should display workflow nodes', async () => {
  const store = useWorkflowsStore();
  store.setWorkflow(WorkflowFactory.withNodes(3));

  const wrapper = mount(WorkflowCanvas);
  await wrapper.vm.$nextTick();

  expect(wrapper.findAll('[data-test-id="node"]')).toHaveLength(3);
});
```

**E2E Test Example:**
```typescript
// Tests full user flow in browser
test('should create and execute workflow', async ({ page }) => {
  await page.goto('/workflow/new');
  await page.click('[data-test-id="add-node"]');
  await page.click('[data-test-id="execute"]');
  await expect(page.locator('[data-test-id="success"]')).toBeVisible();
});
```

## Best Practices

### 1. Test Real Behavior
```typescript
// ✅ Good: Test with real store
const store = useWorkflowsStore();
store.addNode(node);
expect(store.workflow.nodes).toContain(node);

// ❌ Bad: Mock everything
const mockStore = { addNode: vi.fn() };
```

### 2. Use Factories for Data
```typescript
// ✅ Good: Use factories
const workflow = WorkflowFactory.withNodes(3);

// ❌ Bad: Manual data creation
const workflow = {
  id: '123',
  name: 'test',
  nodes: [/* manual setup */],
  // ... lots of boilerplate
};
```

### 3. Test User Interactions
```typescript
// ✅ Good: Simulate real user actions
await wrapper.find('[data-test-id="button"]').trigger('click');
await wrapper.vm.$nextTick();
expect(store.isModified).toBe(true);

// ❌ Bad: Direct method calls
wrapper.vm.handleClick(); // Bypasses Vue event system
```

### 4. Assert Both State and UI
```typescript
// ✅ Good: Check both
expect(store.workflow.name).toBe('Updated');
expect(wrapper.find('[data-test-id="name"]').text()).toBe('Updated');

// ❌ Bad: Only check store
expect(store.workflow.name).toBe('Updated');
// What if UI doesn't update?
```

### 5. Keep Tests Focused
```typescript
// ✅ Good: One concern per test
it('should add node to workflow', () => { /* ... */ });
it('should connect two nodes', () => { /* ... */ });

// ❌ Bad: Testing too much
it('should add node, connect it, update params, and execute', () => {
  // Too many responsibilities
});
```

## Running Integration Tests

```bash
# Run all integration tests
pnpm test:integration

# Run specific test file
pnpm test:integration MyComponent.integration.test.ts

# Watch mode for development
pnpm test:integration --watch

# With coverage
pnpm test:integration --coverage
```

## File Naming Convention

- **Unit tests**: `*.test.ts` or `*.spec.ts`
- **Integration tests**: `*.integration.test.ts`
- **E2E tests**: `*.spec.ts` (in playwright directory)

## Test Organization

```
src/
├── components/
│   ├── MyComponent.vue
│   └── __tests__/
│       ├── MyComponent.test.ts           # Unit tests
│       └── MyComponent.integration.test.ts  # Integration tests
```

## Common Patterns

### Testing Async Operations
```typescript
it('should load workflow from API', async () => {
  const store = useWorkflowsStore();

  // Mock API call
  vi.spyOn(store, 'fetchWorkflow').mockResolvedValue(
    WorkflowFactory.create()
  );

  const wrapper = mount(MyComponent);
  await wrapper.vm.loadWorkflow('123');
  await wrapper.vm.$nextTick();

  expect(wrapper.find('[data-test-id="workflow-name"]').exists()).toBe(true);
});
```

### Testing Error States
```typescript
it('should display error message on failure', async () => {
  const store = useWorkflowsStore();

  vi.spyOn(store, 'saveWorkflow').mockRejectedValue(
    new Error('Save failed')
  );

  const wrapper = mount(MyComponent);
  await wrapper.find('[data-test-id="save"]').trigger('click');
  await wrapper.vm.$nextTick();

  expect(wrapper.find('[data-test-id="error"]').text()).toContain('Save failed');
});
```

### Testing Forms
```typescript
it('should update workflow on form submit', async () => {
  const store = useWorkflowsStore();
  store.setWorkflow(WorkflowFactory.create());

  const wrapper = mount(WorkflowForm);

  await wrapper.find('[data-test-id="name-input"]').setValue('New Name');
  await wrapper.find('[data-test-id="submit"]').trigger('click');
  await wrapper.vm.$nextTick();

  expect(store.workflow.name).toBe('New Name');
});
```

## Debugging Integration Tests

### 1. Use wrapper.html()
```typescript
it('debug test', () => {
  const wrapper = mount(MyComponent);
  console.log(wrapper.html()); // See rendered HTML
});
```

### 2. Check Store State
```typescript
it('debug store', () => {
  const store = useWorkflowsStore();
  console.log(JSON.stringify(store.$state, null, 2));
});
```

### 3. Use test.only
```typescript
test.only('focus on this test', () => {
  // Only this test runs
});
```

## Resources

- See `component-integration-test-example.spec.ts` for detailed examples
- RFC-0005 for full testing infrastructure improvements
- Vitest docs: https://vitest.dev/
- Vue Test Utils: https://test-utils.vuejs.org/
