import type { ReactNode } from "react";

type ClassNameProps = {
  children: ReactNode;
  className?: string;
};

export function WorkspaceFrame({ children, className = "" }: ClassNameProps) {
  return (
    <main className={`ts-workspace ${className}`.trim()}>{children}</main>
  );
}

export function WorkspaceSurface({ children, className = "" }: ClassNameProps) {
  return (
    <section className={`ts-surface ${className}`.trim()}>{children}</section>
  );
}

export function WorkspaceSection({ children, className = "" }: ClassNameProps) {
  return (
    <section className={`ts-section ${className}`.trim()}>{children}</section>
  );
}

export function SectionHeading({ children, className = "" }: ClassNameProps) {
  return (
    <div className={`ts-section-heading ${className}`.trim()}>{children}</div>
  );
}

export function SummaryStrip({ children, className = "" }: ClassNameProps) {
  return (
    <div className={`ts-summary-strip ${className}`.trim()}>{children}</div>
  );
}

export function Disclosure({
  children,
  className = "",
  label,
  defaultOpen = false,
}: ClassNameProps & { label: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className={`ts-disclosure ${className}`.trim()} open={defaultOpen}>
      <summary>{label}</summary>
      <div className="ts-disclosure-content">{children}</div>
    </details>
  );
}
