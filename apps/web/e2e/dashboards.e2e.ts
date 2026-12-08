import { expect, test } from '@playwright/test'
import { ASHA, openAs, unique } from './helpers'

test('a lead builds a dashboard, and a slice opens exactly its items', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openAs(page, ASHA, '#/m/dashboard')
  const name = unique('Health')
  await page.getByLabel('Name of a new dashboard').fill(name)
  await page.getByRole('button', { name: 'Create dashboard' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()

  // A pie of every item by stage type.
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByLabel('Title').fill('By stage type')
  await page.getByLabel('Count by').selectOption('stageType')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const pie = page.locator('.mx-widget', { hasText: 'By stage type' })
  await expect(pie.getByRole('img', { name: /Pie chart/ })).toBeVisible()

  // A pivot of stage type by priority.
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByLabel('Title').fill('Stage by priority')
  await page.getByLabel('Show as').selectOption('pivot')
  await page.getByLabel('Rows').selectOption('stageType')
  await page.getByLabel('Columns').selectOption('priority')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const pivot = page.locator('.mx-widget', { hasText: 'Stage by priority' })
  await expect(pivot.getByRole('columnheader', { name: 'Total' })).toBeVisible()

  // Swapping turns the pivot round: priorities become the rows, and it stays that way.
  await expect(pivot.getByRole('rowheader', { name: 'Waiting' })).toBeVisible()
  await pivot.getByRole('button', { name: /Swap rows and columns/ }).click()
  await expect(pivot.getByRole('rowheader', { name: 'Urgent' })).toBeVisible()
  await expect(pivot.getByRole('columnheader', { name: 'Waiting' })).toBeVisible()
  await page.reload()
  await expect(pivot.getByRole('rowheader', { name: 'Urgent' })).toBeVisible()

  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/dashboard-built.png`, fullPage: true })

  // The "Done" row of the pie's legend says how many, and opens that many in the Items list.
  const done = pie.getByRole('row', { name: /^Done/ })
  const count = Number(await done.locator('.mx-num').first().innerText())
  expect(count).toBeGreaterThan(0)
  await done.getByRole('link', { name: 'Done' }).click()
  await expect(page).toHaveURL(/#\/m\/items\?.*stage=done/)
  await expect(page.getByText(new RegExp(`^${count} items?`)).first()).toBeVisible()
})

test('charts over time, and bars that turn round', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openAs(page, ASHA, '#/m/dashboard')
  const name = unique('Flow')
  await page.getByLabel('Name of a new dashboard').fill(name)
  await page.getByRole('button', { name: 'Create dashboard' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()

  // Created vs finished, month by month.
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByLabel('Title').fill('Created vs finished')
  await page.getByLabel('Show as').selectOption('created_done')
  await page.getByLabel('How far back').selectOption('24')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const flow = page.locator('.mx-widget', { hasText: 'Created vs finished' })
  await expect(flow.getByRole('img', { name: /Created, Finished per month/ })).toBeVisible()
  await expect(flow.locator('.mx-chart-line')).toHaveCount(2)

  // A trend with one line for each priority, week by week.
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByLabel('Title').fill('Created by priority')
  await page.getByLabel('Show as').selectOption('trend')
  await page.getByLabel('One line for each').selectOption('priority')
  await page.getByLabel('Group by').selectOption('week')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const trend = page.locator('.mx-widget', { hasText: 'Created by priority' })
  await expect(trend.getByRole('img', { name: /per week/ })).toBeVisible()

  // Bars lie flat until they are swapped, and stay standing after a reload.
  await page.getByRole('button', { name: 'Add widget' }).click()
  await page.getByLabel('Title').fill('By stage type')
  await page.getByLabel('Count by').selectOption('stageType')
  await page.getByLabel('Chart').selectOption('bars')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const bars = page.locator('.mx-widget', { hasText: 'By stage type' })
  await expect(bars.getByRole('img', { name: 'Column chart' })).toHaveCount(0)
  await bars.getByRole('button', { name: /Swap the axes/ }).click()
  await expect(bars.getByRole('img', { name: 'Column chart' })).toBeVisible()
  await page.reload()
  await expect(bars.getByRole('img', { name: 'Column chart' })).toBeVisible()

  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/dashboard-trends.png`, fullPage: true })

  // The numbers behind the lines are there as a table, and a number opens its items.
  await flow.getByText('Show the numbers').click()
  const cell = flow.locator('.mx-pivot td a').first()
  const count = Number(await cell.innerText())
  await cell.click()
  await expect(page).toHaveURL(/#\/m\/items\?/)
  await expect(page.getByText(new RegExp(`^${count} items?`)).first()).toBeVisible()
})

test('widgets move, download and copy, and the version says what changed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openAs(page, ASHA, '#/m/dashboard')
  const name = unique('Arrange')
  await page.getByLabel('Name of a new dashboard').fill(name)
  await page.getByRole('button', { name: 'Create dashboard' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
  for (const title of ['First', 'Second']) {
    await page.getByRole('button', { name: 'Add widget' }).click()
    await page.getByLabel('Title').fill(title)
    await page.getByLabel('Count by').selectOption('stageType')
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(page.locator('.mx-widget', { hasText: title })).toBeVisible()
  }
  const order = () => page.locator('.mx-widget h2').allInnerTexts()
  expect(await order()).toEqual(['First', 'Second'])

  // One place at a time with the buttons, and it is still so after a reload.
  await page.getByRole('button', { name: 'Move Second earlier' }).click()
  await expect.poll(order).toEqual(['Second', 'First'])
  await page.reload()
  await expect.poll(order).toEqual(['Second', 'First'])

  // Dragging a widget by its grip onto another puts it there.
  await page
    .locator('.mx-widget', { hasText: 'First' })
    .locator('.mx-widget-grip')
    .dragTo(page.locator('.mx-widget', { hasText: 'Second' }))
  await expect.poll(order).toEqual(['First', 'Second'])

  // A widget downloads as a CSV file named after it.
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download First as CSV' }).click(),
  ])
  expect(file.suggestedFilename()).toMatch(/^first-\d{4}-\d{2}-\d{2}\.csv$/)

  // The version number drops down a short note of what changed.
  await page.getByRole('button', { name: /^Version \d+\.\d+\.\d+/ }).click()
  await expect(page.getByRole('region', { name: 'What changed' })).toContainText('Dashboards')
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/version-note.png` })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'What changed' })).toHaveCount(0)

  // A copy opens as a dashboard of its own, with the same widgets in the same order.
  await page.getByRole('button', { name: 'Duplicate' }).click()
  await expect(page.getByRole('heading', { name: `Copy of ${name}` })).toBeVisible()
  await expect.poll(order).toEqual(['First', 'Second'])
})
