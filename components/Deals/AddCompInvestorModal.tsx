import React, { useState, useMemo, useEffect } from 'react';
import {
    X,
    Search,
    UserPlus,
    Users,
    Building,
    Building2,
    Phone,
    Mail,
    Calendar,
    Save,
    Loader2,
    ArrowLeft,
    Link2,
    AlertTriangle,
} from 'lucide-react';
import { Buyer, BuyerProject, Comparable } from '../../types';
import {
    buildProjectFromComparable,
    formatProjectSoldDate,
    getBuyerProjectTrackerList,
} from '../../shared/compProjectMatching.mjs';
import {
    formatCurrency,
    formatPhoneNumber,
    parseNumberFromCurrency,
    processPhotoUrl,
} from '../../services/utils';

interface AddCompInvestorModalProps {
    comp: Comparable;
    compType: 'renovation' | 'new-construction';
    buyers: Buyer[];
    onClose: () => void;
    onAddNewBuyer: (comp: Comparable, compType: 'renovation' | 'new-construction') => void;
    onLinkBuyerToProject: (buyer: Buyer, project: BuyerProject) => Promise<void>;
    zIndex?: string;
}

const toIsoDateInputValue = (dateStr?: string | null): string => {
    const formatted = formatProjectSoldDate(dateStr);
    const match = formatted.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (match) return `${match[3]}-${match[1]}-${match[2]}`;
    return '';
};

export const AddCompInvestorModal: React.FC<AddCompInvestorModalProps> = ({
    comp,
    compType,
    buyers,
    onClose,
    onAddNewBuyer,
    onLinkBuyerToProject,
    zIndex = 'z-[200]',
}) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedBuyer, setSelectedBuyer] = useState<Buyer | null>(null);
    const [draftProject, setDraftProject] = useState<BuyerProject | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (selectedBuyer) {
                    setSelectedBuyer(null);
                    setDraftProject(null);
                    setSaveError(null);
                } else {
                    onClose();
                }
            }
        };
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [selectedBuyer, onClose]);

    const matchedBuyers = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q || !Array.isArray(buyers)) return [];
        const words = q.split(/\s+/).filter(Boolean);
        return buyers
            .filter((b) => {
                if (!b) return false;
                const name = String(b.name || '').toLowerCase();
                const company = String(b.companyName || '').toLowerCase();
                const combined = `${name} ${company}`.trim();
                return words.every((w) => combined.includes(w));
            })
            .sort((a, b) => {
                const aDeactivated = String(a.status || '').toLowerCase().includes('deactivated') ? 1 : 0;
                const bDeactivated = String(b.status || '').toLowerCase().includes('deactivated') ? 1 : 0;
                if (aDeactivated !== bDeactivated) return aDeactivated - bDeactivated;
                const aLabel = (a.name || a.companyName || '').toLowerCase();
                const bLabel = (b.name || b.companyName || '').toLowerCase();
                return aLabel.localeCompare(bLabel);
            });
    }, [buyers, searchQuery]);

    const handleSelectBuyer = (buyer: Buyer) => {
        const baseProject = buildProjectFromComparable(comp) || {
            id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            status: 'Sold Property' as const,
            address: String(comp?.address || '').trim(),
            boughtFor: 0,
            soldFor: Number(comp?.salePrice) || 0,
            soldDate: formatProjectSoldDate(comp?.saleDate),
            createdAt: new Date().toISOString(),
        };
        setSelectedBuyer(buyer);
        setDraftProject(baseProject);
        setSaveError(null);
    };

    const handleSaveProject = async () => {
        if (!selectedBuyer || !draftProject || !draftProject.address.trim() || isSaving) return;
        setIsSaving(true);
        setSaveError(null);
        try {
            const parsedYear = Number(draftProject.yearBuild);
            const normalizedProject: BuyerProject = {
                ...draftProject,
                address: draftProject.address.trim(),
                boughtFor: Number(draftProject.boughtFor) || 0,
                soldFor: Number(draftProject.soldFor) || 0,
                ...(parsedYear > 0 ? { yearBuild: parsedYear } : {}),
                soldDate: formatProjectSoldDate(draftProject.soldDate),
            };
            if (!(parsedYear > 0)) {
                delete normalizedProject.yearBuild;
            }
            await onLinkBuyerToProject(selectedBuyer, normalizedProject);
            onClose();
        } catch (err: any) {
            console.error('Failed to link property to buyer Project Tracker:', err);
            setSaveError(err?.message || 'Failed to save project to Project Tracker. Please try again.');
        } finally {
            setIsSaving(false);
        }
    };

    const compLabel = compType === 'new-construction' ? 'New Construction Comp' : 'Renovation Comp';

    if (selectedBuyer && draftProject) {
        return (
            <div
                className={`fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 ${zIndex} animate-in fade-in`}
                onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                }}
            >
                <div
                    className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in zoom-in-95"
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className="px-6 py-4 bg-gray-50 dark:bg-gray-800/80 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <Building2 size={18} className="text-blue-600 dark:text-blue-400 shrink-0" />
                            <div className="min-w-0">
                                <h3 className="text-base font-bold text-gray-900 dark:text-white">Property Tracker</h3>
                                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                                    Adding to{' '}
                                    <span className="font-semibold text-gray-700 dark:text-gray-200">
                                        {selectedBuyer.name || selectedBuyer.companyName || 'Selected Buyer'}
                                    </span>
                                    {selectedBuyer.name && selectedBuyer.companyName
                                        ? ` (${selectedBuyer.companyName})`
                                        : ''}
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            className="p-1.5 rounded-full text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors shrink-0"
                        >
                            <X size={18} />
                        </button>
                    </div>

                    <div className="p-6 space-y-4">
                        {saveError && (
                            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/60 text-xs font-semibold text-red-700 dark:text-red-300 flex items-start gap-2">
                                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                                <span>{saveError}</span>
                            </div>
                        )}

                        <div>
                            <label className="text-xs text-gray-500 block mb-1.5 uppercase font-bold">
                                Listing Status
                            </label>
                            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                                {(['Pre-Construction', 'Active Listing', 'Sold Property'] as const).map((statusOption) => {
                                    const isActive = draftProject.status === statusOption;
                                    return (
                                        <button
                                            key={statusOption}
                                            type="button"
                                            onClick={() =>
                                                setDraftProject((prev) =>
                                                    prev ? { ...prev, status: statusOption } : prev
                                                )
                                            }
                                            className={`py-2 px-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                                                isActive
                                                    ? statusOption === 'Pre-Construction'
                                                        ? 'bg-amber-600 text-white shadow-sm'
                                                        : statusOption === 'Active Listing'
                                                            ? 'bg-emerald-600 text-white shadow-sm'
                                                            : 'bg-blue-600 text-white shadow-sm'
                                                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                            }`}
                                        >
                                            {statusOption}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div>
                            <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">
                                Address
                            </label>
                            <input
                                type="text"
                                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                placeholder="Enter property address..."
                                value={draftProject.address}
                                onChange={(e) =>
                                    setDraftProject((prev) =>
                                        prev ? { ...prev, address: e.target.value } : prev
                                    )
                                }
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleSaveProject();
                                    }
                                }}
                            />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                                <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">
                                    Bought For
                                </label>
                                <div className="relative">
                                    <span className="absolute left-3 top-2.5 text-gray-400 text-sm">$</span>
                                    <input
                                        type="text"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                        placeholder="0"
                                        value={draftProject.boughtFor ? formatCurrency(draftProject.boughtFor).replace('$', '') : ''}
                                        onChange={(e) =>
                                            setDraftProject((prev) =>
                                                prev
                                                    ? { ...prev, boughtFor: parseNumberFromCurrency(e.target.value) }
                                                    : prev
                                            )
                                        }
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleSaveProject();
                                            }
                                        }}
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">
                                    {draftProject.status === 'Active Listing' ? 'For Sale For' : 'Sold For'}
                                </label>
                                <div className="relative">
                                    <span className="absolute left-3 top-2.5 text-gray-400 text-sm">$</span>
                                    <input
                                        type="text"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                        placeholder="0"
                                        value={draftProject.soldFor ? formatCurrency(draftProject.soldFor).replace('$', '') : ''}
                                        onChange={(e) =>
                                            setDraftProject((prev) =>
                                                prev
                                                    ? { ...prev, soldFor: parseNumberFromCurrency(e.target.value) }
                                                    : prev
                                            )
                                        }
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleSaveProject();
                                            }
                                        }}
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">
                                    Year Build
                                </label>
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    maxLength={4}
                                    className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                    placeholder="2025"
                                    value={draftProject.yearBuild || ''}
                                    onChange={(e) => {
                                        const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                                        setDraftProject((prev) =>
                                            prev
                                                ? { ...prev, yearBuild: digits ? Number(digits) : undefined }
                                                : prev
                                        );
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleSaveProject();
                                        }
                                    }}
                                />
                            </div>
                        </div>

                        <div>
                            <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">
                                Sold Date
                            </label>
                            <div className="relative">
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 pr-9 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none tabular-nums"
                                    placeholder="mm/dd/yyyy"
                                    value={draftProject.soldDate || ''}
                                    onChange={(e) =>
                                        setDraftProject((prev) =>
                                            prev ? { ...prev, soldDate: e.target.value } : prev
                                        )
                                    }
                                    onPaste={(e) => {
                                        const pasted = e.clipboardData?.getData('text');
                                        if (pasted) {
                                            e.preventDefault();
                                            const formatted = formatProjectSoldDate(pasted);
                                            setDraftProject((prev) =>
                                                prev ? { ...prev, soldDate: formatted } : prev
                                            );
                                        }
                                    }}
                                    onBlur={() => {
                                        setDraftProject((prev) =>
                                            prev && prev.soldDate
                                                ? { ...prev, soldDate: formatProjectSoldDate(prev.soldDate) }
                                                : prev
                                        );
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleSaveProject();
                                        }
                                    }}
                                />
                                <div
                                    title="Pick date"
                                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-blue-500 transition-colors cursor-pointer"
                                >
                                    <Calendar size={15} />
                                    <input
                                        type="date"
                                        aria-label="Pick Sold Date"
                                        value={toIsoDateInputValue(draftProject.soldDate)}
                                        onChange={(e) => {
                                            const formatted = formatProjectSoldDate(e.target.value);
                                            setDraftProject((prev) =>
                                                prev ? { ...prev, soldDate: formatted } : prev
                                            );
                                        }}
                                        className="absolute inset-0 opacity-0 cursor-pointer"
                                    />
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="px-6 py-4 bg-gray-50 dark:bg-gray-800/80 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3">
                        <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => {
                                setSelectedBuyer(null);
                                setDraftProject(null);
                                setSaveError(null);
                            }}
                            className="px-3.5 py-2 rounded-lg text-xs font-bold text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700 border border-gray-300 dark:border-gray-600 transition-colors flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <ArrowLeft size={14} /> Back
                        </button>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                disabled={isSaving}
                                onClick={onClose}
                                className="px-4 py-2 rounded-lg text-xs font-bold bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleSaveProject}
                                disabled={!draftProject.address.trim() || isSaving}
                                className="px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 disabled:bg-gray-300 dark:disabled:bg-gray-700 text-white shadow-sm transition-colors flex items-center gap-1.5"
                            >
                                {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                                <span>{isSaving ? 'Saving...' : 'Save to Project Tracker'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div
            className={`fixed inset-0 ${zIndex} flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm`}
            onClick={(e) => {
                e.stopPropagation();
                onClose();
            }}
        >
            <div
                className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-2xl max-w-2xl w-full flex flex-col max-h-[85vh] overflow-hidden animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="p-5 border-b border-gray-200 dark:border-gray-800 flex justify-between items-center gap-3 bg-gray-50/50 dark:bg-gray-800/50">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="bg-blue-100 dark:bg-blue-900/30 p-2 rounded-lg shrink-0">
                            <Users className="text-blue-600 dark:text-blue-400" size={22} />
                        </div>
                        <div className="min-w-0">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Add Investor</h3>
                            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                                {compLabel} • <span className="font-semibold text-gray-700 dark:text-gray-200">{comp.address}</span>
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="text-gray-400 hover:text-gray-900 dark:hover:text-white p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors shrink-0"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Search Bar + Add New Buyer Button */}
                <div className="p-5 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
                    <label className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 block mb-2">
                        Search Current Buyer or Add New
                    </label>
                    <div className="flex items-center gap-2.5">
                        <div className="relative flex-1 min-w-0">
                            <Search
                                size={16}
                                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                            />
                            <input
                                type="text"
                                autoFocus
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') e.preventDefault();
                                }}
                                placeholder="Enter buyer name or company name..."
                                aria-label="Search buyer name or company name"
                                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg py-2.5 pl-9 pr-8 text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:border-blue-500 outline-none transition-colors"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => setSearchQuery('')}
                                    title="Clear search"
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                onClose();
                                onAddNewBuyer(comp, compType);
                            }}
                            className="shrink-0 bg-blue-600 hover:bg-blue-500 text-white px-4 py-2.5 rounded-lg text-sm font-bold transition-colors flex items-center gap-1.5 shadow-sm whitespace-nowrap"
                        >
                            <UserPlus size={15} />
                            <span>Add New Buyer</span>
                        </button>
                    </div>
                </div>

                {/* Search Results */}
                <div className="flex-1 overflow-y-auto p-5 space-y-3 min-h-[260px]">
                    {!searchQuery.trim() ? (
                        <div className="h-full flex flex-col items-center justify-center py-10 text-center text-gray-500 dark:text-gray-400">
                            <div className="bg-gray-100 dark:bg-gray-800 p-3.5 rounded-full mb-3">
                                <Search size={28} className="text-gray-400 dark:text-gray-500" />
                            </div>
                            <p className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                                Find an Existing Buyer
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm mt-1">
                                Type a buyer&apos;s contact name or company name above to link this property to their Project Tracker, or click{' '}
                                <span className="font-semibold text-blue-600 dark:text-blue-400">Add New Buyer</span>{' '}
                                to create a new profile.
                            </p>
                        </div>
                    ) : matchedBuyers.length > 0 ? (
                        <>
                            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                                Matching Buyers ({matchedBuyers.length})
                            </div>
                            {matchedBuyers.map((buyer) => {
                                const projectCount = getBuyerProjectTrackerList(buyer).length;
                                const isDeactivated = String(buyer.status || '').toLowerCase().includes('deactivated');
                                return (
                                    <div
                                        key={buyer.id}
                                        className="bg-white dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 hover:border-blue-500/60 rounded-xl p-3.5 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-11 h-11 rounded-full bg-gray-100 dark:bg-gray-700 flex items-center justify-center shrink-0 overflow-hidden border border-gray-200 dark:border-gray-600">
                                                {buyer.photo ? (
                                                    <img
                                                        src={processPhotoUrl(buyer.photo)}
                                                        alt={buyer.name || buyer.companyName || 'Buyer'}
                                                        className="w-full h-full object-cover"
                                                        referrerPolicy="no-referrer"
                                                    />
                                                ) : (
                                                    <Building size={18} className="text-gray-400" />
                                                )}
                                            </div>
                                            <div className="min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <h4 className="font-bold text-sm text-gray-900 dark:text-white truncate">
                                                        {buyer.name || buyer.companyName || 'Unnamed Buyer'}
                                                    </h4>
                                                    {buyer.status && (
                                                        <span
                                                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                                                isDeactivated
                                                                    ? 'bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-300 dark:border-red-800'
                                                                    : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800'
                                                            }`}
                                                        >
                                                            {buyer.status}
                                                        </span>
                                                    )}
                                                </div>
                                                {buyer.companyName && buyer.name && (
                                                    <div className="text-xs font-medium text-purple-600 dark:text-purple-400 truncate">
                                                        {buyer.companyName}
                                                    </div>
                                                )}
                                                <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                                                    <span>
                                                        {projectCount} {projectCount === 1 ? 'project' : 'projects'} in tracker
                                                    </span>
                                                    {buyer.phone && (
                                                        <span className="flex items-center gap-1">
                                                            <Phone size={11} />
                                                            {formatPhoneNumber(buyer.phone.split(',')[0])}
                                                        </span>
                                                    )}
                                                    {buyer.email && (
                                                        <span className="flex items-center gap-1 truncate max-w-[180px]">
                                                            <Mail size={11} />
                                                            <span className="truncate">{buyer.email}</span>
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => handleSelectBuyer(buyer)}
                                            className="shrink-0 bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-2 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap"
                                        >
                                            <Link2 size={14} />
                                            <span>Link & Add to Project Tracker</span>
                                        </button>
                                    </div>
                                );
                            })}
                        </>
                    ) : (
                        <div className="h-full flex flex-col items-center justify-center py-10 text-center text-gray-500 dark:text-gray-400">
                            <div className="bg-gray-100 dark:bg-gray-800 p-3.5 rounded-full mb-3">
                                <Users size={28} className="text-gray-400 dark:text-gray-500" />
                            </div>
                            <p className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                                No Buyers Found
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm mt-1">
                                No existing buyer matches &ldquo;{searchQuery}&rdquo;. Try another name or company, or click{' '}
                                <span className="font-semibold text-blue-600 dark:text-blue-400">Add New Buyer</span>.
                            </p>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="p-4 border-t border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/30 flex justify-end">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-5 py-2 rounded-lg text-xs font-bold bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
};
