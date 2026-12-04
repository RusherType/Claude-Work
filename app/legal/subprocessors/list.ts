/**
 * CD-101: the companies that process customer data for ClearDuty. docs/03-security.md names the
 * same list (a unit test checks they match). Locations are blanks until each account's region is
 * chosen and confirmed.
 */
export const SUBPROCESSORS = [
  {
    name: "Supabase",
    purpose: "Database, sign-in and file storage",
    data: "All workspace data, account emails and names",
    location: "[Region chosen for the production project]",
  },
  {
    name: "Vercel",
    purpose: "Hosting the web app",
    data: "Requests passing through the app, including the data in them",
    location: "[Confirm function region]",
  },
  {
    name: "Anthropic",
    purpose: "AI that suggests tariff codes and reads product details",
    data: "Product text, product photo links and answers to questions about products",
    location: "United States [confirm]",
  },
  {
    name: "Voyage AI",
    purpose: "Search over tariff text and rulings",
    data: "Product text used as a search query",
    location: "United States [confirm]",
  },
  {
    name: "Stripe",
    purpose: "Subscriptions and payments",
    data: "Billing email, company name, payment details (held by Stripe, never by us)",
    location: "United States [confirm]",
  },
  {
    name: "Resend",
    purpose: "Sending email (sign-in links, alerts, digests)",
    data: "Email addresses and the content of those emails",
    location: "United States [confirm]",
  },
  {
    name: "Inngest",
    purpose: "Background jobs (catalog sync, tariff checks)",
    data: "Workspace and product identifiers, job inputs",
    location: "United States [confirm]",
  },
  {
    name: "Sentry",
    purpose: "Error reports",
    data: "Technical details of errors; user and workspace identifiers",
    location: "[Confirm US or EU data region]",
  },
  {
    name: "PostHog",
    purpose: "Product analytics",
    data: "Pages viewed and features used; user and workspace identifiers",
    location: "[Confirm US or EU data region]",
  },
] as const;
