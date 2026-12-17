import type { PlaceOrder } from "@/fyersBuy";

type KiteInstrument = {
  exchange: string;
  tradingsymbol: string;
};

/** NSE:TITAN-EQ → { exchange: NSE, tradingsymbol: TITAN } */
export function kiteInstrument(fyersSymbol: string, label: string): KiteInstrument {
  const code = fyersSymbol.trim().toUpperCase();
  const match = /^([A-Z]+):([A-Z0-9&-]+?)(?:-(EQ|SM))?$/.exec(code);
  if (!match) {
    return { exchange: "NSE", tradingsymbol: (label || fyersSymbol).trim().toUpperCase() };
  }
  return { exchange: match[1], tradingsymbol: match[2].toUpperCase() };
}

function lastPriceOf(order: PlaceOrder): number {
  const ltp = Number(order.ltp || "");
  if (Number.isFinite(ltp) && ltp > 0) {
    return ltp;
  }
  return order.price > 0 ? order.price : 0;
}

/**
 * After Kite GTT loads, open the create window for this stock.
 * Kite has no create-GTT URL; the form is the in-app orders.gtt.place modal.
 * Quantivo does not submit the GTT — the trader can still edit trigger, qty, and price.
 */
export function kiteGttInjectScript(order: PlaceOrder): string {
  const inst = kiteInstrument(order.fyersSymbol, order.label);
  const oco = order.sellMode === "gtt_oco" && order.stopPrice != null && order.stopPrice > 0;
  const stop = oco ? Number(order.stopPrice) : 0;
  const target = order.price;
  const payload = {
    transactionType: "SELL",
    type: oco ? "two-leg" : "single",
    lastPrice: lastPriceOf(order),
    condition: {
      tradingsymbol: inst.tradingsymbol,
      exchange: inst.exchange,
      triggerValues: oco ? [stop, target] : [target],
    },
    orders: oco
      ? [
          { product: "CNC", orderType: "LIMIT", quantity: order.quantity, price: stop },
          { product: "CNC", orderType: "LIMIT", quantity: order.quantity, price: target },
        ]
      : [{ product: "CNC", orderType: "LIMIT", quantity: order.quantity, price: target }],
  };
  const encoded = JSON.stringify(payload);
  return `(function(){
  if (!/(^|\\.)kite\\.zerodha\\.com$/i.test(location.hostname)) { return true; }
  if (window.__quantivoGttTries) { return true; }
  window.__quantivoGttTries = 0;
  var payload = ${encoded};
  function vueRoot() {
    var el = document.getElementById("app");
    return el && el.__vue__ ? el.__vue__ : null;
  }
  function shown() {
    return !!document.querySelector(".gtt-window");
  }
  function openForm() {
    window.__quantivoGttTries += 1;
    if (shown()) { return; }
    var vm = vueRoot();
    if (vm && vm.$events && typeof vm.$events.emit === "function") {
      try { vm.$events.emit("orders.gtt.place", payload); } catch (e) {}
    }
    if (!shown() && window.__quantivoGttTries < 48) {
      setTimeout(openForm, 250);
    }
  }
  openForm();
  return true;
})();
true;`;
}
