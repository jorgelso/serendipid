# Web styles

The app has several complete looks. The owner picks one on `/settings`; the choice is kept in a cookie for that browser. The interface calls them web styles. The code calls them skins, because "style" already names a section (`/style`) and the Style shelf.

| id | name | what it is |
|---|---|---|
| `catalogue` | Catalogue | A hand-kept card catalogue on paper. The room goes dark when a picture is the point. |
| `screening` | Screening Room | A dark cinema. One save is lit at a time. |
| `periodical` | Periodical | A magazine made from the saves. |
| `atlas` | Atlas | A pin board: prints, thread and a ruler of time. |
| `pulse` | Bright Pulse | The look the app had before. It has no skin: it is the components as written. |

If a style ever fails to draw, open `/api/web-style?set=pulse` to go back to the plain one.

## How a page gets its look

1. `src/app/layout.tsx` reads the cookie (`getWebStyle()` in `server.ts`) and writes `<html data-style="ID">`.
2. The skin's **tokens** give the app's colour, type and shape variables new values under that attribute. Every existing component changes with them.
3. The skin's **Shell** draws the navigation and whatever surrounds a page. `pulse` uses `NavBar`.
4. Shared components carry **hooks** (`data-ui="..."`). A skin's CSS lays them out and draws them its own way.
5. A few pages ask the skin for a **view**: its own body for that page, built from the same data. Without one, the page draws as before.

## Files

| path | owner | what |
|---|---|---|
| `styles.ts` | lead | The list of styles, the cookie name, the default. Safe to import anywhere. |
| `server.ts` | lead | `getWebStyle()`, `loadSkin()`, `skinView()`. Server only. |
| `types.ts` | lead | `SkinModule` and the props of every view. |
| `nav.ts` | lead | Every link of the app: the groups, the sections' tabs. All shells read it, so a new page shows up in every style. |
| `fonts.ts` | lead | Joins the skins' font variables for the root layout. |
| `WebStyleContext.tsx` | lead | `useWebStyle()` for a client component that must know the style. Prefer CSS. |
| `PostOpenContext.tsx` | lead | Whether a post opens in the dialog or on its page (see Seams). |
| `<id>/index.tsx` | that skin | Exports `skin: SkinModule`. |
| `<id>/skin.css` | that skin | All of its CSS. May `@import` partials from the same folder. |
| `<id>/fonts.ts` | that skin | Its `next/font` declarations, exported as `fontVars`. |
| `<id>/*` | that skin | Its components. |

A skin's builder writes only inside its own folder, with the exceptions under "Shared code" below.

## Writing a skin

### CSS

- Plain CSS in `skin.css`, outside any `@layer`. Unlayered CSS wins over every Tailwind utility whatever the specificity, which is what lets a skin restyle a component that carries utility classes.
- **Every selector starts with `[data-style="ID"]`.** All skins' CSS is loaded on every page; the attribute is the only thing that keeps them apart.
- The token block uses the attribute twice, `[data-style="ID"][data-style] { ... }`, so that it also wins over the `:root` blocks in `globals.css`.
- A skin has one fixed look. There is no light and dark pair: the root layout sets `data-theme="light"` for every skin, which switches off the old dark block. A state of the skin itself (for example the Catalogue's lights down) is an attribute the skin's own code sets, on `<html>` or below.
- Name your own classes with the skin's prefix: `cat-`, `scr-`, `per-`, `atl-`.
- Honour `prefers-reduced-motion`. `globals.css` already cuts transitions and animations; do not move things with script when it is set.
- Where the owner approved a prototype of the style, its sizes and spacing are the specification. Otherwise: text 12 px or more. Contrast WCAG AA for text. Focus visible on everything that takes focus. Nothing scrolls sideways at 390 px.

### Tokens every skin sets

Colours (they are Tailwind theme colours, so `bg-surface`, `text-ink-muted`, `border-line` and the rest follow):
`--color-bg`, `--color-surface`, `--color-surface-2`, `--color-ink`, `--color-ink-muted`, `--color-line`, `--paper-bg`, and for each of `coral`, `yellow`, `teal`, `lavender`, `mint`, `rose`, `sky`: `--color-X`, `--color-X-soft`, `--color-X-ink`; then `--color-danger`, `--color-danger-soft`.

The app uses `coral` as its main accent (links and actions are `text-coral-ink`), so map `coral` to the skin's accent. The other six are used for kinds and categories: give them quiet values from the skin's own palette that can still be told apart. `-ink` must reach AA on `-soft` and on the ground.

Type: `--skin-display`, `--skin-body`, `--skin-hand` (the faces behind `font-display`, the body and `font-hand`). Set them to variables from your `fonts.ts`.

Shape: Tailwind's own variables can be set too, for example `--radius-sm` to `--radius-4xl`, `--shadow-sm` to `--shadow-2xl`. Utilities with arbitrary values or `rounded-full` are not driven by variables: restyle those through hooks.

The `/space` page reads `--viz-series-1` to `--viz-series-24` and `--viz-neutral`. Leave them unless they fail on your ground.

### Fonts

Declare them in `<id>/fonts.ts` with `next/font/google` or `next/font/local` (files in `<id>/fonts/`, open licences only), each with a `variable` and `preload: false` except the one or two faces every page needs. Export `fontVars`: the `.variable` class names joined by spaces. No font may be requested from another server at run time.

### Shell

`Shell({ children })` draws everything inside `<body>`: navigation, `<main>`, anything around them. It must:

- take every link from `nav.ts` (groups, direct links, Admin, Settings) and offer Sign out (`POST /api/auth/logout`, then go to `/login`, as `NavBar` does);
- draw nothing but the page on `/login`;
- work at 390 px and with the keyboard, and mark the current page with `aria-current="page"`;
- keep `<main>` as the landmark around `children`.

The sections (Creativity, Life, Style) draw their own title and tabs inside the page (`data-ui="section-title"`, `data-ui="tabs"`). A shell that shows a section's tabs itself reads them from `SECTION_TABS` in `nav.ts` and hides the ones in the page with CSS.

### Views

`views` in the skin module is optional, and so is each view. Props are in `types.ts`.

| key | page | what the page gives |
|---|---|---|
| `Home` | `/` | first page of the feed, total, page size |
| `Post` | `/post/[shortcode]` | the post and its related posts |
| `Library` | `/creativity` | the query and the loaded Library |
| `Record` | `/creativity/[shortcode]` | the post, its record, the jump, names, research |
| `Project` | `/creativity/projects/[id]` | the project, names, whether its board exists, research |
| `WishBar` | every page of `/creativity` | nothing: the posts chosen for an idea come from `useWish()`. `isWishBarHidden()` in `WishBar.tsx` says where it stays away |

A view is a server component unless it says `"use client"`. It builds the page from the existing parts (`MediaViewer`, `RatingControls`, `ReferenceButton`, `ChooseButton`, `ResearchPanel` and so on), so that what they do stays in one place. A view must offer everything the plain page offers. If something is left out, it is a bug.

## Hooks

Shared components and pages carry `data-ui` on their meaningful elements. Skins style these and never Tailwind class names.

| `data-ui` | on | extra attributes |
|---|---|---|
| `page` | the outer wrapper of a page | |
| `page-title` | a page's `h1` | |
| `page-intro` | the line under it | |
| `section-title` | the `h1` a section layout draws (Creativity, Life, Style) | |
| `section` | a block of a page with its own heading | |
| `heading` | an `h2` or `h3` that names a block | |
| `panel` | a bordered or filled box that groups content and is not a post | |
| `notice` | a message box or an empty-state line | `data-tone="danger"`, `"info"`, `"empty"`, `"ok"` |
| `button` | every `button`, and every link that looks like a button | `data-variant="primary"`, `"secondary"`, `"quiet"`, `"danger"`, `"icon"` |
| `field` | `input` (text-like), `textarea`, `select` | |
| `check` | checkbox, radio | |
| `label` | the label of a field | |
| `tabs`, `tab` | a row of links between pages or views, and each link | the current one has `aria-current` |
| `filters`, `filter` | a row of toggles that narrow a list, and each toggle | the set one has `aria-pressed="true"` or `data-active="true"` |
| `chip` | a small label that is not pressed | `data-kind="category"`, `"language"`, `"tag"`, `"status"`, `"count"`, `"score"` |
| `post-card` | the card of one post | |
| `post-thumb`, `post-badges`, `post-title`, `post-meta`, `post-summary`, `post-tags`, `post-actions` | its parts | |
| `feed` | a list or grid of post cards | |
| `grid` | any other grid of tiles | |
| `tile` | one tile of such a grid | |
| `thumb` | the frame around a picture or video still | |
| `media` | the player or carousel of a post | |
| `media-controls` | its buttons | |
| `modal`, `modal-backdrop` | a dialog and what is behind it | |
| `menu` | a list that opens from a button | |
| `toolbar` | a bar of actions that stays in view | |
| `table` | a table, or rows laid out as one | |
| `row` | one row of a list that is not a card | |
| `stat` | a number with its label | |
| `prose` | long text from markdown | |
| `glyph` | a pictograph used as an icon, wrapped in a `span` with `aria-hidden="true"` | `data-glyph="trash"`, `"star"`, `"close"`, `"edit"` and so on |

More specific hooks, each on one or a few components:

| `data-ui` | where | what it marks |
|---|---|---|
| `post-body` | `PostCard` | the text part of the card, under the picture |
| `post-detail` | `PostDetail` | its root, in the dialog and on the post page |
| `reason` | recommendation and rediscovery cards | the "Because you ..." line above a card |
| `rating`, `rating-group` | `RatingControls` | the two scales; each group has `data-kind` "Enjoyment" or "Matters to me" |
| `page-index` | `CreativeReel`, Looks | the "On this page" links |
| `disclosure` | several pages | a `details` that has no box of its own |
| `actions` | study guides | a row of buttons that does not stay in view |
| `chat-log`, `chat-message` | chat | the list of messages; a message has `data-kind` "user" or "assistant" |
| `dropzone` | uploads | a label that takes dropped files; `data-active` while something is over it |
| `table-frame` | admin | the scrolling box around a table |
| `meter`, `meter-fill`, `progress` | `StatBars`, jobs | a bar and its filled part |
| `swatch` | legends | a square or dot of colour that is a key |
| `switch` | `CheckBatchesButton` | an on/off switch |
| `log` | admin | the output of a job |
| `skeleton` | feeds | a placeholder while something loads |
| `toasts` | `StuckReels` | the stack of pop-up messages; each one is a `notice` |
| `seen-veil`, `select-mark` | `BoardPostsGrid` | the wash over a watched post; the tick in select mode |
| `pictures` | `TasteList` | the strip of small pictures for and against |
| `space` | `/space` | the full-screen root. It is not a `page`: padding would break the canvas |
| `masthead`, `corkboard`, `ephemera`, `tape`, `pin`, `cutout` | study guides | the scrapbook parts: title block, board, scattered marks, tape strip, pin, cut-out letters |

Glyph names in use: `trash`, `star`, `edit`, `close`, `check`, `caret`, `pin`, `folder`, `heart`, `play`, `warning`, `upload`, `spark`, `scissors`, `bookmark`, `globe`, `mic`, `film`, `box`, `smile`, `thumb`, `arrow`, `reset`, `help`, `plus`, `sort`, `refresh`, `forward`, `liked`, `loved`, and `custom`, which is an icon the owner chose for a board: a skin may restyle it but must still show it.

Things to know when styling:

- The button that opens a post from its picture sits inside `post-thumb` and has no `button` hook, so no style draws it as a button. Reach it as `[data-ui="post-thumb"] > button`. Where a style opens posts on their page (see Seams) it is a link instead: `[data-ui="post-thumb"] > a`.
- `post-title` is on the card's `h3` and on `PostDetail`'s `h2`.
- All four corners of a card's picture carry `post-badges`.
- `filters` can nest (`BrowseFilters`). A set filter has `aria-pressed="true"` or `data-active="true"`.
- `Markdown.tsx` has no wrapper, so long text is reached through whatever holds it.

If an element needs a hook that is not here, add the name to this table in the same change.

## Shared code

Shared components, pages, `lib/` and the files marked "lead" belong to every style. A skin's builder may change them only in these ways, and lists each change when handing back:

- add a `data-ui` hook (and its extra attributes) where one is missing;
- add an optional prop, an exported hook or a context that lets a skin reuse a component's logic with other markup. With the prop left out the component must draw and behave exactly as before.

Never reorder, reformat or rename in a shared file, and never change what a component does. Read the file again just before editing it: someone else may have changed it a minute ago.

## Adding a feature later

Build it with the tokens (`bg-surface`, `text-ink`, `border-line`, `font-display`) and put the hooks from the table on its parts. Every style then draws it without further work. Add its link to `nav.ts`, not to a shell. A page needs a view only when a style must compose it differently.

## Words that are fixed

The Creativity actions are called "Mark as a reference" and "Use for an idea" (`ReferenceButton`, `ChooseButton`). Some prototypes said "mine" and "pick"; the app does not. A skin shows the app's words.

## Seams

What shared components export so that a skin can reuse their logic with other markup.
- `PostOpenContext.tsx`: how a post opens from a list. The default is `"modal"` (`PostModal` over the list). A Shell that wraps its page in `<PostOpenProvider value="page">` makes the picture of a `PostCard` a link to `/post/[shortcode]`, and a point in `/space` goes there too. Atlas does. A new component that opens a post from a list asks `usePostOpening()`.
- `RecommendationsRail.tsx`: `useRecommendations()` (the picks, their reasons, the scorer in use, loading and errors) and `RECOMMENDATION_STRATEGIES` (the scorers and their labels).
- `CreativeReel.tsx`: the optional prop `renderMedia({ jump, onVideoTimeUpdate })` puts a style's own player where `MediaViewer` stands.
- `WishBar.tsx`: `isWishBarHidden(pathname)`, the pages of Creativity where the bar of chosen posts stays away. The section's layout draws a style's own `WishBar` view when it has one.
- `src/app/api/atlas/{plate,picks,find}`: routes of the Atlas style alone. They only read the cached export, the themes and the recommendations; no backend route was added for them.
