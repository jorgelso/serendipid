# The Creativity section

Turns saved posts about photography, film, drawing, paper and other crafts into something you can work with: what makes a post work, how to get its look, which posts belong together, and ideas for things to make. It runs on the backend and your own API keys. It is not a chat.

What still has to be tested with real API keys is in [CREATIVITY_VALIDATION.md](CREATIVITY_VALIDATION.md). Ideas for the Style and Recommendations tabs are in [CREATIVITY_STYLE_TODO.md](CREATIVITY_STYLE_TODO.md). The rules for changing the code are in `backend/CLAUDE.md` and `serendipid-web/CLAUDE.md`.

## The pages

| Page | What it does | Costs money |
|---|---|---|
| Library (`/creativity`) | The creative posts, filtered by type, craft, technique, mood, style, theme, or your references. Search finds single moments | Only analysing new posts |
| A post (`/creativity/<shortcode>`) | What makes it work, how to get the look, techniques, saved tutorials that teach them, and "Find out more" | Only "Find out more" |
| Make | Three project ideas from one post, up to eight combined, a wish, or both | Yes |
| Projects | Ideas you kept, with a state, notes, a moodboard and "Find out more" | Only "Find out more" |
| Found for you | Up to three things a week you did not look for, and what the app thinks you like | No |
| Looks | Techniques, moods, styles and themes that come back, and which ones meet | No |
| Style, Recommendations | Posts that are kept out of everything above | Only sorting |
| Costs | What was spent on what, and the monthly limit | No |

Paid work starts only when you press a button that says what it costs. The exceptions cost a fraction of a cent: each search sends its words to be embedded, and at startup the backend finishes statements that have no embedding or technique name yet.

## How it works

**Single posts.** A cheap model decides from the text whether a post belongs, and from its frames when the text does not settle it. Code measures cuts, colors, brightness and camera movement and draws contact sheets. One model looks at the sheets, the caption and the transcript and writes a record. Every statement names its evidence: a time, a slide, a quotation or a measurement. Code drops the ones whose evidence does not hold up. The page shows whether something was seen, read, said, measured or only inferred.

**The collection.** A small model gives each technique a shared name from a fixed list, so that "sun behind them" and "rim light from the back" meet, and says whether a tutorial really teaches it or only uses it. From these names code links works to tutorials, counts which looks return and meet, and finds what goes in "Found for you". No model writes any of that.

**New things.** The idea maker reads records, never media. It can search the Library for a post that fills a gap. Every line names its post, and an idea that names a post the model was not shown is dropped. "Find out more" searches the web in three steps: one model searches and reads pages, code looks up every quotation in the page it came from, and a second model reads the pages again and corrects what goes further than the page, the summary included. What no page supports is shown as a suggestion. "The maker says so" appears only for words of the maker about that very work.

**Found for you** has four kinds: a saved tutorial that teaches a technique of something you like or saved lately; one technique in several crafts; something you saved long ago and never opened that goes with something you like; and a technique you save more often than before. A find is never repeated, a technique you dismiss never returns, a post and a technique rest for 60 days, and a kind you kept less than one time in four over the last six months pauses. When nothing is good enough, nothing new comes.

**What you like** counts what the posts you marked, rated or used have in common, against the whole Library. Each guess shows its posts, for and against. Nothing is used until you answer it: only claims you call true, or wrote yourself, are told to the idea maker. Saving a post is not taken as liking it.

## Costs and time

Measured in December 2026, unless it says estimate.

| Work | Model | Cost | Time |
|---|---|---|---|
| Deciding whether a post belongs | gpt-6-luna, claude-haiku-5-5 | under $0.001 a post | seconds for 15 posts |
| Analysing a post | claude-sonnet-5-6, batch | $0.035 | 469 posts in 47 minutes |
| Search index of a post | text-embedding-3-small | about $0.00002 | about a second |
| Technique names of a post | claude-haiku-5-5 | $0.0005 | a few seconds |
| Three ideas from up to five posts | claude-opus-5-6 | $0.14 to $0.22 | 41 to 57 s |
| Three ideas from six to eight posts | claude-opus-5-6 | $0.26 to $0.33 | 82 to 101 s |
| Changing one idea | claude-opus-5-6 | $0.10 | under a minute |
| "Find out more" | claude-sonnet-5-6, checked by claude-opus-5-6 | $0.41 to $0.74, $0.63 on average (5 runs), at most about $1.60 | 1 to 2 minutes |
| Finds, tastes, looks, filters | none | nothing | under 0.3 s on a library of 469 |

Twenty new creative posts a week cost about $3 a month. The monthly limit (`creative_monthly_limit_usd`) is checked before every request against the most that request can cost. A request that got no answer may still be on the bill, so it counts at the most it can cost ("Requests without an answer" on the Costs page). The limit counts a calendar month in UTC and knows nothing about the credit left on your account.

## How well it works

| Part | Test | Result |
|---|---|---|
| Records | 20 posts never seen before, statements judged blind by another model | 98% correct, 2% partly, none wrong |
| Records against an analysis made by hand | 142 posts with both | same kind of post in 89%; 33 of 40 techniques found by hand are clearly in the app's record, 4 partly, 3 missing |
| Technique names | 275 techniques of 70 posts, against a reader | 251 named, 83% of them the same; two readers agree on 83%. Of 40 it called taught, 35 are |
| Search | 44 questions written before searching, 17 of them in Spanish, one expected post each | the post is among the first five for 35: 14 of 20 in the first round, 21 of 24 in the second. Weakest in Spanish |
| Links from works to tutorials | 50 drawn at random, judged by a model | 24 helpful, 21 partly, 5 wrong |
| The same links, what they miss | 7 pairs found by hand | 2 found; 2 more works got other tutorials for the same technique. The rule prefers no link to a wrong one |
| Credited lines in ideas | 107 lines read next to the record; 17 more with the present prompt | 104 supported, 3 stretched, none invented; 17 of 17 |
| Research | 5 runs through the API, sources read by the lead model; before that 10 posts outside the API | every source shown supports its sentence |
| Found for you | 13 finds as the page would show them, judged by a model | 5 worth it, 8 dull, none wrong |
| Whether ideas are better than those of a plain prompt | blind, judged by models as a stand-in | no difference shown. Those judges do not predict the owner's taste, so this is open |

## Limits

- Sound is not heard. Statements about music and voice come from the transcript, the caption and loudness.
- Judges and analysts are mostly models of the same maker, so they may share blind spots.
- "Calm" and "cinematic" fit so many posts that they say little.
- Finds were tuned on one library and few judgements. Your Keep and Not for me are the real test.
- "Find out more" cannot open Instagram and reads no PDF files. Its prices come from the pages it read and get old.
- Technique names are a fixed list of 166. A new kind of technique has no name until someone adds one.
- One owner per backend. There are no user accounts.

## Extending it

- **Another craft**: add it to `DISCIPLINES` in `core/creative/look.py` and to `creativeLabels.ts`, say so in `creative_interests`, and raise `PROMPT_VERSION`. Old records stay valid.
- **More techniques**: add name and meaning to `core/creative/techniques.json`. It is used from the next post on. To try older statements that had no fitting name again, set their `technique` to NULL in `creative_statements` and restart.
- **Another kind of find**: write a function that yields finds in `core/creative/found.py`, add it to `KINDS`, and add its sentence to `FindCard.tsx`. Judge what it would show for ten simulated weeks before you switch it on: most first versions were dull.
- **Another model**: change the constant in the module that uses it, add its price to `claude.PRICES`, and repeat the test of that part. A cheaper model got 66% of its statements right where the present one gets 96%.
- **Training a model** was looked into and rejected for now. The first candidate is a small ranking of your own references on top of the stored embeddings. It is worth a test at about 150 creative posts with your own yes or no, and worth using only if it beats "newest first" on posts it has not seen. Your answers and kept ideas are stored for that.
