from pdfer.catalog.packs import social

BY = {t.slug: t for t in social.TOOLS}


def run(slug, **values):
    t = BY[slug]
    return t.run(t.inputs(values))


def test_weighted_counts_sms_and_combining_characters():
    rows = {
        r[0]: r
        for r in run("social-character-counter", input="猫 👨‍👩‍👧‍👦 https://example.test/path")["rows"]
    }
    assert rows["X standard post"][1] == 29
    assert social.sms_count("^" * 81) == ("GSM-7", 162, 2, 153, 143)
    assert social.sms_count("🐈" * 36) == ("Unicode (UTF-16)", 72, 2, 67, 61)
    assert social.sms_count("🐈" * 67)[2] == 3
    assert social.sms_count("^" * 153)[2] == 3
    assert social.sms_count("") == ("GSM-7", 0, 0, 160, 160)
    assert run("social-character-counter", input="e\u0301")["rows"][0][1] == 1


def test_caption_tags_and_reversible_blank_lines():
    source = "News #Café #CAFÉ\r\n\r\nMore #Updates"
    formatted = run("caption-formatter", input=source, extra="updates extra", platform="Instagram")
    assert formatted.endswith("#Café #Updates #extra")
    assert "\n\u2800\n" in formatted
    assert (
        run("line-break-formatter", input="one\n\u2800\n\u2063\ntwo", platform="Plain text") == "one\n\n\ntwo"
    )


def test_hashtag_phrases_case_sort_and_limit():
    assert (
        run(
            "hashtag-formatter",
            input="pacific coast, Morning light; #PACIFICcoast\nCAFÉ",
            order="Alphabetical",
            limit="2",
        )
        == "#Café #MorningLight"
    )
    assert (
        run("hashtag-formatter", input="Élan field #ÉLAN", split="Each word", case="lowercase")
        == "#élan #field"
    )


def test_thread_budget_numbering_and_url_boundaries():
    text = ("Mañana on the coast 👩‍🚀. " * 65) + " https://example.test/a?b=1"
    result = run("thread-splitter", input=text, platform="Mastodon", limit="41", numbering="Prefix")
    assert len(result["rows"]) >= 10
    for n, used, left, post in result["rows"]:
        assert used <= 41 and left >= 0 and post.startswith(f"{n}/{len(result['rows'])} ")
    result = run("thread-splitter", input="👩‍🚀" * 610, platform="Bluesky", numbering="Suffix")
    assert all(len(post.encode()) <= 3000 and used <= 300 for _, used, _, post in result["rows"])
