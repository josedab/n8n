# RFC-0001: Parallel Node Execution for Independent Workflow Branches

**Status:** Draft
**Author:** Technical Analysis Team
**Created:** 2025-01-16
**Based on:** commit ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739

## Summary

This RFC proposes implementing parallel execution of independent workflow branches to improve overall workflow execution performance. Currently, n8n executes workflow nodes sequentially even when branches are independent and could run concurrently. By analyzing the workflow graph to identify independent execution paths and leveraging Promise-based concurrency, we can significantly reduce execution time for complex workflows.

## Motivation

### Problems with Current Sequential Execution

The current implementation in `packages/core/src/execution-engine/workflow-execute.ts` executes nodes one at a time, even when multiple branches have no dependencies on each other:

```typescript
// Current approach - sequential execution
while (executionData.executionIndex < executionData.executionStack.length) {
  const executionIndex = executionData.executionIndex;
  const executionData = executionData.executionStack[executionIndex];
  // Execute one node at a time
  await this.executeNode(executionData, ...);
  executionData.executionIndex++;
}
```

**Impact:**
- Workflows with parallel branches (e.g., fetching data from multiple APIs simultaneously) take N times longer than necessary
- CPU cores remain underutilized during I/O-bound operations
- User perception: workflows feel slow even for simple parallel operations
- Real-world example: A workflow that queries 5 different APIs sequentially takes 5 seconds instead of 1 second if run in parallel

### Use Cases That Would Benefit

1. **Multi-API Data Aggregation**: Fetching data from multiple services concurrently
2. **Parallel Processing Pipelines**: Running transformations on different data subsets
3. **Fan-out/Fan-in Patterns**: Distributing work across parallel branches and merging results
4. **Independent Notifications**: Sending emails, Slack messages, and webhooks simultaneously

## Current State

### Workflow Execution Architecture

The current execution engine (`WorkflowExecute` class) maintains an execution stack and processes nodes sequentially:

**File:** `/home/user/n8n/packages/core/src/execution-engine/workflow-execute.ts`

```typescript
export class WorkflowExecute {
  private runExecutionData: IRunExecutionData;

  async processRunExecutionData(workflow: Workflow): Promise<IRun> {
    // Sequential processing of execution stack
    while (this.runExecutionData.executionData!.executionIndex <
           this.runExecutionData.executionData!.executionStack.length) {
      // Process one node at a time
    }
  }
}
```

### Graph Analysis Utilities

The codebase already includes graph analysis utilities in `partial-execution-utils.ts`:

```typescript
// File: packages/core/src/execution-engine/partial-execution-utils/directed-graph.ts
export class DirectedGraph {
  addNodes(nodes: INode[]): this;
  addConnections(connections: IConnections): this;
  getChildren(nodeName: string): DirectedGraph.Node[];
  getParents(nodeName: string): DirectedGraph.Node[];
}
```

These utilities can be extended to identify independent branches.

## Detailed Design

### Phase 1: Dependency Graph Analysis

Extend the existing `DirectedGraph` class to identify parallel execution groups:

```typescript
// File: packages/core/src/execution-engine/parallel-execution-analyzer.ts

interface ParallelExecutionGroup {
  groupId: string;
  nodes: string[]; // Node names that can execute in parallel
  dependencies: string[]; // Group IDs that must complete first
}

export class ParallelExecutionAnalyzer {
  private graph: DirectedGraph;

  constructor(workflow: Workflow) {
    this.graph = new DirectedGraph();
    this.graph.addNodes(Object.values(workflow.nodes));
    this.graph.addConnections(workflow.connectionsBySourceNode);
  }

  /**
   * Analyzes workflow and returns groups of nodes that can execute in parallel
   */
  analyzeWorkflow(): ParallelExecutionGroup[] {
    const executionOrder = this.topologicalSort();
    const groups: ParallelExecutionGroup[] = [];
    const nodeToGroup = new Map<string, string>();

    for (const node of executionOrder) {
      const parents = this.graph.getParents(node.name);

      // If node has no parents or all parents are in completed groups,
      // it can start immediately
      if (parents.length === 0) {
        this.addToNewGroup(node, groups, nodeToGroup);
      } else {
        // Check if all parents are in the same group
        const parentGroups = parents.map(p => nodeToGroup.get(p.name));
        const uniqueParentGroups = new Set(parentGroups);

        if (uniqueParentGroups.size === 1) {
          // All parents in same group - can potentially parallelize
          const siblings = this.findSiblingNodes(node, parents);
          if (siblings.length > 0) {
            this.addToNewGroup(node, groups, nodeToGroup, siblings);
          }
        }
      }
    }

    return groups;
  }

  private findSiblingNodes(node: INode, commonParents: DirectedGraph.Node[]): INode[] {
    // Find nodes that share the same parents and have no dependencies on each other
    const siblings: INode[] = [];

    for (const parent of commonParents) {
      const children = this.graph.getChildren(parent.name);
      for (const child of children) {
        if (child.name !== node.name &&
            !this.hasPathBetween(node.name, child.name)) {
          siblings.push(child);
        }
      }
    }

    return siblings;
  }

  private hasPathBetween(from: string, to: string): boolean {
    // BFS to check if there's a path from 'from' to 'to'
    const visited = new Set<string>();
    const queue = [from];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === to) return true;

      if (!visited.has(current)) {
        visited.add(current);
        const children = this.graph.getChildren(current);
        queue.push(...children.map(c => c.name));
      }
    }

    return false;
  }

  private topologicalSort(): INode[] {
    // Standard topological sort implementation
    // Returns nodes in execution order
  }
}
```

### Phase 2: Parallel Execution Engine

Modify `WorkflowExecute` to support parallel execution:

```typescript
// File: packages/core/src/execution-engine/workflow-execute.ts

export class WorkflowExecute {
  private parallelExecutionEnabled: boolean = true; // Feature flag
  private maxParallelNodes: number = 5; // Configurable limit

  async processRunExecutionData(workflow: Workflow): Promise<IRun> {
    if (!this.parallelExecutionEnabled) {
      return this.processRunExecutionDataSequential(workflow);
    }

    const analyzer = new ParallelExecutionAnalyzer(workflow);
    const executionGroups = analyzer.analyzeWorkflow();

    return this.processRunExecutionDataParallel(workflow, executionGroups);
  }

  private async processRunExecutionDataParallel(
    workflow: Workflow,
    groups: ParallelExecutionGroup[]
  ): Promise<IRun> {
    const completedGroups = new Set<string>();

    for (const group of groups) {
      // Wait for dependencies
      await this.waitForDependencies(group.dependencies, completedGroups);

      // Execute nodes in parallel with concurrency limit
      const nodePromises = group.nodes.map(async (nodeName) => {
        try {
          const node = workflow.nodes[nodeName];
          const executeData = this.getExecuteData(node);

          return await this.executeNode(
            node,
            executeData,
            workflow,
            this.runExecutionData,
            this.mode,
            this.additionalData
          );
        } catch (error) {
          // Handle node execution errors
          this.handleNodeError(nodeName, error);
          throw error;
        }
      });

      // Use p-limit for concurrency control
      const results = await this.executeConcurrently(
        nodePromises,
        this.maxParallelNodes
      );

      // Store results in runData
      for (let i = 0; i < group.nodes.length; i++) {
        const nodeName = group.nodes[i];
        this.runExecutionData.resultData.runData[nodeName] = results[i];
      }

      completedGroups.add(group.groupId);

      // Emit progress events
      this.additionalData.hooks?.executeHookFunctions('nodeExecuteAfter', [
        group.nodes,
        this.runExecutionData
      ]);
    }

    return this.buildRunResult();
  }

  private async executeConcurrently<T>(
    promises: Array<Promise<T>>,
    concurrency: number
  ): Promise<T[]> {
    const results: T[] = [];
    const executing: Array<Promise<void>> = [];

    for (let i = 0; i < promises.length; i++) {
      const promise = promises[i].then(result => {
        results[i] = result;
      });

      executing.push(promise);

      if (executing.length >= concurrency) {
        await Promise.race(executing);
        executing.splice(executing.findIndex(p => p === promise), 1);
      }
    }

    await Promise.all(executing);
    return results;
  }

  private async waitForDependencies(
    dependencies: string[],
    completedGroups: Set<string>
  ): Promise<void> {
    // Wait until all dependency groups are completed
    while (!dependencies.every(dep => completedGroups.has(dep))) {
      await sleep(10);
    }
  }
}
```

### Phase 3: Configuration and Safety Guards

Add configuration options and safety mechanisms:

```typescript
// File: packages/@n8n/config/src/configs/workflows.config.ts

@Config
export class WorkflowsConfig {
  @Nested
  execution: {
    /** Enable parallel node execution */
    parallelExecution: boolean = false; // Default: off

    /** Maximum number of nodes to execute in parallel */
    maxParallelNodes: number = 5;

    /** Timeout for parallel execution groups (ms) */
    parallelExecutionTimeout: number = 300000; // 5 minutes
  };
}
```

Error handling and circuit breakers:

```typescript
class ParallelExecutionGuard {
  private failureCount = 0;
  private readonly maxFailures = 3;

  async executeWithGuard(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      this.failureCount = 0; // Reset on success
    } catch (error) {
      this.failureCount++;

      if (this.failureCount >= this.maxFailures) {
        Logger.warn('Parallel execution failed multiple times, falling back to sequential');
        throw new ParallelExecutionError(
          'Parallel execution disabled due to repeated failures'
        );
      }

      throw error;
    }
  }
}
```

## Implementation Plan

### Phase 1: Graph Analysis and Detection (2 weeks)
**Goals:**
- Implement `ParallelExecutionAnalyzer` class
- Add unit tests for dependency detection
- Create benchmark workflows for testing

**Deliverables:**
- `packages/core/src/execution-engine/parallel-execution-analyzer.ts`
- Test suite with 90%+ coverage
- Documentation on graph analysis algorithm

**Success Metrics:**
- Correctly identifies independent branches in test workflows
- No false positives (dependent nodes marked as independent)
- Analysis overhead < 100ms for workflows with 100 nodes

### Phase 2: Parallel Execution Engine (3 weeks)
**Goals:**
- Modify `WorkflowExecute` class to support parallel execution
- Implement concurrency control with p-limit
- Add feature flag and configuration options

**Deliverables:**
- Updated `workflow-execute.ts` with parallel execution
- Configuration in `@n8n/config`
- Integration tests

**Success Metrics:**
- Parallel execution reduces time by 50%+ for test workflows
- Memory usage increase < 20%
- All existing tests pass

### Phase 3: Error Handling and Optimization (2 weeks)
**Goals:**
- Implement error handling and rollback mechanisms
- Add circuit breakers and safety guards
- Performance optimization and profiling

**Deliverables:**
- Robust error handling
- Performance benchmarks
- Migration guide for users

**Success Metrics:**
- Graceful fallback to sequential on errors
- No deadlocks or race conditions
- Production-ready code

### Phase 4: Beta Release and Monitoring (2 weeks)
**Goals:**
- Beta release with feature flag
- Monitor production usage
- Gather user feedback

**Deliverables:**
- Beta documentation
- Monitoring dashboard
- User feedback analysis

**Success Metrics:**
- < 0.1% error rate in production
- Positive user feedback
- Performance improvements validated

## Backwards Compatibility

### Default Behavior
- Parallel execution is **disabled by default** via feature flag
- Users must explicitly enable via environment variable:
  ```bash
  N8N_WORKFLOWS_EXECUTION_PARALLEL_ENABLED=true
  N8N_WORKFLOWS_EXECUTION_MAX_PARALLEL_NODES=5
  ```

### Migration Path
1. **Phase 1 (Opt-in)**: Feature behind flag, users can test
2. **Phase 2 (Beta)**: Enable for new workflows by default
3. **Phase 3 (GA)**: Enable for all workflows, with option to disable

### Compatibility Guarantees
- Sequential execution remains available as fallback
- Execution results are identical (order-independent)
- Existing workflows work without modification
- Webhook and trigger nodes remain sequential for consistency

## Performance Impact

### Expected Improvements

**Benchmark Workflows:**

1. **Multi-API Aggregation** (5 parallel HTTP requests):
   - Current: ~5 seconds (sequential)
   - Expected: ~1 second (parallel)
   - **Improvement: 80% reduction**

2. **Data Processing Pipeline** (3 independent transformations):
   - Current: ~15 seconds
   - Expected: ~5 seconds
   - **Improvement: 67% reduction**

3. **Fan-out Notifications** (10 different channels):
   - Current: ~10 seconds
   - Expected: ~2 seconds (with maxParallel=5)
   - **Improvement: 80% reduction**

### Resource Utilization

**Memory:**
- Additional overhead: ~10-20% for parallel execution metadata
- Peak memory: Increases proportionally to `maxParallelNodes`
- Mitigation: Configurable concurrency limit

**CPU:**
- Better utilization during I/O-bound operations
- Potential increase during CPU-bound operations
- Monitoring: Track CPU usage and adjust `maxParallelNodes`

### Metrics to Track

```typescript
interface ParallelExecutionMetrics {
  totalExecutionTime: number;
  sequentialTime: number; // Theoretical sequential time
  parallelizationRatio: number; // % of nodes executed in parallel
  averageConcurrency: number;
  peakMemoryUsage: number;
  errorRate: number;
}
```

## Alternatives Considered

### 1. Worker Pool with Child Processes

**Approach:** Use `child_process` or `worker_threads` to execute nodes in separate processes.

**Pros:**
- True parallelism (multiple CPU cores)
- Isolation between node executions
- Better for CPU-bound operations

**Cons:**
- Significant overhead for IPC (inter-process communication)
- Complex state management and serialization
- Higher memory usage (separate processes)
- Incompatible with many nodes (database connections, file handles)

**Why Not Chosen:** Most n8n nodes are I/O-bound, not CPU-bound. The overhead of worker processes outweighs benefits.

### 2. Web Workers (Browser-based)

**Approach:** Use Web Workers for parallel execution in browser environments.

**Pros:**
- True parallelism in browser
- Native browser support

**Cons:**
- Only applicable to frontend
- n8n workflows execute on server
- Limited use case

**Why Not Chosen:** Not applicable to server-side workflow execution.

### 3. Stream-based Processing

**Approach:** Use Node.js streams to pipeline data through nodes.

**Pros:**
- Memory efficient for large datasets
- Natural backpressure handling

**Cons:**
- Requires complete rewrite of execution engine
- Not all nodes support streaming
- Complex error handling

**Why Not Chosen:** Too invasive, requires major architectural changes.

### 4. Reactive Programming (RxJS)

**Approach:** Model workflow execution as Observable streams.

**Pros:**
- Powerful composition operators
- Built-in error handling
- Natural support for async operations

**Cons:**
- Steep learning curve
- Major paradigm shift
- Integration with existing code is complex

**Why Not Chosen:** Too large a change for incremental improvement.

## Open Questions

### 1. Error Handling Strategy
**Question:** When a node fails in a parallel group, should we:
- Cancel all parallel executions immediately?
- Wait for all parallel executions to complete, then fail?
- Continue with remaining nodes and mark workflow as partially failed?

**Proposal:** Make it configurable per workflow with sensible default (cancel all).

### 2. Data Dependencies
**Question:** How do we handle implicit data dependencies that aren't reflected in the graph?
- Example: Two nodes modifying the same external resource

**Proposal:**
- Document best practices for users
- Add optional node annotations to declare external dependencies
- Provide escape hatch to force sequential execution

### 3. Execution Order Guarantees
**Question:** Should we guarantee any ordering within a parallel group?

**Proposal:** No ordering guarantees within a group. Nodes requiring order should have explicit connections.

### 4. Monitoring and Observability
**Question:** What metrics should we expose for parallel execution?

**Proposal:**
- Execution timeline visualization
- Parallel efficiency ratio
- Concurrency graph
- Resource utilization per group

### 5. Database Transaction Handling
**Question:** How do we handle database operations in parallel?

**Proposal:**
- Detect database nodes in same group
- Use transaction pooling
- Warn users about potential deadlocks

## References

### Code References
- `/home/user/n8n/packages/core/src/execution-engine/workflow-execute.ts` - Main execution engine
- `/home/user/n8n/packages/core/src/execution-engine/partial-execution-utils/directed-graph.ts` - Graph utilities
- `/home/user/n8n/packages/@n8n/config/src/configs/workflows.config.ts` - Configuration

### Related RFCs
- RFC-0004: Database Performance Optimization (transaction handling)
- Future RFC: Workflow Execution Visualization

### External References
- [Promise.all() MDN Documentation](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/all)
- [p-limit - Concurrency Control](https://github.com/sindresorhus/p-limit)
- [Topological Sorting Algorithm](https://en.wikipedia.org/wiki/Topological_sorting)
- [Task Parallelism Patterns](https://en.wikipedia.org/wiki/Task_parallelism)

### Academic Papers
- "Efficient Parallel Execution of Workflows" - IEEE Transactions on Parallel and Distributed Systems
- "Graph Analysis for Workflow Optimization" - ACM Computing Surveys

---

**Next Steps:**
1. Review and discuss open questions with team
2. Create proof-of-concept implementation
3. Benchmark with real-world workflows
4. Gather feedback from beta users
