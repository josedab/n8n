# Visual Regression Tests (RFC-0005)

Visual regression tests automatically detect visual changes in the UI by comparing screenshots with baseline images.

## Running Visual Regression Tests

```bash
# Run all visual regression tests
pnpm test:visual

# Update baseline snapshots (after intentional UI changes)
pnpm test:visual --update-snapshots

# Run specific visual test
pnpm test:visual workflow-editor.visual.spec.ts
```

## Writing Visual Regression Tests

Visual regression tests use the `VisualRegressionTester` utility to capture and compare screenshots:

```typescript
import { test } from '@playwright/test';
import { createVisualTester } from '../../utils/visual-regression';

test('component should match snapshot', async ({ page }, testInfo) => {
  const visualTester = createVisualTester(page, testInfo);

  await page.goto('/your-page');

  // Full page snapshot
  await visualTester.expectMatchesSnapshot({
    name: 'page-name',
    fullPage: true,
    mask: [
      { selector: '[data-test-id="dynamic-element"]' }, // Hide dynamic content
    ],
  });

  // Component snapshot
  await visualTester.expectComponentMatchesSnapshot(
    '[data-test-id="my-component"]',
    { name: 'my-component' }
  );

  // Interactive states (hover, focus, etc.)
  await visualTester.expectInteractiveStatesMatchSnapshot(
    '[data-test-id="button"]',
    ['default', 'hover', 'focus'],
    'my-button'
  );
});
```

## Best Practices

1. **Mask Dynamic Content**: Always mask elements that change frequently (timestamps, user IDs, random data)
2. **Use Consistent Viewport**: Visual tests use a standard 1536x960 viewport for consistency
3. **Disable Animations**: The utility automatically disables animations for stable screenshots
4. **Tag Tests**: Use `@visual` tag to easily filter visual regression tests
5. **Don't Retry**: Visual tests have retries disabled - differences should be investigated
6. **Update Snapshots Carefully**: Only update snapshots when UI changes are intentional

## Snapshot Management

### Baseline Snapshots
Baseline snapshots are stored in:
```
packages/testing/playwright/tests/visual-regression/__screenshots__/
```

### Updating Snapshots
After intentional UI changes:
```bash
pnpm test:visual --update-snapshots
```

Then commit the updated snapshots to version control.

### Reviewing Failures
When a visual test fails, Playwright generates:
- **Actual**: The new screenshot
- **Expected**: The baseline screenshot
- **Diff**: Visual comparison highlighting differences

These are available in the test results HTML report.

## CI/CD Integration

Visual regression tests run automatically in CI:
- Tests compare against baseline snapshots in the repository
- Failures indicate potential visual regressions
- Review diff images in the CI artifacts before merging

## Troubleshooting

### Flaky Visual Tests
If visual tests are flaky:
1. Increase wait times for animations to complete
2. Add more specific masks for dynamic content
3. Ensure consistent font rendering (CI vs local)

### Snapshot Mismatches
Small differences can occur due to:
- Font rendering differences between environments
- Browser version differences
- Timing issues (animations not complete)

Adjust `maxDiffPixelRatio` and `threshold` options if needed.
