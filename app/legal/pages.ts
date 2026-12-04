/** CD-101: the legal pages, in the order the legal navigation lists them. */
export const LEGAL_PAGES = [
  { href: "/legal/terms", title: "Terms of service" },
  { href: "/legal/privacy", title: "Privacy policy" },
  { href: "/legal/dpa", title: "Data processing agreement" },
  { href: "/legal/subprocessors", title: "Subprocessors" },
  { href: "/legal/not-a-customs-broker", title: "Not a customs broker" },
] as const;

/** Blanks the owner fills in before the attorney review (shown as written, in brackets). */
export const BLANK = {
  company: "[Company legal name]",
  address: "[Registered address]",
  email: "[Contact email]",
  law: "[Governing state]",
} as const;
