import { test, expect } from '@playwright/test';
import { createVisualTester } from '../../utils/visual-regression';

/**
 * RFC-0005: Visual regression tests for workflow editor
 * These tests capture screenshots and compare them to baseline images
 * to detect unintended visual changes
 */
test.describe('Workflow Editor Visual Regression', () => {
	test.beforeEach(async ({ page }) => {
		// Note: You'll need to implement proper authentication and setup
		// This is a template showing how visual regression tests work
		await page.goto('/workflow/new');
	});

	test('workflow canvas should match snapshot @visual', async ({ page }, testInfo) => {
		const visualTester = createVisualTester(page, testInfo);

		// Wait for editor to load
		await page.waitForSelector('[data-test-id="canvas"]', { timeout: 10000 });

		// Take snapshot, masking dynamic elements
		await visualTester.expectMatchesSnapshot({
			name: 'workflow-editor-empty',
			fullPage: true,
			mask: [
				// Mask elements that change frequently (timestamps, user info, etc.)
				{ selector: '[data-test-id="execution-time"]' },
				{ selector: '[data-test-id="user-menu"]' },
			],
		});
	});

	test('add node button should match snapshot in all states @visual', async ({
		page,
	}, testInfo) => {
		const visualTester = createVisualTester(page, testInfo);

		await page.waitForSelector('[data-test-id="canvas-add-button"]', { timeout: 10000 });

		// Snapshot button in different states
		await visualTester.expectInteractiveStatesMatchSnapshot(
			'[data-test-id="canvas-add-button"]',
			['default', 'hover'],
			'add-node-button',
		);
	});

	test('workflow settings panel should match snapshot @visual', async ({ page }, testInfo) => {
		const visualTester = createVisualTester(page, testInfo);

		// Open workflow settings
		await page.click('[data-test-id="workflow-menu"]');
		await page.click('[data-test-id="workflow-settings"]');

		// Wait for settings panel
		await page.waitForSelector('[data-test-id="workflow-settings-dialog"]', { timeout: 10000 });

		// Snapshot just the settings panel
		await visualTester.expectComponentMatchesSnapshot('[data-test-id="workflow-settings-dialog"]', {
			name: 'workflow-settings-panel',
		});
	});

	test('node creator panel should match snapshot @visual', async ({ page }, testInfo) => {
		const visualTester = createVisualTester(page, testInfo);

		// Open node creator
		await page.click('[data-test-id="canvas-add-button"]');
		await page.waitForSelector('[data-test-id="node-creator"]', { timeout: 10000 });

		// Snapshot the node creator panel
		await visualTester.expectComponentMatchesSnapshot('[data-test-id="node-creator"]', {
			name: 'node-creator-panel',
			mask: [
				// Mask search results that might vary
				{ selector: '[data-test-id="node-creator-search-results"]' },
			],
		});
	});
});
