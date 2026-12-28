import { FIRST_DEPOSIT_XLM } from "@/features/wallet/lib/first-deposit";

/** The welcome guide, in order. Only describe what works today: users act on it with real money. */
export const guideSteps: { title: string; points: string[] }[] = [
  {
    title: "Welcome to userelic",
    points: [
      "Invest in government bonds and other real-world assets.",
      "Everything stays in your own wallet, and nothing moves without your approval.",
    ],
  },
  {
    title: "Open your wallet",
    points: [
      `Send at least ${FIRST_DEPOSIT_XLM} XLM to the address on the Wallet page. You can buy XLM on most exchanges.`,
      `Then approve once: this turns on USDC, the digital dollar you invest with, and converts the XLM you can spare. The ${FIRST_DEPOSIT_XLM} XLM setup amount is a userelic requirement, not a universal Stellar minimum. The wallet setup screen shows the reserve and fee buffer. Unused XLM remains in your wallet, but XLM withdrawals are not currently available here.`,
    ],
  },
  {
    title: "Invest",
    points: [
      "Choose an asset in Explore and enter how much USDC to invest.",
      "You see the price before you approve anything. Your investments then appear in Overview.",
    ],
  },
  {
    title: "Cash out",
    points: [
      "Liquidity compares what you would get for an investment, and how long it takes.",
      "Sell for USDC, or borrow USDC against some investments and keep them. A loan costs interest, and your investment is sold if its value falls too far.",
      "To take money out, withdraw USDC from the Wallet page to another Stellar address.",
    ],
  },
  {
    title: "Before you start",
    points: [
      "Investments can lose value, and some issuers can freeze their asset.",
      "Transfers cannot be undone. Always use the Stellar network and check the address.",
      "Start with a small amount. You can read this guide again in Settings.",
    ],
  },
];
