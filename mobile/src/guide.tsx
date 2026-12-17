import { Text, View } from "react-native";

import { useTheme } from "@/theme";

const lightTones: Record<string, { bg: string; ink: string }> = {
  waiting: { bg: "#e7f6ee", ink: "#16804A" },
  checking: { bg: "#e7e0d2", ink: "#3a4450" },
  caution: { bg: "#f6ecd4", ink: "#6d4e12" },
  not_valid: { bg: "#e7e0d2", ink: "#3a4450" },
  entry: { bg: "#d3eadc", ink: "#0d5c48" },
  t1_trail: { bg: "#e5f2ea", ink: "#0b6a34" },
  t2_trail: { bg: "#e5f2ea", ink: "#0b6a34" },
  trail: { bg: "#e5f2ea", ink: "#0b6a34" },
  final: { bg: "#e7f6ee", ink: "#0b6a34" },
  open: { bg: "#e7f6ee", ink: "#16804A" },
  stop: { bg: "#f8e6e4", ink: "#9c1d1d" },
  window_over: { bg: "#e7e0d2", ink: "#3a4450" },
  stale: { bg: "#f6ecd4", ink: "#6d4e12" },
  expired: { bg: "#E8E1D4", ink: "#626B78" },
  no_symbol: { bg: "#fffdf8", ink: "#1c2430" },
};

const darkTones: Record<string, { bg: string; ink: string }> = {
  waiting: { bg: "#1a2e24", ink: "#5dba84" },
  checking: { bg: "#2a2620", ink: "#b7ad9e" },
  caution: { bg: "#2e2818", ink: "#e0c07a" },
  not_valid: { bg: "#2a2620", ink: "#b7ad9e" },
  entry: { bg: "#1a3228", ink: "#3d9b7a" },
  t1_trail: { bg: "#1a2e24", ink: "#5dba84" },
  t2_trail: { bg: "#1a2e24", ink: "#5dba84" },
  trail: { bg: "#1a2e24", ink: "#5dba84" },
  final: { bg: "#1a2e24", ink: "#5dba84" },
  open: { bg: "#1a2e24", ink: "#5dba84" },
  stop: { bg: "#321818", ink: "#e07a7a" },
  window_over: { bg: "#2a2620", ink: "#b7ad9e" },
  stale: { bg: "#2e2818", ink: "#e0c07a" },
  expired: { bg: "#2a2620", ink: "#c9bfb0" },
  no_symbol: { bg: "#1c1914", ink: "#f3efe6" },
};

export function GuideMark({
  code,
  label,
  hint,
}: {
  code: string;
  label: string;
  hint: string;
}) {
  const { resolved, ui } = useTheme();
  const tones = resolved === "dark" ? darkTones : lightTones;
  const tone = tones[code] ?? tones.window_over;
  return (
    <View
      accessibilityLabel={`${label}. ${hint}`}
      style={[ui.guide, { backgroundColor: tone.bg }]}
    >
      <View style={[ui.guideDot, { backgroundColor: tone.ink }]} />
      <Text style={[ui.guideText, { color: tone.ink }]}>{label}</Text>
    </View>
  );
}

export function StarMark({ count, hint }: { count: number; hint: string }) {
  const { resolved } = useTheme();
  const filled = Math.max(0, Math.min(5, count));
  const empty = 5 - filled;
  const on = resolved === "dark" ? "#e0c07a" : "#8a6a12";
  const off = resolved === "dark" ? "#4a4338" : "#c4bba8";
  return (
    <Text
      accessibilityLabel={`${filled} of 5 stars. ${hint}`}
      style={{ fontSize: 13, letterSpacing: 0.4 }}
    >
      <Text style={{ color: on }}>{"★".repeat(filled)}</Text>
      <Text style={{ color: off }}>{"☆".repeat(empty)}</Text>
    </Text>
  );
}
