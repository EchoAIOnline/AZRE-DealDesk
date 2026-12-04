import React, { useMemo, useState } from 'react';
import { Plus, Search, X, Check } from 'lucide-react';
import { DashboardWidgetItem, DashboardWidgetType } from '../../types';
import { DASHBOARD_WIDGET_CATALOG, DashboardWidgetMeta, WidgetPipelineGroup } from './dashboardWidgets';
import { WidgetPreviewPicture } from './WidgetPreviewPicture';

interface AddWidgetDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  currentWidgets: DashboardWidgetItem[];
  onAddWidget: (meta: DashboardWidgetMeta) => void;
}

const CATEGORIES: DashboardWidgetMeta['category'][] = [
  'General',
  'Core KPIs',
  'Charts & Lists',
  'Outreach & Pipeline KPIs',
];

type WidgetCategoryTab = 'all' | WidgetPipelineGroup;

const WIDGET_NAV_TABS: Array<{ id: WidgetCategoryTab; label: string }> = [
  { id: 'all', label: 'All Widgets' },
  { id: 'general', label: 'General Widgets' },
  { id: 'acquisition', label: 'Acquisitions Widgets' },
  { id: 'disposition', label: 'Disposition Widgets' },
];

export const AddWidgetDrawer: React.FC<AddWidgetDrawerProps> = ({
  isOpen,
  onClose,
  currentWidgets,
  onAddWidget,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<WidgetCategoryTab>('all');

  const countsByType = useMemo(() => {
    const map: Partial<Record<DashboardWidgetType, number>> = {};
    for (const w of currentWidgets) {
      map[w.widgetType] = (map[w.widgetType] || 0) + 1;
    }
    return map;
  }, [currentWidgets]);

  const filteredCatalog = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return DASHBOARD_WIDGET_CATALOG.filter((item) => {
      if (activeTab !== 'all' && !item.groups.includes(activeTab)) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [searchTerm, activeTab]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[110] flex justify-end">
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[1px] transition-opacity"
      />

      {/* Right-hand slide-over drawer */}
      <div className="relative z-10 w-full max-w-xl h-full bg-white dark:bg-gray-900 border-l border-gray-200 dark:border-gray-700 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-6 pt-5 pb-3 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">Add Widget</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Choose widgets to add to your free-form dashboard canvas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            title="Close drawer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Widget Category Navigation Bar */}
        <div className="px-6 pt-1 border-b border-gray-200 dark:border-gray-800">
          <div className="flex items-center gap-5 overflow-x-auto no-scrollbar">
            {WIDGET_NAV_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`whitespace-nowrap pb-2.5 text-sm font-bold transition-all border-b-2 px-0.5 shrink-0 ${
                    isActive
                      ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                      : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 border-transparent hover:border-gray-300 dark:hover:border-gray-600'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Search */}
        <div className="px-6 py-3 border-b border-gray-200 dark:border-gray-800">
          <div className="relative">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search widgets (e.g. Deals Overview, Tasks, LOI)..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {/* Widget Catalog List */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-6 custom-scrollbar">
          {CATEGORIES.map((category) => {
            const items = filteredCatalog.filter((w) => w.category === category);
            if (items.length === 0) return null;

            return (
              <div key={category} className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {category}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {items.map((meta) => {
                    const count = countsByType[meta.type] || 0;
                    return (
                      <div
                        key={meta.type}
                        className="rounded-xl bg-white dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700/80 hover:border-blue-500/60 transition-all overflow-hidden flex flex-col shadow-sm"
                      >
                        {/* Descriptive Icon Picture Preview */}
                        <div className="relative h-28 bg-slate-100/90 dark:bg-gray-900/75 border-b border-gray-200/80 dark:border-gray-700/60 flex items-center justify-center p-3">
                          {count > 0 && (
                            <span
                              title={count > 1 ? `On Dashboard (${count})` : 'On Dashboard'}
                              className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-semibold shadow-sm"
                            >
                              <Check size={10} strokeWidth={3} />
                              {count > 1 ? `${count}x` : 'Added'}
                            </span>
                          )}
                          <WidgetPreviewPicture
                            type={meta.type}
                            accentColor={meta.accentColor}
                          />
                        </div>

                        {/* Widget Name, Description & Add Button */}
                        <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: meta.accentColor }}
                              />
                              <h4 className="text-sm font-semibold text-gray-900 dark:text-white leading-snug">
                                {meta.title}
                              </h4>
                            </div>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5 leading-relaxed">
                              {meta.description}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-100 dark:border-gray-700/60">
                            <span className="text-[11px] text-gray-400 dark:text-gray-500 font-mono">
                              {meta.defaultWidth} × {meta.defaultHeight}
                            </span>
                            <button
                              type="button"
                              onClick={() => onAddWidget(meta)}
                              className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors shadow-sm"
                            >
                              <Plus size={14} />
                              Add
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {filteredCatalog.length === 0 && (
            <div className="py-12 text-center text-sm text-gray-500 dark:text-gray-400">
              {searchTerm.trim()
                ? `No widgets match "${searchTerm}".`
                : activeTab === 'disposition'
                  ? 'No Disposition widgets available yet.'
                  : 'No widgets available in this category.'}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
          <span>{currentWidgets.length} widget(s) on canvas</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
