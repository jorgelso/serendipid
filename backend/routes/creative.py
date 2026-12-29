"""
The Creativity section: its Library with a page per post, project ideas and
projects, costs, and the Style and Recommendations tabs.

Routes: /creative
Registered on the app by api.py. Shared state and helpers come from
api_common.py. The work itself is in core/creative/.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import logger, verify_token
import threading
from typing import Annotated, List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, StringConstraints
from core import app_config
from core.creative import found, ideas, look, manual, research, search, taste, techniques
from core.creative.jobs import runner
from core.creative.scope import sort_creative
from core.creative.shelves import sort_posts
from core.database import get_db

router = APIRouter()

# One sort at a time. In memory only: every batch is saved as it returns, so
# a restart loses nothing but this flag.
_sort_lock = threading.Lock()
_sort_error = None
# Two open pages must not make two sets for the same week.
_found_lock = threading.Lock()
_research_lock = threading.Lock()


def _run_sort():
    """Background thread body. Entered with _sort_lock held."""
    global _sort_error
    try:
        db = get_db()
        shelves = sort_posts(db, db.get_unsorted_posts())
        # After the shelves: only posts on neither tab are asked about.
        library = sort_creative(db)
        _sort_error = shelves["error"] or library["error"]
        logger.info(f"Creativity: {shelves['sorted']} post(s) sorted, {shelves['unsorted'] + library['left']} left")
    except Exception as e:
        _sort_error = str(e)
    finally:
        _sort_lock.release()
    if _sort_error:
        logger.error(f"Creativity: sorting failed: {_sort_error}")


@router.get("/creative/shelves")
async def get_shelves(token: str = Depends(verify_token)):
    """Every post on a shelf, how many posts are not sorted yet, whether a
    sort is running and why the last one failed (null if it didn't)."""
    db = get_db()
    return {
        "success": True,
        "shelves": db.get_shelved_posts(),
        "unsorted": db.count_unsorted_posts(),
        "sorting": _sort_lock.locked(),
        "error": _sort_error,
    }


@router.post("/creative/shelves/sort")
async def start_sort(token: str = Depends(verify_token)):
    """Sort the posts that are not sorted yet in the background and return at
    once; poll GET /creative/shelves or /creative/status. Does nothing if a
    sort is running."""
    global _sort_error
    started = _sort_lock.acquire(blocking=False)
    if started:
        _sort_error = None
        threading.Thread(target=_run_sort, daemon=True).start()
    return {"success": True, "started": started}


# ── Library ────────────────────────────────────────────────────────────────

def _status(db, posts: list) -> dict:
    jobs = [p["job"] for p in posts]
    return {
        "total": len(posts),
        "analysed": sum(p["role"] is not None for p in posts),
        "waiting": jobs.count("waiting"),
        "sent": jobs.count("sending") + jobs.count("sent"),
        "failed": jobs.count("failed"),
        "working": runner.running,
        # Why the analysis stopped early or is stuck: null, "limit" or a message.
        "problem": runner.problem,
        "undecided": db.count_unsorted_posts() + db.count_undecided_creative(),
        "sorting": _sort_lock.locked(),
        "sort_error": _sort_error,
        # Whether /creative/manual has something to show.
        "manual": manual.available(),
        "spent_usd": db.creative_spent_usd(),
        "reserved_usd": db.creative_reserved_usd(),
        "limit_usd": app_config.creative_monthly_limit_usd(),
        "look_usd": db.creative_look_usd() or look.TYPICAL_USD,
    }


@router.get("/creative/library")
def get_library(token: str = Depends(verify_token)):
    """Every post of the section, with a summary of its record (null fields
    when it was not analysed yet), and the section's status."""
    db = get_db()
    posts = db.get_creative_library()
    return {"success": True, "posts": posts, "status": _status(db, posts)}


@router.get("/creative/status")
def get_status(token: str = Depends(verify_token)):
    """Progress and costs only, for polling."""
    db = get_db()
    return {"success": True, "status": _status(db, db.get_creative_library())}


class AnalyseRequest(BaseModel):
    shortcodes: Optional[List[str]] = Field(None, description="Leave out for every post without a record")
    again: bool = Field(False, description="Also analyse posts that already have a record")


@router.post("/creative/analyse")
def analyse(req: AnalyseRequest, token: str = Depends(verify_token)):
    """Queue posts for analysis and return at once. This costs money, within
    the monthly limit. Also continues a queue that stopped."""
    if req.again and not req.shortcodes:
        raise HTTPException(status_code=400, detail="Name the posts to analyse again.")
    db = get_db()
    queued = db.queue_creative(req.shortcodes, req.again)
    runner.start(db)
    return {"success": True, "queued": queued}


@router.delete("/creative/analyse")
def cancel_analysis(token: str = Depends(verify_token)):
    """Drop what was not sent yet. Posts already sent are paid for and finish."""
    return {"success": True, "cancelled": get_db().cancel_waiting_creative()}


@router.get("/creative/search")
def search_library(q: str = Query(..., min_length=1, max_length=300), token: str = Depends(verify_token)):
    """Posts whose statements match, best first, with the matching statements.
    A minus in front of a word excludes it; double quotes ask for exact words."""
    db = get_db()
    return {"success": True, "results": search.search(db, q, search.embedder(db))}


@router.get("/creative/posts/{shortcode}")
def get_creative_post(shortcode: str, token: str = Depends(verify_token)):
    """One post's record, measurements, job and corrections. `techniques` says
    which shared names its techniques have, how many posts share each, and
    which other posts teach it."""
    db = get_db()
    post = db.get_creative_post(shortcode)
    if not post:
        raise HTTPException(status_code=404, detail="Post not found")
    return {"success": True, "post": {**post, "techniques": techniques.of_post(db, shortcode)}}


@router.get("/creative/techniques")
def get_techniques(token: str = Depends(verify_token)):
    """The shared technique names in use, by group, with how many posts have and teach each."""
    return {"success": True, "groups": techniques.overview(get_db())}


class ScopeRequest(BaseModel):
    in_scope: bool


@router.post("/creative/posts/{shortcode}/scope")
def set_scope(shortcode: str, req: ScopeRequest, token: str = Depends(verify_token)):
    """The owner's decision whether a post belongs in the Library. Final: sorting never changes it."""
    db = get_db()
    if not db.get_creative_post(shortcode):
        raise HTTPException(status_code=404, detail="Post not found")
    db.save_creative_scope({shortcode: (req.in_scope, None)}, "owner")
    if not req.in_scope:
        db.drop_creative_job(shortcode)
    return {"success": True}


class WrongRequest(BaseModel):
    kind: Literal["one_line", "claim", "mood", "style", "theme", "technique", "step", "need", "item", "offer"]
    text: str
    wrong: bool = True


@router.post("/creative/posts/{shortcode}/wrong")
def set_wrong(shortcode: str, req: WrongRequest, token: str = Depends(verify_token)):
    """Mark one statement as wrong, or take that back. Wrong statements are left out of search."""
    if not get_db().set_statement_wrong(shortcode, req.kind, req.text, req.wrong):
        raise HTTPException(status_code=404, detail="This post has no such statement")
    return {"success": True}


class ReferenceRequest(BaseModel):
    reference: bool


@router.post("/creative/posts/{shortcode}/reference")
def set_reference(shortcode: str, req: ReferenceRequest, token: str = Depends(verify_token)):
    """The owner saved this post because they want to do something like it, or
    takes that back. Also puts the post in the Library. Nothing is analysed or paid."""
    db = get_db()
    if not db.get_creative_post(shortcode):
        raise HTTPException(status_code=404, detail="Post not found")
    db.set_creative_reference(shortcode, req.reference)
    return {"success": True}


# ── Project ideas ──────────────────────────────────────────────────────────

class ChosenPost(BaseModel):
    shortcode: str
    want: str = Field("", max_length=300, description="What the owner wants from this post")


class ChangeRequest(BaseModel):
    round: int
    idea: int = Field(..., ge=0, description="Which idea of the round, from 0")
    text: str = Field(..., min_length=1, max_length=500)


class IdeasRequest(BaseModel):
    posts: List[ChosenPost] = Field([], max_length=ideas.MAX_POSTS)
    brief: str = Field("", max_length=1000, description="What the owner wants to make")
    limit: str = Field("", max_length=300)
    change: Optional[ChangeRequest] = Field(None, description="Rewrite one idea instead; the rest is taken from its round")


@router.get("/creative/ideas")
def get_rounds(token: str = Depends(verify_token)):
    """Every request for ideas with its answer, newest first."""
    db = get_db()
    return {
        "success": True,
        "rounds": db.get_creative_rounds(),
        "about": app_config.creative_about_you(),
        "ideas_usd": db.creative_ideas_usd() or ideas.TYPICAL_USD,
        # How often the idea with a post of the app's choice was kept, and whether it is still made.
        "mixed": {**db.creative_mixed_ideas(), "on": ideas.brings_in_another(db)},
    }


@router.post("/creative/ideas")
def start_round(req: IdeasRequest, token: str = Depends(verify_token)):
    """Write project ideas from the chosen posts, a wish, or both, in the
    background. This costs money, within the monthly limit. Poll
    GET /creative/ideas/{id}."""
    db = get_db()
    wish = {"posts": [p.model_dump() for p in req.posts], "brief": req.brief.strip(), "limit": req.limit.strip()}
    if req.change:
        base = db.get_creative_round(req.change.round)
        if not base or req.change.idea >= len(base["ideas"]):
            raise HTTPException(status_code=404, detail="That idea does not exist any more.")
        idea = {k: v for k, v in base["ideas"][req.change.idea].items() if k in ideas.SCHEMA["properties"]["ideas"]["items"]["properties"]}
        idea["lines"] = [{**line, "source": "NEW"} if line["source"] == "HIDDEN" else line for line in idea["lines"]]
        wish = {**base["request"], "change": {"round": req.change.round, "text": req.change.text, "idea": idea}}
        if not wish["posts"]:
            # The app had chosen them itself.
            used = dict.fromkeys(line["source"] for line in idea["lines"])
            wish |= {"posts": [{"shortcode": sc, "want": ""} for sc in used if sc not in ideas.OWN_SOURCES], "app_chose": True}
    elif not wish["posts"] and not wish["brief"]:
        raise HTTPException(status_code=400, detail="Choose a post or say what you want to make.")
    names = [p["shortcode"] for p in wish["posts"]]
    if len(set(names)) < len(names):
        raise HTTPException(status_code=400, detail="A post was chosen twice.")
    analysed = {p["shortcode"] for p in db.get_creative_library() if p["role"]}
    if missing := [sc for sc in names if sc not in analysed]:
        raise HTTPException(status_code=400, detail=f"Not in the Library, or not analysed yet: {', '.join(missing)}")
    limit = app_config.creative_monthly_limit_usd()
    if db.creative_spent_usd() + db.creative_reserved_usd() >= limit:
        raise HTTPException(status_code=409, detail=f"The monthly limit of ${limit:.2f} is reached. Raise it on the Costs page.")
    return {"success": True, "id": ideas.start(db, wish)}


@router.get("/creative/ideas/{round_id}")
def get_round(round_id: int, token: str = Depends(verify_token)):
    found = get_db().get_creative_round(round_id)
    if not found:
        raise HTTPException(status_code=404, detail="Ideas not found")
    return {"success": True, "round": found}


class AboutRequest(BaseModel):
    text: str


@router.post("/creative/about")
def set_about(req: AboutRequest, token: str = Depends(verify_token)):
    """What project ideas should know about the owner."""
    try:
        app_config.import_config({"creative_about_you": req.text})
    except app_config.ConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"success": True}


class SaveProjectRequest(BaseModel):
    round: int
    idea: int = Field(..., ge=0)


class ProjectChanges(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=120)
    status: Optional[Literal["idea", "doing", "done", "dropped"]] = None
    notes: Optional[str] = Field(None, max_length=50_000)
    board_id: Optional[str] = None


@router.get("/creative/projects")
def get_projects(token: str = Depends(verify_token)):
    """The ideas the owner kept, last changed first."""
    return {"success": True, "projects": get_db().get_creative_projects()}


@router.post("/creative/projects")
def save_project(req: SaveProjectRequest, token: str = Depends(verify_token)):
    """Keep one idea of a round."""
    project_id = get_db().save_creative_project(req.round, req.idea)
    if project_id is None:
        raise HTTPException(status_code=404, detail="That idea does not exist any more.")
    return {"success": True, "id": project_id}


@router.get("/creative/projects/{project_id}")
def get_project(project_id: int, token: str = Depends(verify_token)):
    projects = get_db().get_creative_projects(project_id)
    if not projects:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"success": True, "project": projects[0]}


@router.patch("/creative/projects/{project_id}")
def update_project(project_id: int, req: ProjectChanges, token: str = Depends(verify_token)):
    changes = {k: v for k, v in req.model_dump(exclude_unset=True).items() if v is not None or k == "board_id"}
    if not changes:
        raise HTTPException(status_code=400, detail="Nothing to change.")
    if not get_db().update_creative_project(project_id, **changes):
        raise HTTPException(status_code=404, detail="Project not found")
    return {"success": True}


@router.delete("/creative/projects/{project_id}")
def delete_project(project_id: int, token: str = Depends(verify_token)):
    """Deletes what was found out for it too."""
    if any(r["state"] == "working" for r in get_db().get_creative_research(project_id=project_id)):
        raise HTTPException(status_code=409, detail="Something is still being found out for this project. Wait until it is done.")
    if not get_db().delete_creative_project(project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    return {"success": True}


# ── Web research ───────────────────────────────────────────────────────────

class ResearchRequest(BaseModel):
    shortcode: Optional[str] = Field(None, description="Research this post, or")
    project_id: Optional[int] = Field(None, description="something for this project; then a question is needed")
    question: str = Field("", max_length=500, description="Leave out to ask how to get the look of the post")


@router.get("/creative/research")
def get_research(shortcode: Optional[str] = None, project_id: Optional[int] = None, token: str = Depends(verify_token)):
    """What was found out on the web for one post or one project, newest first,
    and what one more costs. Poll this while one is `working`."""
    db = get_db()
    if (shortcode is None) == (project_id is None):
        raise HTTPException(status_code=400, detail="Name a post or a project.")
    if shortcode is not None and not db.get_creative_post(shortcode):
        raise HTTPException(status_code=404, detail="Post not found")
    measured = db.creative_research_usd()
    return {"success": True, "research": db.get_creative_research(shortcode, project_id),
            "usd": measured or research.TYPICAL_USD, "usd_measured": measured is not None}


@router.post("/creative/research")
def start_research(req: ResearchRequest, token: str = Depends(verify_token)):
    """Search the web in the background. This costs money, within the monthly limit."""
    db, question = get_db(), req.question.strip()
    if (req.shortcode is None) == (req.project_id is None):
        raise HTTPException(status_code=400, detail="Name a post or a project.")
    if req.shortcode is not None:
        post = db.get_creative_post(req.shortcode)
        if not post or not post["record"]:
            raise HTTPException(status_code=404, detail="This post is not analysed yet.")
    elif not question:
        raise HTTPException(status_code=400, detail="Say what you want to find out.")
    elif not db.get_creative_projects(req.project_id):
        raise HTTPException(status_code=404, detail="Project not found")
    limit = app_config.creative_monthly_limit_usd()
    if db.creative_spent_usd() + db.creative_reserved_usd() >= limit:
        raise HTTPException(status_code=409, detail=f"The monthly limit of ${limit:.2f} is reached. Raise it on the Costs page.")
    with _research_lock:  # two tabs must not pay for the same thing
        if any(r["state"] == "working" for r in db.get_creative_research(req.shortcode, req.project_id)):
            raise HTTPException(status_code=409, detail="Research for this is already running.")
        return {"success": True, "id": research.start(db, req.shortcode, req.project_id, question)}


@router.post("/creative/research/{research_id}/check")
def check_research(research_id: int, token: str = Depends(verify_token)):
    """Run the second check of an answer that was saved without it."""
    if not research.check_again(get_db(), research_id):
        raise HTTPException(status_code=404, detail="There is nothing left to check.")
    return {"success": True}


@router.delete("/creative/research/{research_id}")
def delete_research(research_id: int, token: str = Depends(verify_token)):
    if not get_db().delete_creative_research(research_id):
        raise HTTPException(status_code=404, detail="Not found, or still running.")
    return {"success": True}


# ── Found for you, and what the owner likes ────────────────────────────────

@router.get("/creative/found")
def get_found(token: str = Depends(verify_token)):
    """This week's finds and the ones that were kept. Makes a new set when the
    last one is a week old. Costs nothing: no model is called."""
    with _found_lock:
        finds = found.this_week(get_db())
    newest = finds[0]["created_at"] if finds else None
    answers = [f["answer"] for f in finds if f["answer"]]
    return {
        "success": True,
        "week": [f for f in finds if f["created_at"] == newest and f["visible"]],
        "kept": [f for f in finds if f["created_at"] != newest and f["visible"] and f["answer"] == "kept"],
        "since": newest,
        "answered": len(answers),
        "kept_count": answers.count("kept"),
    }


class FindAnswer(BaseModel):
    answer: Optional[Literal["kept", "dismissed"]] = None


@router.post("/creative/found/{find_id}")
def answer_find(find_id: int, req: FindAnswer, token: str = Depends(verify_token)):
    """Keep a find, dismiss it, or take the answer back."""
    if not get_db().answer_creative_find(find_id, req.answer):
        raise HTTPException(status_code=404, detail="Find not found")
    return {"success": True}


ClaimText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class NewClaim(BaseModel):
    text: Optional[ClaimText] = Field(None, description="In the owner's own words, or")
    name: Optional[str] = Field(None, max_length=200, description='what the app counted, as "kind:name"')
    answer: Optional[Literal["yes", "no"]] = None


class ClaimChanges(BaseModel):
    text: Optional[ClaimText] = None
    answer: Optional[Literal["yes", "no"]] = None


@router.get("/creative/taste")
def get_taste(token: str = Depends(verify_token)):
    """What the owner seems to like, claim by claim, with the posts for and against."""
    return {"success": True, "claims": taste.claims(get_db()), "use_boards": app_config.creative_use_boards(),
            "liked": sum(level > 1 for level in taste.liked(get_db()).values()), "needed": taste.MIN_LIKED}


@router.post("/creative/taste")
def add_claim(req: NewClaim, token: str = Depends(verify_token)):
    """Write a claim down, or answer one the app counted."""
    db = get_db()
    if (req.text is None) == (req.name is None):
        raise HTTPException(status_code=400, detail="Give a text or a name.")
    if req.text:
        return {"success": True, "id": db.save_creative_claim(text=req.text)}
    counted = next((c for c in taste.claims(db) if c["name"] == req.name), None)
    if not counted or not req.answer:
        raise HTTPException(status_code=404, detail="There is no such claim to answer.")
    return {"success": True, "id": db.save_creative_claim(name=req.name, source="app", answer=req.answer, posts=counted["posts"])}


@router.patch("/creative/taste/{claim_id}")
def change_claim(claim_id: int, req: ClaimChanges, token: str = Depends(verify_token)):
    changes = {k: v for k, v in req.model_dump(exclude_unset=True).items() if v is not None or k == "answer"}
    if not changes or not get_db().update_creative_claim(claim_id, **changes):
        raise HTTPException(status_code=404, detail="Claim not found")
    return {"success": True}


@router.delete("/creative/taste/{claim_id}")
def delete_claim(claim_id: int, token: str = Depends(verify_token)):
    if not get_db().delete_creative_claim(claim_id):
        raise HTTPException(status_code=404, detail="Claim not found")
    return {"success": True}


class BoardsRequest(BaseModel):
    use: bool


@router.post("/creative/boards")
def use_boards(req: BoardsRequest, token: str = Depends(verify_token)):
    """Whether moodboards count for the order of finds."""
    app_config.import_config({"creative_use_boards": req.use})
    return {"success": True}


# ── Analysis made outside the app ──────────────────────────────────────────

@router.get("/creative/manual")
def get_manual(token: str = Depends(verify_token)):
    """Records, ideas and links of the analysis made by hand (see
    core/creative/manual.py), or `manual: null` when there is none."""
    return {"success": True, "manual": manual.overview(get_db().showable_posts) if manual.available() else None}


@router.get("/creative/manual/{shortcode}")
def get_manual_post(shortcode: str, token: str = Depends(verify_token)):
    """What the analysis made by hand says about one post."""
    post = manual.post(shortcode, get_db().showable_posts) if manual.available() else None
    if not post:
        raise HTTPException(status_code=404, detail="Post not found")
    return {"success": True, "post": post}


# ── Costs ──────────────────────────────────────────────────────────────────

@router.get("/creative/spend")
def get_spend(token: str = Depends(verify_token)):
    """What the section spent, per month, kind of work and model."""
    db = get_db()
    return {
        "success": True,
        "spend": db.get_creative_spend(),
        "spent_usd": db.creative_spent_usd(),
        "reserved_usd": db.creative_reserved_usd(),
        "limit_usd": app_config.creative_monthly_limit_usd(),
    }


class LimitRequest(BaseModel):
    usd: float


@router.post("/creative/limit")
def set_limit(req: LimitRequest, token: str = Depends(verify_token)):
    """Change the monthly limit. Posts that waited because of it go on."""
    try:
        app_config.import_config({"creative_monthly_limit_usd": req.usd})
    except app_config.ConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))
    runner.start(get_db())
    return {"success": True, "limit_usd": app_config.creative_monthly_limit_usd()}
