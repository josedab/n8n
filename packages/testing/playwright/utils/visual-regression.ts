import { expect, type Page, type TestInfo } from '@playwright/test';

interface VisualSnapshotOptions {
	/**
	 * Name of the snapshot (will be used for filename)
	 */
	name: string;

	/**
	 * Full page screenshot or just viewport
	 */
	fullPage?: boolean;

	/**
	 * Maximum pixel difference allowed (0-1, where 1 = 100%)
	 */
	maxDiffPixelRatio?: number;

	/**
	 * Threshold for pixel color difference (0-1)
	 */
	threshold?: number;

	/**
	 * Elements to mask (hide dynamic content)
	 */
	mask?: Array<{ selector: string }>;

	/**
	 * Wait for animations to complete
	 */
	animations?: 'disabled' | 'allow';
}

export class VisualRegressionTester {
	constructor(
		private page: Page,
		private testInfo: TestInfo,
	) {}

	/**
	 * Take a visual snapshot and compare with baseline
	 */
	async expectMatchesSnapshot(options: VisualSnapshotOptions) {
		const {
			name,
			fullPage = false,
			maxDiffPixelRatio = 0.01, // 1% difference allowed
			threshold = 0.2, // 20% color difference threshold
			mask = [],
			animations = 'disabled',
		} = options;

		// Wait for page to be stable
		await this.page.waitForLoadState('networkidle');
		await this.page.waitForLoadState('domcontentloaded');

		// Disable animations for consistent snapshots
		if (animations === 'disabled') {
			await this.page.addStyleTag({
				content: `
          *, *::before, *::after {
            animation-duration: 0s !important;
            animation-delay: 0s !important;
            transition-duration: 0s !important;
            transition-delay: 0s !important;
          }
        `,
			});
		}

		// Hide dynamic elements (timestamps, IDs, etc.)
		const maskLocators = mask.map((m) => this.page.locator(m.selector));

		// Take screenshot
		const screenshot = await this.page.screenshot({
			fullPage,
			mask: maskLocators,
			animations: animations === 'disabled' ? 'disabled' : 'allow',
		});

		// Compare with baseline
		await expect(screenshot).toMatchSnapshot(`${name}.png`, {
			maxDiffPixelRatio,
			threshold,
		});
	}

	/**
	 * Snapshot a specific component
	 */
	async expectComponentMatchesSnapshot(
		selector: string,
		options: Omit<VisualSnapshotOptions, 'fullPage'>,
	) {
		const element = this.page.locator(selector);
		await element.waitFor({ state: 'visible' });

		const screenshot = await element.screenshot({
			animations: options.animations === 'disabled' ? 'disabled' : 'allow',
		});

		await expect(screenshot).toMatchSnapshot(`${options.name}.png`, {
			maxDiffPixelRatio: options.maxDiffPixelRatio ?? 0.01,
			threshold: options.threshold ?? 0.2,
		});
	}

	/**
	 * Snapshot multiple states of a component (e.g., hover, focus)
	 */
	async expectInteractiveStatesMatchSnapshot(
		selector: string,
		states: Array<'default' | 'hover' | 'focus' | 'active'>,
		baseName: string,
	) {
		const element = this.page.locator(selector);

		for (const state of states) {
			if (state === 'hover') {
				await element.hover();
			} else if (state === 'focus') {
				await element.focus();
			} else if (state === 'active') {
				await element.click({ trial: true }); // Don't actually click
			}

			const screenshot = await element.screenshot();
			await expect(screenshot).toMatchSnapshot(`${baseName}-${state}.png`);
		}
	}
}

/**
 * Helper to create visual regression tester
 */
export function createVisualTester(page: Page, testInfo: TestInfo) {
	return new VisualRegressionTester(page, testInfo);
}
