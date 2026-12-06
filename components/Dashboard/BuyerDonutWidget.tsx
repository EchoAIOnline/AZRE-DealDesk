import React, { useMemo, useState } from 'react';

export interface BuyerDonutSegment {
  id: string;
  label: string;
  count: number;
  color: string;
}

interface BuyerDonutWidgetProps {
  title: string;
  segments: BuyerDonutSegment[];
  total: number;
  centerMode: 'primary-pct' | 'total-pct';
  totalLabel?: string;
}

export const BuyerDonutWidget: React.FC<BuyerDonutWidgetProps> = ({
  title,
  segments,
  total,
  centerMode,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const activeId = hoveredId ?? selectedId;

  const radius = 72;
  const baseStrokeWidth = 28;
  const circumference = 2 * Math.PI * radius;

  const chartSlices = useMemo(() => {
    if (total <= 0) return [];
    let cumulativeFraction = 0;
    return segments
      .filter((seg) => seg.count > 0)
      .map((seg) => {
        const fraction = seg.count / total;
        const dashLength = fraction * circumference;
        const dashOffset = -cumulativeFraction * circumference;
        cumulativeFraction += fraction;
        return {
          ...seg,
          fraction,
          dashLength,
          dashOffset,
        };
      });
  }, [segments, total, circumference]);

  const primarySegment = useMemo(() => {
    if (segments.length === 0) return null;
    return segments.reduce(
      (best, curr) => (curr.count > best.count ? curr : best),
      segments[0]
    );
  }, [segments]);

  const activeSegment = useMemo(
    () => (activeId ? segments.find((s) => s.id === activeId) ?? null : null),
    [activeId, segments]
  );

  const formatPct = (count: number): string => {
    if (total <= 0 || count <= 0) return '0%';
    const rawPct = (count / total) * 100;
    if (rawPct < 1) return '<1%';
    return `${Math.round(rawPct)}%`;
  };

  const centerReadout = useMemo(() => {
    if (activeSegment) {
      return {
        primary: formatPct(activeSegment.count),
        secondary: activeSegment.label,
      };
    }

    if (centerMode === 'primary-pct') {
      return {
        primary: primarySegment ? formatPct(primarySegment.count) : '0%',
        secondary: primarySegment ? primarySegment.label : 'No buyers',
      };
    }

    return {
      primary: total > 0 ? '100%' : '0%',
      secondary: `${total.toLocaleString()} ${total === 1 ? 'buyer' : 'buyers'}`,
    };
  }, [activeSegment, centerMode, primarySegment, total]);

  const toggleSelected = (id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
  };

  // Render active slice last so its slightly thicker highlight stroke stays crisp on top
  const orderedSlices = useMemo(() => {
    if (!activeId) return chartSlices;
    return [
      ...chartSlices.filter((s) => s.id !== activeId),
      ...chartSlices.filter((s) => s.id === activeId),
    ];
  }, [chartSlices, activeId]);

  return (
    <div className="h-full w-full rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-blue-500/40 p-5 sm:p-6 shadow-xl flex flex-col justify-between overflow-hidden transition-all">
      <h3 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white tracking-tight shrink-0">
        {title}
      </h3>

      <div className="flex-1 min-h-[140px] flex items-center justify-center py-2">
        <div className="relative h-full max-h-[210px] aspect-square max-w-full flex items-center justify-center">
          <svg
            viewBox="0 0 200 200"
            className="w-full h-full overflow-visible"
            role="img"
            aria-label={`${title} donut chart`}
          >
            {/* Empty / base track ring */}
            <circle
              cx="100"
              cy="100"
              r={radius}
              fill="none"
              strokeWidth={baseStrokeWidth}
              onClick={() => setSelectedId(null)}
              className="stroke-gray-100 dark:stroke-gray-700/60"
            />
            <g transform="rotate(-90 100 100)">
              {orderedSlices.map((slice) => {
                const isHighlighted = activeId === slice.id;
                const isDimmed = activeId !== null && !isHighlighted;
                return (
                  <circle
                    key={slice.id}
                    cx="100"
                    cy="100"
                    r={radius}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth={isHighlighted ? baseStrokeWidth + 3 : baseStrokeWidth}
                    strokeDasharray={`${slice.dashLength} ${circumference}`}
                    strokeDashoffset={slice.dashOffset}
                    shapeRendering="geometricPrecision"
                    onMouseEnter={() => setHoveredId(slice.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelected(slice.id);
                    }}
                    className="cursor-pointer transition-all duration-200"
                    style={{
                      opacity: isDimmed ? 0.3 : 1,
                    }}
                  />
                );
              })}
            </g>
          </svg>

          {/* Center readout */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            <span className="text-2xl sm:text-3xl xl:text-4xl font-bold text-gray-900 dark:text-white tracking-tight tabular-nums leading-none">
              {centerReadout.primary}
            </span>
            <span className="mt-1.5 text-xs sm:text-sm font-medium text-gray-500 dark:text-gray-400 leading-tight max-w-[118px] truncate">
              {centerReadout.secondary}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-1 shrink-0 pt-2">
        {segments.map((seg) => {
          const isSelected = selectedId === seg.id;
          const isHighlighted = activeId === seg.id;
          const isDimmed = activeId !== null && !isHighlighted;
          return (
            <button
              key={seg.id}
              type="button"
              aria-pressed={isSelected}
              onMouseEnter={() => setHoveredId(seg.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={(e) => {
                e.stopPropagation();
                toggleSelected(seg.id);
              }}
              className={`w-[calc(100%+1rem)] flex items-center justify-between gap-3 rounded-lg px-2 py-1 -mx-2 text-left transition-all cursor-pointer ${
                isSelected
                  ? 'bg-gray-100 dark:bg-gray-700/80 ring-1 ring-inset ring-gray-300 dark:ring-gray-600'
                  : isHighlighted
                    ? 'bg-gray-100/80 dark:bg-gray-700/50'
                    : 'hover:bg-gray-100/60 dark:hover:bg-gray-700/40'
              }`}
              style={{ opacity: isDimmed ? 0.45 : 1 }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span
                  className={`text-sm truncate ${
                    isSelected
                      ? 'font-semibold text-gray-900 dark:text-white'
                      : 'font-medium text-gray-600 dark:text-gray-300'
                  }`}
                >
                  {seg.label}
                </span>
              </div>
              <span className="text-sm font-bold text-gray-900 dark:text-white tabular-nums shrink-0">
                {seg.count.toLocaleString()}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
