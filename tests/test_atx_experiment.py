"""Tests for parsing group membership out of an Attune experiment.xml."""

from flowscope.io.atx_loader import _parse_experiment_xml

# A trimmed experiment.xml mirroring the real Attune structure: a Compensation
# block (which must be ignored) followed by Groups containing Samples. Two
# groups both contain a sample named "Control" — they must stay distinct.
SAMPLE_XML = b"""<?xml version="1.0" encoding="utf-8"?>
<Experiment Name="20260929 eiki CXCR4">
  <Compensation Name="Compensation">
    <CompensationChannel Id="X" Name="BL1-H"></CompensationChannel>
  </Compensation>
  <Group Id="G1" Name="0h">
    <Sample Id="GUID-A" Name="Control" Ordinal="1"></Sample>
  </Group>
  <Group Id="G2" Name="2h">
    <Sample Id="GUID-B" Name="Control" Ordinal="1"></Sample>
    <Sample Id="GUID-C" Name="H11" Ordinal="2"></Sample>
  </Group>
</Experiment>
"""


def test_parse_groups_and_samples():
    infos = _parse_experiment_xml(SAMPLE_XML)
    # 3 samples total; the CompensationChannel is not a sample.
    assert len(infos) == 3
    by_guid = {i.guid: i for i in infos}
    assert by_guid["GUID-A"].name == "Control"
    assert by_guid["GUID-A"].group == "0h"
    assert by_guid["GUID-B"].name == "Control"
    assert by_guid["GUID-B"].group == "2h"
    assert by_guid["GUID-C"].name == "H11"
    assert by_guid["GUID-C"].group == "2h"


def test_same_name_different_group_are_distinct():
    infos = _parse_experiment_xml(SAMPLE_XML)
    controls = [i for i in infos if i.name == "Control"]
    assert len(controls) == 2
    assert {c.group for c in controls} == {"0h", "2h"}
    assert controls[0].guid != controls[1].guid


def test_experiment_name_captured():
    infos = _parse_experiment_xml(SAMPLE_XML)
    assert all(i.experiment == "20260929 eiki CXCR4" for i in infos)
