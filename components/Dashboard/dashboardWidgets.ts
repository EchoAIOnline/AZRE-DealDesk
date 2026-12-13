import { DashboardWidgetItem, DashboardWidgetType } from '../../types';
import { DASHBOARD_WIDGET_CATALOG as SHARED_WIDGET_CATALOG } from '../../shared/dashboardWidgetCatalog.mjs';

export type WidgetPipelineGroup = 'general' | 'acquisition' | 'disposition';

export interface DashboardWidgetMeta {
  type: DashboardWidgetType;
  title: string;
  category: 'General' | 'Core KPIs' | 'Charts & Lists' | 'Outreach & Pipeline KPIs';
  groups: WidgetPipelineGroup[];
  description: string;
  accentColor: string;
  defaultWidth: number;
  defaultHeight: number;
  minWidth: number;
  minHeight: number;
}

export const DASHBOARD_WIDGET_CATALOG: DashboardWidgetMeta[] = SHARED_WIDGET_CATALOG as DashboardWidgetMeta[];

export const getWidgetMeta = (type: DashboardWidgetType): DashboardWidgetMeta =>
  DASHBOARD_WIDGET_CATALOG.find((w) => w.type === type) || DASHBOARD_WIDGET_CATALOG[0];

export const getDefaultDashboardWidgets = (): DashboardWidgetItem[] => [
  // Top Greeting Banner
  { id: 'w-welcome-greeting', widgetType: 'welcome-greeting', x: 0, y: 0, width: 560, height: 84, zIndex: 1 },

  // Row 1: Core KPI cards (total width = 1200 with 20px gaps)
  { id: 'w-total-deals', widgetType: 'total-deals', x: 0, y: 104, width: 252, height: 168, zIndex: 2 },
  { id: 'w-under-contract', widgetType: 'under-contract', x: 272, y: 104, width: 252, height: 168, zIndex: 3 },
  { id: 'w-potential-revenue', widgetType: 'potential-revenue', x: 544, y: 104, width: 252, height: 168, zIndex: 4 },
  { id: 'w-closed-deals', widgetType: 'closed-deals', x: 816, y: 104, width: 384, height: 168, zIndex: 5 },

  // Row 2: Deals Overview Chart & Upcoming Tasks
  { id: 'w-deals-overview', widgetType: 'deals-overview', x: 0, y: 296, width: 796, height: 272, zIndex: 6 },
  { id: 'w-upcoming-tasks', widgetType: 'upcoming-tasks', x: 816, y: 296, width: 384, height: 272, zIndex: 7 },

  // Row 3-6: Colored KPI Cards (3 columns x 4 rows)
  { id: 'w-pipeline-deals-added', widgetType: 'pipeline-deals-added', x: 0, y: 592, width: 384, height: 140, zIndex: 8 },
  { id: 'w-total-lois-sent', widgetType: 'total-lois-sent', x: 408, y: 592, width: 384, height: 140, zIndex: 9 },
  { id: 'w-loi-sent-by-user', widgetType: 'loi-sent-by-user', x: 816, y: 592, width: 384, height: 140, zIndex: 10 },

  { id: 'w-total-agent-texts', widgetType: 'total-agent-texts', x: 0, y: 756, width: 384, height: 140, zIndex: 11 },
  { id: 'w-agent-texts-by-user', widgetType: 'agent-texts-by-user', x: 408, y: 756, width: 384, height: 140, zIndex: 12 },
  { id: 'w-agent-conversations', widgetType: 'agent-conversations', x: 816, y: 756, width: 384, height: 140, zIndex: 13 },

  { id: 'w-total-owner-texts', widgetType: 'total-owner-texts', x: 0, y: 920, width: 384, height: 140, zIndex: 14 },
  { id: 'w-owner-texts-by-user', widgetType: 'owner-texts-by-user', x: 408, y: 920, width: 384, height: 140, zIndex: 15 },
  { id: 'w-owner-conversations', widgetType: 'owner-conversations', x: 816, y: 920, width: 384, height: 140, zIndex: 16 },

  { id: 'w-listings-removed', widgetType: 'listings-removed', x: 0, y: 1084, width: 384, height: 120, zIndex: 17 },
  { id: 'w-offers-declined', widgetType: 'offers-declined', x: 408, y: 1084, width: 384, height: 120, zIndex: 18 },
  { id: 'w-deal-canceled', widgetType: 'deal-canceled', x: 816, y: 1084, width: 384, height: 120, zIndex: 19 },

  // Row 7: Off-Market Owner Outreach Summary
  { id: 'w-off-market-owner-outreach', widgetType: 'off-market-owner-outreach', x: 0, y: 1228, width: 1200, height: 260, zIndex: 20 },

  // Row 8: Recent Deals & Activity Feed
  { id: 'w-recent-deals', widgetType: 'recent-deals', x: 0, y: 1512, width: 796, height: 470, zIndex: 21 },
  { id: 'w-activity-feed', widgetType: 'activity-feed', x: 816, y: 1512, width: 384, height: 470, zIndex: 22 },
];
