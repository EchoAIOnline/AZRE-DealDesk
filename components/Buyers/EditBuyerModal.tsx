
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { X, Save, Building, Building2, User, Phone, Mail, MapPin, DollarSign, Home, FileText, Plus, Upload, CheckCircle, LayoutGrid, Loader2, ArrowRightLeft, Activity, Ban, AlertTriangle, Globe, Share2, ExternalLink, Trash2, Calendar, Pencil, Search, MessageSquare } from 'lucide-react';
import { Buyer, BuyBox, BuyerProject, ConversationTrackerEntry, Deal, User as UserType } from '../../types';
import { doesProjectMatchQuery } from '../../shared/compProjectMatching.mjs';
import { formatPhoneNumber, getLogTimestamp, parseNumberFromCurrency, formatCurrency, calculateDaysRemaining, serverFunctions, processPhotoUrl, loadGoogleMapsScript } from '../../services/utils';
import { COUNTIES, SUB_MARKETS, ATLANTA_NEIGHBORHOODS, GOOGLE_MAPS_API_KEY } from '../../constants';
import { ModalFooter, NavigationArrows, UnsavedChangesModal } from '../Shared/ModalComponents';
import { useAutoSave, SavedNotification } from '../Shared/AutoSave';
import { DealMatchModal } from './DealMatchModal';
import { BuyerTargetMap } from './BuyerTargetMap';

const BUYER_TEXT_MESSAGE_LOG_MESSAGE = 'I sent a text message to the buyer';
const BUYER_PHONE_CALL_LOG_MESSAGE = 'I called the buyer';
const BUYER_CONVERSATION_LOG_MESSAGE = 'I had a conversation live with the buyer';

const formatBuyerTrackerEstTimestamp = (val?: string | null): string => {
    const parsed = val ? new Date(val) : new Date();
    if (Number.isNaN(parsed.getTime())) return String(val || '');
    return parsed.toLocaleString('en-US', {
        timeZone: 'America/New_York',
        month: '2-digit',
        day: '2-digit',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZoneName: 'short',
    });
};

const normalizeBuyerTrackerLogs = (
    raw: unknown,
    fallbackMessage: string,
    legacyPrefix: string
): ConversationTrackerEntry[] => {
    if (!raw) return [];
    let parsed: any = raw;
    if (typeof parsed === 'string') {
        try {
            parsed = JSON.parse(parsed);
        } catch {
            const trimmed = parsed.trim();
            return trimmed ? [{ message: trimmed, loggedAt: '', loggedAtEst: '' }] : [];
        }
    }
    const items = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray(parsed.entries)
            ? parsed.entries
            : [];
    const normalized: ConversationTrackerEntry[] = [];
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (typeof item === 'string') {
            const trimmed = item.trim();
            if (trimmed) {
                normalized.push({ id: `${legacyPrefix}-${i}`, message: trimmed, loggedAt: '', loggedAtEst: '' });
            }
            continue;
        }
        if (!item || typeof item !== 'object') continue;
        const message =
            typeof item.message === 'string' && item.message.trim()
                ? item.message.trim()
                : typeof item.text === 'string' && item.text.trim()
                    ? item.text.trim()
                    : fallbackMessage;
        const loggedAt =
            typeof item.loggedAt === 'string'
                ? item.loggedAt
                : typeof item.timestamp === 'string'
                    ? item.timestamp
                    : typeof item.dateTime === 'string'
                        ? item.dateTime
                        : '';
        const loggedAtEst =
            typeof item.loggedAtEst === 'string' && item.loggedAtEst.trim()
                ? item.loggedAtEst.trim()
                : loggedAt
                    ? formatBuyerTrackerEstTimestamp(loggedAt)
                    : '';
        const buyerName =
            typeof item.buyerName === 'string' && item.buyerName.trim()
                ? item.buyerName.trim()
                : typeof item.ownerName === 'string' && item.ownerName.trim()
                    ? item.ownerName.trim()
                    : undefined;
        const buyerPhoneNumber =
            typeof item.buyerPhoneNumber === 'string' && item.buyerPhoneNumber.trim()
                ? item.buyerPhoneNumber.trim()
                : typeof item.ownerPhoneNumber === 'string' && item.ownerPhoneNumber.trim()
                    ? item.ownerPhoneNumber.trim()
                    : typeof item.phoneNumber === 'string' && item.phoneNumber.trim()
                        ? item.phoneNumber.trim()
                        : undefined;
        normalized.push({
            ...(typeof item.id === 'string' && item.id ? { id: item.id } : {}),
            message,
            loggedAt,
            loggedAtEst,
            ...(typeof item.loggedBy === 'string' && item.loggedBy.trim()
                ? { loggedBy: item.loggedBy.trim() }
                : {}),
            ...(buyerName ? { buyerName } : {}),
            ...(buyerPhoneNumber ? { buyerPhoneNumber } : {}),
        });
    }
    return normalized;
};

interface EditBuyerModalProps {
    buyer: Buyer;
    onSave: (buyer: Buyer, shouldClose?: boolean) => void;
    onClose: () => void;
    currentUser?: UserType | null;
    onNavigate?: (direction: 'prev' | 'next') => void;
    hasNext?: boolean;
    hasPrevious?: boolean;
    deals?: Deal[];
    onOpenDeal?: (deal: Deal) => void;
    onDelete?: (id: string) => void | Promise<void>;
    allBuyers?: Buyer[];
    onSwitchToBuyer?: (buyer: Buyer) => void;
    onMoveToAgent?: () => void;
    onMoveToWholesaler?: () => void;
    zIndex?: string;
}

export const EditBuyerModal: React.FC<EditBuyerModalProps> = ({ 
    buyer, onSave, onClose,
    currentUser,
    onNavigate, hasNext = false, hasPrevious = false,
    deals = [], onOpenDeal, onDelete,
    allBuyers = [], onSwitchToBuyer,
    onMoveToAgent, onMoveToWholesaler,
    zIndex = 'z-[140]'
}) => {
    const getInitialBuyerData = useCallback((b: Buyer): Buyer => {
        const smText = b.socialMedia || (Array.isArray(b.socialMediaLinks) ? b.socialMediaLinks.join('\n') : (typeof b.socialMediaLinks === 'string' ? b.socialMediaLinks : ''));
        const smLinks = Array.isArray(b.socialMediaLinks) ? b.socialMediaLinks : (smText ? smText.split('\n').map(s => s.trim()).filter(Boolean) : []);
        return {
            ...b,
            website: b.website || '',
            socialMedia: smText,
            socialMediaLinks: smLinks,
            projectTracker: Array.isArray(b.projectTracker) ? b.projectTracker : [],
            textMessageTracker: normalizeBuyerTrackerLogs(
                b.textMessageTracker ?? (b as any)['Text Message Tracker'],
                BUYER_TEXT_MESSAGE_LOG_MESSAGE,
                'buyer-sms'
            ),
            phoneCallTracker: normalizeBuyerTrackerLogs(
                b.phoneCallTracker ?? (b as any)['Phone Call Tracker'],
                BUYER_PHONE_CALL_LOG_MESSAGE,
                'buyer-call'
            ),
            conversationTracker: normalizeBuyerTrackerLogs(
                b.conversationTracker ?? (b as any)['Conversation Tracker'],
                BUYER_CONVERSATION_LOG_MESSAGE,
                'buyer-conv'
            ),
        };
    }, []);

    const [formData, _setFormData] = useState<Buyer>(() => getInitialBuyerData(buyer));
    const formDataRef = useRef<Buyer>(getInitialBuyerData(buyer));

    const setFormData = useCallback((newData: Buyer | ((prev: Buyer) => Buyer)) => {
        if (typeof newData === 'function') {
            const updated = newData(formDataRef.current);
            formDataRef.current = updated;
            _setFormData(updated);
        } else {
            formDataRef.current = newData;
            _setFormData(newData);
        }
    }, []);

    const [newNote, setNewNote] = useState("");
    const [tempPhone, setTempPhone] = useState("");
    const [showDealMatcher, setShowDealMatcher] = useState(false);
    const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
    const [isLoggingTextMessage, setIsLoggingTextMessage] = useState(false);
    const [isLoggingPhoneCall, setIsLoggingPhoneCall] = useState(false);
    const [isLoggingConversation, setIsLoggingConversation] = useState(false);
    const [trackerError, setTrackerError] = useState<string | null>(null);
    
    // Save Logic States
    const initialBuyerJson = useRef(JSON.stringify(getInitialBuyerData(buyer)));
    const [showUnsavedWarning, setShowUnsavedWarning] = useState(false);
    const [warningSelectedOption, setWarningSelectedOption] = useState<'yes' | 'no'>('yes');
    const [pendingNavigation, setPendingNavigation] = useState<'prev' | 'next' | null>(null);

    // Widget State
    const [widgetType, setWidgetType] = useState("Zip Code");
    const [widgetValue, setWidgetValue] = useState("");
    const [suggestions, setSuggestions] = useState<string[]>([]);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    // Existing Buyer Lookup State
    const [nameSuggestions, setNameSuggestions] = useState<Buyer[]>([]);
    const [showNameSuggestions, setShowNameSuggestions] = useState(false);

    // Project Tracker State
    const [projectStatusToggle, setProjectStatusToggle] = useState<'Pre-Construction' | 'Active Listing' | 'Sold Property'>('Sold Property');
    const [projectAddress, setProjectAddress] = useState('');
    const [projectBoughtFor, setProjectBoughtFor] = useState<number>(0);
    const [projectSoldFor, setProjectSoldFor] = useState<number>(0);
    const [projectYearBuild, setProjectYearBuild] = useState<string>('');
    const [projectSoldDate, setProjectSoldDate] = useState('');
    const [projectSearchQuery, setProjectSearchQuery] = useState('');
    const [editingProject, setEditingProject] = useState<BuyerProject | null>(null);
    
    // Map State
    // Removed JS API refs and effects to use iframe instead
    
    const isNewEntry = useMemo(() => {
        return allBuyers && allBuyers.length > 0 ? !allBuyers.some(b => b.id === buyer.id) : true;
    }, [buyer.id, allBuyers]);

    const filteredProjects = useMemo(() => {
        const list = formData.projectTracker || [];
        if (!projectSearchQuery.trim()) return list;
        return list.filter(project => doesProjectMatchQuery(project, projectSearchQuery));
    }, [formData.projectTracker, projectSearchQuery]);
    
    useEffect(() => {
        const initial = getInitialBuyerData(buyer);
        setFormData(initial);
        initialBuyerJson.current = JSON.stringify(initial);
        setPendingNavigation(null);
        setSuggestions([]);
        setShowSuggestions(false);
        setWidgetValue("");
        setIsUploadingPhoto(false);
        setShowNameSuggestions(false);
        setProjectStatusToggle('Sold Property');
        setProjectAddress('');
        setProjectBoughtFor(0);
        setProjectSoldFor(0);
        setProjectYearBuild('');
        setProjectSoldDate('');
        setProjectSearchQuery('');
        setEditingProject(null);
        setTrackerError(null);
        setIsLoggingTextMessage(false);
        setIsLoggingPhoneCall(false);
        setIsLoggingConversation(false);
    }, [buyer.id, getInitialBuyerData]);

    const { triggerSave, showSavedNotification, setShowSavedNotification, showErrorNotification, errorMessage,  handleAutoSave: hookHandleAutoSave } = useAutoSave({
        onSave: async () => {
            await Promise.resolve(onSave(formDataRef.current, false));
            initialBuyerJson.current = JSON.stringify(formDataRef.current);
        }
    });

    const handleAutoSave = useCallback(() => {
        setTimeout(() => {
            hookHandleAutoSave();
        }, 0);
    }, [hookHandleAutoSave]);

    const handleChange = (field: keyof Buyer, value: any) => {
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    const handleSocialMediaChange = (value: string) => {
        const links = value.split('\n').map(s => s.trim()).filter(Boolean);
        setFormData(prev => ({
            ...prev,
            socialMedia: value,
            socialMediaLinks: links
        }));
    };

    const updateAndSave = (updates: Partial<Buyer>) => {
        const newData = { ...formDataRef.current, ...updates };
        setFormData(newData);
        onSave(newData, false);
        initialBuyerJson.current = JSON.stringify(newData);
        setShowSavedNotification(true);
        setTimeout(() => setShowSavedNotification(false), 1000);
    };

    const handleLogBuyerTracker = async (kind: 'text' | 'call' | 'conversation') => {
        setTrackerError(null);
        const nowIso = new Date().toISOString();
        const loggedBy = currentUser?.name?.trim() || currentUser?.email?.trim() || 'User';
        const buyerName = (formDataRef.current.name || formDataRef.current.companyName || '').trim() || null;
        const buyerPhoneNumber = (formDataRef.current.phone || '').trim() || null;

        const config =
            kind === 'text'
                ? {
                      field: 'textMessageTracker' as const,
                      prefix: 'buyer-sms',
                      message: BUYER_TEXT_MESSAGE_LOG_MESSAGE,
                      setBusy: setIsLoggingTextMessage,
                  }
                : kind === 'call'
                  ? {
                        field: 'phoneCallTracker' as const,
                        prefix: 'buyer-call',
                        message: BUYER_PHONE_CALL_LOG_MESSAGE,
                        setBusy: setIsLoggingPhoneCall,
                    }
                  : {
                        field: 'conversationTracker' as const,
                        prefix: 'buyer-conv',
                        message: BUYER_CONVERSATION_LOG_MESSAGE,
                        setBusy: setIsLoggingConversation,
                    };

        const newEntry: ConversationTrackerEntry = {
            id: `${config.prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            message: config.message,
            loggedAt: nowIso,
            loggedAtEst: formatBuyerTrackerEstTimestamp(nowIso),
            loggedBy,
            buyerName,
            buyerPhoneNumber,
        };

        const currentEntries = Array.isArray(formDataRef.current[config.field])
            ? (formDataRef.current[config.field] as ConversationTrackerEntry[])
            : [];
        const nextEntries = [newEntry, ...currentEntries];
        const newData: Buyer = {
            ...formDataRef.current,
            [config.field]: nextEntries,
        };

        setFormData(newData);

        if (isNewEntry && !(formDataRef.current.name || '').trim()) {
            return;
        }

        config.setBusy(true);
        try {
            await Promise.resolve(onSave(newData, false));
            initialBuyerJson.current = JSON.stringify(newData);
            setShowSavedNotification(true);
            setTimeout(() => setShowSavedNotification(false), 1000);
        } catch (err: any) {
            setTrackerError(err?.message || 'Failed to save tracker log.');
        } finally {
            config.setBusy(false);
        }
    };

    const handleDeleteBuyerTrackerEntry = async (
        kind: 'text' | 'call' | 'conversation',
        index: number
    ) => {
        setTrackerError(null);
        const config =
            kind === 'text'
                ? {
                      field: 'textMessageTracker' as const,
                      setBusy: setIsLoggingTextMessage,
                  }
                : kind === 'call'
                  ? {
                        field: 'phoneCallTracker' as const,
                        setBusy: setIsLoggingPhoneCall,
                    }
                  : {
                        field: 'conversationTracker' as const,
                        setBusy: setIsLoggingConversation,
                    };

        const currentEntries = Array.isArray(formDataRef.current[config.field])
            ? (formDataRef.current[config.field] as ConversationTrackerEntry[])
            : [];
        if (index < 0 || index >= currentEntries.length) return;

        const nextEntries = currentEntries.filter((_, idx) => idx !== index);
        const newData: Buyer = {
            ...formDataRef.current,
            [config.field]: nextEntries,
        };

        setFormData(newData);

        if (isNewEntry && !(formDataRef.current.name || '').trim()) {
            return;
        }

        config.setBusy(true);
        try {
            await Promise.resolve(onSave(newData, false));
            initialBuyerJson.current = JSON.stringify(newData);
            setShowSavedNotification(true);
            setTimeout(() => setShowSavedNotification(false), 1000);
        } catch (err: any) {
            setTrackerError(err?.message || 'Failed to delete tracker log.');
        } finally {
            config.setBusy(false);
        }
    };

    const getLastContactText = () => {
        if (!formData.lastContactDate) return 'Not Set';
        const days = calculateDaysRemaining(formData.lastContactDate);
        if (days === null) return 'Not Set';
        if (days > 0) return `In ${days} Days`; 
        if (days === 0) return 'Today';
        return `${Math.abs(days)} Days Ago`;
    };

    const getFollowUpText = () => {
        if (!formData.nextFollowUpDate) return 'Not Set';
        const days = calculateDaysRemaining(formData.nextFollowUpDate);
        if (days === null) return 'Not Set';
        if (days < 0) return `${Math.abs(days)} Days Overdue`;
        if (days === 0) return 'Due Today';
        return `${days} Days`;
    };

    const getFollowUpColor = () => {
        if (!formData.nextFollowUpDate) return 'text-gray-400';
        const days = calculateDaysRemaining(formData.nextFollowUpDate);
        if (days === null) return 'text-gray-400';
        if (days < 0) return 'text-red-600 dark:text-red-400';
        if (days === 0) return 'text-orange-600 dark:text-orange-400';
        if (days <= 3) return 'text-yellow-600 dark:text-yellow-400';
        return 'text-green-600 dark:text-green-400';
    };

    const daysUntilFollowUp = formData.nextFollowUpDate ? calculateDaysRemaining(formData.nextFollowUpDate) : null;

    const updateBuyBox = (field: keyof BuyBox, value: any) => {
        setFormData(prev => ({
            ...prev,
            buyBox: {
                ...prev.buyBox,
                [field]: value
            }
        }));
    };

    const updateBuyBoxAndSave = (field: keyof BuyBox, value: any) => {
        const newBuyBox = { ...formData.buyBox, [field]: value };
        updateAndSave({ buyBox: newBuyBox });
    };

    const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const buyerName = formData.name || formData.companyName || 'Unknown Buyer';
            setIsUploadingPhoto(true);
            try {
                const response = await serverFunctions.uploadBuyerImage(file, buyerName);
                if (response && response.url) {
                    updateAndSave({ photo: response.url });
                } else if (response && response.error) {
                    alert("Upload failed: " + response.error);
                }
            } catch (err) {
                console.error("Buyer photo upload failed", err);
                alert("Error uploading photo to Drive.");
            } finally {
                setIsUploadingPhoto(false);
            }
        }
    };

    const handleAddNote = () => {
        if (!newNote.trim()) return;
        const userName = currentUser?.name || 'User';
        const timestamp = getLogTimestamp();
        const timestampedNote = `${timestamp} - ${userName}: ${newNote.trim()}`;
        const updatedNotes = [timestampedNote, ...(formData.notes || [])];
        updateAndSave({ notes: updatedNotes });
        setNewNote("");
    };

    const handleCloseClick = () => {
        const currentJson = JSON.stringify(formData);
        if (currentJson !== initialBuyerJson.current) {
            setWarningSelectedOption('yes');
            setShowUnsavedWarning(true);
        } else {
            onClose();
        }
    };

    const handleNavigationClick = (direction: 'prev' | 'next') => {
        const currentJson = JSON.stringify(formData);
        if (currentJson !== initialBuyerJson.current) {
            setPendingNavigation(direction);
            setWarningSelectedOption('yes');
            setShowUnsavedWarning(true);
        } else if (onNavigate) {
            onNavigate(direction);
        }
    };

    const formatProjectDate = (dateStr?: string | null): string => {
        if (!dateStr) return '';
        const trimmed = String(dateStr).trim();
        if (!trimmed) return '';

        const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
        if (isoMatch) {
            const [, y, m, d] = isoMatch;
            return `${m.padStart(2, '0')}/${d.padStart(2, '0')}/${y}`;
        }

        const mdyMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
        if (mdyMatch) {
            let [, m, d, y] = mdyMatch;
            if (y.length === 2) {
                const yrNum = Number(y);
                y = `${yrNum >= 70 ? '19' : '20'}${y}`;
            }
            return `${m.padStart(2, '0')}/${d.padStart(2, '0')}/${y}`;
        }

        const digitsOnly = trimmed.replace(/\D/g, '');
        if (digitsOnly.length === 8 && /^\d{8}$/.test(trimmed)) {
            const firstFour = Number(digitsOnly.slice(0, 4));
            if (firstFour >= 1900 && firstFour <= 2100) {
                return `${digitsOnly.slice(4, 6)}/${digitsOnly.slice(6, 8)}/${digitsOnly.slice(0, 4)}`;
            }
            return `${digitsOnly.slice(0, 2)}/${digitsOnly.slice(2, 4)}/${digitsOnly.slice(4, 8)}`;
        }

        const parsed = new Date(trimmed);
        if (!Number.isNaN(parsed.getTime())) {
            const mm = String(parsed.getMonth() + 1).padStart(2, '0');
            const dd = String(parsed.getDate()).padStart(2, '0');
            const yyyy = parsed.getFullYear();
            return `${mm}/${dd}/${yyyy}`;
        }

        return trimmed;
    };

    const toIsoDateInputValue = (dateStr?: string | null): string => {
        const formatted = formatProjectDate(dateStr);
        const match = formatted.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (match) return `${match[3]}-${match[1]}-${match[2]}`;
        return '';
    };

    const handleAddProject = () => {
        const trimmedAddress = projectAddress.trim();
        if (!trimmedAddress) return;
        const parsedYear = parseInt(projectYearBuild.replace(/\D/g, ''), 10);
        const newProject: BuyerProject = {
            id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            status: projectStatusToggle,
            address: trimmedAddress,
            boughtFor: Number(projectBoughtFor) || 0,
            soldFor: Number(projectSoldFor) || 0,
            ...(parsedYear > 0 ? { yearBuild: parsedYear } : {}),
            soldDate: formatProjectDate(projectSoldDate),
            createdAt: new Date().toISOString(),
        };
        const updatedProjects = [newProject, ...(formDataRef.current.projectTracker || [])];
        updateAndSave({ projectTracker: updatedProjects });
        setProjectAddress('');
        setProjectBoughtFor(0);
        setProjectSoldFor(0);
        setProjectYearBuild('');
        setProjectSoldDate('');
    };

    const handleSaveEditedProject = () => {
        if (!editingProject || !editingProject.address.trim()) return;
        const parsedYear = Number(editingProject.yearBuild);
        const updatedProjects = (formDataRef.current.projectTracker || []).map((p) =>
            p.id === editingProject.id
                ? {
                      ...editingProject,
                      address: editingProject.address.trim(),
                      boughtFor: Number(editingProject.boughtFor) || 0,
                      soldFor: Number(editingProject.soldFor) || 0,
                      yearBuild: parsedYear > 0 ? parsedYear : undefined,
                      soldDate: formatProjectDate(editingProject.soldDate),
                  }
                : p
        );
        updateAndSave({ projectTracker: updatedProjects });
        setEditingProject(null);
    };

    const handleDeleteProject = (projectId: string) => {
        const updatedProjects = (formDataRef.current.projectTracker || []).filter((p) => p.id !== projectId);
        updateAndSave({ projectTracker: updatedProjects });
        setEditingProject(null);
    };

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (editingProject) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setEditingProject(null);
                }
                return;
            }

            if (showUnsavedWarning) {
                 if (['ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) {
                    e.preventDefault();
                    e.stopPropagation();
                 }
                 
                 if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                     setWarningSelectedOption(prev => prev === 'yes' ? 'no' : 'yes');
                 } else if (e.key === 'Enter') {
                     if (warningSelectedOption === 'yes') {
                         triggerSave();
                         if (pendingNavigation && onNavigate) {
                             onNavigate(pendingNavigation);
                         } else {
                             onClose();
                         }
                         setShowUnsavedWarning(false);
                     } else {
                         setShowUnsavedWarning(false);
                         if (pendingNavigation && onNavigate) {
                             onNavigate(pendingNavigation);
                         } else {
                             onClose();
                         }
                     }
                 }
                 return;
            }

            const target = e.target as HTMLElement;
            const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;

            if (e.key === 'Enter' && isInput) {
                if (target.tagName === 'TEXTAREA') return; 
                if (e.defaultPrevented) return;
                e.preventDefault();
                target.blur();
                triggerSave(); 
                return;
            }

            if ((e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey))) {
                e.preventDefault();
                triggerSave();
                return;
            }

            if (e.key === 'Escape') {
                e.preventDefault();
                handleCloseClick();
                return;
            }

            if (isInput) return;

            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                if (hasPrevious) handleNavigationClick('prev');
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                if (hasNext) handleNavigationClick('next');
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [formData, editingProject, showUnsavedWarning, warningSelectedOption, triggerSave, onClose, pendingNavigation, hasNext, hasPrevious, onNavigate]);

    const togglePropertyType = (type: string) => {
        const currentTypes = formData.buyBox.propertyTypes || [];
        const exists = currentTypes.includes(type);
        let newTypes;
        if (exists) {
            newTypes = currentTypes.filter(t => t !== type);
        } else {
            newTypes = [...currentTypes, type];
        }
        updateBuyBoxAndSave('propertyTypes', newTypes);
    };
    
    const toggleStatus = (value: string) => {
        const currentStatuses = formData.status ? formData.status.split(',').map(s => s.trim()).filter(s => s) : [];
        const exists = currentStatuses.includes(value);
        let newStatuses;
        if (exists) {
            newStatuses = currentStatuses.filter(s => s !== value);
        } else {
            newStatuses = [...currentStatuses, value];
        }
        updateAndSave({ status: newStatuses.join(', ') });
    };

    const currentStatuses = formData.status ? formData.status.split(',').map(s => s.trim()).filter(s => s) : [];

    const targetLocations = useMemo(() => {
        return formData.buyBox?.locations
            ? formData.buyBox.locations.split(',').map(s => s.trim()).filter(s => s)
            : [];
    }, [formData.buyBox?.locations]);

    const parseWidget = (text: string) => {
        const parts = text.split(':');
        if (parts.length > 1) {
            return { type: parts[0].trim(), value: parts.slice(1).join(':').trim() };
        }
        return { type: 'Location', value: text };
    };

    const getWidgetColor = (type: string) => {
        switch(type) {
            case 'Zip Code': return 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800';
            case 'City': return 'bg-green-100 text-green-800 border-green-200 dark:bg-green-900/30 dark:text-green-300 dark:border-green-800';
            case 'State': return 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/30 dark:text-purple-300 dark:border-purple-800';
            case 'County': return 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-900/30 dark:text-orange-300 dark:border-orange-800';
            case 'Neighborhood': return 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-900/30 dark:text-teal-300 dark:border-teal-800';
            default: return 'bg-gray-100 text-gray-800 border-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:border-gray-600';
        }
    };

    const handleWidgetTypeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        setWidgetType(e.target.value);
        setWidgetValue("");
        setSuggestions([]);
        setShowSuggestions(false);
    };

    const handleWidgetInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setWidgetValue(val);
        
        if (!val.trim()) {
             setSuggestions([]);
             setShowSuggestions(false);
             return;
        }

        let source: string[] = [];
        if (widgetType === 'City') source = SUB_MARKETS;
        else if (widgetType === 'County') source = COUNTIES;
        else if (widgetType === 'Neighborhood') source = ATLANTA_NEIGHBORHOODS;
        
        if (source.length > 0) {
            const filtered = source.filter(item => item.toLowerCase().includes(val.toLowerCase()));
            setSuggestions(filtered);
            setShowSuggestions(filtered.length > 0);
        } else {
            setSuggestions([]);
            setShowSuggestions(false);
        }
    };

    const selectSuggestion = (val: string) => {
        setWidgetValue(val);
        setShowSuggestions(false);
        inputRef.current?.focus();
    };

    const WIDGET_ORDER: Record<string, number> = {
        'Zip Code': 1,
        'City': 2,
        'State': 3,
        'County': 4,
        'Neighborhood': 5
    };

    const sortLocationsArray = (locs: string[]) => {
        return [...locs].sort((a, b) => {
            const typeA = parseWidget(a).type;
            const typeB = parseWidget(b).type;
            const orderA = WIDGET_ORDER[typeA] || 99;
            const orderB = WIDGET_ORDER[typeB] || 99;
            if (orderA !== orderB) return orderA - orderB;
            const valA = parseWidget(a).value.toLowerCase();
            const valB = parseWidget(b).value.toLowerCase();
            return valA.localeCompare(valB);
        });
    };

    const addWidget = () => {
        if (!widgetValue) return;
        const currentLocs = formData.buyBox?.locations ? formData.buyBox.locations.split(',').map(s => s.trim()).filter(s => s) : [];
        const newEntry = `${widgetType}: ${widgetValue}`;
        
        if (!currentLocs.includes(newEntry)) {
            const newLocsArray = [...currentLocs, newEntry];
            const sortedLocs = sortLocationsArray(newLocsArray);
            updateBuyBoxAndSave('locations', sortedLocs.join(', '));
        }
        setWidgetValue('');
        setShowSuggestions(false);
    };

    const removeWidget = (valToRemove: string) => {
        const currentLocs = formData.buyBox?.locations ? formData.buyBox.locations.split(',').map(s => s.trim()).filter(s => s) : [];
        const newLocs = currentLocs.filter(loc => loc !== valToRemove).join(', ');
        updateBuyBoxAndSave('locations', newLocs);
    };

    const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setFormData({ ...formData, name: val });
        
        if (isNewEntry && allBuyers && onSwitchToBuyer && val.trim().length > 1) {
            const matches = allBuyers.filter(b => 
                (b.name && b.name.toLowerCase().includes(val.toLowerCase())) || 
                (b.companyName && b.companyName.toLowerCase().includes(val.toLowerCase()))
            );
            setNameSuggestions(matches);
            setShowNameSuggestions(matches.length > 0);
        } else {
            setShowNameSuggestions(false);
        }
    };

    const handleLastContactChange = (newDate: string) => {
        if (!newDate) {
            updateAndSave({ lastContactDate: newDate });
            return;
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        const [y, m, d] = newDate.split('-').map(Number);
        const selectedDate = new Date(y, m - 1, d);
        selectedDate.setHours(0, 0, 0, 0);

        const diffTime = today.getTime() - selectedDate.getTime();
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

        let contactMessage = "";
        if (diffDays === 0) {
            contactMessage = "I contacted this buyer today.";
        } else if (diffDays > 0) {
            contactMessage = `I contacted this buyer ${diffDays} day${diffDays === 1 ? '' : 's'} ago.`;
        } else {
            contactMessage = `Planned contact for ${newDate}.`;
        }

        const userName = currentUser?.name || 'User';
        const timestamp = getLogTimestamp();
        const autoNote = `${timestamp} - ${userName}: ${contactMessage}`;

        const currentNotes = formData.notes || [];
        if (currentNotes.length > 0 && currentNotes[0] === autoNote) {
             updateAndSave({ lastContactDate: newDate });
             return;
        }

        const updatedNotes = [autoNote, ...currentNotes];
        
        updateAndSave({ 
            lastContactDate: newDate,
            notes: updatedNotes 
        });
    };

    const [isConfirmingDeactivate, setIsConfirmingDeactivate] = useState(false);
    const [isConfirmingReactivate, setIsConfirmingReactivate] = useState(false);
    const [isDeactivating, setIsDeactivating] = useState(false);

    const isDeactivated = useMemo(() => {
        return (formData.status || '').split(',').map(s => s.trim()).includes('Deactivated');
    }, [formData.status]);

    const handleExecuteDeactivate = async () => {
        setIsDeactivating(true);
        try {
            const autoNote = `${getLogTimestamp()} - ${currentUser?.name || 'User'}: Buyer deactivated`;
            const currentNotes = formData.notes || [];
            const updatedNotes = [autoNote, ...currentNotes];

            const newData: Buyer = { 
                ...formData, 
                status: 'Deactivated', 
                subscriptionStatus: 'Unsubscribed' as any,
                notes: updatedNotes
            };
            setFormData(newData);
            formDataRef.current = newData;
            initialBuyerJson.current = JSON.stringify(newData);
            await onSave(newData, true);
        } catch (e) {
            console.error("Failed to deactivate buyer", e);
            setIsDeactivating(false);
            setIsConfirmingDeactivate(false);
        }
    };

    const handleExecuteReactivate = async () => {
        setIsDeactivating(true);
        try {
            const autoNote = `${getLogTimestamp()} - ${currentUser?.name || 'User'}: Buyer reactivated`;
            const currentNotes = formData.notes || [];
            const updatedNotes = [autoNote, ...currentNotes];

            const remainingStatuses = (formData.status || '')
                .split(',')
                .map(s => s.trim())
                .filter(s => s && s !== 'Deactivated');
            const newStatus = remainingStatuses.length > 0 ? remainingStatuses.join(', ') : 'New Lead';

            const newData: Buyer = { 
                ...formData, 
                status: newStatus, 
                subscriptionStatus: 'Subscribed' as any,
                notes: updatedNotes
            };
            setFormData(newData);
            formDataRef.current = newData;
            initialBuyerJson.current = JSON.stringify(newData);
            await onSave(newData, true);
        } catch (e) {
            console.error("Failed to reactivate buyer", e);
            setIsDeactivating(false);
            setIsConfirmingReactivate(false);
        }
    };

    const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);

    const handleExecuteDelete = async () => {
        setIsDeleting(true);
        try {
            if (onDelete) {
                await Promise.resolve(onDelete(formData.id));
            }
            onClose();
        } catch (e) {
            console.error("Failed to delete buyer", e);
            setIsDeleting(false);
            setIsConfirmingDelete(false);
        }
    };

    return (
        <div className={`fixed inset-0 bg-black/80 flex items-center justify-center p-4 ${zIndex}`} onClick={handleCloseClick}>
            
            <NavigationArrows 
                onPrev={() => handleNavigationClick('prev')}
                onNext={() => handleNavigationClick('next')}
                hasPrev={hasPrevious}
                hasNext={hasNext}
                titlePrev="Previous Buyer"
                titleNext="Next Buyer"
            />

            <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-6xl border border-gray-200 dark:border-gray-700 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] relative" onClick={e => e.stopPropagation()}>
                
                <SavedNotification show={showSavedNotification} error={showErrorNotification} errorMessage={errorMessage} />

                <button onClick={handleCloseClick} className="absolute top-4 right-4 bg-black/40 hover:bg-black/60 text-white p-2 rounded-full transition-colors z-50"><X size={20}/></button>

                {deals && deals.length > 0 && (
                    <button 
                        type="button" 
                        onClick={() => setShowDealMatcher(true)}
                        className="absolute top-4 right-16 bg-blue-600 hover:bg-blue-500 text-white font-bold transition-all flex items-center justify-center border border-white/20 active:scale-95 z-50
                                   py-1.5 px-4 rounded-lg gap-2 text-xs shadow-md"
                    >
                        <LayoutGrid size={16} /> 
                        <span>Deal Matcher</span>
                    </button>
                )}

                <div className="flex-1 overflow-y-auto">
                    {/* Header */}
                    <div className="h-32 bg-gray-100 dark:bg-gray-800 relative shrink-0 z-20">
                        <div className="absolute inset-0 overflow-hidden">
                            {formData.photo ? (
                                <img src={processPhotoUrl(formData.photo)} className="w-full h-full object-cover opacity-50 blur-sm scale-110" alt="Background" />
                            ) : (
                                <div className="w-full h-full bg-gradient-to-r from-blue-900 to-gray-900 opacity-50"></div>
                            )}
                        </div>

                        <div className="absolute -bottom-12 left-8 flex items-end gap-4 z-30">
                            <div className="w-24 h-24 rounded-xl bg-white dark:bg-gray-800 border-4 border-white dark:border-gray-900 shadow-lg overflow-hidden relative group shrink-0">
                                {formData.photo ? (
                                    <img src={processPhotoUrl(formData.photo)} className="w-full h-full object-cover" alt="Logo" />
                                ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-gray-200 dark:bg-gray-700 text-gray-400">
                                        <Building size={32} />
                                    </div>
                                )}

                                {isUploadingPhoto && (
                                    <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center z-20">
                                        <div className="relative">
                                            <div className="w-12 h-12 rounded-full border-4 border-white/20 border-t-blue-500 animate-spin"></div>
                                            <Loader2 className="absolute inset-0 m-auto text-blue-500 animate-pulse" size={24} />
                                        </div>
                                        <span className="text-[10px] font-black text-white uppercase tracking-widest mt-2">Uploading</span>
                                    </div>
                                )}

                                <label className={`absolute inset-0 bg-black/50 flex items-center justify-center transition-opacity cursor-pointer ${isUploadingPhoto ? 'opacity-0 pointer-events-none' : 'opacity-0 group-hover:opacity-100'}`}>
                                    <Upload size={20} className="text-white"/>
                                    <input type="file" className="hidden" accept="image/*" onChange={handlePhotoChange} disabled={isUploadingPhoto} />
                                </label>
                            </div>
                            <div className="mb-12 text-white drop-shadow-md pb-2">
                                <h2 className="text-2xl font-bold">{formData.name || 'New Buyer'}</h2>
                                {formData.companyName && <div className="text-lg font-medium opacity-90">{formData.companyName}</div>}
                                <div className="flex flex-wrap gap-2 mt-1">
                                    {currentStatuses.length > 0 ? currentStatuses.map(s => {
                                         let colorClass = 'bg-gray-500/80 border-gray-400';
                                         if (s === 'New Lead') colorClass = 'bg-yellow-500 border-yellow-400';
                                         else if (s === 'Vetted Buyer') colorClass = 'bg-blue-600 border-blue-500';
                                         else if (s === 'Repeat Buyer') colorClass = 'bg-green-600 border-green-500';
                                         else if (s === 'VIP Buyer') colorClass = 'bg-purple-600 border-purple-500';
                                         else if (s === 'Deactivated') colorClass = 'bg-red-600 border-red-500';
                                         
                                         return (
                                            <span key={s} className={`px-2 py-0.5 rounded text-[10px] font-bold shadow-sm border ${colorClass} text-white`}>
                                                {s}
                                            </span>
                                         );
                                    }) : (
                                         <p className="text-white/80 text-sm font-medium">No Status</p>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="p-8 pt-16">
                        <form onSubmit={(e) => { e.preventDefault(); triggerSave(); }} className="space-y-8">
                        
                        {/* Sections remain unchanged for brevity, focusing on footer structure */}
                        <section className="grid md:grid-cols-2 gap-8">
                            <div className="space-y-4">
                                <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200 dark:border-gray-700 pb-2 flex items-center gap-2">
                                    <Building size={14}/> Buyer Details
                                </h3>
                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Contact Person</label>
                                    <div className="relative">
                                        <input 
                                            required 
                                            className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.name} 
                                            onChange={handleNameChange} 
                                            onBlur={(e) => {
                                                setTimeout(() => setShowNameSuggestions(false), 200);
                                                handleAutoSave();
                                            }} 
                                            placeholder="Full Name" 
                                        />
                                        {showNameSuggestions && nameSuggestions.length > 0 && (
                                            <div className="absolute top-full left-0 right-0 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-b-lg mt-1 z-50 shadow-xl max-h-48 overflow-y-auto animate-in fade-in slide-in-from-top-2">
                                                <div className="p-2 bg-yellow-50 dark:bg-yellow-900/20 text-[10px] font-bold text-yellow-600 dark:text-yellow-400 uppercase border-b border-yellow-100 dark:border-yellow-900/30">Existing Buyers Found</div>
                                                {nameSuggestions.map(match => (
                                                    <div 
                                                        key={match.id} 
                                                        className="p-3 hover:bg-blue-50 dark:hover:bg-gray-700 cursor-pointer border-b border-gray-100 dark:border-gray-800 last:border-0"
                                                        onMouseDown={() => {
                                                            if (onSwitchToBuyer) onSwitchToBuyer(match);
                                                        }}
                                                    >
                                                        <div className="font-bold text-sm text-gray-900 dark:text-white">{match.name}</div>
                                                        <div className="text-xs text-gray-500 dark:text-gray-400">{match.companyName}</div>
                                                        <div className="text-[10px] text-blue-500 mt-1 flex items-center gap-1"><ArrowRightLeft size={10} /> Switch to this buyer</div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Company Name</label>
                                    <input className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                        value={formData.companyName || ''} onChange={e => handleChange('companyName', e.target.value)} onBlur={handleAutoSave} placeholder="Company LLC" />
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Phone Numbers</label>
                                        <div className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-sm focus:within:border-blue-500 transition-colors min-h-[120px] flex flex-col gap-2 relative">
                                            <div className="flex flex-wrap gap-2 content-start flex-1">
                                                {formData.phone ? formData.phone.split(',').map(p => p.trim()).filter(p => p).map((p, idx) => (
                                                    <span key={idx} className="bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-1 rounded text-xs font-bold border border-blue-200 dark:border-blue-800 flex items-center gap-1 h-fit">
                                                        {p}
                                                        <button type="button" onClick={() => {
                                                            const current = formData.phone.split(',').map(s=>s.trim()).filter(s=>s);
                                                            const newP = current.filter((_, i) => i !== idx).join(', ');
                                                            updateAndSave({ phone: newP });
                                                        }} className="hover:text-red-500 ml-1 flex items-center justify-center"><X size={12}/></button>
                                                    </span>
                                                )) : <span className="text-gray-400 italic text-xs p-1">No phone numbers added.</span>}
                                            </div>
                                            <div className="flex gap-2 pt-2 border-t border-gray-200 dark:border-gray-700/50">
                                                <input 
                                                    className="flex-1 bg-transparent outline-none text-gray-900 dark:text-white placeholder-gray-400 text-xs"
                                                    placeholder="Enter phone..."
                                                    value={tempPhone}
                                                    onChange={e => setTempPhone(formatPhoneNumber(e.target.value))}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') {
                                                            e.preventDefault();
                                                            if (tempPhone) {
                                                                const current = formData.phone ? formData.phone.split(',').map(s=>s.trim()).filter(s=>s) : [];
                                                                if (!current.includes(tempPhone)) {
                                                                    updateAndSave({ phone: [...current, tempPhone].join(', ') });
                                                                }
                                                                setTempPhone('');
                                                            }
                                                        }
                                                    }}
                                                />
                                                <button 
                                                    type="button" 
                                                    onClick={() => {
                                                        if (tempPhone) {
                                                            const current = formData.phone ? formData.phone.split(',').map(s=>s.trim()).filter(s=>s) : [];
                                                            if (!current.includes(tempPhone)) {
                                                                updateAndSave({ phone: [...current, tempPhone].join(', ') });
                                                            }
                                                            setTempPhone('');
                                                        }
                                                    }}
                                                    disabled={!tempPhone}
                                                    className="text-blue-600 hover:text-blue-500 disabled:text-gray-400 text-xs font-bold"
                                                >
                                                    Add
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex flex-col gap-4">
                                        <div>
                                            <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Email</label>
                                            <input className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                                value={formData.email || ''} onChange={e => handleChange('email', e.target.value)} onBlur={handleAutoSave} placeholder="email@example.com" />
                                {errorMessage?.includes('already exists') && (
                                    <label className="flex items-center gap-2 mt-2 text-xs text-red-500 font-bold bg-red-50 dark:bg-red-900/10 p-2 rounded border border-red-200 dark:border-red-900/50">
                                        <input 
                                            type="checkbox" 
                                            checked={(formData as any).overrideDuplicate || false}
                                            onChange={e => {
                                                handleChange('overrideDuplicate', e.target.checked);
                                                if (e.target.checked) setTimeout(() => triggerSave(), 50);
                                            }}
                                            className="rounded"
                                        />
                                        Save despite duplicate email
                                    </label>
                                )}
                                        </div>
                                        <div>
                                            <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Subscription Status</label>
                                            <select
                                                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-sm focus:border-blue-500 outline-none"
                                                value={formData.subscriptionStatus || 'Subscribed'}
                                                onChange={e => updateAndSave({ subscriptionStatus: e.target.value as any })}
                                            >
                                                <option value="Subscribed">Subscribed</option>
                                                <option value="Unsubscribed">Unsubscribed</option>
                                            </select>
                                        </div>
                                    </div>
                                </div>
                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold flex items-center justify-between">
                                        <span className="flex items-center gap-1.5"><Globe size={13} className="text-gray-400" /> Website</span>
                                        {formData.website && (
                                            <a 
                                                href={formData.website.startsWith('http://') || formData.website.startsWith('https://') ? formData.website : `https://${formData.website}`} 
                                                target="_blank" 
                                                rel="noreferrer"
                                                className="text-[10px] text-blue-500 hover:text-blue-600 flex items-center gap-0.5 normal-case font-normal"
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                Visit <ExternalLink size={10} />
                                            </a>
                                        )}
                                    </label>
                                    <input 
                                        type="text"
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                        value={formData.website || ''} 
                                        onChange={e => handleChange('website', e.target.value)} 
                                        onBlur={handleAutoSave} 
                                        placeholder="https://example.com" 
                                    />
                                </div>
                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold flex items-center gap-1.5">
                                        <Share2 size={13} className="text-gray-400" /> Social Media
                                    </label>
                                    <textarea 
                                        rows={2}
                                        className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none resize-none" 
                                        value={formData.socialMedia || ''} 
                                        onChange={e => handleSocialMediaChange(e.target.value)} 
                                        onBlur={handleAutoSave} 
                                        placeholder="Social media links, handles..." 
                                    />
                                </div>
                            </div>

                            <div className="space-y-4">
                                <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200 dark:border-gray-700 pb-2 flex items-center gap-2">
                                    <CheckCircle size={14}/> Status & Stats
                                </h3>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Buyer Status</label>
                                        <div className="grid grid-cols-2 gap-2">
                                            {['New Lead', 'Vetted Buyer', 'Repeat Buyer', 'VIP Buyer'].map(status => (
                                                <button
                                                    key={status}
                                                    type="button"
                                                    onClick={() => toggleStatus(status)}
                                                    className={`px-2 py-1.5 rounded-md text-xs font-bold border transition-all shadow-sm active:scale-95 flex items-center justify-center gap-1 ${
                                                        currentStatuses.includes(status)
                                                            ? status === 'New Lead' ? 'bg-yellow-500 text-white border-yellow-500 hover:bg-yellow-600'
                                                            : status === 'Vetted Buyer' ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700'
                                                            : status === 'Repeat Buyer' ? 'bg-green-600 text-white border-green-600 hover:bg-green-700'
                                                            : 'bg-purple-600 text-white border-purple-600 hover:bg-purple-700'
                                                            : 'bg-white dark:bg-gray-800 text-gray-500 border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                                                    }`}
                                                >
                                                    {status}
                                                    {currentStatuses.includes(status) && <span className="opacity-80">✓</span>}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Properties Bought</label>
                                        <input type="number" className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.propertiesBought} onChange={e => handleChange('propertiesBought', Number(e.target.value))} onBlur={handleAutoSave} />
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Last Contact</label>
                                        <input type="date" className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.lastContactDate || ''} onChange={e => handleLastContactChange(e.target.value)} onBlur={handleAutoSave} />
                                        <div className="mt-2 p-3 rounded border border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800/50 flex flex-col items-center justify-center text-center">
                                            <span className="text-[10px] text-gray-500 dark:text-gray-400 uppercase tracking-wider font-semibold">Time Since Contact</span>
                                            <span className="text-sm font-bold text-gray-700 dark:text-300">
                                            {getLastContactText()}
                                            </span>
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Next Follow-Up</label>
                                        <input type="date" className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.nextFollowUpDate || ''} onChange={e => handleChange('nextFollowUpDate', e.target.value)} onBlur={handleAutoSave} />
                                        <div className={`mt-2 p-3 rounded border flex flex-col items-center justify-center text-center ${
                                            daysUntilFollowUp !== null && daysUntilFollowUp < 0 
                                            ? 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800' 
                                            : 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800'
                                        }`}>
                                            <span className="text-[10px] text-gray-500 dark:text-gray-400 uppercase tracking-wider font-semibold">Until Follow-Up</span>
                                            <span className={`text-sm font-bold ${getFollowUpColor()}`}>
                                            {getFollowUpText()}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                                <div className="space-y-3 pt-1">
                                    {trackerError && (
                                        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded px-2.5 py-1.5">
                                            {trackerError}
                                        </div>
                                    )}
                                    {(
                                        [
                                            {
                                                key: 'text',
                                                title: 'Text Message Tracker',
                                                buttonLabel: 'Log Text Message',
                                                emptyLabel: 'No text messages logged yet.',
                                                entries: formData.textMessageTracker || [],
                                                isBusy: isLoggingTextMessage,
                                                Icon: MessageSquare,
                                            },
                                            {
                                                key: 'call',
                                                title: 'Phone Call Tracker',
                                                buttonLabel: 'Log Phone Call',
                                                emptyLabel: 'No phone calls logged yet.',
                                                entries: formData.phoneCallTracker || [],
                                                isBusy: isLoggingPhoneCall,
                                                Icon: Phone,
                                            },
                                            {
                                                key: 'conversation',
                                                title: 'Conversation Tracker',
                                                buttonLabel: 'Log Conversation',
                                                emptyLabel: 'No conversations logged yet.',
                                                entries: formData.conversationTracker || [],
                                                isBusy: isLoggingConversation,
                                                Icon: MessageSquare,
                                            },
                                        ] as const
                                    ).map((tracker) => {
                                        const TrackerIcon = tracker.Icon;
                                        return (
                                            <div
                                                key={tracker.key}
                                                className="rounded-lg border border-gray-200 dark:border-gray-700/80 bg-white dark:bg-gray-800/80 overflow-hidden flex flex-col min-w-0"
                                            >
                                                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-gray-100/80 dark:bg-gray-900/60 border-b border-gray-200 dark:border-gray-700/70">
                                                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300 truncate">
                                                        {tracker.title}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        disabled={isLoggingTextMessage || isLoggingPhoneCall || isLoggingConversation}
                                                        onClick={() => handleLogBuyerTracker(tracker.key)}
                                                        className="px-2 py-0.5 text-[10.5px] font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1 disabled:opacity-60 transition-colors shrink-0"
                                                    >
                                                        {tracker.isBusy ? (
                                                            <Loader2 size={11} className="animate-spin shrink-0" />
                                                        ) : (
                                                            <TrackerIcon size={11} className="shrink-0" />
                                                        )}
                                                        <span>{tracker.buttonLabel}</span>
                                                    </button>
                                                </div>
                                                <div className="h-[96px] overflow-y-auto px-2.5 py-1.5 divide-y divide-gray-100 dark:divide-gray-700/50">
                                                    {tracker.entries.length === 0 ? (
                                                        <div className="h-full flex items-center justify-center text-[11px] text-gray-400 dark:text-gray-500 text-center">
                                                            {tracker.emptyLabel}
                                                        </div>
                                                    ) : (
                                                        tracker.entries.map((entry, idx) => {
                                                            const metaParts = [
                                                                entry.loggedBy ? `User: ${entry.loggedBy}` : null,
                                                                entry.buyerName ? `Buyer: ${entry.buyerName}` : null,
                                                                entry.buyerPhoneNumber || entry.phoneNumber || null,
                                                            ].filter(Boolean);
                                                            return (
                                                                <div
                                                                    key={entry.id || `${entry.loggedAt}-${idx}`}
                                                                    className="py-1.5 first:pt-0 last:pb-0 space-y-0.5"
                                                                >
                                                                    <div className="flex items-start justify-between gap-2 text-[10.5px] leading-tight">
                                                                        <span className="text-gray-800 dark:text-gray-100 font-medium">
                                                                            {entry.message}
                                                                        </span>
                                                                        <div className="flex items-center gap-1 shrink-0">
                                                                            <span className="text-[10px] text-gray-500 dark:text-gray-400 whitespace-nowrap tabular-nums">
                                                                                {entry.loggedAtEst || formatBuyerTrackerEstTimestamp(entry.loggedAt)}
                                                                            </span>
                                                                            <button
                                                                                type="button"
                                                                                disabled={isLoggingTextMessage || isLoggingPhoneCall || isLoggingConversation}
                                                                                onClick={() => handleDeleteBuyerTrackerEntry(tracker.key, idx)}
                                                                                title={`Delete ${tracker.title.toLowerCase()} entry`}
                                                                                aria-label={`Delete ${tracker.title.toLowerCase()} entry`}
                                                                                className="p-0.5 rounded text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors disabled:opacity-40"
                                                                            >
                                                                                <Trash2 size={11} />
                                                                            </button>
                                                                        </div>
                                                                    </div>
                                                                    {metaParts.length > 0 && (
                                                                        <div className="text-[10px] text-gray-500 dark:text-gray-400 leading-snug break-words">
                                                                            {metaParts.join(' • ')}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            );
                                                        })
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </section>

                        <section className="bg-blue-50 dark:bg-gray-800/50 rounded-xl p-6 border border-blue-100 dark:border-gray-700/50">
                            <h3 className="text-sm font-bold text-blue-700 dark:text-blue-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                                <MapPin size={16}/> Buy Box Criteria
                            </h3>
                            <div className="grid md:grid-cols-2 gap-8">
                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Target Locations / Criteria</label>
                                    <div className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 text-sm focus-within:border-blue-500 transition-colors min-h-[525px] flex flex-col gap-3 relative">
                                        <div className="flex flex-wrap gap-2 flex-1 content-start overflow-y-auto max-h-[460px] scrollbar-thin scrollbar-thumb-gray-300 dark:scrollbar-thumb-gray-600">
                                            {formData.buyBox?.locations ? (
                                                sortLocationsArray(formData.buyBox.locations.split(',').map(s => s.trim()).filter(s => s)).map((loc, idx) => {
                                                    const { type, value } = parseWidget(loc);
                                                    return (
                                                        <span key={idx} className={`px-2 py-1 rounded text-xs font-bold border flex items-center gap-1 shrink-0 ${getWidgetColor(type)}`}>
                                                            {value}
                                                            <button type="button" onClick={() => removeWidget(loc)} className="hover:text-red-500 ml-1"><X size={12}/></button>
                                                        </span>
                                                    );
                                                })
                                            ) : (
                                                <span className="text-gray-400 italic text-xs p-1">No locations added...</span>
                                            )}
                                        </div>
                                        <div className="flex gap-2 pt-2 border-t border-gray-100 dark:border-gray-800 relative z-20">
                                            <select 
                                                className="bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded px-2 py-1.5 text-xs text-gray-900 dark:text-white outline-none focus:border-blue-500 w-1/3"
                                                value={widgetType}
                                                onChange={handleWidgetTypeChange}
                                            >
                                                <option value="Zip Code">Zip Code</option>
                                                <option value="City">City</option>
                                                <option value="State">State</option>
                                                <option value="County">Counties</option>
                                                <option value="Neighborhood">Neighborhoods</option>
                                            </select>
                                            <div className="flex-1 relative">
                                                <input 
                                                    ref={inputRef}
                                                    className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded px-2 py-1.5 text-xs text-gray-900 dark:text-white outline-none focus:border-blue-500"
                                                    placeholder={`Enter ${widgetType}...`}
                                                    value={widgetValue}
                                                    onChange={handleWidgetInputChange}
                                                    onFocus={() => { if(widgetValue) handleWidgetInputChange({target: {value: widgetValue}} as any)}}
                                                    onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') {
                                                            e.preventDefault();
                                                            addWidget();
                                                        }
                                                    }}
                                                />
                                                {showSuggestions && (
                                                    <div className="absolute top-full left-0 right-0 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl max-h-48 overflow-y-auto z-50 mb-1">
                                                        {suggestions.map((s, idx) => (
                                                            <div 
                                                                key={idx} 
                                                                onMouseDown={(e) => { e.preventDefault(); selectSuggestion(s); }} 
                                                                className="px-3 py-2 text-xs hover:bg-blue-50 dark:hover:bg-blue-900/50 cursor-pointer text-gray-700 dark:text-gray-300 border-b border-gray-100 dark:border-gray-700/50 last:border-0"
                                                            >
                                                                {s}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                            <button 
                                                type="button" 
                                                onClick={addWidget}
                                                disabled={!widgetValue}
                                                className="bg-blue-600 hover:bg-blue-50 disabled:bg-gray-300 dark:disabled:bg-gray-700 text-white px-3 py-1.5 rounded text-xs font-bold transition-colors"
                                            >
                                                Add
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-4 content-start">
                                    <div className="col-span-full mb-2">
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Investment Strategy</label>
                                        <div className="flex gap-2">
                                            {['Renovation', 'New Build', 'Rental', 'Multi-Family'].map(type => (
                                                <button
                                                    key={type}
                                                    type="button"
                                                    onClick={() => togglePropertyType(type)}
                                                    className={`flex-1 py-3 rounded-lg text-xs md:text-sm font-bold border transition-all shadow-sm active:scale-95 flex items-center justify-center ${
                                                        (formData.buyBox.propertyTypes || []).includes(type)
                                                            ? type === 'Renovation' ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700'
                                                            : type === 'New Build' ? 'bg-green-600 text-white border-green-600 hover:bg-green-700'
                                                            : type === 'Rental' ? 'bg-purple-600 text-white border-purple-600 hover:bg-purple-700'
                                                            : 'bg-amber-600 text-white border-amber-600 hover:bg-amber-700'
                                                            : 'bg-white dark:bg-gray-800 text-gray-500 border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                                                    }`}
                                                >
                                                    {type}
                                                    {(formData.buyBox.propertyTypes || []).includes(type) && <span className="ml-1.5 opacity-80">✓</span>}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Min Price</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-3 text-gray-400 text-xs">$</span>
                                            <input className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                                value={formData.buyBox?.minPrice ? formatCurrency(formData.buyBox.minPrice).replace('$','') : ''} 
                                                onChange={e => updateBuyBox('minPrice', parseNumberFromCurrency(e.target.value))} onBlur={handleAutoSave} placeholder="0" />
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Max Price</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-3 text-gray-400 text-xs">$</span>
                                            <input className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                                value={formData.buyBox?.maxPrice ? formatCurrency(formData.buyBox.maxPrice).replace('$','') : ''} 
                                                onChange={e => updateBuyBox('maxPrice', parseNumberFromCurrency(e.target.value))} onBlur={handleAutoSave} placeholder="No Limit" />
                                        </div>
                                    </div>
                                    
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Earliest Year Built</label>
                                        <input type="number" className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.buyBox?.earliestYearBuilt || ''} onChange={e => updateBuyBox('earliestYearBuilt', Number(e.target.value))} onBlur={handleAutoSave} placeholder="1900" />
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Latest Year Built</label>
                                        <input type="number" className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.buyBox?.latestYearBuilt || ''} onChange={e => updateBuyBox('latestYearBuilt', Number(e.target.value))} onBlur={handleAutoSave} placeholder="2025" />
                                    </div>

                                    <div className="col-span-full">
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Max Renovation Budget</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-3 text-gray-400 text-xs">$</span>
                                            <input className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                                value={formData.buyBox?.maxRenoBudget ? formatCurrency(formData.buyBox.maxRenoBudget).replace('$','') : ''} 
                                                onChange={e => updateBuyBox('maxRenoBudget', parseNumberFromCurrency(e.target.value))} onBlur={handleAutoSave} placeholder="No Limit" />
                                        </div>
                                    </div>
                                    
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Minimum ARV</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-3 text-gray-400 text-xs">$</span>
                                            <input className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                                value={formData.buyBox?.minArv ? formatCurrency(formData.buyBox.minArv).replace('$','') : ''} 
                                                onChange={e => updateBuyBox('minArv', parseNumberFromCurrency(e.target.value))} onBlur={handleAutoSave} placeholder="0" />
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Maximum ARV</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-3 text-gray-400 text-xs">$</span>
                                            <input className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                                value={formData.buyBox?.maxArv ? formatCurrency(formData.buyBox.maxArv).replace('$','') : ''} 
                                                onChange={e => updateBuyBox('maxArv', parseNumberFromCurrency(e.target.value))} onBlur={handleAutoSave} placeholder="No Limit" />
                                        </div>
                                    </div>

                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Min Beds</label>
                                        <input type="number" className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.buyBox?.minBedrooms || ''} onChange={e => updateBuyBox('minBedrooms', Number(e.target.value))} onBlur={handleAutoSave} />
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Min Baths</label>
                                        <input type="number" className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.buyBox?.minBathrooms || ''} onChange={e => updateBuyBox('minBathrooms', Number(e.target.value))} onBlur={handleAutoSave} />
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Min Sqft</label>
                                        <input type="number" className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.buyBox?.minSqft || ''} onChange={e => updateBuyBox('minSqft', Number(e.target.value))} onBlur={handleAutoSave} placeholder="e.g. 1000" />
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">Max Sqft</label>
                                        <input type="number" className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded p-3 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                            value={formData.buyBox?.maxSqft || ''} onChange={e => updateBuyBox('maxSqft', Number(e.target.value))} onBlur={handleAutoSave} placeholder="e.g. 3000" />
                                    </div>
                                </div>
                            </div>
                            
                            {/* Map Section */}
                            <div className="mt-6">
                                <label className="text-xs text-gray-500 block mb-2 uppercase font-bold flex items-center gap-2">
                                    <MapPin size={12} /> Target Area Map
                                </label>
                                <div 
                                    className="h-[500px] w-full rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700 shadow-inner relative bg-gray-100 dark:bg-gray-900"
                                    style={{ isolation: 'isolate', transform: 'translateZ(0)' }}
                                >
                                    <BuyerTargetMap locations={targetLocations} />
                                </div>
                            </div>
                        </section>

                        {/* Project Tracker Section */}
                        <section className="bg-gray-50 dark:bg-gray-800/40 rounded-xl p-5 sm:p-6 border border-gray-200 dark:border-gray-700/60 space-y-5">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 dark:border-gray-700 pb-3">
                                <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
                                    <div className="flex items-center gap-2 shrink-0">
                                        <Building2 size={15} className="text-blue-600 dark:text-blue-400" />
                                        <h3 className="text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider">
                                            Project Tracker
                                        </h3>
                                        {(formData.projectTracker?.length || 0) > 0 && (
                                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                                                {formData.projectTracker?.length}
                                            </span>
                                        )}
                                    </div>
                                    <div className="relative flex-1 max-w-xs min-w-[180px]">
                                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                                        <input
                                            type="text"
                                            value={projectSearchQuery}
                                            onChange={(e) => setProjectSearchQuery(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') e.preventDefault();
                                            }}
                                            placeholder="Search projects..."
                                            aria-label="Search Project Tracker"
                                            className="w-full bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg py-1.5 pl-8 pr-7 text-xs text-gray-900 dark:text-white placeholder-gray-400 focus:border-blue-500 outline-none shadow-sm transition-colors"
                                        />
                                        {projectSearchQuery && (
                                            <button
                                                type="button"
                                                onClick={() => setProjectSearchQuery('')}
                                                title="Clear project search"
                                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                                            >
                                                <X size={12} />
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div className="inline-flex items-center p-1 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shadow-sm">
                                    {(['Pre-Construction', 'Active Listing', 'Sold Property'] as const).map((statusOption) => {
                                        const isActive = projectStatusToggle === statusOption;
                                        return (
                                            <button
                                                key={statusOption}
                                                type="button"
                                                onClick={() => setProjectStatusToggle(statusOption)}
                                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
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

                            {/* Project Entry Form */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(190px,2fr)_minmax(115px,1fr)_minmax(115px,1fr)_minmax(96px,0.85fr)_minmax(140px,1.1fr)_auto] gap-3 items-end">
                                <div className="sm:col-span-2 lg:col-span-1">
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold whitespace-nowrap">
                                        Address
                                    </label>
                                    <input
                                        type="text"
                                        className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                        placeholder="e.g. 372 Karen Dr, Alpharetta, GA 30009"
                                        value={projectAddress}
                                        onChange={(e) => setProjectAddress(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleAddProject();
                                            }
                                        }}
                                    />
                                </div>

                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold whitespace-nowrap">
                                        Bought For
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-2.5 text-gray-400 text-sm">$</span>
                                        <input
                                            type="text"
                                            className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                            placeholder="0"
                                            value={projectBoughtFor ? formatCurrency(projectBoughtFor).replace('$', '') : ''}
                                            onChange={(e) => setProjectBoughtFor(parseNumberFromCurrency(e.target.value))}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    handleAddProject();
                                                }
                                            }}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold whitespace-nowrap">
                                        {projectStatusToggle === 'Active Listing' ? 'For Sale For' : 'Sold For'}
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-2.5 text-gray-400 text-sm">$</span>
                                        <input
                                            type="text"
                                            className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                            placeholder="0"
                                            value={projectSoldFor ? formatCurrency(projectSoldFor).replace('$', '') : ''}
                                            onChange={(e) => setProjectSoldFor(parseNumberFromCurrency(e.target.value))}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    handleAddProject();
                                                }
                                            }}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold whitespace-nowrap">
                                        Year Build
                                    </label>
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        maxLength={4}
                                        className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                        placeholder="2025"
                                        value={projectYearBuild}
                                        onChange={(e) => setProjectYearBuild(e.target.value.replace(/\D/g, '').slice(0, 4))}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleAddProject();
                                            }
                                        }}
                                    />
                                </div>

                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold whitespace-nowrap">
                                        Sold Date
                                    </label>
                                    <div className="relative">
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 pr-9 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none tabular-nums"
                                            placeholder="mm/dd/yyyy"
                                            value={projectSoldDate}
                                            onChange={(e) => setProjectSoldDate(e.target.value)}
                                            onPaste={(e) => {
                                                const pasted = e.clipboardData?.getData('text');
                                                if (pasted) {
                                                    e.preventDefault();
                                                    setProjectSoldDate(formatProjectDate(pasted));
                                                }
                                            }}
                                            onBlur={() => {
                                                if (projectSoldDate.trim()) {
                                                    setProjectSoldDate(formatProjectDate(projectSoldDate));
                                                }
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    handleAddProject();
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
                                                value={toIsoDateInputValue(projectSoldDate)}
                                                onChange={(e) => setProjectSoldDate(formatProjectDate(e.target.value))}
                                                className="absolute inset-0 opacity-0 cursor-pointer"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="sm:col-span-2 lg:col-span-1">
                                    <button
                                        type="button"
                                        onClick={handleAddProject}
                                        disabled={!projectAddress.trim()}
                                        className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-gray-300 dark:disabled:bg-gray-700 disabled:cursor-not-allowed text-white px-4 py-2.5 rounded-lg text-sm font-bold transition-colors flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap"
                                    >
                                        <Plus size={16} /> Add Property
                                    </button>
                                </div>
                            </div>

                            {/* Property Cards Vertical List */}
                            {(formData.projectTracker?.length || 0) > 0 ? (
                                <div className="space-y-2.5">
                                    <div className="flex items-center justify-between">
                                        <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                                            Properties ({projectSearchQuery.trim() ? `${filteredProjects.length} of ${formData.projectTracker?.length}` : formData.projectTracker?.length}) · Click a card to edit
                                        </span>
                                    </div>

                                    {filteredProjects.length > 0 ? (
                                    <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1 custom-scrollbar">
                                        {filteredProjects.map((project) => {
                                            const isActiveListing = project.status === 'Active Listing';
                                            const acquisitionBasisPct =
                                                project.boughtFor > 0 && project.soldFor > 0
                                                    ? ((project.boughtFor / project.soldFor) * 100).toFixed(1)
                                                    : null;
                                            return (
                                                <button
                                                    key={project.id}
                                                    type="button"
                                                    onClick={() =>
                                                        setEditingProject({
                                                            ...project,
                                                            soldDate: formatProjectDate(project.soldDate),
                                                        })
                                                    }
                                                    className="w-full rounded-xl bg-white dark:bg-gray-900/90 border border-gray-200 dark:border-gray-700 hover:border-blue-500/70 p-4 shadow-sm hover:shadow-md transition-all cursor-pointer group text-left"
                                                >
                                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                                            <Home size={16} className="text-gray-400 shrink-0 mt-0.5" />
                                                            <p className="text-sm font-bold text-gray-900 dark:text-white leading-snug break-words">
                                                                {project.address}
                                                            </p>
                                                        </div>
                                                        <div className="flex items-center gap-3 shrink-0">
                                                            <span
                                                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                                                                    project.status === 'Pre-Construction'
                                                                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                                                                        : isActiveListing
                                                                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                                                                            : 'bg-blue-600/15 text-blue-600 dark:text-blue-400 border-blue-500/30'
                                                                }`}
                                                            >
                                                                {project.status}
                                                            </span>
                                                            <span className="text-gray-400 group-hover:text-blue-500 transition-colors flex items-center gap-1 text-[11px] font-medium">
                                                                <Pencil size={12} /> Edit
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 mt-3 border-t border-gray-100 dark:border-gray-800">
                                                        <div>
                                                            <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                                                                Bought For
                                                            </span>
                                                            <span className="text-sm font-bold text-gray-900 dark:text-white tabular-nums">
                                                                {project.boughtFor ? formatCurrency(project.boughtFor) : 'Not Set'}
                                                            </span>
                                                        </div>
                                                        <div>
                                                            <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                                                                {isActiveListing ? 'For Sale For' : 'Sold For'}
                                                            </span>
                                                            <span className="text-sm font-bold text-gray-900 dark:text-white tabular-nums">
                                                                {project.soldFor ? formatCurrency(project.soldFor) : 'Not Set'}
                                                            </span>
                                                        </div>
                                                        <div>
                                                            <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                                                                Year Build
                                                            </span>
                                                            <span className="text-sm font-bold text-gray-900 dark:text-white tabular-nums">
                                                                {project.yearBuild ? project.yearBuild : 'Not Set'}
                                                            </span>
                                                        </div>
                                                        <div>
                                                            <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1">
                                                                <Calendar size={11} /> Sold Date
                                                            </span>
                                                            <span className="text-sm font-semibold text-gray-700 dark:text-gray-300 tabular-nums">
                                                                {project.soldDate ? formatProjectDate(project.soldDate) : 'Not Set'}
                                                            </span>
                                                        </div>
                                                        <div className="col-span-2 sm:col-span-1 sm:text-right">
                                                            <span className="block text-[10px] font-bold uppercase tracking-wider text-gray-400">
                                                                Acquisition Basis
                                                            </span>
                                                            <span
                                                                className={`text-sm font-bold tabular-nums ${
                                                                    acquisitionBasisPct !== null
                                                                        ? 'text-blue-600 dark:text-blue-400'
                                                                        : 'text-gray-400 dark:text-gray-500'
                                                                }`}
                                                            >
                                                                {acquisitionBasisPct !== null ? `${acquisitionBasisPct}%` : 'Not Set'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    ) : (
                                        <div className="rounded-lg border border-dashed border-gray-300 dark:border-gray-700 p-4 text-center text-xs text-gray-500 dark:text-gray-400 flex items-center justify-center gap-2">
                                            <span>No projects matching "{projectSearchQuery}".</span>
                                            <button
                                                type="button"
                                                onClick={() => setProjectSearchQuery('')}
                                                className="text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                                            >
                                                Clear Search
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="rounded-lg border border-dashed border-gray-300 dark:border-gray-700 p-4 text-center text-xs text-gray-500 dark:text-gray-400">
                                    No projects entered yet. Fill out the fields above and click <span className="font-semibold text-gray-700 dark:text-gray-200">Add Property</span> to create a project card.
                                </div>
                            )}
                        </section>

                         <section className="space-y-4">
                             <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200 dark:border-gray-700 pb-2 flex items-center gap-2">
                                <User size={14}/> About The Investor
                            </h3>
                             <textarea 
                                className="w-full bg-gray-50 dark:bg-black/20 rounded border border-gray-200 dark:border-gray-700 p-4 h-64 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none resize-none shadow-inner"
                                placeholder="Enter background details..."
                                value={formData.about || ''}
                                onChange={e => handleChange('about', e.target.value)}
                                onBlur={handleAutoSave}
                            />
                         </section>

                         <section className="space-y-4">
                             <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200 dark:border-gray-700 pb-2 flex items-center gap-2">
                                <FileText size={14}/> Activity Log
                            </h3>
                             <div className="bg-gray-50 dark:bg-black/20 rounded border border-gray-200 dark:border-gray-700 p-4 h-48 overflow-y-auto space-y-3 shadow-inner">
                                {formData.notes && formData.notes.length > 0 ? (
                                    formData.notes.map((log, idx) => (
                                        <div key={idx} className="flex gap-3 group border-b border-gray-100 dark:border-gray-800/50 pb-2 last:border-0 last:pb-0">
                                            <div className="mt-1.5 w-1.5 h-1.5 rounded-full bg-blue-500 dark:bg-blue-400 shrink-0"></div>
                                            <div className="flex-1 text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap leading-relaxed">
                                                {log}
                                            </div>
                                            <button 
                                                type="button" 
                                                onClick={() => updateAndSave({notes: formData.notes.filter((_, i) => i !== idx)})} 
                                                className="text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                                            >
                                                <X size={14} />
                                            </button>
                                        </div>
                                    ))
                                ) : (
                                    <div className="text-gray-400 dark:text-gray-500 italic text-sm text-center py-4">No activity recorded.</div>
                                )}
                            </div>
                            <div className="flex gap-2">
                                <input 
                                    placeholder="Type a new note..." 
                                    className="flex-1 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-3 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none" 
                                    value={newNote} 
                                    onChange={(e) => setNewNote(e.target.value)} 
                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddNote(); }}} 
                                />
                                <button type="button" onClick={handleAddNote} className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded font-medium text-sm transition-colors flex items-center gap-2">
                                    <Plus size={16}/> Add Note
                                </button>
                            </div>
                         </section>

                         <div className="pt-4 border-t border-gray-200 dark:border-gray-800">
                             <div className="flex items-center justify-between">
                                 <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider">Move Contact</h3>
                                 <div className="flex gap-4">
                                     {onMoveToWholesaler && (
                                         <button 
                                             type="button" 
                                             onClick={onMoveToWholesaler} 
                                             className="px-4 py-2 border border-orange-500/50 text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-900/20 rounded-lg text-xs font-bold transition-all flex items-center gap-2"
                                         >
                                             <ArrowRightLeft size={14} /> Move To Wholesaler Database
                                         </button>
                                     )}
                                     {onMoveToAgent && (
                                         <button 
                                             type="button" 
                                             onClick={onMoveToAgent} 
                                             className="px-4 py-2 border border-purple-500/50 text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 rounded-lg text-xs font-bold transition-all flex items-center gap-2"
                                         >
                                             <ArrowRightLeft size={14} /> Move To Agent Database
                                         </button>
                                     )}
                                 </div>
                             </div>
                         </div>

                    </form>
                </div>

                {isConfirmingDeactivate ? (
                    <div className="p-4 bg-red-50 dark:bg-red-900/20 border-t border-red-100 dark:border-red-900/50 flex justify-between items-center shrink-0 animate-in fade-in slide-in-from-bottom-2">
                        <div className="flex items-center gap-2 text-red-600 dark:text-red-400 font-bold text-sm">
                            <AlertTriangle size={16} /> Are you sure you want to deactivate this buyer? They will be moved to the Deactivated list.
                        </div>
                        <div className="flex gap-2">
                            <button 
                                type="button" 
                                onClick={() => setIsConfirmingDeactivate(false)} 
                                className="px-4 py-2 rounded bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-xs font-bold shadow-sm border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                            >
                                Cancel
                            </button>
                            <button 
                                type="button" 
                                onClick={handleExecuteDeactivate} 
                                disabled={isDeactivating}
                                className="px-4 py-2 rounded bg-red-600 text-white text-xs font-bold hover:bg-red-500 shadow-md flex items-center gap-1.5 transition-colors disabled:opacity-50"
                            >
                                {isDeactivating ? <Loader2 size={14} className="animate-spin" /> : <Ban size={14} />}
                                Yes, Deactivate
                            </button>
                        </div>
                    </div>
                ) : isConfirmingReactivate ? (
                    <div className="p-4 bg-green-50 dark:bg-green-900/20 border-t border-green-100 dark:border-green-900/50 flex justify-between items-center shrink-0 animate-in fade-in slide-in-from-bottom-2">
                        <div className="flex items-center gap-2 text-green-700 dark:text-green-400 font-bold text-sm">
                            <CheckCircle size={16} /> Reactivate this buyer? They will be restored to active status.
                        </div>
                        <div className="flex gap-2">
                            <button 
                                type="button" 
                                onClick={() => setIsConfirmingReactivate(false)} 
                                className="px-4 py-2 rounded bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-xs font-bold shadow-sm border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                            >
                                Cancel
                            </button>
                            <button 
                                type="button" 
                                onClick={handleExecuteReactivate} 
                                disabled={isDeactivating}
                                className="px-4 py-2 rounded bg-green-600 text-white text-xs font-bold hover:bg-green-500 shadow-md flex items-center gap-1.5 transition-colors disabled:opacity-50"
                            >
                                {isDeactivating ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                                Yes, Reactivate
                            </button>
                        </div>
                    </div>
                ) : isConfirmingDelete ? (
                    <div className="p-4 bg-red-50 dark:bg-red-900/20 border-t border-red-100 dark:border-red-900/50 flex justify-between items-center shrink-0 animate-in fade-in slide-in-from-bottom-2">
                        <div className="flex items-center gap-2 text-red-600 dark:text-red-400 font-bold text-sm">
                            <AlertTriangle size={16} /> Are you sure you want to delete this buyer? This action cannot be undone.
                        </div>
                        <div className="flex gap-2">
                            <button 
                                type="button" 
                                onClick={() => setIsConfirmingDelete(false)} 
                                className="px-4 py-2 rounded bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-xs font-bold shadow-sm border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                            >
                                Cancel
                            </button>
                            <button 
                                type="button" 
                                onClick={handleExecuteDelete} 
                                disabled={isDeleting}
                                className="px-4 py-2 rounded bg-red-600 text-white text-xs font-bold hover:bg-red-500 shadow-md flex items-center gap-1.5 transition-colors disabled:opacity-50"
                            >
                                {isDeleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                                Yes, Delete
                            </button>
                        </div>
                    </div>
                ) : (
                    <ModalFooter 
                        onClose={handleCloseClick} 
                        onSave={() => triggerSave()}
                        saveLabel="Save Buyer"
                        showSaveButton={false}
                    >
                        <div className="flex items-center gap-3 mr-auto">
                            {isDeactivated ? (
                                <button 
                                    type="button" 
                                    onClick={() => setIsConfirmingReactivate(true)} 
                                    className="bg-green-50 hover:bg-green-100 dark:bg-green-900/20 dark:hover:bg-green-900/40 text-green-700 dark:text-green-300 px-4 py-2 rounded-lg font-bold text-sm transition-colors flex items-center gap-2 border border-green-300 dark:border-green-700"
                                >
                                    <CheckCircle size={16} /> Reactivate Buyer
                                </button>
                            ) : (
                                <button 
                                    type="button" 
                                    onClick={() => setIsConfirmingDeactivate(true)} 
                                    className="bg-gray-100 hover:bg-red-50 dark:bg-gray-800 dark:hover:bg-red-900/20 text-gray-700 hover:text-red-600 dark:text-gray-300 dark:hover:text-red-400 px-4 py-2 rounded-lg font-bold text-sm transition-colors flex items-center gap-2 border border-gray-300 dark:border-gray-600 hover:border-red-300 dark:hover:border-red-700"
                                >
                                    <Ban size={16} /> Deactivate Buyer
                                </button>
                            )}
                            <button 
                                type="button" 
                                onClick={() => setIsConfirmingDelete(true)} 
                                className="bg-gray-100 hover:bg-red-50 dark:bg-gray-800 dark:hover:bg-red-900/20 text-gray-700 hover:text-red-600 dark:text-gray-300 dark:hover:text-red-400 px-4 py-2 rounded-lg font-bold text-sm transition-colors flex items-center gap-2 border border-gray-300 dark:border-gray-600 hover:border-red-300 dark:hover:border-red-700"
                            >
                                <Trash2 size={16} /> Delete Buyer
                            </button>
                        </div>
                    </ModalFooter>
                )}
            </div>

                {showUnsavedWarning && (
                    <UnsavedChangesModal 
                        selectedOption={warningSelectedOption}
                        onDiscard={() => {
                            setShowUnsavedWarning(false);
                            if (pendingNavigation && onNavigate) {
                                onNavigate(pendingNavigation);
                            } else {
                                onClose();
                            }
                        }}
                        onSave={() => {
                            triggerSave();
                            if (pendingNavigation && onNavigate) {
                                onNavigate(pendingNavigation);
                            } else {
                                onClose();
                            }
                            setShowUnsavedWarning(false);
                        }}
                    />
                )}
            </div>

            {showDealMatcher && (
                <DealMatchModal 
                    buyer={formData} 
                    deals={deals} 
                    onClose={() => setShowDealMatcher(false)}
                    onOpenDeal={(deal) => {
                        if (onOpenDeal) onOpenDeal(deal);
                    }}
                />
            )}

            {editingProject && (
                <div
                    className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-[180] animate-in fade-in"
                    onClick={() => setEditingProject(null)}
                >
                    <div
                        className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in zoom-in-95"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="px-6 py-4 bg-gray-50 dark:bg-gray-800/80 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <Building2 size={18} className="text-blue-600 dark:text-blue-400" />
                                <h3 className="text-base font-bold text-gray-900 dark:text-white">Edit Project</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setEditingProject(null)}
                                className="p-1.5 rounded-full text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="p-6 space-y-4">
                            <div>
                                <label className="text-xs text-gray-500 block mb-1.5 uppercase font-bold">
                                    Listing Status
                                </label>
                                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                                    {(['Pre-Construction', 'Active Listing', 'Sold Property'] as const).map((statusOption) => {
                                        const isActive = editingProject.status === statusOption;
                                        return (
                                            <button
                                                key={statusOption}
                                                type="button"
                                                onClick={() =>
                                                    setEditingProject((prev) =>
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
                                    value={editingProject.address}
                                    onChange={(e) =>
                                        setEditingProject((prev) =>
                                            prev ? { ...prev, address: e.target.value } : prev
                                        )
                                    }
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            handleSaveEditedProject();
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
                                            value={editingProject.boughtFor ? formatCurrency(editingProject.boughtFor).replace('$', '') : ''}
                                            onChange={(e) =>
                                                setEditingProject((prev) =>
                                                    prev
                                                        ? { ...prev, boughtFor: parseNumberFromCurrency(e.target.value) }
                                                        : prev
                                                )
                                            }
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    handleSaveEditedProject();
                                                }
                                            }}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="text-xs text-gray-500 block mb-1 uppercase font-bold">
                                        {editingProject.status === 'Active Listing' ? 'For Sale For' : 'Sold For'}
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-2.5 text-gray-400 text-sm">$</span>
                                        <input
                                            type="text"
                                            className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 pl-6 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                                            placeholder="0"
                                            value={editingProject.soldFor ? formatCurrency(editingProject.soldFor).replace('$', '') : ''}
                                            onChange={(e) =>
                                                setEditingProject((prev) =>
                                                    prev
                                                        ? { ...prev, soldFor: parseNumberFromCurrency(e.target.value) }
                                                        : prev
                                                )
                                            }
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    handleSaveEditedProject();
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
                                        value={editingProject.yearBuild || ''}
                                        onChange={(e) => {
                                            const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                                            setEditingProject((prev) =>
                                                prev
                                                    ? { ...prev, yearBuild: digits ? Number(digits) : undefined }
                                                    : prev
                                            );
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleSaveEditedProject();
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
                                        value={editingProject.soldDate || ''}
                                        onChange={(e) =>
                                            setEditingProject((prev) =>
                                                prev ? { ...prev, soldDate: e.target.value } : prev
                                            )
                                        }
                                        onPaste={(e) => {
                                            const pasted = e.clipboardData?.getData('text');
                                            if (pasted) {
                                                e.preventDefault();
                                                const formatted = formatProjectDate(pasted);
                                                setEditingProject((prev) =>
                                                    prev ? { ...prev, soldDate: formatted } : prev
                                                );
                                            }
                                        }}
                                        onBlur={() => {
                                            setEditingProject((prev) =>
                                                prev && prev.soldDate
                                                    ? { ...prev, soldDate: formatProjectDate(prev.soldDate) }
                                                    : prev
                                            );
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                handleSaveEditedProject();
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
                                            value={toIsoDateInputValue(editingProject.soldDate)}
                                            onChange={(e) => {
                                                const formatted = formatProjectDate(e.target.value);
                                                setEditingProject((prev) =>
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
                                onClick={() => handleDeleteProject(editingProject.id)}
                                className="px-3.5 py-2 rounded-lg text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 border border-red-200 dark:border-red-800/60 transition-colors flex items-center gap-1.5"
                            >
                                <Trash2 size={14} /> Delete
                            </button>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setEditingProject(null)}
                                    className="px-4 py-2 rounded-lg text-xs font-bold bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSaveEditedProject}
                                    disabled={!editingProject.address.trim()}
                                    className="px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 disabled:bg-gray-300 dark:disabled:bg-gray-700 text-white shadow-sm transition-colors flex items-center gap-1.5"
                                >
                                    <Save size={14} /> Save Changes
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
