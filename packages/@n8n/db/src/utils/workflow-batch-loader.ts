import { In } from '@n8n/typeorm';
import type { WorkflowEntity } from '../entities';
import type { WorkflowRepository } from '../repositories/workflow.repository';

/**
 * RFC-0004: Simple batch loader for workflows to eliminate N+1 queries
 *
 * Usage:
 * ```ts
 * const batchLoader = new WorkflowBatchLoader(workflowRepository);
 * const workflows = await batchLoader.loadMany(['id1', 'id2', 'id3']);
 * ```
 *
 * This utility batches workflow loading to eliminate N+1 query problems
 * when loading executions with their associated workflows.
 */
export class WorkflowBatchLoader {
	private cache = new Map<string, WorkflowEntity>();

	constructor(private workflowRepository: WorkflowRepository) {}

	/**
	 * Load a single workflow by ID
	 */
	async load(workflowId: string): Promise<WorkflowEntity | null> {
		if (this.cache.has(workflowId)) {
			return this.cache.get(workflowId) ?? null;
		}

		const workflow = await this.workflowRepository.findOne({ where: { id: workflowId } });
		if (workflow) {
			this.cache.set(workflowId, workflow);
		}

		return workflow ?? null;
	}

	/**
	 * Load multiple workflows by IDs in a single query
	 */
	async loadMany(workflowIds: string[]): Promise<Map<string, WorkflowEntity>> {
		// Filter out already cached IDs
		const uncachedIds = workflowIds.filter((id) => !this.cache.has(id));

		// Fetch uncached workflows in a single query
		if (uncachedIds.length > 0) {
			const workflows = await this.workflowRepository.find({
				where: { id: In(uncachedIds) },
			});

			// Cache the results
			for (const workflow of workflows) {
				this.cache.set(workflow.id, workflow);
			}
		}

		// Build result map
		const result = new Map<string, WorkflowEntity>();
		for (const id of workflowIds) {
			const workflow = this.cache.get(id);
			if (workflow) {
				result.set(id, workflow);
			}
		}

		return result;
	}

	/**
	 * Clear the cache
	 */
	clear(): void {
		this.cache.clear();
	}
}
