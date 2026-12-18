import React, { useMemo, useState } from 'react';
import { Building2, Check, Search, X } from 'lucide-react';
import { Buyer, BuyerProject } from '../../types';
import {
  DeveloperBuyerMatch,
  PermitRecord,
  getPermitDisplayDeveloper,
  normalizeAddressForMatch,
} from '../../shared/pieTypes';

interface AddToProjectTrackerModalProps {
  permit: PermitRecord;
  buyers: Buyer[];
  matchedBuyers?: DeveloperBuyerMatch[];
  onClose: () => void;
  onAddProject: (buyer: Buyer, project: BuyerProject) => Promise<void> | void;
}

export const AddToProjectTrackerModal: React.FC<AddToProjectTrackerModalProps> = ({
  permit,
  buyers,
  matchedBuyers = [],
  onClose,
  onAddProject,
}) => {
  const defaultStatus: BuyerProject['status'] =
    permit.coDate || permit.categories.includes('Certificates of occupancy')
      ? 'Active Listing'
      : 'Pre-Construction';

  const defaultYear =
    (permit.issuedDate || permit.appliedDate || permit.coDate || '').slice(0, 4) ||
    String(new Date().getFullYear());

  const [buyerSearch, setBuyerSearch] = useState('');
  const [selectedBuyerId, setSelectedBuyerId] = useState<string>(
    matchedBuyers[0]?.buyerId || buyers[0]?.id || ''
  );
  const [status, setStatus] = useState<BuyerProject['status']>(defaultStatus);
  const [address, setAddress] = useState<string>(
    permit.city && !permit.address.toLowerCase().includes(permit.city.toLowerCase())
      ? `${permit.address}, ${permit.city}, ${permit.state || 'GA'}${permit.zip ? ` ${permit.zip}` : ''}`
      : permit.address
  );
  const [boughtFor, setBoughtFor] = useState<string>(
    permit.landAcquisitionPrice && permit.landAcquisitionPrice > 0
      ? String(Math.round(permit.landAcquisitionPrice))
      : '0'
  );
  // NEVER copy construction valuation into resale price — keep financials strictly separate
  const [soldFor, setSoldFor] = useState<string>(
    permit.salePrice && permit.salePrice > 0 ? String(Math.round(permit.salePrice)) : '0'
  );
  const [yearBuild, setYearBuild] = useState<string>(defaultYear);
  const [soldDate, setSoldDate] = useState<string>(permit.saleDate || permit.coDate || '');
  const [manualReviewConfirmed, setManualReviewConfirmed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const matchedIds = useMemo(
    () => new Set(matchedBuyers.map((m) => String(m.buyerId))),
    [matchedBuyers]
  );

  const sortedAndFilteredBuyers = useMemo(() => {
    const q = buyerSearch.trim().toLowerCase();
    const list = buyers.filter((b) => {
      if (!q) return true;
      return `${b.name || ''} ${b.companyName || ''} ${b.email || ''} ${b.phone || ''}`
        .toLowerCase()
        .includes(q);
    });
    return [...list].sort((a, b) => {
      const aMatch = matchedIds.has(String(a.id)) ? 1 : 0;
      const bMatch = matchedIds.has(String(b.id)) ? 1 : 0;
      if (bMatch !== aMatch) return bMatch - aMatch;
      return (a.companyName || a.name || '').localeCompare(b.companyName || b.name || '');
    });
  }, [buyers, buyerSearch, matchedIds]);

  const selectedBuyer = useMemo(
    () => buyers.find((b) => String(b.id) === String(selectedBuyerId)) || null,
    [buyers, selectedBuyerId]
  );

  const alreadyTracked = useMemo(() => {
    if (!selectedBuyer) return false;
    const targetNorm = normalizeAddressForMatch(address);
    return (selectedBuyer.projectTracker || []).some(
      (proj) => normalizeAddressForMatch(proj.address) === targetNorm
    );
  }, [selectedBuyer, address]);

  const selectedMatch = useMemo(
    () => matchedBuyers.find((m) => String(m.buyerId) === String(selectedBuyerId)) || null,
    [matchedBuyers, selectedBuyerId]
  );

  const needsManualReview = Boolean(
    (selectedMatch && selectedMatch.requiresReview) ||
      (permit.reviewStatus && permit.reviewStatus !== 'qualified')
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBuyer) {
      setErrorMsg('Please select a buyer from your Buyer Database.');
      return;
    }
    if (needsManualReview && !manualReviewConfirmed) {
      setErrorMsg('Please confirm manual review before linking this record to the buyer Project Tracker.');
      return;
    }
    const trimmedAddr = address.trim();
    if (!trimmedAddr) {
      setErrorMsg('Property address is required.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const parsedYear = parseInt(yearBuild.replace(/\D/g, ''), 10);
      const newProject: BuyerProject = {
        id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        status,
        address: trimmedAddr,
        boughtFor: Number(boughtFor) || 0,
        soldFor: Number(soldFor) || 0,
        ...(parsedYear > 0 ? { yearBuild: parsedYear } : {}),
        soldDate: soldDate.trim(),
        createdAt: new Date().toISOString(),
      };
      await onAddProject(selectedBuyer, newProject);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to add project to buyer.');
    } finally {
      setIsSaving(false);
    }
  };

  const devLabel = getPermitDisplayDeveloper(permit);

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Building2 size={18} className="text-blue-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                Add Permit Property to Buyer Project Tracker
              </h3>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                {permit.jurisdictionName} · {permit.permitNumber}
                {devLabel ? ` · ${devLabel}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {/* Buyer Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-gray-700 dark:text-gray-200">
                Select Buyer in Buyer Database
              </label>
              {matchedBuyers.length > 0 && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  {matchedBuyers.length} developer match{matchedBuyers.length > 1 ? 'es' : ''} found
                </span>
              )}
            </div>
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={buyerSearch}
                onChange={(e) => setBuyerSearch(e.target.value)}
                placeholder="Filter buyers by name, company, phone, or email..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
              />
            </div>
            <select
              value={selectedBuyerId}
              onChange={(e) => {
                setSelectedBuyerId(e.target.value);
                setManualReviewConfirmed(false);
              }}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
            >
              {sortedAndFilteredBuyers.length === 0 ? (
                <option value="">No buyers found</option>
              ) : (
                sortedAndFilteredBuyers.map((b) => {
                  const match = matchedBuyers.find((m) => String(m.buyerId) === String(b.id));
                  return (
                    <option key={b.id} value={b.id}>
                      {match
                        ? `[${match.confidence}${match.requiresReview ? ' — Review' : ''}: ${match.matchType}] `
                        : ''}
                      {b.companyName ? `${b.companyName} — ${b.name}` : b.name}
                      {b.projectTracker?.length ? ` (${b.projectTracker.length} projects)` : ''}
                    </option>
                  );
                })
              )}
            </select>
            {selectedMatch && (
              <div
                className={`p-2.5 rounded-lg border text-[11px] space-y-1 ${
                  selectedMatch.requiresReview
                    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                    : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                }`}
              >
                <div className="font-semibold">
                  Match Confidence: {selectedMatch.confidence} ({selectedMatch.matchType}
                  {selectedMatch.matchedPartyRole ? ` via ${selectedMatch.matchedPartyRole}` : ''})
                </div>
                {selectedMatch.evidence.map((ev, i) => (
                  <div key={i} className="opacity-90">
                    · {ev}
                  </div>
                ))}
              </div>
            )}
            {alreadyTracked && (
              <div className="text-[11px] text-amber-600 dark:text-amber-400">
                Note: This address already exists in {selectedBuyer?.name}'s Project Tracker.
              </div>
            )}
          </div>

          {/* Project Status */}
          <div className="space-y-1.5">
            <label className="font-semibold text-gray-700 dark:text-gray-200 block">
              Project Tracker Stage
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['Pre-Construction', 'Active Listing', 'Sold Property'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatus(st)}
                  className={`py-2 px-2.5 rounded-lg border font-medium transition-colors ${
                    status === st
                      ? 'bg-blue-600 border-blue-500 text-white'
                      : 'bg-gray-50 dark:bg-[#0B1220] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* Address & Fields */}
          <div className="space-y-1.5">
            <label className="font-semibold text-gray-700 dark:text-gray-200 block">
              Property Address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="text-[11px] text-gray-500 dark:text-gray-400 block mb-1">
                Land Acq. ($)
              </label>
              <input
                type="number"
                value={boughtFor}
                onChange={(e) => setBoughtFor(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-gray-500 dark:text-gray-400 block mb-1">
                Resale Price ($)
              </label>
              <input
                type="number"
                value={soldFor}
                onChange={(e) => setSoldFor(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-gray-500 dark:text-gray-400 block mb-1">
                Year Built
              </label>
              <input
                type="text"
                value={yearBuild}
                onChange={(e) => setYearBuild(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-[11px] text-gray-500 dark:text-gray-400 block mb-1">
                CO / Sold Date
              </label>
              <input
                type="date"
                value={soldDate}
                onChange={(e) => setSoldDate(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
              />
            </div>
          </div>

          {typeof permit.valuation === 'number' && permit.valuation > 0 && (
            <div className="text-[11px] text-gray-500 dark:text-gray-400">
              Permit Construction Valuation:{' '}
              <span className="font-mono text-gray-800 dark:text-gray-200">
                ${Math.round(permit.valuation).toLocaleString()}
              </span>{' '}
              (kept separate from Land Acquisition &amp; Resale Price; does not change buyer criteria).
            </div>
          )}

          {needsManualReview && (
            <label className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 cursor-pointer">
              <input
                type="checkbox"
                checked={manualReviewConfirmed}
                onChange={(e) => setManualReviewConfirmed(e.target.checked)}
                className="mt-0.5 accent-amber-500"
              />
              <span>
                I manually verified this association.
                {permit.reviewStatus && permit.reviewStatus !== 'qualified'
                  ? ` This permit is currently ${permit.reviewStatus.toUpperCase()} by data validation.`
                  : ' This buyer match is marked for manual review.'}
                {' '}Linking adds a project entry only and does not confirm buyer eligibility or alter criteria.
              </span>
            </label>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-gray-200 dark:border-gray-700">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || !selectedBuyer || (needsManualReview && !manualReviewConfirmed)}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Check size={14} />
              {isSaving ? 'Adding...' : 'Add to Project Tracker'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
