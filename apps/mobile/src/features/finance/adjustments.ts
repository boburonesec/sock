import type { AdjustmentKind } from "@/lib/api/finance";

export const adjustmentCopy: Record<
  AdjustmentKind,
  { title: string; single: string; createLabel: string; created: string; endpoint: "financeCreateAdvance" | "financeCreateBonus" | "financeCreatePenalty" }
> = {
  advances: {
    title: "Avanslar",
    single: "Avans",
    createLabel: "Avans so'rovi",
    created: "Avans so'rovi yuborildi. Tasdiqlash va to'lashni boshqa mas'ul bajaradi.",
    endpoint: "financeCreateAdvance",
  },
  bonuses: {
    title: "Bonuslar",
    single: "Bonus",
    createLabel: "Bonus qo'shish",
    created: "Bonus qayd etildi va oylik hisobida qo'llanadi.",
    endpoint: "financeCreateBonus",
  },
  penalties: {
    title: "Jarimalar",
    single: "Jarima",
    createLabel: "Jarima qo'shish",
    created: "Jarima qayd etildi va oylik hisobida qo'llanadi.",
    endpoint: "financeCreatePenalty",
  },
};

export function parseAdjustmentKind(value: string | string[] | undefined): AdjustmentKind {
  return value === "bonuses" || value === "penalties" ? value : "advances";
}
