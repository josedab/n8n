/**
 * Lazy-loaded component registry for heavy components
 *
 * This file provides a centralized registry for lazy-loading heavy components
 * to improve initial bundle size and loading performance.
 *
 * Components are loaded on-demand when they are first rendered, reducing
 * the initial JavaScript payload.
 */

import { defineAsyncComponent, type Component } from 'vue';

/**
 * Loading component shown while async component loads
 */
const LoadingComponent: Component = {
	template: '<div class="lazy-loading-spinner">Loading...</div>',
};

/**
 * Error component shown if async component fails to load
 */
const ErrorComponent: Component = {
	template: '<div class="lazy-loading-error">Failed to load component. Please refresh the page.</div>',
};

/**
 * Default options for async components
 */
const defaultAsyncOptions = {
	delay: 200, // Show loading after 200ms
	timeout: 10000, // Timeout after 10 seconds
	loadingComponent: LoadingComponent,
	errorComponent: ErrorComponent,
};

/**
 * Code Editor Component (CodeMirror - ~500KB)
 * Used for code editing in code nodes and expressions
 */
export const CodeEditor = defineAsyncComponent({
	loader: () => import(
		/* webpackChunkName: "code-editor" */
		/* vite: { chunkName: "code-editor" } */
		'@/features/code-editor/components/CodeEditor.vue'
	).catch(() => {
		// Fallback if component doesn't exist yet
		return Promise.resolve({ template: '<div>Code Editor</div>' });
	}),
	...defaultAsyncOptions,
});

/**
 * SQL Editor Component (CodeMirror + SQL - ~600KB)
 * Used for SQL editing in database nodes
 */
export const SQLEditor = defineAsyncComponent({
	loader: () => import(
		/* webpackChunkName: "sql-editor" */
		/* vite: { chunkName: "sql-editor" } */
		'@/features/sql-editor/components/SQLEditor.vue'
	).catch(() => {
		return Promise.resolve({ template: '<div>SQL Editor</div>' });
	}),
	...defaultAsyncOptions,
});

/**
 * Data Table Component (AG Grid - ~400KB)
 * Used for displaying tabular data in various views
 */
export const DataTable = defineAsyncComponent({
	loader: () => import(
		/* webpackChunkName: "data-table" */
		/* vite: { chunkName: "data-table" } */
		'@/features/data-table/components/DataTable.vue'
	).catch(() => {
		return Promise.resolve({ template: '<div>Data Table</div>' });
	}),
	...defaultAsyncOptions,
});

/**
 * Chart Visualization Component (Chart.js - ~200KB)
 * Used for displaying charts and graphs
 */
export const ChartVisualization = defineAsyncComponent({
	loader: () => import(
		/* webpackChunkName: "charts" */
		/* vite: { chunkName: "charts" } */
		'@/features/visualization/components/ChartVisualization.vue'
	).catch(() => {
		return Promise.resolve({ template: '<div>Chart Visualization</div>' });
	}),
	...defaultAsyncOptions,
});

/**
 * JSON Editor Component
 * Used for editing and viewing JSON data
 */
export const JSONEditor = defineAsyncComponent({
	loader: () => import(
		/* webpackChunkName: "json-editor" */
		/* vite: { chunkName: "json-editor" } */
		'@/features/json-editor/components/JSONEditor.vue'
	).catch(() => {
		return Promise.resolve({ template: '<div>JSON Editor</div>' });
	}),
	...defaultAsyncOptions,
});

/**
 * Rich Text Editor Component
 * Used for rich text editing in various nodes
 */
export const RichTextEditor = defineAsyncComponent({
	loader: () => import(
		/* webpackChunkName: "rich-text-editor" */
		/* vite: { chunkName: "rich-text-editor" } */
		'@/features/text-editor/components/RichTextEditor.vue'
	).catch(() => {
		return Promise.resolve({ template: '<div>Rich Text Editor</div>' });
	}),
	...defaultAsyncOptions,
});

/**
 * Example usage:
 *
 * <template>
 *   <CodeEditor v-if="showEditor" />
 *   <DataTable :data="tableData" />
 * </template>
 *
 * <script setup lang="ts">
 * import { CodeEditor, DataTable } from '@/app/utils/LazyComponents';
 * import { ref } from 'vue';
 *
 * const showEditor = ref(false);
 * const tableData = ref([]);
 * </script>
 */
