# Deep Dive: n8n's Workflow Execution Engine

**Analysis based on commit:** [`ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739)

## Introduction

At the heart of n8n lies its workflow execution engine—a sophisticated system that orchestrates the execution of complex workflows with hundreds of nodes. This engine must handle diverse scenarios: from simple linear workflows to complex branching logic, from synchronous HTTP requests to long-running background jobs, and from manual testing to production automation.

In this deep dive, we'll dissect how n8n executes workflows, exploring the core algorithms, data structures, and design patterns that make it all work. Whether you're optimizing workflows, building similar automation systems, or contributing to n8n, understanding these internals will prove invaluable.

## Core Abstractions

### The Workflow Class

The [`Workflow` class](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/workflow.ts#L61-L137) is the central abstraction representing a complete workflow:

```typescript
// packages/workflow/src/workflow.ts
export class Workflow {
  id: string;
  name: string | undefined;
  nodes: INodes = {};                              // Node definitions
  connectionsBySourceNode: IConnections = {};      // Forward edges
  connectionsByDestinationNode: IConnections = {}; // Reverse edges (!)
  nodeTypes: INodeTypes;                           // Node type registry
  expression: Expression;                          // Expression evaluator
  active: boolean;
  settings: IWorkflowSettings = {};
  staticData: IDataObject;                         // Persistent workflow state
  pinData?: IPinData;                              // Pinned node data for testing
}
```

**Key insight:** The **bidirectional connection maps** are crucial for efficient graph traversal:
- `connectionsBySourceNode` enables forward traversal (execution)
- `connectionsByDestinationNode` enables backward traversal (dependency analysis, partial execution)

### Node Representation

Each node in a workflow is represented by the [`INode` interface](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/interfaces.ts#L1221-L1251):

```typescript
export interface INode {
  id: string;
  name: string;                    // Unique within workflow
  type: string;                    // e.g., 'n8n-nodes-base.httpRequest'
  typeVersion: number;             // Node version (for backward compatibility)
  position: [number, number];      // Canvas position
  disabled?: boolean;              // Skip during execution

  // Error handling
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
  continueOnFail?: boolean;
  onError?: OnError;               // 'continueErrorOutput' | 'continueRegularOutput' | 'stopWorkflow'

  // Configuration
  parameters: INodeParameters;     // Node-specific parameters
  credentials?: INodeCredentials;  // Credential references

  // Special features
  alwaysOutputData?: boolean;
  executeOnce?: boolean;
  webhookId?: string;
}
```

### Data Flow: INodeExecutionData

Data flows through workflows as arrays of [`INodeExecutionData`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/interfaces.ts#L1276-L1296) objects:

```typescript
export interface INodeExecutionData {
  json: IDataObject;                              // Primary JSON payload
  binary?: IBinaryKeyData;                        // File attachments (images, PDFs, etc.)
  error?: NodeApiError | NodeOperationError;      // Error information
  pairedItem?: IPairedItemData | IPairedItemData[] | number;  // Data lineage
  metadata?: { subExecution: RelatedExecution };  // Sub-workflow info
  evaluationData?: Record<string, GenericValue>;  // Evaluation context
}
```

**The `pairedItem` pattern** is ingenious: instead of copying entire data objects when transforming data, n8n tracks which output items came from which input items. This enables:
- Efficient memory usage (no data duplication)
- Expression resolution (`$('NodeName').item[0]` knows exactly where to look)
- Data lineage tracking for debugging

## The Execution Algorithm

### Entry Point: WorkflowExecute

The [`WorkflowExecute` class](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/workflow-execute.ts#L83-L106) orchestrates execution:

```typescript
// packages/core/src/execution-engine/workflow-execute.ts
export class WorkflowExecute {
  private status: ExecutionStatus = 'new';
  private readonly abortController = new AbortController();

  constructor(
    private readonly additionalData: IWorkflowExecuteAdditionalData,
    private readonly mode: WorkflowExecuteMode,  // 'manual', 'trigger', 'webhook', etc.
    private runExecutionData: IRunExecutionData
  ) {}

  async run(workflow: Workflow, startNode?: INode): PCancelable<IRun> {
    // 1. Determine starting point
    const startNodes = startNode ? [startNode] : workflow.getStartNodes();

    // 2. Initialize execution stack
    this.runExecutionData.executionData = {
      nodeExecutionStack: startNodes.map(node => ({
        node,
        data: { main: [[]] },
        source: null
      })),
      waitingExecution: {},
      waitingExecutionSource: {},
    };

    // 3. Execute
    return this.processRunExecutionData(workflow);
  }
}
```

### Stack-Based Execution Loop

The core execution loop ([`processRunExecutionData`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/workflow-execute.ts#L1454-L1704)) uses a **stack-based algorithm**:

```typescript
// Simplified version for clarity
processRunExecutionData(workflow: Workflow): PCancelable<IRun> {
  return new PCancelable(async (resolve, reject, onCancel) => {
    executionLoop: while (
      this.runExecutionData.executionData!.nodeExecutionStack.length !== 0
    ) {
      // 1. Pop next node from stack
      const executionData = this.runExecutionData.executionData!.nodeExecutionStack.shift();
      const executionNode = executionData.node;

      // 2. Check for cancellation/timeout
      if (this.status === 'canceled') {
        return this.getFullRunData(startedAt);
      }

      if (executionTimeoutTimestamp && Date.now() >= executionTimeoutTimestamp) {
        this.status = 'timeout';
        break executionLoop;
      }

      // 3. Skip if disabled
      if (executionNode.disabled) continue;

      // 4. Use pinned data if available (for testing)
      if (pinData?.[executionNode.name]) {
        nodeSuccessData = [pinData[executionNode.name]];
      } else {
        // 5. Execute the node (with retry logic)
        for (let tryIndex = 0; tryIndex < maxTries; tryIndex++) {
          try {
            nodeSuccessData = await this.runNode(
              executionData,
              workflow,
              runExecutionData,
              runIndex,
              additionalData,
              mode,
              this.abortController.signal,
            );
            break; // Success, exit retry loop
          } catch (error) {
            if (tryIndex < maxTries - 1) {
              await sleep(waitBetweenTries * 1000);
            } else {
              // Handle error based on node settings
              if (executionNode.continueOnFail) {
                nodeSuccessData = [[{ json: {}, error }]];
              } else {
                throw error;
              }
            }
          }
        }
      }

      // 6. Add child nodes to stack
      this.addNodeToBeExecuted(
        workflow,
        connectionData,
        nodeSuccessData,
        runIndex,
      );
    }

    return this.getFullRunData(startedAt);
  });
}
```

**Key characteristics:**
- **Depth-first execution** (by default) - uses LIFO stack
- **Configurable execution order** - can switch to breadth-first with `executionOrder: 'v1'`
- **Retry mechanism** - configurable per node with exponential backoff
- **Cancelable** - uses `PCancelable` and `AbortController` for graceful cancellation
- **Timeout support** - respects execution time limits

### Execution Order: Depth-First vs Breadth-First

The [`enqueueFn` logic](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/workflow-execute.ts#L447) allows choosing execution order:

```typescript
const enqueueFn = workflow.settings.executionOrder === 'v1' ? 'unshift' : 'push';
this.runExecutionData.executionData!.nodeExecutionStack[enqueueFn](executionStackItem);
```

**Depth-first (default):** `push()` - LIFO stack
```
Start → Node A → Node B → Node C
              → Node D → Node E
Execution order: A, B, C, D, E
```

**Breadth-first (v1):** `unshift()` - FIFO queue
```
Start → Node A → Node B
              → Node C
        Node B → Node D
        Node C → Node E
Execution order: A, B, C, D, E
```

**Trade-off:** Breadth-first can reduce memory usage for wide workflows (more nodes queued, but less deep nesting).

## Multi-Input Node Handling

### The Waiting Execution Pattern

Nodes with multiple inputs (like `Merge`) need data from all inputs before executing. n8n uses a **waiting execution mechanism** ([`addNodeToBeExecuted`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/workflow-execute.ts#L436-L578)):

```typescript
addNodeToBeExecuted(workflow, connectionData, nodeSuccessData, runIndex) {
  const node = workflow.nodes[connectionData.node];
  const connections = workflow.connectionsByDestinationNode[connectionData.node];
  const numberOfInputs = connections?.main?.length ?? 0;

  if (numberOfInputs > 1) {
    // Multi-input node - use waiting execution

    // 1. Initialize waiting structure if needed
    if (!waitingExecution[connectionData.node]) {
      waitingExecution[connectionData.node] = {};
    }

    const waitingNodeIndex = Object.keys(waitingExecution[connectionData.node]).length;

    // 2. Create array with null for each input
    waitingExecution[connectionData.node][waitingNodeIndex] = {
      main: Array(numberOfInputs).fill(null)
    };

    // 3. Store incoming data for this input
    waitingExecution[connectionData.node][waitingNodeIndex].main[connectionData.index] =
      nodeSuccessData[outputIndex];

    // 4. Check if all inputs have data
    let allDataFound = true;
    for (let i = 0; i < numberOfInputs; i++) {
      if (waitingExecution[connectionData.node][waitingNodeIndex].main[i] === null) {
        allDataFound = false;
        break;
      }
    }

    // 5. Execute when ready
    if (allDataFound) {
      this.nodeExecutionStack[enqueueFn]({
        node,
        data: waitingExecution[connectionData.node][waitingNodeIndex],
        source: waitingExecutionSource[connectionData.node][waitingNodeIndex]
      });

      // Clean up
      delete waitingExecution[connectionData.node][waitingNodeIndex];
    }
  } else {
    // Single input - execute immediately
    this.nodeExecutionStack[enqueueFn]({ node, data, source });
  }
}
```

**Example:**
```
NodeA ───┐
         ├─→ Merge
NodeB ───┘

Execution flow:
1. NodeA executes → data stored in waitingExecution['Merge'][0].main[0]
2. NodeB executes → data stored in waitingExecution['Merge'][0].main[1]
3. All inputs ready → Merge added to execution stack
4. Merge executes with both inputs
```

## Node Execution

### Creating Execution Context

Each node receives a rich context object ([`ExecuteContext`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/node-execution-context/execute-context.ts#L48-L78)):

```typescript
// packages/core/src/execution-engine/workflow-execute.ts (simplified)
private async executeNode(
  workflow: Workflow,
  node: INode,
  nodeType: INodeType,
  // ... params
): Promise<IRunNodeResponse> {
  // Create context with comprehensive helpers
  const context = new ExecuteContext(
    workflow,
    node,
    additionalData,
    mode,
    runExecutionData,
    runIndex,
    connectionInputData,
    inputData,
    executionData,
    closeFunctions,      // Cleanup functions (DB connections, etc.)
    abortSignal,
  );

  // Execute based on node type
  let data: NodeOutput;

  if (customOperation) {
    // Declarative/routing nodes with customOperations
    data = await customOperation.call(context);
  } else if (nodeType.execute) {
    // Regular nodes
    data = await nodeType.execute.call(context, subNodeExecutionResults);
  } else if (nodeType.poll) {
    // Poll nodes
    data = await nodeType.poll.call(context);
  } else if (nodeType.webhook) {
    // Webhook nodes
    data = await nodeType.webhook.call(context);
  }

  // Close connections
  await Promise.allSettled(closeFunctions.map(fn => fn()));

  return { data, hints: context.hints };
}
```

### The IExecuteFunctions Interface

Nodes access workflow context through [`IExecuteFunctions`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/node-execution-context/execute-context.ts):

```typescript
export class ExecuteContext implements IExecuteFunctions {
  // Data access
  getInputData(): INodeExecutionData[]
  getNodeParameter(name: string, itemIndex: number): NodeParameterValueType

  // Helpers
  helpers: {
    httpRequest(options: IHttpRequestOptions): Promise<any>
    getBinaryDataBuffer(itemIndex: number, propertyName: string): Promise<Buffer>
    prepareBinaryData(binaryData: Buffer, fileName?: string): Promise<IBinaryData>
    assertBinaryData(itemIndex: number, propertyName: string): IBinaryData
    // 50+ more helpers
  }

  // Expression evaluation
  evaluateExpression(expression: string, itemIndex: number): NodeParameterValueType

  // Workflow access
  getWorkflow(): IWorkflowMetadata
  getNode(): INode
  getMode(): WorkflowExecuteMode

  // Sub-node execution (for AI nodes)
  getInputConnectionData(type: NodeConnectionType, itemIndex: number): Promise<unknown>

  // Context data
  getContext(type: ContextType): IContextObject

  // Credentials
  getCredentials(type: string): Promise<ICredentialDataDecryptedObject>
}
```

### Node Implementation Example

Here's a simplified version of how the [`Xml` node](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/nodes-base/nodes/Xml/Xml.node.ts) is implemented:

```typescript
// packages/nodes-base/nodes/Xml/Xml.node.ts
export class Xml implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'XML',
    name: 'xml',
    icon: 'fa:file-code',
    group: ['transform'],
    version: 1,
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    properties: [
      {
        displayName: 'Mode',
        name: 'mode',
        type: 'options',
        options: [
          { name: 'XML to JSON', value: 'xmlToJson' },
          { name: 'JSON to XML', value: 'jsonToXml' },
        ],
        default: 'xmlToJson',
      },
      // ... more parameters
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();  // Get all input items
    const returnData: INodeExecutionData[] = [];
    const mode = this.getNodeParameter('mode', 0) as string;

    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      const item = items[itemIndex];

      if (mode === 'xmlToJson') {
        const xmlData = this.getNodeParameter('xml', itemIndex) as string;
        const json = await xml2js.parseStringPromise(xmlData);
        returnData.push({
          json,
          pairedItem: { item: itemIndex }  // Track lineage
        });
      } else {
        const jsonData = item.json;
        const builder = new xml2js.Builder();
        const xml = builder.buildObject(jsonData);
        returnData.push({
          json: { xml },
          pairedItem: { item: itemIndex }
        });
      }
    }

    // Return as array of arrays (supports multiple outputs)
    return [returnData];
  }
}
```

**Node execution pattern:**
1. Get input data via `this.getInputData()`
2. Get parameters via `this.getNodeParameter()`
3. Process each item
4. Track lineage with `pairedItem`
5. Return array of arrays (for multiple output connections)

## Partial Execution (Canvas Testing)

One of n8n's most powerful features is **partial execution**—running a workflow from any point to test specific nodes. This is implemented in [`runPartialWorkflow2`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/workflow-execute.ts#L189-L335):

```typescript
runPartialWorkflow2(
  workflow: Workflow,
  runData: IRunData,           // Previous execution data
  pinData: IPinData,           // Pinned node data
  dirtyNodeNames: string[],    // Nodes that changed
  destinationNodeName: string, // Target node to execute
): PCancelable<IRun> {
  // 1. Find trigger node
  let trigger = findTriggerForPartialExecution(
    workflow,
    destinationNodeName,
    runData,
  );

  // 2. Build subgraph from trigger to destination
  const graph = createDirectedGraph(workflow);
  const subgraph = findSubgraph({
    graph,
    destination: destinationNodeName,
    trigger: trigger.name,
  });

  // 3. Find start nodes (dirty nodes + nodes without run data)
  let startNodes = findStartNodes({
    graph: subgraph,
    trigger: trigger.name,
    destination: destinationNodeName,
    runData,
    pinData,
    dirtyNodeNames,
  });

  // 4. Handle cycles in the graph
  startNodes = handleCycles(subgraph, startNodes, trigger.name);

  // 5. Clean stale run data
  const cleanedRunData = cleanRunData(runData, subgraph, startNodes);

  // 6. Recreate execution stack
  const { nodeExecutionStack, waitingExecution, waitingExecutionSource } =
    recreateNodeExecutionStack(subgraph, startNodes, cleanedRunData, pinData);

  // 7. Execute with reconstructed state
  this.runExecutionData.executionData = {
    nodeExecutionStack,
    waitingExecution,
    waitingExecutionSource,
  };

  return this.processRunExecutionData(workflow);
}
```

**Example scenario:**
```
Trigger → NodeA → NodeB → NodeC → NodeD
                       ↓
                    NodeE (disabled)

User clicks "Execute Node" on NodeC:
1. Find trigger: Trigger
2. Build subgraph: [Trigger, NodeA, NodeB, NodeC]
3. Find start nodes:
   - NodeA has runData → skip
   - NodeB is dirty (changed) → START HERE
4. Execute: NodeB → NodeC
5. Use existing data from NodeA
```

This enables rapid iteration during workflow development without re-executing the entire workflow.

## Expression Evaluation

### The Expression System

n8n's expression system enables dynamic values using `{{ ... }}` syntax. The [`Expression` class](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/expression.ts#L464-L520) handles evaluation:

```typescript
// packages/workflow/src/expression.ts
getParameterValue(
  parameterValue: string,
  runExecutionData: IRunExecutionData,
  runIndex: number,
  itemIndex: number,
  activeNodeName: string,
  connectionInputData: INodeExecutionData[],
  // ... more params
): NodeParameterValueType {
  // 1. Check if it's an expression
  if (!isExpression(parameterValue)) {
    return parameterValue;  // Static value
  }

  // 2. Create data proxy with workflow context
  const dataProxy = new WorkflowDataProxy(
    this.workflow,
    runExecutionData,
    runIndex,
    itemIndex,
    activeNodeName,
    connectionInputData,
    siblingParameters,
    mode,
    additionalKeys,
    executeData,
  );

  const data = dataProxy.getDataProxy();

  // 3. Add global context
  Expression.initializeGlobalContext(data);

  // 4. Add extension functions
  data.extend = extend;
  data.extendedFunctions = extendedFunctions;

  // 5. Evaluate expression
  return evaluateExpression(parameterValue, data);
}
```

### The Data Proxy

[`WorkflowDataProxy`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/workflow-data-proxy.ts#L53-L144) provides the `$` variables available in expressions:

```typescript
// packages/workflow/src/workflow-data-proxy.ts
export class WorkflowDataProxy {
  getDataProxy(): IWorkflowDataProxyData {
    return {
      // Current item data
      $json: {},  // Populated with current item's JSON
      $binary: this.getBinaryProxy(),

      // Access other nodes
      $node: this.nodeGetter(),  // $node['NodeName'].json
      $items: (nodeName?, outputIndex?, runIndex?) => ...,

      // Current context
      $input: this.inputGetter(),
      $thisItem: itemIndex,
      $thisRunIndex: runIndex,
      $thisItemIndex: itemIndex,

      // Workflow metadata
      $execution: this.executionGetter(),  // ID, mode, etc.
      $workflow: this.workflowGetter(),    // ID, name, active

      // Time helpers
      $now: DateTime.now(),
      $today: DateTime.now().startOf('day'),

      // Environment and variables
      $env: createEnvProvider(...),
      $vars: this.getVariableProxy(),

      // Parameters
      $parameter: this.nodeParameterGetter(),

      // Previous node
      $prevNode: this.prevNodeGetter(),

      // Utilities
      $evaluateExpression: (expr, index) => ...,
      $getWorkflowStaticData: (type) => ...,
      $jmespath: jmespath.search,

      // Legacy compatibility
      $data: this.nodeDataGetter(this.activeNodeName),
      $position: itemIndex,
    };
  }
}
```

### Expression Examples

```javascript
// Access current item
{{ $json.name }}

// Access previous node's data
{{ $node['HTTP Request'].json.id }}

// Access specific item from another node
{{ $items('Get Users')[0].json.email }}

// String manipulation with extensions
{{ $json.firstName.toTitleCase() }}

// Date manipulation
{{ $now.plus({ days: 7 }).toFormat('yyyy-MM-dd') }}

// Conditional logic
{{ $json.status === 'active' ? 'enabled' : 'disabled' }}

// Environment variables
{{ $env.API_KEY }}

// JMESPath queries
{{ $jmespath($json, 'users[?age > `30`].name') }}
```

### Security Sandboxing

To prevent code injection, dangerous globals are blocked ([`expression.ts#L54-L101`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/expression.ts#L54-L101)):

```typescript
static initializeGlobalContext(data: IDataObject) {
  // BLOCKED for security
  data.eval = {};
  data.Function = {};
  data.setTimeout = {};
  data.setInterval = {};
  data.fetch = {};
  data.XMLHttpRequest = {};
  data.Promise = {};
  data.WebAssembly = {};
  data.Proxy = {};
  data.Reflect = {};

  // ALLOWED - safe objects
  data.Date = Date;
  data.DateTime = DateTime;  // Luxon
  data.Object = Object;
  data.Array = Array;
  data.Math = Math;
  data.Number = Number;
  data.String = String;
  data.Boolean = Boolean;
  data.RegExp = RegExp;
  data.JSON = JSON;
  data.isNaN = isNaN;
  data.parseFloat = parseFloat;
  data.parseInt = parseInt;
}
```

Additional sanitization in [`expression-sandboxing.ts`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/expression-sandboxing.ts) prevents prototype pollution and other injection attacks.

## Error Handling and Retries

### Error Handling Strategies

n8n supports multiple error handling strategies per node:

```typescript
export interface INode {
  // Retry configuration
  retryOnFail?: boolean;
  maxTries?: number;          // Default: 3
  waitBetweenTries?: number;  // Seconds between retries

  // Error behavior
  continueOnFail?: boolean;    // Deprecated in favor of onError
  onError?: OnError;           // 'continueErrorOutput' | 'continueRegularOutput' | 'stopWorkflow'
}

export type OnError =
  | 'continueErrorOutput'     // Send error to error output
  | 'continueRegularOutput'   // Continue with empty data
  | 'stopWorkflow';           // Stop entire workflow
```

### Retry Implementation

The retry logic in [`processRunExecutionData`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/workflow-execute.ts#L1653-L1683):

```typescript
const maxTries = executionNode.retryOnFail ? executionNode.maxTries || 3 : 1;
const waitBetweenTries = executionNode.waitBetweenTries || 1000;

for (let tryIndex = 0; tryIndex < maxTries; tryIndex++) {
  try {
    nodeSuccessData = await this.runNode(/* ... */);
    break; // Success!

  } catch (error) {
    if (tryIndex < maxTries - 1) {
      // Not last try - wait and retry
      await new Promise(resolve => setTimeout(resolve, waitBetweenTries * 1000));
    } else {
      // Last try failed - handle error
      switch (executionNode.onError) {
        case 'continueErrorOutput':
          // Send to error output
          nodeErrorData = [{ json: { error: error.message } }];
          break;

        case 'continueRegularOutput':
          // Continue with empty output
          nodeSuccessData = [[]];
          break;

        case 'stopWorkflow':
        default:
          // Stop execution
          throw error;
      }
    }
  }
}
```

**Example:** HTTP Request node with retry
```
Try 1: Connection timeout → wait 1s
Try 2: Connection timeout → wait 1s
Try 3: Connection timeout →
  - continueErrorOutput: Continue with error data
  - continueRegularOutput: Continue with []
  - stopWorkflow: Fail entire workflow
```

## Performance Optimizations

### 1. Pin Data Optimization

During development, "pinned data" allows skipping expensive node execution ([`workflow-execute.ts#L1687-L1690`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/workflow-execute.ts#L1687-L1690)):

```typescript
if (pinData && !executionNode.disabled && pinData[executionNode.name]) {
  const nodePinData = pinData[executionNode.name];
  nodeSuccessData = [nodePinData];  // Use cached data, skip execution
}
```

**Use case:** Testing transformations on API responses without repeatedly calling external APIs.

### 2. Paired Item Optimization

Instead of copying data, `pairedItem` tracks relationships:

```typescript
// Inefficient approach (NOT used by n8n)
const outputItems = inputItems.map(item => ({
  json: { ...item.json, transformed: true },
  // Entire item copied
}));

// n8n's approach
const outputItems = inputItems.map((item, index) => ({
  json: { transformed: true },
  pairedItem: { item: index }  // Just track index
}));
```

When an expression needs data from a previous node, n8n looks up the original item via the pairedItem chain—avoiding memory duplication.

### 3. Observable Object for Static Data

Workflow `staticData` uses [`ObservableObject`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/observable-object.ts) to track changes without deep comparisons:

```typescript
const staticData = new ObservableObject(initialData);

staticData.set('lastRunTime', Date.now());  // Tracked
staticData.get('lastRunTime');               //

if (staticData.hasChanged()) {
  await saveStaticData(staticData.getAll());
}
```

Only changed data is persisted to the database.

### 4. Batching for API Nodes

Routing/declarative nodes support batching ([`routing-node.ts#L72-L90`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/routing-node.ts#L72-L90)):

```typescript
const batchSize = batching?.batch?.batchSize || 1;
const batchInterval = batching?.batch?.batchInterval || 0;

for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
  if (itemIndex > 0 && batchSize > 0 && batchInterval > 0) {
    if (itemIndex % batchSize === 0) {
      await sleep(batchInterval);  // Rate limiting
    }
  }

  await executeRequest(items[itemIndex]);
}
```

This respects API rate limits while processing multiple items.

## Key Takeaways

1. **Stack-based execution** enables both depth-first and breadth-first traversal
2. **Bidirectional connection maps** support efficient forward and backward graph traversal
3. **Waiting execution pattern** elegantly handles multi-input nodes without complex synchronization
4. **Paired item tracking** minimizes memory usage while maintaining data lineage
5. **Rich execution context** makes node development straightforward via `IExecuteFunctions`
6. **Partial execution** enables rapid testing without re-running entire workflows
7. **Expression system** with security sandboxing provides power without injection vulnerabilities
8. **Retry mechanisms** with configurable error handling strategies ensure robust automation
9. **Pin data and observable objects** optimize development workflow and change tracking

## What's Next

In the next post, we'll explore **n8n's patterns and practices**—examining the design patterns, coding conventions, and architectural decisions that make the codebase maintainable and scalable:

- Dependency injection throughout the stack
- Event-driven architecture for extensibility
- TypeScript best practices
- Testing strategies
- Error handling patterns

---

**Code References:**
- [WorkflowExecute class](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/workflow-execute.ts)
- [Workflow class](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/workflow.ts)
- [Expression evaluation](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/workflow/src/expression.ts)
- [ExecuteContext](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/core/src/execution-engine/node-execution-context/execute-context.ts)

This analysis is based on commit `ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739` from the n8n repository.
