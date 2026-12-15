from kovaak_tracker.metric_definitions import METRIC_DEFINITIONS, get_metric_definition


STATIC_PUBLIC_KEYS = {
    "direction_reverse_ratio",
    "displacement",
    "flick_count",
    "flick_path_length",
    "mean_acceleration",
    "mean_speed",
    "movement_duration_ms",
    "path_length",
    "straightness",
    "time_to_peak_ms",
    "trough_depth_ratio",
}


def test_definitions_are_display_only():
    assert all(set(definition) == {"name", "description"} for definition in METRIC_DEFINITIONS.values())
    assert all(all(isinstance(value, str) and value for value in definition.values()) for definition in METRIC_DEFINITIONS.values())


def test_static_public_metric_keys_have_legacy_display_definitions():
    assert STATIC_PUBLIC_KEYS <= METRIC_DEFINITIONS.keys()


def test_high_risk_descriptions_match_the_measured_fact():
    assert get_metric_definition("target_switching.transition_time_ms") == {
        "name": "Switch movement duration",
        "description": "Time from the previous target's Stats kill to acquiring the next target",
    }
    assert get_metric_definition("target_switching.settle_duration_ms") == {
        "name": "Acquisition confirmation duration",
        "description": "Time from first contact with the next target to meeting the minimum continuous-contact condition",
    }
    assert get_metric_definition("dynamic_clicking.target_state_accuracy") == {
        "name": "Associated-target success rate",
        "description": "Share of associated clicks with a recorded outcome that are recorded as successful",
    }
    assert get_metric_definition("dynamic_clicking.acquisition_time_ms") == {
        "name": "Acquisition duration",
        "description": "Time from the recorded acquisition start until the crosshair first enters the target's visible radius",
    }
    assert get_metric_definition("static_clicking.reverse_ratio") == {
        "name": "Re-acceleration ratio",
        "description": "Share of post-peak samples where speed increases again",
    }
    assert get_metric_definition("reverse_ratio") == get_metric_definition(
        "static_clicking.reverse_ratio"
    )
    assert get_metric_definition("endpoint_peak") == {
        "name": "Endpoint speed ratio",
        "description": "Movement-end speed relative to this movement's peak speed",
    }
    assert "anticipation" not in get_metric_definition("dynamic_clicking.predictive_lead")["description"]
    assert "target" not in get_metric_definition("settle_duration_ms")["description"]
    assert "does not infer this metric from tracking samples or capture alignment" in get_metric_definition(
        "continuous_tracking.human_response_latency_ms"
    )["description"]
