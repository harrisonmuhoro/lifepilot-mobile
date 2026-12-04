import { useState } from 'react';
import {
  View,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Mail,
  Lock,
  User,
  Compass,
  PlayCircle,
  Eye,
  EyeOff,
} from 'lucide-react-native';
import { ScreenLayout } from '../../src/components/layout/ScreenLayout';
import { Text } from '../../src/components/common/Text';
import { Button } from '../../src/components/common/Button';
import { Card } from '../../src/components/common/Card';
import { FormInput } from '../../src/components/forms/FormInput';
import { useTheme } from '../../src/hooks/useTheme';
import {
  AccountSwitchConfirmationRequired,
  useAuthStore,
} from '../../src/stores/authStore';
import { promptAccountSwitchConfirmation } from '../../src/utils/accountSwitchPrompt';
import {
  registerSchema,
  RegisterFormData,
} from '../../src/schemas/authSchemas';
import { apiClient } from '../../src/services/api/apiClient';
import { ApiEndpoints } from '../../src/services/api/apiEndpoints';
import {
  AuthSessionResponse,
  toUserProfile,
} from '../../src/services/api/apiTypes';
import { secureStorage } from '../../src/services/storage/secureStorage';

export default function RegisterScreen() {
  const router = useRouter();
  const { colors, spacing } = useTheme();
  const login = useAuthStore((state) => state.login);
  const enterDemoMode = useAuthStore((state) => state.enterDemoMode);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirmation, setShowPasswordConfirmation] =
    useState(false);

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: '',
      email: '',
      password: '',
      passwordConfirmation: '',
    },
  });

  const onSubmit = async (
    data: RegisterFormData,
    confirmAccountSwitch = false
  ) => {
    setErrorMsg(null);
    try {
      const deviceId = await secureStorage.getDeviceId();
      const response = await apiClient.post<AuthSessionResponse>(
        ApiEndpoints.auth.register,
        {
          name: data.name,
          email: data.email,
          password: data.password,
          password_confirmation: data.passwordConfirmation,
          device_id: deviceId,
        }
      );

      const { user, access_token, refresh_token } = response.data;
      await login(access_token, toUserProfile(user), refresh_token, {
        confirmAccountSwitch,
      });
      router.replace('/(tabs)');
    } catch (err) {
      if (err instanceof AccountSwitchConfirmationRequired) {
        promptAccountSwitchConfirmation(
          err.summary,
          () => void onSubmit(data, true)
        );
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Registration server unreachable';
      setErrorMsg(
        `${msg}. Real registration requires a connected Laravel API backend. Use Development / Demo Mode below for offline access.`
      );
    }
  };

  const handleDemoAccess = async () => {
    setErrorMsg(null);
    try {
      await enterDemoMode();
      router.replace('/(tabs)');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to enter demo mode'
      );
    }
  };

  return (
    <ScreenLayout scrollable contentContainerStyle={styles.container}>
      <KeyboardAvoidingView
        style={{ flexGrow: 1, width: '100%', alignItems: 'center' }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.header, { marginVertical: spacing.xl }]}>
          <View
            style={[
              styles.logoContainer,
              { backgroundColor: colors.primary, marginBottom: spacing.md },
            ]}
          >
            <Compass size={32} color={colors.primaryContent} />
          </View>
          <Text variant="h1" weight="bold" align="center">
            Create Account
          </Text>
          <Text
            variant="bodySm"
            color="secondary"
            align="center"
            style={{ marginTop: 4 }}
          >
            Start operating with clarity and control
          </Text>
        </View>

        <Card variant="elevated" style={{ width: '100%', maxWidth: 420 }}>
          <Text variant="h2" weight="bold" style={{ marginBottom: spacing.xs }}>
            Production Registration
          </Text>
          <Text
            variant="caption"
            color="muted"
            style={{ marginBottom: spacing.lg }}
          >
            Requires connected Laravel API backend
          </Text>

          {errorMsg && (
            <View
              style={[
                styles.errorBanner,
                {
                  backgroundColor: colors.dangerSubtle,
                  marginBottom: spacing.md,
                },
              ]}
            >
              <Text variant="bodySm" color="danger">
                {errorMsg}
              </Text>
            </View>
          )}

          <Controller
            control={control}
            name="name"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormInput
                label="Full Name"
                placeholder="Harrison Muhoro"
                value={value}
                onBlur={onBlur}
                onChangeText={onChange}
                error={errors.name?.message}
                leftIcon={<User size={18} color={colors.textMuted} />}
              />
            )}
          />

          <Controller
            control={control}
            name="email"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormInput
                label="Email Address"
                placeholder="you@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                value={value}
                onBlur={onBlur}
                onChangeText={onChange}
                error={errors.email?.message}
                leftIcon={<Mail size={18} color={colors.textMuted} />}
              />
            )}
          />

          <Controller
            control={control}
            name="password"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormInput
                label="Password"
                placeholder="At least 8 characters"
                secureTextEntry={!showPassword}
                value={value}
                onBlur={onBlur}
                onChangeText={onChange}
                error={errors.password?.message}
                leftIcon={<Lock size={18} color={colors.textMuted} />}
                rightIcon={
                  <TouchableOpacity
                    onPress={() => setShowPassword((v) => !v)}
                    accessibilityRole="button"
                    accessibilityLabel={
                      showPassword ? 'Hide password' : 'Show password'
                    }
                    hitSlop={8}
                  >
                    {showPassword ? (
                      <EyeOff size={18} color={colors.textMuted} />
                    ) : (
                      <Eye size={18} color={colors.textMuted} />
                    )}
                  </TouchableOpacity>
                }
              />
            )}
          />

          <Controller
            control={control}
            name="passwordConfirmation"
            render={({ field: { onChange, onBlur, value } }) => (
              <FormInput
                label="Confirm Password"
                placeholder="Repeat password"
                secureTextEntry={!showPasswordConfirmation}
                value={value}
                onBlur={onBlur}
                onChangeText={onChange}
                error={errors.passwordConfirmation?.message}
                leftIcon={<Lock size={18} color={colors.textMuted} />}
                rightIcon={
                  <TouchableOpacity
                    onPress={() => setShowPasswordConfirmation((v) => !v)}
                    accessibilityRole="button"
                    accessibilityLabel={
                      showPasswordConfirmation
                        ? 'Hide password'
                        : 'Show password'
                    }
                    hitSlop={8}
                  >
                    {showPasswordConfirmation ? (
                      <EyeOff size={18} color={colors.textMuted} />
                    ) : (
                      <Eye size={18} color={colors.textMuted} />
                    )}
                  </TouchableOpacity>
                }
              />
            )}
          />

          <Button
            title="Create Account (Production API)"
            onPress={() => handleSubmit((data) => onSubmit(data))()}
            loading={isSubmitting}
            style={{ marginTop: spacing.sm }}
          />

          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => router.push('/(auth)/login')}
            style={{ marginTop: spacing.lg, alignItems: 'center' }}
          >
            <Text variant="bodySm" color="secondary">
              Already have an account?{' '}
              <Text variant="bodySm" color="primary" weight="semiBold">
                Sign in
              </Text>
            </Text>
          </TouchableOpacity>
        </Card>

        <View
          style={[
            styles.demoContainer,
            {
              borderColor: colors.borderSubtle,
              marginTop: spacing.xl,
              backgroundColor: colors.surfaceSubtle,
            },
          ]}
        >
          <View style={styles.demoTitleRow}>
            <PlayCircle size={18} color={colors.primary} />
            <Text
              variant="bodySm"
              weight="semiBold"
              color="primary"
              style={{ marginLeft: spacing.xs }}
            >
              Development / Demo Access
            </Text>
          </View>
          <Text
            variant="caption"
            color="secondary"
            align="center"
            style={{ marginTop: 4, marginBottom: spacing.md }}
          >
            Explore the application in isolated offline preview mode without an
            authentication server.
          </Text>
          <Button
            title="Enter Development / Demo Mode"
            variant="outline"
            onPress={handleDemoAccess}
          />
        </View>
      </KeyboardAvoidingView>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  header: {
    alignItems: 'center',
  },
  logoContainer: {
    width: 56,
    height: 56,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    padding: 12,
    borderRadius: 8,
  },
  demoContainer: {
    width: '100%',
    maxWidth: 420,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  demoTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
