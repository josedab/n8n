import { Logger } from '@n8n/backend-common';
import { ApiConfig } from '@n8n/config';
import { Service } from '@n8n/di';
import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Options as RateLimitOptions } from 'express-rate-limit';

import { RedisClientService } from '@/services/redis-client.service';

import { RedisStore } from './rate-limiting.store';

interface RateLimitConfig {
	windowMs: number;
	max: number;
	message?: string;
	skipSuccessfulRequests?: boolean;
}

/**
 * Service for creating rate limiting middleware for different API endpoints.
 * Supports both memory-based and Redis-based rate limiting.
 */
@Service()
export class RateLimitingService {
	private redisStore: RedisStore | null = null;

	constructor(
		private readonly logger: Logger,
		private readonly apiConfig: ApiConfig,
		private readonly redisClientService: RedisClientService,
	) {
		this.logger = this.logger.scoped(['api', 'rate-limiting']);

		// Initialize Redis store if Redis is available
		if (this.redisClientService.isConnected()) {
			try {
				const client = this.redisClientService.createClient({
					type: 'rate-limiter',
				});
				this.redisStore = new RedisStore(client, this.logger);
				this.logger.info('Rate limiting using Redis store');
			} catch (error) {
				this.logger.warn('Failed to initialize Redis store for rate limiting, using memory store', {
					error,
				});
			}
		} else {
			this.logger.info('Rate limiting using memory store');
		}
	}

	/**
	 * Create a rate limiter middleware with the given configuration
	 */
	private createLimiter(
		prefix: string,
		config: RateLimitConfig,
		keyGenerator?: (req: Express.Request) => string,
	): RequestHandler {
		if (!this.apiConfig.rateLimit.enabled) {
			// If rate limiting is disabled, return a pass-through middleware
			return (_req, _res, next) => next();
		}

		const options: Partial<RateLimitOptions> = {
			windowMs: config.windowMs,
			max: config.max,
			message: config.message || 'Too many requests, please try again later',
			standardHeaders: true,
			legacyHeaders: false,
			skipSuccessfulRequests: config.skipSuccessfulRequests,
			keyGenerator: keyGenerator as (req: unknown) => string,
		};

		if (this.redisStore) {
			options.store = this.redisStore;
			// Add prefix to the key generator to namespace different limiters
			const originalKeyGenerator = keyGenerator;
			options.keyGenerator = ((req: unknown) => {
				const key = originalKeyGenerator?.(req as Express.Request) ?? 'default';
				return `${prefix}:${key}`;
			}) as (req: unknown) => string;
		}

		return rateLimit(options);
	}

	/**
	 * Global API rate limiter
	 * Limits requests per user ID or IP address across all API endpoints
	 */
	createGlobalLimiter(): RequestHandler {
		return this.createLimiter(
			'global',
			{
				windowMs: this.apiConfig.rateLimit.global.windowMs,
				max: this.apiConfig.rateLimit.global.max,
				message: 'Too many requests, please try again later',
			},
			(req) => {
				// Rate limit by user ID or IP
				return (req.user as { id?: string })?.id || req.ip || 'anonymous';
			},
		);
	}

	/**
	 * Authentication endpoint rate limiter (stricter)
	 * Only counts failed login attempts
	 */
	createAuthLimiter(): RequestHandler {
		return this.createLimiter(
			'auth',
			{
				windowMs: this.apiConfig.rateLimit.auth.windowMs,
				max: this.apiConfig.rateLimit.auth.max,
				message: 'Too many login attempts, please try again later',
				skipSuccessfulRequests: true, // Only count failed logins
			},
			(req) => {
				// Rate limit by IP for auth
				return req.ip || 'anonymous';
			},
		);
	}

	/**
	 * Webhook rate limiter (per workflow)
	 * Limits webhook calls per workflow path
	 */
	createWebhookLimiter(): RequestHandler {
		return this.createLimiter(
			'webhook',
			{
				windowMs: this.apiConfig.rateLimit.webhook.windowMs,
				max: this.apiConfig.rateLimit.webhook.max,
				message: 'Webhook rate limit exceeded',
			},
			(req) => {
				// Rate limit by workflow path
				return (req.params as { path?: string }).path || req.path;
			},
		);
	}

	/**
	 * Execution rate limiter (prevent execution spam)
	 * Limits workflow executions per user
	 */
	createExecutionLimiter(): RequestHandler {
		return this.createLimiter(
			'execution',
			{
				windowMs: this.apiConfig.rateLimit.execution.windowMs,
				max: this.apiConfig.rateLimit.execution.max,
				message: 'Execution rate limit exceeded',
			},
			(req) => {
				return (req.user as { id?: string })?.id || req.ip || 'anonymous';
			},
		);
	}
}
