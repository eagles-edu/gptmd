# diagnose & report on

1. reclaimable disk space,
2. proper setup sans unnecessary plugins,
3. complete evaluation of curatormd v2 in gptmd repo

┊ I’ll treat this as a read-only assessment: disk reclamation, Hermes setup/plugin footprint, and CuratorMD V2 completeness in the GPTMD repo. I’ll first load the relevant local guidance, then inspect live disk/repo state and report evidence without pruning or changing configuration.

```text
└─ ▾ Tool calls (8)
   ├─ ● Exec Command("/bin/bash -lc 'git status --short --branch; git -C hermes-agent…") (0.9s)
   ├─ ● Skill View("codebase-inspection") (0.7s)
   ├─ ● Skill View("curator-v2/curator-intake") (0.7s)
   ├─ ● Skill View("hermes-agent") (0.7s)
   ├─ ● Exec Command("/bin/bash -lc "sed -n '48,95p' /home/eaglesvn/.codex/memories/M…") (0.0s)
   ├─ ● Skill View("hermes-agent → references/local-cleanup.md") (0.3s)
   ├─ ● Skill View("hermes-agent → references/configuration.md") (0.3s)
   └─ ● Skill View("hermes-agent → references/desktop-plugins.md") (0.6s)
```

┊ The Hermes checkout is intentionally dirty in the disk-cleanup plugin and Curator-related code, so I’m preserving it. I’m checking disk consumers and profile plugin/config state separately from the GPTMD Curator source/config; this is assessment only, with no cleanup or plugin changes.

```text
└─ ▾ Tool calls (7)
   ├─ ● Exec Command("/bin/bash -lc "ps -eo pid,etime,comm,args --sort=-%mem | rg -i …") (0.2s)
   ├─ ● Exec Command("/bin/bash -lc "rg --files /home/eaglesvn/dockerz/gptmd | rg '("…") (0.1s)
   ├─ ● Exec Command("/bin/bash -lc "find /home/eaglesvn/.hermes/profiles/gptmd-codin…") (0.2s)
   ├─ ● Exec Command("/bin/bash -lc 'ls -la /home/eaglesvn/dockerz/gptmd; git -C /hom…") (0.2s)
   ├─ ● Exec Command("/bin/bash -lc '/home/eaglesvn/.hermes/hermes-agent/.venv/bin/he…") (5.5s)
   ├─ ● Exec Command("/bin/bash -lc 'df -hT / /home/eaglesvn/.hermes; du -xhd1 /home/…") (9.6s)
   ├─ ● Exec Command("/bin/bash -lc "sed -n '1,220p' /home/eaglesvn/dockerz/gptmd/AGE…") (0.2s)
   ├─ ● Exec Command("/bin/bash -lc "git -C /home/eaglesvn/dockerz/curatormd-v2.0 sta…") (0.8s)
   ├─ ● Exec Command("/bin/bash -lc "sed -n '1,200p' /home/eaglesvn/dockerz/gptmd/per…") (1.2s)
   ├─ ● Exec Command("/bin/bash -lc "python - <<'PY' import yaml p='/home/eaglesvn/.h…") (1.2s)
   ├─ ● Exec Command("/bin/bash -lc '/home/eaglesvn/.hermes/hermes-agent/.venv/bin/he…") (2.4s)
   ├─ ● Exec Command("/bin/bash -lc 'du -xhd2 /home/eaglesvn/.hermes/installs /home/e…") (2.7s)
   ├─ ● Exec Command("/bin/bash -lc "sed -n '1,240p' /home/eaglesvn/dockerz/gptmd/doc…") (0.1s)
   ├─ ● Exec Command("/bin/bash -lc "python3 - <<'PY' import sys sys.path.insert(0,'/…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc "rg -n -i 'curator|curatormd|gptmd-coding|mcpServ…") (3.1s)
   ├─ ● Exec Command("/bin/bash -lc 'du -xhd2 /home/eaglesvn/.hermes/installs /home/e…") (3.2s)
   ├─ ● Exec Command("/bin/bash -lc 'HERMES=/home/eaglesvn/.hermes/hermes-agent/.venv…") (23.2s)
   ├─ ● Exec Command("/bin/bash -lc "find /home/eaglesvn/.hermes/profiles/gptmd-codin…") (0.1s)
   ├─ ● Exec Command("/bin/bash -lc 'git -C /home/eaglesvn/dockerz/gptmd diff --stat;…") (0.3s)
   ├─ ● Exec Command("/bin/bash -lc "/home/eaglesvn/.hermes/hermes-agent/.venv/bin/py…") (0.3s)
   ├─ ● Exec Command("/bin/bash -lc '/home/eaglesvn/.hermes/hermes-agent/.venv/bin/he…") (0.3s)
   ├─ ● Exec Command("/bin/bash -lc '/home/eaglesvn/.hermes/hermes-agent/.venv/bin/he…") (4.2s)
   └─ ● Exec Command("/bin/bash -lc '/home/eaglesvn/.hermes/hermes-agent/.venv/bin/he…") (12.4s)
```

┊ The disk is 85% used (9.3 GiB free). Hermes itself accounts for about 11 GiB, mostly managed installs (5.7 GiB), tools (1.7 GiB), and uv cache (0.77 GiB); I’m distinguishing truly prunable data from retained runtimes now. GPTMD’s Curator V2 state is ignored runtime data, and its integration checklist currently has no evidence adapters configured.

```text
└─ ▾ Tool calls (14)
   ├─ ● 🔎 Searching tools · {'query' │ └─ 'Curator V2 project health read-only projec… (0.7s)
   ├─ ● 🔎 Searching tools · project_health (0.4s)
   ├─ ● 📖 Reading tool details · 5 tools (0.3s)
   ├─ ● 🔌 Curator V2 · project health
   ├─ ● 🔌 Curator V2 · goal list
   ├─ ● 🔌 Curator V2 · event queue status
   ├─ ● 🔌 Curator V2 · project queue snapshot
   ├─ ● 🔌 Curator V2 · project activity status (0.3s)
   ├─ ● 🔌 Curator V2 · project health (0.9s)
   ├─ ● 🔌 Curator V2 · goal list (0.5s)
   ├─ ● 🔌 Curator V2 · event queue status (0.3s)
   ├─ ● 🔌 Curator V2 · project queue snapshot (0.1s)
   ├─ ● 🔌 Curator V2 · project activity status (0.1s)
   ├─ ● Exec Command("/bin/bash -lc '/home/eaglesvn/.hermes/tools/uv-0.12.3-linux-x64…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc "nl -ba /home/eaglesvn/dockerz/gptmd/.curatormd-v…") (0.1s)
   ├─ ● Exec Command("/bin/bash -lc "cd /home/eaglesvn/dockerz/gptmd && node -<<'JS'…") (0.3s)
   ├─ ● Exec Command("/bin/bash -lc 'du -xhd1 /var /opt /tmp 2>/dev/null | sort -h; d…") (0.7s)
   ├─ ● Exec Command("/bin/bash -lc 'HERMES_HOME=/home/eaglesvn/.hermes/profiles/gptm…") (7.5s)
   ├─ ● Exec Command("/bin/bash -lc "rg -n -C 5 'curator_v2|curatormd_v2|plugins:|git…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc "rg -n -i 'curator.?v2|curatormd.?v2|profile-and-…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc 'git -C /home/eaglesvn/.hermes/hermes-agent statu…") (0.4s)
   └─ ● Exec Command("/bin/bash -lc 'du -xhd1 /home/eaglesvn/.cache /home/eaglesvn/.c…") (1.9s)
```

┊ The live GPTMD bridge is responding, but the overall integration is not complete: the tracked goal is still active with its only criterion open, and the latest project-health result is unknown (database observation complete; purge scheduler and alert delivery remain unobserved). I’m checking one profile-level inconsistency before I finalize the report: the enabled MCP alias differs from the lifecycle hook’s allowlist alias.

```text
└─ ▾ Tool calls (8)
   ├─ ● Exec Command("/bin/bash -lc "find /home/eaglesvn/.hermes/profiles/gptmd-codin…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc "nl -ba /home/eaglesvn/.hermes/profiles/gptmd-cod…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc "rg -n 'mcp_allowlist|curator.?v2|server_name|too…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc "sed -n '1,240p' /home/eaglesvn/.hermes/profiles/…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc "sed -n '190,255p' /home/eaglesvn/.hermes/hermes-…") (0.0s)
   ├─ ● Exec Command("/bin/bash -lc "rg -n 'mcp_allowlist|allowlist.*server|mcp.*allo…") (0.9s)
   ├─ ● Exec Command("/bin/bash -lc "nl -ba /home/eaglesvn/.codex/memories/MEMORY.md …") (0.0s)
   └─ ● Exec Command("/bin/bash -lc "nl -ba /home/eaglesvn/.codex/memories/MEMORY.md …") (0.0s)
```

┊ 1. Disk space

The root filesystem is 60 GiB total, 51 GiB used, 9.3 GiB free (85%). Inodes are only 6% used.

• Best cache candidate: Hermes uv cache is 771 MiB. That is the cache’s size, not a guaranteed reclaim amount; a supported uv cache prune may reclaim less. No cleanup was run. • Hermes managed installs use 5.7 GiB and tools 1.7 GiB. hermes pm doctor passed, but hermes pm gc has no dry-run option, so I can’t quantify safe GC savings without running it. • Preserve the 1.8 GiB Hermes source checkout: it is the active Curator V2 project root and has pre-existing modifications. GPTMD’s 641 MiB node_modules is rebuildable but needed for project work. • Other large, unclassified areas include Codex worktrees (1.9 GiB), Chrome/Copilot caches, and /var/lib. /tmp is only 4.8 MiB, with no hermes-* probe roots found. Docker usage could not be measured because the Docker socket denied access.

Assessment: there is a clear cache-prune candidate, but no verified total reclaim estimate yet. Don’t delete managed installs, worktrees, profiles, logs, or runtime data based on size alone.

1. Hermes setup and plugins

The gptmd-coding profile config check reports version 53. Its only enabled profile plugin is github-copilot; Hermes warns that this plugin is inactive because this core already bundles Copilot. It is a reasonable redundant-plugin removal candidate, but accounts for only about 0.5 MiB. Other global plugins are outside this profile and shouldn’t be removed without checking their consumers.

There are two Curator MCP entries in the profile: curator_v2 is enabled while curatormd_v2 is disabled. Both point to GPTMD and pass --allow-write and --allow-review. However, the lifecycle hook calls curatormd_v2 and its allowlist names that alias. This mismatch risks leaving the hook unable to call the enabled server. The integration plan calls for one curatormd_v2 route and says to omit review access. See the profile MCP config, hook handler, and integration plan.

1. CuratorMD V2 in GPTMD

The deferred bridge returned data for project gptmd and showed a complete database observation. The queue is empty: 66 receipts processed, zero received/failed/quarantined/claimed events, and the latest event was Dec 2. But the integration is not complete:

• The sole integration goal remains active; its criterion is open with no verification facts. • The Dec 9 health read is unknown, not healthy: purge_scheduler and alert_delivery are unknown. Other reported dependencies were healthy. • The lifecycle hook’s server alias mismatch remains unresolved, and I did not emit a test event. The successful reads prove the bridge/read path, not durable hook delivery. • GPTMD’s Curator config has evidence.adapters = [], so it has no configured evidence adapters for criterion verification.

Next steps: consolidate to one MCP alias matching the hook allowlist, remove the out-of-scope review flag, then verify a real lifecycle event receipt and fresh health read before claiming completion. No cleanup, config edits, or tests were performed. Pre-existing edits in the Hermes and CuratorMD source checkouts were preserved.

---

## Status report — 2026-12-09 (Asia/Ho_Chi_Minh)

This update supersedes the earlier status snapshots above. Those snapshots are retained as history; their disk figures and pre-fix configuration descriptions are not current.

Owner key: **YOU** = Codex assistant; **ME** = user; **HERMES** = Hermes runtime.

### Disk reclamation — **blocked**

- **Verified:** Root filesystem is 90% used with 6.4 GiB available. The configured Hermes uv cache is 771 MiB at `/home/eaglesvn/.hermes/cache/uv`; the separate default uv cache is 967 MiB at `/home/eaglesvn/.cache/uv`.
- **Blocker:** The earlier safe prune targeted the default cache, waited for active uv processes, and reclaimed no space. The configured Hermes cache has not been pruned. Do not force-prune a cache in use.
- **Owners / next actions:** **ME** chooses a maintenance window when relevant MCP processes can be idle. **HERMES/Codex** releases those uv processes normally. **YOU** runs `uv cache prune --cache-dir /home/eaglesvn/.hermes/cache/uv` after they exit and records before/after measurements.

### Saved Hermes and Codex configuration — **verified**

- **Verified:** The Hermes profile has one enabled `curatormd_v2` route, `--allow-write`, no `--allow-review`, and an empty enabled-plugin list. The hook allowlist uses `curatormd_v2`. The Hermes-managed Codex config has the same single route and exactly one generated `--allow-codex-app-server-context` flag.
- **Limit:** Hermes still prints a Copilot notice because its core bundles Copilot; the profile itself enables no Copilot plugin. The migration wrote the MCP config, though its optional `plugin/list` discovery query timed out.
- **Owners / next actions:** **YOU** completed the profile edit and managed migration. No further config edit is needed. **HERMES** loads this saved configuration in a fresh runtime.

### Running MCP process adoption — **blocked**

- **Verified:** The latest process check still found GPTMD MCP processes launched with `--allow-review`, including a process started after the config migration. Saved settings and running process state therefore differ.
- **Blocker:** Reloading or restarting the active Codex/Hermes session may interrupt current work.
- **Owners / next actions:** **ME** chooses the reload window. **HERMES** restarts or reloads the `gptmd-coding` runtime then. **YOU** checks that every replacement GPTMD MCP process has no `--allow-review` and the intended context flag.

### Curator lifecycle delivery and health — **blocked**

- **Verified:** The saved hook and MCP aliases now match. A durable lifecycle event receipt has not been verified; the recent direct probe lacked trusted Hermes profile context. The last health snapshot reported `purge_scheduler` and `alert_delivery` as unknown, and health has not been refreshed since the config repair.
- **Owners / next actions:** **ME** opens or authorizes the trusted `gptmd-coding` runtime after reload. **HERMES** supplies host context and delivers a bounded lifecycle event. **YOU** verifies its exact durable receipt and obtains a fresh project-health result before calling the integration complete.

No goal completion or project-data cleanup is claimed in this report.
