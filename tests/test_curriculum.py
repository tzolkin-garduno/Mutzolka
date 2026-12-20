from pathlib import Path

from backend.agent.curriculum import baseline_params, clamp_recommendation, evaluate
from backend.schemas import CurriculumRequest, MeasureMetrics
from backend.scores.triager import triage_musicxml


def request(accuracy: float, jitter: float, current=None) -> CurriculumRequest:
    return CurriculumRequest(
        current_params=current or baseline_params(),
        last_4_bars_metrics=MeasureMetrics(
            pitch_accuracy_pct=accuracy,
            timing_precision_ms_std=jitter,
            mean_reaction_latency_ms=100,
        ),
    )


def test_baseline_uses_requested_40_bpm_and_c4_hand_anchors():
    assert baseline_params("treble").tempo_bpm == 40
    assert baseline_params("treble").note_range == ("C4", "E4")
    assert baseline_params("bass").note_range == ("A3", "C4")


def test_curriculum_supports_low_accuracy_without_below_baseline_tempo():
    decision = evaluate(request(60, 30))
    assert decision.next_params.tempo_bpm == 40
    assert decision.next_params.low_accuracy_windows == 1


def test_curriculum_has_bounded_optional_recommendation():
    current = baseline_params().model_copy(update={"tempo_bpm": 100})
    decision = clamp_recommendation(current, proposed=type("Proposal", (), {"tempo_bpm": 160, "scale": "C Major", "max_polyphony": 1, "rhythmic_subdivision": "quarter"})())
    assert decision.tempo_bpm == 105


def test_curriculum_fast_promotion_uses_five_bpm_step():
    decision = evaluate(request(98, 20))
    assert decision.next_params.tempo_bpm == 45
    assert decision.next_params.timing_tolerance_ms == 180


def test_two_steady_nudges_promote_the_bottleneck_skill():
    first = evaluate(request(88, 60))
    second = evaluate(request(88, 60, first.next_params))
    assert second.next_params.skill_levels["tempo"] == 2
    assert second.next_params.tempo_bpm == 61


def test_triage_exposes_weighted_difficulty_components():
    score = triage_musicxml(Path("scores_repo/01_c_major_steps.musicxml"))
    assert score["recommended_bpm"] == 40
    assert score["metadata_extra"]["source"] == "difficulty_matrix_v1"
    assert set(score["metadata_extra"]["components"]) == {"stave", "polyphony", "rhythm", "key", "range"}
