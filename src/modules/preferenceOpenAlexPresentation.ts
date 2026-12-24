export interface OpenAlexPreferenceStatus {
  connection: string;
  credits?: string;
  lastChecked?: string;
  nextRetry?: string;
}

function element<T extends Element>(doc: Document, id: string): T | null {
  return doc.querySelector<T>(`#${id}`);
}

function showOptionalRow(
  doc: Document,
  name: "credits" | "last-checked" | "next-retry",
  value: string | undefined,
): void {
  const label = element<HTMLElement>(
    doc,
    `citationtracker-openalex-${name}-label`,
  );
  const output = element<HTMLElement>(
    doc,
    `citationtracker-openalex-${name}-value`,
  );
  const visible = Boolean(value);
  if (label) label.hidden = !visible;
  if (!output) return;
  output.hidden = !visible;
  output.textContent = value || "";
}

export function showOpenAlexPreferenceStatus(
  doc: Document,
  status: OpenAlexPreferenceStatus,
): void {
  const connection = element<HTMLElement>(
    doc,
    "citationtracker-openalex-status-value",
  );
  if (connection) connection.textContent = status.connection;
  showOptionalRow(doc, "credits", status.credits);
  showOptionalRow(doc, "last-checked", status.lastChecked);
  showOptionalRow(doc, "next-retry", status.nextRetry);
}
