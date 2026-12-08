import { expect, test } from '@playwright/test'
import { ASHA, openAs } from './helpers'

test('the plain address opens the new app, and an address without its slash is mended', async ({
  page,
}) => {
  await openAs(page, ASHA, '#/m/items')
  // The site's plain address lands on the new app's home, not on the old screens.
  await page.goto('/')
  await expect(page.locator('[data-ui="midnight"]')).toBeVisible()
  await expect(page).toHaveURL(/#\/m\/home$/)

  // "#m/…" is a common slip for "#/m/…".
  await page.goto('/#m/items')
  await expect(page).toHaveURL(/#\/m\/items$/)
  await expect(page.getByRole('heading', { name: 'All items' })).toBeVisible()
})
