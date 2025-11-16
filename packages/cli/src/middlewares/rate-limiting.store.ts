import type { Logger } from '@n8n/backend-common';
import type { Store } from 'express-rate-limit';
import type { Redis as SingleNodeClient, Cluster as MultiNodeClient } from 'ioredis';

/**
 * Redis store for express-rate-limit
 * Implements the Store interface required by express-rate-limit
 */
export class RedisStore implements Store {
	constructor(
		private readonly client: SingleNodeClient | MultiNodeClient,
		private readonly logger: Logger,
	) {}

	/**
	 * Increment the counter for the given key
	 */
	async increment(key: string): Promise<{ totalHits: number; resetTime: Date | undefined }> {
		try {
			const pipeline = this.client.pipeline();

			// Increment the counter
			pipeline.incr(key);

			// Get TTL for the key
			pipeline.ttl(key);

			// Set expiry if this is the first request (TTL will be -1)
			// We'll set it to 15 minutes (900 seconds) by default
			pipeline.expire(key, 900);

			const results = (await pipeline.exec()) ?? [];

			// Parse results
			const totalHits = (results[0]?.[1] as number) ?? 1;
			const ttl = (results[1]?.[1] as number) ?? -1;

			// Calculate reset time based on TTL
			const resetTime = ttl > 0 ? new Date(Date.now() + ttl * 1000) : undefined;

			return {
				totalHits,
				resetTime,
			};
		} catch (error) {
			this.logger.error('Failed to increment rate limit counter in Redis', { key, error });

			// Return a default response to allow the request to proceed
			return {
				totalHits: 1,
				resetTime: undefined,
			};
		}
	}

	/**
	 * Decrement the counter for the given key
	 */
	async decrement(key: string): Promise<void> {
		try {
			await this.client.decr(key);
		} catch (error) {
			this.logger.error('Failed to decrement rate limit counter in Redis', { key, error });
		}
	}

	/**
	 * Reset the counter for the given key
	 */
	async resetKey(key: string): Promise<void> {
		try {
			await this.client.del(key);
		} catch (error) {
			this.logger.error('Failed to reset rate limit counter in Redis', { key, error });
		}
	}

	/**
	 * Initialize the store (no-op for Redis)
	 */
	async init(): Promise<void> {
		// No initialization needed for Redis
	}

	/**
	 * Get the current value of the counter for the given key
	 */
	async get(key: string): Promise<{ totalHits: number; resetTime: Date | undefined } | undefined> {
		try {
			const pipeline = this.client.pipeline();

			// Get the current value
			pipeline.get(key);

			// Get TTL for the key
			pipeline.ttl(key);

			const results = (await pipeline.exec()) ?? [];

			const value = results[0]?.[1] as string | null;
			const ttl = (results[1]?.[1] as number) ?? -1;

			if (!value) {
				return undefined;
			}

			const totalHits = parseInt(value, 10);
			const resetTime = ttl > 0 ? new Date(Date.now() + ttl * 1000) : undefined;

			return {
				totalHits,
				resetTime,
			};
		} catch (error) {
			this.logger.error('Failed to get rate limit counter from Redis', { key, error });
			return undefined;
		}
	}
}
