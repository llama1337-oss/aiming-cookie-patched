"""B3 diagnosis/metric copy catalog tests: zh/en dual catalogs, locale-based catalog selection, job locale written to disk.

Coverage (per .zcode/i18n-backend-design-2026-09-20.md §3.2):
- metric_definitions zh/en key sets match + projection selects catalog by request locale;
- mapping official.v1.en.json parallel variant loads and validates, copy is fully English with consistent placeholders;
- labels catalog (advice/advice_tracking/profiles/diagnosis fallback) bilingual copy;
- read_models training card en variant + presentation_label template;
- worker timeline label + job locale (result language = language at generation time);
- knowledge pack warnings / runtime-status message emitted per request locale.
"""

from __future__ import annotations

import json
import re

import pytest
from httpx import ASGITransport, AsyncClient

from kovaak_tracker import metric_definitions
from kovaak_tracker.coach import mapping_rules
from kovaak_tracker.coach.knowledge_active import load_active_mapping
from kovaak_tracker.coach.labels import en as en_labels
from kovaak_tracker.coach.labels import zh as zh_labels
from webapp.backend import read_models
from webapp.backend.app import app

_CJK = re.compile(r"[\u4e00-\u9fff]")




def test_metric_catalogs_share_key_sets():
    assert set(metric_definitions.METRIC_DEFINITIONS) == set(
        metric_definitions.METRIC_DEFINITIONS_EN_US,
    )


def test_metric_definition_selects_catalog_by_locale():
    zh = metric_definitions.get_metric_definition("decel_frac")
    en = metric_definitions.get_metric_definition("decel_frac", "en-US")
    assert zh["name"] == "Deceleration fraction"
    assert en["name"] == "Deceleration fraction"
    assert metric_definitions.get_metric_definition("decel_frac", "fr-FR") is zh
    assert metric_definitions.get_metric_definition("missing.metric") is None
    assert (
        metric_definitions.get_metric_definition("missing.metric", "en-US") is None
    )


@pytest.mark.asyncio
async def test_session_status_projects_definitions_by_request_locale():
    from webapp.backend import queue

    sid = await queue.enqueue("u1", "", "")
    session = await queue.claim_next("w-test")
    assert session is not None and session["id"] == sid
    session["status"] = "done"
    session["result"] = {
        "deterministic": {"metrics": {"decel_frac": {"value": 0.5}}},
    }
    queue._save_session(session)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://t",
    ) as client:
        for locale, expected in (
            ("zh-CN", "Deceleration fraction"),
            ("en-US", "Deceleration fraction"),
        ):
            resp = await client.get(
                f"/api/sessions/{sid}",
                headers={"X-User-Id": "u1", "X-Locale": locale},
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            definition = body["result"]["deterministic"]["metrics"]["decel_frac"][
                "definition"
            ]
            assert definition["name"] == expected




def test_official_mapping_en_variant_loads_and_validates():
    doc_zh, _ = load_active_mapping("zh-CN")
    doc_en, _ = load_active_mapping("en-US")
    assert doc_zh is not None and doc_en is not None
    assert doc_en is not doc_zh
    assert doc_zh["archetypes"][0]["label"].strip()
    assert not _CJK.search(doc_en["archetypes"][0]["label"])
    mapping_rules.validate_mapping(
        doc_en,
        vocabulary=mapping_rules._load_vocabulary(),
        registry=mapping_rules.validate_mapping.__globals__[
            "knowledge_active"
        ].load_active_registry(),
    )
    assert [r["signal"] for r in doc_en["static_clicking"]] == [
        r["signal"] for r in doc_zh["static_clicking"]
    ]
    assert set(doc_en["root_causes"]) == set(doc_zh["root_causes"])


def test_static_fallback_advise_uses_locale_catalog():
    from kovaak_tracker import advice

    summary = {"decel_frac": {"med": 0.72}}
    zh = advice.advise(summary)
    en = advice.advise(summary, locale="en-US")
    assert zh[0].plain_language_meaning == "Deceleration takes a long time after the peak speed"
    assert en[0].plain_language_meaning == (
        "Deceleration takes a long time after the peak speed"
    )
    assert not _CJK.search(en[0].diagnosis)
    assert en[0].prescriptions[0].reason == (
        "Practice the full accelerate→decelerate arc and commit to the brake "
        "near the target"
    )
    assert zh[0].diagnosis.strip()


_LABEL_CATALOG_MEMBERS = (
    "PLAIN_MEANINGS", "FINDING_DIAGNOSES", "FINDING_PRESCRIPTIONS",
    "VERIFICATION", "TRACKING_PLAIN_MEANINGS", "TRACKING_DIAGNOSES",
    "TRACKING_PRESCRIPTIONS", "TRACKING_VERIFICATION", "PRIORITY_REASONS",
    "UNCLASSIFIED", "ARCHETYPE_LABELS", "ROOT_CAUSES",
)


def test_labels_catalogs_are_structurally_mirrored():
    for member in _LABEL_CATALOG_MEMBERS:
        zh_value = getattr(zh_labels, member, None)
        en_value = getattr(en_labels, member, None)
        assert zh_value is not None and en_value is not None, member
        if isinstance(zh_value, dict):
            assert set(zh_value) == set(en_value), member


def test_build_diagnosis_priority_reason_follows_locale():
    from kovaak_tracker.coach.diagnosis import build_diagnosis

    zh = build_diagnosis([], {}, None, {"summary_type": "flicking"})
    en = build_diagnosis([], {}, None, {"summary_type": "flicking", "locale": "en-US"})
    assert zh.profile.label == "Fluid-precision profile"
    assert en.profile.label == "Fluid-precision profile"




def test_current_training_catalogs_share_ref_keys():
    assert set(read_models._CURRENT_TRAINING_ZH_CN) == set(
        read_models._CURRENT_TRAINING_EN_US,
    )
    ref = "knowledge:static.flicking-terminal-control@3"
    assert read_models._CURRENT_TRAINING_ZH_CN[ref]["scenario_profile_ref"] == (
        read_models._CURRENT_TRAINING_EN_US[ref]["scenario_profile_ref"]
    )


def test_record_presentation_label_locale_templates():
    zh = read_models.build_record_presentation_label(
        scenario=None, training_at=None, analysis_completed_at=None,
    )
    en = read_models.build_record_presentation_label(
        scenario=None, training_at=None, analysis_completed_at=None, locale="en-US",
    )
    assert zh == "Unnamed scenario | Trained: training time unknown | Analyzed: analysis not finished yet"
    assert en == (
        "Unnamed scenario | Trained: training time unknown | "
        "Analyzed: analysis not finished yet"
    )




def test_job_locale_defaults_and_normalizes():
    from webapp.backend import worker

    assert worker._job_locale({}) == "zh-CN"
    assert worker._job_locale({"locale": "en-US"}) == "en-US"
    assert worker._job_locale({"locale": "fr-FR"}) == "zh-CN"


@pytest.mark.asyncio
async def test_enqueue_persists_job_locale():
    from webapp.backend import queue

    sid = await queue.enqueue("u1", "", "", locale="en-US")
    session = await queue.get_session(sid)
    assert session["locale"] == "en-US"


def test_native_diagnosis_follows_locale():
    from webapp.backend import worker

    metrics = {
        "decel_frac": {"availability": "available", "med": 0.72},
    }
    zh = worker._native_diagnosis(metrics)
    en = worker._native_diagnosis(metrics, locale="en-US")
    zh_issue = zh["issues"][0]
    en_issue = en["issues"][0]
    assert zh_issue["plain_language_meaning"] == "Deceleration takes a long time after the peak speed"
    assert en_issue["plain_language_meaning"] == (
        "Deceleration takes a long time after the peak speed"
    )
    assert zh_issue["priority_reason"] == "Priority watch item for this run"
    assert en_issue["priority_reason"] == "Priority watch item for this run"
    assert zh["profile"]["label"] == "Hard-accel / long-decel profile"
    assert en["profile"]["label"] == "Hard-accel / long-decel profile"




def test_pack_warnings_locale_catalog():
    from webapp.backend import routes

    assert routes._pack_warning("sidecar_applied", "zh-CN").strip()
    assert routes._pack_warning("sidecar_applied", "en-US") == (
        "Knowledge base switched; the next conversation uses the new knowledge base"
    )


def test_runtime_status_messages_locale_catalog():
    from webapp.backend import health

    assert "Coach engine is ready" == health._RUNTIME_STATUS_MESSAGES["ready"]["zh-CN"]
    assert health._RUNTIME_STATUS_MESSAGES["ready"]["en-US"] == "Coach engine is ready"
    assert set(health._RUNTIME_STATUS_MESSAGES["warming_up"]) == {"zh-CN", "en-US"}
