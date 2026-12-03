import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  FolderOpen,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { renderSavedBoardThumbnail } from '../game/engine';
import { validateSavedGameState } from '../game/storage';
import type { HudState, SavedGameSlot, SavedGameState } from '../game/types';

interface SaveRestoreViewProps {
  onClose: () => void;
  hud: HudState;
  savedSlots: SavedGameSlot[];
  onSaveNew: (name: string) => void;
  onOverwriteSlot: (id: string, name: string) => void;
  onRestoreSlot: (slot: SavedGameSlot) => void;
  onDeleteSlot: (id: string) => void;
  onExportFile: (name: string) => void;
  onImportState: (state: SavedGameState, name: string) => void;
}

const THUMB_LOGICAL_SIZE = 240;

function SavedBoardThumb({ state }: { state: SavedGameState }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = THUMB_LOGICAL_SIZE * dpr;
    canvas.height = THUMB_LOGICAL_SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderSavedBoardThumbnail(ctx, THUMB_LOGICAL_SIZE, state);
  }, [state]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="w-full h-full block select-none"
    />
  );
}

function buildDefaultSaveName(hud: HudState): string {
  const modeLabel = hud.mode === 'strategy' ? 'Strategy' : 'Arcade';
  const stageLabel = hud.mode === 'strategy' ? `Lv ${hud.level}` : `Wave ${hud.level}`;
  return `${modeLabel} · ${stageLabel} · ${hud.boardSize}×${hud.boardSize}`;
}

function formatSavedTime(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

export function SaveRestoreView({
  onClose,
  hud,
  savedSlots,
  onSaveNew,
  onOverwriteSlot,
  onRestoreSlot,
  onDeleteSlot,
  onExportFile,
  onImportState,
}: SaveRestoreViewProps) {
  const [saveName, setSaveName] = useState(() => buildDefaultSaveName(hud));
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSaveName(buildDefaultSaveName(hud));
  }, [hud.mode, hud.level, hud.boardSize]);

  const canSaveCurrent = hud.phase !== 'TITLE_MENU';

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveCurrent) return;
    const trimmed = saveName.trim() || buildDefaultSaveName(hud);
    onSaveNew(trimmed);
    setNotice({ kind: 'ok', text: `Saved "${trimmed}".` });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const validState = validateSavedGameState(parsed);
      if (!validState) {
        setNotice({ kind: 'err', text: 'Invalid react-brick-shooter save file.' });
        return;
      }
      const importedName =
        typeof parsed.name === 'string' && parsed.name.trim().length > 0
          ? parsed.name.trim()
          : file.name.replace(/\.json$/i, '') || 'Imported Save';
      onImportState(validState, importedName);
    } catch {
      setNotice({ kind: 'err', text: 'Could not read save file.' });
    }
  };

  return (
    <div className="w-full space-y-6">
      {/* View Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <FolderOpen className="w-5 h-5 text-blue-400 shrink-0" aria-hidden="true" />
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              Saved Games
            </h1>
            <p className="text-xs text-slate-400">
              Live miniature board previews rendered from saved game state ·{' '}
              <span className="font-mono-nums">{savedSlots.length} / 20</span> slots
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1a2233] hover:bg-[#232d42] border border-white/10 text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Game</span>
        </button>
      </div>

      {/* Save Current Game & Import/Export Bar */}
      <section
        aria-label="Save current game"
        className="bg-[#131a29] border border-white/8 rounded-xl p-5 space-y-3"
      >
        {canSaveCurrent ? (
          <form
            onSubmit={handleSaveSubmit}
            className="flex flex-col md:flex-row md:items-center gap-3"
          >
            <div className="flex-1 min-w-0 flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                maxLength={48}
                placeholder="Save slot name"
                aria-label="Save slot name"
                className="flex-1 min-w-0 px-3.5 py-2 text-sm rounded-lg bg-[#0b101b] border border-white/12 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save Current Game</span>
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  onExportFile(saveName.trim() || buildDefaultSaveName(hud))
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#0b101b] hover:bg-white/6 border border-white/10 text-slate-300 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export JSON</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#0b101b] hover:bg-white/6 border border-white/10 text-slate-300 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Import JSON</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-300">
              Start a game to save current progress, or select a saved board below to restore.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#0b101b] hover:bg-white/6 border border-white/10 text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Import JSON</span>
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
        />

        {notice && (
          <div
            role="status"
            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs border ${
              notice.kind === 'ok'
                ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-300'
                : 'bg-red-950/50 border-red-500/30 text-red-300'
            }`}
          >
            {notice.kind === 'ok' && (
              <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{notice.text}</span>
          </div>
        )}
      </section>

      {/* Gallery of Saved Board Thumbnails */}
      {savedSlots.length === 0 ? (
        <div className="py-16 px-6 text-center rounded-xl bg-[#131a29] border border-white/8">
          <p className="text-base font-medium text-slate-300">No saved games yet</p>
          <p className="text-xs text-slate-400 mt-1.5 max-w-md mx-auto">
            Save an active game to capture its board, queues, score, and undo history as a playable thumbnail here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
          {savedSlots.map((slot) => {
            const s = slot.state;
            const modeLabel = s.mode === 'strategy' ? 'Strategy' : 'Arcade';
            const stageLabel =
              s.mode === 'strategy' ? `Lv ${s.level}` : `Wave ${s.level}`;

            return (
              <article
                key={slot.id}
                className="bg-[#131a29] border border-white/10 rounded-xl overflow-hidden flex flex-col hover:border-white/20 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onRestoreSlot(slot)}
                  className="group relative aspect-square w-full bg-[#090d15] border-b border-white/8 p-2.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                  aria-label={`Restore ${slot.name}`}
                >
                  <SavedBoardThumb state={s} />
                  <div className="absolute inset-0 bg-[#090d15]/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <span className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold shadow-lg">
                      Restore Game
                    </span>
                  </div>
                </button>

                <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-white truncate">
                      {slot.name}
                    </h2>
                    <div className="text-xs text-slate-300 font-mono-nums mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span
                        className={
                          s.mode === 'strategy' ? 'text-blue-400 font-medium' : 'text-amber-400 font-medium'
                        }
                      >
                        {modeLabel}
                      </span>
                      <span>· {stageLabel}</span>
                      <span>
                        · {s.boardSize}×{s.boardSize}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 font-mono-nums mt-0.5">
                      Score {s.score.toLocaleString()} · {s.colorCount} colors
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-nums mt-1">
                      {formatSavedTime(slot.savedAt)}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-2 border-t border-white/8">
                    <button
                      type="button"
                      onClick={() => onRestoreSlot(slot)}
                      className="flex-1 py-1.5 px-2.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                    >
                      Restore
                    </button>
                    {canSaveCurrent && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextName = saveName.trim() || slot.name;
                          onOverwriteSlot(slot.id, nextName);
                          setNotice({
                            kind: 'ok',
                            text: `Updated "${nextName}".`,
                          });
                        }}
                        title="Overwrite slot with current game"
                        className="py-1.5 px-2.5 text-xs font-medium rounded-md bg-[#1a2233] hover:bg-[#232d42] border border-white/10 text-slate-200 transition-colors cursor-pointer"
                      >
                        Overwrite
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteSlot(slot.id);
                        setNotice({
                          kind: 'ok',
                          text: `Deleted "${slot.name}".`,
                        });
                      }}
                      aria-label={`Delete ${slot.name}`}
                      className="p-1.5 rounded-md text-slate-400 hover:text-red-400 hover:bg-red-950/40 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
