import { globSync } from 'glob';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

interface ShardConfig {
	totalShards: number;
	currentShard: number;
}

/**
 * Intelligent test sharding based on historical execution times
 */
export class TestShardingStrategy {
	private testDurations: Map<string, number> = new Map();
	private durationsFilePath: string;

	constructor(durationsFilePath?: string) {
		this.durationsFilePath = durationsFilePath ?? join(process.cwd(), 'test-durations.json');
		this.loadHistoricalDurations();
	}

	/**
	 * Load historical test durations from previous runs
	 */
	private loadHistoricalDurations() {
		try {
			if (existsSync(this.durationsFilePath)) {
				const data = JSON.parse(readFileSync(this.durationsFilePath, 'utf-8'));
				this.testDurations = new Map(Object.entries(data));
			}
		} catch {
			// No historical data, use equal distribution
		}
	}

	/**
	 * Distribute tests across shards to balance execution time
	 */
	distributeTests(testFiles: string[], config: ShardConfig): string[] {
		const { totalShards, currentShard } = config;

		// Sort tests by duration (longest first)
		const sortedTests = testFiles.sort((a, b) => {
			const durationA = this.testDurations.get(a) ?? 0;
			const durationB = this.testDurations.get(b) ?? 0;
			return durationB - durationA;
		});

		// Distribute using round-robin for balanced shards
		const shards: string[][] = Array.from({ length: totalShards }, () => []);

		sortedTests.forEach((test, index) => {
			const shardIndex = index % totalShards;
			shards[shardIndex].push(test);
		});

		return shards[currentShard - 1];
	}

	/**
	 * Save test durations for future runs
	 */
	saveTestDurations(results: Array<{ file: string; duration: number }>) {
		const durations: Record<string, number> = {};
		results.forEach(({ file, duration }) => {
			durations[file] = duration;
		});

		writeFileSync(this.durationsFilePath, JSON.stringify(durations, null, 2));
	}
}

/**
 * Group tests by type for parallel execution
 */
export function groupTestsByType(): Record<string, string[]> {
	return {
		unit: globSync('packages/**/test/**/*.test.ts'),
		integration: globSync('packages/**/test/**/*.integration.test.ts'),
		e2e: globSync('packages/testing/playwright/tests/**/*.spec.ts'),
		performance: globSync('packages/testing/playwright/tests/performance/**/*.spec.ts'),
	};
}

/**
 * Isolate slow tests for separate execution
 */
export function separateSlowTests(
	testFiles: string[],
	slowThreshold: number = 60000, // 1 minute
): { fast: string[]; slow: string[] } {
	const sharding = new TestShardingStrategy();

	const fast: string[] = [];
	const slow: string[] = [];

	testFiles.forEach((file) => {
		const duration = sharding['testDurations'].get(file) ?? 0;
		if (duration > slowThreshold) {
			slow.push(file);
		} else {
			fast.push(file);
		}
	});

	return { fast, slow };
}
