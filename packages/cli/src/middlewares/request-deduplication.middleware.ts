import { Logger } from '@n8n/backend-common';
import { ApiConfig } from '@n8n/config';
import { Service } from '@n8n/di';
import type { RequestHandler } from 'express';

interface PendingRequest {
	promise: Promise<unknown>;
	timestamp: number;
}

/**
 * Service for deduplicating identical concurrent requests.
 * Prevents multiple identical GET requests from hitting the database simultaneously.
 */
@Service()
export class RequestDeduplicationService {
	private pendingRequests = new Map<string, PendingRequest>();

	constructor(
		private readonly logger: Logger,
		private readonly apiConfig: ApiConfig,
	) {
		this.logger = this.logger.scoped(['api', 'request-dedup']);

		// Periodically clean up old pending requests
		setInterval(() => {
			this.cleanup();
		}, 10000); // Clean up every 10 seconds
	}

	/**
	 * Deduplicate identical concurrent requests
	 */
	deduplicate(): RequestHandler {
		return async (req, res, next) => {
			// Check if deduplication is enabled
			if (!this.apiConfig.requestDeduplication.enabled) {
				return next();
			}

			// Only deduplicate GET requests
			if (req.method !== 'GET') {
				return next();
			}

			const key = this.getRequestKey(req);
			const pending = this.pendingRequests.get(key);
			const ttl = this.apiConfig.requestDeduplication.ttl;

			// If identical request is already in flight, wait for it
			if (pending && Date.now() - pending.timestamp < ttl) {
				this.logger.debug('Deduplicating request', { key });

				try {
					const result = await pending.promise;
					return res.json(result);
				} catch (error) {
					return next(error);
				}
			}

			// Create promise for this request
			let resolveRequest: (value: unknown) => void;
			let rejectRequest: (error: Error) => void;

			const requestPromise = new Promise((resolve, reject) => {
				resolveRequest = resolve;
				rejectRequest = reject;
			});

			// Store pending request
			this.pendingRequests.set(key, {
				promise: requestPromise,
				timestamp: Date.now(),
			});

			// Intercept the response
			const originalJson = res.json.bind(res);
			const originalSend = res.send.bind(res);

			res.json = (data: unknown) => {
				resolveRequest(data);
				this.pendingRequests.delete(key);
				return originalJson(data);
			};

			res.send = (data: unknown) => {
				resolveRequest(data);
				this.pendingRequests.delete(key);
				return originalSend(data);
			};

			// Handle errors
			const originalOnFinished = res.on.bind(res, 'finish');
			res.on('error', (error: Error) => {
				rejectRequest(error);
				this.pendingRequests.delete(key);
			});

			// Handle response completion without json/send (e.g., res.end())
			res.on('finish', () => {
				this.pendingRequests.delete(key);
				originalOnFinished();
			});

			next();
		};
	}

	/**
	 * Generate request key for deduplication
	 */
	private getRequestKey(req: Express.Request): string {
		const parts = [
			req.method,
			req.path,
			JSON.stringify(req.query),
			(req.user as { id?: string })?.id || 'anonymous',
		];

		return parts.join(':');
	}

	/**
	 * Clean up old pending requests
	 */
	private cleanup(): void {
		const now = Date.now();
		const ttl = this.apiConfig.requestDeduplication.ttl;

		for (const [key, pending] of this.pendingRequests.entries()) {
			if (now - pending.timestamp > ttl) {
				this.pendingRequests.delete(key);
			}
		}
	}

	/**
	 * Get statistics about pending requests
	 */
	getStats() {
		return {
			pendingRequests: this.pendingRequests.size,
		};
	}
}
