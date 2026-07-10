import { test, expect, type Page } from "@playwright/test";

/**
 * E2E tests for the Vault browser extension.
 *
 * These tests use Chromium with the `--load-extension` flag to load the
 * unpacked extension. The mock NM host script provides canned Tauri responses.
 *
 * RED tests (Slice H.2) — expected to fail until:
 * - Extension files are complete (Slices E, F, G)
 * - Mock NM host is implemented
 * - Pipe server and real backend are wired
 */

const TEST_PAGE_URL = "http://localhost:3333";

/**
 * Navigate to the extension's service worker page to inspect extension state.
 * Extensions loaded via `--load-extension` get temporary IDs.
 */
async function getExtensionId(page: Page): Promise<string | null> {
  // Go to chrome://extensions
  await page.goto("chrome://extensions");
  // The extension ID is in the page content. We use a simple approach:
  // get the ID from the extensions management page
  const id = await page.evaluate(() => {
    const items = document.querySelectorAll("extensions-manager")
      ?? document.querySelectorAll("extensions-item-list");
    // Fallback: extension ID is typically a 32-char lowercase string
    const text = document.body.innerText;
    const match = text.match(/ID:\s*([a-z]{32})/);
    return match ? match[1] : null;
  });
  return id;
}

test.describe("Vault Browser Extension E2E", () => {
  test.describe.configure({ mode: "serial" });

  /**
   * H.2 — RED: test_extension_loads
   * Verify the extension loads successfully in Chrome.
   */
  test("test_extension_loads — extension is loaded and popup opens", async ({ page }) => {
    // Load chrome://extensions to verify the extension is present
    await page.goto("chrome://extensions");

    // The extension should appear in the extensions list
    const extName = page.locator("text=Vault");
    await expect(extName.first()).toBeVisible({ timeout: 10000 });

    // Verify Manifest V3 is active (no "manifest version 2" deprecation warnings)
    const errors = page.locator("#errors");
    await expect(errors).not.toBeVisible({ timeout: 5000 });
  });

  /**
   * H.2 — RED: test_extension_content_script_injects
   * Navigate to a test login page and verify the content script is active.
   */
  test("test_extension_content_script_injects — content script detects login form", async ({ page }) => {
    // Navigate to the standard login test page
    await page.goto(`${TEST_PAGE_URL}/login-standard.html`);
    await page.waitForLoadState("networkidle");

    // Verify the page rendered
    await expect(page.locator("input[name='email']")).toBeVisible();

    // The content script should inject a script element or flag.
    // In Slice E, the content script adds a `data-vault-injected` attribute
    // to the document body or sets a flag on window.
    const injected = await page.evaluate(() => {
      return (
        document.body.hasAttribute("data-vault-injected") ||
        !!(window as any).__vaultExtensionLoaded
      );
    });

    // This test is RED until content script injection is fully implemented
    expect(injected).toBe(true);
  });

  /**
   * H.2 — RED: test_autofill_single_match
   * Full auto-fill flow: form detection → query → fill credentials.
   */
  test("test_autofill_single_match — single match fills credentials", async ({ page }) => {
    await page.goto(`${TEST_PAGE_URL}/login-standard.html`);
    await page.waitForLoadState("networkidle");

    // Wait for the form to be detected and auto-filled
    // (This requires the NM host to be running and responding)
    await page.waitForTimeout(3000);

    // Verify the email input was filled
    const emailInput = page.locator("input[name='email']");
    const emailValue = await emailInput.inputValue();

    // RED assertion: the input should be filled with a credential
    // This will fail until the full pipe server + NM host chain is working
    expect(emailValue).toBeTruthy();
  });

  /**
   * H.2 — RED: test_multi_match
   * When 2+ logins match, the picker should appear.
   */
  test("test_multi_match_shows_picker — multi-match renders picker", async ({ page }) => {
    await page.goto(`${TEST_PAGE_URL}/login-multi.html`);
    await page.waitForLoadState("networkidle");

    await page.waitForTimeout(3000);

    // The vault picker should appear as a custom element in the DOM
    // Look for the vault-specific picker container
    const picker = page.locator("[data-vault-picker]");
    const isVisible = await picker.isVisible().catch(() => false);

    // RED: this will fail until the picker UI (Slice F) is implemented
    expect(isVisible).toBe(true);
  });

  /**
   * H.2 — RED: test_zero_matches_no_action
   * When 0 logins match, nothing should happen.
   */
  test("test_zero_matches_no_action — zero matches is silent", async ({ page }) => {
    // Use a test page that won't match any vault entries with the mock host
    await page.goto(`${TEST_PAGE_URL}/login-standard.html`);
    await page.waitForLoadState("networkidle");

    await page.waitForTimeout(3000);

    // Inputs should remain empty (not filled by extension)
    const emailInput = page.locator("input[name='email']");
    const emailValue = await emailInput.inputValue();

    // No picker should appear
    const picker = page.locator("[data-vault-picker]");
    const pickerCount = await picker.count();

    expect(emailValue).toBe("");
    expect(pickerCount).toBe(0);
  });

  /**
   * H.2 — RED: test_lock_transitions
   * When NM host disconnects, extension should show locked state.
   */
  test("test_lock_transitions_extension_to_locked — disconnect shows locked", async ({ page }) => {
    await page.goto(`${TEST_PAGE_URL}/login-standard.html`);
    await page.waitForLoadState("networkidle");

    await page.waitForTimeout(2000);

    // After NM host disconnect, the extension should be in locked state.
    // The content script sets a window flag when locked.
    const isLocked = await page.evaluate(() => {
      return !!(window as any).__vaultIsLocked;
    });

    // RED: will fail until the lock state propagation is implemented
    expect(isLocked).toBe(true);
  });

  /**
   * H.2 — RED: test_spa_mutation_observer
   * The MutationObserver should detect dynamically injected forms.
   */
  test("test_mutation_observer_detects_spa_forms — detects SPA login", async ({ page }) => {
    await page.goto(`${TEST_PAGE_URL}/login-spa.html`);
    await page.waitForLoadState("networkidle");

    // Wait for the SPA to inject the form (500ms in the test page)
    await page.waitForTimeout(1500);

    // The SPA form should now be visible
    await expect(page.locator("input[name='username']")).toBeVisible();

    // The content script should have detected it via MutationObserver
    const detected = await page.evaluate(() => {
      return !!(window as any).__vaultFormDetected;
    });

    // RED: will fail until MutationObserver detection is implemented
    expect(detected).toBe(true);
  });
});
