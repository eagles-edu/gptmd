import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertGoogleOAuthRedirect, verifyLiveOAuthAuthorize } from '../../scripts/verify-live-oauth.mjs'
import { assertLiveBrowserOAuthRedirect, assertLiveHomeResponse } from '../../scripts/verify-live-browser.mjs'
import { API_REPLICA_UNIT, liveDeploymentUnits, parseUpstreamPort, restartLiveServices, waitForReady } from '../../scripts/live-scaleout.mjs'
import { configureLiveScaleout } from '../../scripts/configure-live-scaleout.mjs'

describe('live API scale-out deployment contract', () => {
  async function scaleoutFixture() {
    const root = await mkdtemp(join(tmpdir(), 'gptmd-scaleout-test-'))
    const paths = {
      unitTarget: join(root, 'systemd', API_REPLICA_UNIT),
      upstreamTarget: join(root, 'nginx', 'conf.d', 'gptmd-live-api-upstream.conf'),
      locationsTarget: join(root, 'nginx', 'snippets', 'gptmd-live-locations.conf'),
      nginxConfig: join(root, 'nginx.conf'),
      nginxVhost: join(root, 'sites', 'obgyn.conf')
    }
    await mkdir(join(root, 'nginx', 'conf.d'), { recursive: true })
    await mkdir(join(root, 'nginx', 'snippets'), { recursive: true })
    await mkdir(join(root, 'sites'), { recursive: true })
    await writeFile(paths.nginxConfig, 'http { include /etc/nginx/conf.d/*.conf; }')
    await writeFile(paths.nginxVhost, `server_name obgyn.eaglesvn.club www.obgyn.eaglesvn.club;\n# GPTMD live test app routing\ninclude ${paths.locationsTarget};\n`)
    await writeFile(paths.upstreamTarget, 'previous upstream configuration\n')
    await writeFile(paths.locationsTarget, 'previous locations configuration\n')
    return { root, paths }
  }

  function scaleoutCommandMock({ failFirstNginxReload = false, events = [] as string[] } = {}) {
    const calls: Array<{ command: string; args: string[] }> = []
    let enabled = false
    let active = false
    let reloadCount = 0
    let curlCount = 0
    return {
      calls,
      get active() { return active },
      async runCommand(command: string, args: string[]) {
        calls.push({ command, args })
        if (command === '/usr/bin/systemctl' && args[0] === 'reload' && args[1] === 'nginx') events.push('reload:nginx')
        if (command === '/usr/bin/curl') events.push('probe:nginx-ingress')
        if (command === '/usr/bin/systemctl' && args[0] === 'is-enabled') {
          if (!enabled) throw new Error('unit is not enabled')
          return { stdout: 'enabled' }
        }
        if (command === '/usr/bin/systemctl' && args[0] === 'is-active') {
          if (!active) throw new Error('unit is not active')
          return { stdout: 'active' }
        }
        if (command === '/usr/bin/systemctl' && args[0] === 'enable' && args.includes('--now')) {
          enabled = true
          active = true
        }
        if (command === '/usr/bin/systemctl' && args[0] === 'disable' && args.includes('--now')) {
          enabled = false
          active = false
        }
        if (command === '/usr/bin/systemctl' && args[0] === 'stop') active = false
        if (command === '/usr/bin/systemctl' && args[0] === 'reload' && args[1] === 'nginx') {
          reloadCount += 1
          if (failFirstNginxReload && reloadCount === 1) throw new Error('simulated reload failure')
        }
        if (command === '/usr/bin/curl') {
          const port = curlCount++ % 2 === 0 ? 4100 : 4101
          return { stdout: `HTTP/1.1 200 OK\r\nX-GPTMD-API-Upstream: 127.0.0.1:${port}\r\n` }
        }
        return { stdout: '' }
      }
    }
  }

  it('keeps one API by default and includes the replica whenever its unit is installed', () => {
    expect(liveDeploymentUnits(false)).toEqual([
      'gptmd-live-web.service', 'gptmd-live-api.service', 'gptmd-live-worker.service'
    ])
    expect(liveDeploymentUnits(true)).toEqual([
      'gptmd-live-web.service', 'gptmd-live-api.service', API_REPLICA_UNIT, 'gptmd-live-worker.service'
    ])
  })

  it('accepts only a loopback upstream diagnostic for either configured API port', () => {
    expect(parseUpstreamPort('HTTP/1.1 200 OK\r\nX-GPTMD-API-Upstream: 127.0.0.1:4100\r\n')).toBe(4100)
    expect(parseUpstreamPort('X-GPTMD-API-Upstream: 127.0.0.1:4101')).toBe(4101)
    expect(parseUpstreamPort('X-GPTMD-API-Upstream: 10.0.0.5:4101')).toBeNull()
    expect(parseUpstreamPort('HTTP/1.1 200 OK\r\n')).toBeNull()
  })

  it('waits for positive API readiness and reports the final failing status', async () => {
    let calls = 0
    const sleep = async () => {}
    await expect(waitForReady('http://127.0.0.1:4101/readyz', {
      fetchImpl: async () => ({ ok: ++calls === 2, status: calls === 2 ? 200 : 503 }) as Response,
      sleep,
      timeoutMs: 50,
      intervalMs: 1
    })).resolves.toMatchObject({ status: 200 })
    await expect(waitForReady('http://127.0.0.1:4101/readyz', {
      fetchImpl: async () => ({ ok: false, status: 503 }) as Response,
      sleep,
      timeoutMs: 1,
      intervalMs: 1
    })).rejects.toThrow('API readiness failed for http://127.0.0.1:4101/readyz (503).')
  })

  it('restarts API replicas one at a time and waits for each before moving on', async () => {
    const events: string[] = []
    await restartLiveServices({
      runCommand: async (units) => { events.push(`restart:${units.join(',')}`) },
      waitFor: async (_url, label) => { events.push(`ready:${label}`) },
      replicaInstalled: true
    })
    expect(events).toEqual([
      'restart:gptmd-live-api.service', 'ready:GPTMD API',
      `restart:${API_REPLICA_UNIT}`, 'ready:GPTMD API replica',
      'restart:gptmd-live-web.service,gptmd-live-worker.service', 'ready:GPTMD web service'
    ])
  })

  it('enables the replica before switching Nginx and proves both loopback backends', async () => {
    const fixture = await scaleoutFixture()
    const events: string[] = []
    const commands = scaleoutCommandMock({ events })
    const messages: string[] = []
    try {
      await configureLiveScaleout({
        uid: 0,
        projectRoot: process.cwd(),
        paths: fixture.paths,
        runCommand: commands.runCommand,
        fetchImpl: async (input) => {
          events.push(`ready:${input.toString()}`)
          return { ok: true, status: 200 } as Response
        },
        sleep: async () => {},
        clock: () => new Date('2026-12-19T12:00:00.000Z'),
        writeOutput: (message: string) => { messages.push(message) }
      })

      const enableIndex = commands.calls.findIndex(({ command, args }) =>
        command === '/usr/bin/systemctl' && args[0] === 'enable' && args.includes('--now'))
      const reloadIndex = commands.calls.findIndex(({ command, args }) =>
        command === '/usr/bin/systemctl' && args[0] === 'reload' && args[1] === 'nginx')
      expect(enableIndex).toBeGreaterThan(-1)
      expect(reloadIndex).toBeGreaterThan(enableIndex)
      expect(events.indexOf('ready:http://127.0.0.1:4101/readyz'))
        .toBeLessThan(events.indexOf('reload:nginx'))
      expect(events.indexOf('reload:nginx')).toBeLessThan(events.indexOf('probe:nginx-ingress'))
      expect(commands.calls.filter(({ command }) => command === '/usr/bin/curl')).toHaveLength(2)
      expect(commands.active).toBe(true)
      expect(await readFile(fixture.paths.upstreamTarget, 'utf8')).toBe(await readFile('ops/nginx/gptmd-live-api-upstream.conf', 'utf8'))
      expect(await readFile(fixture.paths.locationsTarget, 'utf8')).toBe(await readFile('ops/nginx/gptmd-live-locations.conf', 'utf8'))
      expect(messages.join('')).toContain('probes reached API ports 4100 and 4101')
      expect((await readdir(join(fixture.root, 'nginx', 'conf.d'))).some((name) => name.includes('.pre-gptmd-scaleout-'))).toBe(true)
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  it('restores previous Nginx files and stops a newly started replica when reload fails', async () => {
    const fixture = await scaleoutFixture()
    const commands = scaleoutCommandMock({ failFirstNginxReload: true })
    try {
      await expect(configureLiveScaleout({
        uid: 0,
        projectRoot: process.cwd(),
        paths: fixture.paths,
        runCommand: commands.runCommand,
        fetchImpl: async () => ({ ok: true, status: 200 }) as Response,
        sleep: async () => {},
        clock: () => new Date('2026-12-19T12:00:00.000Z'),
        writeOutput: () => {}
      })).rejects.toThrow('prior configuration was restored')

      expect(await readFile(fixture.paths.upstreamTarget, 'utf8')).toBe('previous upstream configuration\n')
      expect(await readFile(fixture.paths.locationsTarget, 'utf8')).toBe('previous locations configuration\n')
      await expect(readFile(fixture.paths.unitTarget, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
      expect(commands.active).toBe(false)
      expect(commands.calls.some(({ command, args }) =>
        command === '/usr/bin/systemctl' && args[0] === 'disable' && args.includes('--now'))).toBe(true)
      expect(commands.calls.filter(({ command, args }) =>
        command === '/usr/bin/systemctl' && args[0] === 'reload' && args[1] === 'nginx')).toHaveLength(2)
    } finally {
      await rm(fixture.root, { recursive: true, force: true })
    }
  })

  it('keeps replica provisioning opt-in and routes only after both loopback APIs are ready', async () => {
    const [provision, deployment, locations, upstream, unit, manifest, runbook] = await Promise.all([
      readFile('scripts/configure-live-scaleout.mjs', 'utf8'),
      readFile('scripts/deploy-live.mjs', 'utf8'),
      readFile('ops/nginx/gptmd-live-locations.conf', 'utf8'),
      readFile('ops/nginx/gptmd-live-api-upstream.conf', 'utf8'),
      readFile('ops/systemd/gptmd-live-api-replica.service', 'utf8'),
      readFile('package.json', 'utf8'),
      readFile('docs/api-scale-out.md', 'utf8')
    ])

    expect(manifest).toContain('"configure:live-scaleout": "sudo node scripts/configure-live-scaleout.mjs"')
    expect(provision).toContain("`${host}:443:127.0.0.1`")
    expect(provision).toContain("['disable', '--now', API_REPLICA_UNIT]")
    expect(provision).toContain("await runCommand('/usr/sbin/nginx', ['-t'])")
    expect(provision).toContain("await runCommand('/usr/bin/systemctl', ['reload', 'nginx'])")

    expect(unit).toContain('Environment=HOST=127.0.0.1')
    expect(unit).toContain('Environment=PORT=4101')
    expect(unit).toContain('EnvironmentFile=/home/eaglesvn/.config/gptmd-live/api.env')
    expect(unit).toContain('LogNamespace=gptmd-live')
    expect(upstream).toContain('server 127.0.0.1:4100 max_fails=2 fail_timeout=10s;')
    expect(upstream).toContain('server 127.0.0.1:4101 max_fails=2 fail_timeout=10s;')
    expect(locations).toContain('proxy_pass http://gptmd_live_api;')
    expect(locations.split('location ^~ /api/ {')[1]?.split('\n}')[0]).not.toContain('add_header')
    expect(locations).toContain('location = /__gptmd/scaleout/readyz {')
    expect(locations).toContain('allow 127.0.0.1;')
    expect(locations).toContain('deny all;')

    expect(deployment).toContain("await run('systemctl', ['show', API_REPLICA_UNIT, '--property=LoadState', '--value'])")
    expect(deployment).toContain('replicaInstalled: services.includes(API_REPLICA_UNIT)')
    expect(deployment.indexOf('const services = await liveServicesForDeployment()'))
      .toBeLessThan(deployment.indexOf('await database.connect()'))
    expect(runbook.indexOf('npm run deploy:live'))
      .toBeLessThan(runbook.indexOf('npm run configure:live-scaleout'))
  })
})

describe('live deployment artifact whitelist', () => {
  it('requires release ownership by the service account and removes shared write access', async () => {
    const deployment = await readFile('scripts/deploy-live.mjs', 'utf8')

    expect(deployment).toContain('async function secureReleaseTree(path)')
    expect(deployment).toContain('info.uid !== process.getuid() || info.gid !== process.getgid()')
    expect(deployment).toContain('info.mode & 0o777 & ~0o022')
    expect(deployment).toContain('await secureReleaseTree(stageRoot)')
  })

  it('canonicalizes the www live-test alias before auth and API origin checks', async () => {
    const locations = await readFile('ops/nginx/gptmd-live-locations.conf', 'utf8')

    expect(locations).toContain('if ($host = www.obgyn.eaglesvn.club) {')
    expect(locations).toContain('return 301 https://obgyn.eaglesvn.club$request_uri;')
  })

  it('makes Nginx the single public emitter for security headers while preserving dynamic CSP', async () => {
    const locations = await readFile('ops/nginx/gptmd-live-locations.conf', 'utf8')
    const policyMap = await readFile('ops/nginx/gptmd-permissions-policy-map.conf', 'utf8')

    for (const header of [
      'Content-Security-Policy',
      'Content-Security-Policy-Report-Only',
      'Permissions-Policy',
      'Referrer-Policy',
      'Strict-Transport-Security',
      'X-Content-Type-Options',
      'X-Frame-Options'
    ]) {
      expect(locations).toContain(`proxy_hide_header ${header};`)
    }

    expect(locations).toContain('add_header Content-Security-Policy $upstream_http_content_security_policy always;')
    expect(locations).toContain('add_header Content-Security-Policy-Report-Only $gptmd_csp_report_only always;')
    expect(policyMap).toContain('map $upstream_http_content_security_policy $gptmd_csp_report_only {')
    expect(policyMap).toContain('upgrade-insecure-requests')
  })

  it('isolates live service logs with persistent size and age bounds', async () => {
    const files = await Promise.all([
      'web', 'api', 'worker'
    ].map((role) => readFile(`ops/systemd/gptmd-live-${role}.service`, 'utf8')))
    const journal = await readFile('ops/systemd/journald@gptmd-live.conf', 'utf8')

    for (const unit of files) expect(unit).toContain('LogNamespace=gptmd-live')
    expect(journal).toContain('Storage=persistent')
    expect(journal).toContain('SystemMaxUse=200M')
    expect(journal).toContain('SystemKeepFree=5G')
    expect(journal).toContain('MaxRetentionSec=30day')
    expect(journal).toContain('ForwardToSyslog=no')
  })

  it('forwards only the trusted Nginx-resolved client IP to live auth and API upstreams', async () => {
    const locations = await readFile('ops/nginx/gptmd-live-locations.conf', 'utf8')

    expect(locations.match(/proxy_set_header X-Forwarded-For \$remote_addr;/g)).toHaveLength(3)
    expect(locations).not.toContain('$proxy_add_x_forwarded_for')
  })

  it('ships the API patient profile catalog in the production image and live sync', async () => {
    const dockerfile = await readFile('ops/Dockerfile.production', 'utf8')
    const sync = await readFile('ops/freefilesync/gptmd-live-api.ffs_batch', 'utf8')

    expect(dockerfile).toContain('COPY --from=api-build --chown=node:node /workspace/services/api/catalog ./catalog')
    expect(dockerfile).toContain('COPY --chown=node:node educator-input/obgyn-disorders.reference.diagnostics-tests-cleaned.json ./catalog/obgyn-disorders.reference.json')
    expect(sync).toContain('<Item>\\catalog\\</Item>')
    expect(sync).toContain('<Item>\\dist\\</Item>')
    expect(sync).toContain('<Item>\\migrations\\</Item>')
    expect(sync).toContain('<Item>\\package.json</Item>')
    expect(sync).toContain('<Item>\\package-lock.json</Item>')
    expect(sync).not.toContain('<Item>*</Item>')
    expect(sync).toContain('<Item>\\src\\</Item>')
    expect(sync).toContain('<Item>\\node_modules\\</Item>')

    const deployment = await readFile('scripts/deploy-live.mjs', 'utf8')
    expect(deployment).toContain('educator-input/obgyn-disorders.reference.diagnostics-tests-cleaned.json')
    expect(deployment).toContain("catalog/obgyn-disorders.reference.json")
  })

  it('checks origin and public OAuth before syncing a live release', async () => {
    const deployment = await readFile('scripts/deploy-live.mjs', 'utf8')

    expect(deployment.indexOf('await verifyLiveOAuthAuthorize()')).toBeGreaterThanOrEqual(0)
    expect(deployment.indexOf('await verifyLiveOAuthAuthorize()'))
      .toBeLessThan(deployment.indexOf('for (const job of batchJobs)'))
    expect(deployment.indexOf('await verifyLiveBrowserRoutes()'))
      .toBeLessThan(deployment.indexOf('for (const job of batchJobs)'))
  })

  it('allows production API dependency installation enough time to finish', async () => {
    const deployment = await readFile('scripts/deploy-live.mjs', 'utf8')

    expect(deployment).toMatch(/await run\('npm', \['ci', '--omit=dev', '--no-audit', '--no-fund'\], \{\s*cwd: apiStage,\s*timeout: 600_000\s*\}\)/)
  })
})

describe('live OAuth preflight', () => {
  it('accepts only a Google redirect with the exact registered callback', () => {
    assertGoogleOAuthRedirect(
      '302',
      'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fobgyn.eaglesvn.club%2Fauth%2Fv1%2Fcallback&state=must-not-be-logged'
    )
  })

  it('rejects the former User-Agent 403 and wrong callback without exposing OAuth state', () => {
    expect(() => assertGoogleOAuthRedirect('403', 'https://obgyn.eaglesvn.club/forbidden?state=secret'))
      .toThrow('expected HTTP 302 to Google')
    expect(() => assertGoogleOAuthRedirect(
      '302',
      'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fobgyn.eaglesvn.club%2Fauth%2Fv1%2Fcallback2&state=secret'
    )).toThrow('redirect_uri=https://obgyn.eaglesvn.club/auth/v1/callback')
  })

  it('probes local origin and public ingress with the affected curl User-Agent', async () => {
    const calls: Array<{ command: string; args: string[] }> = []
    const execute = async (command: string, args: string[]) => {
      calls.push({ command, args })
      return {
        stdout: '302\nhttps://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fobgyn.eaglesvn.club%2Fauth%2Fv1%2Fcallback&state=secret'
      }
    }

    await verifyLiveOAuthAuthorize(execute)

    expect(calls).toHaveLength(2)
    expect(calls[0]?.args).toContain('obgyn.eaglesvn.club:443:127.0.0.1')
    for (const call of calls) {
      expect(call.command).toBe('curl')
      expect(call.args).toContain('curl/8.5.0')
      expect(call.args.at(-1)).toBe('https://obgyn.eaglesvn.club/auth/v1/authorize?provider=google')
    }
  })

  it('rejects browser 403s, blocked pages, console errors, and incorrect OAuth callbacks', () => {
    expect(() => assertLiveHomeResponse(403, '403 | Forbidden', false, [])).toThrow('expected the GPTpatient home page')
    expect(() => assertLiveHomeResponse(200, 'Home | GPTpatient', true, ['console'])).toThrow('console or page errors')
    expect(() => assertLiveBrowserOAuthRedirect(
      302,
      'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fobgyn.eaglesvn.club%2Fauth%2Fv1%2Fcallback2'
    )).toThrow('redirect_uri=https://obgyn.eaglesvn.club/auth/v1/callback')
    expect(() => assertLiveBrowserOAuthRedirect(403, 'https://obgyn.eaglesvn.club/forbidden'))
      .toThrow('expected HTTP 302 to Google')
    expect(() => assertLiveHomeResponse(200, 'Home | GPTpatient', true, [])).not.toThrow()
    expect(() => assertLiveBrowserOAuthRedirect(
      302,
      'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fobgyn.eaglesvn.club%2Fauth%2Fv1%2Fcallback'
    )).not.toThrow()
  })
})
