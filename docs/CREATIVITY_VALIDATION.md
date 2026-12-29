# Creativity section: testing with real API keys

The backend tests use fakes that answer in the documented shape. That proves the code around the model, not the model's answer. This file says what to try with real keys, what it costs, when to call it good, and what came out on 29 December 2026.

## Results of 29 December 2026 (about $3.70)

| Part | Result |
|---|---|
| 1. "Find out more" | Passed. Five runs: a post, a post with a question, two projects, a post whose maker names a source. Each ended within two minutes, $0.41 to $0.74. All sources shown support their sentence; the one step marked as the maker's is. The check corrected at least 5 statements of the first three runs. A connection cut during the second check kept the answer hidden as not checked, counted the cut request at its maximum, and "Check the sources" finished it without a new search. A pause of the API never came up |
| 2. Project ideas, prompt version 4 | Passed. Two rounds: 17 of 17 credited lines supported, three of six ideas near a confirmed taste, none near the denied one. Test 3, by the owner, is open |
| 3. A new post | Sorting 4 of 4, records and index complete. Technique names failed (3 of 5 right, 6 without a name) and are now given by a small model: 6 of 7, and 83% on 275 techniques |
| 4. Search | 14 of 20, then 21 of 24 with new questions. Titles in the index, other ways to rank, translating the question, and text-embedding-3-large were tried: none found 3 more of the 24, so nothing was changed |

What was changed because of it: a corrected step keeps its text, settings and tip apart (research prompt version 2), and `techniques.py` asks a model instead of comparing embeddings.

## How to test

Work on a copy of the database, never on the live one, and give the copy its own limit:

```bash
cd backend
sqlite3 serendipid.db ".backup /tmp/try.db"
echo '{"version": 1, "creative_monthly_limit_usd": 5}' > /tmp/try.json
SERENDIPID_CONFIG=/tmp/try.json DATABASE_PATH=/tmp/try.db .venv/bin/python -m uvicorn api:app --port 5071
```

The copy starts with this month's spending in it, so raise the limit by that much. Point a second web app at it with `SERENDIPID_API_URL`. Every request and its price is in the table `creative_spend`.

## 1. "Find out more"

Cost: about $0.63 each, at most about $1.60.

1. **Does it run at all?** Start one on a post with a visible effect. Expect `working`, then `done`. Then one with a question, and one on a project.
2. **Time.** `claude.send()` waits 600 seconds and does not stream. Write down how long step 1 takes. If any takes over 8 minutes, stream the request, or send it as a batch: the Batch API supports these tools at half the token price, and `jobs.py` shows how to poll one.
3. **A pause.** The API may stop with `pause_turn`, and the code then sends the unfinished answer back. Check in `creative_spend.usage` that a research with more than one `research` row for step 1 ended normally.
4. **Sources.** Read every source shown for three answers yourself. Pass: each page says what its sentence says, and no general advice is marked as said by the maker. With the same instructions followed outside the API, all sources of ten posts passed after the check.
5. **What the check changes.** Compare the answer of step 1 with the final one. In the trial, 28 of 71 statements were fully supported, 43 went further than their page and were corrected, none was missing from it. If the second model corrects nothing, it is not reading. Read the summary at the top as well: in the trial it was not part of the check, and two of ten said something of the maker that no source in the answer said. The check now rewrites it. Pass: it claims nothing the steps below it do not.
6. **The price.** After three, the page shows the measured average instead of the estimate. If it is far from $0.70, change `TYPICAL_USD`.
7. **Failure.** Take the network away during step 3: the answer must be kept as "not checked" and not shown, and "Check the sources" must finish it without paying for step 1 again. The cut request must appear on the Costs page as "without an answer"; compare it with the bill in the Anthropic Console.
8. **Tool versions.** The code uses `web_search_20250305` and `web_fetch_20250910`. Newer ones (`web_search_20260318`, `web_fetch_20260318`) filter results with code before the model reads them, which may be cheaper. Before switching, check that the whole page text still comes back in the answer: step 2 looks quotations up in it.

## 2. Project ideas

Version 4 adds confirmed tastes to the request, and may leave out the post the app adds by itself. Cost: about $0.20 a round.

1. Answer two or three guesses under "What you like" with True and one with Not true. Make ideas from two posts. Pass: the ideas use the chosen posts first, do not turn every idea into the confirmed taste, and avoid the denied one.
2. Read the credited lines next to the records. Pass: at least 95% supported. Version 3 had 104 of 107.
3. The open question is whether the ideas are better than those of a plain prompt. Only the person whose library it is can answer it, blind. Pass, fixed before the test: over ten sets of two against two cards, the app's card is ranked higher in at least 26 of 40 pairs, and in at least 7 sets they would start one of the app's.

## 3. A newly saved post, from start to end

Cost: about $0.04 a post. Save three creative posts and one that is not, then press "Sort now" and "Analyse" in the Library.

Pass: the one that is not creative stays out; each of the others gets a record; its techniques get shared names (table `creative_statements`, column `technique_by` is `app`), at least about 8 in 10 of them right; it appears in the filters and, if a saved tutorial fits, shows it.

## 4. Search by meaning

Cost: under one cent. Write 20 questions with the posts you expect, before you search. Pass: an expected post is among the first five for at least 16. Try some in another language than the captions.

## 5. After four weeks of use (free)

- **Found for you**: at least one in three finds kept. Read it from `GET /creative/found` (`answered`, `kept_count`). If a kind is never kept, drop it from `KINDS` in `found.py` instead of tuning it.
- **The mixed idea**: `GET /creative/ideas` returns `mixed`. After 30 rounds from single posts, the app stops adding a post of its own when you kept that idea in fewer than one in four.
- **Tastes**: how many guesses were called true. If most are not, raise `MIN_LIFT` in `taste.py`.

## When you change a prompt or a model

Raise the module's `PROMPT_VERSION`, repeat its test above on posts that were not used to write the change, and fix the pass rule before you look at any answer.
