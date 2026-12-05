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
  centerMode: 'primary-pct' | 'total';
  totalLabel?: string;
}

export const BuyerDonutWidget: React.FC<BuyerDonutWidgetProps> = ({
  title,
  segments,
  total,
  centerMode,
  totalLabel = 'Total buyers',
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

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

  const hoveredSegment = useMemo(
    () => (hoveredId ? segments.find((s) => s.id === hoveredId) ?? null : null),
    [hoveredId, segments]
  );

  const centerReadout = useMemo(() => {
    if (centerMode === 'primary-pct') {
      const target = hoveredSegment || primarySegment;
      const pct = target && total > 0 ? Math.round((target.count / total) * 100) : 0;
      return {
        primary: `${pct}%`,
        secondary: target ? target.label : 'No buyers',
      };
    }

    if (hoveredSegment) {
      return {
        primary: hoveredSegment.count.toLocaleString(),
        secondary: hoveredSegment.label,
      };
    }

    return {
      primary: total.toLocaleString(),
      secondary: totalLabel,
    };
  }, [centerMode, hoveredSegment, primarySegment, total, totalLabel]);

  // Render hovered slice last so its slightly thicker hover stroke stays crisp on top
  const orderedSlices = useMemo(() => {
    if (!hoveredId) return chartSlices;
    return [
      ...chartSlices.filter((s) => s.id !== hoveredId),
      ...chartSlices.filter((s) => s.id === hoveredId),
    ];
  }, [chartSlices, hoveredId]);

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
              className="stroke-gray-100 dark:stroke-gray-700/60"
            />
            <g transform="rotate(-90 100 100)">
              {orderedSlices.map((slice) => {
                const isHovered = hoveredId === slice.id;
                const isDimmed = hoveredId !== null && !isHovered;
                return (
                  <circle
                    key={slice.id}
                    cx="100"
                    cy="100"
                    r={radius}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth={isHovered ? baseStrokeWidth + 3 : baseStrokeWidth}
                    strokeDasharray={`${slice.dashLength} ${circumference}`}
                    strokeDashoffset={slice.dashOffset}
                    shapeRendering="geometricPrecision"
                    onMouseEnter={() => setHoveredId(slice.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    className="cursor-pointer transition-all duration-200"
                    style={{
                      opacity: isDimmed ? 0.35 : 1,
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

      <div className="space-y-1.5 shrink-0 pt-2">
        {segments.map((seg) => {
          const isHovered = hoveredId === seg.id;
          const isDimmed = hoveredId !== null && !isHovered;
          return (
            <div
              key={seg.id}
              onMouseEnter={() => setHoveredId(seg.id)}
              onMouseLeave={() => setHoveredId(null)}
              className={`flex items-center justify-between gap-3 rounded-lg px-2 py-1 -mx-2 transition-all cursor-default ${
                isHovered ? 'bg-gray-100 dark:bg-gray-700/50' : ''
              }`}
              style={{ opacity: isDimmed ? 0.55 : 1 }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="text-sm font-medium text-gray-600 dark:text-gray-300 truncate">
                  {seg.label}
                </span>
              </div>
              <span className="text-sm font-bold text-gray-900 dark:text-white tabular-nums shrink-0">
                {seg.count.toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
