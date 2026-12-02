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
import { CalendarDays, X } from 'lucide-react-native';
import { useTheme } from '../../hooks/useTheme';
import { Text } from '../common/Text';
import { isValidCalendarDate } from '../../utils/dates';

export interface DateFieldProps {
  label?: string;
  /** YYYY-MM-DD, or '' when unset. */
  value: string;
  onChange: (isoDate: string) => void;
  placeholder?: string;
  error?: string;
  hint?: string;
  containerStyle?: object;
  /** When true and a date is set, shows a clear (x) affordance. */
  clearable?: boolean;
  minimumDate?: Date;
  maximumDate?: Date;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const parseIsoDate = (iso: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match || !isValidCalendarDate(iso)) return null;
  // Local-time constructor — avoids UTC off-by-one day shifts.
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

const toIsoDate = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatDisplay = (iso: string): string => {
  const d = parseIsoDate(iso);
  if (!d) return iso;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
};

/**
 * Date input backed by the native calendar picker.
 * Android opens the system date dialog; iOS shows a modal spinner
 * with Done/Cancel because the iOS picker is inline-only.
 */
export const DateField: React.FC<DateFieldProps> = ({
  label,
  value,
  onChange,
  placeholder = 'Select date',
  error,
  hint,
  containerStyle,
  clearable = false,
  minimumDate,
  maximumDate,
}) => {
  const { colors, spacing, borderRadius } = useTheme();
  const [pickerVisible, setPickerVisible] = useState(false);
  // iOS spinner edits a draft until Done; Android applies on selection.
  const [draft, setDraft] = useState<Date>(
    () => parseIsoDate(value) ?? new Date()
  );

  const openPicker = () => {
    const initial = parseIsoDate(value) ?? new Date();
    setDraft(initial);
    if (Platform.OS === 'android') {
      setPickerVisible(true);
    } else {
      setPickerVisible(true);
    }
  };

  const handleAndroidChange = (event: DateTimePickerEvent, selected?: Date) => {
    setPickerVisible(false);
    if (event.type === 'set' && selected) {
      onChange(toIsoDate(selected));
    }
  };

  const handleIosDone = () => {
    onChange(toIsoDate(draft));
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
        accessibilityLabel={label ?? 'Select date'}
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
        <CalendarDays size={18} color={colors.textMuted} />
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
            accessibilityLabel="Clear date"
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
          value={parseIsoDate(value) ?? new Date()}
          mode="date"
          display="default"
          onChange={handleAndroidChange}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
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
                  {label ?? 'Select date'}
                </Text>
                <TouchableOpacity onPress={handleIosDone}>
                  <Text variant="body" color="primary" weight="semiBold">
                    Done
                  </Text>
                </TouchableOpacity>
              </View>
              <DateTimePicker
                value={draft}
                mode="date"
                display="spinner"
                onChange={(_e, selected) => {
                  if (selected) setDraft(selected);
                }}
                minimumDate={minimumDate}
                maximumDate={maximumDate}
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
