# Frontend Bundle Optimization Implementation

This document describes the bundle optimization implementation based on RFC-0002: Frontend Code Splitting and Bundle Size Optimization.

## Overview

The n8n editor-ui has been optimized to reduce initial bundle size and improve loading performance through:

1. **Intelligent Code Splitting** - Vendor chunks separated by library type
2. **Lazy Component Loading** - Heavy components loaded on demand
3. **Route-Based Code Splitting** - Already implemented, enhanced with preloading
4. **Chunk Preloading** - Smart preloading of likely-needed chunks
5. **CSS Optimization** - CSS code splitting and minification

## Performance Goals

Based on RFC-0002, the target improvements are:

- **Initial Bundle Size**: Reduce by 40-50% (from ~1.8 MB to ~800 KB gzipped)
- **First Contentful Paint (FCP)**: Improve by 50% (from 2.5s to 1.2s)
- **Time to Interactive (TTI)**: Improve by 50% (from 5.0s to 2.5s)
- **Lighthouse Score**: Increase from 60-70 to 85+

## Implementation Details

### 1. Vite Configuration (`vite.config.mts`)

The Vite configuration has been enhanced with manual chunk splitting:

**Key Changes:**
- **Manual Chunks**: Separates vendor code into logical chunks (vue-core, element-plus, codemirror, vue-flow, charts, ag-grid, etc.)
- **CSS Code Splitting**: Enabled `css.codeSplit: true` for better CSS delivery
- **Terser Optimization**: Enhanced minification with console removal in production
- **Chunk Size Warnings**: Set to 500 KB to catch oversized chunks

**Chunk Strategy:**
```typescript
manualChunks: (id) => {
  // Framework core (cached long-term)
  if (id.includes('vue/') || id.includes('vue-router/') || id.includes('pinia/'))
    return 'vue-core';

  // Heavy libraries in separate chunks
  if (id.includes('@codemirror/')) return 'codemirror';
  if (id.includes('@vue-flow/')) return 'vue-flow';
  if (id.includes('chart.js/')) return 'charts';
  // ... etc
}
```

### 2. Lazy Components Registry (`src/app/utils/LazyComponents.ts`)

A centralized registry for lazy-loading heavy components:

**Available Components:**
- `CodeEditor` - CodeMirror-based code editor (~500 KB)
- `SQLEditor` - SQL editor with syntax highlighting (~600 KB)
- `DataTable` - AG Grid data table (~400 KB)
- `ChartVisualization` - Chart.js visualizations (~200 KB)
- `JSONEditor` - JSON editor component
- `RichTextEditor` - Rich text editing

**Usage Example:**
```vue
<template>
  <CodeEditor v-if="showEditor" :code="code" />
</template>

<script setup lang="ts">
import { CodeEditor } from '@/app/utils/LazyComponents';
import { ref } from 'vue';

const showEditor = ref(false);
</script>
```

**Benefits:**
- Components load only when rendered
- Automatic loading/error states
- Consistent 200ms delay before showing loader
- 10-second timeout with error fallback

### 3. Chunk Preloader (`src/app/utils/ChunkPreloader.ts`)

Intelligent preloading of code chunks during idle time:

**Features:**
- **Idle Preloading**: Uses `requestIdleCallback` to preload during browser idle time
- **Route-Based Strategy**: Preloads chunks based on likely next navigation
- **Multiple Strategies**: Supports idle, immediate, and on-interaction preloading
- **Pattern Matching**: Handles dynamic route patterns

**Integration:**
The chunk preloader is integrated into the Vue Router's `afterEach` hook to automatically preload chunks based on the current route.

**Default Preload Map:**
```typescript
{
  '/home/workflows': ['credentials.js', 'executions.js', 'workflow-editor.js'],
  '/workflow/:name': ['executions.js', 'credentials.js', 'code-editor.js'],
  // ... more routes
}
```

**How It Works:**
1. User navigates to `/home/workflows`
2. Router afterEach hook triggers
3. ChunkPreloader identifies likely next routes
4. During browser idle time, chunks are prefetched
5. When user navigates, chunks load instantly from cache

### 4. Router Enhancement (`src/app/router.ts`)

The router already uses lazy loading for all routes. We've enhanced it with:

- **Chunk Preloading**: Automatic preloading in `router.afterEach`
- **Error Handling**: Graceful fallback if preloading fails
- **Debug Logging**: Console debug messages for troubleshooting

### 5. PostCSS Optimization (`postcss.config.cjs`)

CSS optimization for production builds:

**Features:**
- **cssnano**: Minifies CSS in production
- **Comment Removal**: Strips all CSS comments
- **Whitespace Normalization**: Reduces file size
- **Variable Preservation**: Keeps CSS custom properties intact

## How to Use

### For Component Developers

When creating heavy components (>100 KB), add them to `LazyComponents.ts`:

```typescript
export const MyHeavyComponent = defineAsyncComponent({
  loader: () => import(
    /* webpackChunkName: "my-component" */
    '@/features/my-feature/MyHeavyComponent.vue'
  ),
  ...defaultAsyncOptions,
});
```

### For Route Developers

Routes are already lazy-loaded. To optimize preloading:

1. Identify common navigation paths
2. Update `defaultPreloadMap` in `ChunkPreloader.ts`
3. Add chunk paths for likely next navigations

### Building for Production

```bash
# Build with optimization
pnpm build

# The build will:
# - Split code into optimized chunks
# - Minify JavaScript with Terser
# - Minify CSS with cssnano
# - Generate content-hashed filenames
# - Create separate chunks for heavy libraries
```

## Monitoring and Analysis

### Bundle Analysis

To analyze bundle composition, you can add rollup-plugin-visualizer:

```bash
pnpm add -D rollup-plugin-visualizer
```

Then in `vite.config.mts`:

```typescript
import { visualizer } from 'rollup-plugin-visualizer';

plugins: [
  // ... other plugins
  visualizer({
    filename: './dist/stats.html',
    open: false,
    gzipSize: true,
    brotliSize: true,
  }),
]
```

After build, open `dist/stats.html` to see bundle composition.

### Performance Metrics

Monitor these metrics in production:

- **Lighthouse Score**: Should be 85+
- **FCP**: Should be < 1.5 seconds
- **LCP**: Should be < 2.5 seconds
- **TTI**: Should be < 3.5 seconds
- **Total Bundle Size**: Initial chunks < 1 MB gzipped

## Best Practices

### DO:
- ✅ Use lazy components for heavy libraries (CodeMirror, AG Grid, Chart.js)
- ✅ Keep route components lazy-loaded
- ✅ Add preload hints for likely navigation paths
- ✅ Test performance on slow 3G connections
- ✅ Monitor bundle size during development

### DON'T:
- ❌ Import entire lodash (`import _ from 'lodash'`)
- ❌ Eagerly load heavy components that might not be used
- ❌ Create chunks smaller than 20 KB (overhead > benefit)
- ❌ Preload too aggressively (wastes bandwidth)
- ❌ Skip performance testing before shipping

### Import Best Practices

**Bad:**
```typescript
import _ from 'lodash'; // Imports entire library
import * as CodeMirror from '@codemirror/view'; // Everything
```

**Good:**
```typescript
import { debounce } from 'lodash-es'; // Tree-shakeable
import { EditorView } from '@codemirror/view'; // Named import
```

## Troubleshooting

### Chunk Loading Errors

If you see chunk loading errors in production:

1. Check network tab for failed chunk requests
2. Verify CDN/server configuration serves all chunks
3. Ensure proper cache headers are set
4. Check for aggressive preload causing bandwidth issues

### Large Chunks Warning

If build shows large chunk warnings:

1. Identify the large dependency in the warning
2. Move it to a separate manual chunk in `vite.config.mts`
3. Consider lazy-loading if it's not critical path
4. Check if dependency can be replaced with lighter alternative

### Performance Regression

If performance degrades:

1. Run Lighthouse audit to identify bottleneck
2. Check if new heavy dependencies were added
3. Verify chunk preloading isn't too aggressive
4. Review recent component changes for eager loading

## Future Improvements

Based on RFC-0002, potential future enhancements:

1. **Bundle Size Budgets**: Add CI checks to prevent bundle bloat
2. **Service Worker**: Cache chunks for offline use
3. **HTTP/2 Push**: Server-push critical chunks
4. **Compression Plugins**: Add Brotli/Gzip compression in build
5. **Dynamic Imports**: More granular component splitting
6. **Module Federation**: For micro-frontend architecture

## References

- [RFC-0002: Frontend Code Splitting and Bundle Size Optimization](../../../rfcs/RFC-0002-frontend-bundle-optimization.md)
- [Vite Build Optimizations](https://vitejs.dev/guide/build.html)
- [Vue 3 Async Components](https://vuejs.org/guide/components/async.html)
- [Web Vitals](https://web.dev/vitals/)
- [Code Splitting Best Practices](https://web.dev/code-splitting-suspense/)

---

**Last Updated**: 2025-11-16
**Implemented By**: Claude Code
**Based On**: RFC-0002 (commit ca9a44e5)
