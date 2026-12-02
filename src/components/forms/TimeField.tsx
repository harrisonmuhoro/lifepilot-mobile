import React, { useState } from 'react';
import {
  Modal,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { Clock, X } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';

export interface TimeFieldProps {
  label?: string;
  /** HH:MM (24-hour), or '' when unset. */
  value: string;
  onChange: (hhmm: string) => void;
  placeholder?: string;
  error?: string;
  hint?: string;
  containerStyle?: object;
  /** When true and a time is set, shows a clear (x) affordance. */
  clearable?: boolean;
}

const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

const parseTime = (hhmm: string): Date => {
  const match = TIME_REGEX.exec(hhmm);
  const d = new Date();
  if (match) {
    d.setHours(Number(match[1]), Number(match[2]), 0, 0);
  }
  return d;
};

const toHhmm = (d: Date): string =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

const formatDisplay = (hhmm: string): string => {
  const match = TIME_REGEX.exec(hhmm);
  if (!match) return hhmm;
  const hours = Number(match[1]);
  const minutes = match[2];
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}:${minutes} ${suffix}`;
};

/**
 * Time input backed by the native picker.
 * Android opens the system time dialog; iOS shows a modal spinner
 * with Done/Cancel because the iOS picker is inline-only.
 */
export const TimeField: React.FC<TimeFieldProps> = ({
  label,
  value,
  onChange,
  placeholder = 'Select time',
  error,
  hint,
  containerStyle,
  clearable = false,
}) => {
  const { colors, spacing, borderRadius } = useTheme();
  const [pickerVisible, setPickerVisible] = useState(false);
  const [draft, setDraft] = useState<Date>(() => parseTime(value));

  const openPicker = () => {
    setDraft(parseTime(value));
    setPickerVisible(true);
  };

  const handleAndroidChange = (event: DateTimePickerEvent, selected?: Date) => {
    setPickerVisible(false);
    if (event.type === 'set' && selected) {
      onChange(toHhmm(selected));
    }
  };

  const handleIosDone = () => {
    onChange(toHhmm(draft));
    setPickerVisible(false);
  };

  const borderColor = error ? colors.danger : colors.border;

  return (
    <View style={[styles.container, containerStyle]}>
      {label && (
        <Text
          variant="bodySm"
          weight="medium"
          style={{ marginBottom: spacing.xs }}
        >
          {label}
        </Text>
      )}
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={openPicker}
        accessibilityRole="button"
        accessibilityLabel={label ?? 'Select time'}
        style={[
          styles.field,
          {
            backgroundColor: colors.surface,
            borderColor,
            borderRadius: borderRadius.md,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.md,
          },
        ]}
      >
        <Clock size={18} color={colors.textMuted} />
        <Text
          variant="body"
          style={{
            flex: 1,
            marginLeft: spacing.sm,
            color: value ? colors.textPrimary : colors.textMuted,
          }}
        >
          {value ? formatDisplay(value) : placeholder}
        </Text>
        {clearable && value !== '' && (
          <TouchableOpacity
            onPress={() => onChange('')}
            accessibilityRole="button"
            accessibilityLabel="Clear time"
            hitSlop={8}
          >
            <X size={18} color={colors.textMuted} />
          </TouchableOpacity>
        )}
      </TouchableOpacity>
      {error ? (
        <Text
          variant="caption"
          color="danger"
          style={{ marginTop: spacing.xs }}
        >
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" color="muted" style={{ marginTop: spacing.xs }}>
          {hint}
        </Text>
      ) : null}

      {Platform.OS === 'android' && pickerVisible && (
        <DateTimePicker
          value={parseTime(value)}
          mode="time"
          display="default"
          onChange={handleAndroidChange}
          is24Hour
        />
      )}

      {Platform.OS === 'ios' && (
        <Modal
          visible={pickerVisible}
          transparent
          animationType="slide"
          onRequestClose={() => setPickerVisible(false)}
        >
          <View style={styles.iosBackdrop}>
            <View
              style={[
                styles.iosSheet,
                {
                  backgroundColor: colors.surface,
                  borderRadius: borderRadius.lg,
                },
              ]}
            >
              <View style={styles.iosHeader}>
                <TouchableOpacity onPress={() => setPickerVisible(false)}>
                  <Text variant="body" color="secondary">
                    Cancel
                  </Text>
                </TouchableOpacity>
                <Text variant="body" weight="semiBold">
                  {label ?? 'Select time'}
                </Text>
                <TouchableOpacity onPress={handleIosDone}>
                  <Text variant="body" color="primary" weight="semiBold">
                    Done
                  </Text>
                </TouchableOpacity>
              </View>
              <DateTimePicker
                value={draft}
                mode="time"
                display="spinner"
                onChange={(_e, selected) => {
                  if (selected) setDraft(selected);
                }}
                style={styles.iosPicker}
              />
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    marginBottom: 16,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  iosBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  iosSheet: {
    paddingBottom: 24,
  },
  iosHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iosPicker: {
    alignSelf: 'center',
  },
});
