import { Config, Env, Nested } from '../decorators';

@Config
class RateLimitGlobalConfig {
	/** Time window in milliseconds for global rate limiting */
	@Env('N8N_API_RATE_LIMIT_GLOBAL_WINDOW_MS')
	windowMs: number = 15 * 60 * 1000; // 15 minutes

	/** Maximum requests per window for global rate limiting */
	@Env('N8N_API_RATE_LIMIT_GLOBAL_MAX')
	max: number = 1000;
}

@Config
class RateLimitAuthConfig {
	/** Time window in milliseconds for auth rate limiting */
	@Env('N8N_API_RATE_LIMIT_AUTH_WINDOW_MS')
	windowMs: number = 15 * 60 * 1000; // 15 minutes

	/** Maximum failed login attempts per window */
	@Env('N8N_API_RATE_LIMIT_AUTH_MAX')
	max: number = 5;
}

@Config
class RateLimitWebhookConfig {
	/** Time window in milliseconds for webhook rate limiting */
	@Env('N8N_API_RATE_LIMIT_WEBHOOK_WINDOW_MS')
	windowMs: number = 60 * 1000; // 1 minute

	/** Maximum webhook requests per window */
	@Env('N8N_API_RATE_LIMIT_WEBHOOK_MAX')
	max: number = 60;
}

@Config
class RateLimitExecutionConfig {
	/** Time window in milliseconds for execution rate limiting */
	@Env('N8N_API_RATE_LIMIT_EXECUTION_WINDOW_MS')
	windowMs: number = 60 * 1000; // 1 minute

	/** Maximum executions per window */
	@Env('N8N_API_RATE_LIMIT_EXECUTION_MAX')
	max: number = 30;
}

@Config
class RateLimitConfig {
	/** Enable rate limiting */
	@Env('N8N_API_RATE_LIMIT_ENABLED')
	enabled: boolean = true;

	@Nested
	global: RateLimitGlobalConfig;

	@Nested
	auth: RateLimitAuthConfig;

	@Nested
	webhook: RateLimitWebhookConfig;

	@Nested
	execution: RateLimitExecutionConfig;
}

@Config
class CacheTtlConfig {
	/** Default TTL for workflow cache in seconds */
	@Env('N8N_API_CACHE_TTL_WORKFLOWS')
	workflows: number = 300; // 5 minutes

	/** Default TTL for credentials cache in seconds */
	@Env('N8N_API_CACHE_TTL_CREDENTIALS')
	credentials: number = 600; // 10 minutes

	/** Default TTL for executions cache in seconds */
	@Env('N8N_API_CACHE_TTL_EXECUTIONS')
	executions: number = 60; // 1 minute

	/** Default TTL for users cache in seconds */
	@Env('N8N_API_CACHE_TTL_USERS')
	users: number = 300; // 5 minutes
}

@Config
class HttpCacheConfig {
	/** Enable HTTP response caching */
	@Env('N8N_API_HTTP_CACHE_ENABLED')
	enabled: boolean = true;

	@Nested
	ttl: CacheTtlConfig;
}

@Config
class RequestDeduplicationConfig {
	/** Enable request deduplication */
	@Env('N8N_API_REQUEST_DEDUP_ENABLED')
	enabled: boolean = true;

	/** Time window in milliseconds to deduplicate requests */
	@Env('N8N_API_REQUEST_DEDUP_TTL')
	ttl: number = 5000; // 5 seconds
}

@Config
export class ApiConfig {
	@Nested
	rateLimit: RateLimitConfig;

	@Nested
	httpCache: HttpCacheConfig;

	@Nested
	requestDeduplication: RequestDeduplicationConfig;
}
