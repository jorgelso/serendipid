# Creativity section: Style and Recommendations

Two tabs of the Creativity section (`/creativity` in the web app) only show posts. This file says what exists and what could be added. The Library, its main part, is described in `docs/CREATIVITY.md`.

## What exists

- **Style**: saved posts about how to dress, plus hair and grooming when it is about personal look.
- **Recommendations**: saved posts that recommend something to watch, read, play or listen to, split into Movies, Shows, Anime, Videos, Substacks, Books and Other. Each card says what it recommends. A post by someone who points people to their own Substack counts too, whatever it is about.

Sorting never adds a post on one of these tabs to the Library. A post can still be on both if it was in the Library first, or if you add it yourself. Nothing else in the app uses this sorting.

## How it works

1. A cheap text model reads each post's stored title, category, tags and the start of its summary and caption, 25 posts per call, and puts the post on one shelf: `style`, `recommendation` or `none`. It does not look at the video. Mentions of Substack are looked up in the full summary and caption, because they usually come at the end.
2. The answer is saved in the `post_shelves` table. Each post is sorted once.
3. New posts are not sorted automatically. The page shows how many are waiting and has a "Sort now" button. `backend/scripts/sort_shelves.py` does the same from a terminal.
4. Hidden posts and posts in sensitive folders are never sent to the model or shown.

The code is `backend/core/creative/shelves.py` (prompt and sorting), `backend/routes/creative.py` (API) and `serendipid-web/src/components/ShelfView.tsx` (page).

To sort everything again after changing the prompt, delete the rows with `source = 'ai'` from `post_shelves` and run the script.

## What could be added

Both tabs:

- [ ] Correct a misplaced post by hand. Do this first. The table is ready: rows with `source = 'manual'` are never overwritten. It needs an API route and a small menu on the card.
- [ ] Include `post_shelves` in the `/export` backup. Needed once there are manual corrections, because those cannot be recreated.
- [ ] Sort new posts automatically after their analysis finishes.

Style:

- [ ] Store attributes per post: garments, occasion, season, colours, budget. Then filter by them.
- [ ] Outfit ideas that combine several saved posts.
- [ ] Taste signals: which looks get rated or opened most, and more of those first.
- [ ] Look at the frames instead of only the text, for posts whose summary says little about the clothes.

Recommendations:

- [ ] Mark each one as "want to watch" or "watched".
- [ ] Extract the titles from lists ("10 movies to watch"), so one post gives ten entries and duplicates can be merged.
