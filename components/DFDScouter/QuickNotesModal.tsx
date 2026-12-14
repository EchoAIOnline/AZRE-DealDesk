import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Save,
  Loader2,
  StickyNote,
  Plus,
  Edit3,
  Trash2,
  AlertCircle,
  Zap,
} from 'lucide-react';
import { OffMarketProperty, QuickNoteOption } from '../../types';

export const QUICK_NOTE_OPTIONS_STORAGE_KEY = 'azre_off_market_quick_note_options';

export const QUICK_NOTE_COLUMN_CANDIDATES = [
  'Quick Note Options',
  'Quick Notes Options',
] as const;

export type QuickNoteColumnName = (typeof QUICK_NOTE_COLUMN_CANDIDATES)[number];

export const resolveQuickNoteColumn = (
  prop?: Record<string, any> | null
): QuickNoteColumnName => {
  if (prop && typeof prop === 'object') {
    for (const candidate of QUICK_NOTE_COLUMN_CANDIDATES) {
      if (Object.prototype.hasOwnProperty.call(prop, candidate)) {
        return candidate;
      }
    }
  }
  return 'Quick Note Options';
};

export const getRawQuickNoteOptionsFromProperty = (
  prop?: Partial<OffMarketProperty> | Record<string, any> | null
): unknown => {
  if (!prop || typeof prop !== 'object') return null;
  const record = prop as Record<string, any>;
  for (const candidate of QUICK_NOTE_COLUMN_CANDIDATES) {
    if (record[candidate] !== undefined && record[candidate] !== null) {
      return record[candidate];
    }
  }
  return null;
};

export const parseQuickNoteOptions = (raw: unknown): QuickNoteOption[] => {
  if (!raw) return [];

  let parsed: any = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray(parsed.options)
      ? parsed.options
      : null;

  if (!list) return [];

  const result: QuickNoteOption[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const note =
      typeof item.note === 'string'
        ? item.note.trim()
        : typeof item.content === 'string'
          ? item.content.trim()
          : typeof item.text === 'string'
            ? item.text.trim()
            : '';
    if (!title && !note) continue;
    result.push({
      id:
        typeof item.id === 'string' && item.id.trim()
          ? item.id.trim()
          : `qn-${i}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'note'}`,
      title: title || note.slice(0, 32),
      note: note || title,
      ...(typeof item.createdAt === 'string' ? { createdAt: item.createdAt } : {}),
      ...(typeof item.updatedAt === 'string' ? { updatedAt: item.updatedAt } : {}),
    });
  }

  return result;
};

export const extractSharedQuickNoteOptions = (
  properties: OffMarketProperty[]
): QuickNoteOption[] | null => {
  let bestOptions: QuickNoteOption[] | null = null;
  let bestTime = -Infinity;

  for (const prop of properties) {
    const parsed = parseQuickNoteOptions(getRawQuickNoteOptionsFromProperty(prop));
    if (parsed.length === 0) continue;

    let maxTime = 0;
    for (const opt of parsed) {
      const ts = opt.updatedAt || opt.createdAt;
      if (ts) {
        const ms = new Date(ts).getTime();
        if (Number.isFinite(ms) && ms > maxTime) {
          maxTime = ms;
        }
      }
    }

    if (bestOptions === null || maxTime > bestTime) {
      bestOptions = parsed;
      bestTime = maxTime;
    }
  }

  return bestOptions;
};

export const loadLocalQuickNoteOptions = (): QuickNoteOption[] | null => {
  try {
    const raw = localStorage.getItem(QUICK_NOTE_OPTIONS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = parseQuickNoteOptions(raw);
    return parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
};

export const saveLocalQuickNoteOptions = (options: QuickNoteOption[]): void => {
  try {
    if (options.length === 0) {
      localStorage.removeItem(QUICK_NOTE_OPTIONS_STORAGE_KEY);
    } else {
      localStorage.setItem(QUICK_NOTE_OPTIONS_STORAGE_KEY, JSON.stringify(options));
    }
  } catch {
    // ignore storage errors
  }
};

interface QuickNotesModalProps {
  quickNotes: QuickNoteOption[];
  onSave: (updated: QuickNoteOption[]) => Promise<void>;
  onClose: () => void;
}

export const QuickNotesModal: React.FC<QuickNotesModalProps> = ({
  quickNotes,
  onSave,
  onClose,
}) => {
  const [titleInput, setTitleInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitleDraft, setEditTitleDraft] = useState('');
  const [editNoteDraft, setEditNoteDraft] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const handleAddQuickNote = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanTitle = titleInput.trim();
    const cleanNote = noteInput.trim();

    if (!cleanTitle) {
      setError('Please enter a Quick Note Title.');
      return;
    }
    if (!cleanNote) {
      setError('Please enter the Quick Note text.');
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const nowIso = new Date().toISOString();
      const newOption: QuickNoteOption = {
        id: `qn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: cleanTitle,
        note: cleanNote,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const nextOptions = [...quickNotes, newOption];
      await onSave(nextOptions);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save Quick Note.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveEdit = async (id: string) => {
    const cleanTitle = editTitleDraft.trim();
    const cleanNote = editNoteDraft.trim();

    if (!cleanTitle) {
      setError('Quick Note Title cannot be empty.');
      return;
    }
    if (!cleanNote) {
      setError('Quick Note text cannot be empty.');
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const nowIso = new Date().toISOString();
      const nextOptions = quickNotes.map((opt) =>
        opt.id === id
          ? {
              ...opt,
              title: cleanTitle,
              note: cleanNote,
              updatedAt: nowIso,
            }
          : opt
      );
      await onSave(nextOptions);
      setEditingId(null);
      setEditTitleDraft('');
      setEditNoteDraft('');
    } catch (err: any) {
      setError(err?.message || 'Failed to update Quick Note.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteQuickNote = async (id: string) => {
    setIsSaving(true);
    setError(null);
    try {
      const nextOptions = quickNotes.filter((opt) => opt.id !== id);
      await onSave(nextOptions);
      if (editingId === id) {
        setEditingId(null);
        setEditTitleDraft('');
        setEditNoteDraft('');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to delete Quick Note.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[160] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="bg-white dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700 rounded-2xl w-full max-w-xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gray-50 dark:bg-[#172235] border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Zap size={16} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-gray-900 dark:text-white truncate">
                Quick Notes
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                Create one-click Quick Note buttons for the Property Record Notes section
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/70 dark:hover:bg-gray-700 transition-colors"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {error && (
            <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Add New Quick Note Form */}
          <form
            onSubmit={handleAddQuickNote}
            className="bg-gray-50 dark:bg-[#172235]/60 rounded-xl p-4 border border-gray-200 dark:border-gray-700/70 space-y-3"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              <Plus size={12} className="text-blue-500" />
              <span>Add Quick Note</span>
            </div>

            <div>
              <label className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                Quick Note Title
              </label>
              <input
                ref={titleInputRef}
                type="text"
                value={titleInput}
                onChange={(e) => {
                  setTitleInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="e.g., Left Voicemail, No Answer, Callback Next Week"
                className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:border-blue-500 outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-gray-700 dark:text-gray-300 block mb-1">
                Quick Note
              </label>
              <textarea
                rows={3}
                value={noteInput}
                onChange={(e) => {
                  setNoteInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter the note text that will be added to Notes when this button is pressed..."
                className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:border-blue-500 outline-none resize-y"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSaving || !titleInput.trim() || !noteInput.trim()}
                className="px-4 py-2 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-500 text-white shadow-sm flex items-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                {isSaving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                <span>{isSaving ? 'Saving...' : 'Save Quick Note'}</span>
              </button>
            </div>
          </form>

          {/* Existing Saved Quick Notes */}
          {quickNotes.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                <StickyNote size={12} className="text-blue-500" />
                <span>Saved Quick Notes ({quickNotes.length})</span>
              </div>
              <div className="space-y-2">
                {quickNotes.map((opt) => {
                  const isEditing = editingId === opt.id;
                  return (
                    <div
                      key={opt.id}
                      className="bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700/80 rounded-xl p-3"
                    >
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <div>
                            <label className="text-[11px] font-semibold text-gray-600 dark:text-gray-300 block mb-1">
                              Quick Note Title
                            </label>
                            <input
                              type="text"
                              value={editTitleDraft}
                              onChange={(e) => setEditTitleDraft(e.target.value)}
                              className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-lg px-2.5 py-1.5 text-sm text-gray-900 dark:text-white focus:border-blue-500 outline-none"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-semibold text-gray-600 dark:text-gray-300 block mb-1">
                              Quick Note
                            </label>
                            <textarea
                              rows={2}
                              value={editNoteDraft}
                              onChange={(e) => setEditNoteDraft(e.target.value)}
                              className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-lg p-2 text-sm text-gray-900 dark:text-white focus:border-blue-500 outline-none resize-y"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => {
                                setEditingId(null);
                                setEditTitleDraft('');
                                setEditNoteDraft('');
                              }}
                              className="px-2.5 py-1 text-xs font-medium rounded-md bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isSaving || !editTitleDraft.trim() || !editNoteDraft.trim()}
                              onClick={() => handleSaveEdit(opt.id)}
                              className="px-3 py-1 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 transition-colors"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800/80 text-xs font-semibold text-blue-700 dark:text-blue-300">
                              <Zap size={11} className="shrink-0" />
                              <span className="truncate">{opt.title}</span>
                            </div>
                            <p className="text-xs text-gray-700 dark:text-gray-300 whitespace-pre-wrap leading-relaxed">
                              {opt.note}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => {
                                setEditingId(opt.id);
                                setEditTitleDraft(opt.title);
                                setEditNoteDraft(opt.note);
                              }}
                              title="Edit Quick Note"
                              className="p-1.5 rounded-md text-gray-400 hover:text-blue-500 hover:bg-white dark:hover:bg-gray-900/70 transition-colors disabled:opacity-50"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleDeleteQuickNote(opt.id)}
                              title="Delete Quick Note"
                              className="p-1.5 rounded-md text-gray-400 hover:text-red-500 hover:bg-white dark:hover:bg-gray-900/70 transition-colors disabled:opacity-50"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-gray-50 dark:bg-[#172235] border-t border-gray-200 dark:border-gray-700 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
