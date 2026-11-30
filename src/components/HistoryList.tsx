import { useMemo, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  History,
  LogIn,
  Mic,
  Search,
  Trash2,
} from 'lucide-react';
import type { ProblemType, SavedConsultation } from '../types/consultation';

interface HistoryListProps {
  items: SavedConsultation[];
  loading: boolean;
  isSignedIn: boolean;
  onSignIn: () => void;
  onDelete: (id: string) => Promise<void>;
}

const TYPE_LABELS: Record<ProblemType, string> = {
  disease: 'Disease',
  pest: 'Pest',
  nutrient: 'Nutrient',
  unknown: 'Unknown',
};

function formatDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleDateString();
  }
}

export function HistoryList({
  items,
  loading,
  isSignedIn,
  onSignIn,
  onDelete,
}: HistoryListProps) {
  const [selectedCrop, setSelectedCrop] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const cropTabs = useMemo(() => {
    const unique = Array.from(new Set(items.map((item) => item.crop).filter(Boolean)));
    return unique.slice(0, 5);
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (selectedCrop !== 'all' && item.crop !== selectedCrop) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        return (
          item.question.toLowerCase().includes(q) ||
          item.problem.toLowerCase().includes(q) ||
          item.crop.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, selectedCrop, searchTerm]);

  const handleConfirmDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
      if (expandedId === id) {
        setExpandedId(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  if (!isSignedIn) {
    return (
      <section className="bg-white border border-[#DCE3D7] rounded-3xl overflow-hidden">
        <div className="relative h-44 bg-[#1B4328]">
          {!heroImgFailed && (
            <img
              src="/src/assets/images/kisan_hero_farmland_1796054607576.jpg"
              alt="Pakistani green agricultural fields at sunrise"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent flex items-end p-5">
            <h2 className="text-xl font-bold text-white">Saved Farm Log</h2>
          </div>
        </div>
        <div className="p-5 sm:p-6 space-y-4">
          <p className="text-base text-[#4A594E] leading-relaxed">
            Sign in with Google to save your crop diagnoses, symptoms, and recommended actions across sessions.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="w-full min-h-[52px] px-5 py-3 rounded-2xl bg-[#157A3D] text-white font-bold text-base flex items-center justify-center gap-2.5 hover:bg-[#106130] transition-colors"
          >
            <LogIn className="w-5 h-5" />
            <span>Sign in with Google</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[#142017]">Saved Consultations</h2>
          <p className="text-sm text-[#4A594E]">
            Total records: <span className="tabular-nums font-semibold">{items.length}</span>
          </p>
        </div>
      </div>

      {items.length > 0 && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#6E7D72] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by crop or symptom..."
              className="w-full min-h-[44px] rounded-xl border border-[#DCE3D7] bg-[#FAFBF9] pl-10 pr-4 py-2 text-sm text-[#142017] placeholder:text-[#6E7D72] focus:outline-none focus:ring-2 focus:ring-[#157A3D]"
            />
          </div>

          {cropTabs.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedCrop('all')}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                  selectedCrop === 'all'
                    ? 'bg-[#157A3D] text-white'
                    : 'bg-[#F3F6F0] text-[#2F4034] hover:bg-[#E6ECE2]'
                }`}
              >
                All Crops
              </button>
              {cropTabs.map((crop) => (
                <button
                  key={crop}
                  type="button"
                  onClick={() => setSelectedCrop(crop)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    selectedCrop === crop
                      ? 'bg-[#157A3D] text-white'
                      : 'bg-[#F3F6F0] text-[#2F4034] hover:bg-[#E6ECE2]'
                  }`}
                >
                  {crop}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-sm text-[#4A594E]">
          Loading your consultation history...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="py-10 text-center space-y-2">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F3F6F0] text-[#4A594E] flex items-center justify-center">
            <History className="w-6 h-6" />
          </div>
          <p className="text-base font-semibold text-[#142017]">
            {items.length === 0 ? 'No consultations saved yet' : 'No matching records found'}
          </p>
          <p className="text-sm text-[#4A594E]">
            {items.length === 0
              ? 'When you submit a crop question, the diagnosis will be saved here automatically.'
              : 'Try clearing the search filter.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#E8EDE4]">
          {filteredItems.map((item) => {
            const isExpanded = expandedId === item.id;
            const isConfirming = confirmDeleteId === item.id;
            const pct = Math.max(0, Math.min(100, Math.round(item.confidence * 100)));
            return (
              <article key={item.id} className="py-4 first:pt-1 last:pb-1">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : item.id)}
                  className="w-full text-left flex items-start justify-between gap-3 py-1"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#4A594E]">
                      <span className="font-semibold text-[#157A3D]">{item.crop}</span>
                      <span aria-hidden="true">·</span>
                      <span>{TYPE_LABELS[item.type]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{pct}% confidence</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatDate(item.createdAtMs)}</span>
                    </div>
                    <h3 className="text-base font-bold text-[#142017] line-clamp-2">
                      {item.question}
                    </h3>
                    <div className="flex items-center gap-3 text-xs text-[#6E7D72]">
                      {item.hasAudio && (
                        <span className="inline-flex items-center gap-1">
                          <Mic className="w-3.5 h-3.5" />
                          <span>Voice</span>
                        </span>
                      )}
                      {item.hasPhoto && (
                        <span className="inline-flex items-center gap-1">
                          <Camera className="w-3.5 h-3.5" />
                          <span>Photo</span>
                        </span>
                      )}
                      {item.needs_expert && (
                        <span className="text-[#B45309] font-medium">Expert review advised</span>
                      )}
                    </div>
                  </div>
                  <div className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#4A594E] shrink-0">
                    {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                  </div>
                </button>

                {isExpanded && (
                  <div className="mt-3 pt-3 border-t border-[#F0F4ED] space-y-3">
                    <div>
                      <span className="text-xs font-semibold text-[#4A594E] block">Diagnosis</span>
                      <p className="text-base text-[#142017] leading-relaxed">{item.problem}</p>
                    </div>
                    {item.symptoms_seen.length > 0 && (
                      <div>
                        <span className="text-xs font-semibold text-[#4A594E] block mb-1">
                          Symptoms Observed
                        </span>
                        <ul className="space-y-1">
                          {item.symptoms_seen.map((s, idx) => (
                            <li key={idx} className="text-sm text-[#142017] leading-relaxed">
                              • {s}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {item.recommended_actions.length > 0 && (
                      <div>
                        <span className="text-xs font-semibold text-[#4A594E] block mb-1.5">
                          Recommended Actions
                        </span>
                        <ul className="space-y-1.5">
                          {item.recommended_actions.map((step, idx) => (
                            <li
                              key={idx}
                              className="text-sm text-[#142017] flex items-start gap-2 leading-relaxed"
                            >
                              <span className="tabular-nums font-bold text-[#157A3D]">
                                {idx + 1}.
                              </span>
                              <span>{step}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="pt-2 flex items-center justify-end gap-2">
                      {!isConfirming ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-medium text-[#B91C1C] hover:bg-[#FEF2F2] flex items-center gap-1.5 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>Delete</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[#4A594E]">Confirm delete?</span>
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => void handleConfirmDelete(item.id)}
                            className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-[#B91C1C] text-white text-sm font-semibold hover:bg-[#991B1B]"
                          >
                            {deletingId === item.id ? 'Deleting...' : 'Yes, Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[44px] px-3.5 py-1.5 rounded-xl border border-[#DCE3D7] text-sm font-medium text-[#142017]"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
