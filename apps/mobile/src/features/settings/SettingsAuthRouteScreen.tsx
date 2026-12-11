import { useAuth, useSSO, useUser } from "@clerk/expo";
import { useHostedAuth } from "@clerk/expo/hosted-auth";
import { useSignIn } from "@clerk/expo/legacy";
import { useNavigation } from "@react-navigation/native";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { T3ConnectProfilePage } from "../cloud/T3ConnectProfilePage";

WebBrowser.maybeCompleteAuthSession();

type EmailAuthStage = "input" | "code";

function extractClerkErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "errors" in error) {
    const errors = (error as { errors?: Array<{ longMessage?: string; message?: string }> }).errors;
    const first = errors?.[0];
    if (first?.longMessage) return first.longMessage;
    if (first?.message) return first.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Authentication failed. Please try again.";
}

// Without cloud config the app has no entry point here and appLinking drops the deep link.
export function SettingsAuthRouteScreen() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsAuthRouteScreen /> : null;
}

function ConfiguredSettingsAuthRouteScreen() {
  const { isLoaded, isSignedIn, signOut } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [signingOut, setSigningOut] = useState(false);

  // Once signed in, stay on the profile view so signing out pops back instead of
  // flashing the sign-in form.
  const [hasBeenSignedIn, setHasBeenSignedIn] = useState(isSignedIn === true);
  if (isSignedIn && !hasBeenSignedIn) setHasBeenSignedIn(true);

  useEffect(() => {
    if (hasBeenSignedIn && isLoaded && isSignedIn === false) {
      navigation.goBack();
    }
  }, [hasBeenSignedIn, isLoaded, isSignedIn, navigation]);

  const handleClose = () => navigation.goBack();

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  if (!isLoaded) {
    return (
      <View
        className="flex-1 items-center justify-center bg-clerk-page"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <ActivityIndicator />
      </View>
    );
  }

  if (hasBeenSignedIn) {
    const email = user?.primaryEmailAddress?.emailAddress ?? "";
    const displayName = user?.fullName || email || "Signed in";

    return (
      <View
        collapsable={false}
        className="flex-1 bg-clerk-page"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <View className="flex-row items-center justify-between border-b border-clerk-border px-5 py-3.5">
          <View className="min-w-0 flex-1 pr-3">
            <Text className="text-base font-semibold text-clerk-foreground" numberOfLines={1}>
              T3 Connect
            </Text>
            <Text className="text-xs text-clerk-foreground-muted" numberOfLines={1}>
              {displayName}
            </Text>
          </View>
          <View className="flex-row items-center gap-4">
            <Pressable
              accessibilityRole="button"
              disabled={signingOut}
              onPress={() => void handleSignOut()}
              className="py-1 active:opacity-60 disabled:opacity-40"
            >
              <Text className="text-sm font-medium text-clerk-foreground-muted">
                {signingOut ? "Signing out..." : "Sign out"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={handleClose}
              className="py-1 active:opacity-60"
            >
              <Text className="text-sm font-semibold text-clerk-foreground">Done</Text>
            </Pressable>
          </View>
        </View>
        <T3ConnectProfilePage />
      </View>
    );
  }

  return <ClerkJsSignInScreen onClose={handleClose} />;
}

function ClerkJsSignInScreen(props: { readonly onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { startHostedAuth } = useHostedAuth();
  const { startSSOFlow } = useSSO();
  const { isLoaded: isSignInLoaded, signIn, setActive } = useSignIn();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [usePasswordMode, setUsePasswordMode] = useState(false);
  const [stage, setStage] = useState<EmailAuthStage>("input");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isBusy = busyAction !== null;

  const handleHostedAuth = async (mode: "signIn" | "signUp") => {
    if (isBusy) return;
    setErrorMessage(null);
    setBusyAction(`hosted-${mode}`);
    try {
      await startHostedAuth({ mode });
    } catch (error) {
      setErrorMessage(extractClerkErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleOAuth = async (strategy: "oauth_google" | "oauth_github" | "oauth_microsoft") => {
    if (isBusy) return;
    setErrorMessage(null);
    setBusyAction(strategy);
    try {
      const result = await startSSOFlow({ strategy });
      if (result.createdSessionId && result.setActive) {
        await result.setActive({ session: result.createdSessionId });
      }
    } catch (error) {
      setErrorMessage(extractClerkErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmailSubmit = async () => {
    if (isBusy || !isSignInLoaded || !signIn || !setActive) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMessage("Please enter your email address.");
      return;
    }

    setErrorMessage(null);
    setBusyAction("email");
    try {
      if (usePasswordMode) {
        if (!password) {
          setErrorMessage("Please enter your password.");
          return;
        }
        const attempt = await signIn.create({
          identifier: trimmedEmail,
          password,
        });
        if (attempt.status === "complete" && attempt.createdSessionId) {
          await setActive({ session: attempt.createdSessionId });
          return;
        }
        setErrorMessage(
          `Additional verification required (${attempt.status ?? "unknown"}). Try "Sign in in Browser".`,
        );
        return;
      }

      const attempt = await signIn.create({ identifier: trimmedEmail });
      if (attempt.status === "complete" && attempt.createdSessionId) {
        await setActive({ session: attempt.createdSessionId });
        return;
      }

      const emailCodeFactor = attempt.supportedFirstFactors?.find(
        (factor) => factor.strategy === "email_code" && "emailAddressId" in factor,
      );
      if (emailCodeFactor && "emailAddressId" in emailCodeFactor) {
        await signIn.prepareFirstFactor({
          strategy: "email_code",
          emailAddressId: emailCodeFactor.emailAddressId,
        });
        setStage("code");
        return;
      }

      setErrorMessage(
        'Email code sign-in is not available for this account. Try Password or "Sign in in Browser".',
      );
    } catch (error) {
      setErrorMessage(extractClerkErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyCode = async () => {
    if (isBusy || !isSignInLoaded || !signIn || !setActive) return;
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      setErrorMessage("Please enter the verification code sent to your email.");
      return;
    }

    setErrorMessage(null);
    setBusyAction("verify");
    try {
      const attempt = await signIn.attemptFirstFactor({
        strategy: "email_code",
        code: trimmedCode,
      });
      if (attempt.status === "complete" && attempt.createdSessionId) {
        await setActive({ session: attempt.createdSessionId });
        return;
      }
      setErrorMessage(
        `Additional verification required (${attempt.status ?? "unknown"}). Try "Sign in in Browser".`,
      );
    } catch (error) {
      setErrorMessage(extractClerkErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      className="flex-1 bg-clerk-page"
      style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
    >
      <View className="flex-row items-center justify-between border-b border-clerk-border px-5 py-3.5">
        <Text className="text-base font-semibold text-clerk-foreground">Sign in to T3 Connect</Text>
        <Pressable
          accessibilityRole="button"
          onPress={props.onClose}
          className="py-1 active:opacity-60"
        >
          <Text className="text-sm font-semibold text-clerk-foreground">Close</Text>
        </Pressable>
      </View>

      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-5 px-5 py-6"
        keyboardShouldPersistTaps="handled"
      >
        <Text className="text-sm leading-relaxed text-clerk-foreground-muted">
          Sign in with your T3 account to access your linked servers remotely via T3 Connect.
        </Text>

        {errorMessage ? (
          <View className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3">
            <Text className="text-sm text-red-400">{errorMessage}</Text>
          </View>
        ) : null}

        <View className="gap-2.5">
          <Pressable
            accessibilityRole="button"
            disabled={isBusy}
            onPress={() => void handleHostedAuth("signIn")}
            className="items-center rounded-xl bg-clerk-foreground px-4 py-3.5 active:opacity-80 disabled:opacity-50"
          >
            <Text className="text-base font-semibold text-clerk-page">
              {busyAction === "hosted-signIn" ? "Opening browser..." : "Sign in in Browser"}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            disabled={isBusy}
            onPress={() => void handleHostedAuth("signUp")}
            className="items-center rounded-xl border border-clerk-border px-4 py-3 active:opacity-70 disabled:opacity-50"
          >
            <Text className="text-sm font-medium text-clerk-foreground">
              {busyAction === "hosted-signUp" ? "Opening browser..." : "Create T3 Account"}
            </Text>
          </Pressable>
        </View>

        <View className="flex-row items-center gap-3">
          <View className="h-px flex-1 bg-clerk-border" />
          <Text className="text-xs text-clerk-foreground-muted">OR CONTINUE WITH</Text>
          <View className="h-px flex-1 bg-clerk-border" />
        </View>

        <View className="flex-row gap-2.5">
          <Pressable
            accessibilityRole="button"
            disabled={isBusy}
            onPress={() => void handleOAuth("oauth_google")}
            className="flex-1 items-center rounded-xl border border-clerk-border px-3 py-3 active:opacity-70 disabled:opacity-50"
          >
            <Text className="text-sm font-medium text-clerk-foreground">
              {busyAction === "oauth_google" ? "..." : "Google"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={isBusy}
            onPress={() => void handleOAuth("oauth_github")}
            className="flex-1 items-center rounded-xl border border-clerk-border px-3 py-3 active:opacity-70 disabled:opacity-50"
          >
            <Text className="text-sm font-medium text-clerk-foreground">
              {busyAction === "oauth_github" ? "..." : "GitHub"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={isBusy}
            onPress={() => void handleOAuth("oauth_microsoft")}
            className="flex-1 items-center rounded-xl border border-clerk-border px-3 py-3 active:opacity-70 disabled:opacity-50"
          >
            <Text className="text-sm font-medium text-clerk-foreground">
              {busyAction === "oauth_microsoft" ? "..." : "Microsoft"}
            </Text>
          </Pressable>
        </View>

        <View className="flex-row items-center gap-3">
          <View className="h-px flex-1 bg-clerk-border" />
          <Text className="text-xs text-clerk-foreground-muted">OR EMAIL</Text>
          <View className="h-px flex-1 bg-clerk-border" />
        </View>

        {stage === "input" ? (
          <View className="gap-3">
            <TextInput
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              editable={!isBusy}
              keyboardType="email-address"
              placeholder="Email address"
              placeholderTextColor="#888888"
              value={email}
              onChangeText={setEmail}
              className="rounded-xl border border-clerk-border px-4 py-3 text-base text-clerk-foreground"
            />
            {usePasswordMode ? (
              <TextInput
                autoCapitalize="none"
                autoComplete="password"
                autoCorrect={false}
                editable={!isBusy}
                placeholder="Password"
                placeholderTextColor="#888888"
                secureTextEntry
                value={password}
                onChangeText={setPassword}
                className="rounded-xl border border-clerk-border px-4 py-3 text-base text-clerk-foreground"
              />
            ) : null}

            <Pressable
              accessibilityRole="button"
              disabled={isBusy || !isSignInLoaded}
              onPress={() => void handleEmailSubmit()}
              className="items-center rounded-xl border border-clerk-border px-4 py-3.5 active:opacity-70 disabled:opacity-50"
            >
              <Text className="text-sm font-semibold text-clerk-foreground">
                {busyAction === "email"
                  ? "Submitting..."
                  : usePasswordMode
                    ? "Sign in with Password"
                    : "Send Email Code"}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              disabled={isBusy}
              onPress={() => {
                setErrorMessage(null);
                setUsePasswordMode((prev) => !prev);
              }}
              className="items-center py-1 active:opacity-60"
            >
              <Text className="text-xs text-clerk-foreground-muted">
                {usePasswordMode ? "Use email verification code instead" : "Use password instead"}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View className="gap-3">
            <Text className="text-sm text-clerk-foreground-muted">
              Enter the verification code sent to {email.trim()}.
            </Text>
            <TextInput
              autoCapitalize="none"
              autoComplete="one-time-code"
              autoCorrect={false}
              editable={!isBusy}
              keyboardType="number-pad"
              placeholder="6-digit code"
              placeholderTextColor="#888888"
              value={code}
              onChangeText={setCode}
              className="rounded-xl border border-clerk-border px-4 py-3 text-base text-clerk-foreground"
            />
            <Pressable
              accessibilityRole="button"
              disabled={isBusy || !isSignInLoaded}
              onPress={() => void handleVerifyCode()}
              className="items-center rounded-xl bg-clerk-foreground px-4 py-3.5 active:opacity-80 disabled:opacity-50"
            >
              <Text className="text-base font-semibold text-clerk-page">
                {busyAction === "verify" ? "Verifying..." : "Verify Code"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={isBusy}
              onPress={() => {
                setErrorMessage(null);
                setCode("");
                setStage("input");
              }}
              className="items-center py-1 active:opacity-60"
            >
              <Text className="text-xs text-clerk-foreground-muted">Back to email</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
