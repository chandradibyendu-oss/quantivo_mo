import { useEffect, useRef } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";

import { colors } from "@/ui";

type Props = {
  url: string | null;
  returnTo: string;
  onClose: () => void;
  onDone: () => void;
};

function authFinished(nextUrl: string, returnTo: string): boolean {
  const target = nextUrl.trim();
  if (!target) {
    return false;
  }
  if (returnTo && (target === returnTo || target.startsWith(`${returnTo}?`) || target.startsWith(`${returnTo}#`))) {
    return true;
  }
  if (target.startsWith("quantivo://") || target.startsWith("exp://") || target.startsWith("exps://")) {
    return true;
  }
  return false;
}

export function FyersAuthSheet({ url, returnTo, onClose, onDone }: Props) {
  const settled = useRef(false);

  useEffect(() => {
    settled.current = false;
  }, [url]);

  if (!url) {
    return null;
  }

  function complete() {
    if (settled.current) {
      return;
    }
    settled.current = true;
    onDone();
  }

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.shell}>
        <View style={styles.bar}>
          <Text style={styles.title}>Fyers sign-in</Text>
          <Pressable onPress={onClose} hitSlop={12}>
            <Text style={styles.close}>Close</Text>
          </Pressable>
        </View>
        <WebView
          source={{ uri: url }}
          style={styles.web}
          incognito
          sharedCookiesEnabled={false}
          thirdPartyCookiesEnabled
          setSupportMultipleWindows={false}
          startInLoadingState
          onShouldStartLoadWithRequest={(request) => {
            if (!authFinished(request.url, returnTo)) {
              return true;
            }
            complete();
            return false;
          }}
          onNavigationStateChange={(nav) => {
            if (authFinished(nav.url, returnTo)) {
              complete();
            }
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  bar: {
    minHeight: 52,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.card,
  },
  title: {
    fontSize: 18,
    fontWeight: "800",
    color: colors.ink,
  },
  close: {
    fontSize: 17,
    fontWeight: "700",
    color: colors.accent,
  },
  web: {
    flex: 1,
    backgroundColor: colors.card,
  },
});
