import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '../../hooks/useTheme';

export interface SavingsProgressBarProps {
  /** Integer-derived percentage; may exceed 100 when oversaved. */
  percent: number;
  /** True when saved >= target — switches to the success color. */
  reached?: boolean;
}

/**
 * Visual progress bar for a savings target. The fill caps at 100%
 * visually while the caller's percentage label stays accurate beyond
 * it (e.g. 106% complete still shows a full bar).
 */
export const SavingsProgressBar: React.FC<SavingsProgressBarProps> = ({
  percent,
  reached = false,
}) => {
  const { colors, borderRadius } = useTheme();
  const fillFraction = Math.min(Math.max(percent, 0), 100) / 100;

  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: colors.surfaceSubtle,
          borderRadius: borderRadius.full,
        },
      ]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.min(percent, 100) }}
    >
      <View
        style={[
          styles.fill,
          {
            backgroundColor: reached ? colors.success : colors.primary,
            borderRadius: borderRadius.full,
            width: `${Math.max(fillFraction * 100, percent > 0 ? 2 : 0)}%`,
          },
        ]}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  track: {
    height: 6,
    width: '100%',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
  },
});
