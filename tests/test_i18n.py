from flowscope.i18n import tr


def test_english_and_japanese():
    assert tr("tab_load", "EN") == "Load"
    assert tr("tab_load", "JA") == "読み込み"


def test_missing_key_falls_back_to_key():
    assert tr("no_such_key", "JA") == "no_such_key"


def test_missing_language_falls_back_to_english():
    # A key defined only implies EN fallback when the language is unknown.
    assert tr("tab_load", "ZZ") == "Load"


def test_formatting():
    assert tr("loaded_n", "EN", n=3) == "Loaded 3 sample(s)."
    assert "3" in tr("loaded_n", "JA", n=3)
