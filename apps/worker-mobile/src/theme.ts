/** Стиль в духе Яндекс Смены + фирменный teal CRM */
export const theme = {
  brand: "#0d9488",
  brandDark: "#0f766e",
  brandSoft: "#f0fdfa",
  accent: "#facc15",
  accentText: "#1c1917",
  bg: "#f4f6f8",
  card: "#ffffff",
  text: "#1e293b",
  textSecondary: "#64748b",
  muted: "#94a3b8",
  border: "#e2e8f0",
  danger: "#dc2626",
  success: "#16a34a",
  tabInactive: "#94a3b8",
  radius: 16,
  radiusSm: 12,
  shadow: {
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4
  }
} as const;

export const taskTypeLabels: Record<string, string> = {
  picket: "Пикет",
  apm_distribution: "Раздача АПМ",
  mailbox_distribution: "Почтовые ящики",
  small_tasks: "Мелкие задачи",
  poster_pasting: "Расклейка",
  contacts_collection: "Сбор контактов"
};
