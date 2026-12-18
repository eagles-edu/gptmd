#!/usr/bin/env python3
"""Read-only end-to-end diagnostics for GPTMD's Curator V2 integration."""

from __future__ import annotations

import hashlib
import json
import os
import pwd
import re
import sqlite3
import subprocess
import tomllib
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
GOAL_ID = "gptmd-curator-v2-integration-20261125"
PROJECT_ID = "gptmd"
PROFILES = ("gptmd-coding", "gptmd-coding-fresh")
HERMES = Path("/home/eaglesvn/.hermes/hermes-agent/.venv/bin/hermes")
GIT = Path("/usr/bin/git")
HERMES_SOURCE_HOOK = Path(
    "/home/eaglesvn/.hermes/hermes-agent/integrations/curatormd-v2-hook"
)
PROFILE_ROOT = Path("/home/eaglesvn/.hermes/profiles")
V2_DATABASE = Path("/home/eaglesvn/.hermes/curatormd-v2/global.sqlite3")
CODEX_PLUGIN_ROOT = Path("/home/eaglesvn/.codex/plugins/cache/curator-v2-local/curator-v2")
INBOX = ROOT / ".curatormd" / "native-inbox"


class DiagnosticFailure(RuntimeError):
    """One bounded integration check failed with a user-readable reason."""


def _command(args: list[str], *, timeout: int = 35) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(
            args,
            cwd=ROOT,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=_command_environment(),
            text=True,
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise DiagnosticFailure(
            f"command unavailable or timed out ({type(exc).__name__})"
        ) from None
    if result.returncode:
        raise DiagnosticFailure(f"command exited {result.returncode}")
    return result


def _command_environment() -> dict[str, str]:
    """Supply only the local Hermes profile and existing user-bus context."""
    environment = dict(os.environ)
    profile_home = environment.get("HOME") or pwd.getpwuid(os.getuid()).pw_dir
    environment["HOME"] = profile_home
    environment.setdefault("HERMES_HOME", str(Path(profile_home) / ".hermes"))
    path_entries = environment.get("PATH", "").split(":")
    for entry in ("/usr/bin", "/bin"):
        if entry not in path_entries:
            path_entries.append(entry)
    environment["PATH"] = ":".join(filter(None, path_entries))

    runtime_dir = Path(f"/run/user/{os.getuid()}")
    bus_socket = runtime_dir / "bus"
    if runtime_dir.is_dir() and bus_socket.is_socket():
        environment["XDG_RUNTIME_DIR"] = str(runtime_dir)
        environment["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={bus_socket}"
    return environment


def _worktree_snapshot() -> str:
    """Fingerprint dirty Git state and ignored V1 inbox bytes without printing them."""
    digest = hashlib.sha256()
    status = _command(
        [str(GIT), "status", "--porcelain=v1", "-z", "--untracked-files=all"],
        timeout=15,
    ).stdout.encode()
    diff = _command([str(GIT), "diff", "--binary", "HEAD"], timeout=20).stdout.encode()
    digest.update(status)
    digest.update(hashlib.sha256(diff).digest())
    untracked = _command(
        [str(GIT), "ls-files", "--others", "--exclude-standard", "-z"], timeout=15
    )
    for name in sorted(filter(None, untracked.stdout.split("\0"))):
        path = ROOT / name
        if path.is_file() and not path.is_symlink():
            digest.update(name.encode())
            digest.update(hashlib.sha256(path.read_bytes()).digest())
        else:
            digest.update(f"unsafe-untracked:{name}".encode())
    if INBOX.exists():
        for path in sorted(INBOX.iterdir()):
            if path.is_symlink() or not path.is_file():
                digest.update(f"unsafe:{path.name}".encode())
                continue
            digest.update(path.name.encode())
            digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def _check_active_binding_inventory() -> str:
    """Inspect every current Hermes profile config for GPTMD-bound MCP routes."""
    discovered: list[tuple[str, set[str]]] = []
    try:
        profile_dirs = sorted(path for path in PROFILE_ROOT.iterdir() if path.is_dir())
    except OSError:
        raise DiagnosticFailure("Hermes profile inventory is unavailable") from None

    for profile_dir in profile_dirs:
        config_path = profile_dir / "config.yaml"
        if not config_path.is_file():
            continue
        try:
            config = config_path.read_text(encoding="utf-8")
        except OSError:
            raise DiagnosticFailure(
                f"current profile config is unreadable: {profile_dir.name}"
            ) from None

        # The direct-child config.yaml is the current profile configuration;
        # backups and state snapshots are deliberately not included.
        if str(ROOT) not in config:
            continue
        server_block = config.split("mcp_servers:", 1)[-1].split("\nhooks:", 1)[0]
        aliases = set(re.findall(r"(?m)^  ([A-Za-z0-9_-]+):\s*$", server_block))
        if "curatormd_v2" not in aliases:
            raise DiagnosticFailure(
                f"GPTMD-bound profile {profile_dir.name} has no curatormd_v2 route"
            )
        if "curator_v2" in aliases:
            raise DiagnosticFailure(
                f"GPTMD-bound profile {profile_dir.name} still enables legacy curator_v2"
            )
        discovered.append((profile_dir.name, aliases))

    names = {name for name, _ in discovered}
    if not set(PROFILES).issubset(names):
        missing = ", ".join(sorted(set(PROFILES) - names))
        raise DiagnosticFailure(
            f"expected GPTMD profiles are missing from the binding inventory: {missing}"
        )
    return f"all {len(discovered)} current GPTMD-bound profile configs use curatormd_v2 only"


def _check_profile(profile: str) -> str:
    profile_dir = PROFILE_ROOT / profile
    config_path = profile_dir / "config.yaml"
    hook_path = profile_dir / "hooks" / "curator-v2" / "handler.py"
    try:
        config = config_path.read_text(encoding="utf-8")
        hook = hook_path.read_text(encoding="utf-8")
    except OSError:
        raise DiagnosticFailure(f"profile {profile} config or hook is unavailable") from None

    servers = config.split("mcp_servers:", 1)[-1].split("\nhooks:", 1)[0]
    if not re.search(r"(?m)^  curatormd_v2:\s*$", servers):
        raise DiagnosticFailure(f"profile {profile} lacks the canonical Curator server")
    if re.search(r"(?m)^  curator_v2:\s*$", servers):
        raise DiagnosticFailure(f"profile {profile} still enables the legacy server alias")
    hook_config = config.split("hooks:", 1)[-1]
    if not re.search(r"(?m)^\s+- curatormd_v2\s*$", hook_config):
        raise DiagnosticFailure(f"profile {profile} hook allowlist does not match its server")
    if 'MCP_SERVER = "curatormd_v2"' not in hook:
        raise DiagnosticFailure(f"profile {profile} installed hook uses the wrong server")

    listed = _command([str(HERMES), "--profile", profile, "mcp", "list"], timeout=30)
    if not re.search(r"(?m)^\s*curatormd_v2\s+.*✓ enabled\s*$", listed.stdout):
        raise DiagnosticFailure(f"Hermes does not list curatormd_v2 enabled for {profile}")
    if re.search(r"(?m)^\s*curator_v2\s+", listed.stdout):
        raise DiagnosticFailure(f"Hermes lists the legacy server alias for {profile}")

    probe = _command(
        [str(HERMES), "--profile", profile, "mcp", "test", "curatormd_v2",
         "--probe-curator-status", "--json"],
        timeout=40,
    )
    try:
        result = json.loads(probe.stdout)
        health = result["health"]
        dependencies = health["dependencies"]
    except (json.JSONDecodeError, KeyError, TypeError):
        raise DiagnosticFailure(
            f"Hermes returned an incomplete health snapshot for {profile}"
        ) from None
    if result.get("project_id") != PROJECT_ID or health.get("project_id") != PROJECT_ID:
        raise DiagnosticFailure(f"Hermes health is not bound to GPTMD for {profile}")
    healthy_dependencies = sum(
        item.get("status") == "healthy" for item in dependencies
    )
    if len(dependencies) != 7 or healthy_dependencies != 7:
        raise DiagnosticFailure(
            f"GPTMD dependency inventory={healthy_dependencies}/{len(dependencies)} healthy"
        )
    if health.get("status") != "healthy" or health.get("gate_codes") != []:
        raise DiagnosticFailure(
            f"GPTMD health status={health.get('status')}; gates={health.get('gate_codes')}; "
            f"dependencies={healthy_dependencies}/7 healthy"
        )
    return "canonical route; trusted GPTMD health 7/7; no gates"


def _check_plugin() -> str:
    source = ROOT.parent / "curatormd-v2.0" / "integrations" / "codex-plugin"
    try:
        source_manifest = json.loads(
            (source / "plugin.json").read_text(encoding="utf-8")
        )
        source_mcp = (source / "mcp.json").read_bytes()
        version = source_manifest["version"]
        installed = CODEX_PLUGIN_ROOT / version
        installed_manifest = (installed / "plugin.json").read_bytes()
        installed_mcp = (installed / "mcp.json").read_bytes()
        config = json.loads(source_mcp)
        args = config["mcpServers"]["codex-intake"]["args"]
    except (OSError, KeyError, TypeError, json.JSONDecodeError):
        raise DiagnosticFailure("source or installed Codex plugin manifest is invalid") from None
    if installed_manifest != (source / "plugin.json").read_bytes() or installed_mcp != source_mcp:
        raise DiagnosticFailure("installed Codex plugin does not match the source manifests")
    if "--allow-write" not in args or "--allow-purge-retry" in args:
        raise DiagnosticFailure("Codex plugin default route has unexpected permissions")
    return f"version {version}; installed manifests match; no default purge retry"


def _check_hook_template() -> str:
    try:
        handler = (HERMES_SOURCE_HOOK / "handler.py").read_text(encoding="utf-8")
        readme = (HERMES_SOURCE_HOOK / "README.md").read_text(encoding="utf-8")
    except OSError:
        raise DiagnosticFailure("Hermes Core hook template is unavailable") from None
    if '"curatormd_v2"' not in handler or "curatormd_v2" not in readme:
        raise DiagnosticFailure("Hermes Core hook template is not aligned to the canonical alias")
    if re.search(r"(?m)^\s*\"curator_v2\",?\s*$", handler):
        raise DiagnosticFailure("Hermes Core hook template still calls the legacy alias")
    return "source hook and installation instructions use curatormd_v2"


def _check_receipt() -> str:
    outbox_path = PROFILE_ROOT / "gptmd-coding-fresh" / "curatormd" / "codex-outbox.sqlite3"
    try:
        outbox = sqlite3.connect(f"file:{outbox_path}?mode=ro", uri=True)
        outbox.row_factory = sqlite3.Row
        event = outbox.execute(
            "SELECT event_id,event_type,source_id,source_sequence,project_id,goal_id,"
            "acknowledged,attempts FROM codex_events WHERE project_id=? AND goal_id=? "
            "AND event_type='codex:turn:end' AND acknowledged=1 "
            "ORDER BY occurred_at DESC LIMIT 1",
            (PROJECT_ID, GOAL_ID),
        ).fetchone()
        outbox.close()
    except sqlite3.Error:
        raise DiagnosticFailure("GPTMD Hermes durable outbox could not be read") from None
    if event is None or event["attempts"] != 1:
        raise DiagnosticFailure("no once-acknowledged GPTMD lifecycle event exists for this goal")
    try:
        database = sqlite3.connect(f"file:{V2_DATABASE}?mode=ro", uri=True)
        database.row_factory = sqlite3.Row
        receipt = database.execute(
            "SELECT event_type,status,disposition,source_id,source_sequence,attempts,payload_json "
            "FROM event_inbox WHERE project_id=? AND event_id=?",
            (PROJECT_ID, event["event_id"]),
        ).fetchone()
        cursor = database.execute(
            "SELECT last_sequence FROM event_cursors WHERE project_id=? AND source_id=?",
            (PROJECT_ID, event["source_id"]),
        ).fetchone()
        database.close()
    except sqlite3.Error:
        raise DiagnosticFailure("Curator receipt store could not be read") from None
    if receipt is None or cursor is None:
        raise DiagnosticFailure("Hermes event has no Curator receipt or source cursor")
    if (receipt["event_type"], receipt["status"], receipt["disposition"]) != (
        "goal.activity_observed", "processed", "applied"
    ):
        raise DiagnosticFailure("Curator receipt is not processed and applied")
    if receipt["source_id"] != event["source_id"] or receipt["source_sequence"] != event["source_sequence"]:
        raise DiagnosticFailure("Curator receipt source identity or sequence does not match Hermes")
    if receipt["attempts"] != 1 or receipt["payload_json"] is not None:
        raise DiagnosticFailure("receipt replay count or payload scrubbing is incorrect")
    if cursor["last_sequence"] < event["source_sequence"]:
        raise DiagnosticFailure("Curator source cursor has not advanced through the receipt")
    return "Hermes acknowledgement matches processed/applied Curator receipt; cursor advanced; payload scrubbed"


def _check_failed_events() -> str:
    try:
        database = sqlite3.connect(f"file:{V2_DATABASE}?mode=ro", uri=True)
        database.row_factory = sqlite3.Row
        events = database.execute(
            "SELECT event_id,event_type,last_error,attempts FROM event_inbox "
            "WHERE project_id=? AND status='failed' ORDER BY received_at,event_id",
            (PROJECT_ID,),
        ).fetchall()
        database.close()
    except sqlite3.Error:
        raise DiagnosticFailure("Curator failed-event inventory could not be read") from None
    if events:
        details = "; ".join(
            f"{event['event_id']}:{event['event_type']} error={event['last_error']} "
            f"attempts={event['attempts']}"
            for event in events[:20]
        )
        suffix = " (additional failures omitted)" if len(events) > 20 else ""
        raise DiagnosticFailure(f"{len(events)} failed Curator event(s): {details}{suffix}")
    return "no failed Curator events"


def _check_sde_review_lifecycle() -> str:
    """Validate GPTMD SDE decisions, canonical projections, and cleanup receipts."""

    try:
        database = sqlite3.connect(f"file:{V2_DATABASE}?mode=ro", uri=True)
        database.row_factory = sqlite3.Row
        candidates = database.execute(
            "SELECT c.* FROM sde_candidates AS c JOIN goals AS g ON g.goal_id=c.goal_id "
            "WHERE c.goal_id=? AND g.project_id=? ORDER BY c.created_at,c.candidate_id",
            (GOAL_ID, PROJECT_ID),
        ).fetchall()
        if not candidates:
            raise DiagnosticFailure("GPTMD goal has no SDE candidates to audit")

        counts = {"approved": 0, "rejected": 0, "withdrawn": 0, "pending_review": 0}
        for candidate in candidates:
            candidate_id = candidate["candidate_id"]
            status = candidate["status"]
            if status not in counts:
                raise DiagnosticFailure(f"SDE candidate {candidate_id} has unknown state {status!r}")
            counts[status] += 1
            receipts = database.execute(
                "SELECT * FROM audit_receipts WHERE candidate_id=? ORDER BY created_at,receipt_id",
                (candidate_id,),
            ).fetchall()
            withdrawals = database.execute(
                "SELECT * FROM sde_candidate_withdrawals WHERE candidate_id=?",
                (candidate_id,),
            ).fetchall()

            if status == "pending_review":
                if receipts or withdrawals:
                    raise DiagnosticFailure(
                        f"pending SDE candidate {candidate_id} has a terminal receipt"
                    )
                continue

            if status == "withdrawn":
                if receipts or len(withdrawals) != 1:
                    raise DiagnosticFailure(
                        f"withdrawn SDE candidate {candidate_id} has an invalid receipt inventory"
                    )
                withdrawal = withdrawals[0]
                candidate_snapshot = {
                    key: candidate[key]
                    for key in (
                        "candidate_id", "goal_id", "materiality", "rationale",
                        "impact", "retrieval_value", "fact_ids_json", "dedupe_key",
                        "created_at",
                    )
                }
                expected_candidate_hash = hashlib.sha256(
                    json.dumps(
                        candidate_snapshot,
                        ensure_ascii=False,
                        separators=(",", ":"),
                        sort_keys=True,
                    ).encode("utf-8")
                ).hexdigest()
                if (
                    not withdrawal["rationale"].strip()
                    or withdrawal["candidate_sha256"] != expected_candidate_hash
                ):
                    raise DiagnosticFailure(
                        f"withdrawn SDE candidate {candidate_id} has an incomplete owner receipt"
                    )
                continue

            expected_decision = "approved" if status == "approved" else "rejected"
            if len(receipts) != 1 or withdrawals:
                raise DiagnosticFailure(
                    f"{status} SDE candidate {candidate_id} has an invalid decision receipt inventory"
                )
            receipt = receipts[0]
            receipt_id = receipt["receipt_id"]
            if receipt["decision"] != expected_decision:
                raise DiagnosticFailure(
                    f"SDE candidate {candidate_id} state and decision receipt disagree"
                )
            if receipt["artifact_inventory_complete"] != 1:
                raise DiagnosticFailure(f"SDE receipt {receipt_id} has incomplete artifact inventory")
            if (
                receipt["canonical_persisted"] != 1
                or not re.fullmatch(r"[0-9a-f]{64}", receipt["canonical_sha256"] or "")
            ):
                raise DiagnosticFailure(f"SDE receipt {receipt_id} is not canonically persisted")
            if receipt["purge_status"] != "complete":
                raise DiagnosticFailure(f"SDE receipt {receipt_id} cleanup is {receipt['purge_status']!r}")

            if status == "rejected":
                if receipt["canonical_target"] != f"sqlite://audit_receipts/{receipt_id}":
                    raise DiagnosticFailure(
                        f"rejected SDE receipt {receipt_id} is not retained in the audit ledger"
                    )
                continue

            try:
                draft = json.loads(receipt["review_draft_json"] or "")
            except (json.JSONDecodeError, TypeError):
                raise DiagnosticFailure(f"approved SDE receipt {receipt_id} has an invalid review draft") from None
            documents = draft.get("documents") if isinstance(draft, dict) else None
            if (
                not isinstance(documents, list)
                or not documents
                or any(not isinstance(path, str) for path in documents)
                or len(set(documents)) != len(documents)
            ):
                raise DiagnosticFailure(f"approved SDE receipt {receipt_id} has invalid destinations")
            if receipt["canonical_target"] not in documents:
                raise DiagnosticFailure(f"approved SDE receipt {receipt_id} canonical target is not approved")
            targets = database.execute(
                "SELECT target_path,projection_sha256,expected_sha256,projected_at "
                "FROM sde_review_targets WHERE receipt_id=? ORDER BY target_path",
                (receipt_id,),
            ).fetchall()
            target_paths = [target["target_path"] for target in targets]
            if sorted(target_paths) != sorted(documents):
                raise DiagnosticFailure(f"approved SDE receipt {receipt_id} destination inventory mismatch")
            for target in targets:
                if (
                    not target["projected_at"]
                    or not target["projection_sha256"]
                    or target["projection_sha256"] != target["expected_sha256"]
                ):
                    raise DiagnosticFailure(
                        f"approved SDE receipt {receipt_id} projection incomplete for {target['target_path']}"
                    )
                if target["target_path"] == receipt["canonical_target"] and (
                    target["projection_sha256"] != receipt["canonical_sha256"]
                ):
                    raise DiagnosticFailure(f"approved SDE receipt {receipt_id} canonical hash mismatch")
                relative = Path(target["target_path"])
                if relative.as_posix() not in {
                    "persistence/AGENTS.md",
                    "persistence/HISTORY.md",
                    "persistence/LESSONS-LEARNED.md",
                    "persistence/SOP.md",
                }:
                    raise DiagnosticFailure(f"approved SDE receipt {receipt_id} has an unsafe destination")
                try:
                    content = (ROOT / relative).read_text(encoding="utf-8")
                except OSError:
                    raise DiagnosticFailure(
                        f"approved SDE receipt {receipt_id} destination is unavailable: {target['target_path']}"
                    ) from None
                marker_key = hashlib.sha256(receipt_id.encode("utf-8")).hexdigest()
                start = f"<!-- curatormd-v2:sde:{marker_key}:start -->"
                end = f"<!-- curatormd-v2:sde:{marker_key}:end -->"
                lines = content.splitlines()
                if lines.count(start) != 1 or lines.count(end) != 1:
                    raise DiagnosticFailure(
                        f"approved SDE receipt {receipt_id} Markdown block is missing or duplicated"
                    )
                start_index, end_index = lines.index(start), lines.index(end)
                if end_index <= start_index:
                    raise DiagnosticFailure(f"approved SDE receipt {receipt_id} Markdown markers are reversed")
                block = lines[start_index : end_index + 1]
                block_text = "\n".join(block)
                if (
                    candidate_id not in block_text
                    or receipt_id not in block_text
                    or "- Decision: approved" not in block_text
                ):
                    raise DiagnosticFailure(f"approved SDE receipt {receipt_id} Markdown identity mismatch")
                checksum_lines = [line for line in block if line.startswith("<!-- curatormd-v2:block-sha256:")]
                if len(checksum_lines) != 1:
                    raise DiagnosticFailure(f"approved SDE receipt {receipt_id} Markdown checksum is missing")
                match = re.fullmatch(r"<!-- curatormd-v2:block-sha256:([0-9a-f]{64}) -->", checksum_lines[0])
                unsealed = [line for line in block if line != checksum_lines[0]]
                actual = hashlib.sha256("\n".join(unsealed).encode("utf-8")).hexdigest()
                if match is None or actual != match.group(1):
                    raise DiagnosticFailure(f"approved SDE receipt {receipt_id} Markdown checksum mismatch")
        database.close()
    except sqlite3.Error:
        raise DiagnosticFailure("GPTMD SDE review lifecycle store could not be read") from None
    return (
        "SDE review lifecycle: "
        f"{counts['approved']} approved projected and cleaned; "
        f"{counts['rejected']} rejected retained in ledger; "
        f"{counts['withdrawn']} withdrawn with owner receipts; "
        f"{counts['pending_review']} pending owner review"
    )


def _check_v1_retention() -> str:
    if INBOX.is_symlink():
        raise DiagnosticFailure("preserved GPTMD V1 inbox is a symlink")
    try:
        files = [path for path in INBOX.iterdir() if path.is_file() and not path.is_symlink()]
    except OSError:
        raise DiagnosticFailure("preserved GPTMD V1 inbox is unavailable") from None
    if len(files) < 9:
        raise DiagnosticFailure("fewer than the nine previously inventoried V1 inbox records remain")
    return f"{len(files)} existing V1 inbox records remain readable; active bindings checked in profiles"


def _check_project_binding() -> str:
    try:
        config = tomllib.loads((ROOT / ".curatormd-v2.toml").read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError):
        raise DiagnosticFailure("GPTMD Curator project config is unavailable or invalid") from None
    if config.get("project_id") != PROJECT_ID:
        raise DiagnosticFailure("GPTMD project configuration has the wrong project ID")
    checklists = config.get("checklists")
    if checklists != {"curator_v2": "docs/curator-v2-plan.md"}:
        raise DiagnosticFailure("GPTMD checklist binding is missing or unexpected")
    if not (ROOT / checklists["curator_v2"]).is_file():
        raise DiagnosticFailure("GPTMD Curator V2 checklist is unavailable")
    if not V2_DATABASE.is_file():
        raise DiagnosticFailure("shared Curator V2 database is unavailable")
    return "GPTMD project, Curator V2 checklist, and shared V2 database are bound"


def main() -> int:
    before = _worktree_snapshot()
    outcomes: list[tuple[str, bool, str]] = []

    def stage(name: str, function: Any) -> None:
        try:
            detail = function()
            outcomes.append((name, True, detail))
        except (DiagnosticFailure, OSError, ValueError, sqlite3.Error) as exc:
            outcomes.append((name, False, str(exc)))

    stage("project-binding", _check_project_binding)
    stage("active-binding-inventory", _check_active_binding_inventory)
    stage("hermes-hook-template", _check_hook_template)
    stage("codex-plugin", _check_plugin)
    for profile in PROFILES:
        stage(f"profile:{profile}", lambda profile=profile: _check_profile(profile))
    stage("durable-lifecycle-receipt", _check_receipt)
    stage("failed-event-inventory", _check_failed_events)
    stage("sde-review-persistence-cleanup", _check_sde_review_lifecycle)
    stage("v1-retention", _check_v1_retention)

    after = _worktree_snapshot()
    outcomes.append(
        (
            "read-only-worktree",
            before == after,
            "GPTMD dirty files and V1 inbox bytes unchanged during diagnostics"
            if before == after
            else "GPTMD worktree or V1 inbox changed during diagnostics",
        )
    )

    for name, passed, detail in outcomes:
        print(f"{'PASS' if passed else 'FAIL'} {name}: {detail}")
    failed = sum(not passed for _, passed, _ in outcomes)
    print(f"SUMMARY: {len(outcomes) - failed}/{len(outcomes)} stages passed; {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
