import { expect, test } from '@playwright/test'
import { ASHA, openAs } from './helpers'

test('the items list keeps its filters in the address and walks with j and k', async ({ page }) => {
  await openAs(page, ASHA, '#/m/items')
  await expect(page.getByRole('heading', { name: 'All items' })).toBeVisible()
  const rows = page.locator('.mx-items-table tbody tr')
  await expect(rows.first()).toBeVisible()

  // The status strip is a filter, and the choice lands in the address.
  await page.getByRole('button', { name: /^Review \d+/ }).click()
  await expect(page).toHaveURL(/stage=review/)
  await expect(rows.first().locator('.md-tag-review')).toBeVisible()

  // "/" goes to the search box; the text typed there lands in the address too.
  await page.keyboard.press('/')
  await expect(page.locator('#mx-list-search')).toBeFocused()
  await page.keyboard.type('search')
  await expect(page).toHaveURL(/q=search/)
  await page.keyboard.press('Escape')

  // A pasted address opens the same view.
  const address = page.url()
  await openAs(page, ASHA, new URL(address).hash)
  await expect(page.locator('#mx-list-search')).toHaveValue('search')
  await expect(page.getByRole('button', { name: /^Review \d+/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  // The list has to be there before j has anything to walk.
  await expect(rows.first().locator('.md-tag-review')).toBeVisible()

  // j opens the first item and then the next, with its place in the list.
  await page.keyboard.press('j')
  await expect(page.locator('.mx-panel-nav')).toContainText('1 of')
  await page.keyboard.press('j')
  await expect(page.locator('.mx-panel-nav')).toContainText('2 of')
  await page.keyboard.press('k')
  await expect(page.locator('.mx-panel-nav')).toContainText('1 of')
})
