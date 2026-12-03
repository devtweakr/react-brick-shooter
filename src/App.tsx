import { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Undo2,
  HelpCircle,
  Save,
  Settings,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { SaveRestoreView } from './components/SaveRestoreView';
import {
  BRICK_PALETTE,
  BrickShooterGame,
  MAX_BOARD_SIZE,
  MIN_BOARD_SIZE,
} from './game/engine';

import { sfx } from './game/sound';
import {
  deleteSavedGame,
  loadSavedGames,
  saveGameSlot,
  saveUserPrefs,
} from './game/storage';
import type {
  GameMode,
  HudState,
  SavedGameSlot,
  SavedGameState,
} from './game/types';

const LOGICAL_SIZE = 624;
const COLOR_OPTIONS = [3, 4, 5, 6, 7, 8, 9, 10] as const;

const INITIAL_HUD: HudState = {
  mode: 'strategy',
  phase: 'PLAYING',
  score: 0,
  bestScore: 0,
  highestLevel: 1,
  cleared: 0,
  level: 1,
  boardSize: 10,
  colorCount: 5,
  bricksRemaining: 16,
  undoCount: 0,
  randomizeQueuesOnUndo: false,
  randomizeQueuesOnResize: false,
  modifyOuterBricksOnResize: false,
  arcadePressure: 0,
  lastCombo: 0,
  levelFlashId: 0,
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameRef = useRef<BrickShooterGame | null>(null);

  const [hud, setHud] = useState<HudState>(INITIAL_HUD);
  const [soundVolume, setSoundVolume] = useState<number>(() => sfx.volume);
  const lastNonZeroVolumeRef = useRef<number>(sfx.volume > 0 ? sfx.volume : 100);
  const [showRules, setShowRules] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem('brickshooter_sidebar_open_v1');
      return v !== null ? v === 'true' : true;
    } catch {
      return true;
    }
  });
  const [savedSlots, setSavedSlots] = useState<SavedGameSlot[]>(() => loadSavedGames());

  const toggleSidebar = () => {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    try {
      localStorage.setItem('brickshooter_sidebar_open_v1', String(next));
    } catch {
      // ignore
    }
  };

  const wasPlayingBeforeModalRef = useRef(false);
  const modalStateRef = useRef({ rules: false, save: false });
  modalStateRef.current = { rules: showRules, save: showSaveModal };

  const closeSaveModal = (skipAutoResume = false) => {
    setShowSaveModal(false);
    if (
      !skipAutoResume &&
      wasPlayingBeforeModalRef.current &&
      gameRef.current?.phase === 'PAUSED'
    ) {
      gameRef.current.togglePause();
    }
    wasPlayingBeforeModalRef.current = false;
  };

  const closeSaveModalRef = useRef(closeSaveModal);
  closeSaveModalRef.current = closeSaveModal;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = LOGICAL_SIZE;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const game = new BrickShooterGame((nextState) => {
      setHud(nextState);
    });
    gameRef.current = game;

    let last = performance.now();
    let rafId = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      game.update(dt);
      game.render(ctx, LOGICAL_SIZE);
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === 'Escape' && modalStateRef.current.save) {
          closeSaveModalRef.current(false);
        }
        return;
      }
      if (e.key === 'Escape') {
        if (modalStateRef.current.save) {
          closeSaveModalRef.current(false);
          return;
        }
        if (modalStateRef.current.rules) {
          setShowRules(false);
          return;
        }
        game.togglePause();
        return;
      }
      if (modalStateRef.current.save || modalStateRef.current.rules) {
        return;
      }
      if (e.key === 'z' || e.key === 'Z') {
        game.undo();
      } else if (e.key === 'r' || e.key === 'R') {
        game.startNewGame();
      } else if (e.key === 'p' || e.key === 'P') {
        game.togglePause();
      } else if (e.key === 'm' || e.key === 'M') {
        const nextVol = sfx.volume > 0 ? 0 : lastNonZeroVolumeRef.current || 100;
        if (sfx.volume > 0) {
          lastNonZeroVolumeRef.current = sfx.volume;
        }
        sfx.volume = nextVol;
        setSoundVolume(nextVol);
        saveUserPrefs({
          soundVolume: nextVol,
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: -1, y: -1 };
    const rect = canvas.getBoundingClientRect();
    const size = LOGICAL_SIZE;
    return {
      x: ((e.clientX - rect.left) / rect.width) * size,
      y: ((e.clientY - rect.top) / rect.height) * size,
    };
  };

  const handleModeSwitch = (mode: GameMode) => {
    gameRef.current?.setMode(mode);
  };

  const handleVolumeChange = (nextVol: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVol)));
    if (clamped > 0) {
      lastNonZeroVolumeRef.current = clamped;
    }
    sfx.volume = clamped;
    setSoundVolume(clamped);
    saveUserPrefs({
      soundVolume: clamped,
    });
  };

  const handleToggleMute = () => {
    if (soundVolume > 0) {
      lastNonZeroVolumeRef.current = soundVolume;
      handleVolumeChange(0);
    } else {
      handleVolumeChange(lastNonZeroVolumeRef.current || 100);
    }
  };

  const openSaveModal = () => {
    setSavedSlots(loadSavedGames());
    const game = gameRef.current;
    if (game && game.phase === 'PLAYING') {
      game.togglePause();
      wasPlayingBeforeModalRef.current = true;
    } else {
      wasPlayingBeforeModalRef.current = false;
    }
    setShowSaveModal(true);
  };

  const handleSaveNew = (name: string) => {
    const game = gameRef.current;
    if (!game) return;
    const state = game.exportState(wasPlayingBeforeModalRef.current ? 'PLAYING' : undefined);
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `save_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const next = saveGameSlot({
      id,
      name,
      savedAt: Date.now(),
      state,
    });
    setSavedSlots(next);
  };

  const handleOverwriteSlot = (id: string, name: string) => {
    const game = gameRef.current;
    if (!game) return;
    const state = game.exportState(wasPlayingBeforeModalRef.current ? 'PLAYING' : undefined);
    const next = saveGameSlot({
      id,
      name,
      savedAt: Date.now(),
      state,
    });
    setSavedSlots(next);
  };

  const handleRestoreSlot = (slot: SavedGameSlot) => {
    const game = gameRef.current;
    if (!game) return;
    game.restoreState(slot.state);
    wasPlayingBeforeModalRef.current = false;
    closeSaveModal(true);
  };

  const handleDeleteSlot = (id: string) => {
    setSavedSlots(deleteSavedGame(id));
  };

  const handleExportFile = (name: string) => {
    const game = gameRef.current;
    if (!game) return;
    const state = game.exportState(wasPlayingBeforeModalRef.current ? 'PLAYING' : undefined);
    const payload = JSON.stringify({ name, savedAt: Date.now(), state }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const safeSlug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'save';
    const a = document.createElement('a');
    a.href = url;
    a.download = `brickshooter-${safeSlug}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportState = (state: SavedGameState, name: string) => {
    const game = gameRef.current;
    if (!game) return;
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `save_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setSavedSlots(
      saveGameSlot({
        id,
        name,
        savedAt: Date.now(),
        state,
      }),
    );
    game.restoreState(state);
    wasPlayingBeforeModalRef.current = false;
    closeSaveModal(true);
  };

  const pressurePct = Math.round(hud.arcadePressure * 100);
  const pressureUrgent = hud.arcadePressure >= 0.72;

  return (
    <div className="min-h-screen bg-[#0d121c] text-[#eef2f8] flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-white/8 bg-[#0d121c]/95">
        <div className="max-w-[1080px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            react-brick-shooter
          </span>

          <nav className="flex items-center gap-4 sm:gap-5 text-sm font-medium text-slate-300">
            <button
              type="button"
              aria-pressed={showSaveModal}
              onClick={() => (showSaveModal ? closeSaveModal(false) : openSaveModal())}
              className={`inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-1 py-1 ${
                showSaveModal ? 'text-blue-400' : 'hover:text-white'
              }`}
            >
              <Save className={`w-4 h-4 ${showSaveModal ? 'text-blue-400' : 'text-slate-400'}`} aria-hidden="true" />
              <span>Save / Load</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRules(true)}
              className="inline-flex items-center gap-1.5 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-1 py-1"
            >
              <HelpCircle className="w-4 h-4 text-slate-400" aria-hidden="true" />
              <span>How to Play</span>
            </button>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <label
                htmlFor="header-sound-volume"
                className="text-sm font-medium text-slate-300 select-none whitespace-nowrap hidden sm:inline"
              >
                Sound
              </label>
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={soundVolume === 0 ? 'Unmute sound' : 'Mute sound'}
                className="p-1 rounded text-slate-400 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {soundVolume === 0 ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
              <input
                id="header-sound-volume"
                type="range"
                min={0}
                max={100}
                step={1}
                value={soundVolume}
                aria-label="Sound volume"
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className="w-20 sm:w-24 accent-blue-500 cursor-pointer"
              />
              <span className="hidden md:inline-block w-8 text-right font-mono-nums text-xs text-slate-400 select-none">
                {soundVolume}%
              </span>
            </div>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#1a2233] hover:bg-[#232d42] border border-white/10 text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              <Settings className={`w-4 h-4 ${sidebarOpen ? 'text-white' : 'text-slate-400'}`} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                wasPlayingBeforeModalRef.current = false;
                closeSaveModal(true);
                gameRef.current?.startNewGame();
              }}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              New Game
            </button>
          </div>
        </div>
      </header>

      {/* Main Arena (or replaced Saved Games gallery view at identical width) */}
      <main className="flex-1 max-w-[1080px] w-full mx-auto px-6 py-6 flex flex-col items-center">
        {showSaveModal && (
          <SaveRestoreView
            onClose={() => closeSaveModal(false)}
            hud={hud}
            savedSlots={savedSlots}
            onSaveNew={handleSaveNew}
            onOverwriteSlot={handleOverwriteSlot}
            onRestoreSlot={handleRestoreSlot}
            onDeleteSlot={handleDeleteSlot}
            onExportFile={handleExportFile}
            onImportState={handleImportState}
          />
        )}

        {/* Game Board + Sidebar Wrapper */}
        <div className="w-full flex flex-col lg:flex-row items-center lg:items-start justify-center gap-8">
          {/* Board + Stats Container (same div) */}
          <div
            className={
              showSaveModal
                ? 'hidden'
                : `flex flex-col items-center max-w-[624px] rounded-[3px] bg-[#090d15] border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.55)] shrink-0`
            }
          >
            {/* Primary Cross Canvas */}
            <section
              aria-label="react-brick-shooter Board"
              className="relative w-full aspect-square rounded-t-[3px] overflow-hidden"
            >
          <canvas
            ref={canvasRef}
            onPointerMove={(e) => {
              const p = getCanvasPoint(e);
              gameRef.current?.handlePointerMove(p.x, p.y, LOGICAL_SIZE);
              const cursor = gameRef.current?.getHoverCursor() ?? 'default';
              if (e.currentTarget.style.cursor !== cursor) {
                e.currentTarget.style.cursor = cursor;
              }
            }}
            onPointerLeave={(e) => {
              gameRef.current?.handlePointerLeave();
              e.currentTarget.style.cursor = 'default';
            }}
            onPointerDown={(e) => {
              const p = getCanvasPoint(e);
              gameRef.current?.handlePointerDown(p.x, p.y, LOGICAL_SIZE);
            }}
            className="w-full h-full block touch-none select-none"
          />

          {/* Paused Overlay */}
          {hud.phase === 'PAUSED' && (
            <div className="absolute inset-0 bg-[#090d15]/85 backdrop-blur-sm flex flex-col items-center justify-center p-8 text-center">
              <h2 className="font-display text-3xl font-bold text-white mb-2">
                Game Paused
              </h2>
              <p className="text-sm text-slate-300 mb-6">
                Level {hud.level} · Score <span className="font-mono-nums">{hud.score.toLocaleString()}</span>
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => gameRef.current?.togglePause()}
                  className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Resume
                </button>
                <button
                  type="button"
                  onClick={openSaveModal}
                  className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#1a2233] hover:bg-[#232d42] border border-white/10 text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Save / Load
                </button>
                <button
                  type="button"
                  onClick={() => gameRef.current?.startNewGame()}
                  className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#1a2233] hover:bg-[#232d42] border border-white/10 text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Restart
                </button>
              </div>
            </div>
          )}

          {/* Game Over Overlay */}
          {hud.phase === 'GAME_OVER' && (
            <div className="absolute inset-0 bg-[#090d15]/88 backdrop-blur-sm flex flex-col items-center justify-center p-8 text-center">
              <h2 className="font-display text-3xl font-bold text-white mb-2">
                No Moves Left
              </h2>
              <p className="text-sm text-slate-300 mb-6">
                Final Score <span className="font-mono-nums font-semibold text-white">{hud.score.toLocaleString()}</span>
                <span aria-hidden="true"> · </span>
                Best <span className="font-mono-nums">{hud.bestScore.toLocaleString()}</span>
              </p>
              <div className="flex items-center gap-3">
                {hud.mode === 'strategy' && hud.undoCount > 0 && (
                  <button
                    type="button"
                    onClick={() => gameRef.current?.undo()}
                    className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#1a2233] hover:bg-[#232d42] border border-white/10 text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Undo Last Move
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => gameRef.current?.startNewGame()}
                  className="px-6 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Play Again
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Stats Bar - centered below board */}
        <div className="w-full pt-4 flex flex-col items-center gap-3 px-1">
          <div className="grid grid-cols-5 gap-3 w-full max-w-[624px]">
            <div className="flex flex-col items-center min-w-0">
              <span className="text-xs font-medium text-slate-400">Score</span>
              <div className="font-mono-nums text-xl font-bold tracking-tight text-white whitespace-nowrap">
                {hud.score.toLocaleString()}
              </div>
            </div>

            <div className="flex flex-col items-center min-w-0">
              <span className="text-xs font-medium text-slate-400">Best</span>
              <div className="font-mono-nums text-xl font-bold tracking-tight text-white whitespace-nowrap">
                {hud.bestScore.toLocaleString()}
              </div>
            </div>

            <div
              key={hud.levelFlashId}
              className={`rounded-md -mx-1.5 px-1.5 -my-0.5 py-0.5 flex flex-col items-center ${
                hud.levelFlashId > 0 ? 'animate-level-box-flash' : ''
              }`}
            >
              <div className="text-xs text-slate-400 mb-0.5">
                {hud.mode === 'strategy' ? 'Level' : 'Wave'}
              </div>
              <div className="font-mono-nums text-lg font-semibold text-white">
                <span className={hud.levelFlashId > 0 ? 'animate-level-flash' : 'inline-block'}>
                  {hud.level}
                </span>
              </div>
            </div>

            <div className="flex flex-col items-center">
              <div className="text-xs text-slate-400 mb-0.5">Cleared</div>
              <div className="font-mono-nums text-lg font-semibold text-white">
                {hud.cleared}
              </div>
            </div>

            <div className="flex flex-col items-center">
              <div className="text-xs text-slate-400 mb-0.5">
                {hud.mode === 'strategy' ? 'Bricks' : 'Colors'}
              </div>
              <div className="font-mono-nums text-lg font-semibold text-white">
                {hud.mode === 'strategy'
                  ? hud.bricksRemaining
                  : hud.colorCount}
              </div>
            </div>
          </div>
        </div>
      </div>

        {/* Side Control & Telemetry Panel */}
        <aside
          className={
            showSaveModal || !sidebarOpen
              ? 'hidden'
              : 'w-full max-w-[624px] lg:w-[340px] shrink-0 bg-[#131a29] border border-white/8 rounded-[3px] p-4 flex flex-col gap-4'
          }
        >
          {/* Mode Segmented Switcher */}
          <div>
            <div className="text-xs font-medium text-slate-400 mb-2">
              Game Mode
            </div>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#0b101b] border border-white/8 rounded-lg">
              <button
                type="button"
                onClick={() => handleModeSwitch('strategy')}
                className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  hud.mode === 'strategy'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Strategy
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('arcade')}
                className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  hud.mode === 'arcade'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Arcade
              </button>
            </div>
          </div>

          {/* Board Size Selector (10..20, step 2) */}
          <div className="pt-4 border-t border-white/8 flex flex-col gap-3">
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="board-size-range" className="font-medium text-slate-400">
                  Board Size
                </label>
                <span className="font-mono-nums text-slate-200 font-semibold">
                  {hud.boardSize}×{hud.boardSize}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease board size by 2"
                  disabled={hud.boardSize <= MIN_BOARD_SIZE}
                  onClick={() => gameRef.current?.setBoardSize(hud.boardSize - 2)}
                  className="w-8 h-8 rounded-lg bg-[#0b101b] border border-white/8 text-sm font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                >
                  −
                </button>
                <input
                  id="board-size-range"
                  type="range"
                  min={MIN_BOARD_SIZE}
                  max={MAX_BOARD_SIZE}
                  step={2}
                  value={hud.boardSize}
                  onChange={(e) => gameRef.current?.setBoardSize(Number(e.target.value))}
                  className="w-full accent-blue-500 cursor-pointer"
                />
                <button
                  type="button"
                  aria-label="Increase board size by 2"
                  disabled={hud.boardSize >= MAX_BOARD_SIZE}
                  onClick={() => gameRef.current?.setBoardSize(hud.boardSize + 2)}
                  className="w-8 h-8 rounded-lg bg-[#0b101b] border border-white/8 text-sm font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                >
                  +
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="random-resize-toggle"
                className="text-xs text-slate-300 cursor-pointer select-none"
              >
                Randomize queues on resize
              </label>
              <button
                id="random-resize-toggle"
                type="button"
                role="switch"
                aria-checked={hud.randomizeQueuesOnResize}
                onClick={() =>
                  gameRef.current?.setRandomizeQueuesOnResize(!hud.randomizeQueuesOnResize)
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  hud.randomizeQueuesOnResize
                    ? 'bg-blue-600 border-blue-500'
                    : 'bg-[#0b101b] border-white/15'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    hud.randomizeQueuesOnResize ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="outer-bricks-resize-toggle"
                className="text-xs text-slate-300 cursor-pointer select-none"
              >
                Add/trim bricks on resize
              </label>
              <button
                id="outer-bricks-resize-toggle"
                type="button"
                role="switch"
                aria-checked={hud.modifyOuterBricksOnResize}
                onClick={() =>
                  gameRef.current?.setModifyOuterBricksOnResize(!hud.modifyOuterBricksOnResize)
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  hud.modifyOuterBricksOnResize
                    ? 'bg-blue-600 border-blue-500'
                    : 'bg-[#0b101b] border-white/15'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    hud.modifyOuterBricksOnResize ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Brick Colors Difficulty Selector (3..10) */}
          <div className="pt-4 border-t border-white/8">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-medium text-slate-400">Brick Colors</span>
              <span className="font-mono-nums text-slate-300">
                {hud.colorCount} / 10
              </span>
            </div>
            <div className="grid grid-cols-8 gap-1 p-1 bg-[#0b101b] border border-white/8 rounded-lg">
              {COLOR_OPTIONS.map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => gameRef.current?.setColorCount(count)}
                  aria-label={`${count} colors`}
                  className={`py-1.5 text-xs font-mono-nums font-semibold rounded transition-colors cursor-pointer ${
                    hud.colorCount === count
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {count}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 mt-2.5" aria-hidden="true">
              {BRICK_PALETTE.map((swatch, idx) => (
                <span
                  key={swatch.name}
                  className={`h-2 flex-1 rounded-sm transition-opacity ${
                    idx < hud.colorCount ? 'opacity-100' : 'opacity-15'
                  }`}
                  style={{ backgroundColor: swatch.fill }}
                />
              ))}
            </div>
          </div>

          {/* Arcade Auto-Drop Pressure Bar */}
          {hud.mode === 'arcade' && (
            <div className="pt-4 border-t border-white/8">
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-slate-400">Next Auto-Shot</span>
                <span
                  className={`font-mono-nums font-medium ${
                    pressureUrgent ? 'text-red-400' : 'text-amber-400'
                  }`}
                >
                  {pressureUrgent ? 'Incoming' : 'Charging'} · {pressurePct}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#0b101b] overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-75 ${
                    pressureUrgent ? 'bg-red-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${pressurePct}%` }}
                />
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="grid grid-cols-3 gap-2 pt-4 border-t border-white/8">
            <button
              type="button"
              onClick={() => gameRef.current?.undo()}
              disabled={hud.mode !== 'strategy' || hud.undoCount === 0}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg bg-[#1a2233] hover:bg-[#232d42] disabled:opacity-40 disabled:pointer-events-none border border-white/8 text-slate-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Undo{hud.undoCount > 0 ? ` (${hud.undoCount})` : ''}</span>
            </button>

            <button
              type="button"
              onClick={() => gameRef.current?.togglePause()}
              disabled={hud.phase !== 'PLAYING' && hud.phase !== 'PAUSED'}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg bg-[#1a2233] hover:bg-[#232d42] disabled:opacity-40 disabled:pointer-events-none border border-white/8 text-slate-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              {hud.phase === 'PAUSED' ? (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{hud.phase === 'PAUSED' ? 'Resume' : 'Pause'}</span>
            </button>

            <button
              type="button"
              onClick={() => gameRef.current?.startNewGame()}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg bg-[#1a2233] hover:bg-[#232d42] border border-white/8 text-slate-100 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Restart</span>
            </button>
          </div>

          {/* Undo Queue Randomizer Switch (Strategy Mode) */}
          {hud.mode === 'strategy' && (
            <div className="flex items-center justify-between gap-3 pt-1">
              <label
                htmlFor="random-undo-toggle"
                className="text-xs text-slate-300 cursor-pointer select-none"
              >
                Randomize undone brick
              </label>
              <button
                id="random-undo-toggle"
                type="button"
                role="switch"
                aria-checked={hud.randomizeQueuesOnUndo}
                onClick={() =>
                  gameRef.current?.setRandomizeQueuesOnUndo(!hud.randomizeQueuesOnUndo)
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  hud.randomizeQueuesOnUndo
                    ? 'bg-blue-600 border-blue-500'
                    : 'bg-[#0b101b] border-white/15'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    hud.randomizeQueuesOnUndo ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          )}

          {/* Brick Guide */}
          <div className="pt-4 border-t border-white/8 flex flex-col gap-3">
            <div className="text-xs font-medium text-slate-400">
              Special Bricks
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-300">
              <span
                className="w-6 h-6 rounded shrink-0 bg-[#161d2b] border-2 border-orange-500 flex items-center justify-center"
                aria-hidden="true"
              >
                <span className="w-3.5 h-3.5 rounded-full bg-slate-950 border border-orange-400 flex items-center justify-center text-[8px] font-mono font-bold text-amber-200 leading-none">
                  2
                </span>
              </span>
              <span>
                <strong className="text-white font-medium">Bomb</strong> — Colored border; matches with bricks, loses 1 count (2 in 4-combinations) or blasts 3×3 at 1, rerolling color
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-300">
              <span
                className="w-6 h-6 rounded shrink-0 bg-slate-700 border-2 border-emerald-500 flex items-center justify-center"
                aria-hidden="true"
              >
                <span className="w-3.5 h-3.5 rounded-full bg-slate-800 flex items-center justify-center text-[8px] font-mono font-bold text-slate-100 leading-none">
                  2
                </span>
              </span>
              <span>
                <strong className="text-white font-medium">Stone</strong> — Colored border; matches with bricks, loses 1 count (2 in 4-combinations) or clears at 1, rerolling color
              </span>
            </div>
          </div>

          {/* Shortcuts Footer Note */}
          <div className="pt-3 border-t border-white/8 text-[12px] text-slate-400 leading-relaxed">
            Click any outer lane to shoot · Z Undo · P Pause · R Restart · M Sound
          </div>
        </aside>
      </div>

      </main>

      {/* How to Play Modal */}
      {showRules && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rules-title"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowRules(false)}
        >
          <div
            className="w-full max-w-md bg-[#131a29] border border-white/12 rounded-xl p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 id="rules-title" className="font-display text-xl font-bold text-white">
                How to Play react-brick-shooter
              </h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                aria-label="Close rules"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-slate-300 leading-relaxed">
              <p>
                Click any brick in the four 3-deep outer queues to shoot the innermost brick straight into the inner arena (adjustable from 10×10 to 20×20).
              </p>
              <p>
                Colored bricks carry an arrow matching their launch queue and slide until stopped—if unblocked, they fly off the board, and resume sliding when blockers clear. <strong className="text-white font-medium">Bomb</strong> (queued & board) and <strong className="text-white font-medium">Stone</strong> (board start only) blocks have colored borders matching standard brick colors. They participate in elimination groups: a 3-match reduces their counter by 1, and a 4+ combination reduces their counter by 2. When their counter reaches 0 (or when triggered at count 1 by an adjacent elimination), Bombs detonate a 3×3 blast (shattering all Stones regardless of count) and Stones are eliminated. Every count reduction rerolls their color.
              </p>
              <p>
                <strong className="text-white font-medium">Strategy Mode</strong> lets you plan carefully with Undo enabled—eliminate every brick on the board to advance to the next level. <strong className="text-white font-medium">Arcade Mode</strong> adds a rising auto-shot timer and accelerates as you clear bricks.
              </p>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
