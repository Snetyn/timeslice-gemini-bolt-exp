const sections = [
  ["Timer", "vault-prediction-mode"],
  ["Display", "show-progress"],
  ["Flowmodoro", "flowmodoro-enabled"],
  ["Daily", "daily-show-activity-progress"],
  ["Backup", "settings-backup"],
] as const;
export function SettingsJumpLinks() {
  return (
    <nav
      aria-label="Settings sections"
      className="ts-settings-jumps mt-2 flex flex-wrap gap-2"
    >
      {sections.map(([label, id]) => (
        <button
          key={id}
          type="button"
          className="ts-tool-button"
          onClick={() => {
            const control = document.getElementById(id);
            if (!control) return;
            control.scrollIntoView({ block: "center", behavior: "auto" });
            if (control.matches("input, button, select"))
              control.focus({ preventScroll: true });
            else {
              control.tabIndex = -1;
              control.focus({ preventScroll: true });
            }
          }}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
