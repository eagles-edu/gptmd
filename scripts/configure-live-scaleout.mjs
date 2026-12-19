import { copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { API_REPLICA_UNIT, parseUpstreamPort, waitForReady } from './live-scaleout.mjs'

const execFileAsync = promisify(execFile)
const repoRoot = fileURLToPath(new URL('../', import.meta.url))
const unitTarget = `/etc/systemd/system/${API_REPLICA_UNIT}`
const upstreamTarget = '/etc/nginx/conf.d/gptmd-live-api-upstream.conf'
const locationsTarget = '/etc/nginx/snippets/gptmd-live-locations.conf'
const nginxConfig = '/etc/nginx/nginx.conf'
const nginxVhost = '/etc/nginx/sites-available/obgyn.eaglesvn.club.conf'
const vhostMarker = '# GPTMD live test app routing'
const publicHost = 'obgyn.eaglesvn.club'
const fileOps = { copyFile, lstat, mkdir, readFile, rename, rm, writeFile }

async function run(command, args, options = {}) {
  try {
    return await execFileAsync(command, args, { timeout: 30_000, ...options })
  } catch (error) {
    const detail = error.stderr?.trim() || error.stdout?.trim() || error.message
    throw new Error(`${command} failed: ${detail}`, { cause: error })
  }
}

async function readRegularFile(path, io = fileOps) {
  try {
    const info = await io.lstat(path)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Refusing non-regular configuration file: ${path}`)
    return await io.readFile(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function atomicWrite(path, contents, io = fileOps) {
  await io.mkdir(join(path, '..'), { recursive: true, mode: 0o755 })
  const next = `${path}.next-${process.pid}`
  await io.writeFile(next, contents, { mode: 0o644, flag: 'wx' }).catch(async (error) => {
    if (error.code !== 'EEXIST') throw error
    await io.rm(next, { force: true })
    await io.writeFile(next, contents, { mode: 0o644, flag: 'wx' })
  })
  await io.rename(next, path)
}

async function systemdState(state, unit, runCommand) {
  try {
    const { stdout } = await runCommand('/usr/bin/systemctl', [state, unit])
    return stdout.trim()
  } catch {
    return ''
  }
}

async function probeIngressBackends(runCommand, host) {
  const ports = new Set()
  for (let attempt = 0; attempt < 12 && ports.size < 2; attempt += 1) {
    const { stdout } = await runCommand('/usr/bin/curl', [
      '--fail', '--silent', '--show-error', '--max-time', '5',
      '--resolve', `${host}:443:127.0.0.1`,
      '--dump-header', '-', '--output', '/dev/null',
      `https://${host}/__gptmd/scaleout/readyz`
    ])
    const port = parseUpstreamPort(stdout)
    if (port !== null) ports.add(port)
  }
  if (ports.size !== 2) {
    throw new Error(`The loopback Nginx ingress did not prove both API backends; observed ${[...ports].join(',') || 'no upstream header'}.`)
  }
  return [...ports].sort((left, right) => left - right)
}

export async function configureLiveScaleout(options = {}) {
  const uid = options.uid ?? process.getuid()
  const projectRoot = options.projectRoot ?? repoRoot
  const io = options.fileOps ?? fileOps
  const runCommand = options.runCommand ?? run
  const fetchImpl = options.fetchImpl ?? fetch
  const sleep = options.sleep
  const clock = options.clock ?? (() => new Date())
  const writeOutput = options.writeOutput ?? ((message) => process.stdout.write(message))
  const paths = {
    unitTarget: options.paths?.unitTarget ?? unitTarget,
    upstreamTarget: options.paths?.upstreamTarget ?? upstreamTarget,
    locationsTarget: options.paths?.locationsTarget ?? locationsTarget,
    nginxConfig: options.paths?.nginxConfig ?? nginxConfig,
    nginxVhost: options.paths?.nginxVhost ?? nginxVhost
  }
  const host = options.publicHost ?? publicHost
  if (uid !== 0) throw new Error('Run npm run configure:live-scaleout with sudo.')

  const serviceSource = join(projectRoot, 'ops/systemd/gptmd-live-api-replica.service')
  const upstreamSource = join(projectRoot, 'ops/nginx/gptmd-live-api-upstream.conf')
  const locationsSource = join(projectRoot, 'ops/nginx/gptmd-live-locations.conf')
  const expectedService = await io.readFile(serviceSource, 'utf8')
  const expectedUpstream = await io.readFile(upstreamSource, 'utf8')
  const expectedLocations = await io.readFile(locationsSource, 'utf8')
  const [currentService, currentUpstream, currentLocations, mainConfig, vhost] = await Promise.all([
    readRegularFile(paths.unitTarget, io), readRegularFile(paths.upstreamTarget, io), readRegularFile(paths.locationsTarget, io),
    io.readFile(paths.nginxConfig, 'utf8'), io.readFile(paths.nginxVhost, 'utf8')
  ])
  if (currentService && currentService !== expectedService) {
    throw new Error(`The existing ${API_REPLICA_UNIT} differs from this project; review it before updating the live host.`)
  }
  if (!/include\s+\/etc\/nginx\/conf\.d\/\*\.conf\s*;/.test(mainConfig)) {
    throw new Error('Nginx does not include /etc/nginx/conf.d/*.conf in its http configuration.')
  }
  if (!vhost.includes(`server_name ${host} www.${host};`) || !vhost.includes(vhostMarker) || !vhost.includes(paths.locationsTarget)) {
    throw new Error('The selected Nginx vhost does not include the configured GPTMD live locations.')
  }
  await waitForReady('http://127.0.0.1:4100/readyz', { fetchImpl, sleep })

  const originals = new Map([
    [paths.unitTarget, currentService],
    [paths.upstreamTarget, currentUpstream],
    [paths.locationsTarget, currentLocations]
  ])
  const unitWasEnabled = ['enabled', 'enabled-runtime', 'linked'].includes(await systemdState('is-enabled', API_REPLICA_UNIT, runCommand))
  const unitWasActive = (await systemdState('is-active', API_REPLICA_UNIT, runCommand)) === 'active'
  let replicaStartedHere = false
  let nginxWasChanged = false
  const stamp = `${clock().toISOString().replaceAll(':', '').replaceAll('.', '')}-${process.pid}`
  const backups = []

  try {
    if (!currentService) await atomicWrite(paths.unitTarget, expectedService, io)
    await runCommand('/usr/bin/systemctl', ['daemon-reload'])
    await runCommand('/usr/bin/systemd-analyze', ['verify', paths.unitTarget])
    if (!unitWasActive) {
      replicaStartedHere = true
      await runCommand('/usr/bin/systemctl', ['enable', '--now', API_REPLICA_UNIT])
    } else if (!unitWasEnabled) {
      await runCommand('/usr/bin/systemctl', ['enable', API_REPLICA_UNIT])
    }
    await waitForReady('http://127.0.0.1:4101/readyz', { fetchImpl, sleep })

    for (const [path, previous, expected] of [
      [paths.upstreamTarget, currentUpstream, expectedUpstream],
      [paths.locationsTarget, currentLocations, expectedLocations]
    ]) {
      if (previous === null || previous === expected) continue
      const backup = `${path}.pre-gptmd-scaleout-${stamp}`
      await io.copyFile(path, backup)
      backups.push(backup)
    }
    if (currentUpstream !== expectedUpstream) await atomicWrite(paths.upstreamTarget, expectedUpstream, io)
    if (currentLocations !== expectedLocations) await atomicWrite(paths.locationsTarget, expectedLocations, io)
    nginxWasChanged = currentUpstream !== expectedUpstream || currentLocations !== expectedLocations
    await runCommand('/usr/sbin/nginx', ['-t'])
    if (nginxWasChanged) await runCommand('/usr/bin/systemctl', ['reload', 'nginx'])
    const ports = await probeIngressBackends(runCommand, host)
    writeOutput(`GPTMD scale-out is active; local Nginx probes reached API ports ${ports.join(' and ')}. Backups: ${backups.join(', ') || 'none'}. No database migration was run.\n`)
  } catch (error) {
    for (const [path, previous] of originals) {
      if (previous === null) await io.rm(path, { force: true }).catch(() => undefined)
      else await atomicWrite(path, previous, io).catch(() => undefined)
    }
    if (nginxWasChanged) {
      await runCommand('/usr/sbin/nginx', ['-t']).catch(() => undefined)
      await runCommand('/usr/bin/systemctl', ['reload', 'nginx']).catch(() => undefined)
    }
    if (replicaStartedHere) {
      if (unitWasEnabled) await runCommand('/usr/bin/systemctl', ['stop', API_REPLICA_UNIT]).catch(() => undefined)
      else await runCommand('/usr/bin/systemctl', ['disable', '--now', API_REPLICA_UNIT]).catch(() => undefined)
    } else if (!unitWasEnabled && unitWasActive) {
      await runCommand('/usr/bin/systemctl', ['disable', API_REPLICA_UNIT]).catch(() => undefined)
    }
    if (!currentService) {
      await io.rm(paths.unitTarget, { force: true }).catch(() => undefined)
      await runCommand('/usr/bin/systemctl', ['daemon-reload']).catch(() => undefined)
    }
    throw new Error(`GPTMD scale-out setup failed and prior configuration was restored${backups.length ? `; backups: ${backups.join(', ')}` : ''}. ${error.message}`, { cause: error })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === pathToFileURL(process.argv[1]).href) {
  configureLiveScaleout().catch((error) => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
}
