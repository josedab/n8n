# API Layer Enhancement Middlewares

This directory contains middleware for API layer enhancements including rate limiting, HTTP caching, and request deduplication.

## Overview

The API layer enhancements provide:

1. **Rate Limiting** - Protect against API abuse and DDoS attacks
2. **HTTP Caching with ETag Support** - Reduce database load and improve response times
3. **Request Deduplication** - Prevent duplicate concurrent requests
4. **Cache Invalidation** - Smart cache invalidation when data changes

## Configuration

All middleware is configured through environment variables in `@n8n/config`. See `packages/@n8n/config/src/configs/api.config.ts` for all available options.

### Rate Limiting Configuration

```bash
# Enable/disable rate limiting
N8N_API_RATE_LIMIT_ENABLED=true

# Global rate limiting (applies to all API endpoints)
N8N_API_RATE_LIMIT_GLOBAL_WINDOW_MS=900000  # 15 minutes
N8N_API_RATE_LIMIT_GLOBAL_MAX=1000          # 1000 requests per window

# Authentication rate limiting (stricter)
N8N_API_RATE_LIMIT_AUTH_WINDOW_MS=900000    # 15 minutes
N8N_API_RATE_LIMIT_AUTH_MAX=5               # 5 failed attempts per window

# Webhook rate limiting
N8N_API_RATE_LIMIT_WEBHOOK_WINDOW_MS=60000  # 1 minute
N8N_API_RATE_LIMIT_WEBHOOK_MAX=60           # 60 requests per minute

# Execution rate limiting
N8N_API_RATE_LIMIT_EXECUTION_WINDOW_MS=60000 # 1 minute
N8N_API_RATE_LIMIT_EXECUTION_MAX=30          # 30 executions per minute
```

### HTTP Caching Configuration

```bash
# Enable/disable HTTP caching
N8N_API_HTTP_CACHE_ENABLED=true

# TTL for different resource types (in seconds)
N8N_API_CACHE_TTL_WORKFLOWS=300      # 5 minutes
N8N_API_CACHE_TTL_CREDENTIALS=600    # 10 minutes
N8N_API_CACHE_TTL_EXECUTIONS=60      # 1 minute
N8N_API_CACHE_TTL_USERS=300          # 5 minutes
```

### Request Deduplication Configuration

```bash
# Enable/disable request deduplication
N8N_API_REQUEST_DEDUP_ENABLED=true

# Time window for deduplication (in milliseconds)
N8N_API_REQUEST_DEDUP_TTL=5000  # 5 seconds
```

## Usage

### Rate Limiting

Rate limiting is applied globally in `server.ts`. You can also create custom rate limiters for specific endpoints:

```typescript
import { RateLimitingService } from '@/middlewares';

@RestController('/api/custom')
export class CustomController {
  constructor(private readonly rateLimitingService: RateLimitingService) {}

  // Apply custom rate limiter to specific endpoint
  @Post('/sensitive', {
    middlewares: [
      (req, res, next) => this.rateLimitingService.createAuthLimiter()(req, res, next)
    ]
  })
  async sensitiveOperation() {
    // ...
  }
}
```

### HTTP Caching

Apply caching to GET endpoints using the `httpCache` middleware:

```typescript
import { CacheService } from '@/middlewares';
import { CacheInvalidationService } from '@/services/cache-invalidation.service';

@RestController('/workflows')
export class WorkflowsController {
  constructor(
    private readonly cacheService: CacheService,
    private readonly cacheInvalidationService: CacheInvalidationService,
  ) {}

  // Apply caching to list endpoint
  @Get('/', {
    middlewares: [
      (req, res, next) => this.cacheService.httpCache({
        ttl: 300, // 5 minutes
        shouldCache: (req) => {
          // Only cache if not filtering or searching
          return Object.keys(req.query).length === 0;
        },
      })(req, res, next)
    ]
  })
  async getWorkflows(req: WorkflowRequest.GetMany) {
    // ...
  }

  // Apply caching to individual workflow endpoint
  @Get('/:id', {
    middlewares: [
      (req, res, next) => this.cacheService.httpCache({
        ttl: 600, // 10 minutes
      })(req, res, next)
    ]
  })
  async getWorkflow(@Param('id') id: string) {
    // ...
  }

  // Invalidate cache when updating
  @Patch('/:id')
  async updateWorkflow(@Param('id') id: string, @Body() data: unknown) {
    const workflow = await this.workflowService.update(id, data);

    // Invalidate cache
    await this.cacheInvalidationService.onWorkflowUpdate(id);

    return workflow;
  }
}
```

### Request Deduplication

Request deduplication is applied globally in `server.ts` and automatically deduplicates identical concurrent GET requests.

### Cache Invalidation

Always invalidate cache when data changes:

```typescript
import { CacheInvalidationService } from '@/services/cache-invalidation.service';

@RestController('/workflows')
export class WorkflowsController {
  constructor(
    private readonly cacheInvalidationService: CacheInvalidationService,
  ) {}

  @Post('/')
  async create(req: WorkflowRequest.Create) {
    const workflow = await this.workflowService.create(req.body);

    // Invalidate workflows list cache
    await this.cacheInvalidationService.onWorkflowCreate();

    return workflow;
  }

  @Patch('/:id')
  async update(@Param('id') id: string, @Body() data: unknown) {
    const workflow = await this.workflowService.update(id, data);

    // Invalidate this workflow's cache
    await this.cacheInvalidationService.onWorkflowUpdate(id);

    return workflow;
  }

  @Delete('/:id')
  async delete(@Param('id') id: string) {
    await this.workflowService.delete(id);

    // Invalidate workflow cache
    await this.cacheInvalidationService.onWorkflowDelete(id);
  }
}
```

## Architecture

### Rate Limiting

- Uses `express-rate-limit` with custom Redis store
- Supports both memory-based and Redis-based rate limiting
- Rate limits are tracked by user ID or IP address
- Different limits for different endpoint types

### HTTP Caching

- Generates ETags for all cached responses
- Supports conditional requests (If-None-Match header)
- Returns 304 Not Modified when client has current version
- Stores cached data in Redis or memory
- Automatic TTL-based expiration

### Request Deduplication

- Tracks in-flight GET requests
- Deduplicates based on method, path, query params, and user ID
- Shares response data between duplicate requests
- Automatic cleanup of old pending requests

## Performance Impact

### Expected Improvements

- **Database Load**: 40-60% reduction in queries
- **API Response Times**: 50-70% faster for cacheable requests
- **Bandwidth**: 50-70% reduction due to 304 responses
- **Protection**: Prevents API abuse and DDoS attacks

### Cache Hit Rates

Monitor cache hit rates using the `X-Cache` header:
- `X-Cache: HIT` - Response served from cache
- `X-Cache: MISS` - Response generated and cached

Target: >70% cache hit rate for cacheable endpoints

## Monitoring

Check rate limit headers in responses:
- `RateLimit-Limit` - Maximum requests allowed
- `RateLimit-Remaining` - Requests remaining in current window
- `RateLimit-Reset` - Time when the window resets

## Redis

For production deployments, Redis is recommended for:
- Rate limit storage (shared across instances)
- HTTP cache storage (persistent, scalable)
- Better performance than memory-based storage

Redis is automatically used if configured in `queue.bull.redis` settings.

## Troubleshooting

### Rate Limit Errors (429)

If legitimate users are hitting rate limits:
1. Check `N8N_API_RATE_LIMIT_*_MAX` settings
2. Increase limits if needed
3. Check for misconfigured API clients

### Cache Not Working

1. Verify `N8N_API_HTTP_CACHE_ENABLED=true`
2. Check cache TTL settings
3. Verify Redis connection if using Redis
4. Check `X-Cache` headers in responses

### Stale Cache Data

1. Ensure cache invalidation is called on data changes
2. Check TTL settings are appropriate
3. Manually clear cache if needed: `cacheService.clearAll()`

## References

- RFC-0003: API Response Caching and Rate Limiting
- Express Rate Limit: https://github.com/express-rate-limit/express-rate-limit
- HTTP Caching: https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching
- ETags: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/ETag
