import { router } from "expo-router";
import { Pressable, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";

import { useAuth } from "@/auth";
import { colors, ui } from "@/ui";

/** True when the message is a Quantivo API / session outage that needs a fresh OTP sign-in. */
export function needsQuantivoSignIn(message: string | null | undefined): boolean {
  if (!message) {
    return false;
  }
  const text = message.toLowerCase();
  return (
    text.includes("could not be reached") ||
    text.includes("can't reach quantivo") ||
    text.includes("session is still saved") ||
    text.includes("not authenticated") ||
    text.includes("authentication required")
  );
}

/** Opens the phone OTP sign-in screen after clearing the local session. */
export function SignInLink({
  label = "Sign in",
  style,
}: {
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { goToSignIn } = useAuth();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      style={[{ marginTop: 8, alignSelf: "flex-start" }, style]}
      onPress={() => {
        void goToSignIn().then(() => router.replace("/"));
      }}
    >
      <Text style={[ui.ghostText, { color: colors.accent, textDecorationLine: "underline" }]}>{label}</Text>
    </Pressable>
  );
}

/** Error text plus a Sign in link when the message is a Quantivo session/outage problem. */
export function ErrorWithSignIn({
  message,
  textStyle,
}: {
  message: string;
  textStyle?: StyleProp<TextStyle>;
}) {
  return (
    <View>
      <Text style={[ui.error, textStyle]}>{message}</Text>
      {needsQuantivoSignIn(message) ? <SignInLink /> : null}
    </View>
  );
}
