import { Alert } from 'react-native';
import {
  localDataLossWarning,
  type LocalDataSummary,
} from '../services/sync/localData';

/**
 * D7 confirmation dialog for account switches that would destroy local
 * data. Cancel preserves everything; confirm retries login with
 * `confirmAccountSwitch: true`.
 */
export const promptAccountSwitchConfirmation = (
  summary: LocalDataSummary | null,
  onConfirm: () => void
): void => {
  const detail = summary
    ? localDataLossWarning(summary)
    : 'Local data could not be inspected. Switching accounts may permanently delete data on this device.';
  Alert.alert(
    'Switch account?',
    `This device has data from a different account.\n\n${detail}`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Switch account', style: 'destructive', onPress: onConfirm },
    ]
  );
};
