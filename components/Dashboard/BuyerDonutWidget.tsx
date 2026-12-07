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

  const radius = 81;
  const baseStrokeWidth = 25;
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

  const centerLayout = useMemo(() => {
    const primary = centerReadout.primary;
    const secondary = centerReadout.secondary.trim();

    let lines: string[];
    if (secondary.length <= 12 || !secondary.includes(' ')) {
      lines = [secondary];
    } else {
      const words = secondary.split(/\s+/);
      let bestSplit = 1;
      let bestDiff = Infinity;
      for (let i = 1; i < words.length; i++) {
        const l1 = words.slice(0, i).join(' ');
        const l2 = words.slice(i).join(' ');
        const diff = Math.abs(l1.length - l2.length);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestSplit = i;
        }
      }
      lines = [words.slice(0, bestSplit).join(' '), words.slice(bestSplit).join(' ')];
    }

    const isTwoLines = lines.length > 1;
    const primaryFontSize =
      primary.length >= 4
        ? isTwoLines
          ? 32
          : 34
        : primary.length === 3
          ? isTwoLines
            ? 36
            : 38
          : 41;

    const maxLineLen = Math.max(...lines.map((l) => l.length), 1);
    const maxAllowedLineWidth = isTwoLines ? 98 : 104;
    const secondaryFontSize = Math.max(
      9.5,
      Math.min(isTwoLines ? 13.5 : 14, Number((maxAllowedLineWidth / (maxLineLen * 0.58)).toFixed(1)))
    );

    const primaryY = isTwoLines ? 91 : 96;
    const firstLineY = isTwoLines ? 112 : 118;
    const lineStep = Math.round(secondaryFontSize * 1.22);

    return {
      primary,
      primaryFontSize,
      primaryY,
      lines,
      secondaryFontSize,
      firstLineY,
      lineStep,
    };
  }, [centerReadout]);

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

      <div className="flex-1 min-h-[140px] flex items-center justify-center py-1 overflow-hidden">
        <svg
          viewBox="0 0 200 200"
          preserveAspectRatio="xMidYMid meet"
          className="w-full h-full max-w-[260px] max-h-[260px]"
          role="img"
          aria-label={`${title} donut chart`}
          style={{ fontVariantNumeric: 'tabular-nums' }}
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

          {/* Center readout scaled inside the SVG donut hole */}
          <g pointerEvents="none">
            <text
              x="100"
              y={centerLayout.primaryY}
              textAnchor="middle"
              fontSize={centerLayout.primaryFontSize}
              fontWeight="700"
              letterSpacing="-0.025em"
              className="fill-gray-900 dark:fill-white select-none"
            >
              {centerLayout.primary}
            </text>
            {centerLayout.lines.map((line, idx) => (
              <text
                key={`${idx}-${line}`}
                x="100"
                y={centerLayout.firstLineY + idx * centerLayout.lineStep}
                textAnchor="middle"
                fontSize={centerLayout.secondaryFontSize}
                fontWeight="500"
                className="fill-gray-500 dark:fill-gray-400 select-none"
              >
                {line}
              </text>
            ))}
          </g>
        </svg>
      </div>

      {/* Reserve consistent 5-row height so donut charts match size across cards */}
      <div className="space-y-1 shrink-0 pt-2 min-h-[164px]">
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
