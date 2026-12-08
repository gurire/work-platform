#!/usr/bin/env node
/**
 * Runs the import on the deployed server (docs/setup/jira-import.md, part 3). It only calls the
 * AWS CLI with your own sign-in; it holds no credentials and reads no bundle content itself.
 *
 *   pnpm live-import upload  --bundle <folder> --batch <id>   copy the bundle to a private folder
 *   pnpm live-import dry-run --batch <id>                     validate on the server, write nothing
 *   pnpm live-import apply   --batch <id>                     back up, then import
 *   pnpm live-import verify  --batch <id>                     acceptance checks on the server
 *   pnpm live-import remove  --batch <id> [--force]           remove what the batch created
 *   pnpm live-import cleanup --batch <id>                     delete the uploaded bundle
 *
 * Options: --env dev|prod (default dev), --profile <name> (default wm-admin),
 *          --region <name> (default ap-south-1).
 */
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const ACTIONS = ['upload', 'dry-run', 'apply', 'verify', 'remove', 'cleanup']

export function parseArgs(argv) {
  const args = { env: 'dev', profile: 'wm-admin', region: 'ap-south-1', force: false }
  const rest = argv.filter((a) => a !== '--')
  args.action = rest[0]
  for (let i = 1; i < rest.length; i += 1) {
    const flag = rest[i]
    if (flag === '--force') args.force = true
    else if (['--bundle', '--batch', '--env', '--profile', '--region'].includes(flag)) {
      const value = rest[(i += 1)]
      if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`)
      args[flag.slice(2)] = value
    } else throw new Error(`Unknown option ${flag}`)
  }
  if (!ACTIONS.includes(args.action)) throw new Error(`Say what to do: ${ACTIONS.join(', ')}`)
  // The batch ID goes into a storage folder name and a shell command: keep it plain.
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(args.batch ?? ''))
    throw new Error('--batch needs an ID of lower-case letters, digits and hyphens, such as live-1')
  if (!['dev', 'prod'].includes(args.env)) throw new Error('--env is dev or prod')
  if (args.action === 'upload' && !args.bundle) throw new Error('upload needs --bundle <folder>')
  return args
}

/** What the server is asked to run. Only fixed text, the batch ID and the bucket name go in. */
export function serverCommands(action, { bucket, batch, force }) {
  const bundle = `s3://${bucket}/imports/${batch}/`
  const cli = 'docker exec wm-api node dist/import/cli.js'
  switch (action) {
    case 'dry-run':
      return [`${cli} --bundle ${bundle}`]
    case 'apply':
      // A fresh database backup first, so the import can also be undone by restoring it.
      return ['/opt/wm/backup.sh', `${cli} --bundle ${bundle} --apply --batch ${batch}`]
    case 'verify':
      return [`${cli} --bundle ${bundle} --verify --check-files`]
    case 'remove':
      return [`${cli} --remove-batch ${batch}${force ? ' --force' : ''}`]
    default:
      throw new Error(`${action} does not run on the server`)
  }
}

/** Docker's ways of saying the app container is being replaced or is not up yet. */
export function appIsRestarting(output) {
  return /cannot exec in a stopped container|is not running|No such container|is restarting/i.test(
    output,
  )
}

function aws(args, options, { inherit = false } = {}) {
  const full = [...args, '--profile', options.profile, '--region', options.region]
  if (inherit) {
    execFileSync('aws', full, { stdio: 'inherit' })
    return ''
  }
  return execFileSync('aws', full, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

function outputs(options) {
  const stack = `wm-${options.env}-hosting`
  const list = JSON.parse(
    aws(
      [
        'cloudformation',
        'describe-stacks',
        '--stack-name',
        stack,
        '--query',
        'Stacks[0].Outputs',
        '--output',
        'json',
      ],
      options,
    ),
  )
  const get = (key) => {
    const value = list.find((o) => o.OutputKey === key)?.OutputValue
    if (!value)
      throw new Error(`The ${stack} stack has no ${key} output. Has the latest deploy finished?`)
    return value
  }
  return { server: get('ServerId'), bucket: get('FilesBucket') }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function onServer(action, options, target) {
  const commands = ['set -e', ...serverCommands(action, { ...target, ...options })]
  const sent = JSON.parse(
    aws(
      [
        'ssm',
        'send-command',
        '--instance-ids',
        target.server,
        '--document-name',
        'AWS-RunShellScript',
        '--comment',
        `work platform import: ${action} ${options.batch}`,
        '--timeout-seconds',
        '600',
        '--parameters',
        JSON.stringify({ commands, executionTimeout: ['7200'] }),
        '--output',
        'json',
      ],
      options,
    ),
  )
  const id = sent.Command.CommandId
  console.log(`Started on the server (command ${id}). Waiting…`)
  for (;;) {
    await sleep(5000)
    let result
    try {
      result = JSON.parse(
        aws(
          [
            'ssm',
            'get-command-invocation',
            '--command-id',
            id,
            '--instance-id',
            target.server,
            '--output',
            'json',
          ],
          options,
        ),
      )
    } catch {
      continue // not registered yet
    }
    if (['Pending', 'InProgress', 'Delayed'].includes(result.Status)) {
      process.stdout.write('.')
      continue
    }
    console.log('')
    if (result.StandardOutputContent) console.log(result.StandardOutputContent.trimEnd())
    if (result.StandardErrorContent) console.error(result.StandardErrorContent.trimEnd())
    if (
      appIsRestarting(`${result.StandardOutputContent ?? ''}${result.StandardErrorContent ?? ''}`)
    )
      console.error(
        'The app on the server was restarting, which happens for a minute or two after a deploy. ' +
          'Nothing was changed. Wait a minute and run the same command again.',
      )
    console.log(`Finished: ${result.Status}`)
    // "Failed" also covers the importer refusing to run (a blocked import) or a verify that
    // found differences: what it printed above says which.
    return result.Status === 'Success' ? 0 : 1
  }
}

export async function main(argv) {
  const options = parseArgs(argv)
  const target = outputs(options)
  const folder = `s3://${target.bucket}/imports/${options.batch}/`
  if (options.action === 'upload') {
    console.log(
      `Uploading the bundle to a private folder (${folder}). This can take a few minutes.`,
    )
    aws(['s3', 'sync', options.bundle, folder, '--only-show-errors', '--sse', 'AES256'], options, {
      inherit: true,
    })
    const count = aws(['s3', 'ls', folder, '--recursive', '--summarize'], options)
    console.log(
      count
        .split('\n')
        .filter((l) => l.includes('Total'))
        .join('\n'),
    )
    return 0
  }
  if (options.action === 'cleanup') {
    aws(['s3', 'rm', folder, '--recursive', '--only-show-errors'], options, { inherit: true })
    console.log('The uploaded bundle is deleted. Older versions of it are removed within a day.')
    return 0
  }
  return onServer(options.action, options, target)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    },
  )
