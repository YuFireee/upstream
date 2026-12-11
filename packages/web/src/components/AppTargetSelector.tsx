import type { TargetApp } from "../types";

interface Props {
  value: TargetApp;
  onChange: (value: TargetApp) => void;
  className?: string;
}

export function AppTargetSelector({ value, onChange, className = "" }: Props) {
  return (
    <div className={`app-target-selector ${className}`}>
      <label htmlFor="app-target-select" className="sr-only">
        目标引擎
      </label>
      <select
        id="app-target-select"
        value={value}
        onChange={(e) => onChange(e.target.value as TargetApp)}
        className="app-target-dropdown select-input"
        title="切换目标 AI 引擎（Antigravity 2 或 Antigravity IDE）"
      >
        <option value="all">🌐 全部引擎</option>
        <option value="antigravity">🚀 Antigravity 2</option>
        <option value="antigravity-ide">⚡ Antigravity IDE</option>
      </select>
    </div>
  );
}
