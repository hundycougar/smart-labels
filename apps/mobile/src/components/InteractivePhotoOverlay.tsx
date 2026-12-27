import { useState } from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import Svg, { Circle, G, Rect, Text as SvgText } from "react-native-svg";
import { getBBoxCenter, type BBoxNorm, type Item } from "@smartlabels/shared";
import { colors } from "../lib/theme";

interface InteractivePhotoOverlayProps {
  imageUrl: string;
  items: Array<Item & { pinNumber: number }>;
  selectedItemId: string | null;
  pendingPin?: BBoxNorm | null;
  onSelectItem: (itemId: string) => void;
  onDropManualPin: (bbox: BBoxNorm) => void;
}

export function InteractivePhotoOverlay({
  imageUrl,
  items,
  selectedItemId,
  pendingPin,
  onSelectItem,
  onDropManualPin,
}: InteractivePhotoOverlayProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });

  const pinnedItems = items.filter((it): it is Item & { pinNumber: number; bbox: BBoxNorm } =>
    Boolean(it.bbox),
  );

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ width, height });
  };

  const handlePress = (e: GestureResponderEvent) => {
    if (size.width <= 0 || size.height <= 0) return;
    const { locationX, locationY } = e.nativeEvent;
    const normX = Math.max(0, Math.min(1000, Math.round((locationX / size.width) * 1000)));
    const normY = Math.max(0, Math.min(1000, Math.round((locationY / size.height) * 1000)));

    // Hit-test existing pins first
    for (const it of pinnedItems) {
      const { cx, cy } = getBBoxCenter(it.bbox);
      const dx = cx - normX;
      const dy = cy - normY;
      if (Math.sqrt(dx * dx + dy * dy) <= 68) {
        onSelectItem(it.id);
        return;
      }
    }

    const half = 60;
    onDropManualPin({
      x1: Math.max(0, normX - half),
      y1: Math.max(0, normY - half),
      x2: Math.min(1000, normX + half),
      y2: Math.min(1000, normY + half),
    });
  };

  return (
    <Pressable style={styles.frame} onLayout={handleLayout} onPress={handlePress}>
      <Image source={{ uri: imageUrl }} style={styles.image} resizeMode="cover" />
      {size.width > 0 && size.height > 0 && (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Svg width={size.width} height={size.height} viewBox="0 0 1000 1000" preserveAspectRatio="none">
            {pinnedItems.map((it) => {
              if (it.id !== selectedItemId) return null;
              return (
                <Rect
                  key={`box-${it.id}`}
                  x={it.bbox.x1}
                  y={it.bbox.y1}
                  width={it.bbox.x2 - it.bbox.x1}
                  height={it.bbox.y2 - it.bbox.y1}
                  rx={16}
                  fill="rgba(195, 79, 43, 0.18)"
                  stroke={colors.accent}
                  strokeWidth={6}
                />
              );
            })}

            {pendingPin && (() => {
              const { cx, cy } = getBBoxCenter(pendingPin);
              return (
                <G>
                  <Circle
                    cx={cx}
                    cy={cy}
                    r={34}
                    fill="rgba(39, 89, 102, 0.25)"
                    stroke={colors.teal}
                    strokeWidth={5}
                  />
                  <Circle cx={cx} cy={cy} r={10} fill={colors.teal} />
                </G>
              );
            })()}

            {pinnedItems.map((it) => {
              const { cx, cy } = getBBoxCenter(it.bbox);
              const isSelected = it.id === selectedItemId;
              return (
                <G key={`pin-${it.id}`}>
                  <Circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 34 : 26}
                    fill={isSelected ? colors.accent : "rgba(25, 24, 22, 0.88)"}
                    stroke="#ffffff"
                    strokeWidth={5}
                  />
                  <SvgText
                    x={cx}
                    y={cy + 9}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize={isSelected ? 26 : 22}
                    fontWeight="bold"
                  >
                    {String(it.pinNumber)}
                  </SvgText>
                </G>
              );
            })}
          </Svg>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: "100%",
    aspectRatio: 3 / 2,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#e5dfd3",
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  image: {
    width: "100%",
    height: "100%",
  },
});
