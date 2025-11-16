# Testing Infrastructure Improvements (RFC-0005)

This document describes the enhanced testing infrastructure implemented as part of RFC-0005.

## Overview

The testing infrastructure has been enhanced with:

1. **Visual Regression Testing** - Automated screenshot comparison to detect UI changes
2. **Improved Test Parallelization** - Intelligent test sharding for faster execution
3. **Component Integration Testing** - Bridge between unit and E2E tests
4. **Test Data Factories** - Consistent, realistic test data generation
5. **Enhanced Coverage Reporting** - Comprehensive coverage analysis and threshold checking

## Features

### 1. Visual Regression Testing

Automatically detect visual changes in the UI by comparing screenshots with baseline images.

**Location:** `packages/testing/playwright/utils/visual-regression.ts`

**Usage:**
```typescript
import { test } from '@playwright/test';
import { createVisualTester } from '../../utils/visual-regression';

test('component should match snapshot', async ({ page }, testInfo) => {
  const visualTester = createVisualTester(page, testInfo);

  await page.goto('/your-page');

  // Full page snapshot
  await visualTester.expectMatchesSnapshot({
    name: 'page-name',
    fullPage: true,
    mask: [
      { selector: '[data-test-id="dynamic-element"]' },
    ],
  });
});
```

**Documentation:** See `packages/testing/playwright/tests/visual-regression/README.md`

### 2. Test Sharding Strategy

Intelligently distribute tests across multiple workers based on historical execution times.

**Location:** `packages/testing/playwright/utils/test-sharding.ts`

**Features:**
- Load historical test durations
- Balance test distribution across shards
- Separate fast and slow tests
- Group tests by type (unit, integration, e2e, performance)

**Configuration:**
Tests are automatically sharded in CI using the `SHARD_TOTAL` and `SHARD_INDEX` environment variables.

### 3. Test Data Factories

Generate consistent, realistic test data for workflows, executions, and users.

**Location:** `packages/testing/shared/factories/`

**Usage:**
```typescript
import {
  WorkflowFactory,
  ExecutionFactory,
  UserFactory
} from '@/testing/shared/factories';

// Create workflow with 3 nodes
const workflow = WorkflowFactory.withNodes(3);

// Create failed execution
const execution = ExecutionFactory.failed(workflow.id);

// Create admin user
const admin = UserFactory.admin();
```

**Available Factories:**
- `WorkflowFactory` - Create workflows with various configurations
- `ExecutionFactory` - Create workflow executions with different statuses
- `UserFactory` - Create users with different roles

### 4. Enhanced Coverage Reporter

Comprehensive coverage reporting with threshold checking and trend analysis.

**Location:** `packages/testing/coverage/coverage-reporter.ts`

**Features:**
- Merge coverage from multiple test runners (Playwright, Jest, Vitest)
- Calculate coverage summaries
- Check coverage thresholds
- Identify untested files
- Track coverage trends over time

**Usage:**
```typescript
import { CoverageReporter } from '@/testing/coverage';

const reporter = new CoverageReporter();

// Load coverage from different sources
await reporter.mergeCoverage({
  playwright: './coverage/playwright/coverage-final.json',
  jest: './coverage/jest/coverage-final.json',
  vitest: './coverage/vitest/coverage-final.json',
});

// Check thresholds
const { passed, failures } = reporter.checkThresholds({
  lines: 85,
  functions: 80,
  branches: 75,
  statements: 85,
});

if (!passed) {
  console.error('Coverage thresholds not met:', failures);
  process.exit(1);
}
```

### 5. Component Integration Testing

Test components with real stores and services, bridging the gap between unit and E2E tests.

**Location:** `packages/testing/shared/examples/`

**Documentation:** See `packages/testing/shared/examples/README.md`

**Example:**
```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { WorkflowFactory } from '@/testing/shared/factories';
import { useWorkflowsStore } from '@/stores/workflows.store';
import MyComponent from '../MyComponent.vue';

describe('MyComponent Integration', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('should work with real store', async () => {
    const store = useWorkflowsStore();
    store.setWorkflow(WorkflowFactory.withNodes(3));

    const wrapper = mount(MyComponent);
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('[data-test-id="node"]')).toHaveLength(3);
  });
});
```

## Running Tests

### All Tests
```bash
# Run all tests
pnpm test

# Run with coverage
pnpm test --coverage
```

### Unit Tests
```bash
# Run unit tests
pnpm test:unit

# Run with coverage
pnpm test:unit --coverage
```

### Integration Tests
```bash
# Run integration tests
pnpm test:integration

# Watch mode
pnpm test:integration --watch
```

### E2E Tests
```bash
# Run all E2E tests
pnpm --filter=n8n-playwright test

# Run with sharding (faster)
pnpm --filter=n8n-playwright test --shard=1/8
pnpm --filter=n8n-playwright test --shard=2/8
# ... etc
```

### Visual Regression Tests
```bash
# Run visual regression tests
pnpm --filter=n8n-playwright test --project=visual-regression

# Update snapshots (after intentional UI changes)
pnpm --filter=n8n-playwright test --project=visual-regression --update-snapshots
```

### Performance Tests
```bash
# Run performance tests
pnpm --filter=n8n-playwright test --project=performance
```

## CI/CD Integration

The enhanced testing infrastructure is integrated into CI/CD via `.github/workflows/test-enhanced.yml`.

**Features:**
- Parallel test execution across 8 shards
- Visual regression testing on every PR
- Coverage reporting with threshold checks
- Automatic artifact uploads for failed tests

**Workflow Steps:**
1. Unit tests with coverage
2. Component integration tests
3. E2E tests (8 parallel shards)
4. Visual regression tests
5. Coverage merge and threshold check
6. Performance tests (on push to main)

## Coverage Thresholds

The following coverage thresholds are enforced in CI:

| Metric | Threshold |
|--------|-----------|
| Lines | 85% |
| Functions | 80% |
| Branches | 75% |
| Statements | 85% |

These thresholds can be adjusted in the CI workflow or coverage configuration.

## Best Practices

### Visual Regression Tests
1. Always mask dynamic content (timestamps, IDs, etc.)
2. Use consistent viewport sizes (1536x960)
3. Disable animations for stable screenshots
4. Only update snapshots when UI changes are intentional
5. Review diff images before merging

### Integration Tests
1. Use real stores (create fresh Pinia instances)
2. Use test data factories for consistent data
3. Test user interactions, not just component methods
4. Assert both store state and UI updates
5. Keep tests focused (one concern per test)

### Test Data Factories
1. Use factories instead of manual data creation
2. Create factory methods for common scenarios
3. Use faker for realistic data generation
4. Override specific fields when needed
5. Keep factories simple and focused

### Coverage
1. Aim for high coverage, but focus on meaningful tests
2. Don't write tests just to increase coverage percentage
3. Use coverage reports to identify untested code paths
4. Review coverage trends over time
5. Investigate coverage regressions

## Performance Improvements

RFC-0005 targets the following performance improvements:

| Metric | Before | After | Improvement |
|--------|--------|-------|-------------|
| E2E Test Duration | 45-60 min | 20-25 min | 58% faster |
| Visual Regression Detection | Manual | Automated | 100% coverage |
| Test Flakiness Rate | 5-10% | <1% | 90% reduction |
| Unit Test Coverage | 70% | 85% | 21% increase |
| Feedback Time (PR) | 60 min | 25 min | 58% faster |
| Manual QA Time | 4-8 hours/release | 1-2 hours/release | 75% reduction |

## Troubleshooting

### Flaky Tests
If tests are flaky:
1. Check for race conditions
2. Add proper waits for async operations
3. Use `waitForLoadState('networkidle')` before assertions
4. Increase timeouts if needed
5. Review test isolation (are tests affecting each other?)

### Visual Regression Failures
If visual tests fail unexpectedly:
1. Review the diff images in test artifacts
2. Check for font rendering differences
3. Verify animations are disabled
4. Ensure dynamic content is masked
5. Update snapshots if changes are intentional

### Coverage Threshold Failures
If coverage checks fail:
1. Review the coverage report to see what's untested
2. Add tests for uncovered code paths
3. Consider if the threshold is too strict
4. Check for dead code that should be removed

### Slow Test Execution
If tests are running slowly:
1. Use test sharding in CI
2. Separate slow tests from fast tests
3. Run performance tests separately
4. Optimize test setup/teardown
5. Use `test.only` during development

## Migration Guide

### From Old Test Infrastructure

1. **Unit Tests** - No changes required, continue using existing patterns
2. **E2E Tests** - Will automatically use new parallelization
3. **Visual Tests** - New feature, start adding gradually
4. **Integration Tests** - New feature, start adding for critical components

### Adding Visual Regression Tests

1. Create test file in `packages/testing/playwright/tests/visual-regression/`
2. Use `.visual.spec.ts` naming convention
3. Import `createVisualTester` utility
4. Write tests using the visual regression API
5. Run with `--update-snapshots` to create baselines
6. Commit baselines to git

### Using Test Factories

1. Install `@faker-js/faker` if not already installed
2. Import factories: `import { WorkflowFactory } from '@/testing/shared/factories'`
3. Replace manual test data with factory methods
4. Customize data using factory overrides

## Resources

- [RFC-0005 Full Document](../../rfcs/RFC-0005-testing-infrastructure-improvements.md)
- [Visual Regression Testing Guide](../playwright/tests/visual-regression/README.md)
- [Component Integration Testing Guide](./shared/examples/README.md)
- [Playwright Documentation](https://playwright.dev/)
- [Vitest Documentation](https://vitest.dev/)
- [Vue Test Utils](https://test-utils.vuejs.org/)

## Support

For questions or issues with the enhanced testing infrastructure:

1. Check this documentation
2. Review the example tests
3. Check the RFC-0005 document
4. Ask in the team chat
5. Create an issue in the repository

## Future Enhancements

Planned improvements for future iterations:

1. **Mutation Testing** - Detect untested code by introducing mutations
2. **Visual Diff UI** - Better UI for reviewing visual changes
3. **Test Analytics Dashboard** - Track test metrics over time
4. **Automated Test Generation** - AI-powered test generation
5. **Cross-Browser Visual Testing** - Test in multiple browsers
6. **Accessibility Testing** - Automated a11y checks
7. **Performance Budgets** - Enforce performance thresholds
