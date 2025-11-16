/**
 * ChunkPreloader - Intelligent chunk preloading utility
 *
 * This utility provides smart preloading of code chunks to improve
 * perceived performance by loading likely-needed chunks during idle time.
 *
 * Based on RFC-0002: Frontend Code Splitting and Bundle Size Optimization
 */

/**
 * Preload strategy for chunks
 */
type PreloadStrategy = 'idle' | 'immediate' | 'on-interaction';

/**
 * Chunk preloading configuration
 */
interface PreloadConfig {
	strategy?: PreloadStrategy;
	priority?: 'high' | 'low';
	timeout?: number;
}

/**
 * Route-based preload mapping
 */
interface RoutePreloadMap {
	[routePath: string]: string[];
}

/**
 * ChunkPreloader class for managing chunk preloading
 */
export class ChunkPreloader {
	private preloadedChunks = new Set<string>();
	private preloadLinks = new Map<string, HTMLLinkElement>();

	/**
	 * Preload chunks based on strategy
	 */
	preloadChunks(chunkPaths: string[], config: PreloadConfig = {}): void {
		const { strategy = 'idle', priority = 'low' } = config;

		switch (strategy) {
			case 'immediate':
				this.preloadChunksImmediate(chunkPaths, priority);
				break;
			case 'on-interaction':
				this.preloadOnInteraction(chunkPaths, priority);
				break;
			case 'idle':
			default:
				this.preloadOnIdle(chunkPaths, config.timeout);
				break;
		}
	}

	/**
	 * Preload chunks when browser is idle
	 */
	preloadOnIdle(chunkPaths: string[], timeout = 2000): void {
		if ('requestIdleCallback' in window) {
			requestIdleCallback(
				() => {
					this.preloadChunksImmediate(chunkPaths, 'low');
				},
				{ timeout },
			);
		} else {
			// Fallback for browsers without requestIdleCallback
			setTimeout(() => this.preloadChunksImmediate(chunkPaths, 'low'), 1000);
		}
	}

	/**
	 * Preload chunks immediately
	 */
	preloadChunksImmediate(chunkPaths: string[], priority: 'high' | 'low' = 'low'): void {
		chunkPaths.forEach((path) => {
			if (this.preloadedChunks.has(path)) return;

			const link = document.createElement('link');
			link.rel = priority === 'high' ? 'preload' : 'prefetch';
			link.href = path;
			link.as = 'script';

			// Add crossorigin for CORS
			if (path.startsWith('http')) {
				link.crossOrigin = 'anonymous';
			}

			document.head.appendChild(link);

			this.preloadedChunks.add(path);
			this.preloadLinks.set(path, link);
		});
	}

	/**
	 * Preload chunks on user interaction (hover, focus)
	 */
	preloadOnInteraction(chunkPaths: string[], priority: 'high' | 'low' = 'low'): void {
		const preloadHandler = () => {
			this.preloadChunksImmediate(chunkPaths, priority);
		};

		// Preload on first interaction
		const events = ['mouseenter', 'touchstart', 'focus'];
		events.forEach((event) => {
			document.addEventListener(
				event,
				() => {
					preloadHandler();
					// Remove listeners after first interaction
					events.forEach((e) => document.removeEventListener(e, preloadHandler));
				},
				{ once: true, passive: true },
			);
		});
	}

	/**
	 * Preload based on current route
	 */
	preloadBasedOnRoute(currentRoute: string, preloadMap: RoutePreloadMap): void {
		const chunksToPreload = this.getChunksForRoute(currentRoute, preloadMap);

		if (chunksToPreload.length > 0) {
			this.preloadOnIdle(chunksToPreload);
		}
	}

	/**
	 * Get chunks to preload for a given route
	 */
	private getChunksForRoute(route: string, preloadMap: RoutePreloadMap): string[] {
		// Direct match
		if (preloadMap[route]) {
			return preloadMap[route];
		}

		// Pattern matching for dynamic routes
		for (const [pattern, chunks] of Object.entries(preloadMap)) {
			if (this.matchesRoutePattern(route, pattern)) {
				return chunks;
			}
		}

		return [];
	}

	/**
	 * Check if route matches pattern (simple wildcard matching)
	 */
	private matchesRoutePattern(route: string, pattern: string): boolean {
		const regexPattern = pattern.replace(/:\w+/g, '[^/]+').replace(/\*/g, '.*');
		const regex = new RegExp(`^${regexPattern}$`);
		return regex.test(route);
	}

	/**
	 * Remove preload link (cleanup)
	 */
	removePreload(chunkPath: string): void {
		const link = this.preloadLinks.get(chunkPath);
		if (link && link.parentNode) {
			link.parentNode.removeChild(link);
			this.preloadLinks.delete(chunkPath);
		}
	}

	/**
	 * Clear all preload links
	 */
	clearAll(): void {
		this.preloadLinks.forEach((link) => {
			if (link.parentNode) {
				link.parentNode.removeChild(link);
			}
		});
		this.preloadLinks.clear();
		this.preloadedChunks.clear();
	}

	/**
	 * Check if chunk is already preloaded
	 */
	isPreloaded(chunkPath: string): boolean {
		return this.preloadedChunks.has(chunkPath);
	}
}

/**
 * Default preload map for n8n routes
 * Maps current route to chunks that should be preloaded
 */
export const defaultPreloadMap: RoutePreloadMap = {
	// From home/workflows, likely to navigate to:
	'/home/workflows': [
		'/assets/credentials.js', // Credentials view
		'/assets/executions.js', // Executions view
		'/assets/workflow-editor.js', // Opening a workflow
	],

	// From workflow editor, likely to need:
	'/workflow/:name': [
		'/assets/executions.js', // View executions
		'/assets/credentials.js', // Configure credentials
		'/assets/code-editor.js', // Code nodes
	],

	// From executions, likely to go to:
	'/workflow/:name/executions': [
		'/assets/workflow-editor.js', // Back to editor
	],

	// From credentials, likely to go to:
	'/credentials': [
		'/assets/workflow-editor.js', // Use credential in workflow
	],

	// From templates, likely to:
	'/templates': [
		'/assets/workflow-editor.js', // Setup template
	],

	// From settings, might navigate to various settings pages
	'/settings': [
		'/assets/settings.js', // Settings views
	],
};

/**
 * Singleton instance of ChunkPreloader
 */
export const chunkPreloader = new ChunkPreloader();

/**
 * Example usage with Vue Router:
 *
 * import { chunkPreloader, defaultPreloadMap } from '@/app/utils/ChunkPreloader';
 * import router from '@/router';
 *
 * router.afterEach((to) => {
 *   chunkPreloader.preloadBasedOnRoute(to.path, defaultPreloadMap);
 * });
 */
