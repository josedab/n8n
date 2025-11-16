import { Logger } from '@n8n/backend-common';
import { ApiConfig } from '@n8n/config';
import { Service } from '@n8n/di';
import { createHash } from 'crypto';
import type { RequestHandler } from 'express';
import type { Redis as SingleNodeClient, Cluster as MultiNodeClient } from 'ioredis';

import { RedisClientService } from '@/services/redis-client.service';

interface CacheOptions {
	/** Time to live in seconds */
	ttl: number;
	/** Custom cache key generator */
	keyGenerator?: (req: Express.Request) => string;
	/** Determine if the response should be cached */
	shouldCache?: (req: Express.Request, res: Express.Response) => boolean;
	/** Headers to vary cache by */
	varyBy?: string[];
}

interface CachedResponse {
	data: unknown;
	timestamp: number;
}

/**
 * Service for HTTP response caching with ETag support.
 * Implements intelligent caching for GET requests with conditional request support.
 */
@Service()
export class CacheService {
	private client: SingleNodeClient | MultiNodeClient | null = null;

	// In-memory cache fallback
	private memoryCache = new Map<string, CachedResponse>();

	constructor(
		private readonly logger: Logger,
		private readonly apiConfig: ApiConfig,
		private readonly redisClientService: RedisClientService,
	) {
		this.logger = this.logger.scoped(['api', 'cache']);

		// Initialize Redis client if available
		if (this.redisClientService.isConnected()) {
			try {
				this.client = this.redisClientService.createClient({
					type: 'http-cache',
				});
				this.logger.info('HTTP caching using Redis store');
			} catch (error) {
				this.logger.warn('Failed to initialize Redis client for caching, using memory store', {
					error,
				});
			}
		} else {
			this.logger.info('HTTP caching using memory store');
		}
	}

	/**
	 * HTTP cache middleware with ETag support
	 */
	httpCache(options: CacheOptions): RequestHandler {
		return async (req, res, next) => {
			// Only cache GET requests
			if (req.method !== 'GET') {
				return next();
			}

			// Check if caching is enabled
			if (!this.apiConfig.httpCache.enabled) {
				return next();
			}

			// Check if caching should be applied
			if (options.shouldCache && !options.shouldCache(req, res)) {
				return next();
			}

			const cacheKey = this.generateCacheKey(req, options);
			const clientETag = req.headers['if-none-match'];

			// Try to get from cache
			const cached = await this.getFromCache(cacheKey);

			if (cached) {
				const etag = this.generateETag(cached.data);

				// Check if client has current version
				if (clientETag === etag) {
					// Client has the latest version, return 304 Not Modified
					return res.status(304).end();
				}

				// Send cached response
				return res
					.set('ETag', etag)
					.set('Cache-Control', `private, max-age=${options.ttl}`)
					.set('X-Cache', 'HIT')
					.json(cached.data);
			}

			// Cache miss - intercept response
			const originalJson = res.json.bind(res);
			const originalSend = res.send.bind(res);

			// Override json method to cache the response
			res.json = (data: unknown) => {
				// Only cache successful responses
				if (res.statusCode >= 200 && res.statusCode < 300) {
					// Store in cache asynchronously (don't block response)
					void this.setInCache(cacheKey, data, options.ttl);

					const etag = this.generateETag(data);

					// Send response with cache headers
					res.set('ETag', etag)
						.set('Cache-Control', `private, max-age=${options.ttl}`)
						.set('X-Cache', 'MISS');
				}

				return originalJson(data);
			};

			// Also override send for non-JSON responses
			res.send = (data: unknown) => {
				// Only cache successful responses
				if (res.statusCode >= 200 && res.statusCode < 300) {
					const etag = this.generateETag(data);
					res.set('ETag', etag)
						.set('Cache-Control', `private, max-age=${options.ttl}`)
						.set('X-Cache', 'MISS');
				}

				return originalSend(data);
			};

			next();
		};
	}

	/**
	 * Generate cache key from request
	 */
	private generateCacheKey(req: Express.Request, options: CacheOptions): string {
		if (options.keyGenerator) {
			return `cache:${options.keyGenerator(req)}`;
		}

		const parts = [
			req.method,
			req.path,
			(req.user as { id?: string })?.id || 'anonymous',
		];

		// Include query params
		if (Object.keys(req.query).length > 0) {
			parts.push(JSON.stringify(req.query));
		}

		// Include vary headers
		if (options.varyBy) {
			options.varyBy.forEach((header) => {
				parts.push(req.get(header) || '');
			});
		}

		return `cache:${parts.join(':')}`;
	}

	/**
	 * Generate ETag from data
	 */
	private generateETag(data: unknown): string {
		const hash = createHash('md5').update(JSON.stringify(data)).digest('hex');
		return `"${hash}"`;
	}

	/**
	 * Get from cache (Redis or memory)
	 */
	private async getFromCache(key: string): Promise<CachedResponse | null> {
		if (this.client) {
			try {
				const cached = await this.client.get(key);
				return cached ? (JSON.parse(cached) as CachedResponse) : null;
			} catch (error) {
				this.logger.error('Failed to get from Redis cache', { key, error });
				return null;
			}
		}

		// Fallback to memory cache
		const cached = this.memoryCache.get(key);
		if (cached) {
			// Check if expired
			const now = Date.now();
			const age = (now - cached.timestamp) / 1000; // in seconds

			// Use a default TTL of 5 minutes for memory cache
			if (age > 300) {
				this.memoryCache.delete(key);
				return null;
			}

			return cached;
		}

		return null;
	}

	/**
	 * Set in cache
	 */
	private async setInCache(key: string, data: unknown, ttl: number): Promise<void> {
		const cachedResponse: CachedResponse = {
			data,
			timestamp: Date.now(),
		};

		if (this.client) {
			try {
				await this.client.setex(key, ttl, JSON.stringify(cachedResponse));
			} catch (error) {
				this.logger.error('Failed to set in Redis cache', { key, error });
			}
		} else {
			// Fallback to memory cache
			this.memoryCache.set(key, cachedResponse);

			// Clean up old entries if memory cache gets too large
			if (this.memoryCache.size > 1000) {
				// Remove oldest 100 entries
				const keysToDelete = Array.from(this.memoryCache.keys()).slice(0, 100);
				keysToDelete.forEach((k) => this.memoryCache.delete(k));
			}
		}
	}

	/**
	 * Invalidate cache by pattern
	 */
	async invalidate(pattern: string): Promise<void> {
		if (this.client) {
			try {
				const keys = await this.client.keys(pattern);
				if (keys.length > 0) {
					await this.client.del(...keys);
				}
				this.logger.debug(`Invalidated ${keys.length} cache entries`, { pattern });
			} catch (error) {
				this.logger.error('Failed to invalidate cache', { pattern, error });
			}
		} else {
			// Invalidate memory cache
			const regex = new RegExp(pattern.replace(/\*/g, '.*'));
			for (const key of this.memoryCache.keys()) {
				if (regex.test(key)) {
					this.memoryCache.delete(key);
				}
			}
		}
	}

	/**
	 * Invalidate all cache for a user
	 */
	async invalidateUserCache(userId: string): Promise<void> {
		await this.invalidate(`cache:*:${userId}:*`);
	}

	/**
	 * Invalidate workflow cache
	 */
	async invalidateWorkflowCache(workflowId: string): Promise<void> {
		await this.invalidate(`cache:*workflows*${workflowId}*`);
	}

	/**
	 * Invalidate credentials cache
	 */
	async invalidateCredentialsCache(): Promise<void> {
		await this.invalidate('cache:*credentials*');
	}

	/**
	 * Invalidate executions cache
	 */
	async invalidateExecutionsCache(): Promise<void> {
		await this.invalidate('cache:*executions*');
	}

	/**
	 * Clear all cache
	 */
	async clearAll(): Promise<void> {
		if (this.client) {
			try {
				await this.invalidate('cache:*');
			} catch (error) {
				this.logger.error('Failed to clear all cache', { error });
			}
		} else {
			this.memoryCache.clear();
		}
	}
}
