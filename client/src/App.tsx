import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  ClipboardList,
  MessageSquare,
  Radio,
  RefreshCw,
  Target,
  Trophy,
} from 'lucide-react';
import { api, clearAuth, getStoredAuth } from './api/client';
import { MatchWebSocketClient } from './ws/matchSocket';
import { applyMatchEventToSnapshot } from './store/matchReducer';
import type {
  AuthUser,
  ChatMessageItem,
  MatchSnapshot,
  PredictionItem,
  WsConnectionState,
} from './types';
import { Header } from './components/Header';
import { Scoreboard } from './components/Scoreboard';
import { SimulatorControls } from './components/SimulatorControls';
import { CommentaryFeed } from './components/CommentaryFeed';
import { ScorecardPanel } from './components/ScorecardPanel';
import { PredictionPanel } from './components/PredictionPanel';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { ChatPanel } from './components/ChatPanel';
import { AiAssistantPanel } from './components/AiAssistantPanel';
import { AuthModal } from './components/AuthModal';

const DEMO_MATCH_ID = '11111111-1111-4111-8111-111111111111';

type LeftTab = 'commentary' | 'scorecard';
type RightTab = 'predict' | 'leaderboard' | 'chat' | 'ai';

export function App() {
  const [matchId, setMatchId] = useState<string>(DEMO_MATCH_ID);
  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
  const [predictions, setPredictions] = useState<PredictionItem[]>([]);
  const [wsState, setWsState] = useState<WsConnectionState>('connecting');
  const [viewers, setViewers] = useState<number>(1);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [simRunning, setSimRunning] = useState(false);
  const [simBusy, setSimBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<LeftTab>('commentary');
  const [rightTab, setRightTab] = useState<RightTab>('predict');

  const [user, setUser] = useState<AuthUser | null>(() => getStoredAuth().user);
  const [showAuth, setShowAuth] = useState(false);

  const wsRef = useRef<MatchWebSocketClient | null>(null);

  const refreshSnapshot = useCallback(async (id: string) => {
    const snap = await api.getSnapshot(id);
    setSnapshot(snap);
    if (snap.simulator) setSimRunning(snap.simulator.running);
    wsRef.current?.setInitialWatermarks(snap.lastMatchSeq, snap.lastChatSeq);
    return snap;
  }, []);

  const refreshPredictions = useCallback(async (id: string) => {
    if (!getStoredAuth().token) {
      setPredictions([]);
      return;
    }
    try {
      const res = await api.getMyPredictions(id);
      setPredictions(res.predictions);
    } catch {
      // ignore if token expired
    }
  }, []);

  // Discover match ID and connect REST + sequence-numbered WebSocket
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        const list = await api.listMatches();
        const activeId = list.matches[0]?.id ?? DEMO_MATCH_ID;
        if (cancelled) return;
        setMatchId(activeId);

        const [snap, chatRes] = await Promise.all([
          api.getSnapshot(activeId),
          api.getChatHistory(activeId),
        ]);
        if (cancelled) return;

        setSnapshot(snap);
        setSimRunning(Boolean(snap.simulator?.running));
        setChatMessages(chatRes.messages);
        void refreshPredictions(activeId);

        const client = new MatchWebSocketClient(activeId, {
          onStateChange: setWsState,
          onSyncNotice: setSyncNotice,
          onPresence: setViewers,
          onSnapshot: (freshSnap) => {
            setSnapshot(freshSnap);
            if (freshSnap.simulator) setSimRunning(freshSnap.simulator.running);
            void refreshPredictions(activeId);
          },
          onOrderedEvent: (ev) => {
            setSnapshot((prev) => {
              if (!prev) return prev;
              const { next, needsRefresh } = applyMatchEventToSnapshot(prev, ev);
              if (needsRefresh) {
                void refreshSnapshot(activeId);
                void refreshPredictions(activeId);
                if (ev.eventType === 'MATCH_COMPLETED') {
                  setSimRunning(false);
                }
              }
              return next;
            });
          },
          onChatMessage: (msg) => {
            setChatMessages((prev) =>
              prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
            );
          },
          onChatModerated: (upd) => {
            setChatMessages((prev) =>
              prev.map((m) =>
                m.id === upd.messageId
                  ? { ...m, moderationStatus: upd.status, moderationReason: upd.reason }
                  : m
              )
            );
          },
        });
        client.setInitialWatermarks(snap.lastMatchSeq, snap.lastChatSeq);
        client.connect();
        wsRef.current = client;
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Could not reach Krikbuzz Live backend on http://localhost:4000.'
          );
        }
      }
    }

    void boot();

    return () => {
      cancelled = true;
      wsRef.current?.destroy();
      wsRef.current = null;
    };
  }, [refreshPredictions, refreshSnapshot]);

  async function handleSimulator(action: 'start' | 'pause' | 'step' | 'reset') {
    setSimBusy(true);
    try {
      const res = await api.simulatorAction(matchId, action);
      setSimRunning(res.running);
      if (action === 'reset') {
        await refreshSnapshot(matchId);
        await refreshPredictions(matchId);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSimBusy(false);
    }
  }

  function handleToggleWs() {
    if (!wsRef.current) return;
    if (wsState === 'paused') {
      wsRef.current.connect();
    } else {
      wsRef.current.simulateDisconnect();
    }
  }

  function handleLogout() {
    clearAuth();
    setUser(null);
    setPredictions([]);
  }

  if (loadError) {
    return (
      <div className="app-shell">
        <div className="card" style={{ padding: 28, textAlign: 'center', marginTop: 60 }}>
          <h2 style={{ marginBottom: 10 }}>Backend Unavailable</h2>
          <p style={{ color: 'var(--text-secondary)', marginBottom: 16 }}>{loadError}</p>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="app-shell">
        <div className="hint-box" style={{ marginTop: 80 }}>
          Connecting to Krikbuzz Live match centre…
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <Header
        wsState={wsState}
        lastSeq={snapshot.lastMatchSeq}
        viewers={viewers}
        user={user}
        onOpenAuth={() => setShowAuth(true)}
        onLogout={handleLogout}
      />

      {syncNotice && (
        <div className="sync-banner">
          <RefreshCw size={14} />
          {syncNotice}
        </div>
      )}

      <Scoreboard snapshot={snapshot} />

      <SimulatorControls
        running={simRunning}
        matchStatus={snapshot.match.status}
        wsState={wsState}
        busy={simBusy}
        onAction={(a) => void handleSimulator(a)}
        onToggleWs={handleToggleWs}
      />

      <main className="main-grid">
        {/* Left Stage: Commentary + Scorecard */}
        <section className="card">
          <div className="tabs">
            <button
              className={`tab-btn ${leftTab === 'commentary' ? 'active' : ''}`}
              onClick={() => setLeftTab('commentary')}
            >
              <Radio size={14} /> Ball-by-Ball
            </button>
            <button
              className={`tab-btn ${leftTab === 'scorecard' ? 'active' : ''}`}
              onClick={() => setLeftTab('scorecard')}
            >
              <ClipboardList size={14} /> Scorecard
            </button>
          </div>
          <div className="panel-body">
            {leftTab === 'commentary' ? (
              <CommentaryFeed deliveries={snapshot.recentDeliveries} />
            ) : (
              <ScorecardPanel
                batting={snapshot.battingScorecard}
                bowling={snapshot.bowlingScorecard}
                strikerId={snapshot.currentInnings?.strikerId ?? null}
                nonStrikerId={snapshot.currentInnings?.nonStrikerId ?? null}
              />
            )}
          </div>
        </section>

        {/* Right Interactive Fan Deck */}
        <aside className="card">
          <div className="tabs">
            <button
              className={`tab-btn ${rightTab === 'predict' ? 'active' : ''}`}
              onClick={() => setRightTab('predict')}
            >
              <Target size={14} /> Predict
            </button>
            <button
              className={`tab-btn ${rightTab === 'leaderboard' ? 'active' : ''}`}
              onClick={() => setRightTab('leaderboard')}
            >
              <Trophy size={14} /> Ranks
            </button>
            <button
              className={`tab-btn ${rightTab === 'chat' ? 'active' : ''}`}
              onClick={() => setRightTab('chat')}
            >
              <MessageSquare size={14} /> Chat
            </button>
            <button
              className={`tab-btn ${rightTab === 'ai' ? 'active' : ''}`}
              onClick={() => setRightTab('ai')}
            >
              <Bot size={14} /> AI Q&amp;A
            </button>
          </div>
          <div className="panel-body">
            {rightTab === 'predict' && (
              <PredictionPanel
                matchId={matchId}
                oversPerInnings={snapshot.match.oversPerInnings}
                currentInnings={snapshot.currentInnings}
                user={user}
                predictions={predictions}
                onRequireAuth={() => setShowAuth(true)}
                onSubmitted={() => void refreshPredictions(matchId)}
              />
            )}
            {rightTab === 'leaderboard' && (
              <LeaderboardPanel entries={snapshot.leaderboard} currentUserId={user?.id} />
            )}
            {rightTab === 'chat' && (
              <ChatPanel
                matchId={matchId}
                messages={chatMessages}
                user={user}
                onRequireAuth={() => setShowAuth(true)}
              />
            )}
            {rightTab === 'ai' && <AiAssistantPanel matchId={matchId} />}
          </div>
        </aside>
      </main>

      {showAuth && (
        <AuthModal
          onClose={() => setShowAuth(false)}
          onSuccess={(u) => {
            setUser(u);
            void refreshPredictions(matchId);
          }}
        />
      )}
    </div>
  );
}

export default App;
