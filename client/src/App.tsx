import { useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import {
  socket,
  connectWithToken,
  type ChatMessage,
  type SystemMessage,
  type OnlineUser,
} from './socket';
import { login, register, verifyTokenOnServer } from './api';

type FeedItem =
  | { type: 'chat'; data: ChatMessage }
  | { type: 'system'; data: SystemMessage };

const formatTime = (timestamp?: number) =>
  timestamp
    ? new Intl.DateTimeFormat('en', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(timestamp))
    : '';

const getInitials = (name = 'U') =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'U';

const isAuthSocketError = (message: string) =>
  ['Invalid or expired token', 'Authentication required'].includes(message);

function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem('chat_token')
  );
  const [myUserId, setMyUserId] = useState<string | null>(() =>
    localStorage.getItem('chat_user_id')
  );
  const [myUsername, setMyUsername] = useState<string>(() =>
    localStorage.getItem('chat_username') ?? 'You'
  );
  const [publicFeed, setPublicFeed] = useState<FeedItem[]>([]);
  const [dmFeeds, setDmFeeds] = useState<Record<string, ChatMessage[]>>({});
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);
  const [activeView, setActiveView] = useState<'public' | string>('public');
  const [input, setInput] = useState('');
  const [onlineCount, setOnlineCount] = useState(0);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const myUserIdRef = useRef(myUserId);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);

  useEffect(() => {
    myUserIdRef.current = myUserId;
  }, [myUserId]);

  useEffect(() => {
    if (!token) return;

    connectWithToken(token);

    socket.on('connect_error', (err) => {
      console.error('Connection failed:', err.message);
      const msg = (err && err.message) || '';
      if (isAuthSocketError(msg)) {
        // confirm with server before clearing local token (helps in prod when transient issues occur)
        (async () => {
          try {
            const tokenToCheck = token ?? localStorage.getItem('chat_token') ?? '';
            if (!tokenToCheck) {
              setConnectError('Your session expired. Please log in again.');
              localStorage.removeItem('chat_token');
              localStorage.removeItem('chat_user_id');
              localStorage.removeItem('chat_username');
              setToken(null);
              setMyUserId(null);
              return;
            }

            const result = await verifyTokenOnServer(tokenToCheck);
            if (!result.valid) {
              setConnectError('Your session expired. Please log in again.');
              localStorage.removeItem('chat_token');
              localStorage.removeItem('chat_user_id');
              localStorage.removeItem('chat_username');
              setToken(null);
              setMyUserId(null);
            } else {
              // token is valid on server — likely a transient socket auth hiccup
              setConnectError('Reconnecting...');
              setTimeout(() => socket.connect(), 1000);
            }
          } catch (e) {
            setConnectError('Your session expired. Please log in again.');
            localStorage.removeItem('chat_token');
            setToken(null);
            setMyUserId(null);
          }
        })();

        return;
      }

      setConnectError('Chat server connection failed. Please refresh in a moment.');
    });

    socket.on('connect', () => {
      setConnectError(null);
    });

    socket.on('message_history', (messages) => {
      setPublicFeed(messages.map((msg) => ({ type: 'chat', data: msg })));
    });

    socket.on('current_user', (user) => {
      localStorage.setItem('chat_user_id', user.userId);
      localStorage.setItem('chat_username', user.username);
      myUserIdRef.current = user.userId;
      setMyUserId(user.userId);
      setMyUsername(user.username);
    });

    socket.on('receive_message', (message) => {
      setPublicFeed((prev) => [...prev, { type: 'chat', data: message }]);
    });

    socket.on('receive_private_message', (message) => {
      const partnerId =
        message.senderId === myUserIdRef.current
          ? message.receiverId!
          : message.senderId;

      setDmFeeds((prev) => {
        const existing = prev[partnerId] ?? [];
        return { ...prev, [partnerId]: [...existing, message] };
      });
    });

    socket.on('system_message', (message) => {
      setPublicFeed((prev) => [...prev, { type: 'system', data: message }]);
    });

    socket.on('user_count', (count) => {
      setOnlineCount(count);
    });

    socket.on('online_users', (users) => {
      setOnlineUsers(users);
    });

    socket.on('typing_update', (users) => {
      setTypingUsers(users);
    });

    return () => {
      socket.off('connect_error');
      socket.off('connect');
      socket.off('current_user');
      socket.off('message_history');
      socket.off('receive_message');
      socket.off('receive_private_message');
      socket.off('system_message');
      socket.off('user_count');
      socket.off('online_users');
      socket.off('typing_update');
      socket.disconnect();
    };
  }, [token]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [publicFeed, dmFeeds, activeView]);

  useEffect(() => {
    if (myUserId && activeView === myUserId) {
      setActiveView('public');
    }
  }, [activeView, myUserId]);

  const handleAuthSuccess = (
    newToken: string,
    userId: string,
    username: string
  ) => {
    localStorage.setItem('chat_token', newToken);
    localStorage.setItem('chat_user_id', userId);
    localStorage.setItem('chat_username', username);
    setToken(newToken);
    setMyUserId(userId);
    setMyUsername(username);
    setConnectError(null);
  };

  const handleInputChange = (value: string) => {
    setInput(value);

    if (activeView !== 'public') return;

    if (!isTypingRef.current) {
      isTypingRef.current = true;
      socket.emit('typing_start');
    }

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      isTypingRef.current = false;
      socket.emit('typing_stop');
    }, 1500);
  };

  const stopTyping = () => {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    isTypingRef.current = false;
    socket.emit('typing_stop');
  };

  const handleSend = () => {
    const messageText = input.trim();
    if (!messageText) return;

    if (activeView === 'public') {
      socket.emit('send_message', messageText);
    } else {
      socket.emit('send_private_message', {
        receiverId: activeView,
        text: messageText,
      });
    }

    setInput('');
    stopTyping();
  };

  const handleLogout = () => {
    socket.disconnect();
    localStorage.removeItem('chat_token');
    localStorage.removeItem('chat_user_id');
    localStorage.removeItem('chat_username');
    setToken(null);
    setMyUserId(null);
    setMyUsername('You');
    setPublicFeed([]);
    setDmFeeds({});
    setActiveView('public');
  };

  const otherOnlineUsers = onlineUsers.filter(
    (u) => u.userId !== myUserId && u.username !== myUsername
  );
  const activeUser = onlineUsers.find((u) => u.userId === activeView);
  const publicMessages = publicFeed.filter((item) => item.type === 'chat');
  const currentDmMessages = activeView === 'public' ? [] : dmFeeds[activeView] ?? [];
  const activeTitle =
    activeView === 'public' ? 'Public Room' : activeUser?.username ?? 'Direct Message';
  const activeSubtitle =
    activeView === 'public'
      ? `${onlineCount} online now`
      : activeUser
        ? 'Online and ready to chat'
        : 'Private conversation';

  const latestByUser = useMemo(() => {
    const latest: Record<string, ChatMessage | undefined> = {};
    Object.entries(dmFeeds).forEach(([userId, messages]) => {
      latest[userId] = messages[messages.length - 1];
    });
    return latest;
  }, [dmFeeds]);

  if (!token) {
    return <AuthScreen onSuccess={handleAuthSuccess} error={connectError} />;
  }

  return (
    <main className="chat-page">
      <section className="chat-shell" aria-label="Chat application">
        <aside className="sidebar">
          <div className="brand-row">
            <div className="brand-mark">C</div>
            <div>
              <p className="eyebrow">Realtime</p>
              <h1>Connect Chat</h1>
            </div>
          </div>

          <button
            className={`room-button ${activeView === 'public' ? 'active' : ''}`}
            onClick={() => setActiveView('public')}
            type="button"
          >
            <span className="room-icon">#</span>
            <span>
              <strong>Public Room</strong>
              <small>{publicMessages.length} messages</small>
            </span>
          </button>

          <div className="sidebar-section">
            <div className="section-heading">
              <span>Direct Messages</span>
              <strong>{otherOnlineUsers.length}</strong>
            </div>

            <div className="user-list">
              {otherOnlineUsers.length === 0 ? (
                <p className="empty-copy">No other users are online yet.</p>
              ) : (
                otherOnlineUsers.map((user) => {
                  const latest = latestByUser[user.userId];

                  return (
                    <button
                      key={user.userId}
                      className={`user-row ${activeView === user.userId ? 'active' : ''
                        }`}
                      onClick={() => setActiveView(user.userId)}
                      type="button"
                    >
                      <span className="avatar">
                        {getInitials(user.username)}
                        <i />
                      </span>
                      <span className="user-meta">
                        <strong>{user.username}</strong>
                        <small>
                          {latest ? latest.text : 'Start a private chat'}
                        </small>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="profile-card">
            <span className="avatar large">
              {getInitials(myUsername)}
              <i />
            </span>
            <div>
              <strong>{myUsername}</strong>
              <small>Available</small>
            </div>
            <button onClick={handleLogout} type="button">
              Logout
            </button>
          </div>
        </aside>

        <section className="conversation">
          <header className="conversation-header">
            <div>
              <p className="eyebrow">Live Conversation</p>
              <h2>{activeTitle}</h2>
              <span>{activeSubtitle}</span>
            </div>
            <div className="status-pill">
              <span />
              Connected
            </div>
          </header>

          <div className="message-panel" role="log" aria-live="polite">
            {activeView === 'public'
              ? publicFeed.map((item) =>
                item.type === 'system' ? (
                  <div key={item.data.id} className="system-message">
                    {item.data.text}
                  </div>
                ) : (
                  <MessageBubble
                    key={item.data.id}
                    message={item.data}
                    isMine={item.data.senderId === myUserId}
                  />
                )
              )
              : currentDmMessages.map((message) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  isMine={message.senderId === myUserId}
                />
              ))}

            {activeView !== 'public' && currentDmMessages.length === 0 && (
              <div className="empty-state">
                <h3>No messages yet</h3>
                <p>Send the first message to open this conversation.</p>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          <div className="typing-line">
            {activeView === 'public' && typingUsers.length > 0 && (
              <span>
                {typingUsers.length === 1
                  ? `${typingUsers[0]} is typing...`
                  : `${typingUsers.join(', ')} are typing...`}
              </span>
            )}
          </div>

          <footer className="composer">
            <textarea
              value={input}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                activeView === 'public'
                  ? 'Write a message to everyone...'
                  : `Message ${activeUser?.username ?? 'this user'}...`
              }
              rows={1}
            />
            <button onClick={handleSend} disabled={!input.trim()} type="button">
              Send
            </button>
          </footer>
        </section>
      </section>
    </main>
  );
}

function MessageBubble({
  message,
  isMine,
}: {
  message: ChatMessage;
  isMine: boolean;
}) {
  return (
    <article className={`message-row ${isMine ? 'mine' : ''}`}>
      {!isMine && <span className="avatar">{getInitials(message.senderName)}</span>}
      <div className="message-content">
        <div className="message-meta">
          <strong>{isMine ? 'You' : message.senderName}</strong>
          <span>{formatTime(message.timestamp)}</span>
        </div>
        <p>{message.text}</p>
      </div>
    </article>
  );
}

function AuthScreen({
  onSuccess,
  error,
}: {
  onSuccess: (token: string, userId: string, username: string) => void;
  error: string | null;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    setFormError(null);
    setLoading(true);
    try {
      const result =
        mode === 'login'
          ? await login(username, password)
          : await register(username, password);
      onSuccess(result.token, result.userId, result.username);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-panel">
        <div className="auth-copy">
          <div className="brand-row">
            <div className="brand-mark">C</div>
            <div>
              <p className="eyebrow">Realtime Chat</p>
              <h1>Connect Chat</h1>
            </div>
          </div>
          <h2>Meet your team in a faster, cleaner chat space.</h2>
          <p>
            Public rooms, private messages, live presence, and typing indicators
            wrapped in a modern messaging interface.
          </p>
        </div>

        <div className="auth-card">
          <div className="auth-tabs" aria-label="Authentication mode">
            <button
              className={mode === 'login' ? 'active' : ''}
              onClick={() => {
                setMode('login');
                setFormError(null);
              }}
              type="button"
            >
              Login
            </button>
            <button
              className={mode === 'register' ? 'active' : ''}
              onClick={() => {
                setMode('register');
                setFormError(null);
              }}
              type="button"
            >
              Register
            </button>
          </div>

          <h2>{mode === 'login' ? 'Welcome back' : 'Create account'}</h2>
          <p className="auth-note">
            {mode === 'login'
              ? 'Sign in to continue your conversations.'
              : 'Pick a username and start chatting instantly.'}
          </p>

          {error && <p className="form-error">{error}</p>}
          {formError && <p className="form-error">{formError}</p>}

          <label>
            Username
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="tonmoy"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
            />
          </label>

          <button
            className="primary-action"
            onClick={handleSubmit}
            disabled={loading || !username.trim() || !password.trim()}
            type="button"
          >
            {loading ? 'Please wait...' : mode === 'login' ? 'Login' : 'Register'}
          </button>
        </div>
      </section>
    </main>
  );
}

export default App;
