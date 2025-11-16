import { Logger } from '@n8n/backend-common';
import { Service } from '@n8n/di';

import { CacheService } from '@/middlewares/cache.middleware';

/**
 * Service for invalidating HTTP cache when data changes.
 * This service should be called from controllers/services when data is modified.
 */
@Service()
export class CacheInvalidationService {
	constructor(
		private readonly logger: Logger,
		private readonly cacheService: CacheService,
	) {
		this.logger = this.logger.scoped(['api', 'cache-invalidation']);
	}

	/**
	 * Invalidate cache when a workflow is updated
	 */
	async onWorkflowUpdate(workflowId: string): Promise<void> {
		this.logger.debug('Invalidating workflow cache', { workflowId });
		await this.cacheService.invalidateWorkflowCache(workflowId);
	}

	/**
	 * Invalidate cache when a workflow is created
	 */
	async onWorkflowCreate(): Promise<void> {
		this.logger.debug('Invalidating workflows list cache');
		await this.cacheService.invalidate('cache:*workflows*');
	}

	/**
	 * Invalidate cache when a workflow is deleted
	 */
	async onWorkflowDelete(workflowId: string): Promise<void> {
		this.logger.debug('Invalidating workflow cache', { workflowId });
		await this.cacheService.invalidateWorkflowCache(workflowId);
		await this.cacheService.invalidate('cache:*workflows*');
	}

	/**
	 * Invalidate cache when credentials are updated
	 */
	async onCredentialsUpdate(): Promise<void> {
		this.logger.debug('Invalidating credentials cache');
		await this.cacheService.invalidateCredentialsCache();
	}

	/**
	 * Invalidate cache when a new execution is created or updated
	 */
	async onExecutionUpdate(): Promise<void> {
		this.logger.debug('Invalidating executions cache');
		await this.cacheService.invalidateExecutionsCache();
	}

	/**
	 * Invalidate cache for a specific user (e.g., when user settings change)
	 */
	async onUserUpdate(userId: string): Promise<void> {
		this.logger.debug('Invalidating user cache', { userId });
		await this.cacheService.invalidateUserCache(userId);
	}

	/**
	 * Invalidate all cache (use sparingly)
	 */
	async invalidateAll(): Promise<void> {
		this.logger.debug('Invalidating all cache');
		await this.cacheService.clearAll();
	}
}
