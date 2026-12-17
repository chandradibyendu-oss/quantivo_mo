import { StyleSheet, type TextStyle, type ViewStyle } from "react-native";

export type ColorTokens = {
  paper: string;
  ink: string;
  muted: string;
  line: string;
  card: string;
  /** Fill for editable inputs so they read as updatable, not plain text. */
  field: string;
  accent: string;
  accentInk: string;
  danger: string;
  warn: string;
  buy: string;
  sell: string;
  secondary: string;
  menu: string;
  note: string;
};

export const lightColors: ColorTokens = {
  paper: "#f4f1ea",
  ink: "#1c2430",
  muted: "#3a4450",
  line: "#cfc6b6",
  card: "#fffdf8",
  field: "#d8d2c6",
  accent: "#0d5c48",
  accentInk: "#f7f4ee",
  danger: "#8d2b2b",
  warn: "#6d4e12",
  buy: "#16804A",
  sell: "#C23B3B",
  secondary: "#626B78",
  menu: "#e7e0d2",
  note: "#E8E1D4",
};

/** Dark surface palette — same brand accent, not a purple/glow theme. */
export const darkColors: ColorTokens = {
  paper: "#14120e",
  ink: "#f3efe6",
  muted: "#b7ad9e",
  line: "#2c2822",
  card: "#1c1914",
  field: "#4a433a",
  accent: "#3d9b7a",
  accentInk: "#0c1a14",
  danger: "#f0a097",
  warn: "#e0c07a",
  buy: "#5dba84",
  sell: "#e07a7a",
  secondary: "#c9bfb0",
  menu: "#24201a",
  note: "#2a2620",
};

export type UiStyles = ReturnType<typeof makeUi>;

export function makeUi(colors: ColorTokens) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: colors.paper,
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 28,
    } satisfies ViewStyle,
    title: {
      fontSize: 28,
      fontWeight: "700",
      color: colors.ink,
      marginBottom: 8,
    } satisfies TextStyle,
    lead: {
      fontSize: 18,
      lineHeight: 24,
      color: colors.muted,
      marginBottom: 12,
    } satisfies TextStyle,
    label: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.ink,
      marginBottom: 6,
    } satisfies TextStyle,
    input: {
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.field,
      borderRadius: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 18,
      color: colors.ink,
      marginBottom: 16,
    } satisfies TextStyle,
    qtyInput: {
      borderWidth: 1.5,
      borderColor: colors.secondary,
      backgroundColor: colors.field,
      borderRadius: 8,
      minHeight: 34,
      paddingHorizontal: 8,
      paddingVertical: 4,
      fontSize: 15,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
      color: colors.ink,
      textAlign: "center",
    } satisfies TextStyle,
    primary: {
      backgroundColor: colors.accent,
      borderRadius: 12,
      minHeight: 52,
      paddingVertical: 14,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
    } satisfies ViewStyle,
    primaryText: {
      color: colors.accentInk,
      fontSize: 18,
      fontWeight: "800",
    } satisfies TextStyle,
    ghost: {
      marginTop: 12,
      minHeight: 48,
      paddingVertical: 12,
      alignItems: "center",
      justifyContent: "center",
    } satisfies ViewStyle,
    ghostText: {
      color: colors.ink,
      fontSize: 18,
      fontWeight: "700",
    } satisfies TextStyle,
    error: {
      color: colors.danger,
      marginBottom: 12,
      fontSize: 17,
      lineHeight: 22,
      fontWeight: "700",
    } satisfies TextStyle,
    card: {
      backgroundColor: colors.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.line,
      padding: 14,
      marginBottom: 12,
    } satisfies ViewStyle,
    rowTitle: {
      fontSize: 20,
      fontWeight: "800",
      color: colors.ink,
    } satisfies TextStyle,
    meta: {
      marginTop: 2,
      color: colors.muted,
      fontSize: 16,
      lineHeight: 22,
    } satisfies TextStyle,
    ltp: {
      marginTop: 2,
      color: colors.ink,
      fontSize: 16,
      lineHeight: 22,
      fontWeight: "700",
    } satisfies TextStyle,
    ltpInline: {
      color: colors.ink,
      fontSize: 16,
      fontWeight: "700",
    } satisfies TextStyle,
    chartIcon: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      cursor: "pointer",
    } satisfies ViewStyle,
    tabBar: {
      flexDirection: "row",
      borderTopWidth: 1,
      borderTopColor: colors.line,
      backgroundColor: colors.card,
    } satisfies ViewStyle,
    tabBarItem: {
      flex: 1,
      minHeight: 56,
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
      paddingTop: 6,
      paddingBottom: 2,
      paddingHorizontal: 2,
    } satisfies ViewStyle,
    tabBarText: {
      fontSize: 11,
      lineHeight: 13,
      fontWeight: "600",
      color: colors.secondary,
    } satisfies TextStyle,
    tabBarTextOn: {
      fontSize: 11,
      lineHeight: 13,
      fontWeight: "700",
      color: colors.accent,
    } satisfies TextStyle,
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      minHeight: 64,
      paddingHorizontal: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
      backgroundColor: colors.paper,
    } satisfies ViewStyle,
    menuButton: {
      width: 48,
      height: 48,
      alignItems: "center",
      justifyContent: "center",
    } satisfies ViewStyle,
    liveButton: {
      minWidth: 48,
      height: 48,
      paddingHorizontal: 4,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    } satisfies ViewStyle,
    liveWord: {
      fontSize: 13,
      fontWeight: "800",
      color: colors.ink,
    } satisfies TextStyle,
    liveStrip: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    } satisfies ViewStyle,
    liveStripText: {
      fontSize: 15,
      lineHeight: 20,
      fontWeight: "700",
      color: colors.ink,
    } satisfies TextStyle,
    liveSheet: {
      backgroundColor: colors.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
      paddingHorizontal: 16,
      paddingVertical: 8,
    } satisfies ViewStyle,
    liveRow: {
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
      gap: 2,
    } satisfies ViewStyle,
    barTitle: {
      flex: 1,
      fontSize: 22,
      fontWeight: "700",
      color: colors.ink,
    } satisfies TextStyle,
    barHeading: {
      flex: 1,
      minWidth: 0,
    } satisfies ViewStyle,
    barTabs: {
      flex: 1,
    } satisfies ViewStyle,
    barTabText: {
      fontSize: 22,
      fontWeight: "700",
      color: colors.ink,
    } satisfies TextStyle,
    barTabTextOff: {
      fontSize: 18,
      fontWeight: "600",
      color: colors.muted,
    } satisfies TextStyle,
    accountRow: {
      minHeight: 64,
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    } satisfies ViewStyle,
    accountRowBody: {
      flex: 1,
      gap: 2,
    } satisfies ViewStyle,
    accountRowTitle: {
      fontSize: 17,
      fontWeight: "700",
      color: colors.ink,
    } satisfies TextStyle,
    accountRowMeta: {
      fontSize: 14,
      color: colors.secondary,
    } satisfies TextStyle,
    menuList: {
      flex: 1,
      backgroundColor: colors.paper,
      paddingTop: 8,
    } satisfies ViewStyle,
    menuItem: {
      minHeight: 52,
      justifyContent: "center",
      paddingHorizontal: 20,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    } satisfies ViewStyle,
    menuItemOn: {
      backgroundColor: colors.menu,
    } satisfies ViewStyle,
    menuItemText: {
      fontSize: 17,
      fontWeight: "600",
      color: colors.ink,
    } satisfies TextStyle,
    menuSignOut: {
      marginTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.line,
    } satisfies ViewStyle,
    chip: {
      borderWidth: 2,
      borderColor: colors.ink,
      borderRadius: 999,
      paddingHorizontal: 14,
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
    } satisfies ViewStyle,
    chipOn: {
      backgroundColor: colors.accent,
      borderColor: colors.accent,
    } satisfies ViewStyle,
    chipText: {
      fontSize: 16,
      fontWeight: "800",
      color: colors.ink,
    } satisfies TextStyle,
    chipTextOn: {
      fontSize: 16,
      fontWeight: "800",
      color: colors.accentInk,
    } satisfies TextStyle,
    tabRow: {
      flexDirection: "row",
      alignItems: "flex-end",
    } satisfies ViewStyle,
    tab: {
      minHeight: 36,
      justifyContent: "center",
      paddingHorizontal: 12,
      borderBottomWidth: 2,
      borderBottomColor: "transparent",
      cursor: "pointer",
    } satisfies ViewStyle,
    tabOn: {
      borderBottomColor: colors.accent,
    } satisfies ViewStyle,
    tabText: {
      fontSize: 16,
      fontWeight: "600",
      color: colors.muted,
    } satisfies TextStyle,
    tabTextOn: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.ink,
    } satisfies TextStyle,
    viewBar: {
      flexDirection: "row",
      marginTop: 2,
      borderWidth: 1,
      borderColor: colors.ink,
      borderRadius: 8,
      overflow: "hidden",
    } satisfies ViewStyle,
    viewSegment: {
      flex: 1,
      minHeight: 40,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 8,
      cursor: "pointer",
    } satisfies ViewStyle,
    viewSegmentOn: {
      backgroundColor: colors.accent,
    } satisfies ViewStyle,
    viewDivider: {
      borderLeftWidth: 1,
      borderLeftColor: colors.ink,
    } satisfies ViewStyle,
    viewText: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.ink,
    } satisfies TextStyle,
    viewTextOn: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.accentInk,
    } satisfies TextStyle,
    viewCount: {
      fontSize: 13,
      fontWeight: "600",
    } satisfies TextStyle,
    call: {
      paddingVertical: 12,
      borderTopWidth: 1,
      borderTopColor: colors.line,
    } satisfies ViewStyle,
    callTop: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 10,
    } satisfies ViewStyle,
    symbol: {
      // One size on every scanner row. 18px sits above the 15–16px price lines
      // and still keeps a 10-character NSE ticker on one line beside quantity and Buy.
      fontSize: 18,
      lineHeight: 22,
      fontWeight: "700",
      color: colors.ink,
      flexShrink: 1,
    } satisfies TextStyle,
    side: {
      flexShrink: 0,
      fontSize: 18,
      fontWeight: "700",
    } satisfies TextStyle,
    qtyCol: {
      width: 64,
      flexGrow: 0,
      flexShrink: 0,
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "flex-end",
      paddingTop: 2,
    } satisfies ViewStyle,
    qty: {
      minWidth: 28,
      fontSize: 15,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
      textAlign: "right",
      color: colors.ink,
    } satisfies TextStyle,
    qtyUnit: {
      width: 26,
      marginLeft: 4,
      fontSize: 13,
      fontWeight: "600",
      color: colors.secondary,
    } satisfies TextStyle,
    callMeta: {
      marginTop: 2,
      color: colors.secondary,
      fontSize: 15,
      lineHeight: 20,
      fontWeight: "400",
    } satisfies TextStyle,
    callPrice: {
      marginTop: 2,
      color: colors.ink,
      fontSize: 15,
      lineHeight: 20,
      fontWeight: "500",
    } satisfies TextStyle,
    note: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 8,
      paddingVertical: 8,
      paddingLeft: 10,
      paddingRight: 4,
      borderRadius: 8,
      backgroundColor: colors.note,
    } satisfies ViewStyle,
    noteText: {
      flex: 1,
      color: colors.ink,
      fontSize: 14,
      lineHeight: 18,
    } satisfies TextStyle,
    noteClose: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
    } satisfies ViewStyle,
    guide: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      paddingHorizontal: 6,
      minHeight: 24,
    } satisfies ViewStyle,
    guideDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    } satisfies ViewStyle,
    guideText: {
      fontSize: 13,
      fontWeight: "600",
    } satisfies TextStyle,
    section: {
      fontSize: 16,
      fontWeight: "800",
      color: colors.ink,
      marginBottom: 6,
      marginTop: 8,
    } satisfies TextStyle,
    dayBand: {
      marginTop: 14,
      marginBottom: 4,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: colors.menu,
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
      gap: 8,
    } satisfies ViewStyle,
    dayBandTitle: {
      fontSize: 15,
      fontWeight: "800",
      color: colors.ink,
    } satisfies TextStyle,
    dayBandCount: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.muted,
    } satisfies TextStyle,
    dayBandHint: {
      marginTop: 2,
      fontSize: 13,
      lineHeight: 17,
      color: colors.muted,
    } satisfies TextStyle,
  });
}

/** Live bindings — reassigned when the color scheme changes. */
export let colors: ColorTokens = lightColors;
export let ui: UiStyles = makeUi(lightColors);

const listeners = new Set<() => void>();

export function subscribeUi(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function applyColorScheme(scheme: "light" | "dark"): void {
  const next = scheme === "dark" ? darkColors : lightColors;
  if (colors === next) {
    return;
  }
  colors = next;
  ui = makeUi(next);
  for (const listener of listeners) {
    listener();
  }
}
