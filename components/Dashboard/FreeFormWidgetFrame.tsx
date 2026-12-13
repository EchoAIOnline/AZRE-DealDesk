import React, { useState } from 'react';
import { GripVertical, X } from 'lucide-react';
import { DashboardWidgetItem } from '../../types';

type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

interface FreeFormWidgetFrameProps {
  item: DashboardWidgetItem;
  title: string;
  minWidth: number;
  minHeight: number;
  scaleX?: number;
  isEditMode: boolean;
  isSelected?: boolean;
  isDraggingGroup?: boolean;
  isPrimaryDragging?: boolean;
  selectedCount?: number;
  onStartDrag?: (id: string, e: React.PointerEvent<HTMLDivElement>) => void;
  onChange: (id: string, patch: Partial<DashboardWidgetItem>) => void;
  onBringToFront: (id: string) => void;
  onRemove: (id: string) => void;
  children: React.ReactNode;
}

export const FreeFormWidgetFrame: React.FC<FreeFormWidgetFrameProps> = ({
  item,
  title,
  minWidth,
  minHeight,
  scaleX = 1,
  isEditMode,
  isSelected = false,
  isDraggingGroup = false,
  isPrimaryDragging = false,
  selectedCount = 0,
  onStartDrag,
  onChange,
  onBringToFront,
  onRemove,
  children,
}) => {
  const [activeInteraction, setActiveInteraction] = useState<'drag' | 'resize' | null>(null);

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEditMode || e.button !== 0) return;
    if (onStartDrag) {
      onStartDrag(item.id, e);
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    onBringToFront(item.id);
    setActiveInteraction('drag');

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = item.x;
    const startY = item.y;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startClientX) / (scaleX || 1);
      const dy = moveEvent.clientY - startClientY;
      const nextX = Math.max(0, Math.round(startX + dx));
      const nextY = Math.max(0, Math.round(startY + dy));
      onChange(item.id, { x: nextX, y: nextY });
    };

    const handleUp = () => {
      setActiveInteraction(null);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const startResize = (dir: ResizeDirection) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEditMode || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    onBringToFront(item.id);
    setActiveInteraction('resize');

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = item.x;
    const startY = item.y;
    const startWidth = item.width;
    const startHeight = item.height;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startClientX) / (scaleX || 1);
      const dy = moveEvent.clientY - startClientY;

      let nextX = startX;
      let nextY = startY;
      let nextWidth = startWidth;
      let nextHeight = startHeight;

      if (dir.includes('e')) {
        nextWidth = Math.max(minWidth, Math.round(startWidth + dx));
      }
      if (dir.includes('s')) {
        nextHeight = Math.max(minHeight, Math.round(startHeight + dy));
      }
      if (dir.includes('w')) {
        const candidateWidth = Math.max(minWidth, Math.round(startWidth - dx));
        const candidateX = startX + (startWidth - candidateWidth);
        if (candidateX < 0) {
          nextX = 0;
          nextWidth = startX + startWidth;
        } else {
          nextX = candidateX;
          nextWidth = candidateWidth;
        }
      }
      if (dir.includes('n')) {
        const candidateHeight = Math.max(minHeight, Math.round(startHeight - dy));
        const candidateY = startY + (startHeight - candidateHeight);
        if (candidateY < 0) {
          nextY = 0;
          nextHeight = startY + startHeight;
        } else {
          nextY = candidateY;
          nextHeight = candidateHeight;
        }
      }

      onChange(item.id, {
        x: nextX,
        y: nextY,
        width: nextWidth,
        height: nextHeight,
      });
    };

    const handleUp = () => {
      setActiveInteraction(null);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const renderedX = item.x * scaleX;
  const renderedWidth = item.width * scaleX;
  const isActivelyInteracting = Boolean(activeInteraction) || isDraggingGroup;
  const showDimensionPill = Boolean(activeInteraction) || isPrimaryDragging;

  return (
    <div
      data-widget-frame="true"
      data-widget-id={item.id}
      style={{
        position: 'absolute',
        left: `${renderedX}px`,
        top: `${item.y}px`,
        width: `${renderedWidth}px`,
        height: `${item.height}px`,
        zIndex: item.zIndex,
      }}
      className={
        isEditMode
          ? `group rounded-2xl select-none ${
              isActivelyInteracting
                ? 'ring-2 ring-blue-500 shadow-2xl shadow-blue-500/25'
                : isSelected
                  ? 'ring-2 ring-blue-500 shadow-xl shadow-blue-500/20'
                  : 'ring-2 ring-dashed ring-blue-500/50 hover:ring-solid hover:ring-blue-500'
            }`
          : ''
      }
    >
      {/* Underlying Widget Content */}
      <div className="w-full h-full">{children}</div>

      {/* Edit Mode Overlay & Controls */}
      {isEditMode && (
        <>
          {/* Full-card drag surface so the widget can be dragged freely to any pixel */}
          <div
            onPointerDown={startDrag}
            title={
              isSelected && selectedCount > 1
                ? `Drag to move ${selectedCount} selected widgets together`
                : 'Drag anywhere to reposition (Shift+click to multi-select)'
            }
            className={`absolute inset-0 z-20 rounded-2xl cursor-grab active:cursor-grabbing transition-colors ${
              isSelected
                ? 'bg-blue-500/[0.11] hover:bg-blue-500/[0.15]'
                : 'bg-blue-500/[0.03] hover:bg-blue-500/[0.06]'
            }`}
          />

          {/* Top Edit Chrome: Label & Remove Button */}
          <div className="absolute top-2 left-2 right-2 z-30 flex items-center justify-between pointer-events-none">
            <div
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-white text-[11px] font-medium shadow-sm backdrop-blur-sm ${
                isSelected ? 'bg-blue-600/95' : 'bg-gray-900/85'
              }`}
            >
              <GripVertical size={12} className={isSelected ? 'text-blue-100' : 'text-blue-400'} />
              <span className="truncate max-w-[160px]">{title}</span>
            </div>

            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(item.id);
              }}
              title={`Remove ${title}`}
              className="pointer-events-auto w-6 h-6 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-md transition-colors"
            >
              <X size={13} />
            </button>
          </div>

          {/* Live Coordinates / Dimensions Pill during active drag or resize */}
          {showDimensionPill && (
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-40 px-2.5 py-1 rounded-full bg-gray-950/90 text-blue-300 border border-blue-500/40 text-[11px] font-mono whitespace-nowrap shadow-lg pointer-events-none">
              {isPrimaryDragging && selectedCount > 1
                ? `Moving ${selectedCount} widgets · x:${Math.round(renderedX)} y:${item.y}`
                : `x:${Math.round(renderedX)} y:${item.y} · ${Math.round(renderedWidth)}×${item.height}`}
            </div>
          )}

          {/* 4 Edge Resize Handles */}
          <div
            onPointerDown={startResize('n')}
            className="absolute -top-1 left-3 right-3 h-2 z-30 cursor-ns-resize"
          />
          <div
            onPointerDown={startResize('s')}
            className="absolute -bottom-1 left-3 right-3 h-2 z-30 cursor-ns-resize"
          />
          <div
            onPointerDown={startResize('w')}
            className="absolute top-3 bottom-3 -left-1 w-2 z-30 cursor-ew-resize"
          />
          <div
            onPointerDown={startResize('e')}
            className="absolute top-3 bottom-3 -right-1 w-2 z-30 cursor-ew-resize"
          />

          {/* 4 Corner Resize Handles */}
          <div
            onPointerDown={startResize('nw')}
            title="Resize"
            className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 z-30 cursor-nwse-resize rounded-sm bg-blue-500 border-2 border-white shadow opacity-80 group-hover:opacity-100"
          />
          <div
            onPointerDown={startResize('ne')}
            title="Resize"
            className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 z-30 cursor-nesw-resize rounded-sm bg-blue-500 border-2 border-white shadow opacity-80 group-hover:opacity-100"
          />
          <div
            onPointerDown={startResize('sw')}
            title="Resize"
            className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 z-30 cursor-nesw-resize rounded-sm bg-blue-500 border-2 border-white shadow opacity-80 group-hover:opacity-100"
          />
          <div
            onPointerDown={startResize('se')}
            title="Resize"
            className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 z-30 cursor-nwse-resize rounded-sm bg-blue-500 border-2 border-white shadow opacity-80 group-hover:opacity-100"
          />
        </>
      )}
    </div>
  );
};
