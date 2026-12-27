import type { MouseEvent } from "react";
import { getBBoxCenter, type BBoxNorm, type Item } from "@smartlabels/shared";

interface InteractivePhotoCanvasProps {
  imageUrl: string;
  alt: string;
  items: Array<Item & { pinNumber: number }>;
  selectedItemId: string | null;
  onSelectItem: (itemId: string) => void;
  onDropManualPin: (bbox: BBoxNorm) => void;
  pendingPin?: BBoxNorm | null;
}

export function InteractivePhotoCanvas({
  imageUrl,
  alt,
  items,
  selectedItemId,
  onSelectItem,
  onDropManualPin,
  pendingPin,
}: InteractivePhotoCanvasProps) {
  const pinnedItems = items.filter((it): it is Item & { pinNumber: number; bbox: BBoxNorm } =>
    Boolean(it.bbox),
  );

  const handleSvgClick = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const normX = Math.max(0, Math.min(1000, Math.round(((event.clientX - rect.left) / rect.width) * 1000)));
    const normY = Math.max(0, Math.min(1000, Math.round(((event.clientY - rect.top) / rect.height) * 1000)));
    const half = 60;
    onDropManualPin({
      x1: Math.max(0, normX - half),
      y1: Math.max(0, normY - half),
      x2: Math.min(1000, normX + half),
      y2: Math.min(1000, normY + half),
    });
  };

  return (
    <div className="photo-stage">
      <img src={imageUrl} alt={alt} />
      <svg
        className="photo-overlay-svg"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        onClick={handleSvgClick}
        role="img"
        aria-label="Interactive container photo with item pins"
      >
        {/* Active bounding box illuminated when pin or list item is selected */}
        {pinnedItems.map((it) => {
          const isSelected = it.id === selectedItemId;
          if (!isSelected) return null;
          return (
            <rect
              key={`box-${it.id}`}
              x={it.bbox.x1}
              y={it.bbox.y1}
              width={it.bbox.x2 - it.bbox.x1}
              height={it.bbox.y2 - it.bbox.y1}
              rx={16}
              fill="rgba(195, 79, 43, 0.16)"
              stroke="#c34f2b"
              strokeWidth={6}
              pointerEvents="none"
            />
          );
        })}

        {/* Pending manual pin location */}
        {pendingPin && (() => {
          const { cx, cy } = getBBoxCenter(pendingPin);
          return (
            <g pointerEvents="none">
              <circle
                cx={cx}
                cy={cy}
                r={34}
                fill="rgba(39, 89, 102, 0.25)"
                stroke="#275966"
                strokeWidth={5}
                strokeDasharray="10 6"
              />
              <circle cx={cx} cy={cy} r={10} fill="#275966" />
            </g>
          );
        })()}

        {/* Numbered pins at each item's bounding box center */}
        {pinnedItems.map((it) => {
          const { cx, cy } = getBBoxCenter(it.bbox);
          const isSelected = it.id === selectedItemId;
          return (
            <g
              key={`pin-${it.id}`}
              style={{ cursor: "pointer" }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectItem(it.id);
              }}
            >
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 34 : 26}
                fill={isSelected ? "#c34f2b" : "rgba(25, 24, 22, 0.88)"}
                stroke="#ffffff"
                strokeWidth={5}
              />
              <text
                x={cx}
                y={cy + 9}
                textAnchor="middle"
                fill="#ffffff"
                fontFamily="IBM Plex Mono, monospace"
                fontSize={isSelected ? 26 : 22}
                fontWeight={700}
                pointerEvents="none"
              >
                {it.pinNumber}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
