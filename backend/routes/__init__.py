"""Route modules for the Serendipid API, one per route group. api.py
includes each module's `router` in ROUTERS order (the order the groups
first appeared in the original single-file api.py)."""

from routes import ops, analysis, posts, chat, study_guides, collections, eloquence, data, followers, settings, creative

ROUTERS = [ops.router, analysis.router, posts.router, chat.router, study_guides.router, collections.router, eloquence.router, data.router, followers.router, settings.router, creative.router]

# The Life and Style sections (routes/personal.py). Kept on lines of its own.
from routes import personal  # noqa: E402

ROUTERS.append(personal.router)
