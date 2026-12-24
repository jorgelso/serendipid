"""
RAG chat threads.

Routes: /chat
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    logger,
    resolve_client_env,
    verify_token,
)
from fastapi import HTTPException, Header, Depends, Body
from pydantic import BaseModel
from typing import Optional
import asyncio
from core.database import get_db
from core.model_router import get_router
from core import rag
from fastapi import APIRouter

router = APIRouter()


class ChatThreadCreate(BaseModel):
    title: Optional[str] = None


class ChatMessageCreate(BaseModel):
    message: str


@router.post("/chat/threads")
async def create_chat_thread(req: ChatThreadCreate = Body(default=ChatThreadCreate()), token: str = Depends(verify_token)):
    """
    Create a new RAG chatbot conversation thread.
    Requires API authentication.
    """
    db = get_db()
    thread = db.create_chat_thread(title=req.title)
    if not thread:
        raise HTTPException(status_code=500, detail="Could not create chat thread.")
    return {"success": True, "data": thread}


@router.get("/chat/threads")
async def list_chat_threads(token: str = Depends(verify_token)):
    """
    List all RAG chatbot conversation threads, most-recently-updated first.
    Requires API authentication.
    """
    db = get_db()
    threads = db.list_chat_threads()
    return {"success": True, "count": len(threads), "data": threads}


@router.get("/chat/threads/{thread_id}")
async def get_chat_thread(thread_id: str, token: str = Depends(verify_token)):
    """
    Return a chat thread and its full message history.
    Requires API authentication.
    """
    db = get_db()
    thread = db.get_chat_thread(thread_id)
    if not thread:
        raise HTTPException(status_code=404, detail="Chat thread not found.")
    messages = db.get_chat_messages(thread_id)
    return {"success": True, "data": {**thread, "messages": messages}}


@router.post("/chat/threads/{thread_id}/messages")
async def send_chat_message(
    thread_id: str,
    req: ChatMessageCreate,
    token: str = Depends(verify_token),
    x_client_env: Optional[str] = Header(default=None, description="'dev' from a local `next dev` session; omitted/anything else counts as real usage")
):
    """
    Ask the RAG chatbot a question within a thread.

    Retrieves the saved posts most relevant to the question (same embeddings
    used by GET /search/semantic), asks the chat-task LLM (core/model_router.py's
    generate_chat_text — Gemini -> OpenAI[dedicated OPENAI_CHAT_API_KEY] ->
    local Ollama) to answer from that content plus recent thread history,
    persists both the user message and the assistant reply, and returns both.

    Requires API authentication.
    """
    db = get_db()
    thread = db.get_chat_thread(thread_id)
    if not thread:
        raise HTTPException(status_code=404, detail="Chat thread not found.")

    question = req.message.strip()
    if not question:
        raise HTTPException(status_code=400, detail="message must not be empty.")

    router = get_router()

    try:
        answer, sources, query_embedding = await asyncio.to_thread(rag.answer_question, router, db, thread_id, question)
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))

    try:
        db.log_search_query(question, query_embedding, source="chat", client_env=resolve_client_env(x_client_env))
    except Exception as e:
        logger.warning(f"Failed to log chat query: {e}")

    user_message = db.add_chat_message(thread_id, "user", question)
    assistant_message = db.add_chat_message(thread_id, "assistant", answer, sources=sources)
    db.touch_chat_thread(thread_id, title=question[:80])

    return {"success": True, "data": {"user_message": user_message, "assistant_message": assistant_message}}


@router.delete("/chat/threads/{thread_id}")
async def delete_chat_thread(thread_id: str, token: str = Depends(verify_token)):
    """
    Delete a chat thread and its messages.
    Requires API authentication.
    """
    db = get_db()
    deleted = db.delete_chat_thread(thread_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Chat thread not found.")
    return {"success": True}
