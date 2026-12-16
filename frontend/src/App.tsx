
import { useEffect, useState, useRef } from "react";

import {
  User,
  Sparkles,
  Brain,
  Send,
  Plus,
  Copy,
  Check,
  X,
} from "lucide-react";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";

import "highlight.js/styles/github-dark.css";
import "./App.css";

// ========================================
// TYPES
// ========================================

type Conversation = {
  id: number;
  title: string;
};

type Message = {
  id?: number;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
};

// ========================================
// MAIN APPLICATION
// ========================================

function App() {
  // --------------------------------------
  // State
  // --------------------------------------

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

  const [copiedIndex, setCopiedIndex] =
    useState<number | null>(null);

  const [navigating, setNavigating] = useState(false);
  const [error, setError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // --------------------------------------
  // References
  // --------------------------------------

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  // --------------------------------------
  // Load conversation history
  // --------------------------------------

  async function loadConversations() {
    const res = await fetch("/api/conversations");

    if (!res.ok) {
      throw new Error("Cannot load conversations");
    }

    const data = await res.json();

    setConversations(data);
  }

  // --------------------------------------
  // Check Ollama status
  // --------------------------------------

  async function checkStatus() {
    try {
      const res = await fetch("/api/health");

      if (!res.ok) {
        throw new Error("Health check failed");
      }

      const data = await res.json();

      setStatus(
        data.ollama === "connected"
          ? "Online"
          : "Offline"
      );
    } catch {
      setStatus("Offline");
    }
  }

  // --------------------------------------
  // Create new conversation
  // --------------------------------------

  async function newChat() {
    if (busyRef.current) return;

    busyRef.current = true;
    setNavigating(true);
    setError("");

    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
      });

      if (!res.ok) {
        throw new Error("Cannot create conversation");
      }

      const chat = await res.json();

      setActiveId(chat.id);
      setSidebarOpen(false);
      setMessages([]);
      setInput("");
      setCopiedIndex(null);

      await loadConversations();
    } catch (err) {
      setError(String(err));
    } finally {
      busyRef.current = false;
      setNavigating(false);
    }
  }

  // --------------------------------------
  // Open existing conversation
  // --------------------------------------

  async function openChat(id: number) {
    if (busyRef.current) return;

    busyRef.current = true;
    setNavigating(true);
    setError("");

    try {
      const res = await fetch(
        `/api/conversations/${id}/messages`
      );

      if (!res.ok) {
        throw new Error("Cannot open conversation");
      }

      const data = await res.json();

      setMessages(data);
      setActiveId(id);
      setSidebarOpen(false);
      setCopiedIndex(null);
    } catch (err) {
      setError(String(err));
    } finally {
      busyRef.current = false;
      setNavigating(false);
    }
  }

  // --------------------------------------
  // Send message to local AI
  // --------------------------------------

  async function sendMessage() {
    const text = input.trim();

    if (!text || busyRef.current) return;

    busyRef.current = true;
    setLoading(true);
    setError("");
    setCopiedIndex(null);

    let conversationId = activeId;
    let messageAdded = false;

    try {
      // Automatically create a conversation
      // if one is not currently selected.

      if (conversationId === null) {
        const chatRes = await fetch(
          "/api/conversations",
          {
            method: "POST",
          }
        );

        if (!chatRes.ok) {
          throw new Error("Cannot create conversation");
        }

        const chat = await chatRes.json();

        conversationId = chat.id;
        setActiveId(chat.id);
      setSidebarOpen(false);
      }

      setInput("");

      // Add user message and an empty AI response.

      setMessages((previous) => [
        ...previous,
        {
          role: "user",
          content: text,
        },
        {
          role: "assistant",
          content: "",
          thinking: "",
        },
      ]);

      messageAdded = true;

      // Send request to FastAPI.

      const res = await fetch("/api/chat", {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
        },

        body: JSON.stringify({
          conversation_id: conversationId,
          message: text,
          model: model,
          think: thinking,
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error("Chat request failed");
      }

      // Read the streaming AI response.

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      let buffer = "";

      function processEvent(event: string) {
        const line = event
          .split("\n")
          .find((item) => item.startsWith("data: "));

        if (!line) return;

        const data = JSON.parse(line.slice(6));

        if (data.error) {
          throw new Error(data.error);
        }

        const contentChunk = typeof data.content === "string" ? data.content : "";
        const thinkingChunk = typeof data.thinking === "string" ? data.thinking : "";
        if (contentChunk || thinkingChunk) {
          setMessages((previous) => {
            const updated = [...previous];
            const last = updated.length - 1;

            if (
              last < 0 ||
              updated[last].role !== "assistant"
            ) {
              return previous;
            }

            updated[last] = {
              ...updated[last],
              content:
                updated[last].content + contentChunk,
              thinking: (updated[last].thinking ?? "") + thinkingChunk,
            };

            return updated;
          });
        }
      }

      try {
        while (true) {
          const { value, done } = await reader.read();

          if (done) break;

          buffer += decoder.decode(value, {
            stream: true,
          });

          const events = buffer.split("\n\n");

          buffer = events.pop() ?? "";

          for (const event of events) {
            processEvent(event);
          }
        }

        buffer += decoder.decode();

        if (buffer.trim()) {
          processEvent(buffer);
        }
      } finally {
        reader.releaseLock();
      }

      // Refresh the conversation sidebar.

      await loadConversations().catch((err) => {
        setError(String(err));
      });

    } catch (err) {
      if (messageAdded) {
        setMessages((previous) => {
          const updated = [...previous];
          const last = updated.length - 1;

          if (
            last >= 0 &&
            updated[last].role === "assistant"
          ) {
            const existing = updated[last].content;

            updated[last] = {
              ...updated[last],
              content:
                existing +
                (existing ? "\n\n" : "") +
                "Error: " +
                String(err),
            };
          }

          return updated;
        });
      } else {
        setError(String(err));
      }
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  }

  // --------------------------------------
  // Delete conversation
  // --------------------------------------

  async function deleteChat(id: number) {
    if (busyRef.current) return;

    if (!confirm("Delete this conversation?")) {
      return;
    }

    busyRef.current = true;
    setNavigating(true);
    setError("");

    try {
      const res = await fetch(
        `/api/conversations/${id}`,
        {
          method: "DELETE",
        }
      );

      if (!res.ok) {
        throw new Error("Cannot delete conversation");
      }

      if (activeId === id) {
        setActiveId(null);
        setMessages([]);
        setCopiedIndex(null);
      }

      await loadConversations();
    } catch (err) {
      setError(String(err));
    } finally {
      busyRef.current = false;
      setNavigating(false);
    }
  }

  // --------------------------------------
  // Copy message
  // --------------------------------------

  async function copyMessage(
    content: string,
    index: number
  ) {
    try {
      // Modern clipboard API works on HTTPS
      // and localhost.

      if (
        window.isSecureContext &&
        navigator.clipboard
      ) {
        await navigator.clipboard.writeText(content);
      } else {
        // Fallback for local HTTP LAN access.

        const element =
          document.createElement("textarea");

        element.value = content;
        element.style.position = "fixed";
        element.style.left = "-9999px";

        document.body.appendChild(element);

        try {
          element.select();

          if (!document.execCommand("copy")) {
            throw new Error("Clipboard unavailable");
          }
        } finally {
          element.remove();
        }
      }

      setCopiedIndex(index);

      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }

      copyTimerRef.current = window.setTimeout(() => {
        setCopiedIndex(null);
      }, 2000);

    } catch {
      setError(
        "Cannot copy automatically. Please select and copy the text manually."
      );
    }
  }

  // --------------------------------------
  // Initial application startup
  // --------------------------------------

  useEffect(() => {
    loadConversations().catch((err) => {
      setError(String(err));
    });

    checkStatus();

    const timer = window.setInterval(
      checkStatus,
      10000
    );

    return () => {
      window.clearInterval(timer);

      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // --------------------------------------
  // Automatic scrolling
  // --------------------------------------

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: "auto",
      block: "end",
    });
  }, [messages]);

  // --------------------------------------
  // Focus input after generation
  // --------------------------------------

  useEffect(() => {
    if (!loading && !navigating) {
      textareaRef.current?.focus();
    }
  }, [loading, navigating, activeId]);

  // ======================================
  // USER INTERFACE
  // ======================================

  return (
    <div className="app">

      {/* =================================
          SIDEBAR
          ================================= */}

      <aside className={`sidebar ${sidebarOpen ? "mobile-open" : ""}`}>

        <div className="brand">
          <span className="brand-icon">
            <Sparkles size={24} />
          </span>

          <div>
            <strong>Kai Local Assistant</strong>
            <small>it's very cheap</small>
          </div>
        </div>

        <button
          className="new-chat"
          onClick={newChat}
          disabled={loading || navigating}
        >
          <Plus size={18} />
          New conversation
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
              <button
                onClick={() => openChat(chat.id)}
                disabled={loading || navigating}
                title={chat.title}
              >
                {chat.title}
              </button>

              <button
                className="delete"
                onClick={() => deleteChat(chat.id)}
                disabled={loading || navigating}
                title="Delete conversation"
                aria-label="Delete conversation"
              >
                <X size={15} />
              </button>
            </div>
          ))}

        </div>

        <div className="sidebar-footer">
          <span
            className={`status-dot ${
              status === "Online"
                ? "online"
                : status === "Offline"
                ? "offline"
                : "checking"
            }`}
          />

          Local AI · {status}
        </div>

      </aside>

      {/* =================================
          MAIN WORKSPACE
          ================================= */}

      <main className="main">

        {/* Header */}

        <header className="topbar">
          <button className="mobile-menu" onClick={() => setSidebarOpen(v => !v)} aria-expanded={sidebarOpen} aria-label="Toggle conversation history">☰</button>

          <div>
            <strong>Workspace</strong>
            <small>Private local inference</small>
          </div>

          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            disabled={loading || navigating}
            aria-label="Select AI model"
          >
            <option value="claw-assistant">
              Claw Assistant
            </option>

            <option value="qwen3:4b">
              Qwen3 4B
            </option>
          </select>

        </header>

        {/* Error notification */}

        {error && (
          <div className="app-error" role="alert">
            <span>{error}</span>

            <button
              type="button"
              onClick={() => setError("")}
              aria-label="Dismiss error"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* =================================
            CHAT MESSAGES
            ================================= */}

        <section className="messages">

          {messages.length === 0 ? (

            /* Welcome screen */

            <div className="welcome">

              <div className="welcome-icon">
                <Sparkles size={42} />
              </div>

              <h1>Your local AI workspace.</h1>

              <p>
                No cloud required. Your AI runs directly
                on your MSI Claw.
              </p>

              <p className="welcome-subtitle">
                Ask a question to start a conversation.
              </p>

            </div>

          ) : (

            /* Conversation messages */

            messages.map((message, index) => (

              <div
                key={
                  message.id !== undefined
                    ? `saved-${message.id}`
                    : `pending-${index}`
                }
                className={`message-row ${message.role}`}
              >

                {/* Sender avatar */}

                <div className="message-avatar">

                  {message.role === "assistant" ? (
                    <Sparkles size={19} />
                  ) : (
                    <User size={19} />
                  )}

                </div>

                {/* Message body */}

                <div className="message-body">

                  {/* Sender name */}

                  <div className="message-author">
                    {message.role === "assistant"
                      ? "Claw Assistant"
                      : "You"}
                  </div>

                  {message.role === "assistant" && message.thinking && (
                    <details className="thinking-panel" open>
                      <summary className="thinking-header">
                        <Brain size={17} />
                        <span>{loading && index === messages.length - 1 && !message.content ? "Thinking..." : "Thinking process"}</span>
                      </summary>
                      <div className="thinking-content">{message.thinking}</div>
                    </details>
                  )}
                  {/* Message content */}

                  <div className="message-content">

                    {message.role === "assistant" ? (

                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        rehypePlugins={[rehypeHighlight]}
                        components={{
                          img: ({ alt }) => (
                            <span>
                              [Image: {alt || "image"}]
                            </span>
                          ),
                        }}
                      >
                        {message.content}
                      </ReactMarkdown>

                    ) : (

                      message.content

                    )}

                    {/* Animated typing indicator */}

                    {loading &&
                      message.role === "assistant" &&
                      index === messages.length - 1 &&
                      !message.content && (

                        <div className="thinking-status">

                          <div className="typing-indicator">
                            <span />
                            <span />
                            <span />
                          </div>

                          <small>
                            {thinking
                              ? "Deep thinking..."
                              : "Generating response..."}
                          </small>

                        </div>

                    )}

                  </div>

                  {/* Assistant message actions */}

                  {message.role === "assistant" &&
                    message.content &&
                    !(loading &&
                      index === messages.length - 1) && (

                      <div className="message-actions">

                        <button
                          type="button"
                          className="message-action"
                          onClick={() =>
                            copyMessage(
                              message.content,
                              index
                            )
                          }
                          title="Copy response"
                        >

                          {copiedIndex === index ? (
                            <>
                              <Check size={15} />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy size={15} />
                              <span>Copy</span>
                            </>
                          )}

                        </button>

                      </div>

                  )}

                </div>

              </div>

            ))

          )}

          {/* Automatic scroll target */}

          <div
            ref={messagesEndRef}
            className="messages-end"
          />

        </section>

        {/* =================================
            MESSAGE COMPOSER
            ================================= */}

        <div className="composer">

          <textarea
            ref={textareaRef}
            value={input}
            placeholder="Ask your local AI anything..."
            rows={3}
            aria-label="Your message"

            onChange={(e) =>
              setInput(e.target.value)
            }

            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                sendMessage();
              }
            }}
          />

          <div className="composer-toolbar">

            {/* Deep thinking toggle */}

            <button
              type="button"
              className={`thinking-toggle ${
                thinking ? "active" : ""
              }`}
              onClick={() =>
                setThinking((previous) => !previous)
              }
              disabled={loading || navigating}
              aria-pressed={thinking}
              title={
                thinking
                  ? "Disable deep thinking"
                  : "Enable deep thinking"
              }
            >

              <Brain size={17} />

              <span>
                {thinking
                  ? "Deep thinking: On"
                  : "Deep thinking: Off"}
              </span>

            </button>

            {/* Send button */}

            <button
              type="button"
              className="send-button"
              onClick={sendMessage}
              disabled={
                loading ||
                navigating ||
                !input.trim()
              }
            >

              <Send size={17} />

              <span>
                {loading ? "Generating..." : "Send"}
              </span>

            </button>

          </div>

        </div>

        {/* Footer */}

        <footer>
          Powered by Ollama · Running locally on your MSI Claw
        </footer>

      </main>

    </div>
  );
}

export default App;
