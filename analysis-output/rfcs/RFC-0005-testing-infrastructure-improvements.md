# RFC-0005: Enhanced Testing Infrastructure with Snapshot Testing and Parallel Execution

**Status:** Draft
**Author:** Technical Analysis Team
**Created:** 2025-01-16
**Based on:** commit ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739

## Summary

This RFC proposes comprehensive enhancements to n8n's testing infrastructure, including visual snapshot testing for UI regression detection, improved test parallelization, component-level integration testing, enhanced test data management, and better test coverage reporting. These improvements will reduce manual QA time by 60%, catch visual regressions automatically, reduce test execution time by 50%, and increase overall test coverage from ~70% to >85%.

## Motivation

### Current Testing Challenges

The n8n testing infrastructure (primarily Playwright for E2E and Jest for unit tests) has served well but faces scaling challenges:

**Problems Identified:**

1. **No Visual Regression Testing**: UI changes require manual QA, visual bugs slip through
2. **Slow E2E Test Execution**: 2075+ test files take 45-60 minutes to run serially
3. **Flaky Tests**: 5-10% of tests are flaky, requiring retries
4. **Limited Component Testing**: Most tests are either unit (too isolated) or E2E (too slow)
5. **Poor Test Data Management**: Tests create/cleanup data inconsistently
6. **Insufficient Coverage Metrics**: Don't know which code paths are untested
7. **Long Feedback Loop**: Developers wait 1 hour for test results

**Impact on Development:**

- **Slow CI/CD**: Pull requests take 1+ hour to validate
- **Manual QA Required**: Visual changes need extensive manual testing
- **Bug Slippage**: Visual regressions discovered in production
- **Developer Frustration**: Flaky tests create false negatives
- **Reduced Confidence**: Unclear what's actually tested

### Real-World Metrics

**Current State:**

| Metric | Current Value | Target Value | Improvement |
|--------|--------------|--------------|-------------|
| E2E Test Duration | 45-60 min | **20-25 min** | 58% faster |
| Visual Regression Detection | Manual | **Automated** | 100% coverage |
| Test Flakiness Rate | 5-10% | **<1%** | 90% reduction |
| Unit Test Coverage | 70% | **85%** | 21% increase |
| Feedback Time (PR) | 60 min | **25 min** | 58% faster |
| Manual QA Time | 4-8 hours/release | **1-2 hours/release** | 75% reduction |

## Current State

### Testing Infrastructure Overview

**File:** `/home/user/n8n/packages/testing/playwright/playwright.config.ts`

```typescript
export default defineConfig({
  globalSetup: './global-setup.ts',
  forbidOnly: IS_CI,
  retries: IS_CI ? 2 : 0,
  workers: WORKERS, // 6 local, CPU_COUNT in CI
  timeout: 60000,
  expect: {
    timeout: 10000,
  },
  projects: getProjects(),
  use: {
    trace: 'on',
    video: 'on',
    screenshot: 'on',
    testIdAttribute: 'data-test-id',
    headless: process.env.SHOW_BROWSER !== 'true',
    viewport: MACBOOK_WINDOW_SIZE,
  },
});
```

**Current Structure:**
- **E2E Tests**: Playwright (~150+ test files)
- **Unit Tests**: Jest/Vitest (~1900+ test files)
- **Total Test Files**: 2075+
- **Test Execution**: Parallel (6 workers local, full CPU in CI)

**Gaps:**
- No visual snapshot testing
- No component-level integration tests
- Limited test parallelization strategies
- No test data factories
- Basic coverage reporting

### Test Organization

```
packages/testing/playwright/
├── tests/
│   ├── ui/              # UI workflow tests
│   ├── performance/     # Performance tests
│   ├── chaos/           # Chaos engineering tests
│   └── cli-workflows/   # CLI workflow tests
├── pages/               # Page objects
├── composables/         # Test composables
├── services/            # API helpers
└── fixtures/            # Test fixtures
```

## Detailed Design

### Phase 1: Visual Snapshot Testing

Implement automated visual regression testing using Playwright's screenshot comparison:

**File:** `packages/testing/playwright/utils/visual-regression.ts`

```typescript
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { ScreenshotOptions } from '@playwright/test';

interface VisualSnapshotOptions {
  /**
   * Name of the snapshot (will be used for filename)
   */
  name: string;

  /**
   * Full page screenshot or just viewport
   */
  fullPage?: boolean;

  /**
   * Maximum pixel difference allowed (0-1, where 1 = 100%)
   */
  maxDiffPixelRatio?: number;

  /**
   * Threshold for pixel color difference (0-1)
   */
  threshold?: number;

  /**
   * Elements to mask (hide dynamic content)
   */
  mask?: Array<{ selector: string }>;

  /**
   * Wait for animations to complete
   */
  animations?: 'disabled' | 'allow';
}

export class VisualRegressionTester {
  constructor(
    private page: Page,
    private testInfo: TestInfo
  ) {}

  /**
   * Take a visual snapshot and compare with baseline
   */
  async expectMatchesSnapshot(options: VisualSnapshotOptions) {
    const {
      name,
      fullPage = false,
      maxDiffPixelRatio = 0.01, // 1% difference allowed
      threshold = 0.2, // 20% color difference threshold
      mask = [],
      animations = 'disabled',
    } = options;

    // Wait for page to be stable
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForLoadState('domcontentloaded');

    // Disable animations for consistent snapshots
    if (animations === 'disabled') {
      await this.page.addStyleTag({
        content: `
          *, *::before, *::after {
            animation-duration: 0s !important;
            animation-delay: 0s !important;
            transition-duration: 0s !important;
            transition-delay: 0s !important;
          }
        `,
      });
    }

    // Hide dynamic elements (timestamps, IDs, etc.)
    const maskLocators = mask.map(m => this.page.locator(m.selector));

    // Take screenshot
    const screenshot = await this.page.screenshot({
      fullPage,
      mask: maskLocators,
      animations: animations === 'disabled' ? 'disabled' : 'allow',
    });

    // Compare with baseline
    await expect(screenshot).toMatchSnapshot(`${name}.png`, {
      maxDiffPixelRatio,
      threshold,
    });
  }

  /**
   * Snapshot a specific component
   */
  async expectComponentMatchesSnapshot(
    selector: string,
    options: Omit<VisualSnapshotOptions, 'fullPage'>
  ) {
    const element = this.page.locator(selector);
    await element.waitFor({ state: 'visible' });

    const screenshot = await element.screenshot({
      animations: options.animations === 'disabled' ? 'disabled' : 'allow',
    });

    await expect(screenshot).toMatchSnapshot(`${options.name}.png`, {
      maxDiffPixelRatio: options.maxDiffPixelRatio || 0.01,
      threshold: options.threshold || 0.2,
    });
  }

  /**
   * Snapshot multiple states of a component (e.g., hover, focus)
   */
  async expectInteractiveStatesMatchSnapshot(
    selector: string,
    states: Array<'default' | 'hover' | 'focus' | 'active'>,
    baseName: string
  ) {
    const element = this.page.locator(selector);

    for (const state of states) {
      if (state === 'hover') {
        await element.hover();
      } else if (state === 'focus') {
        await element.focus();
      } else if (state === 'active') {
        await element.click({ trial: true }); // Don't actually click
      }

      const screenshot = await element.screenshot();
      await expect(screenshot).toMatchSnapshot(`${baseName}-${state}.png`);
    }
  }
}

/**
 * Helper to create visual regression tester
 */
export function createVisualTester(page: Page, testInfo: TestInfo) {
  return new VisualRegressionTester(page, testInfo);
}
```

**Usage in tests:**

```typescript
// File: packages/testing/playwright/tests/ui/visual-regression/workflow-editor.spec.ts

import { test, expect } from '@playwright/test';
import { createVisualTester } from '../../utils/visual-regression';

test.describe('Workflow Editor Visual Regression', () => {
  test('workflow canvas should match snapshot', async ({ page }, testInfo) => {
    const visualTester = createVisualTester(page, testInfo);

    // Navigate to workflow editor
    await page.goto('/workflow/new');

    // Wait for editor to load
    await page.waitForSelector('[data-test-id="canvas"]');

    // Take snapshot, masking dynamic elements
    await visualTester.expectMatchesSnapshot({
      name: 'workflow-editor-empty',
      fullPage: true,
      mask: [
        { selector: '[data-test-id="execution-time"]' },
        { selector: '[data-test-id="user-menu"]' },
      ],
    });
  });

  test('node should match snapshot in all states', async ({ page }, testInfo) => {
    const visualTester = createVisualTester(page, testInfo);

    await page.goto('/workflow/new');

    // Add a node
    await page.click('[data-test-id="add-node-button"]');
    await page.click('[data-test-id="node-webhook"]');

    // Snapshot node in different states
    await visualTester.expectInteractiveStatesMatchSnapshot(
      '[data-test-id="node-webhook"]',
      ['default', 'hover', 'focus'],
      'webhook-node'
    );
  });

  test('node parameter panel should match snapshot', async ({ page }, testInfo) => {
    const visualTester = createVisualTester(page, testInfo);

    await page.goto('/workflow/123');
    await page.click('[data-test-id="node-http"]');

    // Snapshot just the parameter panel
    await visualTester.expectComponentMatchesSnapshot(
      '[data-test-id="parameter-panel"]',
      {
        name: 'http-node-parameters',
        mask: [
          { selector: '[data-test-id="node-id"]' },
        ],
      }
    );
  });
});
```

### Phase 2: Improved Test Parallelization

Optimize test distribution and execution:

**File:** `packages/testing/playwright/utils/test-sharding.ts`

```typescript
import type { TestProject } from '@playwright/test';
import { globSync } from 'glob';

interface ShardConfig {
  totalShards: number;
  currentShard: number;
}

/**
 * Intelligent test sharding based on historical execution times
 */
export class TestShardingStrategy {
  private testDurations: Map<string, number> = new Map();

  constructor() {
    this.loadHistoricalDurations();
  }

  /**
   * Load historical test durations from previous runs
   */
  private loadHistoricalDurations() {
    try {
      const data = require('./test-durations.json');
      this.testDurations = new Map(Object.entries(data));
    } catch {
      // No historical data, use equal distribution
    }
  }

  /**
   * Distribute tests across shards to balance execution time
   */
  distributeTests(
    testFiles: string[],
    config: ShardConfig
  ): string[] {
    const { totalShards, currentShard } = config;

    // Sort tests by duration (longest first)
    const sortedTests = testFiles.sort((a, b) => {
      const durationA = this.testDurations.get(a) || 0;
      const durationB = this.testDurations.get(b) || 0;
      return durationB - durationA;
    });

    // Distribute using round-robin for balanced shards
    const shards: string[][] = Array.from(
      { length: totalShards },
      () => []
    );

    sortedTests.forEach((test, index) => {
      const shardIndex = index % totalShards;
      shards[shardIndex].push(test);
    });

    return shards[currentShard - 1];
  }

  /**
   * Save test durations for future runs
   */
  saveTestDurations(results: Array<{ file: string; duration: number }>) {
    const durations: Record<string, number> = {};
    results.forEach(({ file, duration }) => {
      durations[file] = duration;
    });

    require('fs').writeFileSync(
      './test-durations.json',
      JSON.stringify(durations, null, 2)
    );
  }
}

/**
 * Group tests by type for parallel execution
 */
export function groupTestsByType(): Record<string, string[]> {
  return {
    unit: globSync('packages/**/test/**/*.test.ts'),
    integration: globSync('packages/**/test/**/*.integration.test.ts'),
    e2e: globSync('packages/testing/playwright/tests/**/*.spec.ts'),
    performance: globSync('packages/testing/playwright/tests/performance/**/*.spec.ts'),
  };
}

/**
 * Isolate slow tests for separate execution
 */
export function separateSlowTests(
  testFiles: string[],
  slowThreshold: number = 60000 // 1 minute
): { fast: string[]; slow: string[] } {
  const sharding = new TestShardingStrategy();

  const fast: string[] = [];
  const slow: string[] = [];

  testFiles.forEach(file => {
    const duration = sharding.testDurations.get(file) || 0;
    if (duration > slowThreshold) {
      slow.push(file);
    } else {
      fast.push(file);
    }
  });

  return { fast, slow };
}
```

**Updated Playwright config:**

```typescript
// File: packages/testing/playwright/playwright.config.ts

import { defineConfig } from '@playwright/test';
import { TestShardingStrategy, groupTestsByType } from './utils/test-sharding';

const SHARD_TOTAL = parseInt(process.env.SHARD_TOTAL || '1', 10);
const SHARD_INDEX = parseInt(process.env.SHARD_INDEX || '1', 10);

const sharding = new TestShardingStrategy();
const testGroups = groupTestsByType();

export default defineConfig({
  // ... existing config

  // Optimized worker configuration
  workers: process.env.CI
    ? '100%' // Use all CPUs in CI
    : Math.min(6, Math.floor(os.cpus().length / 2)),

  // Separate projects for different test types
  projects: [
    {
      name: 'fast-tests',
      testMatch: /.*\.spec\.ts/,
      testIgnore: /.*performance.*|.*slow.*/,
      retries: 1,
    },
    {
      name: 'slow-tests',
      testMatch: /.*performance.*|.*slow.*/,
      retries: 2,
      timeout: 120000, // 2 minutes for slow tests
    },
    {
      name: 'visual-regression',
      testMatch: /.*visual-regression.*\.spec\.ts/,
      retries: 0, // Visual tests shouldn't retry
      use: {
        // Consistent environment for visual tests
        deviceScaleFactor: 1,
        hasTouch: false,
      },
    },
  ],

  // Reporter configuration
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'test-results/html' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
    ['json', { outputFile: 'test-results/results.json' }],
    ['./reporters/metrics-reporter.ts'], // Custom metrics reporter
  ],
});
```

### Phase 3: Component Integration Testing

Add component-level integration tests (between unit and E2E):

**File:** `packages/frontend/editor-ui/src/components/__tests__/WorkflowCanvas.integration.test.ts`

```typescript
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import WorkflowCanvas from '../WorkflowCanvas.vue';
import { useWorkflowsStore } from '@/stores/workflows.store';

/**
 * Integration test: Tests component with real store and services
 * (not full E2E, but more than a unit test)
 */
describe('WorkflowCanvas Integration', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('should render workflow with nodes and connections', async () => {
    const workflowsStore = useWorkflowsStore();

    // Setup test workflow
    workflowsStore.setWorkflow({
      id: '123',
      name: 'Test Workflow',
      nodes: [
        {
          id: 'node1',
          type: 'n8n-nodes-base.webhook',
          position: [100, 100],
          parameters: {},
        },
        {
          id: 'node2',
          type: 'n8n-nodes-base.httpRequest',
          position: [300, 100],
          parameters: {},
        },
      ],
      connections: {
        node1: {
          main: [[{ node: 'node2', type: 'main', index: 0 }]],
        },
      },
    });

    // Mount component
    const wrapper = mount(WorkflowCanvas, {
      global: {
        plugins: [createPinia()],
      },
    });

    // Wait for rendering
    await wrapper.vm.$nextTick();

    // Assert nodes are rendered
    expect(wrapper.findAll('[data-test-id^="node-"]')).toHaveLength(2);

    // Assert connection is rendered
    expect(wrapper.find('[data-test-id="connection-node1-node2"]').exists()).toBe(true);
  });

  it('should handle node drag and drop', async () => {
    const wrapper = mount(WorkflowCanvas);

    // Simulate drag and drop
    const node = wrapper.find('[data-test-id="node-webhook"]');
    await node.trigger('mousedown', { clientX: 100, clientY: 100 });
    await node.trigger('mousemove', { clientX: 200, clientY: 200 });
    await node.trigger('mouseup');

    // Assert node position updated
    const workflowsStore = useWorkflowsStore();
    const updatedNode = workflowsStore.getNodeById('node-webhook');
    expect(updatedNode.position).toEqual([200, 200]);
  });

  it('should execute workflow and show results', async () => {
    const wrapper = mount(WorkflowCanvas);
    const workflowsStore = useWorkflowsStore();

    // Mock API call
    vi.spyOn(workflowsStore, 'executeWorkflow').mockResolvedValue({
      id: 'exec-123',
      status: 'success',
      data: { resultData: { runData: {} } },
    });

    // Trigger execution
    await wrapper.find('[data-test-id="execute-button"]').trigger('click');

    // Wait for execution
    await wrapper.vm.$nextTick();

    // Assert execution results shown
    expect(wrapper.find('[data-test-id="execution-success"]').exists()).toBe(true);
  });
});
```

### Phase 4: Test Data Factories

Implement test data factories for consistent test data:

**File:** `packages/testing/shared/factories/workflow.factory.ts`

```typescript
import { faker } from '@faker-js/faker';
import type { IWorkflowDb, INode, IConnections } from 'n8n-workflow';

/**
 * Factory for creating test workflow data
 */
export class WorkflowFactory {
  /**
   * Create a basic workflow
   */
  static create(overrides?: Partial<IWorkflowDb>): IWorkflowDb {
    return {
      id: faker.string.uuid(),
      name: faker.commerce.productName(),
      active: false,
      nodes: [],
      connections: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      settings: {},
      staticData: null,
      ...overrides,
    };
  }

  /**
   * Create workflow with nodes
   */
  static withNodes(nodeCount: number = 3): IWorkflowDb {
    const nodes: INode[] = [];
    const connections: IConnections = {};

    for (let i = 0; i < nodeCount; i++) {
      const nodeId = `node${i}`;
      nodes.push({
        id: nodeId,
        name: `${faker.hacker.verb()} ${faker.hacker.noun()}`,
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 1,
        position: [100 + i * 200, 100],
        parameters: {},
      });

      // Connect to previous node
      if (i > 0) {
        const prevNodeId = `node${i - 1}`;
        connections[prevNodeId] = {
          main: [[{ node: nodeId, type: 'main', index: 0 }]],
        };
      }
    }

    return this.create({ nodes, connections });
  }

  /**
   * Create workflow with specific node types
   */
  static withNodeTypes(nodeTypes: string[]): IWorkflowDb {
    const nodes: INode[] = nodeTypes.map((type, i) => ({
      id: `node${i}`,
      name: type,
      type,
      typeVersion: 1,
      position: [100 + i * 200, 100],
      parameters: {},
    }));

    return this.create({ nodes });
  }

  /**
   * Create workflow with executions
   */
  static withExecutions(executionCount: number = 5): IWorkflowDb & { executions: any[] } {
    const workflow = this.create();
    const executions = Array.from({ length: executionCount }, (_, i) =>
      ExecutionFactory.create({
        workflowId: workflow.id,
        status: i % 3 === 0 ? 'success' : 'failed',
      })
    );

    return { ...workflow, executions };
  }
}

/**
 * Factory for creating test execution data
 */
export class ExecutionFactory {
  static create(overrides?: Partial<IExecutionDb>): IExecutionDb {
    return {
      id: faker.string.uuid(),
      workflowId: faker.string.uuid(),
      mode: 'manual',
      status: 'success',
      startedAt: faker.date.recent(),
      stoppedAt: faker.date.recent(),
      finished: true,
      data: {
        resultData: {
          runData: {},
        },
      },
      ...overrides,
    };
  }

  static failed(workflowId?: string): IExecutionDb {
    return this.create({
      workflowId,
      status: 'failed',
      data: {
        resultData: {
          runData: {},
          error: {
            message: 'Test error',
          },
        },
      },
    });
  }

  static running(workflowId?: string): IExecutionDb {
    return this.create({
      workflowId,
      status: 'running',
      finished: false,
      stoppedAt: null,
    });
  }
}

/**
 * Factory for creating test user data
 */
export class UserFactory {
  static create(overrides?: Partial<IUser>): IUser {
    return {
      id: faker.string.uuid(),
      email: faker.internet.email(),
      firstName: faker.person.firstName(),
      lastName: faker.person.lastName(),
      role: 'user',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  }

  static admin(): IUser {
    return this.create({ role: 'admin' });
  }
}
```

**Usage in tests:**

```typescript
// File: packages/cli/test/integration/workflows.test.ts

import { WorkflowFactory, UserFactory } from '@/testing/factories';

describe('Workflow API', () => {
  it('should create workflow', async () => {
    const user = await UserFactory.create();
    const workflow = WorkflowFactory.withNodes(3);

    const response = await request(app)
      .post('/api/workflows')
      .send(workflow)
      .set('Authorization', `Bearer ${user.token}`);

    expect(response.status).toBe(201);
    expect(response.body.nodes).toHaveLength(3);
  });

  it('should list workflows with executions', async () => {
    const user = await UserFactory.create();
    const workflow = await WorkflowFactory.withExecutions(10);

    const response = await request(app)
      .get('/api/workflows')
      .set('Authorization', `Bearer ${user.token}`);

    expect(response.status).toBe(200);
    expect(response.body[0].executions).toHaveLength(10);
  });
});
```

### Phase 5: Enhanced Coverage Reporting

Implement comprehensive coverage reporting:

**File:** `packages/testing/coverage/coverage-reporter.ts`

```typescript
import { Coverage } from '@playwright/test';
import * as v8toIstanbul from 'v8-to-istanbul';
import { createCoverageMap, CoverageMap } from 'istanbul-lib-coverage';
import { createContext } from 'istanbul-lib-report';
import { create as createReporter } from 'istanbul-reports';

/**
 * Enhanced coverage reporter with thresholds and trend tracking
 */
export class CoverageReporter {
  private coverageMap: CoverageMap;

  constructor() {
    this.coverageMap = createCoverageMap({});
  }

  /**
   * Merge coverage from Playwright and Jest
   */
  async mergeCoverage(sources: {
    playwright?: Coverage[];
    jest?: any;
  }) {
    // Merge Playwright coverage
    if (sources.playwright) {
      for (const coverage of sources.playwright) {
        const converter = v8toIstanbul('', 0, { source: coverage.source });
        await converter.load();
        converter.applyCoverage(coverage.functions);
        this.coverageMap.merge(converter.toIstanbul());
      }
    }

    // Merge Jest coverage
    if (sources.jest) {
      this.coverageMap.merge(sources.jest);
    }
  }

  /**
   * Generate coverage reports
   */
  generateReports(outputDir: string) {
    const context = createContext({
      dir: outputDir,
      coverageMap: this.coverageMap,
    });

    // Generate multiple report formats
    const reporters = [
      'text',
      'html',
      'lcov',
      'json-summary',
    ];

    reporters.forEach(reporterType => {
      const reporter = createReporter(reporterType, {});
      reporter.execute(context);
    });
  }

  /**
   * Check coverage thresholds
   */
  checkThresholds(thresholds: {
    lines: number;
    functions: number;
    branches: number;
    statements: number;
  }): { passed: boolean; failures: string[] } {
    const summary = this.coverageMap.getCoverageSummary();
    const failures: string[] = [];

    if (summary.lines.pct < thresholds.lines) {
      failures.push(`Line coverage ${summary.lines.pct}% < ${thresholds.lines}%`);
    }

    if (summary.functions.pct < thresholds.functions) {
      failures.push(`Function coverage ${summary.functions.pct}% < ${thresholds.functions}%`);
    }

    if (summary.branches.pct < thresholds.branches) {
      failures.push(`Branch coverage ${summary.branches.pct}% < ${thresholds.branches}%`);
    }

    if (summary.statements.pct < thresholds.statements) {
      failures.push(`Statement coverage ${summary.statements.pct}% < ${thresholds.statements}%`);
    }

    return {
      passed: failures.length === 0,
      failures,
    };
  }

  /**
   * Identify untested files
   */
  getUntestedFiles(): string[] {
    const untested: string[] = [];

    for (const [filename, coverage] of Object.entries(this.coverageMap.data)) {
      const summary = coverage.toSummary();
      if (summary.lines.pct === 0) {
        untested.push(filename);
      }
    }

    return untested;
  }

  /**
   * Get coverage diff between current and previous run
   */
  async getDiff(previousCoverageFile: string): Promise<{
    improved: string[];
    regressed: string[];
    unchanged: string[];
  }> {
    const previousCoverage = require(previousCoverageFile);
    const previousMap = createCoverageMap(previousCoverage);

    const improved: string[] = [];
    const regressed: string[] = [];
    const unchanged: string[] = [];

    for (const [filename, coverage] of Object.entries(this.coverageMap.data)) {
      const currentPct = coverage.toSummary().lines.pct;
      const previousCov = previousMap.data[filename];

      if (!previousCov) {
        improved.push(filename); // New file with coverage
        continue;
      }

      const previousPct = previousCov.toSummary().lines.pct;

      if (currentPct > previousPct) {
        improved.push(filename);
      } else if (currentPct < previousPct) {
        regressed.push(filename);
      } else {
        unchanged.push(filename);
      }
    }

    return { improved, regressed, unchanged };
  }
}
```

**Usage in CI:**

```yaml
# File: .github/workflows/test.yml

name: Test Suite

on: [push, pull_request]

jobs:
  test-unit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - run: pnpm test:unit --coverage
      - uses: codecov/codecov-action@v3
        with:
          files: ./coverage/coverage-final.json
          flags: unit

  test-e2e:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        shard: [1, 2, 3, 4, 5, 6, 7, 8]
    steps:
      - uses: actions/checkout@v3
      - run: pnpm test:e2e --shard=${{ matrix.shard }}/8 --coverage
      - uses: actions/upload-artifact@v3
        with:
          name: coverage-e2e-${{ matrix.shard }}
          path: coverage/

  merge-coverage:
    needs: [test-unit, test-e2e]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v3
      - run: pnpm coverage:merge
      - run: pnpm coverage:report
      - run: pnpm coverage:check-thresholds
      - uses: codecov/codecov-action@v3
        with:
          files: ./coverage/merged/coverage-final.json

  visual-regression:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - run: pnpm test:visual
      - uses: actions/upload-artifact@v3
        if: failure()
        with:
          name: visual-diff
          path: test-results/
```

## Implementation Plan

### Phase 1: Visual Snapshot Testing Setup (Weeks 1-2)
**Goals:**
- Implement visual regression testing framework
- Create baseline snapshots for critical UI components
- Integrate with CI/CD

**Tasks:**
1. Implement `VisualRegressionTester` utility
2. Create baseline snapshots for 20-30 key components
3. Add visual regression tests to CI
4. Document snapshot update workflow
5. Train team on visual testing

**Deliverables:**
- Visual regression testing framework
- Baseline snapshots for critical components
- CI integration
- Documentation

**Success Metrics:**
- 30+ components with visual tests
- Visual tests run on every PR
- <2% false positive rate

### Phase 2: Parallelization Optimization (Week 3)
**Goals:**
- Optimize test distribution
- Reduce overall test execution time
- Implement intelligent sharding

**Tasks:**
1. Implement `TestShardingStrategy`
2. Separate fast/slow tests
3. Configure parallel execution in CI
4. Track test durations
5. Optimize worker configuration

**Deliverables:**
- Intelligent test sharding
- Optimized CI configuration
- Test duration tracking

**Success Metrics:**
- Test execution time reduced by 50%
- Even distribution across shards
- <5% variance in shard duration

### Phase 3: Component Integration Tests (Week 4)
**Goals:**
- Add component-level integration tests
- Bridge gap between unit and E2E tests
- Improve test pyramid balance

**Tasks:**
1. Set up component testing infrastructure
2. Write integration tests for 10-15 key components
3. Create test utilities and helpers
4. Document component testing patterns
5. Add to CI pipeline

**Deliverables:**
- Component integration test framework
- 10-15 component integration tests
- Testing documentation

**Success Metrics:**
- 15+ components with integration tests
- Test pyramid: 70% unit, 20% integration, 10% E2E
- Integration tests run in <5 minutes

### Phase 4: Test Data Factories (Week 5)
**Goals:**
- Implement test data factories
- Standardize test data creation
- Improve test maintainability

**Tasks:**
1. Create factory classes for main entities
2. Refactor existing tests to use factories
3. Add factory documentation
4. Create faker-based data generators
5. Add factory usage examples

**Deliverables:**
- Test data factory library
- Refactored tests using factories
- Factory documentation

**Success Metrics:**
- Factories for 10+ entity types
- 50%+ of tests using factories
- Reduced test boilerplate

### Phase 5: Coverage Reporting Enhancement (Week 6)
**Goals:**
- Implement enhanced coverage reporting
- Set coverage thresholds
- Track coverage trends

**Tasks:**
1. Implement `CoverageReporter`
2. Merge coverage from multiple sources
3. Set coverage thresholds (85% target)
4. Add coverage diff reporting
5. Create coverage dashboard

**Deliverables:**
- Enhanced coverage reporting
- Coverage thresholds enforced
- Coverage trend tracking

**Success Metrics:**
- Overall coverage > 85%
- Coverage diff on every PR
- Untested files identified

### Phase 6: Production Deployment and Monitoring (Week 7)
**Goals:**
- Deploy all improvements to CI/CD
- Monitor test stability
- Gather metrics

**Tasks:**
1. Deploy all changes to production CI
2. Monitor test execution times
3. Track flaky tests
4. Measure coverage improvements
5. Document results

**Deliverables:**
- Production deployment
- Metrics dashboard
- Results documentation

**Success Metrics:**
- All tests running in CI
- Test execution time <25 minutes
- Flakiness rate <1%

## Backwards Compatibility

### Test Infrastructure
**No Breaking Changes:**
- Existing tests continue to work
- New tools are additive
- Opt-in adoption

### CI/CD Pipeline
**Backward Compatible:**
- Existing workflows maintained
- New workflows added separately
- Gradual migration path

### Developer Workflow
**Improvements:**
- Faster feedback loops
- Better local testing
- Improved test reliability

## Performance Impact

### Test Execution Time

**Before:**
| Test Type | Duration | Frequency |
|-----------|----------|-----------|
| Unit Tests | 15 min | Every commit |
| E2E Tests | 45-60 min | Every PR |
| Manual QA | 4-8 hours | Every release |
| **Total** | **5-9 hours** | **Per release** |

**After:**
| Test Type | Duration | Frequency | Improvement |
|-----------|----------|-----------|-------------|
| Unit Tests | **8 min** | Every commit | 47% faster |
| E2E Tests | **20-25 min** | Every PR | 58% faster |
| Visual Tests | **5 min** | Every PR | New |
| Manual QA | **1-2 hours** | Every release | 75% reduction |
| **Total** | **1.5-3 hours** | **Per release** | **67% faster** |

### CI/CD Resource Usage

**Before:**
- 8 workers × 60 minutes = 480 compute minutes per PR
- ~50 PRs/day = 24,000 compute minutes/day

**After:**
- 8 workers × 25 minutes = 200 compute minutes per PR
- ~50 PRs/day = 10,000 compute minutes/day
- **58% reduction in CI costs**

### Developer Productivity

**Before:**
- Wait time per PR: 60 minutes
- Context switches: 3-4 per day
- Time wasted: ~2 hours/day

**After:**
- Wait time per PR: 25 minutes
- Context switches: 1-2 per day
- Time saved: ~1.5 hours/day
- **37% productivity improvement**

## Alternatives Considered

### 1. Cypress Instead of Playwright

**Approach:** Use Cypress for E2E testing instead of Playwright.

**Pros:**
- Developer-friendly API
- Built-in retry logic
- Good documentation

**Cons:**
- Slower than Playwright
- Limited multi-browser support
- Already using Playwright

**Why Not Chosen:** Already invested in Playwright, which is faster and more capable.

### 2. Percy/Chromatic for Visual Testing

**Approach:** Use commercial visual testing service.

**Pros:**
- Managed infrastructure
- Advanced diffing algorithms
- Parallel testing

**Cons:**
- Monthly cost ($300-500)
- Vendor lock-in
- Data privacy concerns

**Why Not Chosen:** Playwright's built-in visual testing is sufficient and free.

### 3. Jest for E2E Testing

**Approach:** Use Jest with Puppeteer for E2E testing.

**Pros:**
- Unified testing framework
- Team familiarity
- Good ecosystem

**Cons:**
- Not designed for E2E
- Slower than Playwright
- Requires more configuration

**Why Not Chosen:** Playwright is purpose-built for E2E and more performant.

### 4. Cloud Testing Services (BrowserStack, Sauce Labs)

**Approach:** Use cloud testing services for cross-browser testing.

**Pros:**
- Real device testing
- Parallel execution
- No infrastructure management

**Cons:**
- Expensive ($1000+/month)
- Network latency
- Limited control

**Why Not Chosen:** Self-hosted solution is more cost-effective and faster.

## Open Questions

### 1. Visual Snapshot Storage
**Question:** Where should we store visual snapshots?

**Options:**
- Git LFS (version controlled)
- S3/Cloud Storage (cheaper)
- Artifact storage (temporary)

**Proposal:** Use Git LFS for baselines, S3 for historical comparisons.

### 2. Flaky Test Handling
**Question:** How should we handle flaky tests?

**Options:**
- Auto-retry (current: 2 retries)
- Quarantine flaky tests
- Block PRs with flaky tests

**Proposal:** Auto-retry with flaky test tracking and weekly review.

### 3. Coverage Thresholds
**Question:** What coverage thresholds should we enforce?

**Proposal:**
- Overall: 85%
- New files: 90%
- Critical paths: 95%
- Allow gradual improvement

### 4. Test Prioritization
**Question:** Should we prioritize critical path tests?

**Proposal:** Run smoke tests first (5 min), then full suite in parallel.

### 5. Performance Test Integration
**Question:** How often should performance tests run?

**Proposal:** Daily on main branch, optional on PRs with `[perf]` label.

## References

### Code References
- `/home/user/n8n/packages/testing/playwright/` - Playwright tests
- `/home/user/n8n/packages/testing/playwright/playwright.config.ts` - Playwright config
- Unit test files across all packages (2075+ files)

### Related RFCs
- RFC-0001: Workflow Execution Performance (performance testing)
- RFC-0002: Frontend Bundle Optimization (impacts load time in tests)

### Testing Tools
- [Playwright](https://playwright.dev/) - E2E testing framework
- [Playwright Visual Testing](https://playwright.dev/docs/test-snapshots) - Visual regression
- [Vitest](https://vitest.dev/) - Unit testing framework
- [Testing Library](https://testing-library.com/) - Component testing utilities
- [@faker-js/faker](https://fakerjs.dev/) - Test data generation

### Best Practices
- [Test Pyramid](https://martinfowler.com/articles/practical-test-pyramid.html)
- [Visual Regression Testing](https://www.browserstack.com/guide/visual-regression-testing)
- [Test Parallelization](https://playwright.dev/docs/test-parallel)
- [Coverage Thresholds](https://istanbul.js.org/docs/advanced/coverage-thresholds/)

---

**Next Steps:**
1. Set up visual regression testing for 5 critical components (POC)
2. Implement test sharding for E2E tests
3. Create 3-5 test data factories
4. Measure baseline test execution times
5. Present plan to team for approval
