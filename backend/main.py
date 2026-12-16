import json
import os
import aiosqlite
import httpx

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel


ROOT = Path(r"D:\LocalAI\Workspace")
DATA = ROOT / "data"
DB_PATH = DATA / "claw_ai.db"

OLLAMA_URL = "http://127.0.0.1:11434"
DEFAULT_MODEL = "claw-assistant"

# Set this to the Claw's LAN IP or localhost.
ALLOWED_ORIGINS = os.getenv(
    "CLAW_ALLOWED_ORIGINS",
    "http://localhost:5173"
).split(",")


def now():
    return datetime.now(timezone.utc).isoformat()


@asynccontextmanager
async def lifespan(app: FastAPI):
    DATA.mkdir(parents=True, exist_ok=True)

    async with aiosqlite.connect(DB_PATH) as db:
        await db.executescript("""
        CREATE TABLE IF NOT EXISTS conversations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL DEFAULT 'New chat',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(conversation_id)
                REFERENCES conversations(id)
                ON DELETE CASCADE
        );
        """)
        await db.commit()

    yield


app = FastAPI(
    title="Claw AI Studio API",
    version="1.0.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type"],
)


class ChatRequest(BaseModel):
    conversation_id: int
    message: str
    model: str = DEFAULT_MODEL
    think: bool = False


@app.get("/api/health")
async def health():
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            response = await client.get(
                f"{OLLAMA_URL}/api/tags"
            )
            response.raise_for_status()

        return {
            "status": "online",
            "ollama": "connected",
            "database": str(DB_PATH)
        }

    except Exception:
        return {
            "status": "degraded",
            "ollama": "disconnected"
        }


@app.get("/api/models")
async def models():
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(
                f"{OLLAMA_URL}/api/tags"
            )
            response.raise_for_status()

        return response.json().get("models", [])

    except Exception:
        raise HTTPException(
            status_code=503,
            detail="Ollama is unavailable"
        )


@app.get("/api/conversations")
async def conversations():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        async with db.execute("""
            SELECT * FROM conversations
            ORDER BY updated_at DESC
        """) as cursor:
            rows = await cursor.fetchall()

    return [dict(row) for row in rows]


@app.post("/api/conversations")
async def create_conversation():
    async with aiosqlite.connect(DB_PATH) as db:
        cursor = await db.execute("""
            INSERT INTO conversations
            (title, created_at, updated_at)
            VALUES (?, ?, ?)
        """, ("New chat", now(), now()))

        await db.commit()
        return {"id": cursor.lastrowid, "title": "New chat"}


@app.get("/api/conversations/{conversation_id}/messages")
async def get_messages(conversation_id: int):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        async with db.execute("""
            SELECT id, role, content, created_at
            FROM messages
            WHERE conversation_id = ?
            ORDER BY id
        """, (conversation_id,)) as cursor:
            rows = await cursor.fetchall()

    return [dict(row) for row in rows]


@app.delete("/api/conversations/{conversation_id}")
async def delete_conversation(conversation_id: int):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA foreign_keys = ON")

        await db.execute(
            "DELETE FROM messages WHERE conversation_id = ?",
            (conversation_id,)
        )

        cursor = await db.execute(
            "DELETE FROM conversations WHERE id = ?",
            (conversation_id,)
        )

        await db.commit()

        if cursor.rowcount == 0:
            raise HTTPException(404, "Conversation not found")

    return {"deleted": True}


@app.post("/api/chat")
async def chat(request: ChatRequest):
    message = request.message.strip()

    if not message:
        raise HTTPException(400, "Message cannot be empty")

    if len(message) > 20000:
        raise HTTPException(413, "Message too long")

    async with aiosqlite.connect(DB_PATH) as db:
        cursor = await db.execute(
            "SELECT id FROM conversations WHERE id = ?",
            (request.conversation_id,)
        )

        if not await cursor.fetchone():
            raise HTTPException(404, "Conversation not found")

        await db.execute("""
            INSERT INTO messages
            (conversation_id, role, content, created_at)
            VALUES (?, 'user', ?, ?)
        """, (request.conversation_id, message, now()))

        await db.execute("""
            UPDATE conversations
            SET updated_at = ?,
                title = CASE
                    WHEN title = 'New chat' THEN ?
                    ELSE title
                END
            WHERE id = ?
        """, (now(), message[:50], request.conversation_id))

        await db.commit()

        db.row_factory = aiosqlite.Row

        async with db.execute("""
            SELECT role, content
            FROM messages
            WHERE conversation_id = ?
            ORDER BY id DESC
            LIMIT 30
        """, (request.conversation_id,)) as cursor:
            history = [dict(row) for row in await cursor.fetchall()]

    history.reverse()

    payload = {
        "model": request.model,
        "messages": history,
        "stream": True,
        "think": request.think,
        "options": {
            "num_ctx": 4096,
            "num_predict": 2048
        }
    }

    async def generate():
        full_response = ""

        try:
            async with httpx.AsyncClient(timeout=None) as client:
                async with client.stream(
                    "POST",
                    f"{OLLAMA_URL}/api/chat",
                    json=payload
                ) as response:

                    if response.status_code != 200:
                        yield "data: " + json.dumps({
                            "error": "Ollama returned an error"
                        }) + "\n\n"
                        return

                    async for line in response.aiter_lines():
                        if not line:
                            continue

                        try:
                            chunk = json.loads(line)
                        except json.JSONDecodeError:
                            continue

                        if chunk.get("error"):
                            yield "data: " + json.dumps({
                                "error": chunk["error"]
                            }) + "\n\n"
                            return

                        model_message = chunk.get("message", {})
                        thinking = model_message.get("thinking", "")
                        content = model_message.get("content", "")

                        if thinking:
                            yield "data: " + json.dumps({
                                "thinking": thinking
                            }) + "\n\n"

                        if content:
                            full_response += content

                            yield "data: " + json.dumps({
                                "content": content
                            }) + "\n\n"

                        if chunk.get("done"):
                            break

            if full_response:
                async with aiosqlite.connect(DB_PATH) as db:
                    await db.execute("""
                        INSERT INTO messages
                        (conversation_id, role, content, created_at)
                        VALUES (?, 'assistant', ?, ?)
                    """, (
                        request.conversation_id,
                        full_response,
                        now()
                    ))
                    await db.commit()

            yield "data: " + json.dumps({
                "done": True
            }) + "\n\n"

        except Exception as error:
            yield "data: " + json.dumps({
                "error": str(error)
            }) + "\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no"
        }
    )
