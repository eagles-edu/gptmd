"""Adversarial tests for the self-diagnosing Curator V2 lifecycle checks."""

from __future__ import annotations

import importlib.util
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from unittest.mock import patch

DIAGNOSTIC_PATH = (
    Path(__file__).resolve().parents[1]
    / "scripts"
    / "curator-v2-lifecycle-diagnostics.py"
)
DIAGNOSTIC_SPEC = importlib.util.spec_from_file_location(
    "curator_v2_lifecycle_diagnostics", DIAGNOSTIC_PATH
)
assert DIAGNOSTIC_SPEC is not None and DIAGNOSTIC_SPEC.loader is not None
diagnostic = importlib.util.module_from_spec(DIAGNOSTIC_SPEC)
DIAGNOSTIC_SPEC.loader.exec_module(diagnostic)


class CuratorV2LifecycleDiagnosticTests(unittest.TestCase):
    def _sde_fixture(
        self,
        root: Path,
        *,
        status: str = "approved",
        cleanup: str = "complete",
        projection_matches: bool = True,
        include_block: bool = True,
        withdrawal: bool = True,
    ) -> Path:
        database_path = root / "global.sqlite3"
        database_path.unlink(missing_ok=True)
        history_path = root / "persistence" / "HISTORY.md"
        history_path.unlink(missing_ok=True)
        history_path.parent.mkdir(exist_ok=True)
        history_path.write_text("", encoding="utf-8")
        candidate_id = "candidate-123"
        receipt_id = "receipt-123"
        digest = "a" * 64
        db = sqlite3.connect(database_path)
        db.execute("CREATE TABLE goals(goal_id,project_id)")
        db.execute("INSERT INTO goals VALUES(?,?)", (diagnostic.GOAL_ID, diagnostic.PROJECT_ID))
        db.execute("""CREATE TABLE sde_candidates(
            candidate_id,goal_id,status,created_at,materiality,rationale,impact,
            retrieval_value,fact_ids_json,dedupe_key)""")
        db.execute(
            "INSERT INTO sde_candidates VALUES(?,?,?,'now','high','why','impact','retrieve','[]','key')",
            (candidate_id, diagnostic.GOAL_ID, status),
        )
        db.execute("""CREATE TABLE audit_receipts(
            receipt_id,candidate_id,decision,artifact_inventory_complete,canonical_persisted,
            canonical_target,canonical_sha256,purge_status,review_draft_json,created_at)""")
        db.execute("""CREATE TABLE sde_review_targets(
            receipt_id,target_path,projection_sha256,expected_sha256,projected_at)""")
        db.execute("""CREATE TABLE sde_candidate_withdrawals(
            withdrawal_id,project_id,candidate_id,rationale,candidate_sha256)""")
        if status in {"approved", "rejected"}:
            decision = status
            canonical_target = (
                "persistence/HISTORY.md" if status == "approved"
                else f"sqlite://audit_receipts/{receipt_id}"
            )
            draft = json.dumps({"documents": ["persistence/HISTORY.md"]})
            db.execute(
                "INSERT INTO audit_receipts VALUES(?,?,?,?,?,?,?,?,?,?)",
                (receipt_id, candidate_id, decision, 1, 1, canonical_target, digest, cleanup, draft, "now"),
            )
            if status == "approved":
                projected = digest if projection_matches else "b" * 64
                db.execute(
                    "INSERT INTO sde_review_targets VALUES(?,?,?,?,?)",
                    (receipt_id, "persistence/HISTORY.md", projected, digest, "now"),
                )
                if include_block:
                    lines = [
                        "<!-- curatormd-v2:sde:" + hashlib.sha256(receipt_id.encode()).hexdigest() + ":start -->",
                        f"### Short topic title (SDE candidate {candidate_id})",
                        f"- SDE: `{candidate_id}`",
                        "- Decision: approved",
                        f"- Decision receipt: `{receipt_id}`",
                        "<!-- curatormd-v2:sde:" + hashlib.sha256(receipt_id.encode()).hexdigest() + ":end -->",
                    ]
                    block_hash = hashlib.sha256("\n".join(lines).encode()).hexdigest()
                    block = "\n".join(lines[:-1] + [f"<!-- curatormd-v2:block-sha256:{block_hash} -->", lines[-1]])
                    (root / "persistence").mkdir(exist_ok=True)
                    (root / "persistence" / "HISTORY.md").write_text(block + "\n", encoding="utf-8")
        if status == "withdrawn" and withdrawal:
            candidate_snapshot = {
                "candidate_id": candidate_id,
                "goal_id": diagnostic.GOAL_ID,
                "materiality": "high",
                "rationale": "why",
                "impact": "impact",
                "retrieval_value": "retrieve",
                "fact_ids_json": "[]",
                "dedupe_key": "key",
                "created_at": "now",
            }
            candidate_hash = hashlib.sha256(
                json.dumps(candidate_snapshot, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()
            ).hexdigest()
            db.execute(
                "INSERT INTO sde_candidate_withdrawals VALUES('withdrawal-1',?,?,?,?)",
                (diagnostic.PROJECT_ID, candidate_id, "owner decision", candidate_hash),
            )
        db.commit()
        db.close()
        return database_path

    def test_sde_approved_requires_matching_receipt_projection_and_markdown_integrity(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = self._sde_fixture(root)
            with patch.object(diagnostic, "ROOT", root), patch.object(diagnostic, "V2_DATABASE", database):
                self.assertIn("1 approved projected and cleaned", diagnostic._check_sde_review_lifecycle())
                self._sde_fixture(root, projection_matches=False)
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "projection incomplete"):
                    diagnostic._check_sde_review_lifecycle()
                self._sde_fixture(root)
                db = sqlite3.connect(database)
                db.execute("UPDATE audit_receipts SET canonical_sha256=?", ("c" * 64,))
                db.commit()
                db.close()
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "canonical hash mismatch"):
                    diagnostic._check_sde_review_lifecycle()

    def test_sde_approved_detects_missing_and_corrupt_markdown_blocks(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = self._sde_fixture(root, include_block=False)
            with patch.object(diagnostic, "ROOT", root), patch.object(diagnostic, "V2_DATABASE", database):
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "block is missing"):
                    diagnostic._check_sde_review_lifecycle()
                self._sde_fixture(root)
                path = root / "persistence" / "HISTORY.md"
                path.write_text(path.read_text(encoding="utf-8").replace("Short topic title", "Changed title"), encoding="utf-8")
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "checksum mismatch"):
                    diagnostic._check_sde_review_lifecycle()

    def test_sde_rejection_is_ledger_only_and_cleanup_must_be_complete(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = self._sde_fixture(root, status="rejected")
            with patch.object(diagnostic, "ROOT", root), patch.object(diagnostic, "V2_DATABASE", database):
                self.assertIn("1 rejected retained in ledger", diagnostic._check_sde_review_lifecycle())
                self._sde_fixture(root, cleanup="pending")
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "cleanup is 'pending'"):
                    diagnostic._check_sde_review_lifecycle()

    def test_sde_pending_and_withdrawn_states_are_reported_and_validated(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = self._sde_fixture(root, status="pending_review")
            with patch.object(diagnostic, "ROOT", root), patch.object(diagnostic, "V2_DATABASE", database):
                self.assertIn("1 pending owner review", diagnostic._check_sde_review_lifecycle())
                self._sde_fixture(root, status="withdrawn")
                self.assertIn("1 withdrawn with owner receipts", diagnostic._check_sde_review_lifecycle())
                self._sde_fixture(root, status="withdrawn", withdrawal=False)
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "invalid receipt inventory"):
                    diagnostic._check_sde_review_lifecycle()
                self._sde_fixture(root, status="withdrawn")
                db = sqlite3.connect(database)
                db.execute("UPDATE sde_candidate_withdrawals SET candidate_sha256=?", ("a" * 64,))
                db.commit()
                db.close()
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "incomplete owner receipt"):
                    diagnostic._check_sde_review_lifecycle()

    def test_project_binding_checks_project_checklist_and_database(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "docs").mkdir()
            (root / "docs" / "curator-v2-plan.md").write_text("# plan\n", encoding="utf-8")
            (root / ".curatormd-v2.toml").write_text(
                'project_id = "gptmd"\n[checklists]\n'
                'curator_v2 = "docs/curator-v2-plan.md"\n',
                encoding="utf-8",
            )
            database = root / "global.sqlite3"
            database.touch()
            with patch.object(diagnostic, "ROOT", root), patch.object(
                diagnostic, "V2_DATABASE", database
            ):
                self.assertIn("Curator V2 checklist", diagnostic._check_project_binding())
                (root / ".curatormd-v2.toml").write_text(
                    'project_id = "another-project"\n[checklists]\n'
                    'curator_v2 = "docs/curator-v2-plan.md"\n',
                    encoding="utf-8",
                )
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "wrong project ID"):
                    diagnostic._check_project_binding()

    def test_active_inventory_checks_all_current_gptmd_profiles(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for profile in ("gptmd-coding", "gptmd-coding-fresh"):
                folder = root / profile
                folder.mkdir()
                (folder / "config.yaml").write_text(
                    "mcp_servers:\n"
                    "  curatormd_v2:\n"
                    "    args:\n"
                    f"      - {diagnostic.ROOT}\n"
                    "hooks:\n",
                    encoding="utf-8",
                )
            (root / "old-profile").mkdir()
            (root / "old-profile" / "config.yaml").write_text(
                "mcp_servers:\n  curator_v2:\n    enabled: true\n",
                encoding="utf-8",
            )
            (root / "old-profile" / "backups").mkdir()
            with patch.object(diagnostic, "PROFILE_ROOT", root):
                result = diagnostic._check_active_binding_inventory()
            self.assertIn("all 2 current GPTMD-bound", result)

            config = root / "gptmd-coding-fresh" / "config.yaml"
            config.write_text(
                config.read_text(encoding="utf-8").replace(
                    "hooks:\n", "  curator_v2:\n    enabled: true\nhooks:\n"
                ),
                encoding="utf-8",
            )
            with patch.object(diagnostic, "PROFILE_ROOT", root):
                with self.assertRaisesRegex(
                    diagnostic.DiagnosticFailure, "legacy curator_v2"
                ):
                    diagnostic._check_active_binding_inventory()

    def test_profile_requires_live_gptmd_health_and_canonical_alias(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            profile = "gptmd-coding"
            profile_dir = root / profile
            (profile_dir / "hooks" / "curator-v2").mkdir(parents=True)
            (profile_dir / "config.yaml").write_text(
                "mcp_servers:\n  curatormd_v2:\n    enabled: true\n"
                "hooks:\n  entries:\n    curator-v2:\n"
                "      mcp_allowlist:\n        - curatormd_v2\n",
                encoding="utf-8",
            )
            (profile_dir / "hooks" / "curator-v2" / "handler.py").write_text(
                'MCP_SERVER = "curatormd_v2"\n', encoding="utf-8"
            )
            health = {
                "project_id": "gptmd",
                "health": {
                    "project_id": "gptmd",
                    "status": "healthy",
                    "gate_codes": [],
                    "dependencies": [{"status": "healthy"} for _ in range(7)],
                },
            }
            results = iter(
                [
                    subprocess.CompletedProcess([], 0, "curatormd_v2 connected ✓ enabled\n", ""),
                    subprocess.CompletedProcess([], 0, json.dumps(health), ""),
                ]
            )
            with patch.object(diagnostic, "PROFILE_ROOT", root), patch.object(
                diagnostic, "_command", side_effect=lambda *a, **k: next(results)
            ):
                self.assertIn("7/7", diagnostic._check_profile(profile))

            health["project_id"] = "another-project"
            results = iter(
                [
                    subprocess.CompletedProcess([], 0, "curatormd_v2 connected ✓ enabled\n", ""),
                    subprocess.CompletedProcess([], 0, json.dumps(health), ""),
                ]
            )
            with patch.object(diagnostic, "PROFILE_ROOT", root), patch.object(
                diagnostic, "_command", side_effect=lambda *a, **k: next(results)
            ):
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "not bound to GPTMD"):
                    diagnostic._check_profile(profile)

            health["project_id"] = "gptmd"
            health["health"]["project_id"] = "gptmd"
            health["health"]["status"] = "degraded"
            health["health"]["gate_codes"] = ["event_failures"]
            results = iter(
                [
                    subprocess.CompletedProcess([], 0, "curatormd_v2 connected ✓ enabled\n", ""),
                    subprocess.CompletedProcess([], 0, json.dumps(health), ""),
                ]
            )
            with patch.object(diagnostic, "PROFILE_ROOT", root), patch.object(
                diagnostic, "_command", side_effect=lambda *a, **k: next(results)
            ):
                with self.assertRaisesRegex(
                    diagnostic.DiagnosticFailure, r"gates=\['event_failures'\]"
                ):
                    diagnostic._check_profile(profile)

    def test_profile_rejects_legacy_alias_even_if_canonical_is_present(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            profile = "gptmd-coding"
            profile_dir = root / profile
            (profile_dir / "hooks" / "curator-v2").mkdir(parents=True)
            (profile_dir / "config.yaml").write_text(
                "mcp_servers:\n  curatormd_v2:\n    enabled: true\n"
                "  curator_v2:\n    enabled: true\n"
                "hooks:\n  entries:\n    curator-v2:\n"
                "      mcp_allowlist:\n        - curatormd_v2\n",
                encoding="utf-8",
            )
            (profile_dir / "hooks" / "curator-v2" / "handler.py").write_text(
                'MCP_SERVER = "curatormd_v2"\n', encoding="utf-8"
            )
            with patch.object(diagnostic, "PROFILE_ROOT", root):
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "legacy server alias"):
                    diagnostic._check_profile(profile)

    def test_plugin_requires_source_and_installed_manifests_to_match(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "gptmd"
            source = root.parent / "curatormd-v2.0" / "integrations" / "codex-plugin"
            installed = Path(directory) / "installed"
            source.mkdir(parents=True)
            (installed / "0.1.71").mkdir(parents=True)
            manifest = b'{"version":"0.1.71"}'
            mcp = b'{"mcpServers":{"codex-intake":{"args":["--allow-write"]}}}'
            (source / "plugin.json").write_bytes(manifest)
            (source / "mcp.json").write_bytes(mcp)
            (installed / "0.1.71" / "plugin.json").write_bytes(manifest)
            (installed / "0.1.71" / "mcp.json").write_bytes(mcp)
            with patch.object(diagnostic, "ROOT", root), patch.object(
                diagnostic, "CODEX_PLUGIN_ROOT", installed
            ):
                self.assertIn("manifests match", diagnostic._check_plugin())
                (installed / "0.1.71" / "mcp.json").write_text("{}", encoding="utf-8")
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "does not match"):
                    diagnostic._check_plugin()

    def test_plugin_rejects_default_purge_retry_permission(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "gptmd"
            source = root.parent / "curatormd-v2.0" / "integrations" / "codex-plugin"
            installed = Path(directory) / "installed"
            source.mkdir(parents=True)
            (installed / "0.1.71").mkdir(parents=True)
            manifest = b'{"version":"0.1.71"}'
            mcp = b'{"mcpServers":{"codex-intake":{"args":["--allow-write","--allow-purge-retry"]}}}'
            for folder in (source, installed / "0.1.71"):
                (folder / "plugin.json").write_bytes(manifest)
                (folder / "mcp.json").write_bytes(mcp)
            with patch.object(diagnostic, "ROOT", root), patch.object(
                diagnostic, "CODEX_PLUGIN_ROOT", installed
            ):
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "unexpected permissions"):
                    diagnostic._check_plugin()

    def test_hook_template_rejects_legacy_server_call(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "handler.py").write_text(
                'SERVER = "curatormd_v2"\n"curator_v2",\n', encoding="utf-8"
            )
            (root / "README.md").write_text("curatormd_v2", encoding="utf-8")
            with patch.object(diagnostic, "HERMES_SOURCE_HOOK", root):
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "legacy alias"):
                    diagnostic._check_hook_template()

    def test_receipt_check_rejects_unprocessed_or_unacknowledged_event(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            profile_dir = root / "gptmd-coding-fresh" / "curatormd"
            profile_dir.mkdir(parents=True)
            outbox_path = profile_dir / "codex-outbox.sqlite3"
            outbox = sqlite3.connect(outbox_path)
            outbox.execute(
                "CREATE TABLE codex_events(event_id,event_type,source_id,source_sequence,project_id,goal_id,acknowledged,attempts,occurred_at)"
            )
            outbox.execute(
                "INSERT INTO codex_events VALUES('event-1','codex:turn:end','source-1',1,'gptmd',?,0,1,'now')",
                (diagnostic.GOAL_ID,),
            )
            outbox.commit()
            outbox.close()
            database_path = root / "global.sqlite3"
            db = sqlite3.connect(database_path)
            db.execute(
                "CREATE TABLE event_inbox(project_id,event_id,event_type,status,disposition,source_id,source_sequence,attempts,payload_json)"
            )
            db.execute("CREATE TABLE event_cursors(project_id,source_id,last_sequence)")
            db.commit()
            db.close()
            with patch.object(diagnostic, "PROFILE_ROOT", root), patch.object(
                diagnostic, "V2_DATABASE", database_path
            ):
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "no once-acknowledged"):
                    diagnostic._check_receipt()

    def test_receipt_check_requires_matching_scrubbed_applied_receipt(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            profile_dir = root / "gptmd-coding-fresh" / "curatormd"
            profile_dir.mkdir(parents=True)
            outbox_path = profile_dir / "codex-outbox.sqlite3"
            outbox = sqlite3.connect(outbox_path)
            outbox.execute(
                "CREATE TABLE codex_events(event_id,event_type,source_id,source_sequence,project_id,goal_id,acknowledged,attempts,occurred_at)"
            )
            outbox.execute(
                "INSERT INTO codex_events VALUES('event-1','codex:turn:end','source-1',1,'gptmd',?,1,1,'now')",
                (diagnostic.GOAL_ID,),
            )
            outbox.commit()
            outbox.close()
            database_path = root / "global.sqlite3"
            db = sqlite3.connect(database_path)
            db.execute(
                "CREATE TABLE event_inbox(project_id,event_id,event_type,status,disposition,source_id,source_sequence,attempts,payload_json)"
            )
            db.execute("CREATE TABLE event_cursors(project_id,source_id,last_sequence)")
            db.execute(
                "INSERT INTO event_inbox VALUES('gptmd','event-1','goal.activity_observed','processed','applied','source-1',1,1,NULL)"
            )
            db.execute("INSERT INTO event_cursors VALUES('gptmd','source-1',1)")
            db.commit()
            db.close()
            with patch.object(diagnostic, "PROFILE_ROOT", root), patch.object(
                diagnostic, "V2_DATABASE", database_path
            ):
                self.assertIn("payload scrubbed", diagnostic._check_receipt())

    def test_failed_event_inventory_reports_identifiers_without_payloads(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            database_path = Path(directory) / "global.sqlite3"
            db = sqlite3.connect(database_path)
            db.execute(
                "CREATE TABLE event_inbox(project_id,event_id,event_type,last_error,attempts,status,received_at,payload_json)"
            )
            db.execute(
                "INSERT INTO event_inbox VALUES('gptmd','event-1','fact.recorded','EvidenceAdapterError',1,'failed','now','secret-payload')"
            )
            db.commit()
            db.close()
            with patch.object(diagnostic, "V2_DATABASE", database_path):
                with self.assertRaisesRegex(
                    diagnostic.DiagnosticFailure,
                    "event-1:fact.recorded error=EvidenceAdapterError attempts=1",
                ) as failure:
                    diagnostic._check_failed_events()
            self.assertNotIn("secret-payload", str(failure.exception))

    def test_v1_retention_requires_existing_records(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            inbox = Path(directory) / "native-inbox"
            inbox.mkdir()
            for index in range(9):
                (inbox / f"record-{index}.json").write_text("{}", encoding="utf-8")
            with patch.object(diagnostic, "INBOX", inbox):
                self.assertIn("9 existing V1", diagnostic._check_v1_retention())
                for path in inbox.iterdir():
                    path.unlink()
                with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "fewer than"):
                    diagnostic._check_v1_retention()


if __name__ == "__main__":
    unittest.main()
