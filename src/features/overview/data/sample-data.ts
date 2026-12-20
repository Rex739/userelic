export const sampleSummary = [
  { label: "Invested", value: "$18,000", icon: "invested" },
  { label: "Available cash", value: "$2,000", icon: "cash" },
  { label: "Borrowed", value: "$0", icon: "borrowed" },
] as const;
export const sampleChart = [18800,18930,18920,19010,18950,19030,19020,19140,19190,19280,19330,19260,19240,19180,19310,19410,19350,19460,19430,19520,19600,19570,19510,19620,19680,19770,19710,19830,19850,19960,20000].map((value, index) => ({ day: index + 1, value: Math.round(19680 + (value - 18800) * (320 / 1200)) }));
export const sampleHoldings = [
  { name: "Treasury fund", detail: "U.S. Treasuries", balance: "10,000.00", value: "$10,000.00", allocation: "50.0%", icon: "treasury" },
  { name: "Credit fund", detail: "Private credit", balance: "8,000.00", value: "$8,000.00", allocation: "40.0%", icon: "credit" },
  { name: "USDC", detail: "U.S. dollar cash", balance: "2,000.00", value: "$2,000.00", allocation: "10.0%", icon: "cash" },
] as const;
export const sampleActivity = [
  { title: "Deposit", date: "Jan 30, 2025", amount: "+ $2,000.00", incoming: true },
  { title: "Invest – Credit fund", date: "Jan 28, 2025", amount: "− $2,000.00", incoming: false },
  { title: "Invest – Treasury fund", date: "Jan 24, 2025", amount: "− $10,000.00", incoming: false },
];
