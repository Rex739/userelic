const HOSTS = ["buy.moonpay.com", "buy-sandbox.moonpay.com"];

/** The payment page, or an error if it is anything but the provider's own site: users enter card details there. */
export function checkoutUrl(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (url?.protocol !== "https:" || !HOSTS.includes(url.host) || url.username || url.password) throw new Error("The payment page could not be opened safely. Please try again later.");
  return url.href;
}
