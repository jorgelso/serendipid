"""The Instagram-export import scripts' parsing and ordering (no network)."""

import json

import import_saved_instagram as importer
import import_saved_instagram_by_collection as by_collection


def _post(code, caption=""):
    return {"title": "", "dict": [
        {"label": "URL", "value": f"https://www.instagram.com/reel/{code}/"},
        {"label": "Caption", "value": caption},
    ]}


def _collection(name, codes):
    return {"title": "", "label_values": [
        {"label": "Name", "value": name},
        {"title": "Media", "dict": [_post(c, f"caption {c}") for c in codes]},
    ]}


EXPORT = [_collection("Alpha", ["A1", "A2", "SHARED"]), _collection("Beta", ["B1", "SHARED"])]


def test_collections_export_is_recognised_and_parsed(tmp_path):
    assert importer.looks_like_collections_export(EXPORT)
    assert not importer.looks_like_all_posts_export(EXPORT)

    path = tmp_path / "saved_collections.json"
    path.write_text(json.dumps(EXPORT))
    records = importer.parse_export(path)

    assert [(folder, importer.shortcode_for(url)) for folder, url, *_ in records] == [
        ("Alpha", "A1"), ("Alpha", "A2"), ("Alpha", "SHARED"), ("Beta", "B1"), ("Beta", "SHARED")]
    grouped = importer.group_by_url(records)
    shared = next(url for url in grouped if "SHARED" in url)
    assert grouped[shared] == ["Alpha", "Beta"]


def test_reverse_within_collections_keeps_collection_order(tmp_path):
    path = tmp_path / "saved_collections.json"
    path.write_text(json.dumps(EXPORT))
    reversed_records = importer.reverse_within_collections(importer.parse_export(path))
    assert [(f, importer.shortcode_for(u)) for f, u, *_ in reversed_records] == [
        ("Alpha", "SHARED"), ("Alpha", "A2"), ("Alpha", "A1"), ("Beta", "SHARED"), ("Beta", "B1")]


def test_priority_folder_is_scheduled_first(tmp_path):
    path = tmp_path / "saved_collections.json"
    path.write_text(json.dumps(EXPORT))
    records = by_collection.reorder_by_collection_priority(importer.parse_export(path), priority_folder=" beta ")
    assert importer.ordered_folder_names(records) == ["Beta", "Alpha"]
    assert [importer.shortcode_for(u) for u in importer.group_by_url(records)] == ["B1", "SHARED", "A1", "A2"]


def test_both_scripts_share_one_parser_and_one_run_loop():
    assert by_collection.run_import is importer.run_import
    regular = {a.dest for a in importer.build_arg_parser()._actions}
    prioritised = {a.dest for a in by_collection.build_arg_parser()._actions}
    assert prioritised - regular == {"priority_folder"}
    assert regular <= prioritised


def test_statuses_the_backend_owns_never_count_as_a_failed_attempt():
    assert importer.HANDED_OFF_TO_SERVER == {202, 409, 503}


def test_progress_counts_only_posts_that_are_not_saved_yet(tmp_path, monkeypatch, capsys):
    export = tmp_path / "saved_collections.json"
    export.write_text(json.dumps([_collection("Recipes", ["OLD1", "NEW1", "GONE1", "NEW2"])]))
    calls = []

    def fake_api(method, base_url, path, api_key, json_body=None, timeout=600.0):
        calls.append((method, path, json_body))
        if path == "/instagram-export/known":
            return {"saved": ["OLD1"], "deleted": ["GONE1"]}
        if path == "/collections" and method == "GET":
            return {"data": []}
        return {"cached": False}

    monkeypatch.setattr(importer, "api_request", fake_api)
    monkeypatch.setattr(importer.time, "sleep", lambda _s: None)
    state_file = tmp_path / "state.json"
    args = importer.build_arg_parser().parse_args(
        [str(export), "--api-key", "k", "--state-file", str(state_file)]
    )
    importer.run_import(args)

    out = capsys.readouterr().out
    assert "4 post(s) in the export: 1 already in the library, 1 skipped (deleted, or given up on), 2 to import." in out
    assert "[1/2] Analyzing" in out and "[2/2] Analyzing" in out and "/4]" not in out

    analyzed = [body["url"] for method, path, body in calls if path == "/analyze"]
    assert len(analyzed) == 2 and all("NEW" in u for u in analyzed)

    statuses = {e["shortcode"]: e for e in json.loads(state_file.read_text())["posts"].values()}
    assert statuses["OLD1"]["status"] == "success" and statuses["OLD1"]["assigned_folders"] == ["Recipes"]
    assert statuses["GONE1"]["status"] == "permanently_skipped"
    assert statuses["NEW1"]["status"] == statuses["NEW2"]["status"] == "success"
