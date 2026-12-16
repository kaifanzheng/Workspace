import { useEffect, useState } from "react";
import "./App.css";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import "highlight.js/styles/github-dark.css";

type Conversation = {
  id: number;
  title: string;
};

type Message = {
  id?: number;
  role: "user" | "assistant";
  content: string;
};

function App() {
  const [conversations, setConversations] =
    useState<Conversation[]>([]);

  const [activeId, setActiveId] =
    useState<number | null>(null);

  const [messages, setMessages] =
    useState<Message[]>([]);

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Checking...");
  const [model, setModel] = useState("claw-assistant");
  const [thinking, setThinking] = useState(false);

  async function loadConversations() {
    const res = await fetch("/api/conversations");
    if (!res.ok) throw new Error("Cannot load chats");
    setConversations(await res.json());
  }

  async function checkStatus() {
    try {
      const res = await fetch("/api/health");
      const data = await res.json();

      setStatus(
        data.ollama === "connected" ? "Online" : "Offline"
      );
    } catch {
      setStatus("Offline");
    }
  }

  async function newChat() {
    const res = await fetch("/api/conversations", {
      method: "POST",
    });

    const chat = await res.json();

    setActiveId(chat.id);
    setMessages([]);

    await loadConversations();
  }

  async function openChat(id: number) {
    const res = await fetch(
      `/api/conversations/${id}/messages`
    );

    setMessages(await res.json());
    setActiveId(id);
  }

  async function sendMessage() {
    const text = input.trim();

    if (!text || loading || activeId === null) return;

    setInput("");
    setLoading(true);

    setMessages((previous) => [
      ...previous,
      { role: "user", content: text },
      { role: "assistant", content: "" },
    ]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          conversation_id: activeId,
          message: text,
          model,
          think: thinking
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error("Chat request failed");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();

        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const event of events) {
          const line = event
            .split("\n")
            .find((item) => item.startsWith("data: "));

          if (!line) continue;

          const data = JSON.parse(line.slice(6));

          if (data.error) {
            throw new Error(data.error);
          }

          if (data.content) {
            setMessages((previous) => {
              const updated = [...previous];
              const last = updated.length - 1;

              updated[last] = {
                ...updated[last],
                content:
                  updated[last].content + data.content,
              };

              return updated;
            });
          }
        }
      }

      await loadConversations();

    } catch (error) {
      setMessages((previous) => {
        const updated = [...previous];
        const last = updated.length - 1;

        updated[last] = {
          ...updated[last],
          content:
            "Error: " + String(error),
        };

        return updated;
      });
    } finally {
      setLoading(false);
    }
  }

  async function deleteChat(id: number) {
    if (!confirm("Delete this conversation?")) return;

    await fetch(`/api/conversations/${id}`, {
      method: "DELETE",
    });

    if (activeId === id) {
      setActiveId(null);
      setMessages([]);
    }

    await loadConversations();
  }

  useEffect(() => {
    loadConversations().catch(console.error);
    checkStatus();

    const timer = setInterval(checkStatus, 10000);

    return () => clearInterval(timer);
  }, []);

  return (
    <div className="app">

      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon">✦</span>
          <div>
            <strong>Claw AI Studio</strong>
            <small>Local Intelligence</small>
          </div>
        </div>

        <button className="new-chat" onClick={newChat}>
          + New conversation
        </button>

        <div className="history-title">
          CONVERSATIONS
        </div>

        <div className="history">
          {conversations.map((chat) => (
            <div
              key={chat.id}
              className={
                "history-item " +
                (activeId === chat.id ? "active" : "")
              }
            >
              <button onClick={() => openChat(chat.id)}>
                {chat.title}
              </button>

              <button
                className="delete"
                onClick={() => deleteChat(chat.id)}
                title="Delete conversation"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <div className="sidebar-footer">
          <span className="status-dot" />
          Local AI · {status}
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <strong>Workspace</strong>
            <small>Private local inference</small>
          </div>

          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
          >
            <option value="claw-assistant">
              Claw Assistant
            </option>
            <option value="qwen3:4b">
              Qwen3 4B
            </option>
          </select>
        </header>

        <section className="messages">
          {messages.length === 0 ? (
            <div className="welcome">
              <div className="welcome-icon">✦</div>
              <h1>Your local AI workspace.</h1>
              <p>
                No cloud required. Your AI runs directly
                on your MSI Claw.
              </p>
            </div>
          ) : (
          messages.map((message) => (
            <div
              key={message.id}
              className={`message ${message.role}`}
            >
              <div className="message-content">
                {message.role === "assistant" ? (
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    rehypePlugins={[rehypeHighlight]}
                  >
                    {message.content}
                  </ReactMarkdown>
                ) : (
                  message.content
                )}
              </div>
            </div>
          ))
          )}
        </section>

        <div className="composer">
          <textarea
            value={input}
            placeholder="Ask your local AI anything..."
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey
              ) {
                e.preventDefault();
                sendMessage();
              }
            }}
          />

          <button
            onClick={sendMessage}
            disabled={loading || !input.trim() || activeId === null}
          >
            {loading ? "Generating..." : "Send"}
          </button>
          <button
            type="button"
            className={`thinking-toggle ${thinking ? "active" : ""}`}
            onClick={() => setThinking(!thinking)}
          >
            {thinking ? "Deep thinking: On" : "Deep thinking: Off"}
        </button>
        </div>

        <footer>
          Powered by Ollama · Running locally on your MSI Claw
        </footer>
      </main>
    </div>
  );
}

export default App;
