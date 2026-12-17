import { router, usePathname } from "expo-router";
import { useEffect, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/auth";
import { useLinks } from "@/links";
import { SoundMark, toggleMuted, unlockSound, useSound } from "@/sound";
import { useTheme } from "@/theme";
import { colors, ui } from "@/ui";

type Item = {
  href: string;
  label: string;
  current: (path: string) => boolean;
};

const tabs: Item[] = [
  { href: "/signals", label: "Home", current: (path) => path === "/signals" },
  { href: "/watchlist", label: "Watchlist", current: (path) => path.startsWith("/watchlist") },
  { href: "/scanners", label: "Scanners", current: (path) => path.startsWith("/scanners") },
  { href: "/orders", label: "Orders", current: (path) => path.startsWith("/orders") },
  {
    href: "/account",
    label: "Account",
    current: (path) => path.startsWith("/account") || path.startsWith("/settings") || path.startsWith("/admin"),
  },
];

export function AppShell({
  title,
  heading,
  children,
  onBack,
}: {
  title: string;
  heading?: ReactNode;
  children: ReactNode;
  onBack?: () => void;
}) {
  const { userId, goToSignIn } = useAuth();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const sound = useSound();
  const theme = useTheme();
  const links = useLinks(Boolean(userId));
  const showTabs = Boolean(userId) && !path.startsWith("/signals/");
  const bannerBg =
    links.light === "amber"
      ? theme.resolved === "dark"
        ? "#2e2818"
        : "#F3E6C8"
      : theme.resolved === "dark"
        ? "#321818"
        : "#F6E4E1";

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const unlock = () => unlockSound();
    document.addEventListener("pointerdown", unlock);
    return () => document.removeEventListener("pointerdown", unlock);
  }, []);

  function go(href: string) {
    if (path !== href) {
      router.replace(href);
    }
  }

  async function openSignIn() {
    links.close();
    await goToSignIn();
    router.replace("/");
  }

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: colors.paper }}
      edges={showTabs ? ["top", "left", "right"] : ["top", "left", "right", "bottom"]}
    >
      <View style={heading ? { backgroundColor: colors.paper, borderBottomWidth: 1, borderBottomColor: colors.line } : undefined}>
      <View style={[ui.bar, heading ? { borderBottomWidth: 0 } : null]}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" style={ui.menuButton} onPress={onBack}>
            <BackMark />
          </Pressable>
        ) : null}
        {heading ? (
          <View style={{ flex: 1 }} />
        ) : (
          <Text style={[ui.barTitle, onBack ? null : { paddingLeft: 8 }]} numberOfLines={1}>
            {title}
          </Text>
        )}
        {userId && links.shown ? (
          <Pressable
            nativeID="live-link"
            accessibilityRole="button"
            accessibilityLabel={`${links.word}. ${links.detail}`}
            accessibilityState={{ expanded: links.open }}
            style={ui.liveButton}
            onPress={links.toggle}
          >
            <View
              style={{
                width: 12,
                height: 12,
                borderRadius: 6,
                backgroundColor: links.light === "green" ? colors.buy : links.light === "amber" ? "#B86E00" : colors.sell,
              }}
            />
            <Text style={ui.liveWord}>{links.word}</Text>
          </Pressable>
        ) : null}
        {userId ? (
          <Pressable
            nativeID="mute-all"
            accessibilityRole="button"
            accessibilityLabel={sound.muted ? "Unmute all sounds" : "Mute all sounds"}
            accessibilityState={{ checked: sound.muted }}
            style={ui.menuButton}
            onPress={() => {
              unlockSound();
              toggleMuted();
            }}
          >
            <SoundMark muted={sound.muted} />
          </Pressable>
        ) : null}
      </View>
      {heading ? <View style={{ paddingLeft: 16, paddingRight: 8, paddingBottom: 4 }}>{heading}</View> : null}
      </View>
      {links.shown && links.banners.length > 0 ? (
        <View
          style={[
            ui.liveStrip,
            { backgroundColor: bannerBg },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={links.banners.join(" ")}
            onPress={links.toggle}
          >
            {links.banners.map((line) => (
              <Text key={line} style={ui.liveStripText}>
                {line}
              </Text>
            ))}
          </Pressable>
          {links.phoneUnreachable ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Sign in"
              style={{ marginTop: 8, alignSelf: "flex-start" }}
              onPress={() => {
                void openSignIn();
              }}
            >
              <Text style={[ui.liveStripText, { fontWeight: "800", textDecorationLine: "underline" }]}>
                Sign in
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {links.open ? (
        <View style={ui.liveSheet}>
          {links.links.map((line) => (
            <View key={line.code} style={ui.liveRow}>
              <Text style={ui.rowTitle}>
                {line.name} · {line.word}
              </Text>
              <Text style={ui.meta}>{line.detail}</Text>
            </View>
          ))}
          {links.phoneUnreachable ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Sign in"
              style={{ marginTop: 12 }}
              onPress={() => {
                void openSignIn();
              }}
            >
              <Text style={[ui.rowTitle, { color: colors.accent, textDecorationLine: "underline" }]}>
                Sign in
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View style={{ flex: 1 }}>{children}</View>
      {showTabs ? (
        <View
          accessibilityRole="tablist"
          style={[ui.tabBar, { paddingBottom: Math.max(insets.bottom, 6) }]}
        >
          {tabs.map((item) => {
            const current = item.current(path);
            return (
              <Pressable
                key={item.href}
                accessibilityRole="tab"
                accessibilityState={{ selected: current }}
                style={ui.tabBarItem}
                onPress={() => go(item.href)}
              >
                <TabMark href={item.href} color={current ? colors.accent : colors.secondary} />
                <Text style={current ? ui.tabBarTextOn : ui.tabBarText}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function BackMark() {
  return (
    <View style={{ width: 24, height: 24, justifyContent: "center" }}>
      <View style={[stroke, { position: "absolute", width: 16, left: 4 }]} />
      <View
        style={{
          width: 10,
          height: 10,
          borderLeftWidth: 2,
          borderBottomWidth: 2,
          borderColor: colors.ink,
          transform: [{ rotate: "45deg" }],
          marginLeft: 2,
        }}
      />
    </View>
  );
}

const stroke = {
  height: 2,
  borderRadius: 1,
  backgroundColor: colors.ink,
};

const markBox = { width: 22, height: 22 };

function TabMark({ href, color }: { href: string; color: string }) {
  if (href === "/watchlist") {
    return <WatchMark color={color} />;
  }
  if (href === "/scanners") {
    return <ScanMark color={color} />;
  }
  if (href === "/orders") {
    return <OrdersMark color={color} />;
  }
  if (href === "/account") {
    return <AccountMark color={color} />;
  }
  return <HomeMark color={color} />;
}

function HomeMark({ color }: { color: string }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no" style={markBox}>
      <View
        style={{
          position: "absolute",
          top: 1,
          left: 3,
          width: 16,
          height: 16,
          borderLeftWidth: 2,
          borderTopWidth: 2,
          borderColor: color,
          borderTopLeftRadius: 2,
          transform: [{ rotate: "45deg" }],
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 5,
          bottom: 1,
          width: 12,
          height: 9,
          borderLeftWidth: 2,
          borderRightWidth: 2,
          borderBottomWidth: 2,
          borderColor: color,
          backgroundColor: colors.card,
        }}
      />
    </View>
  );
}

function ScanMark({ color }: { color: string }) {
  const arc = {
    position: "absolute" as const,
    borderTopWidth: 2,
    borderRightWidth: 2,
    borderBottomWidth: 2,
    borderColor: color,
  };
  return (
    <View accessibilityElementsHidden importantForAccessibility="no" style={markBox}>
      <View
        style={{
          position: "absolute",
          left: 2,
          top: 9,
          width: 4,
          height: 4,
          borderRadius: 2,
          backgroundColor: color,
        }}
      />
      <View style={{ ...arc, left: 6, top: 6, width: 7, height: 10, borderTopRightRadius: 7, borderBottomRightRadius: 7 }} />
      <View style={{ ...arc, left: 10, top: 3, width: 9, height: 16, borderTopRightRadius: 9, borderBottomRightRadius: 9 }} />
    </View>
  );
}

function WatchMark({ color }: { color: string }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no" style={markBox}>
      <View
        style={{
          position: "absolute",
          top: 1,
          left: 7,
          width: 8,
          height: 8,
          borderRadius: 4,
          borderWidth: 2,
          borderColor: color,
        }}
      />
      <View
        style={{
          position: "absolute",
          top: 8,
          left: 10,
          width: 2,
          height: 12,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

function OrdersMark({ color }: { color: string }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[markBox, { alignItems: "center", justifyContent: "center" }]}
    >
      <View
        style={{
          width: 14,
          height: 17,
          borderWidth: 2,
          borderColor: color,
          borderRadius: 2,
          paddingTop: 3,
          paddingHorizontal: 2,
          gap: 2,
        }}
      >
        <View style={{ height: 2, borderRadius: 1, backgroundColor: color }} />
        <View style={{ height: 2, borderRadius: 1, backgroundColor: color }} />
        <View style={{ height: 2, width: 6, borderRadius: 1, backgroundColor: color }} />
      </View>
    </View>
  );
}

function AccountMark({ color }: { color: string }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[markBox, { alignItems: "center", justifyContent: "flex-end" }]}
    >
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          borderWidth: 2,
          borderColor: color,
          marginBottom: 2,
        }}
      />
      <View
        style={{
          width: 16,
          height: 7,
          borderTopLeftRadius: 8,
          borderTopRightRadius: 8,
          borderWidth: 2,
          borderBottomWidth: 0,
          borderColor: color,
        }}
      />
    </View>
  );
}
