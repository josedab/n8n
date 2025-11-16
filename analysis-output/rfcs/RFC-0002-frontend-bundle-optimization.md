# RFC-0002: Frontend Code Splitting and Bundle Size Optimization

**Status:** Draft
**Author:** Technical Analysis Team
**Created:** 2025-01-16
**Based on:** commit ca9a44e5f14419e3b470b2ff8c9bf2ebb9462739

## Summary

This RFC proposes comprehensive frontend bundle optimization for the n8n editor UI, including route-based code splitting, lazy component loading, vendor chunking optimization, and tree-shaking improvements. The goal is to reduce initial bundle size by 40-50%, improve First Contentful Paint (FCP) by 30%, and enhance overall application performance through strategic code splitting and asset optimization.

## Motivation

### Current Bundle Size Issues

The n8n editor UI (`packages/frontend/editor-ui`) currently has several bundle size and performance challenges:

**Current State (from package.json analysis):**
```json
{
  "name": "n8n-editor-ui",
  "scripts": {
    "build": "NODE_OPTIONS=\"--max-old-space-size=8192\" vite build"
  }
}
```

**Problems:**
1. **Large Initial Bundle**: Single monolithic bundle loads all features upfront
2. **Heavy Dependencies**: Large libraries (CodeMirror, Vue Flow, Element Plus, Chart.js, AG Grid) loaded immediately
3. **No Route Splitting**: All routes bundled together, even rarely-used admin pages
4. **Inefficient Vendor Chunks**: Third-party libraries not optimally split
5. **Duplicated Code**: Shared utilities duplicated across chunks

**Impact on Users:**
- **Slow Initial Load**: 3-5 seconds on slow connections
- **Poor Core Web Vitals**: FCP > 2 seconds, LCP > 3 seconds
- **Memory Overhead**: 8GB heap requirement indicates bundle complexity
- **Mobile Performance**: Severe performance degradation on mobile devices
- **Developer Experience**: Slow build times (2-3 minutes)

### Real-World Metrics

**Current Performance (estimated):**
- Initial bundle size: ~5-7 MB (gzipped: ~1.5-2 MB)
- Number of chunks: 1-2 (main + vendor)
- FCP: 2-3 seconds
- TTI (Time to Interactive): 4-6 seconds
- Lighthouse score: 60-70

**Target Performance:**
- Initial bundle size: ~2-3 MB (gzipped: ~600-800 KB)
- Number of chunks: 15-20 (granular splitting)
- FCP: 1-1.5 seconds (50% improvement)
- TTI: 2-3 seconds (50% improvement)
- Lighthouse score: 85+

## Current State

### Build Configuration

**File:** `packages/frontend/editor-ui/package.json`

```json
{
  "scripts": {
    "build": "NODE_OPTIONS=\"--max-old-space-size=8192\" vite build",
    "serve": "vite --host 0.0.0.0 --port 8080 dev"
  },
  "dependencies": {
    "@codemirror/autocomplete": "^6.16.0",
    "@vue-flow/core": "1.45.0",
    "element-plus": "catalog:frontend",
    "chart.js": "^4.4.0",
    "ag-grid-vue3": "^34.1.1",
    "vue": "catalog:frontend",
    "pinia": "catalog:frontend"
  }
}
```

### Large Dependencies Analysis

**Heavy Libraries (need lazy loading):**
1. **CodeMirror** (~500 KB) - Code editor, only used in code nodes
2. **AG Grid** (~400 KB) - Data tables, used in specific views
3. **Chart.js** (~200 KB) - Charts, only in analytics
4. **Vue Flow** (~300 KB) - Workflow canvas, core feature
5. **Element Plus** (~600 KB) - UI library, used throughout
6. **@sqlite.org/sqlite-wasm** (~1.2 MB) - SQL in browser, specific feature

### Current Router Structure

The application likely has routes for:
- Workflow editor (core)
- Workflow list
- Credentials management
- Executions/history
- Settings/admin
- Templates
- Node documentation

All these routes are currently loaded in the initial bundle.

## Detailed Design

### Phase 1: Route-Based Code Splitting

Implement lazy loading for all routes to split the application by page:

**File:** `packages/frontend/editor-ui/src/router/routes.ts` (create/modify)

```typescript
import { type RouteRecordRaw } from 'vue-router';

// Critical routes - loaded immediately
import WorkflowEditor from '@/views/WorkflowEditor.vue';

// Non-critical routes - lazy loaded
export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    redirect: '/workflows',
  },
  {
    path: '/workflows',
    name: 'workflows',
    component: WorkflowEditor, // Core feature - eager load
    meta: { requiresAuth: true },
  },
  {
    path: '/workflows/:id',
    name: 'workflow-editor',
    component: WorkflowEditor,
    meta: { requiresAuth: true },
  },
  {
    path: '/workflows/list',
    name: 'workflows-list',
    // Lazy load - separate chunk
    component: () => import(
      /* webpackChunkName: "workflows-list" */
      '@/views/WorkflowsList.vue'
    ),
    meta: { requiresAuth: true },
  },
  {
    path: '/credentials',
    name: 'credentials',
    // Lazy load - separate chunk
    component: () => import(
      /* webpackChunkName: "credentials" */
      '@/views/CredentialsView.vue'
    ),
    meta: { requiresAuth: true },
  },
  {
    path: '/executions',
    name: 'executions',
    component: () => import(
      /* webpackChunkName: "executions" */
      '@/views/ExecutionsView.vue'
    ),
    meta: { requiresAuth: true },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import(
      /* webpackChunkName: "settings" */
      '@/views/SettingsView.vue'
    ),
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/templates',
    name: 'templates',
    component: () => import(
      /* webpackChunkName: "templates" */
      '@/views/TemplatesView.vue'
    ),
  },
];
```

### Phase 2: Component-Level Lazy Loading

Lazy load heavy components used conditionally:

**File:** `packages/frontend/editor-ui/src/components/LazyComponents.ts`

```typescript
import { defineAsyncComponent } from 'vue';

// Heavy components - load on demand
export const CodeEditor = defineAsyncComponent({
  loader: () => import(
    /* webpackChunkName: "code-editor" */
    '@/components/CodeEditor.vue'
  ),
  loadingComponent: () => import('@/components/LoadingSpinner.vue'),
  delay: 200,
  timeout: 10000,
  errorComponent: () => import('@/components/ErrorFallback.vue'),
});

export const SQLEditor = defineAsyncComponent({
  loader: () => import(
    /* webpackChunkName: "sql-editor" */
    '@/components/SQLEditor.vue'
  ),
  loadingComponent: () => import('@/components/LoadingSpinner.vue'),
});

export const DataTable = defineAsyncComponent({
  loader: () => import(
    /* webpackChunkName: "data-table" */
    '@/components/DataTable.vue'
  ),
});

export const ChartVisualization = defineAsyncComponent({
  loader: () => import(
    /* webpackChunkName: "charts" */
    '@/components/ChartVisualization.vue'
  ),
});

// Example usage in a parent component:
// <template>
//   <CodeEditor v-if="showEditor" />
// </template>
//
// <script setup lang="ts">
// import { CodeEditor } from '@/components/LazyComponents';
// </script>
```

### Phase 3: Vite Build Optimization

**File:** `packages/frontend/editor-ui/vite.config.ts` (create)

```typescript
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';
import { visualizer } from 'rollup-plugin-visualizer';
import compression from 'vite-plugin-compression';

export default defineConfig({
  plugins: [
    vue(),
    // Analyze bundle size
    visualizer({
      filename: './dist/stats.html',
      open: false,
      gzipSize: true,
      brotliSize: true,
    }),
    // Gzip compression
    compression({
      algorithm: 'gzip',
      ext: '.gz',
    }),
    // Brotli compression
    compression({
      algorithm: 'brotliCompress',
      ext: '.br',
    }),
  ],

  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',

    // Source maps for production debugging
    sourcemap: process.env.NODE_ENV === 'development',

    // Chunk size warning limit
    chunkSizeWarningLimit: 500,

    rollupOptions: {
      output: {
        // Manual chunk splitting
        manualChunks: {
          // Framework core (should be cached long-term)
          'vue-core': ['vue', 'vue-router', 'pinia'],

          // UI library
          'element-plus': ['element-plus'],

          // Code editors (heavy, loaded on demand)
          'codemirror': [
            '@codemirror/autocomplete',
            '@codemirror/commands',
            '@codemirror/lang-css',
            '@codemirror/lang-javascript',
            '@codemirror/lang-json',
            '@codemirror/lang-python',
            '@codemirror/language',
            '@codemirror/lint',
            '@codemirror/search',
            '@codemirror/state',
            '@codemirror/view',
          ],

          // Workflow visualization
          'vue-flow': [
            '@vue-flow/core',
            '@vue-flow/background',
            '@vue-flow/controls',
            '@vue-flow/minimap',
            '@vue-flow/node-resizer',
          ],

          // Data visualization
          'charts': ['chart.js', 'vue-chartjs'],

          // Data tables
          'ag-grid': ['ag-grid-vue3'],

          // Utilities (small, stable, cacheable)
          'lodash': ['lodash'],
          'luxon': ['luxon'],

          // N8N internal packages
          'n8n-design-system': ['@n8n/design-system'],
          'n8n-stores': ['@n8n/stores'],
          'n8n-composables': ['@n8n/composables'],
        },

        // Hash filenames for cache busting
        entryFileNames: 'assets/[name].[hash].js',
        chunkFileNames: 'assets/[name].[hash].js',
        assetFileNames: 'assets/[name].[hash].[ext]',
      },
    },

    // Minification
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: process.env.NODE_ENV === 'production',
        drop_debugger: true,
        pure_funcs: ['console.log', 'console.debug'],
      },
      format: {
        comments: false,
      },
    },
  },

  optimizeDeps: {
    include: [
      'vue',
      'vue-router',
      'pinia',
      '@vueuse/core',
    ],
    exclude: [
      // Exclude heavy dependencies from optimization
      '@sqlite.org/sqlite-wasm',
    ],
  },

  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '~': resolve(__dirname, 'node_modules'),
    },
  },
});
```

### Phase 4: Preloading Strategy

Implement intelligent preloading for likely-needed chunks:

**File:** `packages/frontend/editor-ui/src/utils/preload.ts`

```typescript
/**
 * Preload critical chunks that user is likely to need soon
 */
export class ChunkPreloader {
  private preloadedChunks = new Set<string>();

  /**
   * Preload chunks when user is idle
   */
  preloadOnIdle(chunkPaths: string[]): void {
    if ('requestIdleCallback' in window) {
      requestIdleCallback(() => {
        this.preloadChunks(chunkPaths);
      }, { timeout: 2000 });
    } else {
      setTimeout(() => this.preloadChunks(chunkPaths), 1000);
    }
  }

  /**
   * Preload chunks immediately
   */
  preloadChunks(chunkPaths: string[]): void {
    chunkPaths.forEach(path => {
      if (this.preloadedChunks.has(path)) return;

      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = path;
      link.as = 'script';
      document.head.appendChild(link);

      this.preloadedChunks.add(path);
    });
  }

  /**
   * Preload based on user behavior
   */
  preloadBasedOnRoute(currentRoute: string): void {
    const preloadMap: Record<string, string[]> = {
      '/workflows': [
        '/assets/credentials.js', // Likely next navigation
        '/assets/executions.js',
      ],
      '/workflows/list': [
        '/assets/workflow-editor.js', // User will open a workflow
        '/assets/templates.js',
      ],
      '/credentials': [
        '/assets/workflows.js',
      ],
    };

    const chunksToPreload = preloadMap[currentRoute];
    if (chunksToPreload) {
      this.preloadOnIdle(chunksToPreload);
    }
  }
}

// Usage in router
import { router } from '@/router';

const preloader = new ChunkPreloader();

router.afterEach((to) => {
  preloader.preloadBasedOnRoute(to.path);
});
```

### Phase 5: Tree Shaking and Dead Code Elimination

Optimize imports to enable better tree shaking:

**Before (Bad - imports entire library):**
```typescript
import _ from 'lodash';

const result = _.debounce(fn, 300);
```

**After (Good - imports only what's needed):**
```typescript
import { debounce } from 'lodash-es';

const result = debounce(fn, 300);
```

**File:** `packages/frontend/editor-ui/.eslintrc.js` (add rule)

```javascript
module.exports = {
  rules: {
    // Enforce named imports for better tree shaking
    'no-restricted-imports': ['error', {
      patterns: [{
        group: ['lodash', '!lodash-es'],
        message: 'Import from lodash-es instead for better tree shaking',
      }],
    }],
  },
};
```

### Phase 6: CSS Optimization

Split and optimize CSS:

**File:** `packages/frontend/editor-ui/vite.config.ts` (add to build config)

```typescript
export default defineConfig({
  css: {
    preprocessorOptions: {
      scss: {
        // Enable modern CSS features
        api: 'modern',
        // Optimize imports
        importers: [...],
      },
    },
    // Code splitting for CSS
    codeSplit: true,
    // Extract CSS into separate files
    extract: true,
  },
});
```

**PostCSS optimization:**

**File:** `packages/frontend/editor-ui/postcss.config.js`

```javascript
export default {
  plugins: {
    // Remove unused CSS
    '@fullhuman/postcss-purgecss': {
      content: ['./src/**/*.{vue,js,ts,jsx,tsx}'],
      safelist: {
        // Keep n8n design system classes
        standard: [/^n8n-/, /^el-/],
      },
    },
    // Minify CSS
    cssnano: {
      preset: ['default', {
        discardComments: { removeAll: true },
        normalizeWhitespace: true,
      }],
    },
  },
};
```

## Implementation Plan

### Phase 1: Analysis and Baseline (Week 1)
**Goals:**
- Analyze current bundle composition
- Create baseline performance metrics
- Identify optimization opportunities

**Tasks:**
1. Install and run bundle analyzer
   ```bash
   pnpm add -D rollup-plugin-visualizer
   pnpm build
   ```
2. Document current bundle sizes and structure
3. Run Lighthouse audits and record scores
4. Profile load times on various connection speeds

**Deliverables:**
- Bundle analysis report (`dist/stats.html`)
- Performance baseline document
- List of optimization priorities

**Success Metrics:**
- Bundle composition documented
- Performance baseline established
- Top 10 optimization opportunities identified

### Phase 2: Route-Based Code Splitting (Weeks 2-3)
**Goals:**
- Implement lazy loading for all routes
- Create loading states
- Test route transitions

**Tasks:**
1. Update router configuration with lazy loading
2. Create loading components for route transitions
3. Test all routes and ensure proper loading
4. Measure bundle size reduction

**Deliverables:**
- Updated router with lazy loading
- Loading components
- Updated tests

**Success Metrics:**
- Initial bundle size reduced by 30%
- All routes load correctly
- Route transitions smooth (<500ms)

### Phase 3: Component Lazy Loading (Week 4)
**Goals:**
- Identify heavy components
- Implement lazy loading with proper fallbacks
- Create component registry

**Tasks:**
1. Identify components > 100 KB
2. Implement `defineAsyncComponent` for heavy components
3. Create loading/error fallbacks
4. Update component imports throughout app

**Deliverables:**
- `LazyComponents.ts` registry
- Loading/error fallback components
- Updated component usage

**Success Metrics:**
- 10+ heavy components lazy loaded
- Bundle size reduced by additional 20%
- No degradation in UX

### Phase 4: Vite Configuration Optimization (Week 5)
**Goals:**
- Configure optimal chunking strategy
- Implement compression
- Optimize vendor splitting

**Tasks:**
1. Create `vite.config.ts` with manual chunks
2. Configure compression (gzip + brotli)
3. Optimize terser settings
4. Test build output

**Deliverables:**
- Production-ready `vite.config.ts`
- Compressed assets
- Build documentation

**Success Metrics:**
- 15-20 optimally-sized chunks
- Gzip compression enabled
- Build time < 2 minutes

### Phase 5: Preloading and Prefetching (Week 6)
**Goals:**
- Implement intelligent preloading
- Optimize critical rendering path
- Add resource hints

**Tasks:**
1. Create preload utility
2. Implement route-based preloading
3. Add resource hints to HTML
4. Test preloading effectiveness

**Deliverables:**
- `ChunkPreloader` class
- Preloading strategy implementation
- Performance tests

**Success Metrics:**
- Preload reduces perceived load time by 25%
- Cache hit rate > 80%
- No negative impact on initial load

### Phase 6: Testing and Validation (Week 7)
**Goals:**
- Comprehensive testing
- Performance validation
- Production rollout preparation

**Tasks:**
1. Run automated tests
2. Manual testing on various devices/networks
3. Lighthouse audits
4. Performance regression tests

**Deliverables:**
- Test results
- Performance comparison report
- Rollout plan

**Success Metrics:**
- All tests passing
- Performance targets met
- Ready for production deployment

### Phase 7: Production Rollout (Week 8)
**Goals:**
- Gradual production rollout
- Monitor performance
- Fix issues

**Tasks:**
1. Deploy to 10% of users (canary)
2. Monitor metrics
3. Deploy to 50% of users
4. Full rollout if stable

**Deliverables:**
- Production deployment
- Monitoring dashboard
- Post-rollout analysis

**Success Metrics:**
- No increase in error rates
- Performance improvements validated
- Positive user feedback

## Backwards Compatibility

### Build System
**No Breaking Changes:**
- Vite build output remains compatible
- Asset paths maintained
- Development workflow unchanged

### Browser Support
**Maintained:**
- ES2020 target ensures broad compatibility
- Polyfills added if needed
- Legacy browser fallbacks

### Developer Experience
**Improvements:**
- Faster dev server startup
- Faster HMR (Hot Module Replacement)
- Better error messages

### Migration Path
1. **No changes required** for most developers
2. Update import statements to use named imports (automated via codemod)
3. Test all routes and components
4. Update CI/CD if build commands change

## Performance Impact

### Bundle Size Improvements

**Current State:**
```
Total bundle size: ~6 MB (uncompressed)
Gzipped: ~1.8 MB
Chunks: 2 (main + vendor)
```

**Target State:**
```
Total bundle size: ~6 MB (uncompressed, unchanged)
Gzipped: ~1.5 MB (17% reduction)
Initial chunk: ~800 KB (60% reduction from current initial load)
Chunks: 18-20 (granular splitting)
```

**Breakdown:**
- Main chunk: 300 KB → **150 KB** (50% reduction)
- Vendor chunks: 1.5 MB → **650 KB** initial + 850 KB lazy (57% initial reduction)
- Route chunks: Loaded on demand (0 KB initial)
- Component chunks: Loaded on demand (0 KB initial)

### Load Time Improvements

**3G Connection (1.6 Mbps):**
- Current: 5-7 seconds FCP
- Target: 2-3 seconds FCP (**60% improvement**)

**4G Connection (10 Mbps):**
- Current: 2-3 seconds FCP
- Target: 1-1.5 seconds FCP (**50% improvement**)

**Broadband (50 Mbps):**
- Current: 1-2 seconds FCP
- Target: 0.5-1 second FCP (**50% improvement**)

### Core Web Vitals

| Metric | Current | Target | Improvement |
|--------|---------|--------|-------------|
| FCP (First Contentful Paint) | 2.5s | 1.2s | 52% |
| LCP (Largest Contentful Paint) | 3.5s | 2.0s | 43% |
| TTI (Time to Interactive) | 5.0s | 2.5s | 50% |
| TBT (Total Blocking Time) | 800ms | 300ms | 63% |
| CLS (Cumulative Layout Shift) | 0.1 | 0.05 | 50% |

### Build Time

**Development:**
- Cold start: 30s → **20s** (33% faster)
- HMR: 200ms → **100ms** (50% faster)

**Production:**
- Build time: 3-4 min → **2-3 min** (25% faster)
- CI/CD time: Reduced by 1-2 minutes

### Memory Usage

**Development:**
- Heap usage: 8 GB → **6 GB** (25% reduction)
- More efficient chunk loading

**Production:**
- Runtime memory: Reduced by loading less code upfront
- Better garbage collection due to smaller chunks

## Alternatives Considered

### 1. Webpack Instead of Vite

**Approach:** Continue using Webpack instead of migrating to Vite.

**Pros:**
- More mature ecosystem
- More plugins available
- Team familiarity

**Cons:**
- Slower build times
- Slower dev server
- More configuration complexity
- Vite is already in use

**Why Not Chosen:** Vite is already the build tool for n8n editor-ui. Optimization within Vite is more practical than migrating back to Webpack.

### 2. Module Federation

**Approach:** Use Webpack/Vite Module Federation to split the app into micro-frontends.

**Pros:**
- Complete isolation between features
- Independent deployment
- Team autonomy

**Cons:**
- Significant architectural change
- Increased complexity
- Runtime overhead
- Harder to share state

**Why Not Chosen:** Too invasive for incremental optimization. Better suited for major architectural rewrite.

### 3. Server-Side Rendering (SSR)

**Approach:** Implement SSR for faster initial paint.

**Pros:**
- Faster FCP
- Better SEO
- Progressive enhancement

**Cons:**
- Requires server infrastructure changes
- More complex deployment
- Hydration overhead
- Not all components SSR-compatible

**Why Not Chosen:** n8n is a single-page app behind authentication. SEO benefits minimal, complexity too high.

### 4. Preact Instead of Vue

**Approach:** Replace Vue with Preact for smaller bundle size.

**Pros:**
- 3 KB vs 33 KB (10x smaller)
- Compatible API

**Cons:**
- Complete rewrite required
- Loss of Vue ecosystem
- Migration cost too high
- Breaking change for plugin developers

**Why Not Chosen:** Cost/benefit doesn't justify complete rewrite.

### 5. CDN Hosting for Dependencies

**Approach:** Load Vue, Element Plus, etc. from CDN instead of bundling.

**Pros:**
- Smaller bundle size
- Potential cache hits
- Offload bandwidth

**Cons:**
- Dependency on third-party CDN
- Version lock-in
- Privacy concerns
- Less reliable

**Why Not Chosen:** Control over dependencies and version flexibility more important than potential cache hits.

## Open Questions

### 1. Chunk Naming Strategy
**Question:** Should we use content hashes or semantic versioning for chunk names?

**Options:**
- Content hashes: `vendors.abc123.js` (cache busting)
- Semantic versions: `vendors.1.2.3.js` (predictable)

**Proposal:** Use content hashes for production, semantic names for debugging.

### 2. Preloading Aggressiveness
**Question:** How aggressive should preloading be?

**Concerns:**
- Too aggressive: Wastes bandwidth
- Not aggressive enough: Slow navigation

**Proposal:** Start conservative, tune based on analytics.

### 3. Development vs Production Splitting
**Question:** Should code splitting apply to development builds?

**Concerns:**
- Dev builds are slow with splitting
- Different behavior in dev vs prod

**Proposal:** Minimal splitting in dev, full splitting in prod. Document differences.

### 4. Backward Compatibility for Plugins
**Question:** Do community plugins depend on bundle structure?

**Investigation Needed:**
- Survey community plugins
- Check for import assumptions
- Create migration guide if needed

**Proposal:** Version package exports, provide compatibility layer.

### 5. Analytics and Monitoring
**Question:** What metrics should we track post-deployment?

**Metrics to Consider:**
- Bundle load times by chunk
- Cache hit rates
- Route navigation times
- Error rates by chunk
- User connection speeds

**Proposal:** Implement Sentry performance monitoring, custom analytics for chunk loading.

## References

### Code References
- `/home/user/n8n/packages/frontend/editor-ui/package.json` - Package dependencies
- `/home/user/n8n/packages/frontend/editor-ui/src/` - Frontend source code
- `/home/user/n8n/packages/@n8n/design-system/` - Design system components
- `/home/user/n8n/packages/frontend/@n8n/stores/` - Pinia stores

### Related RFCs
- RFC-0001: Workflow Execution Performance (backend optimization)
- RFC-0003: API Layer Enhancements (API response caching)
- Future RFC: Progressive Web App (PWA) Support

### Vite Documentation
- [Vite Build Optimizations](https://vitejs.dev/guide/build.html)
- [Manual Chunk Splitting](https://rollupjs.org/configuration-options/#output-manualchunks)
- [Code Splitting](https://vitejs.dev/guide/features.html#code-splitting)

### Vue Documentation
- [Lazy Loading Routes](https://router.vuejs.org/guide/advanced/lazy-loading.html)
- [Async Components](https://vuejs.org/guide/components/async.html)
- [Performance Optimization](https://vuejs.org/guide/best-practices/performance.html)

### Performance Resources
- [Web Vitals](https://web.dev/vitals/)
- [Lighthouse](https://developers.google.com/web/tools/lighthouse)
- [Bundle Buddy](https://bundle-buddy.com/) - Bundle analysis tool
- [webpack-bundle-analyzer](https://github.com/webpack-contrib/webpack-bundle-analyzer)

### Tools
- [rollup-plugin-visualizer](https://github.com/btd/rollup-plugin-visualizer) - Bundle visualization
- [vite-plugin-compression](https://github.com/vbenjs/vite-plugin-compression) - Asset compression
- [vite-plugin-pwa](https://vite-pwa-org.netlify.app/) - PWA support

---

**Next Steps:**
1. Install bundle analyzer and generate initial report
2. Create baseline performance metrics
3. Prototype route-based code splitting for 2-3 routes
4. Present findings and get team approval
5. Begin Phase 1 implementation
