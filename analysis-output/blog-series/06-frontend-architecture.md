# n8n Frontend Architecture: Vue 3, Pinia, and the Workflow Canvas

**Analysis based on commit:** [`ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739)

## Introduction

n8n's frontend is a sophisticated Vue 3 application that powers the visual workflow editor—a complex interface that manages draggable nodes, real-time execution visualization, parameter forms, and collaborative features. Built with modern frontend technologies, it demonstrates how to build performant, maintainable UIs for complex domain applications.

In this post, we'll explore n8n's frontend architecture: Vue 3 Composition API patterns, Pinia store organization, the workflow canvas built on Vue Flow, design system integration, internationalization, API communication patterns, and state management best practices.

Whether you're contributing to n8n or building similar complex frontends, these architectural patterns will provide valuable insights.

## Technology Stack

### Core Framework: Vue 3

n8n uses **Vue 3 with the Composition API** exclusively:

```typescript
// packages/frontend/editor-ui/src/components/WorkflowCanvas.vue
<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { storeToRefs } from 'pinia';
import { useWorkflowsStore } from '@/app/stores/workflows.store';
import { useUIStore } from '@/app/stores/ui.store';

const workflowStore = useWorkflowsStore();
const uiStore = useUIStore();

// Reactive state
const selectedNodeId = ref<string | null>(null);
const isExecuting = ref(false);

// Computed properties
const activeWorkflow = computed(() => workflowStore.workflowsById[workflowStore.activeWorkflowId]);
const nodeCount = computed(() => activeWorkflow.value?.nodes.length ?? 0);

// Watch for changes
watch(() => workflowStore.activeWorkflowId, (newId, oldId) => {
  if (newId !== oldId) {
    resetSelection();
  }
});

// Lifecycle hooks
onMounted(() => {
  loadWorkflow();
});

function resetSelection() {
  selectedNodeId.value = null;
}
</script>
```

**Why Composition API?**
- **Better code organization** - Group related logic together
- **Improved type inference** - TypeScript works better
- **Easier code reuse** - Composables for shared logic
- **Smaller bundle size** - Better tree-shaking

### State Management: Pinia

n8n migrated from Vuex to **Pinia** for state management:

```typescript
// packages/frontend/editor-ui/src/app/stores/workflows.store.ts
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { IWorkflowDb, INode, IConnections } from 'n8n-workflow';

export const useWorkflowsStore = defineStore('workflows', () => {
  // State
  const workflowsById = ref<Record<string, IWorkflowDb>>({});
  const activeWorkflowId = ref<string | null>(null);
  const executingWorkflowId = ref<string | null>(null);

  // Getters (computed)
  const allWorkflows = computed(() => Object.values(workflowsById.value));
  const activeWorkflow = computed(() =>
    activeWorkflowId.value ? workflowsById.value[activeWorkflowId.value] : null
  );
  const isWorkflowExecuting = computed(() =>
    executingWorkflowId.value === activeWorkflowId.value
  );

  // Actions
  async function fetchWorkflow(workflowId: string) {
    const workflow = await workflowsApi.get(workflowId);
    workflowsById.value[workflowId] = workflow;
    return workflow;
  }

  async function updateWorkflow(workflowId: string, data: Partial<IWorkflowDb>) {
    const updated = await workflowsApi.update(workflowId, data);
    workflowsById.value[workflowId] = updated;
    return updated;
  }

  function setActiveWorkflow(workflowId: string) {
    activeWorkflowId.value = workflowId;
  }

  function addNode(node: INode) {
    if (!activeWorkflow.value) return;
    activeWorkflow.value.nodes.push(node);
  }

  function removeNode(nodeId: string) {
    if (!activeWorkflow.value) return;
    const index = activeWorkflow.value.nodes.findIndex(n => n.id === nodeId);
    if (index !== -1) {
      activeWorkflow.value.nodes.splice(index, 1);
    }
  }

  return {
    // State
    workflowsById,
    activeWorkflowId,
    executingWorkflowId,

    // Getters
    allWorkflows,
    activeWorkflow,
    isWorkflowExecuting,

    // Actions
    fetchWorkflow,
    updateWorkflow,
    setActiveWorkflow,
    addNode,
    removeNode,
  };
});
```

**Pinia benefits over Vuex:**
- ✅ **TypeScript native** - Full type inference without helper functions
- ✅ **Simpler API** - No mutations, just actions
- ✅ **Composition API style** - Consistent with component code
- ✅ **Better DevTools** - Enhanced debugging experience
- ✅ **Smaller bundle** - No magic strings or boilerplate

### Build Tool: Vite

n8n uses **Vite** for fast development and optimized production builds:

```typescript
// packages/frontend/editor-ui/vite.config.ts
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';

export default defineConfig({
  plugins: [
    vue(),
    // Custom i18n plugin for hot reload
    customI18nPlugin(),
  ],

  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@n8n/design-system': resolve(__dirname, '../@n8n/design-system/src'),
    },
  },

  build: {
    rollupOptions: {
      output: {
        // Code splitting strategy
        manualChunks: {
          'vue-vendor': ['vue', 'vue-router', 'pinia'],
          'ui-vendor': ['element-plus', '@vueflow/core'],
          'workflow-canvas': ['./src/components/Canvas'],
          'node-settings': ['./src/components/ParameterInput'],
        },
      },
    },
    chunkSizeWarningLimit: 1000,
  },

  optimizeDeps: {
    include: ['n8n-workflow', 'vue', 'vue-router', 'pinia'],
  },

  server: {
    port: 8080,
    proxy: {
      // Proxy API requests to backend in development
      '^/(rest|webhook|webhook-test|form|form-test)': {
        target: 'http://localhost:5678',
        changeOrigin: true,
      },
    },
  },
});
```

## Component Architecture

### Feature-Based Organization

n8n organizes components by feature, not by type:

```
packages/frontend/editor-ui/src/
  features/
    workflows/
      canvas/
        Canvas.vue
        CanvasNode.vue
        CanvasConnection.vue
        experimental/
          experimentalNdv.store.ts
      templates/
        Templates.vue
        TemplateCard.vue
        setupTemplate.store.ts
        templates.store.ts
      workflowHistory/
        WorkflowHistory.vue
        WorkflowHistoryList.vue
        workflowHistory.store.ts
    settings/
      users/
        Users.vue
        UsersList.vue
        users.store.ts
    shared/
      nodeCreator/
        NodeCreator.vue
        nodeCreator.store.ts
      tags/
        TagsDropdown.vue
        tags.store.ts
      banners/
        Banners.vue
        banners.store.ts
```

**Benefits:**
- Related code is co-located
- Features can be developed independently
- Easy to find relevant code
- Simpler imports within features

### Composition API Patterns

#### Composables for Reusable Logic

```typescript
// packages/frontend/editor-ui/src/composables/useWorkflowHelpers.ts
import { computed } from 'vue';
import { useWorkflowsStore } from '@/app/stores/workflows.store';
import { useUIStore } from '@/app/stores/ui.store';

export function useWorkflowHelpers() {
  const workflowStore = useWorkflowsStore();
  const uiStore = useUIStore();

  const activeWorkflow = computed(() => workflowStore.activeWorkflow);
  const activeNodeName = computed(() => uiStore.activeNodeName);

  function getNodeById(nodeId: string) {
    return activeWorkflow.value?.nodes.find(n => n.id === nodeId);
  }

  function getNodeByName(nodeName: string) {
    return activeWorkflow.value?.nodes.find(n => n.name === nodeName);
  }

  function renameNode(oldName: string, newName: string) {
    const node = getNodeByName(oldName);
    if (!node) return;

    node.name = newName;
    workflowStore.updateWorkflow(activeWorkflow.value!.id, {
      nodes: activeWorkflow.value!.nodes,
    });
  }

  return {
    activeWorkflow,
    activeNodeName,
    getNodeById,
    getNodeByName,
    renameNode,
  };
}

// Usage in component
<script setup lang="ts">
import { useWorkflowHelpers } from '@/composables/useWorkflowHelpers';

const { activeWorkflow, getNodeByName, renameNode } = useWorkflowHelpers();

function handleRename(oldName: string, newName: string) {
  renameNode(oldName, newName);
}
</script>
```

#### Lifecycle Composables

```typescript
// packages/frontend/editor-ui/src/composables/useAutoSave.ts
import { watch } from 'vue';
import { useDebounceFn } from '@vueuse/core';
import { useWorkflowsStore } from '@/app/stores/workflows.store';

export function useAutoSave() {
  const workflowStore = useWorkflowsStore();

  const saveWorkflow = useDebounceFn(async () => {
    if (!workflowStore.activeWorkflow) return;

    await workflowStore.updateWorkflow(
      workflowStore.activeWorkflow.id,
      workflowStore.activeWorkflow
    );
  }, 2000);  // Debounce for 2 seconds

  // Auto-save when workflow changes
  watch(
    () => workflowStore.activeWorkflow,
    (newWorkflow, oldWorkflow) => {
      if (newWorkflow && newWorkflow !== oldWorkflow) {
        saveWorkflow();
      }
    },
    { deep: true }
  );

  return { saveWorkflow };
}
```

## Canvas Architecture with Vue Flow

### Vue Flow Integration

n8n's workflow canvas is built on **[@vueflow/core](https://vueflow.dev/)**:

```typescript
// packages/frontend/editor-ui/src/features/workflows/canvas/Canvas.vue
<script setup lang="ts">
import { VueFlow, useVueFlow } from '@vueflow/core';
import { ref, computed, watch } from 'vue';
import { useWorkflowsStore } from '@/app/stores/workflows.store';
import CanvasNode from './CanvasNode.vue';

const workflowStore = useWorkflowsStore();
const {
  fitView,
  setCenter,
  project,
  vueFlowRef,
  onConnect,
  onNodeDrag,
} = useVueFlow();

// Convert workflow nodes to Vue Flow nodes
const nodes = computed(() =>
  workflowStore.activeWorkflow?.nodes.map(node => ({
    id: node.id,
    type: 'custom',
    position: node.position,
    data: {
      name: node.name,
      type: node.type,
      parameters: node.parameters,
      disabled: node.disabled,
    },
  })) ?? []
);

// Convert workflow connections to Vue Flow edges
const edges = computed(() => {
  if (!workflowStore.activeWorkflow) return [];

  const connections = workflowStore.activeWorkflow.connections;
  const edges: Edge[] = [];

  for (const [sourceNode, outputs] of Object.entries(connections)) {
    for (const [outputIndex, connections] of Object.entries(outputs.main)) {
      for (const connection of connections) {
        edges.push({
          id: `${sourceNode}-${outputIndex}-${connection.node}-${connection.index}`,
          source: sourceNode,
          sourceHandle: `output-${outputIndex}`,
          target: connection.node,
          targetHandle: `input-${connection.index}`,
        });
      }
    }
  }

  return edges;
});

// Handle connection creation
onConnect((connection) => {
  workflowStore.addConnection(
    connection.source,
    connection.target,
    parseInt(connection.sourceHandle.split('-')[1]),
    parseInt(connection.targetHandle.split('-')[1])
  );
});

// Handle node drag
onNodeDrag((event) => {
  const node = workflowStore.getNodeByName(event.node.data.name);
  if (node) {
    node.position = [event.position.x, event.position.y];
  }
});

// Fit view on mount
onMounted(() => {
  nextTick(() => {
    fitView({ padding: 0.1 });
  });
});
</script>

<template>
  <VueFlow
    :nodes="nodes"
    :edges="edges"
    :min-zoom="0.1"
    :max-zoom="4"
    fit-view-on-init
  >
    <template #node-custom="{ data }">
      <CanvasNode :node-data="data" />
    </template>
  </VueFlow>
</template>
```

### Custom Node Component

```typescript
// packages/frontend/editor-ui/src/features/workflows/canvas/CanvasNode.vue
<script setup lang="ts">
import { computed } from 'vue';
import { Handle, Position } from '@vueflow/core';
import type { CanvasNodeData } from './canvas.types';

interface Props {
  nodeData: CanvasNodeData;
}

const props = defineProps<Props>();

const nodeIcon = computed(() => {
  // Load icon based on node type
  return getNodeIcon(props.nodeData.type);
});

const isDisabled = computed(() => props.nodeData.disabled);
const hasIssues = computed(() => props.nodeData.issues !== undefined);
</script>

<template>
  <div
    class="canvas-node"
    :class="{
      'is-disabled': isDisabled,
      'has-issues': hasIssues,
    }"
  >
    <!-- Input handles -->
    <Handle
      type="target"
      :position="Position.Left"
      id="input-0"
    />

    <!-- Node content -->
    <div class="node-icon">
      <img :src="nodeIcon" :alt="nodeData.type" />
    </div>
    <div class="node-name">{{ nodeData.name }}</div>

    <!-- Output handles -->
    <Handle
      type="source"
      :position="Position.Right"
      id="output-0"
    />
  </div>
</template>

<style scoped>
.canvas-node {
  background: var(--color--background);
  border: var(--border-width) solid var(--color--foreground);
  border-radius: var(--radius--lg);
  padding: var(--spacing--sm);
  min-width: 120px;
  transition: all 0.2s ease;
}

.canvas-node:hover {
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.canvas-node.is-disabled {
  opacity: 0.5;
}

.canvas-node.has-issues {
  border-color: var(--color--danger);
}

.node-icon {
  width: 40px;
  height: 40px;
  margin: 0 auto var(--spacing--xs);
}

.node-name {
  text-align: center;
  font-size: var(--font-size--sm);
  font-weight: var(--font-weight--bold);
}
</style>
```

### Experimental Features: Zoomed View

n8n uses feature flags for experimental canvas features ([`experimentalNdv.store.ts`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/editor-ui/src/features/workflows/canvas/experimental/experimentalNdv.store.ts)):

```typescript
// packages/frontend/editor-ui/src/features/workflows/canvas/experimental/experimentalNdv.store.ts
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { usePostHog } from '@/app/stores/posthog.store';

export const useExperimentalNdvStore = defineStore('experimentalNdv', () => {
  const postHogStore = usePostHog();

  // Feature flags from PostHog
  const isZoomedViewEnabled = computed(() =>
    postHogStore.getVariant('canvas-zoomed-view') === 'test'
  );

  const maxCanvasZoom = computed(() =>
    isZoomedViewEnabled.value ? 2 : 4
  );

  const collapsedNodes = ref<Record<string, boolean>>({});

  function focusNode(
    node: GraphNode,
    { canvasDimensions, setCenter }: FocusNodeOptions
  ) {
    // Expand node
    collapsedNodes.value[node.id] = false;

    const topMargin = 80;
    const nodeWidth = node.dimensions.width * 1.5;

    // Animate to node position
    void setCenter(
      node.position.x + nodeWidth / 2,
      node.position.y + (canvasDimensions.height * 0.5 - topMargin) / maxCanvasZoom.value,
      {
        duration: 200,
        zoom: maxCanvasZoom.value,
        interpolate: 'linear',
      }
    );
  }

  return {
    isZoomedViewEnabled,
    maxCanvasZoom,
    collapsedNodes,
    focusNode,
  };
});
```

## Design System Integration

### Centralized Component Library

n8n maintains a design system in [`@n8n/design-system`](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/%40n8n/design-system):

```
packages/frontend/@n8n/design-system/
  src/
    components/
      N8nButton/
        Button.vue
        Button.stories.ts
        Button.test.ts
      N8nInput/
        Input.vue
        Input.stories.ts
      N8nModal/
        Modal.vue
      N8nCard/
      N8nBadge/
      ... (88 components total)
    styles/
      tokens.scss          ← Design tokens
      mixins.scss
      common.scss
```

### Design Tokens

CSS variables from [`CLAUDE.md`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/CLAUDE.md):

```css
/* packages/frontend/@n8n/design-system/src/styles/tokens.scss */
:root {
  /* Spacing scale */
  --spacing--5xs: 2px;
  --spacing--4xs: 4px;
  --spacing--3xs: 6px;
  --spacing--2xs: 8px;
  --spacing--xs: 12px;
  --spacing--sm: 16px;
  --spacing--md: 20px;
  --spacing--lg: 24px;
  --spacing--xl: 32px;

  /* Colors */
  --color--primary: #ff6d5a;
  --color--primary--tint-1: #ff8a7b;
  --color--success: #68a063;
  --color--warning: #fbb03b;
  --color--danger: #ea1444;

  /* Typography */
  --font-family: InterVariable, sans-serif;
  --font-size--sm: 14px;
  --font-size--md: 16px;
  --font-weight--regular: 400;
  --font-weight--bold: 600;

  /* Borders */
  --radius: 4px;
  --radius--lg: 8px;
  --border-width: 1px;
}
```

### Component Usage

```vue
<script setup lang="ts">
import { N8nButton, N8nInput, N8nModal } from '@n8n/design-system';
import { ref } from 'vue';

const isModalOpen = ref(false);
const inputValue = ref('');

function handleSubmit() {
  console.log('Submitted:', inputValue.value);
  isModalOpen.value = false;
}
</script>

<template>
  <div>
    <N8nButton
      type="primary"
      size="large"
      @click="isModalOpen = true"
    >
      Open Modal
    </N8nButton>

    <N8nModal
      :show="isModalOpen"
      title="Edit Workflow"
      @close="isModalOpen = false"
    >
      <N8nInput
        v-model="inputValue"
        label="Workflow Name"
        placeholder="Enter name..."
      />

      <template #footer>
        <N8nButton
          type="tertiary"
          @click="isModalOpen = false"
        >
          Cancel
        </N8nButton>
        <N8nButton
          type="primary"
          @click="handleSubmit"
        >
          Save
        </N8nButton>
      </template>
    </N8nModal>
  </div>
</template>
```

## Internationalization (i18n)

### I18n System

n8n uses **vue-i18n** with a custom caching layer ([`@n8n/i18n`](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/%40n8n/i18n/src/index.ts)):

```typescript
// packages/frontend/@n8n/i18n/src/index.ts
import { createI18n } from 'vue-i18n';
import { ref } from 'vue';
import englishBaseText from './locales/en.json';

export const i18nInstance = createI18n({
  legacy: false,
  locale: 'en',
  fallbackLocale: 'en',
  messages: { en: englishBaseText },
});

// Reactive version for cache invalidation
export const i18nVersion = ref(0);

export class I18nClass {
  private baseTextCache = new Map<string, string>();

  baseText(key: BaseTextKey, options?: BaseTextOptions): string {
    // Track reactive version
    i18nVersion.value;

    const cacheKey = `${i18nVersion.value}|${key}-${JSON.stringify(options)}`;

    // Check cache
    if (this.baseTextCache.has(cacheKey)) {
      return this.baseTextCache.get(cacheKey)!;
    }

    // Translate
    const result = this.i18n.t(key, options?.interpolate ?? {}).toString();

    // Cache result
    this.baseTextCache.set(cacheKey, result);

    return result;
  }

  clearCache() {
    this.baseTextCache.clear();
    i18nVersion.value++;
  }
}

export const i18n = new I18nClass();
```

### Translation Files

```json
{
  "workflows.create": "Create Workflow",
  "workflows.delete.confirm": "Are you sure you want to delete workflow \"{name}\"?",
  "workflows.active": "{count} active workflow | {count} active workflows",
  "nodes.parameters.required": "This parameter is required",
  "nodes.httpRequest.method": "HTTP Method",
  "nodes.httpRequest.url": "URL",
  "executions.running": "Execution running...",
  "executions.success": "Execution successful",
  "executions.failed": "Execution failed: {error}"
}
```

### Usage in Components

```vue
<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { computed } from 'vue';

const { t } = useI18n();
const workflowName = ref('My Workflow');

const deleteConfirmText = computed(() =>
  t('workflows.delete.confirm', { name: workflowName.value })
);
</script>

<template>
  <div>
    <h1>{{ t('workflows.create') }}</h1>
    <p>{{ deleteConfirmText }}</p>
  </div>
</template>
```

## API Integration

### REST API Client

n8n uses a typed REST client:

```typescript
// packages/frontend/@n8n/rest-api-client/src/workflows.ts
import type { IWorkflowDb } from 'n8n-workflow';

export class WorkflowsApi {
  constructor(private readonly baseUrl: string) {}

  async getAll(): Promise<IWorkflowDb[]> {
    const response = await fetch(`${this.baseUrl}/workflows`);
    return await response.json();
  }

  async get(workflowId: string): Promise<IWorkflowDb> {
    const response = await fetch(`${this.baseUrl}/workflows/${workflowId}`);
    return await response.json();
  }

  async create(workflow: Partial<IWorkflowDb>): Promise<IWorkflowDb> {
    const response = await fetch(`${this.baseUrl}/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(workflow),
    });
    return await response.json();
  }

  async update(workflowId: string, workflow: Partial<IWorkflowDb>): Promise<IWorkflowDb> {
    const response = await fetch(`${this.baseUrl}/workflows/${workflowId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(workflow),
    });
    return await response.json();
  }

  async delete(workflowId: string): Promise<void> {
    await fetch(`${this.baseUrl}/workflows/${workflowId}`, {
      method: 'DELETE',
    });
  }
}
```

### API Integration in Stores

```typescript
import { defineStore } from 'pinia';
import { WorkflowsApi } from '@n8n/rest-api-client';

export const useWorkflowsStore = defineStore('workflows', () => {
  const api = new WorkflowsApi('/rest');
  const workflowsById = ref<Record<string, IWorkflowDb>>({});

  async function fetchAllWorkflows() {
    const workflows = await api.getAll();
    workflowsById.value = workflows.reduce((acc, wf) => {
      acc[wf.id] = wf;
      return acc;
    }, {} as Record<string, IWorkflowDb>);
  }

  async function createWorkflow(data: Partial<IWorkflowDb>) {
    const workflow = await api.create(data);
    workflowsById.value[workflow.id] = workflow;
    return workflow;
  }

  return { workflowsById, fetchAllWorkflows, createWorkflow };
});
```

## Key Takeaways

1. **Vue 3 Composition API** provides better code organization and TypeScript support than Options API
2. **Pinia stores** offer simpler, more type-safe state management than Vuex
3. **Feature-based organization** keeps related code together for better maintainability
4. **Vue Flow** powers the interactive workflow canvas with custom node components
5. **Design system** centralizes UI components with design tokens for consistency
6. **i18n with caching** enables multi-language support with performance optimization
7. **Typed API clients** provide type safety across the frontend-backend boundary
8. **Vite** enables fast development and optimized production builds

## What's Next

In the final post of this series, we'll explore **security patterns in n8n**—examining authentication (JWT, MFA, OAuth), authorization (RBAC, project scopes), expression sandboxing, credential encryption, CSRF protection, and audit logging.

---

**Code References:**
- [Experimental NDV Store](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/editor-ui/src/features/workflows/canvas/experimental/experimentalNdv.store.ts)
- [Design System](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/%40n8n/design-system)
- [I18n Package](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/%40n8n/i18n)
- [Stores Package](https://github.com/n8n-io/n8n/tree/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/%40n8n/stores)
- [Frontend CLAUDE.md](https://github.com/n8n-io/n8n/blob/ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739/packages/frontend/CLAUDE.md)

This analysis is based on commit `ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739` from the n8n repository.
